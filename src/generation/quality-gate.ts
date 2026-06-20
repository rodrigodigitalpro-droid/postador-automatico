// src/generation/quality-gate.ts
//
// QUALITY GATE — o "editor-chefe" do modo autopilot 'gate'.
//
// Avalia o conteúdo GERADO (antes de entrar na fila) com nota 0-100.
// Nota >= QUALITY_GATE_THRESHOLD → a publicação entra como 'approved'
// (publica sozinha); abaixo → 'pending' (revisão humana).
//
// FILOSOFIA DE FALHA: em QUALQUER erro (API, JSON inválido, quota) retorna
// null e o chamador usa o caminho SEGURO ('pending'). O gate nunca aprova
// por acidente nem derruba o enqueue.
import { GoogleGenerativeAI } from "@google/generative-ai";
import type { GeneratedContent } from "../schemas/generated-content.js";
import {
  selectLensesForPost,
  buildLensCritiqueBlock,
  lensesEnabled,
  type LensId,
} from "./expert-lenses.js";

/** Veredito do gate. */
export interface QualityVerdict {
  /** Nota 0-100 (clampada). */
  score: number;
  /** Resumo curto da avaliação (1-2 frases, PT-BR) — vai pro dashboard/relatório. */
  notes: string;
}

/** Nota mínima para auto-aprovação no modo 'gate'. Override via env. */
export const QUALITY_GATE_THRESHOLD = Number(
  process.env.QUALITY_GATE_THRESHOLD ?? "75"
);

const GATE_MODEL = process.env.GEMINI_MODEL ?? "gemini-2.5-flash";

/**
 * Prompt do avaliador. Critérios espelham o quality bar da geração, com viés
 * de CRESCIMENTO (hook que para o scroll, especificidade, anti-slop, voz
 * humana, CTA de save/share/comment/follow) — pontuados. O `notes` é
 * ACIONÁVEL: vira a crítica que orienta a reescrita do refino (M-42).
 * Temperatura 0 no chamador para máxima consistência entre execuções.
 */
export function buildQualityGatePrompt(
  content: GeneratedContent,
  niche: string,
  activeLenses: LensId[] = []
): string {
  const body =
    content.format === "carousel"
      ? `SLIDES:\n${(content.slides ?? []).map((s, i) => `${i + 1}. ${s}`).join("\n")}`
      : `SCRIPT/TEXTO PRINCIPAL:\n${content.script ?? "(vazio)"}`;

  // M-46 — Conselho de Especialistas: as checagens das lentes do formato entram
  // aqui; a fraqueza mais grave que elas apontarem (e o conserto) deve cair no
  // `notes`, que é o que orienta a reescrita do refino (M-42).
  const lensChecks = buildLensCritiqueBlock(activeLenses);
  const lensSection = lensChecks
    ? `\n\nCONSELHO DE ESPECIALISTAS — avalie TAMBÉM por estas lentes. Identifique a ÚNICA fraqueza mais grave dentre TODAS as lentes (com o conserto concreto) e coloque-a no "notes" — NÃO liste várias, escolha só a pior (é ela que vira a instrução de reescrita):\n${lensChecks}\n`
    : "";

  // M-54 — CHECKLIST DA DOUTRINA @odanilogato: só para reel/video. Reprova
  // (baixa a nota) se faltar qualquer item; a falha mais grave vai pro `notes`
  // e alimenta o refino M-42. Para outros formatos, fica vazio.
  const reelSection =
    content.format === "video"
      ? `\n\nCHECKLIST DA DOUTRINA (REEL — penalize a nota por CADA item que faltar; coloque o pior no "notes"):\n` +
        `- HOOK: há uma frase-âncora forte (promessa/choque/pergunta) nos 3 primeiros segundos?\n` +
        `- LEGENDA: o roteiro é falado o vídeo TODO (sem trechos mudos longos)?\n` +
        `- CORPO: empilha PELO MENOS 5 itens/ideias com prova (número, ferramenta, passo)?\n` +
        `- FOLLOW PRECOCE: pede pra seguir cedo (~25s), antes do payoff?\n` +
        `- INTERAÇÃO: tem comando de interação no corpo (salva/pausa/compartilha)?\n` +
        `- CTA FINAL: fecha com seguir + link na bio (CTA duplo honesto, sem promessa de envio por DM)?\n` +
        `- DURAÇÃO: o roteiro rende 60-150s falados?\n` +
        `- NEWSJACKING: está ancorado em algo novo/atual (lançamento, notícia, tendência)?\n`
      : "";

  return `Você é um EDITOR-CHEFE rigoroso de uma agência premium de social media, obcecado por CRESCIMENTO de audiência (alcance vem de salvamentos, compartilhamentos e comentários — não de venda). Avalie o post de Instagram abaixo (nicho: ${niche}) e atribua uma NOTA DE 0 A 100, somando os critérios:

1. HOOK (0-30): a primeira linha/slide para o scroll? Aplique o TESTE DO HOOK — precisa acertar pelo menos 2 de 4: (a) número específico, (b) coisa concreta nomeada (ferramenta, app, lugar, pessoa, marca), (c) tensão/curiosidade real que puxa a próxima linha, (d) detalhe tão específico do nicho que não serviria em outro. Acertou 0 ou 1, ou é anúncio genérico de tópico = nota baixa.
2. ESPECIFICIDADE (0-20): tem ao menos UM artefato concreto (número real, ferramenta/exemplo nomeado, passo preciso)? Conselho genérico que serviria em qualquer nicho = nota baixa.
3. ANTI-SLOP (0-15): livre de clichês de IA ("desbloqueie", "eleve", "no mundo de hoje", "mergulhe")? Cada clichê derruba pontos.
4. VOZ HUMANA (0-20): soa como uma pessoa falando (frases curtas, ritmo, "você")? Tom de panfleto corporativo = nota baixa.
5. CTA DE CRESCIMENTO (0-15): a legenda termina com chamada DIRETIVA que gera SALVAMENTO, COMPARTILHAMENTO, COMENTÁRIO ou SEGUIDA? Incentivo vago = nota baixa; virar pitch de venda (sem ser post de fundo de funil) PERDE pontos.

CONTEÚDO A AVALIAR:
FORMATO: ${content.format}
${body}

LEGENDA:
${content.caption}

HASHTAGS: ${content.hashtags.join(" ")}
${lensSection}${reelSection}
Responda APENAS com JSON válido (sem markdown):
{"score": <0-100>, "notes": "<1-2 frases em pt-BR ACIONÁVEIS: aponte a MAIOR fraqueza e o conserto concreto (ex.: 'hook fraco — abra com um número específico'; 'sem artefato — cite a ferramenta'). Este texto vira a instrução de reescrita, então diga O QUE mudar, não só a nota.>"}`;
}

/**
 * Parse PURO e tolerante do veredito (testável sem rede).
 * Retorna null para qualquer payload fora do contrato.
 */
export function parseQualityVerdict(raw: string): QualityVerdict | null {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\n?/, "")
    .replace(/\n?```$/, "");

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    return null;
  }

  if (parsed === null || typeof parsed !== "object") return null;
  const obj = parsed as Record<string, unknown>;

  const rawScore =
    typeof obj.score === "number"
      ? obj.score
      : typeof obj.score === "string"
        ? Number(obj.score)
        : NaN;
  if (!Number.isFinite(rawScore)) return null;

  const score = Math.max(0, Math.min(100, Math.round(rawScore)));
  const notes = typeof obj.notes === "string" ? obj.notes.trim() : "";

  return { score, notes };
}

/**
 * Avalia o conteúdo via Gemini (temperatura 0). null = gate indisponível
 * (chamador DEVE cair para 'pending' — caminho seguro).
 */
export async function scoreContentQuality(
  content: GeneratedContent,
  niche: string
): Promise<QualityVerdict | null> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.warn("[quality-gate] GEMINI_API_KEY ausente — gate indisponível");
    return null;
  }

  try {
    const genAI = new GoogleGenerativeAI(apiKey);
    const model = genAI.getGenerativeModel({
      model: GATE_MODEL,
      generationConfig: {
        responseMimeType: "application/json",
        temperature: 0, // avaliação consistente entre execuções
      },
    });

    // M-46 — lentes relevantes ao formato (carrossel "fio" pesa storytelling).
    const lenses = lensesEnabled()
      ? selectLensesForPost(
          content.format,
          content.format === "carousel" ? content.template : undefined
        )
      : [];

    const result = await model.generateContent(
      buildQualityGatePrompt(content, niche, lenses)
    );
    return parseQualityVerdict(result.response.text());
  } catch (err) {
    console.warn(
      `[quality-gate] avaliação falhou (caindo para revisão humana): ${
        err instanceof Error ? err.message : String(err)
      }`
    );
    return null;
  }
}
