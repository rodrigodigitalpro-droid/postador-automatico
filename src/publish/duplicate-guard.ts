// src/publish/duplicate-guard.ts
//
// M-197 — TRAVA UNIVERSAL ANTI-PUBLICAÇÃO DUPLICADA.
//
// CASO REAL (04/08/2026, ordem do fundador: "crie um mecanismo que impeça
// publicações duplicadas seja por qualquer motivo que for"): o motor publicou
// a MESMA notícia duas vezes no mesmo dia — 18:03 e 21:12.
//
//   Post A (@IterIntellectus): piada curta — "anthropic: oh, you wonder if
//     mitochondria are the powerhouse of the cell? we just flagged you as a
//     potential bioterrorist..."
//   Post B (@kimmonismus): ensaio geopolítico — "Crazy: In Alibaba's
//     announcement video for Qwen 3.8, the company mocks the US..."
//
// Eram dois quote-tweets do MESMO anúncio, carregando o MESMO vídeo. As duas
// legendas em português falavam de Qwen 3.8-Max, Alibaba, China e chips.
//
// POR QUE AS 3 TRAVAS EXISTENTES DEIXARAM PASSAR (medido, não suposto):
//   1. UNIQUE (userId, sourceUrl) no banco — URLs dos dois tweets são
//      diferentes. Dedup de repost, não de "mesma notícia".
//   2. detectTopicOverlap (M-185) — compara o TÍTULO DA FONTE em inglês. Uma
//      piada sobre mitocôndria e um ensaio sobre embargo de chips não têm
//      tokens em comum: Jaccard ≈ 0. A duplicata só é visível na LEGENDA
//      GERADA em português, que nenhuma trava olha.
//   3. assuntosDesteRun (M-193) — mesma comparação, mesmo cego.
//
// O QUE ESTAVA NO BANCO E NINGUÉM CONSULTAVA: os dois candidatos tinham
// `video_url` BYTE A BYTE IDÊNTICO
// (video.twimg.com/amplify_video/2084093069323104256/...) e a mesma linha
// "[post citado] Meet Qwen3.8-Max...". Chave exata, custo zero, ali o tempo
// todo — só faltava alguém perguntar.
//
// ESTRATÉGIA EM DUAS CAMADAS (defesa em profundidade; "por qualquer motivo"
// pede rede final, mas bloquear cedo economiza o compute do Trigger, que é
// $5/mês e depois PARA):
//
//   CAMADA 1 — IDENTIDADE EXATA, no picker do radar, ANTES de produzir.
//     Mesmo vídeo ou mesmo post citado = mesma notícia. Sem heurística, sem
//     limiar, sem falso positivo possível.
//
//   CAMADA 2 — SEMELHANÇA DA LEGENDA FINAL, no publish, ANTES de ir ao ar.
//     Rede final que independe de origem: pega post manual, caminho novo,
//     fonte sem vídeo, e qualquer rota futura. É aqui que o pedido "por
//     qualquer motivo que for" é cumprido literalmente.
//
// TUDO DETERMINÍSTICO — zero chamada de IA (doutrina M-185: decisão de fila
// não gasta dinheiro).
import { extractStrongTokens } from "../intelligence/topic-overlap.js";
// M-160 — os appends determinísticos do motor (crédito da fonte, link, funil
// de DM) são boilerplate idêntico em todo post e NUNCA devem entrar numa
// comparação de conteúdo. Fonte única: a mesma função que a trava de CTA usa.
import { stripSystemAppends } from "./strip-system-appends.js";

/** Janela de proteção da camada 2 (dias). Alinhada ao M-185. */
export const DUPLICATE_WINDOW_DAYS = 5;

/**
 * Limiar de sobreposição entre LEGENDAS FINAIS para considerar duplicata.
 *
 * CALIBRADO COM MEDIÇÃO, não com estimativa. A primeira versão deste arquivo
 * chutou 0.45 sobre Jaccard e o teste com os dados reais reprovou: a duplicata
 * do Qwen dava 0.1875 — abaixo do próprio limiar que eu tinha inventado.
 *
 * Números medidos (legendas reais de produção, ver o teste):
 *
 *                                    Jaccard   sobreposição
 *   duplicata real (Qwen A × B)       0.1875      0.4091
 *   pior par legítimo do mesmo nicho  0.0625      0.1000
 *
 * Jaccard divide pela UNIÃO, então pune textos de tamanhos diferentes — e as
 * duas legendas tinham 22 e 31 tokens fortes. A pergunta certa aqui não é
 * "que fração do vocabulário total é comum?", e sim "o núcleo temático de uma
 * está contido na outra?". Isso é o coeficiente de sobreposição
 * (Szymkiewicz–Simpson): |A ∩ B| / min(|A|, |B|).
 *
 * 0.30 fica com folga dos dois lados: 36% abaixo da duplicata real e 3x acima
 * do pior par legítimo.
 */
export const CAPTION_DUPLICATE_THRESHOLD = 0.3;

/**
 * Mínimo de tokens fortes para a sobreposição significar algo.
 *
 * O coeficiente de sobreposição tem um ponto cego oposto ao do Jaccard: com
 * textos curtíssimos ele satura em 1.0 (3 tokens, todos presentes no outro =
 * "idêntico"). Abaixo deste piso o guard não opina.
 */
export const MIN_TOKENS_FOR_OVERLAP = 6;

/**
 * Mínimo de tokens EM COMUM (contagem absoluta) para acusar duplicata.
 *
 * A segunda condição, e a que de fato separa. Medido nos dados reais:
 *
 *   duplicata real (Qwen A × B)   9 tokens comuns   china qwen 8-max
 *                                                   proteinas chips nivel max…
 *   pior falso positivo           2 tokens comuns   "video", "acha"
 *   demais falsos                 1 token comum     "grok" / "prepare-se"
 *
 * A proporção sozinha não bastava: o pior falso dava 0.250 contra 0.375 da
 * duplicata — 0.05 de folga de cada lado do limiar, apertado demais para
 * confiar. Isso acontece porque legenda curta tem `min()` pequeno, então dois
 * tokens genéricos já produzem proporção alta. A contagem absoluta não sofre
 * disso: 9 contra 2 é 4,5x de separação.
 *
 * Exigir AS DUAS condições cobre os dois modos de erro — proporção alta com
 * pouca substância, e muita substância comum diluída num texto longo.
 *
 * Observação honesta: 2 dos 9 tokens da duplicata ("acha", "dessa") vêm da CTA
 * boilerplate "O que você acha dessa...", não do assunto. Mesmo descontando,
 * sobram 7 tokens de conteúdo real contra 2 do pior falso.
 */
export const MIN_SHARED_TOKENS = 4;

// ────────────────────────────────────────────────────────────────────────
// CAMADA 1 — chaves de identidade EXATA
// ────────────────────────────────────────────────────────────────────────

/** CDN de mídia do X (mesma régua do TWIMG_RE de x-watchlist.ts). */
const TWIMG_HOST_RE = /(^|\.)twimg\.com$/i;

/**
 * Vídeo no CDN do X: `/<família>/<id da mídia>/…`. O que vem depois do id é a
 * VARIANTE — `/vid/avc1/1920x1080/<arquivo>.mp4`, `/pu/vid/…` no vídeo enviado
 * pelo usuário, `/pl/<lista>.m3u8` no streaming — e cada resolução tem o seu
 * arquivo. O GIF (`tweet_video`) é um arquivo só: ali o "id" é o próprio nome.
 */
const TWIMG_MEDIA_PATH_RE =
  /^\/(amplify_video|ext_tw_video|tweet_video)\/([^/]+)/i;

/**
 * Normaliza a URL do vídeo para servir de chave. PURA.
 *
 * A query string do twimg carrega `?tag=29`, que varia entre respostas da API
 * para o MESMO arquivo — compará-la crua produziria falso negativo.
 *
 * Fase 14 (1a) — NO CDN DO X A CHAVE É A MÍDIA, NÃO O ARQUIVO. Até aqui a
 * chave era host + caminho inteiro, e funcionava porque todo mundo gravava a
 * mesma variante (a principal do fxtwitter, a maior). A varredura passou a
 * gravar a melhor variante de até 1080p (x-watchlist.ts), enquanto o painel
 * (web/lib/x-video.ts) e as linhas antigas guardam a principal, que chega a
 * 4K: o mesmo clipe com duas URLs não colidia, e o piloto podia publicar de
 * novo um vídeo já usado. O id da mídia é atribuído pelo próprio X e é igual
 * em todas as variantes — a chave vira `host/família/id`. Como a chave é
 * calculada na leitura, vale também para o que já está gravado.
 *
 * Fora do CDN do X (ou num caminho do CDN que não seja de vídeo conhecido)
 * segue host + caminho inteiro, como antes.
 *
 * Devolve null para entrada vazia/inválida: sem chave é melhor que chave
 * errada (uma chave "" casaria com todo candidato sem vídeo).
 */
export function normalizeMediaKey(
  videoUrl: string | null | undefined
): string | null {
  const raw = (videoUrl ?? "").trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (TWIMG_HOST_RE.test(u.hostname)) {
      const midia = TWIMG_MEDIA_PATH_RE.exec(u.pathname);
      if (midia) return `${u.host}/${midia[1]}/${midia[2]}`.toLowerCase();
    }
    return `${u.host}${u.pathname}`.toLowerCase();
  } catch {
    // Não é URL absoluta — usa o texto cru sem query string.
    const semQuery = raw.split("?")[0].trim().toLowerCase();
    return semQuery.length > 0 ? semQuery : null;
  }
}

/** Marcador que o x-watchlist usa ao concatenar o post citado no título. */
const QUOTE_MARKER = "[post citado]";

/**
 * Extrai o texto do post CITADO de dentro do título do candidato. PURA.
 *
 * O `src/intelligence/x-watchlist.ts` monta o título como
 * `${texto}\n\n[post citado] ${textoCitado}` — o quote existe, mas só como
 * string concatenada. Dois autores comentando o MESMO anúncio produzem textos
 * externos completamente diferentes e um trecho citado IDÊNTICO. É esse
 * trecho que identifica a notícia.
 *
 * Devolve null quando não há citação.
 */
export function extractQuotedPost(
  title: string | null | undefined
): string | null {
  const raw = (title ?? "").trim();
  if (!raw) return null;
  const i = raw.indexOf(QUOTE_MARKER);
  if (i === -1) return null;
  const quoted = raw.slice(i + QUOTE_MARKER.length).trim();
  // Citação curta demais não identifica nada (e casaria por acidente).
  return quoted.length >= 12 ? quoted.toLowerCase() : null;
}

/**
 * M-202 — VOCABULÁRIO DO DOMÍNIO que NÃO identifica assunto.
 *
 * CASO REAL (08/08): o post do Seedance 2.5 no CapCut foi barrado como
 * duplicata por "4 termos em comum: criar, segundos, audio, sincronizado".
 * Nenhum é assunto — é o vocabulário que TODO post sobre vídeo gerado por IA
 * usa. Numa conta de nicho, essas palavras aparecem em quase toda legenda e
 * viram interseção de graça, exatamente como o crédito da fonte fazia antes
 * do M-197b.
 *
 * A régua correta pergunta "as mesmas ENTIDADES aparecem nos dois?" — nomes
 * de produto, empresa, pessoa. "Qwen", "Alibaba", "Seedance" identificam uma
 * notícia; "criar" e "segundos" não identificam nada.
 *
 * Lista deliberadamente restrita ao vocabulário genérico do NICHO (vídeo/IA):
 * palavra fora dele continua contando, para não cegar a trava.
 */
const DOMAIN_STOPWORDS = new Set([
  // produção de vídeo/áudio
  "video", "videos", "audio", "som", "clipe", "clipes", "cena", "cenas",
  "imagem", "imagens", "foto", "fotos", "frame", "frames", "render",
  "sincronizado", "sincronizada", "qualidade", "resolucao", "duracao",
  "segundo", "segundos", "minuto", "minutos", "hora", "horas",
  // verbos de ação genéricos do nicho
  "criar", "criacao", "gerar", "geracao", "editar", "edicao", "produzir",
  "usar", "fazer", "permite", "permitem", "consegue", "conseguem",
  // adjetivos de hype (não distinguem notícia)
  "novo", "nova", "novos", "novas", "melhor", "melhores", "incrivel",
  "insano", "insana", "impressionante", "gratuito", "gratuita", "gratis",
  // termos guarda-chuva do nicho
  "ferramenta", "ferramentas", "plataforma", "recurso", "recursos",
  "modelo", "modelos", "versao", "update", "atualizacao", "lancamento",
]);

/** Shape mínimo do candidato para a checagem de identidade. */
export interface CandidateIdentity {
  videoUrl?: string | null;
  title?: string | null;
  sourceUrl?: string | null;
}

/**
 * Chaves de identidade EXATA de um candidato. PURA.
 *
 * Duas notícias que compartilhem QUALQUER uma destas chaves são o mesmo
 * material. Não são heurísticas: são igualdade de string sobre um id que a
 * própria plataforma de origem atribuiu.
 */
export function candidateIdentityKeys(c: CandidateIdentity): string[] {
  const keys: string[] = [];
  const media = normalizeMediaKey(c.videoUrl);
  if (media) keys.push(`media:${media}`);
  const quote = extractQuotedPost(c.title);
  if (quote) keys.push(`quote:${quote}`);
  const src = (c.sourceUrl ?? "").trim().toLowerCase();
  if (src) keys.push(`src:${src}`);
  return keys;
}

/**
 * O candidato compartilha identidade com algum já usado? PURA.
 *
 * Devolve a chave que colidiu (para log legível) ou null.
 */
export function findIdentityCollision(
  candidate: CandidateIdentity,
  jaUsados: CandidateIdentity[]
): { key: string; against: CandidateIdentity } | null {
  const keys = new Set(candidateIdentityKeys(candidate));
  if (keys.size === 0) return null;
  for (const usado of jaUsados) {
    for (const k of candidateIdentityKeys(usado)) {
      if (keys.has(k)) return { key: k, against: usado };
    }
  }
  return null;
}

// ────────────────────────────────────────────────────────────────────────
// CAMADA 2 — semelhança da legenda final
// ────────────────────────────────────────────────────────────────────────

/**
 * Expande tokens para casar VARIAÇÕES DE GRAFIA DE UM MESMO PRODUTO. PURA.
 *
 * O caso que motivou: "Qwen3.8-Max", "Qwen 3.8", "#qwen3.8max" e "#qwen38max"
 * são a mesma coisa escrita de quatro jeitos. A tokenização do M-185 os quebra
 * em conjuntos disjuntos:
 *   "Qwen3.8-Max" → ["qwen3", "8-max"]
 *   "Qwen 3.8"    → ["qwen"]          (o "3" e o "8" caem por serem curtos)
 * Nenhum token em comum, embora seja o mesmo modelo.
 *
 * A expansão emite, ao lado do token original, cada sequência ALFABÉTICA de
 * 3+ letras contida nele. Assim "qwen3" e "qwen38max" passam a compartilhar
 * "qwen", e "8-max" contribui "max".
 *
 * Só ADICIONA tokens — nunca remove — então nada que já casava deixa de casar.
 */
export function expandEntityTokens(tokens: string[]): string[] {
  const out = new Set<string>(tokens);
  for (const tok of tokens) {
    // Só mexe em token que MISTURA letra e dígito (nome de modelo/versão).
    // "anthropic" puro não gera nada novo; "qwen3" gera "qwen".
    if (!/[a-z]/.test(tok) || !/[0-9]/.test(tok)) continue;
    for (const parte of tok.split(/[^a-z]+/)) {
      if (parte.length >= 3) out.add(parte);
    }
  }
  return [...out];
}

/**
 * Sobreposição entre duas LEGENDAS FINAIS. PURA.
 *
 * Coeficiente de Szymkiewicz–Simpson: |A ∩ B| / min(|A|, |B|). Ver a nota do
 * CAPTION_DUPLICATE_THRESHOLD para o porquê de não ser Jaccard aqui.
 *
 * Reusa a tokenização do M-185 (stopwords PT-BR/EN já calibradas) e aplica a
 * expansão de entidade em cima. Não duplica a lista de stopwords: uma segunda
 * cópia divergiria da primeira no próximo ajuste.
 *
 * Devolve 0 quando qualquer um dos lados fica abaixo de MIN_TOKENS_FOR_OVERLAP
 * — texto curto satura a métrica e produziria bloqueio por acidente.
 */
export function captionSimilarity(a: string, b: string): number {
  return compareCaptions(a, b).score;
}

/**
 * Comparação completa entre duas legendas: a proporção E o tamanho da
 * interseção. PURA.
 *
 * Exposta separada de `captionSimilarity` porque o veredito precisa das duas
 * medidas — e porque ver os tokens compartilhados é o que torna um bloqueio
 * auditável em vez de um número mágico no log.
 */
export function compareCaptions(
  a: string,
  b: string
): { score: number; shared: string[] } {
  // M-197b — TIRA OS APPENDS DO MOTOR ANTES DE COMPARAR.
  //
  // BUG REAL EM PRODUÇÃO (07/08): o post do MiniMax-H3 foi bloqueado como
  // duplicata de um sobre "Kids Now Vs Me Back Then" — assuntos sem nenhuma
  // relação. Os 6 "termos em comum" eram `video, via, fonte, original, https,
  // status`: TODOS do bloco de crédito que o motor anexa em todo post do
  // radar ("🎥 via @autor — X" + "Fonte original: https://x.com/…/status/…").
  //
  // Boilerplate idêntico em 100% dos posts é o pior insumo possível para uma
  // métrica de semelhança — ele fabrica interseção onde não há assunto comum.
  // O M-160 já tinha aprendido isso na trava de CTA e criou o
  // `stripSystemAppends` exatamente para esse fim; eu não o usei aqui.
  // ORDEM IMPORTA: o piso mede se o texto tem SUBSTÂNCIA (é uma legenda de
  // verdade, não um fragmento), então é aferido sobre os tokens completos.
  // A COMPARAÇÃO usa só o que identifica assunto — sem o vocabulário do
  // nicho. Medir o piso depois do filtro zerava textos legítimos: o título
  // "Alibaba's Qwen 3.8 mocks the US in announcement video" sobra com 5
  // tokens específicos e caía fora por 1.
  const brutoA = expandEntityTokens(extractStrongTokens(stripSystemAppends(a)));
  const brutoB = expandEntityTokens(extractStrongTokens(stripSystemAppends(b)));
  if (
    brutoA.length < MIN_TOKENS_FOR_OVERLAP ||
    brutoB.length < MIN_TOKENS_FOR_OVERLAP
  ) {
    return { score: 0, shared: [] };
  }
  const semDominio = (t: string[]) => t.filter((x) => !DOMAIN_STOPWORDS.has(x));
  const ta = semDominio(brutoA);
  const tb = semDominio(brutoB);
  if (ta.length === 0 || tb.length === 0) return { score: 0, shared: [] };
  const setA = new Set(ta);
  const setB = new Set(tb);
  const shared = [...setA].filter((t) => setB.has(t));
  const menor = Math.min(setA.size, setB.size);
  return { score: menor === 0 ? 0 : shared.length / menor, shared };
}

/** Post já existente contra o qual comparamos. */
export interface ExistingPost {
  id: string;
  caption: string | null;
}

export interface DuplicateVerdict {
  /** Post recente que a nova publicação estaria repetindo. */
  duplicateOfId: string;
  score: number;
  /** Tokens compartilhados — é o que torna o bloqueio auditável. */
  shared: string[];
  /** Frase pronta para o log e para o aviso no card. */
  reason: string;
}

/**
 * A publicação prestes a ir ao ar repete alguma das recentes? PURA.
 *
 * Compara a legenda FINAL — o único artefato que existe em todos os caminhos
 * (radar, geração normal, post manual do painel, o que vier depois). É o que
 * torna esta camada uma rede de verdade e não mais um filtro de origem.
 *
 * Conservador por construção: legenda vazia ou sem tokens fortes NÃO bloqueia.
 * Preso entre publicar repetido e segurar um post legítimo, a escolha é do
 * humano — o publish marca para revisão em vez de descartar.
 */
/**
 * Decisão de bloqueio no publish, com o EFEITO pronto para o banco. PURA.
 *
 * Existe separada de `findCaptionDuplicate` para que a task do Trigger fique
 * só com I/O — query dos recentes, aplicar o update — e toda a decisão viva
 * num lugar testável. O `null` significa "pode publicar".
 *
 * Devolve exatamente o objeto do `.set()` do update para que o teste trave o
 * efeito REAL (status + motivo que o dono lê no card), não uma aproximação.
 */
export function evaluateDuplicateBlock(
  pub: { id: string; caption: string | null },
  recentes: ExistingPost[]
): { update: { status: "failed"; failureReason: string }; verdict: DuplicateVerdict } | null {
  const dup = findCaptionDuplicate(pub.caption, recentes);
  if (!dup) return null;
  return {
    update: { status: "failed", failureReason: dup.reason },
    verdict: dup,
  };
}

export function findCaptionDuplicate(
  caption: string | null | undefined,
  recentes: ExistingPost[],
  threshold: number = CAPTION_DUPLICATE_THRESHOLD
): DuplicateVerdict | null {
  const texto = (caption ?? "").trim();
  if (!texto) return null;
  if (extractStrongTokens(texto).length === 0) return null;

  let pior: DuplicateVerdict | null = null;
  for (const post of recentes) {
    const outra = (post.caption ?? "").trim();
    if (!outra) continue;
    const { score, shared } = compareCaptions(texto, outra);
    // AS DUAS condições: proporção alta E substância comum suficiente.
    if (score < threshold || shared.length < MIN_SHARED_TOKENS) continue;
    if (!pior || score > pior.score) {
      pior = {
        duplicateOfId: post.id,
        score,
        shared,
        reason:
          `[Semelhança] Este post parece falar do mesmo assunto de um recente ` +
          `(${shared.length} termos em comum: ${shared.slice(0, 6).join(", ")}` +
          `${shared.length > 6 ? "…" : ""}). Ele FOI publicado — a partir do ` +
          `M-202 a duplicata é evitada na ESCOLHA do candidato, não barrada no ` +
          `fim, porque rede vazia custa mais que post parecido.`,
      };
    }
  }
  return pior;
}
