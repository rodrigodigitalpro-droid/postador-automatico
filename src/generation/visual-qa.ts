// src/generation/visual-qa.ts
//
// M-126 — EDITOR-CHEFE VISUAL: revisão MULTIMODAL do POST FINAL MONTADO.
//
// POR QUÊ: o pipeline inteiro gerava ÀS CEGAS — o quality-gate lê só o TEXTO,
// o anti-slop é determinístico sobre texto, e a cascata de imagem confia na
// query. NINGUÉM olhava o resultado MONTADO (imagem renderizada + legenda
// juntos), que é o que o seguidor vê. Foi assim que publicamos uma foto de
// LIVRO físico num post "PARE DE LER PDF GIGANTE" (o objeto do gancho é uma
// TELA, não papel), um selo da OpenAI num post cuja tese critica depender do
// ChatGPT, e legendas que prometem "um truque com o Gemini" sem nunca ensinar
// o truque. Este módulo manda os PIXELS dos slides + a legenda pro Gemini
// multimodal com a régua do fundador e devolve um veredito estruturado.
//
// FILOSOFIA DE FALHA (igual quality-gate): QUALQUER erro (sem chave, rede,
// quota, JSON fora do contrato) → null = "juiz indisponível" e o chamador
// segue o fluxo atual intacto — a revisão NUNCA derruba a produção. Reprovação
// também não derruba: o chamador força a publication pra 'pending' com as
// notas do juiz (ver applyVisualQaToPublication) — post reprovado NUNCA
// publica sozinho, mas SEMPRE chega à fila pra revisão humana.
//
// CUSTO (free tier é o binding constraint): 1 chamada multimodal por post
// produzido (2 quando há retry dirigido). Kill-switch VISUAL_QA=off desliga
// tudo sem redeploy; modelo via VISUAL_QA_MODEL. Reusa o withModelFallback do
// gemini-client (429 → backoff + flash-lite, pool de quota separado).
import { GoogleGenerativeAI } from "@google/generative-ai";
import { withModelFallback } from "./gemini-client.js";
import { envFlag } from "../config/env.js";

/** Modelo do juiz visual (multimodal). Override por env sem redeploy. */
const VISUAL_QA_MODEL = process.env.VISUAL_QA_MODEL ?? "gemini-2.5-flash";

/** Teto de imagens por revisão — protege memória (base64 inline) e cota. */
export const VISUAL_QA_MAX_IMAGES = 10;

/** Nota mínima de scroll-stopper: abaixo disto o post reprova (régua (f)). */
export const VISUAL_QA_MIN_SCROLL_STOPPER = 5;

/** Prefixo das notas do juiz em publications.qualityNotes (visível no painel). */
export const VISUAL_QA_NOTE_PREFIX = "[Editor visual] ";

/** Classes de problema que o juiz aponta (contrato do JSON de resposta).
 * M-127 — "reel-estatico" é exclusivo da variante de REEL: frames que parecem
 * SLIDES DE CARROSSEL parados (texto grande em card estático) em vez de cenas
 * de vídeo reais — a queixa literal do fundador ("os mesmos slides dos
 * carrosséis formando o vídeo"). O juiz de image/carousel nunca o emite (não
 * está no prompt dele), então adicioná-lo aqui não muda nada nos formatos. */
export type VisualQaIssueType =
  | "imagem-incoerente"
  | "marca-terceiro"
  | "legibilidade"
  | "tease-sem-entrega"
  | "cta-dupla"
  | "reel-estatico"
  | "outro";

const ISSUE_TYPES: ReadonlySet<string> = new Set([
  "imagem-incoerente",
  "marca-terceiro",
  "legibilidade",
  "tease-sem-entrega",
  "cta-dupla",
  "reel-estatico",
  "outro",
]);

/**
 * Tipos que REPROVAM sozinhos (regra dura do fundador): imagem que não conversa
 * com o gancho, marca de terceiro sem relação, promessa sem entrega e (M-127)
 * reel que é slide de carrossel disfarçado. CTA dupla e legibilidade pesam via
 * o pass do modelo/scrollStopper, mas não vetam deterministicamente (o juiz
 * decide a gravidade).
 */
const BLOCKING_ISSUE_TYPES: ReadonlySet<string> = new Set([
  "imagem-incoerente",
  "marca-terceiro",
  "tease-sem-entrega",
  "reel-estatico",
]);

/**
 * M-137 — o veredito carrega alguma issue BLOQUEANTE (classe honestidade/
 * marca/incoerência)? Usada pelo retry de slot ("agenda nunca fura") pra
 * distinguir reprovação SUBJETIVA (só scroll-stopper baixo — pode publicar a
 * melhor tentativa) de reprovação DURA (nunca publica sozinho). PURA.
 */
export function verdictHasBlockingIssue(verdict: VisualQaVerdict): boolean {
  return verdict.issues.some((i) => BLOCKING_ISSUE_TYPES.has(i.type));
}

/** Tipos cujo `fix` é uma NOVA query de imagem (candidatos a retry dirigido). */
const IMAGE_ISSUE_TYPES: ReadonlySet<string> = new Set([
  "imagem-incoerente",
  "marca-terceiro",
]);

export interface VisualQaIssue {
  /** Índice 0-based da imagem com problema; null = legenda/post inteiro. */
  slideIndex: number | null;
  type: VisualQaIssueType;
  /** 1 frase em pt-BR descrevendo o problema. */
  detail: string;
  /** Instrução ACIONÁVEL: query de imagem EN (tipos de imagem) ou conserto da copy. */
  fix: string;
}

export interface VisualQaVerdict {
  pass: boolean;
  /** 0-10 — "isso pararia o scroll de quem segue o nicho?" */
  scrollStopper: number;
  issues: VisualQaIssue[];
}

export interface VisualQaInput {
  /** Slides RENDERIZADOS na ordem (slide 1 = capa). PNG por padrão. */
  images: Buffer[];
  caption: string;
  format: "image" | "carousel";
  niche: string;
  /** MIME das imagens (default "image/png" — é o que as tasks renderizam). */
  mimeType?: string;
  /**
   * M-179 — template do carrossel. "typographic" (tweet em slides, ZERO foto)
   * muda a régua (a): não se exige "o objeto do gancho NA imagem" (não há foto);
   * julga-se legibilidade/hierarquia/entrega/CTA/scroll-stopper. Ausente → régua
   * antiga (com foto), preservando image e carrosséis legados.
   */
  template?: string;
}

/**
 * PROMPT DO JUIZ = A RÉGUA DO FUNDADOR. Checklist objetivo de editor-chefe
 * brasileiro exigente — cada item nasceu de um erro REAL publicado. PURA
 * (exportada p/ teste).
 */
export function buildVisualQaPrompt(input: {
  caption: string;
  format: "image" | "carousel";
  niche: string;
  imageCount: number;
  /** M-179 — "typographic" muda a régua (a): sem exigência de foto coerente. */
  template?: string;
}): string {
  const plural = input.imageCount === 1 ? "1 imagem" : `${input.imageCount} imagens`;
  const isTypographic = input.template === "typographic";

  // M-179 — no carrossel TIPOGRÁFICO não existe foto: a régua "o objeto do
  // gancho está NA imagem, literal" não se aplica (não há imagem a julgar por
  // coerência). Julga-se o DESIGN tipográfico: legibilidade, hierarquia, entrega
  // da promessa, CTA única e scroll-stopper. As DEMAIS réguas NÃO afrouxam.
  const ruleAB = isTypographic
    ? `(a) DESIGN TIPOGRÁFICO (M-179 — este é um carrossel de TEXTO, sem foto): cada slide é tipografia grande sobre a identidade escura da marca (ciano+violeta). Julgue a HIERARQUIA e a LEITURA: a CAPA é um GANCHO curto (curiosity gap) que faz querer deslizar? O MIOLO traz UMA ideia por slide, sem parede de texto? NÃO exija foto nem "objeto do gancho na imagem" — aqui NÃO há foto, então NUNCA aponte "imagem-incoerente" por falta de foto. Um slide de texto bem hierarquizado é CORRETO.

(b) MARCAS DE TERCEIROS: como não há foto de fundo, só aponte "marca-terceiro" se um logo/marca de terceiro tiver sido DESENHADO no slide SEM relação com o tema (raro no tipográfico). Texto puro sobre o gradiente da marca NÃO é marca de terceiro.`
    : `(a) COERÊNCIA DA IMAGEM: a imagem de cada slide responde "sobre o que é este post?" em MEIO SEGUNDO, sem ler uma palavra? O OBJETO do gancho está NA imagem — literal, não metáfora nem conceito adjacente? Caso real que virou regra: um post "PARE DE LER PDF GIGANTE" saiu com foto de LIVRO físico — PDF é TELA (notebook/celular exibindo um documento), NUNCA livro de papel. Se o gancho fala de um objeto/cena, a foto tem que MOSTRAR esse objeto/cena.

(b) MARCAS DE TERCEIROS: algum logo, marca ou produto de TERCEIRO está visível SEM relação com o tema do slide? Casos reais: logo do WordPress ao fundo de um post que não fala de WordPress; o livro "You Are a Badass" numa foto de mesa; selo da OpenAI num post cuja tese CRITICA depender do ChatGPT. Marca visível só é aceitável quando o slide É sobre ela.`;

  const surface = isTypographic ? "os slides tipográficos" : "a foto";
  const scrollNote = isTypographic
    ? `(a CAPA tipográfica pára o scroll pelo GANCHO + a identidade forte da marca, não por foto)`
    : ``;

  return `Você é o EDITOR-CHEFE VISUAL de uma marca brasileira de social media — exigente, direto e impossível de enganar. Você recebe o POST FINAL MONTADO exatamente como o seguidor verá no Instagram: as imagens RENDERIZADAS dos slides (na ordem em que aparecem; a primeira é a CAPA) + a legenda. Nicho da conta: ${input.niche}. Formato: ${input.format} (${plural})${isTypographic ? " — carrossel TIPOGRÁFICO (tweet em slides, SEM foto; identidade própria da marca)" : ""}.

Julgue com o checklist abaixo. Erros que um humano vê em 2 segundos NÃO podem passar:

${ruleAB}

(c) LEGIBILIDADE: todo texto sobreposto está legível? Alguma linha colide com ${surface}, some no fundo, transborda ou aparece cortada?

(d) ENTREGA DA PROMESSA: a legenda (ou os slides) promete algo e ENTREGA o como — o passo/resultado concreto? Se promete "um truque com o Gemini", o resultado tem que estar ENTREGUE (o que a ferramenta faz + por que importa). Tease sem entrega é reprovação imediata.

(e) CTA: existe UMA só chamada de ação? Duas CTAs concorrentes ("comenta!" + "me segue") se canibalizam — aponte como issue.

(f) SCROLL-STOPPER (0-10): honestamente, isso pararia o scroll de quem segue o nicho "${input.niche}"? 0 = passa reto; 10 = para, lê e salva. ${scrollNote} Seja honesto — nota inflada engana só a nós mesmos.

LEGENDA DO POST:
"""
${input.caption}
"""

Responda APENAS com JSON válido (sem markdown), EXATAMENTE neste formato:
{"pass": <boolean>, "scrollStopper": <0-10>, "issues": [{"slideIndex": <índice 0-based da imagem com problema, ou null quando o problema é da legenda/post inteiro>, "type": "imagem-incoerente"|"marca-terceiro"|"legibilidade"|"tease-sem-entrega"|"cta-dupla"|"outro", "detail": "<1 frase em pt-BR: qual é o problema>", "fix": "<instrução ACIONÁVEL: ${isTypographic ? "para o carrossel tipográfico o fix é a correção concreta da COPY/hierarquia (nunca uma query de foto — não há foto)" : "quando type é imagem-incoerente ou marca-terceiro, dê a NOVA QUERY de busca de imagem EM INGLÊS com 2-4 palavras (ex.: 'pdf document laptop screen'); nos demais tipos, a correção concreta da copy"}>"}]}

Regras do veredito: pass=false se houver QUALQUER issue de tipo imagem-incoerente, marca-terceiro ou tease-sem-entrega, OU se scrollStopper < ${VISUAL_QA_MIN_SCROLL_STOPPER}. Post sem problemas → "issues": [].`;
}

/**
 * Parse PURO e tolerante do veredito (testável sem rede). Aceita fences de
 * markdown e texto sujo em volta do JSON. Fora do contrato → null (juiz
 * indisponível — o chamador segue o fluxo intacto).
 *
 * DEFESA DUPLA: a regra de reprovação é REAPLICADA deterministicamente aqui —
 * mesmo que o modelo diga pass=true, QUALQUER issue de imagem/marca/tease ou
 * scrollStopper < 5 reprova. O modelo aponta os problemas; quem decide é o
 * código (o juiz não se auto-aprova).
 */
export function parseVisualQaVerdict(raw: string): VisualQaVerdict | null {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\n?/, "")
    .replace(/\n?```$/, "");

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    // Extrai o maior bloco {...} plausível (texto antes/depois do JSON).
    const first = cleaned.indexOf("{");
    const last = cleaned.lastIndexOf("}");
    if (first === -1 || last <= first) return null;
    try {
      parsed = JSON.parse(cleaned.slice(first, last + 1));
    } catch {
      return null;
    }
  }

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }
  const obj = parsed as Record<string, unknown>;

  if (typeof obj.pass !== "boolean") return null;

  const rawScore =
    typeof obj.scrollStopper === "number"
      ? obj.scrollStopper
      : typeof obj.scrollStopper === "string"
        ? Number(obj.scrollStopper)
        : NaN;
  if (!Number.isFinite(rawScore)) return null;
  const scrollStopper = Math.max(0, Math.min(10, Math.round(rawScore)));

  const issues: VisualQaIssue[] = [];
  if (Array.isArray(obj.issues)) {
    for (const it of obj.issues) {
      if (!it || typeof it !== "object") continue;
      const rec = it as Record<string, unknown>;
      const type = ISSUE_TYPES.has(String(rec.type))
        ? (String(rec.type) as VisualQaIssueType)
        : "outro";
      const idx =
        typeof rec.slideIndex === "number" &&
        Number.isInteger(rec.slideIndex) &&
        rec.slideIndex >= 0
          ? rec.slideIndex
          : null;
      const detail = typeof rec.detail === "string" ? rec.detail.trim() : "";
      const fix = typeof rec.fix === "string" ? rec.fix.trim() : "";
      // Issue sem descrição nenhuma não é acionável — descarta.
      if (!detail && !fix) continue;
      issues.push({ slideIndex: idx, type, detail, fix });
    }
  }

  const hasBlockingIssue = issues.some((i) => BLOCKING_ISSUE_TYPES.has(i.type));
  const pass =
    obj.pass && !hasBlockingIssue && scrollStopper >= VISUAL_QA_MIN_SCROLL_STOPPER;

  return { pass, scrollStopper, issues };
}

/**
 * O `fix` é uma query de imagem USÁVEL? A régua pede 2-4 palavras EM INGLÊS;
 * aceitamos 1-6 (o modelo às vezes estica) mas rejeitamos frase solta — uma
 * "correção de copy" jogada no fix de imagem NÃO deve virar query de busca.
 * PURA (exportada p/ teste).
 */
export function isImageFixQuery(fix: string): boolean {
  const q = (fix ?? "").trim();
  if (!q || q.length > 60) return false;
  const words = q.split(/\s+/);
  if (words.length < 1 || words.length > 6) return false;
  // Palavras "de busca": letras/dígitos/hífen/apóstrofo — sem pontuação de frase.
  return words.every((w) => /^[a-z0-9][a-z0-9'-]*$/i.test(w));
}

/**
 * Seleciona os slides que merecem o RETRY DIRIGIDO: issues de imagem
 * (imagem-incoerente/marca-terceiro) com slideIndex válido e fix que é uma
 * query de busca usável. Dedup por slide (a 1ª issue vence). PURA.
 */
export function selectImageRetryTargets(
  verdict: VisualQaVerdict,
  slideCount: number
): { slideIndex: number; query: string }[] {
  const seen = new Set<number>();
  const targets: { slideIndex: number; query: string }[] = [];
  for (const issue of verdict.issues) {
    if (!IMAGE_ISSUE_TYPES.has(issue.type)) continue;
    if (issue.slideIndex === null) continue;
    if (issue.slideIndex < 0 || issue.slideIndex >= slideCount) continue;
    if (seen.has(issue.slideIndex)) continue;
    if (!isImageFixQuery(issue.fix)) continue;
    seen.add(issue.slideIndex);
    targets.push({ slideIndex: issue.slideIndex, query: issue.fix.trim() });
  }
  return targets;
}

/** Tipos cujo `fix` é conserto de COPY (legenda), não query de imagem. */
const CAPTION_ISSUE_TYPES: ReadonlySet<string> = new Set([
  "tease-sem-entrega",
  "cta-dupla",
]);

/**
 * M-166 (red-team) — LINHA DA HONESTIDADE no re-julgamento: um reJudge
 * disparado (ex.: só pela reescrita da legenda) pode, por variância do
 * modelo, "aprovar" um carrossel cuja issue BLOQUEANTE de IMAGEM nunca foi
 * consertada (slide fora dos re-renders). Este merge re-injeta no veredito
 * final as issues bloqueantes de imagem do veredito ORIGINAL cujos slides
 * NÃO foram re-renderizados — e derruba o pass se alguma voltar. PURA.
 */
export function mergeUnfixedBlockingImageIssues(
  original: VisualQaVerdict,
  reJudged: VisualQaVerdict,
  retriedSlides: ReadonlySet<number>
): VisualQaVerdict {
  const unfixed = original.issues.filter(
    (i) =>
      IMAGE_ISSUE_TYPES.has(i.type) &&
      BLOCKING_ISSUE_TYPES.has(i.type) &&
      i.slideIndex !== null &&
      !retriedSlides.has(i.slideIndex) &&
      // não duplica se o re-julgamento já a re-flagou por conta própria
      !reJudged.issues.some(
        (j) => j.type === i.type && j.slideIndex === i.slideIndex
      )
  );
  if (unfixed.length === 0) return reJudged;
  return {
    pass: false,
    scrollStopper: reJudged.scrollStopper,
    issues: [...reJudged.issues, ...unfixed],
  };
}

/**
 * M-166 — CRÍTICA DE LEGENDA acionável do veredito: junta detail+fix das
 * issues TEXTUAIS (tease-sem-entrega/cta-dupla — o retry dirigido de imagem
 * não as conserta, e eram elas que faziam o re-julgamento reprovar de novo e
 * o M-137 gerar um POST DUPLICADO no slot). null = nada textual a consertar.
 * PURA.
 */
export function selectCaptionCritique(verdict: VisualQaVerdict): string | null {
  const parts = verdict.issues
    .filter((i) => CAPTION_ISSUE_TYPES.has(i.type))
    .map((i) => `${i.detail} Conserto: ${i.fix}`.trim())
    .filter((s) => s.length > 0);
  if (parts.length === 0) return null;
  return parts.join(" | ").slice(0, 900);
}

/**
 * Resumo humano (pt-BR, 1 linha) do veredito reprovado — vai pro
 * qualityNotes/logs. Limita a 4 issues pra caber no painel. PURA.
 */
export function summarizeVisualQaVerdict(verdict: VisualQaVerdict): string {
  const head = `reprovado no pente-fino visual (scroll-stopper ${verdict.scrollStopper}/10)`;
  const parts = verdict.issues.slice(0, 4).map((i) => {
    const where = i.slideIndex !== null ? `slide ${i.slideIndex + 1}: ` : "";
    const fix = i.fix ? ` (fix: ${i.fix})` : "";
    return `${where}${i.type} — ${i.detail}${fix}`;
  });
  return parts.length > 0 ? `${head}: ${parts.join("; ")}` : `${head}.`;
}

/**
 * DECISÃO DE INTEGRAÇÃO (pura, testável): aplica o veredito do juiz ao status/
 * notas da publication ANTES do insert. Reprovado → força 'pending' (post
 * reprovado NUNCA publica sozinho — vale sobre 'auto' e 'gate') e anexa as
 * notas com o prefixo "[Editor visual] " ao qualityNotes existente (o do
 * quality-gate, quando houver). pass ou null (juiz indisponível) → intacto.
 */
export function applyVisualQaToPublication(input: {
  status: "pending" | "approved";
  qualityNotes: string | null;
  verdict: VisualQaVerdict | null | undefined;
}): { status: "pending" | "approved"; qualityNotes: string | null } {
  const { status, qualityNotes, verdict } = input;
  if (!verdict || verdict.pass) return { status, qualityNotes };
  const note = VISUAL_QA_NOTE_PREFIX + summarizeVisualQaVerdict(verdict);
  return {
    status: "pending",
    qualityNotes: qualityNotes ? `${qualityNotes} ${note}` : note,
  };
}

/**
 * M-127 — kill-switch consultável do juiz (mesmo VISUAL_QA do M-126, default
 * LIGADO). Exportado pra o video-task decidir ANTES de gastar ffmpeg extraindo
 * frames: juiz desligado → nem extrai (a extração só existe pra alimentá-lo).
 */
export function visualQaEnabled(): boolean {
  return envFlag("VISUAL_QA", true);
}

/**
 * M-127 — NÚCLEO compartilhado da chamada multimodal (extraído do
 * reviewRenderedPost pra variante de reel reusar 1:1): monta prompt + imagens
 * inline, roda com withModelFallback e parseia o veredito. Retorna null em
 * QUALQUER indisponibilidade (sem chave, rede/quota, JSON fora do contrato) —
 * NUNCA lança. As checagens de kill-switch/imagens ficam nos wrappers (cada
 * formato tem seu prompt e seus limites).
 */
async function runVisualJudge(
  prompt: string,
  images: Buffer[],
  mimeType: string
): Promise<VisualQaVerdict | null> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.warn("[visual-qa] GEMINI_API_KEY ausente — juiz visual indisponível");
    return null;
  }

  try {
    const genAI = new GoogleGenerativeAI(apiKey);
    const result = await withModelFallback(
      (modelName) =>
        genAI
          .getGenerativeModel({
            model: modelName,
            generationConfig: {
              responseMimeType: "application/json",
              temperature: 0, // veredito consistente entre execuções
            },
          })
          .generateContent([
            { text: prompt },
            ...images.map((buf) => ({
              inlineData: { mimeType, data: buf.toString("base64") },
            })),
          ]),
      VISUAL_QA_MODEL
    );
    return parseVisualQaVerdict(result.response.text());
  } catch (err) {
    console.warn(
      `[visual-qa] revisão falhou (fluxo segue sem o juiz): ${
        err instanceof Error ? err.message : String(err)
      }`
    );
    return null;
  }
}

/**
 * Revisa o POST MONTADO (slides renderizados + legenda) via Gemini MULTIMODAL.
 *
 * Retorna o veredito estruturado ou null em QUALQUER indisponibilidade
 * (kill-switch VISUAL_QA=off, sem chave, sem imagens, rede/quota, JSON fora do
 * contrato) — NUNCA lança. Sob 429 usa o withModelFallback do gemini-client
 * (backoff longo + flash-lite, pool de quota separado). Máx. 10 imagens por
 * revisão (excedente é truncado — os primeiros slides são os que decidem o
 * scroll de qualquer forma).
 */
export async function reviewRenderedPost(
  input: VisualQaInput
): Promise<VisualQaVerdict | null> {
  // Kill-switch do operador (default LIGADO): desliga o juiz sem redeploy.
  if (!visualQaEnabled()) return null;

  const images = input.images.slice(0, VISUAL_QA_MAX_IMAGES);
  if (images.length === 0) return null;

  const prompt = buildVisualQaPrompt({
    caption: input.caption,
    format: input.format,
    niche: input.niche,
    imageCount: images.length,
    // M-179 — o template chega ao juiz para ele saber que NÃO há foto a julgar.
    template: input.template,
  });
  return runVisualJudge(prompt, images, input.mimeType ?? "image/png");
}

/** M-127 — input da revisão de REEL (frames do MP4 final + roteiro + legenda). */
export interface ReelVisualQaInput {
  /**
   * 6-8 frames do MP4 FINAL em ORDEM TEMPORAL (frame 1 ≈ capa/hook dos 0-3s).
   * Extraídos pelo video-task via ffmpeg (src/media/reel-frames.ts).
   */
  frames: Buffer[];
  /** Roteiro narrado (texto das cenas na ordem, um por linha). */
  script: string;
  caption: string;
  niche: string;
  /** MIME dos frames (default "image/jpeg" — é o que o extractor emite). */
  mimeType?: string;
}

/**
 * M-127 — PROMPT DO JUIZ DE REEL = a régua do fundador pro slot de vídeo
 * (mandato 2026-07-15): reel que é "os mesmos slides dos carrosséis formando
 * um vídeo" NÃO publica. Difere do prompt de image/carousel porque o juiz vê
 * FRAMES AMOSTRADOS de um vídeo (ordem temporal) e julga MOVIMENTO/variedade,
 * coerência frame↔cena do roteiro e completude do COMO (M-112c). PURA
 * (exportada p/ teste).
 */
export function buildReelVisualQaPrompt(input: {
  script: string;
  caption: string;
  niche: string;
  frameCount: number;
}): string {
  return `Você é o EDITOR-CHEFE VISUAL de uma marca brasileira de social media — exigente, direto e impossível de enganar. Você recebe um REEL (vídeo vertical do Instagram) para julgar ANTES de publicar: ${input.frameCount} frames extraídos do MP4 final em ORDEM TEMPORAL (o 1º é o gancho dos primeiros segundos), o ROTEIRO narrado e a legenda. Nicho da conta: ${input.niche}.

Julgue com o checklist abaixo. Erros que um humano vê em 2 segundos NÃO podem passar:

(a) VÍDEO DE VERDADE vs SLIDES ESTÁTICOS: os frames mostram CENAS DE VÍDEO reais e variadas (b-roll, UI de ferramenta, movimento, ambientes diferentes) ou parecem SLIDES ESTÁTICOS de carrossel — texto grande num card parado, mesmo fundo de gradiente se repetindo, zero cena filmada? Queixa literal do dono: "os mesmos slides dos carrosséis formando o vídeo, sem fundamento de engajamento". Se a MAIORIA dos frames é card de texto parado → issue "reel-estatico" (reprovação imediata).

(b) COERÊNCIA VISUAL↔ROTEIRO: os frames conversam com o que o roteiro narra naquele trecho? Se a fala cita uma ferramenta/objeto/cena, algum frame MOSTRA essa ferramenta/objeto/cena — literal, não metáfora? Frame de natureza aleatória numa fala sobre ChatGPT = "imagem-incoerente".

(c) MARCAS DE TERCEIROS: algum logo, marca d'água ou produto de TERCEIRO aparece SEM relação com o que a cena narra (ex.: watermark de banco de vídeo, logo estranho ao tema)? Marca visível só é aceitável quando a cena É sobre ela.

(d) ENTREGA DA PROMESSA (o COMO): o roteiro promete algo e ENTREGA o passo concreto — onde clicar, o que escrever, qual ferramenta? Tease sem entrega ("veja como no final" que nunca ensina) é reprovação imediata ("tease-sem-entrega").

(e) LEGIBILIDADE SOBRE VÍDEO: os textos sobrepostos (hook, legendas de cena, CTA) estão legíveis nos frames? Texto que some no fundo claro/escuro, colide com elementos ou aparece cortado = "legibilidade".

(f) SCROLL-STOPPER (0-10): honestamente, o 1º frame + os 3 primeiros segundos parariam o scroll de quem segue o nicho "${input.niche}"? 0 = passa reto; 10 = para, assiste e salva. Seja honesto — nota inflada engana só a nós mesmos.

ROTEIRO NARRADO (cenas na ordem):
"""
${input.script}
"""

LEGENDA DO POST:
"""
${input.caption}
"""

Responda APENAS com JSON válido (sem markdown), EXATAMENTE neste formato:
{"pass": <boolean>, "scrollStopper": <0-10>, "issues": [{"slideIndex": <índice 0-based do FRAME com problema, ou null quando o problema é do roteiro/legenda/reel inteiro>, "type": "reel-estatico"|"imagem-incoerente"|"marca-terceiro"|"legibilidade"|"tease-sem-entrega"|"cta-dupla"|"outro", "detail": "<1 frase em pt-BR: qual é o problema>", "fix": "<instrução ACIONÁVEL em pt-BR pro humano da fila: o que trocar/regravar/reescrever>"}]}

Regras do veredito: pass=false se houver QUALQUER issue de tipo reel-estatico, imagem-incoerente, marca-terceiro ou tease-sem-entrega, OU se scrollStopper < ${VISUAL_QA_MIN_SCROLL_STOPPER}. Reel sem problemas → "issues": [].`;
}

/**
 * M-127 — Revisa o REEL FINAL (frames do MP4 + roteiro + legenda) via Gemini
 * MULTIMODAL. Mesmo contrato de veredito do reviewRenderedPost (parse com
 * defesa dupla, "reel-estatico" veta deterministicamente).
 *
 * SEM retry dirigido no v1: re-renderizar vídeo é caro (TTS + b-roll + ffmpeg
 * na large-1x) — reprovou → o veredito viaja no retorno da task e o
 * enqueue-content força a publication pra 'pending' com as notas (o
 * applyVisualQaToPublication é agnóstico de formato). Retorna null em QUALQUER
 * indisponibilidade (kill-switch, sem chave, sem frames, rede/quota, JSON fora
 * do contrato) — NUNCA lança nem derruba o reel.
 */
export async function reviewRenderedReel(
  input: ReelVisualQaInput
): Promise<VisualQaVerdict | null> {
  if (!visualQaEnabled()) return null;

  const frames = input.frames.slice(0, VISUAL_QA_MAX_IMAGES);
  if (frames.length === 0) return null;

  const prompt = buildReelVisualQaPrompt({
    script: input.script,
    caption: input.caption,
    niche: input.niche,
    frameCount: frames.length,
  });
  return runVisualJudge(prompt, frames, input.mimeType ?? "image/jpeg");
}
