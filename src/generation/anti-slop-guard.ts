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
import type { GeneratedContent } from "../schemas/generated-content.js";

export interface AntiSlopReport {
  /** Violações DURAS: NUNCA auto-publicar / não responder (→ pending / skip). */
  hardViolations: string[];
  /** Sinais FRACOS: informativos (logados); não bloqueiam sozinhos. */
  softViolations: string[];
  /** Promessas de CTA desonesta encontradas (subconjunto de hard). */
  ctaViolations: CtaViolation[];
  /** Hashtags sem as genéricas (#fyp/#viral/...). */
  cleanedHashtags: string[];
  /** Hashtags genéricas removidas. */
  removedHashtags: string[];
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

// Aberturas-clichê (PT): como GANCHO, nunca são fortes. Regex de alta precisão.
const CLICHE_OPENERS: RegExp[] = [
  /\bhoje\s+(?:eu\s+)?(?:vou|vamos)\s+(?:te\s+)?(?:falar|mostrar|ensinar|contar|explicar)\b/i,
  /\bnesse?\s+(?:post|v[ií]deo|conte[úu]do|reels?)\s+de\s+hoje\b/i,
  /\bvoc[êe]s?\s+n[ãa]o\s+v[ãa]o?\s+acreditar\b/i,
  /\bprepare-?se\s+para\b/i,
  /\bvamos\s+falar\s+sobre\b/i,
  /\bo\s+que\s+voc[êe]\s+precisa\s+saber\s+sobre\b/i,
];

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

/**
 * Violações DURAS em TEXTO LIVRE (CTA desonesta + clichê de IA). Sem hook/hashtag.
 * Ideal pra respostas a comentários e qualquer string solta.
 */
export function detectHardSlopInText(text: string): string[] {
  const out: string[] = [];
  for (const v of detectCtaViolationsInText(text)) out.push(`cta:${v}`);
  if (AI_CLICHES.some((re) => re.test(text))) out.push("slop:cliche-de-ia");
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

  // 2. Abertura-clichê NO GANCHO (1ª linha do corpo se não houver hook explícito).
  const hookForCliche = hook || body.split(/\n/)[0] || "";
  if (CLICHE_OPENERS.some((re) => re.test(hookForCliche))) {
    hardViolations.push("hook:cliche-de-abertura");
  }

  // 3. SOFT — sem nenhum sinal de especificidade (nem número nem coisa nomeada).
  if (full.length > 0 && !hasSpecificitySignal(full)) {
    softViolations.push("sem-especificidade");
  }

  // 4. Hashtags: limpa as genéricas; se ≥40% eram genéricas, sinaliza (soft).
  const { cleaned, removed } = stripGenericHashtags(input.hashtags ?? []);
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
    hook = content.hookFrase ?? content.script ?? "";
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
