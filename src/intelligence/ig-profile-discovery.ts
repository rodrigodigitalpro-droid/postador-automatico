// src/intelligence/ig-profile-discovery.ts
//
// M-183 — DESCOBERTA AUTÔNOMA DE PERFIS-ALVO PARA A PAUTA DE COMENTÁRIOS.
//
// PROBLEMA RESOLVIDO: no M-182 o fundador precisava listar os perfis manualmente
// em COMMENT_AGENDA_IG_PROFILES. Este módulo elimina essa etapa: usa Gemini com
// Google Search grounding pra descobrir @handles do nicho e depois os VALIDA via
// business_discovery (a mesma API do M-182) — só entra na tabela quem passou na
// API real. ZERO curadoria manual é o mandato.
//
// HONESTIDADE DE DADOS (regra dura do projeto): perfil sugerido pela IA SÓ entra
// na tabela depois de validado pela API real. Handle não verificado NUNCA é
// persistido — melhor pauta menor que pauta com perfil inventado.
//
// REGRA DE PORTE ("de acordo com meu público"):
//   A faixa-alvo é derivada do tamanho DA PRÓPRIA CONTA do fundador: entre 2x e
//   10x os seguidores dele. Lógica: conta grande demais = comentário invisível
//   numa enxurrada; conta pequena demais = audiência irrelevante.
//   SE a conta do fundador for muito pequena (< 500 seguidores), usamos um piso
//   absoluto de 5 000 a 200 000 seguidores — impede que a descoberta retorne
//   perfis tão pequenos que a pauta ficasse vazia ou sem valor. Essa decisão é
//   documentada nos logs.
//
// CUSTO:
//   - discoverNicheProfiles: 1 chamada Gemini (grounding) — CARA.
//   - validateProfiles: N chamadas IG (1 por handle) — moderado.
//   Por isso a descoberta roda no MÁXIMO 1x por semana (controle via
//   last_checked_at na tabela comment_targets). A pauta diária usa os perfis
//   já validados, sem chamar Gemini de novo.
//
// SEGURANÇA EDITORIAL: a mesma doutrina do M-182 se aplica — o motor descobre
// e valida, o fundador comenta MANUALMENTE. Nada publica sozinho.

import { GoogleGenerativeAI, type Tool } from "@google/generative-ai";
import { META_GRAPH_BASE } from "../publish/meta-api-version.js";

// ── Tipos públicos ─────────────────────────────────────────────────────────

/** Perfil IG validado pela API (pronto para persistir). */
export interface DiscoveredProfile {
  username: string; // sem @
  followersCount: number;
}

export interface DiscoverNicheProfilesOptions {
  /** Nicho da conta (ex.: "inteligência artificial"). */
  nicho: string;
  /** Idioma do público (ex.: "pt-BR"). */
  idioma?: string;
  /** Número de seguidores da conta do fundador (derivado via business_discovery). */
  alvoSeguidores?: number;
}

export interface ValidateProfilesOptions {
  igUserId: string;
  accessToken: string;
  handles: string[];
  /** Seguidores mínimos (derivado da conta do fundador × 2). */
  minFollowers: number;
  /** Seguidores máximos (derivado da conta do fundador × 10). */
  maxFollowers: number;
  /** Janela de atividade: perfil sem post nos últimos N dias = rejeitado. */
  activityWindowDays?: number;
  /** Âncora de tempo (injetável para testes). */
  nowMs?: number;
}

// ── Helpers internos ───────────────────────────────────────────────────────

/**
 * Calcula a faixa de seguidores-alvo a partir do tamanho da conta do fundador.
 * PURA e testável.
 *
 * Regra: [2× seguidos, 10× seguidos].
 * Se a conta for muito pequena (< 500), usa o piso absoluto [5 000, 200 000]
 * para garantir que a pauta tenha audiência mínima.
 */
export function deriveFollowerRange(
  foundersFollowers: number
): { min: number; max: number } {
  const SMALL_ACCOUNT_THRESHOLD = 500;
  const ABSOLUTE_MIN = 5_000;
  const ABSOLUTE_MAX = 200_000;

  if (foundersFollowers < SMALL_ACCOUNT_THRESHOLD) {
    console.info(
      `[ig-profile-discovery] M-183: conta do fundador com ${foundersFollowers} seguidores (abaixo de ${SMALL_ACCOUNT_THRESHOLD}) — usando faixa absoluta [${ABSOLUTE_MIN.toLocaleString()}, ${ABSOLUTE_MAX.toLocaleString()}] em vez de relativa`
    );
    return { min: ABSOLUTE_MIN, max: ABSOLUTE_MAX };
  }

  return {
    min: Math.round(foundersFollowers * 2),
    max: Math.round(foundersFollowers * 10),
  };
}

/**
 * Extrai @handles do texto da resposta do Gemini. Tolerante: aceita com e
 * sem @, com/sem aspas, em listas numeradas ou com vírgulas. PURA.
 */
export function extractHandlesFromText(text: string): string[] {
  const AT_RE = /@([\w.]+)/g;
  const handles: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = AT_RE.exec(text)) !== null) {
    const h = m[1].toLowerCase().replace(/\.$/, ""); // remove ponto final
    if (h.length >= 3 && !handles.includes(h)) handles.push(h);
  }
  return handles;
}

// ── Descoberta via Gemini grounding ─────────────────────────────────────────

/**
 * Usa Gemini + Google Search grounding para descobrir perfis IG do nicho.
 *
 * HONESTIDADE: SEM evidência de busca real (groundingMetadata ausente), a
 * função devolve [] — o mesmo rigor do market-intel M-118. Prefere pauta
 * menor a perfil inventado.
 *
 * M-184 — DIAGNÓSTICO: logs em cada etapa do pipeline para não repetir o
 * "profilesFound: 0 mudo". Saberemos exatamente quantos handles o Gemini
 * sugeriu, se a busca real foi usada, e por que descartou.
 *
 * NUNCA lança — retorna [] em qualquer falha.
 */
export async function discoverNicheProfiles(
  opts: DiscoverNicheProfilesOptions
): Promise<string[]> {
  const {
    nicho,
    idioma = "pt-BR",
    alvoSeguidores,
  } = opts;

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.warn(
      "[ig-profile-discovery] M-183: GEMINI_API_KEY ausente — descoberta de perfis desligada"
    );
    return [];
  }

  const { min, max } = alvoSeguidores !== undefined
    ? deriveFollowerRange(alvoSeguidores)
    : { min: 5_000, max: 200_000 };

  // M-184: log da faixa que será enviada ao Gemini — diagnóstico de "faixa apertada demais?"
  console.info(
    `[ig-profile-discovery] M-184: iniciando descoberta — nicho="${nicho}", idioma=${idioma}, faixa=[${min.toLocaleString()}, ${max.toLocaleString()}] seguidores`
  );

  const prompt = `You are a social-media research assistant. Find 10 to 15 active Instagram accounts focused on the niche "${nicho}" that post content in ${idioma} or aimed at the Brazilian market.

CRITERIA:
- Follower count between ${min.toLocaleString()} and ${max.toLocaleString()}
- Post regularly about "${nicho}" topics
- Business or Creator accounts (personal accounts won't work)
- Active in the last 30 days

Use Google Search to find these accounts. Return ONLY the list of @handles — one per line — with a brief note on why each fits:
Format:
@handle — reason

Return 10 to 15 handles. Real accounts only. Do not invent handles.`;

  try {
    const genAI = new GoogleGenerativeAI(apiKey);
    const model = genAI.getGenerativeModel({
      model: process.env.MARKET_INTEL_MODEL ?? "gemini-2.5-flash-lite",
      tools: [{ google_search: {} } as unknown as Tool],
      generationConfig: { temperature: 0.5 },
    });

    const result = await model.generateContent(prompt);

    // M-184: diagnóstico de grounding — diferencia "sem busca" de "busca vazia".
    const meta = result.response.candidates?.[0]?.groundingMetadata;
    const groundingChunks = meta?.groundingChunks?.length ?? 0;
    const webSearchQueries = meta?.webSearchQueries?.length ?? 0;
    const usedSearch = Boolean(groundingChunks > 0 || webSearchQueries > 0);

    console.info(
      `[ig-profile-discovery] M-184: Gemini respondeu — groundingChunks=${groundingChunks}, webSearchQueries=${webSearchQueries}, usedSearch=${usedSearch}`
    );

    // Exige evidência de busca real (M-118: mesma regra do market-intel).
    if (!usedSearch) {
      console.warn(
        "[ig-profile-discovery] M-183/M-184: resposta Gemini SEM busca real (memória de treino) — descartada (honestidade M-118). " +
        "Se isso ocorrer toda semana, considerar: (1) quota do Gemini esgotada? (2) modelo sem acesso a grounding? " +
        "(3) MARKET_INTEL_MODEL configurado para modelo sem suporte a Google Search grounding?"
      );
      return [];
    }

    const text = result.response.text();
    const handles = extractHandlesFromText(text);

    // M-184: log do texto bruto truncado — ajuda a depurar parse falho.
    console.info(
      `[ig-profile-discovery] M-184: Gemini com grounding — handles extraídos: ${handles.length}. ` +
      `Prévia do texto (400 chars): ${text.slice(0, 400).replace(/\n/g, " ")}`
    );

    if (handles.length === 0) {
      console.warn(
        "[ig-profile-discovery] M-184: Gemini respondeu mas extractHandlesFromText não encontrou @handles. " +
        "Possível causa: modelo retornou formato diferente (sem @). Releia o texto acima."
      );
    }

    console.info(
      `[ig-profile-discovery] M-183: Gemini com grounding encontrou ${handles.length} handles candidatos para "${nicho}"`
    );
    return handles;
  } catch (err) {
    console.warn(
      `[ig-profile-discovery] M-183: falha na descoberta via Gemini (${
        err instanceof Error ? err.message : String(err)
      }) — retornando []`
    );
    return [];
  }
}

// ── Validação via business_discovery ────────────────────────────────────────

/** Shape mínimo da resposta de business_discovery para validação de perfil. */
interface BizDiscoveryValidationResponse {
  business_discovery?: {
    followers_count?: number;
    media?: {
      data?: { timestamp?: string }[];
    };
  };
  error?: { code?: number; message?: string };
}

/**
 * Valida handles via business_discovery da Graph API.
 *
 * CRITÉRIOS DE REJEIÇÃO:
 *   - Não é Business/Creator (a API não retorna business_discovery)
 *   - Fora da faixa de tamanho [minFollowers, maxFollowers]
 *   - Sem post nos últimos activityWindowDays (default 7)
 *
 * M-184 — DIAGNÓSTICO: contabiliza rejeições por motivo e loga o resumo ao
 * final. Sem isso, um "profilesFound: 0" fica mudo e impossível de depurar.
 *
 * Falha POR HANDLE é isolada (loga e segue). NUNCA lança.
 */
export async function validateProfiles(
  opts: ValidateProfilesOptions
): Promise<DiscoveredProfile[]> {
  const {
    igUserId,
    accessToken,
    handles,
    minFollowers,
    maxFollowers,
    activityWindowDays = 7,
    nowMs = Date.now(),
  } = opts;

  const windowMs = activityWindowDays * 24 * 3_600_000;
  const approved: DiscoveredProfile[] = [];

  // M-184: contadores diagnósticos por motivo de rejeição.
  const stats = {
    total: handles.length,
    notBusiness: 0,
    faixaApertada: 0,
    inativo: 0,
    erroApi: 0,
    erroFetch: 0,
  };

  console.info(
    `[ig-profile-discovery] M-184: iniciando validação de ${handles.length} handles — faixa=[${minFollowers.toLocaleString()}, ${maxFollowers.toLocaleString()}], janela=${activityWindowDays}d`
  );

  for (const rawHandle of handles) {
    const handle = rawHandle.trim().replace(/^@/, "").toLowerCase();
    if (!handle) continue;

    const bizField =
      "business_discovery.fields(followers_count,media.limit(1){timestamp})";
    const url =
      `${META_GRAPH_BASE}/${igUserId}` +
      `?fields=${encodeURIComponent(bizField)}` +
      `&username=${encodeURIComponent(handle)}` +
      `&access_token=${encodeURIComponent(accessToken)}`;

    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
      const data = (await res.json()) as BizDiscoveryValidationResponse;

      if (data.error) {
        const code = data.error.code ?? 0;
        const isExpected = [100, 803, 10, 200].includes(code);
        if (isExpected) {
          stats.notBusiness++;
          console.info(
            `[ig-profile-discovery] M-183: @${handle} não é Business/Creator ou inacessível (${code}) — rejeitado`
          );
        } else {
          stats.erroApi++;
          console.warn(
            `[ig-profile-discovery] M-183: @${handle} erro inesperado (${code}: ${data.error.message ?? ""}) — pulando`
          );
        }
        continue;
      }

      const biz = data.business_discovery;
      if (!biz) {
        stats.notBusiness++;
        console.info(
          `[ig-profile-discovery] M-183: @${handle} sem business_discovery — não é Business/Creator — rejeitado`
        );
        continue;
      }

      const followers = biz.followers_count ?? 0;

      // Faixa de tamanho.
      if (followers < minFollowers || followers > maxFollowers) {
        stats.faixaApertada++;
        console.info(
          `[ig-profile-discovery] M-183: @${handle} fora da faixa (${followers.toLocaleString()} seguidores, esperado [${minFollowers.toLocaleString()}, ${maxFollowers.toLocaleString()}]) — rejeitado`
        );
        continue;
      }

      // Atividade recente: último post deve estar dentro da janela.
      const lastPostTs = biz.media?.data?.[0]?.timestamp;
      if (!lastPostTs) {
        stats.inativo++;
        console.info(
          `[ig-profile-discovery] M-183: @${handle} sem posts visíveis — rejeitado`
        );
        continue;
      }
      const lastPostMs = new Date(lastPostTs).getTime();
      if (!Number.isFinite(lastPostMs) || nowMs - lastPostMs > windowMs) {
        stats.inativo++;
        console.info(
          `[ig-profile-discovery] M-183: @${handle} inativo há mais de ${activityWindowDays} dias — rejeitado`
        );
        continue;
      }

      console.info(
        `[ig-profile-discovery] M-183: @${handle} APROVADO (${followers.toLocaleString()} seguidores)`
      );
      approved.push({ username: handle, followersCount: followers });
    } catch (err) {
      stats.erroFetch++;
      console.warn(
        `[ig-profile-discovery] M-183: @${handle} falhou (${
          err instanceof Error ? err.message : String(err)
        }) — pulando`
      );
    }
  }

  // M-184: resumo diagnóstico — nunca mais um "profilesFound: 0" mudo.
  console.info(
    `[ig-profile-discovery] M-184: validação concluída — ` +
    `total=${stats.total} | aprovados=${approved.length} | ` +
    `não-business=${stats.notBusiness} | fora-da-faixa=${stats.faixaApertada} | ` +
    `inativos=${stats.inativo} | erros-api=${stats.erroApi} | erros-fetch=${stats.erroFetch}`
  );

  if (approved.length === 0 && stats.total > 0) {
    // Ajuda o operador a entender qual motivo dominou o zero.
    const dominante =
      stats.notBusiness >= stats.faixaApertada && stats.notBusiness >= stats.inativo
        ? "maioria não é Business/Creator (code 100/803 — conta pessoal ou handle errado)"
        : stats.faixaApertada >= stats.inativo
        ? `maioria fora da faixa [${minFollowers.toLocaleString()}, ${maxFollowers.toLocaleString()}] — considerar ajustar faixa ou alvoSeguidores`
        : "maioria inativa — Gemini pode estar sugerindo contas abandonadas";
    console.warn(
      `[ig-profile-discovery] M-184: zero perfis aprovados — causa provável: ${dominante}`
    );
  }

  return approved;
}

// ── Orquestrador semanal ─────────────────────────────────────────────────────

/**
 * A descoberta semanal está VENCIDA? Verifica pela data mais antiga de
 * last_checked_at na tabela comment_targets do usuário. PURA (recebe a data
 * diretamente — o chamador busca no banco).
 */
export function isDiscoveryStale(
  lastCheckedAt: Date | null | undefined,
  nowMs = Date.now(),
  windowDays = 7
): boolean {
  if (!lastCheckedAt) return true; // nunca rodou
  const ageMs = nowMs - lastCheckedAt.getTime();
  return ageMs > windowDays * 24 * 3_600_000;
}
