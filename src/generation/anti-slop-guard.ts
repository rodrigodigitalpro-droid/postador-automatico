// src/generation/anti-slop-guard.ts
//
// M-70 — TRAVA ANTI-SLOP UNIVERSAL (determinística).
//
// PROBLEMA (auditoria 2026-06-24): a doutrina anti-genérico (barra STRONG, HOOK
// TEST, especificidade, CTA honesta) vivia só como TEXTO DE PROMPT na maioria dos
// caminhos — o modelo podia ignorar. A única trava DETERMINÍSTICA
// (detectCtaViolations) só rodava no caminho visual em modo 'gate'. Resultado:
// texto do Threads, legenda de upload, roteirista e respostas a comentários
// dependiam 100% do prompt, e o modo 'auto' publicava sem checagem nenhuma.
//
// SOLUÇÃO: uma checagem determinística ÚNICA, reusável em TODOS os caminhos, que
// roda ANTES de publicar/responder.
//
// FILOSOFIA DE FALHA: o custo de um falso-positivo é BAIXO e SEGURO — em modo
// 'auto' a violação manda o post pra REVISÃO HUMANA (pending), e numa resposta a
// comentário PULA a resposta. Nunca descarta conteúdo nem quebra o fluxo. Por
// isso a checagem pode ser agressiva: na dúvida, segura.

import { detectCtaViolationsInText, type CtaViolation } from "./quality-gate.js";
import { envInt } from "../config/env.js";
import type { GeneratedContent } from "../schemas/generated-content.js";

export interface AntiSlopReport {
  /** Violações DURAS: NUNCA auto-publicar / não responder (→ pending / skip). */
  hardViolations: string[];
  /** Sinais FRACOS: informativos (logados); não bloqueiam sozinhos. */
  softViolations: string[];
  /** Promessas de CTA desonesta encontradas (subconjunto de hard). */
  ctaViolations: CtaViolation[];
  /** Hashtags prontas p/ publicar: sem genéricas E dentro do teto (M-125/M-233). */
  cleanedHashtags: string[];
  /** Hashtags genéricas removidas. */
  removedHashtags: string[];
  /** M-125 — hashtags específicas cortadas pelo teto (M-233: da 6ª em diante). */
  overflowHashtags: string[];
}

// Hashtags genéricas que não geram descoberta de NICHO (denylist, normalizada).
const GENERIC_HASHTAGS = new Set([
  "fyp", "fy", "foryou", "foryoupage", "parati", "viral", "viralvideo",
  "viralreels", "instagood", "instagram", "insta", "instadaily", "reels",
  "reel", "reelsinstagram", "reelsvideo", "explore", "explorepage", "trending",
  "trend", "tiktok", "shorts", "short", "like", "like4like", "likeforlike",
  "l4l", "f4f", "follow", "followme", "seguidores", "love", "amor",
  "photooftheday", "tbt", "blogger", "blog", "motivacao", "sucesso", "foco",
  "mindset", "inspiracao", "vida", "feliz", "felicidade", "lifestyle",
]);

// M-79 — corretor de anglicismos no HOOK (tarja vermelha). O hookFrase é gerado
// pela IA e, em temas tech, deixa vazar inglês ("AGENTS DE IA" em vez de
// "AGENTES"). Mapa pequeno e SEGURO: só termos com tradução PT inequívoca — NÃO
// toca em loanwords de tech consagrados (prompt, app, design, software, online,
// chip) nem em nomes próprios (ChatGPT, Gemini). Preserva a CAIXA. PURA.
const HOOK_ANGLICISMS: Record<string, string> = {
  agents: "agentes",
  agent: "agente",
  tools: "ferramentas",
  tool: "ferramenta",
  free: "grátis",
  tips: "dicas",
  tip: "dica",
  news: "novidades",
  best: "melhores",
  jobs: "empregos",
  job: "emprego",
  money: "dinheiro",
  work: "trabalho",
  future: "futuro",
  skills: "habilidades",
  growth: "crescimento",
};

/** Aplica a caixa do token original (todo maiúsculo → resultado maiúsculo). */
function matchCase(original: string, replacement: string): string {
  return original === original.toUpperCase()
    ? replacement.toUpperCase()
    : replacement;
}

/**
 * Corrige anglicismos comuns no hook para PT-BR ("AGENTS" → "AGENTES"). Rede de
 * segurança determinística para quando a IA desobedece o lock de idioma do
 * prompt. Substitui só palavras inteiras do mapa; o resto fica intacto. PURA.
 */
export function fixHookAnglicisms(text: string): string {
  return text.replace(/[A-Za-zÀ-ÿ]+/g, (word) => {
    const repl = HOOK_ANGLICISMS[word.toLowerCase()];
    return repl ? matchCase(word, repl) : word;
  });
}

// Aberturas-clichê (PT): como GANCHO, nunca são fortes. Regex de alta precisão.
const CLICHE_OPENERS: RegExp[] = [
  /\bhoje\s+(?:eu\s+)?(?:vou|vamos)\s+(?:te\s+)?(?:falar|mostrar|ensinar|contar|explicar)\b/i,
  /\bnesse?\s+(?:post|v[ií]deo|conte[úu]do|reels?)\s+de\s+hoje\b/i,
  /\bvoc[êe]s?\s+n[ãa]o\s+v[ãa]o?\s+acreditar\b/i,
  /\bprepare-?se\s+para\b/i,
  /\bvamos\s+falar\s+sobre\b/i,
  /\bo\s+que\s+voc[êe]\s+precisa\s+saber\s+sobre\b/i,
  // M-141 (cérebro viral) — clichê de guru MEDIDO e reprovado: títulos com
  // "segredo que ninguém conta" renderam 0,83x a mediana em ~800 shorts do
  // nicho. Vira violação DURA de gancho (o prompt também proíbe).
  /\b(?:o\s+)?segred(?:o|inho)s?\s+que\s+(?:ningu[ée]m|nunca)\s+(?:te\s+)?(?:conta|contou|revela|ensina)\b/i,
  /\bsecrets?\s+(?:that\s+)?nobody\s+(?:tells|knows|shares)\b/i,
  // M-186 — LISTICLE NUMERADO: 0 (ZERO) dos 42 posts manuais de alto
  // engajamento do criador abrem com número. O formato "N ferramentas /
  // N formas de / N dicas de / N razões para" é o padrão de conteúdo
  // genérico mais óbvio do nicho e treina o algoritmo a ignorar a conta.
  // Regex: linha que COMEÇA com 2-2 dígitos seguido de palavras de listicle.
  // Estreita (≥2 palavras depois do número) para não casar fatos numéricos
  // legítimos dentro da frase ("Uma cineasta de 23 anos").
  /^\d+\s+(?:ferramentas?|formas?\s+de|dicas?\s+(?:de|para?)|raz[oõ]es?\s+para?|maneiras?\s+de|passos?\s+para?|erros?\s+que|truques?\s+(?:de|para?)|segredos?\s+(?:de|para?)|apps?\s+(?:de|que)|ias?\s+(?:de|que|para?)|t[eé]cnicas?\s+(?:de|para?))\b/i,
];

/**
 * M-141 — a ABERTURA do texto (1ª frase da 1ª linha) é um clichê banido?
 * Exportada pro minerador de série (performance-loader): um outlier LEGADO
 * cujo gancho hoje seria violação dura nunca vira template de série — senão a
 * mecânica replicaria estrutura que o cérebro viral baniu. PURA.
 */
export function isClicheOpener(text: string): boolean {
  const opener = text
    .split(/\n/)[0]
    .split(/(?<=[.!?])\s/)[0]
    .trim();
  return CLICHE_OPENERS.some((re) => re.test(opener));
}

// M-167 — TEMAS GENÉRICOS BATIDOS: a família de post que os DADOS mataram
// (14 dias medidos: 65 posts gerados = 0 shares, 0 saves, alcance 8-46;
// os reels curados do radar = 15 likes médios, alcance 280 — razão de até
// 150x). Mandato do fundador (21/07, verbatim): "conteúdos genéricos e que
// não convertem... precisamos mudar drasticamente essa produção". Listicle
// de ferramenta grátis, dica-de-2023 e opener de dor genérica viram violação
// DURA — o post nem entra na fila. Regex estreitas (alta precisão): pegam o
// FORMATO batido, não o assunto (falar de ChatGPT é ok; "use o ChatGPT pra
// e-mails" como TEMA é lápide).
const GENERIC_THEME_RES: RegExp[] = [
  // "3 IAs/ferramentas gratuitas que..." — o listicle mais batido do nicho
  // (os DOIS carrosséis mortos de 21/07 eram este tema).
  /\b\d+\s+(?:ias?|intelig[êe]ncias?\s+artificiais?|ferramentas?)\s+(?:de\s+ia\s+)?(?:gratuita|gr[áa]tis|free)/i,
  /\bpare\s+de\s+perder\s+tempo\b/i,
  /\bcansad[oa]\s+de\s+(?:pagar|perder\s+tempo|sentir|digitar)\b/i,
  // "ferramentas que vão mudar/revolucionar/transformar (seu dia/vida/rotina)"
  /\bferramentas?\s+(?:de\s+ia\s+)?que\s+(?:v[ãa]o|vai|podem?)\s+(?:mudar|revolucionar|transformar)\b/i,
  // dica-de-2023: "use o ChatGPT pra escrever e-mails/resumir"
  /\buse\s+o?\s?(?:chatgpt|gemini|copilot)\s+(?:para|pra)\s+(?:escrever\s+)?(?:e-?mails?|resumir|ter\s+ideias)\b/i,
  /\bvoc[êe]\s+(?:est[áa]|anda|ainda\s+est[áa])\s+usando\s+(?:a\s+)?ia\s+(?:do\s+jeito\s+)?errado\b/i,
];

/** M-167 — o texto carrega um TEMA genérico batido (violação dura)? PURA. */
export function detectGenericTheme(text: string): string[] {
  return GENERIC_THEME_RES.filter((re) => re.test(text)).map(
    (re) => `tema-generico-batido: ${re.source.slice(0, 40)}…`
  );
}

/**
 * M-169 — as violações do report incluem tema genérico batido? Caso real
 * (21/07, 1ª geração manual pós-M-167): o "gerar agora" produziu "Cansado de
 * pagar por cada ferramenta..." porque o descarte M-93 pula os caminhos
 * manual/regeneração POR DESIGN — a denylist precisa agir DENTRO do gerador,
 * antes de qualquer caminho decidir destino. PURA.
 */
export function hasGenericThemeViolation(report: AntiSlopReport): boolean {
  return report.hardViolations.some((v) =>
    v.startsWith("tema-generico-batido")
  );
}

/**
 * M-169 — diretiva de REGENERAÇÃO quando a tentativa caiu na denylist de tema:
 * entra no prompt (junto do bloco anti-repetição) pra 2ª tentativa nascer com
 * o tema banido nomeado e a ordem de trocar de assunto — não de parafrasear.
 * PURA e testável.
 */
export function buildGenericThemeRetryNote(
  bannedHook: string,
  violations: string[]
): string {
  const themes = violations
    .filter((v) => v.startsWith("tema-generico-batido"))
    .map((v) => v.replace("tema-generico-batido: ", ""))
    .join("; ");
  return (
    `<banned_attempt>\n` +
    `A tentativa anterior foi DESCARTADA por tema genérico batido ` +
    `(padrões violados: ${themes}). O gancho descartado foi: "${bannedHook.slice(0, 160)}".\n` +
    `PROIBIDO: repetir, parafrasear ou suavizar esse tema/formato (dor de pagar ` +
    `por ferramentas, listicle de IAs gratuitas, dica batida de 2023). ` +
    `OBRIGATÓRIO: escolher um TEMA COMPLETAMENTE DIFERENTE — uma notícia real ` +
    `do brief, uma técnica específica reproduzível (ferramenta nomeada + passos ` +
    `+ resultado concreto) ou um caso de uso inusitado. Nada de dor genérica.\n` +
    `</banned_attempt>`
  );
}

// Clichês de IA / hype vazio (qualquer lugar). Espelha o critério ANTI-SLOP do gate.
const AI_CLICHES: RegExp[] = [
  /\bdesbloquei?e\b/i,
  /\beleve\s+(?:o\s+seu|a\s+sua|seu|sua)\b/i,
  /\bno\s+mundo\s+de\s+hoje\b/i,
  /\bmergulhe?\s+(?:no|na|nesse|nessa)\b/i,
  /\btransforme\s+sua\s+vida\b/i,
  /\bgame\s*-?\s*changer\b/i,
  /\bmuda\s+(?:o\s+)?jogo\b/i,
  /\bsimplesmente\s+incr[íi]vel\b/i,
  /\bo\s+segredo\s+que\s+ningu[ée]m\s+(?:te\s+)?conta\b/i,
];

// M-118 — HEDGING TEMPORAL: o modelo admitindo que não sabe em que pé está um
// evento real ("A Copa pode ter acabado (ou não, dependendo da fase)" — caso
// publicado e zoado nos comentários). Incerteza sobre fato do mundo real é
// sinal de memória de treino, nunca de brief — SEMPRE violação dura, em
// qualquer caminho. Regexes estreitas de propósito (alta precisão, PT+EN).
const TEMPORAL_HEDGING: RegExp[] = [
  // Só verbos de EVENTO ENCERRANDO ("pode ter acabado"): 'começado/saído/
  // passado' foram CORTADOS no review — matavam narrativa legítima ("a empresa
  // pode ter começado na garagem"). O teto do quality-gate cobre o resto.
  /\bpode(?:ria)?\s+(?:ter|j[áa]\s+ter)\s+\w*\s*(?:acabado|terminado|encerrado)\b/i,
  /\bdependendo\s+da\s+fase\b/i,
  /\bse\s+(?:ainda\s+)?(?:estiver|tiver)\s+(?:acontecendo|rolando|valendo|no\s+ar)\b/i,
  /\b(?:may|might)\s+have\s+(?:already\s+)?(?:ended|happened|passed)\b/i,
  /\bif\s+(?:one|it|any)\s+(?:occurred|happened)\b/i,
];

// M-186 — GUARDA DE EMOJI: análise de 42 posts manuais mostra mediana 0 e
// média 0,6 emojis por post. Emoji decorativo é sinal de AI-slop e destoa do
// padrão do criador. Regra: no máximo 2 no texto escrito pela IA (acima disso
// = soft violation com penalidade no quality-gate — nunca bloqueia post bom).
// NOTA: os appends determinísticos do motor (🎥 via @autor, 💬 funil DM) NÃO
// são contados aqui porque evaluateAntiSlop roda ANTES de eles serem adicionados
// ao caption (são inseridos no enqueue/publish, depois desta checagem).
const EMOJI_RE =
  /\p{Emoji_Presentation}|\p{Extended_Pictographic}/gu;

/**
 * Conta emojis num texto (M-186). PURA e testável.
 * Usa a propriedade Unicode Emoji_Presentation / Extended_Pictographic
 * para casar todos os emojis modernos (incluindo variantes ZWJ).
 */
export function countEmojis(text: string): number {
  return (text.match(EMOJI_RE) ?? []).length;
}

const NUMBER_RE = /\d/;
const CAPITALIZED_RE = /^[A-ZÁÉÍÓÚÂÊÔÃÕÇ][\wÀ-ÿ]+/;

/**
 * Há sinal de especificidade? número OU "coisa nomeada" (token Capitalizado no
 * MEIO da frase — nome próprio/marca/ferramenta, ex.: ChatGPT, Canva, NotebookLM).
 * Heurística conservadora: na dúvida diz que TEM (evita falso "genérico").
 */
function hasSpecificitySignal(text: string): boolean {
  if (NUMBER_RE.test(text)) return true;
  const sentences = text.split(/[.!?\n]+/);
  for (const s of sentences) {
    const words = s.trim().split(/\s+/).slice(1); // pula a 1ª palavra (início de frase)
    if (words.some((w) => CAPITALIZED_RE.test(w))) return true;
  }
  return false;
}

/** Remove hashtags genéricas, preservando a ordem das de nicho. */
export function stripGenericHashtags(tags: string[]): {
  cleaned: string[];
  removed: string[];
} {
  const cleaned: string[] = [];
  const removed: string[] = [];
  for (const t of tags) {
    const norm = t
      .replace(/^#/, "")
      .trim()
      .toLowerCase()
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, ""); // tira acentos p/ casar a denylist
    if (GENERIC_HASHTAGS.has(norm)) removed.push(t);
    else cleaned.push(t);
  }
  return { cleaned, removed };
}

// M-125 — TETO DURO de hashtags. Caso real publicado: ~20 hashtags genéricas
// (parede de tags = cara de spam, zero descoberta, zero seguidores). Defesa
// dupla: o prompt pede 3-5 específicas (<hashtag_rules>), e este cap
// determinístico garante o teto na publicação, mesmo quando o modelo desobedece.
//
// M-233 — o Instagram passou a aceitar no MÁXIMO 5 hashtags por post/Reel
// (anúncio de Adam Mosseri, rollout desde dez/2025). O teto antigo de 8 virou
// 5, sobrescrevível por env MAX_HASHTAGS (default 5). A hashtag de assinatura
// (SIGNATURE_HASHTAG), quando presente na lista, OCUPA 1 das vagas e nunca é
// cortada — as demais são cortadas mantendo a ordem de relevância.
export const MAX_HASHTAGS_INSTAGRAM = 5;

/** @deprecated M-233 — use getMaxHashtags() (respeita MAX_HASHTAGS). */
export const HASHTAG_CAP = MAX_HASHTAGS_INSTAGRAM;

/** M-233 — teto efetivo de hashtags por post (env MAX_HASHTAGS, default 5). */
export function getMaxHashtags(): number {
  return envInt("MAX_HASHTAGS", MAX_HASHTAGS_INSTAGRAM, { min: 1 });
}

/** Normaliza uma hashtag p/ comparação: sem '#', minúscula, sem acentos. */
function normalizeHashtag(tag: string): string {
  return tag
    .replace(/^#/, "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");
}

/**
 * M-233 — aplica o teto `max` preservando a hashtag de assinatura: se ela está
 * na lista, ocupa 1 das vagas (vai pro fim, onde a assinatura costuma ficar) e
 * as demais entram na ordem original até completar. Não INJETA a assinatura
 * quando ela não veio. PURA (assinatura passada explicitamente).
 */
export function capHashtags(
  tags: string[],
  max: number,
  signature: string
): { kept: string[]; overflow: string[] } {
  const limit = Math.max(0, Math.floor(max));
  const sig = normalizeHashtag(signature);
  const sigIdx = sig ? tags.findIndex((t) => normalizeHashtag(t) === sig) : -1;
  if (sigIdx === -1 || limit === 0) {
    return { kept: tags.slice(0, limit), overflow: tags.slice(limit) };
  }
  const sigTag = tags[sigIdx];
  // Duplicatas da assinatura também saem (não gastam vaga).
  const others = tags.filter((t) => normalizeHashtag(t) !== sig);
  return {
    kept: [...others.slice(0, limit - 1), sigTag],
    overflow: others.slice(limit - 1),
  };
}

/** M-233 — hashtag de assinatura da conta (env SIGNATURE_HASHTAG, M-186). */
function signatureHashtag(): string {
  return (process.env.SIGNATURE_HASHTAG ?? "").trim();
}

export interface HashtagSanitation {
  /** Hashtags finais para publicar: sem genéricas e no máximo getMaxHashtags(). */
  hashtags: string[];
  /** Genéricas removidas pela denylist (#fyp/#viral/...). */
  removedGeneric: string[];
  /** Específicas cortadas pelo teto — pro log de auditoria. */
  overflow: string[];
}

/**
 * M-125 — sanitiza hashtags para PUBLICAÇÃO: remove as genéricas (denylist) e
 * aplica o teto duro (M-233: getMaxHashtags(), default 5) APÓS a limpeza,
 * mantendo as primeiras (o prompt manda a IA listar as mais específicas
 * primeiro, então são elas que sobrevivem) e reservando vaga pra assinatura.
 * Ponto ÚNICO da política de hashtags — os enqueues aplicam o resultado na
 * linha publicada (antes o report era só consultivo e a parede de tags crua da
 * IA chegava ao feed).
 */
export function sanitizeHashtags(tags: string[]): HashtagSanitation {
  const { cleaned, removed } = stripGenericHashtags(tags);
  const { kept, overflow } = capHashtags(
    cleaned,
    getMaxHashtags(),
    signatureHashtag()
  );
  return { hashtags: kept, removedGeneric: removed, overflow };
}

/** M-233 — hashtags escritas no CORPO da legenda (o Instagram conta todas). */
const INLINE_HASHTAG_RE = /(^|[^\p{L}\p{N}_&])#[\p{L}\p{N}_]+/gu;

/**
 * M-233 — teto na legenda FINAL do Instagram: o bloco de hashtags (string
 * única "#a #b", formato do banco) é cortado para que corpo + bloco somem no
 * máximo getMaxHashtags(), com a assinatura preservada. O corpo nunca é
 * reescrito — hashtags inline só consomem vagas do bloco. PURA exceto env.
 */
export function capHashtagBlock(caption: string, hashtags: string): string {
  const tokens = hashtags.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return "";
  const inline = (caption.match(INLINE_HASHTAG_RE) ?? []).length;
  const budget = Math.max(0, getMaxHashtags() - inline);
  return capHashtags(tokens, budget, signatureHashtag()).kept.join(" ");
}

/**
 * Violações DURAS em TEXTO LIVRE (CTA desonesta + clichê de IA). Sem hook/hashtag.
 * Ideal pra respostas a comentários e qualquer string solta.
 */
export function detectHardSlopInText(text: string): string[] {
  const out: string[] = [];
  for (const v of detectCtaViolationsInText(text)) out.push(`cta:${v}`);
  if (AI_CLICHES.some((re) => re.test(text))) out.push("slop:cliche-de-ia");
  // M-118 — hedging sobre estado de evento real é violação DURA (ver acima).
  if (TEMPORAL_HEDGING.some((re) => re.test(text))) {
    out.push("slop:hedging-temporal");
  }
  return out;
}

/**
 * Avalia conteúdo de POST (hook + corpo + hashtags) contra a doutrina anti-slop.
 * Determinística e pura (sem rede). Use hasHardSlop() pra decidir o roteamento.
 */
export function evaluateAntiSlop(input: {
  hook?: string;
  body?: string;
  hashtags?: string[];
}): AntiSlopReport {
  const hook = (input.hook ?? "").trim();
  const body = (input.body ?? "").trim();
  const full = `${hook}\n${body}`.trim();

  const hardViolations: string[] = [];
  const softViolations: string[] = [];

  // 1. CTA desonesta + clichê de IA (reusa a trava battle-tested + AI_CLICHES).
  hardViolations.push(...detectHardSlopInText(full));
  const ctaViolations = detectCtaViolationsInText(full);

  // 2. Abertura-clichê — olha SÓ a ABERTURA REAL (1ª frase do gancho), nunca o
  // roteiro inteiro. M-82: sem isso, um clichê de abertura ("prepare-se para")
  // no MEIO do script de um reel (quando o "gancho" avaliado era o script todo)
  // virava FALSO-POSITIVO e forçava o reel pra revisão mesmo em piloto auto total.
  const opener = (hook || body || "")
    .split(/\n/)[0]
    .split(/(?<=[.!?])\s/)[0]
    .trim();
  if (CLICHE_OPENERS.some((re) => re.test(opener))) {
    hardViolations.push("hook:cliche-de-abertura");
  }

  // 2.5 (M-167) — TEMA GENÉRICO BATIDO = violação DURA no texto inteiro
  // (hook+corpo): a família de post que os dados de 14 dias mataram (0 shares,
  // alcance 8-46). O post nem entra na fila — o gerador tenta de novo com
  // semente real (mandato do fundador: "mudar drasticamente essa produção").
  hardViolations.push(...detectGenericTheme(full));

  // 3. SOFT — sem nenhum sinal de especificidade (nem número nem coisa nomeada).
  if (full.length > 0 && !hasSpecificitySignal(full)) {
    softViolations.push("sem-especificidade");
  }

  // 3.5 M-186 — EMOJI EXCESSIVO (soft): o padrão dos posts manuais de alto
  // engajamento é mediana 0, média 0,6 emojis. Acima de 2 emojis no texto
  // escrito pela IA é sinal de AI-slop decorativo — vira soft violation (não
  // bloqueia, mas penaliza no gate). Hard cap = 2 (1 extra de tolerância sobre
  // o "máximo 1" do prompt, para não rejeitar post bom por 1 emoji a mais).
  // Os appends do motor (🎥 crédito de fonte, 💬 funil DM) são adicionados APÓS
  // esta checagem, portanto não são contados (doutrina M-160/stripSystemAppends).
  if (full.length > 0 && countEmojis(full) > 2) {
    softViolations.push("emoji-excessivo");
  }

  // 4. Hashtags: limpa as genéricas + teto duro (M-125; M-233: 5). O sinal soft usa
  // só a proporção de GENÉRICAS — excesso de tag específica não é slop de
  // conteúdo, é só parede (o cap resolve sozinho, sem mandar pra revisão).
  const { hashtags: cleaned, removedGeneric: removed, overflow } =
    sanitizeHashtags(input.hashtags ?? []);
  const totalTags = (input.hashtags ?? []).length;
  if (totalTags > 0 && removed.length / totalTags >= 0.4) {
    softViolations.push("hashtags-genericas");
  }

  return {
    hardViolations,
    softViolations,
    ctaViolations,
    cleanedHashtags: cleaned,
    removedHashtags: removed,
    overflowHashtags: overflow,
  };
}

/** O conteúdo tem violação DURA (não deve auto-publicar / não responder)? */
export function hasHardSlop(report: AntiSlopReport): boolean {
  return report.hardViolations.length > 0;
}

/**
 * Avalia um GeneratedContent (qualquer formato) — extrai hook/corpo/hashtags do
 * jeito certo por formato (espelha o collectContentText do quality-gate). Usado
 * pelo enqueue (visual + texto do Threads) como piso determinístico anti-slop.
 */
export function evaluateGeneratedContent(content: GeneratedContent): AntiSlopReport {
  let hook = "";
  const bodyParts: string[] = [content.caption ?? ""];
  if (content.format === "carousel") {
    hook = content.slides?.[0] ?? content.caption ?? "";
    bodyParts.push(...(content.slides ?? []));
  } else if (content.format === "video") {
    // M-82 — o GANCHO do reel é a frase-âncora (hookFrase) OU a 1ª frase do
    // roteiro — NUNCA o roteiro inteiro (senão um clichê no MEIO do script vira
    // falso-positivo de "abertura"). O corpo segue o script completo, então as
    // travas de CTA/oferta/clichê-de-IA continuam varrendo tudo (full = hook+body).
    hook =
      content.hookFrase?.trim() ||
      (content.script ?? "").split(/(?<=[.!?])\s/)[0] ||
      "";
    bodyParts.push(content.script ?? "");
  } else if (content.format === "image") {
    hook = content.script ?? content.caption ?? "";
    bodyParts.push(content.script ?? "");
  } else {
    // text (Threads): só a caption.
    hook = content.caption ?? "";
  }
  return evaluateAntiSlop({
    hook,
    body: bodyParts.join("\n"),
    hashtags: content.hashtags ?? [],
  });
}
