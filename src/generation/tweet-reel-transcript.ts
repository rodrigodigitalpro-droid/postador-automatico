// src/generation/tweet-reel-transcript.ts
//
// M-235 — LEGENDA EM PORTUGUÊS DO QUE É FALADO NO VÍDEO DO X (sem narração).
//
// PROBLEMA: o tweet-reel (formato que mais performa) não legendava o áudio
// original. A maioria dos clipes do radar é em inglês e boa parte do público
// assiste sem som — quem não entende a fala rola o feed. DECISÃO DO DONO:
// nunca narração/voz/TTS; a melhoria é só texto na tela.
//
// Este módulo faz a parte de IA: UMA chamada Gemini por reel (o mesmo modelo
// de transcrição do talking-head, GEMINI_TRANSCRIBE_MODEL, com withModelFallback
// do free tier) que devolve segmentos {start, end, text} já TRADUZIDOS para
// pt-BR natural. A resposta é validada com zod e normalizada por
// parseSubtitleSegments (PURA).
//
// M-240 — DOIS DEFEITOS MEDIDOS EM PRODUÇÃO (24/11/2026, reels do dia):
//
// 1. TEMPOS ESTICADOS. Pedindo start/end em SEGUNDOS decimais, o Gemini devolve
//    a escala errada por um fator ~1,45: no reel da Embo a fala termina em
//    80,5 s (referência: Whisper local) e a última legenda em 120,0 s; no da
//    OpenAI, 161,1 s contra 241,4 s. A legenda começa certa e vai atrasando —
//    no último terço ficava 30 s (Embo) e 61 s (OpenAI) ATRÁS da fala. Trocar o
//    formato do áudio (MP3/WAV/OGG) não resolve. Pedindo MM:SS — o formato que
//    a documentação do Gemini usa para áudio — o erro no último terço caiu para
//    1,5 s e 0,2 s, pior caso 2,9 s, e a última legenda termina onde a fala
//    termina. Por isso o prompt pede "MM:SS" e o parser converte.
//
// 2. FALHA VIRAVA PUBLICAÇÃO EM INGLÊS. Qualquer erro (cota, JSON ruim) virava
//    null e o reel saía SEM legenda — o da OpenAI (2min46s de entrevistas em
//    inglês) foi ao ar assim. Agora o resultado distingue "sem fala" (música,
//    demo muda: segue sem legenda, correto) de "falhou" (a montagem NÃO publica
//    — ver prepareTweetReelSubtitles e o assemble-tweet-reel).
//
// Fase 14 (2a) — o 503 "model is currently overloaded" do Gemini passou a ser
// tolerado (modelo reserva na hora, depois esperas de 15 s e 45 s). As
// medições acima são do modelo primário (gemini-2.5-flash) e o "sem fala" da
// reserva nunca foi MEDIDO; por isso, quando a reserva responde no lugar do
// primário sobrecarregado, o "sem fala" dela NÃO libera o reel — ver
// transcreverFalaDoClipe.
//
// Fase 14 (2d) — a legenda tem reserva PRÓPRIA (modeloReservaDaLegenda: env
// GEMINI_TRANSCRIBE_FALLBACK_MODEL, default gemini-3.1-flash-lite). A reserva
// geral do motor (gemini-2.5-flash-lite) foi medida contra o Whisper local e
// atrasava a legenda até ~8 s; a nova fica no tempo do primário.
//
// Revisão do 2d — com pool próprio, a reserva passou a responder também no
// caminho de COTA, e o "sem fala" dela continua sem medida: agora ele não libera
// o reel em caminho nenhum. E a reserva que o Gemini RECUSA (400/403/404: nome
// errado, modelo aposentado, sem acesso) não pode deixar a legenda pior que sem
// reserva — ver transcreverFalaDoClipe.
//
// Revisão da integração das Etapas 1 e 2 — o "falhou" que vem da COTA DO DIA
// (o primário sem cota e a reserva dizendo "sem fala" no lugar dele, ou os dois
// modelos sem cota) leva a marca `semCota`: a montagem devolve o candidato à
// fila SEM contar a falha (legend_failures), porque a falta de cota não é
// defeito do candidato — ver transcreverFalaDoClipe.
//
// Nunca lança: todo erro vira { kind: "falhou", motivo }.
import { GoogleGenerativeAI, type GenerateContentResult } from "@google/generative-ai";
import { z } from "zod";
import {
  isOverloadError,
  isQuotaError,
  readQuotaInfo,
  withModelFallback,
  type ModelFallbackOptions,
} from "./model-fallback.js";

/** Um trecho de fala já traduzido, em SEGUNDOS relativos ao início do clipe. */
export interface SubtitleSegment {
  start: number;
  end: number;
  text: string;
}

/**
 * M-240 — o que a transcrição concluiu sobre o clipe. A diferença entre
 * "sem-fala" e "falhou" é a regra do produto: sem fala o reel sai sem legenda
 * (não há o que traduzir); falhou, ele NÃO sai — vídeo com fala em inglês e
 * sem legenda não se entende (queixa do fundador, 24/11/2026).
 */
export type TranscricaoResultado =
  | { kind: "legendas"; segments: SubtitleSegment[] }
  | { kind: "sem-fala" }
  | {
      kind: "falhou";
      motivo: string;
      /**
       * Revisão da integração das Etapas 1 e 2 — a falha veio da cota gratuita
       * do DIA do Gemini, não do clipe (ver transcreverFalaDoClipe). Ausente =
       * qualquer outra falha (API fora, cota por minuto, resposta fora do
       * contrato…).
       */
      semCota?: true;
    };

/**
 * M-235 — teto da mídia inline. A requisição inline do Gemini aceita ~20MB;
 * o áudio enviado é FLAC mono 16kHz (medido: ~2,2MB/min com trilha), então
 * 15MB só estoura com clipe muito acima do teto de duração (300 s).
 */
export const MAX_SUBTITLE_AUDIO_BYTES = 15 * 1024 * 1024;

/**
 * M-240 — PURA: converte o tempo devolvido pelo modelo em segundos.
 * Aceita "MM:SS", "M:SS", "MM:SS.s" e "H:MM:SS" (o formato pedido) e número
 * (compatibilidade com respostas antigas). Minutos/segundos fora de 0–59 ou
 * texto qualquer → NaN (o segmento é descartado).
 */
export function parseTimestamp(v: unknown): number {
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? v : NaN;
  if (typeof v !== "string") return NaN;
  const m = v.trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/);
  if (!m) return NaN;
  const h = m[1] ? Number(m[1]) : 0;
  const min = Number(m[2]);
  const s = Number(m[3]);
  if ((m[1] && min > 59) || s >= 60) return NaN;
  return h * 3600 + min * 60 + s;
}

const TimeSchema = z.union([z.number(), z.string()]);
const SegmentSchema = z.object({
  start: TimeSchema,
  end: TimeSchema,
  text: z.string(),
});

const ResponseSchema = z.object({
  segments: z.array(SegmentSchema),
});

/**
 * Prompt da transcrição traduzida. As regras de forma (segmentos curtos,
 * 1–3 s) existem porque a legenda é queimada em até 2 linhas: segmento longo
 * vira parede de texto sobre o vídeo.
 *
 * M-240 — tempos em "MM:SS". NÃO voltar para segundos decimais: medido em
 * 24/11/2026, segundos decimais esticam a escala ~1,45× (legenda 30–61 s
 * atrasada no fim do vídeo); MM:SS acerta (pior caso 2,9 s).
 */
export const TWEET_REEL_SUBTITLE_PROMPT =
  "Você legenda vídeos curtos para um público brasileiro que assiste SEM SOM. " +
  "Ouça a FALA desta mídia e devolva legendas em português do Brasil NATURAL " +
  "(tradução fiel do sentido, como um legendador profissional faria — nunca " +
  "tradução palavra por palavra). Se a fala já estiver em português, só " +
  "transcreva e segmente. Regras: segmentos CURTOS, de 1 a 3 segundos cada, " +
  "com no máximo 80 caracteres; acompanhe o ritmo da fala; não invente nada " +
  "que não foi dito; não descreva música, ruídos nem sons ([música], [risos]); " +
  "sem emojis, sem hashtags, sem markdown. Os campos start e end são TEXTO no " +
  'formato MM:SS (minutos:segundos, ex.: "01:07"), relativos ao início da ' +
  "mídia. Se NÃO houver fala (só música, silêncio ou ruído), responda " +
  '{"segments":[]}. Responda APENAS JSON válido, exatamente neste formato: ' +
  '{"segments":[{"start":"MM:SS","end":"MM:SS","text":"<legenda>"}]}';

/**
 * Fase 14 (2b) — trecho, em segundos, em que o detector de fala local
 * (src/python/detect_speech.py) ouviu voz.
 */
export interface TrechoDeFala {
  start: number;
  end: number;
}

/** Fase 14 (2b) — opções da transcrição. Sem opções, a chamada é a do M-240. */
export interface TranscricaoOpcoes {
  /**
   * Trechos em que o detector local mediu fala. Vão no prompt da NOVA
   * tentativa, quando o modelo respondeu "sem fala" para um clipe em que o
   * detector ouviu gente falando (ver decideSubtitleVerdict, em
   * src/media/speech-check.ts). Ausente ou vazio = prompt de sempre.
   */
  trechosDeFala?: readonly TrechoDeFala[];
}

/** PURA — segundos → "MM:SS", o mesmo formato que o prompt pede de volta. */
export function formatMmSs(seconds: number): string {
  const total = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const mm = String(Math.floor(total / 60)).padStart(2, "0");
  const ss = String(total % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}

/**
 * PURA — prompt da legenda. Sem trechos é EXATAMENTE o
 * TWEET_REEL_SUBTITLE_PROMPT (a 1ª chamada não muda). Com trechos, acrescenta o
 * aviso de que um detector local mediu fala e onde — o modelo é chamado a ouvir
 * de novo aqueles pontos antes de repetir "sem fala".
 */
export function buildSubtitlePrompt(trechos?: readonly TrechoDeFala[]): string {
  const validos = (trechos ?? []).filter(
    (t) => Number.isFinite(t.start) && Number.isFinite(t.end) && t.end > t.start
  );
  if (validos.length === 0) return TWEET_REEL_SUBTITLE_PROMPT;
  const lista = validos
    .map((t) => `${formatMmSs(t.start)}–${formatMmSs(t.end)}`)
    .join(", ");
  return (
    TWEET_REEL_SUBTITLE_PROMPT +
    " ATENÇÃO: um detector de voz local mediu FALA HUMANA nesta mídia, nos " +
    `trechos (MM:SS) ${lista}. Ouça esses trechos de novo, com atenção, e ` +
    'legende o que é dito neles. Só responda {"segments":[]} se, mesmo nesses ' +
    "trechos, não houver nenhuma palavra falada."
  );
}

/** Remove marcações de som/música que o modelo às vezes devolve apesar do prompt. */
function cleanSegmentText(text: string): string {
  return text
    .replace(/\[[^\]]*\]|\([^)]*(música|music|risos|laughs?|aplausos|applause)[^)]*\)/gi, " ")
    .replace(/[♪♫*#]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * M-240 — PURA: classifica a resposta do modelo.
 *
 * JSON inválido ou fora do schema → "falhou" (não sabemos se havia fala).
 * Dentro do schema: descarta segmentos sem texto, com tempo ilegível ou com
 * end ≤ start, ordena por start e corta sobreposição (o fim de um não passa do
 * início do próximo — duas legendas empilhadas na tela). Nenhum segmento
 * válido → "sem-fala".
 *
 * Duas mudas podem empatar o tempo (MM:SS tem resolução de 1 s): um segmento
 * com start === end ganha 1 s, limitado pelo início do próximo.
 */
export function classificaRespostaLegenda(raw: string): TranscricaoResultado {
  const cleaned = (raw ?? "")
    .trim()
    .replace(/^```(?:json)?\n?/, "")
    .replace(/\n?```$/, "");
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    return { kind: "falhou", motivo: "resposta não é JSON" };
  }
  const result = ResponseSchema.safeParse(parsed);
  if (!result.success) return { kind: "falhou", motivo: "JSON fora do contrato" };

  const segs = result.data.segments
    .map((s) => ({
      start: parseTimestamp(s.start),
      end: parseTimestamp(s.end),
      text: cleanSegmentText(s.text),
      // Empate só é "mesmo segundo" quando o tempo veio em MM:SS (resolução
      // de 1 s). Em segundos decimais, duração zero é lixo — descartado.
      resolucaoDeSegundo: typeof s.start === "string" && typeof s.end === "string",
    }))
    // Tempo INVERTIDO (fim antes do início) é lixo do modelo: descartado.
    .filter(
      (s) =>
        s.text.length > 0 &&
        Number.isFinite(s.start) &&
        Number.isFinite(s.end) &&
        s.end >= s.start
    )
    .sort((a, b) => a.start - b.start);

  for (let i = 0; i < segs.length; i++) {
    const next = segs[i + 1];
    // EMPATE (mesmo segundo — resolução do MM:SS): ganha 1 s, até o próximo.
    if (segs[i].resolucaoDeSegundo && segs[i].end === segs[i].start) {
      segs[i].end = next ? Math.min(segs[i].start + 1, next.start) : segs[i].start + 1;
    }
    if (next && segs[i].end > next.start) segs[i].end = next.start;
  }
  const valid = segs
    .filter((s) => s.end > s.start)
    .map(({ start, end, text }) => ({ start, end, text }));
  return valid.length > 0 ? { kind: "legendas", segments: valid } : { kind: "sem-fala" };
}

/**
 * PURA — compatibilidade (M-235): segmentos válidos ou null (fora do
 * contrato OU sem fala). Código novo usa classificaRespostaLegenda.
 */
export function parseSubtitleSegments(raw: string): SubtitleSegment[] | null {
  const r = classificaRespostaLegenda(raw);
  return r.kind === "legendas" ? r.segments : null;
}

/**
 * Fase 14 (2d) — modelo RESERVA padrão da legenda queimada.
 *
 * MEDIDO em 01/12/2026: sincronia da legenda (TWEET_REEL_SUBTITLE_PROMPT,
 * temperatura 0, FLAC mono 16 kHz) contra as palavras do Whisper local
 * (faster-whisper small), em 4 reels reais da conta com fala em inglês — Embo
 * (83 s), OpenWorks (166 s), GPT-Rosalind (84 s) e RSA (36 s). Desvio do início
 * de cada legenda em relação à fala, mediana/p90 em segundos, na ordem dos
 * reels (a medida tem ~1 s de ruído):
 *   • gemini-2.5-flash (o primário): 0,8/1,3 · 1,4/4,1 · 1,7/4,0 · 0,7/1,3;
 *     segmentos de até 4 s; 10 a 40 s de resposta;
 *   • gemini-3.1-flash-lite (esta reserva): 1,0/2,3 · 1,4/3,4 · 1,0/3,2 ·
 *     0,9/3,3, conferido a olho nos 4; 4 a 12 s de resposta; segmentos mais
 *     longos (até 11 s, alguns acima de 80 caracteres), que o segmentsToCues
 *     reparte em telas de até 2 linhas;
 *   • gemini-2.5-flash-lite (a reserva geral, GEMINI_FALLBACK_MODEL): 3,4/7,8 ·
 *     2,6/5,1 · 2,4/4,1 · 0,8/1,9 — atrasa até ~8 s e inventa tempo depois do
 *     fim da fala.
 * Ficaram de fora, medidos só no Embo: gemini-3.5-flash 4,4/5,6 (tempos em
 * grade de 3 s), gemini-3.6-flash 4,0/7,6, gemini-3.5-flash-lite 33/64 (tempos
 * inventados), gemini-3.7-flash 1,3/2,6 com 68 s de resposta e gemini-3.8-flash
 * 0,8/2,0 com 54 s e 503 frequente.
 */
export const MODELO_RESERVA_DA_LEGENDA_PADRAO = "gemini-3.1-flash-lite";

/**
 * Fase 14 (2d) — a reserva da legenda queimada: GEMINI_TRANSCRIBE_FALLBACK_MODEL
 * ou, sem a env, o modelo medido acima. Vale nos dois caminhos que chegam à
 * reserva no withModelFallback: sobrecarga do primário (2a) e cota (M-222).
 * Lida a cada chamada, como o GEMINI_TRANSCRIBE_MODEL.
 *
 * Só a legenda queimada usa. A legenda do post, o juiz da descoberta, a
 * conferência visual do clipe e a geração de clientes seguem com a reserva
 * geral (GEMINI_FALLBACK_MODEL); a transcrição do talking-head (gemini-client)
 * segue sem reserva. "" = sem reserva (só o primário, com as esperas); com o
 * valor da reserva geral (gemini-2.5-flash-lite), a sequência de chamadas e
 * esperas é a de antes do 2d (o "sem fala" da reserva, desde a revisão do 2d,
 * não libera o reel em caminho nenhum — ver transcreverFalaDoClipe).
 */
export function modeloReservaDaLegenda(): string {
  return (process.env.GEMINI_TRANSCRIBE_FALLBACK_MODEL ?? MODELO_RESERVA_DA_LEGENDA_PADRAO).trim();
}

/** A escada do item 2a na legenda queimada (o primário sempre com a 1ª tentativa). */
const ESCADA_DA_LEGENDA: ModelFallbackOptions = { overload: true, primaryFirst: true };

/**
 * Fase 14 (2d, revisão) — o Gemini RECUSOU o pedido (HTTP 400, 403 ou 404) e o
 * withModelFallback o tratou como erro comum (nem cota nem sobrecarga, que têm
 * escada própria)? Devolve o status, ou null. É o que ele responde a um modelo
 * com nome errado, aposentado ou sem acesso, e a um recurso que o modelo não
 * aceita: configuração, que repetir a mesma chamada não conserta. Mesma régua
 * da conferência visual do clipe (statusDeRecusa em visual-qa.ts, revisão do
 * 2c): lê o `status` numérico do erro do SDK por duck typing.
 */
function statusDeRecusa(err: unknown): 400 | 403 | 404 | null {
  if (isQuotaError(err) || isOverloadError(err)) return null;
  const status = (err as { status?: unknown } | null | undefined)?.status;
  return status === 400 || status === 403 || status === 404 ? status : null;
}

/**
 * Revisão da integração das Etapas 1 e 2 — o erro é falta da cota gratuita do
 * DIA? Vale o 429 com o detalhe "PerDay" (readQuotaInfo, M-222) e o erro que o
 * disjuntor do M-222 lança quando os dois modelos já estão marcados no processo
 * ("cota diária esgotada em …"). A cota POR MINUTO não entra: ela passa em
 * segundos e a rodada seguinte não esbarra nela. É a régua do "sem-cota" da
 * conferência visual do clipe (ehCotaDiariaEsgotada, em visual-qa.ts).
 */
function ehCotaDoDia(err: unknown): boolean {
  if (!isQuotaError(err)) return false;
  if (readQuotaInfo(err).daily) return true;
  return /cota diária esgotada/i.test(err instanceof Error ? err.message : String(err));
}

/**
 * M-240 — transcreve + traduz a fala do clipe em UMA chamada Gemini.
 * NUNCA lança: qualquer falha → { kind: "falhou", motivo }.
 *
 * Fase 14 (2a, revisão) — "sem fala" só vale vindo de quem foi medido. Com a
 * tolerância a sobrecarga, o modelo reserva passa a responder na hora sempre
 * que o primário devolve 503 (de 24/11 a 01/12/2026 o 503 apareceu em 6 de 13
 * montagens), e o "sem fala" da reserva nunca foi medido. Se ela disser "sem
 * fala" para um clipe com fala em inglês, o reel iria ao ar sem legenda — o
 * defeito que o M-240 fechou. Então: primário recusou por sobrecarga nesta
 * chamada + resposta da reserva "sem fala" → "falhou" (antes do 2a esse mesmo
 * 503 já dava "falhou"). A 2ª tentativa do prepareTweetReelSubtitles volta ao
 * primário (`primaryFirst`): se ele confirmar "sem fala", o reel segue sem
 * legenda; se não, fica segurado.
 *
 * Não muda: legendas vindas da reserva continuam valendo.
 *
 * Fase 14 (2d) — a reserva é a da legenda (modeloReservaDaLegenda), escolhida
 * pela SINCRONIA medida contra o Whisper local; a reserva geral atrasava a
 * legenda até ~8 s. A medição usou só clipes com fala: o "sem fala" da reserva
 * continua sem medida, e a regra acima continua.
 *
 * Revisão do 2d — a regra vale também para a reserva alcançada por COTA (429
 * persistente ou primário sem cota hoje). Antes, nesse caminho, a reserva era a
 * geral, cuja cota diária a geração de clientes também gasta: sem cota nela, a
 * chamada falhava e o candidato voltava à fila. Com o pool próprio, a reserva
 * responde, e o "sem fala" dela liberava o reel ou, na classe "fala" do
 * detector, encerrava o candidato. Agora vira "falhou": o candidato volta à fila
 * para o primário, e só a medida "sem-fala" do detector local libera o reel sem
 * legenda (matriz do 2b).
 *
 * Revisão do 2d — reserva RECUSADA pelo Gemini (statusDeRecusa: nome errado,
 * modelo aposentado, sem acesso). A escada do 2a propaga esse erro na hora;
 * com o primário sobrecarregado, a legenda ficava PIOR que sem reserva (sem
 * reserva, o primário ganha de novo a vez depois de 15 s e de 45 s). Então: a
 * recusa sai no log como ERRO pedindo para conferir
 * GEMINI_TRANSCRIBE_FALLBACK_MODEL e, se o primário tinha recusado por
 * sobrecarga, a chamada recomeça SEM reserva — o primário na hora e, se ele
 * ainda recusar, as esperas de sempre nele mesmo (como o desvio do disjuntor no
 * withModelFallback). No caminho de cota não há o que refazer: sem reserva, a
 * chamada também falharia.
 *
 * Fase 14 (2b) — o detector de fala local passou a medir a fala sem depender
 * do modelo (src/media/speech-check.ts). A regra do "sem fala" da reserva
 * continua aqui como rede para os clipes em que ele não decide ("duvidoso" ou
 * indisponível); quando ele mede que NÃO há fala, o "falhou" desta função não
 * segura mais o reel. `opcoes.trechosDeFala` é a nova tentativa pedida por ele:
 * o prompt leva os trechos em que a fala foi medida (buildSubtitlePrompt). Sem
 * opções, a requisição é byte a byte a de antes.
 *
 * Revisão da integração das Etapas 1 e 2 — a marca `semCota` no "falhou". A
 * montagem conta a falha passageira da legenda (legend_failures: com 2 o
 * candidato perde prioridade para sempre, com 3 sai da fila automática), e num
 * dia em que o primário fica sem a cota do DIA o mesmo vídeo voltava à
 * montagem a cada reposição e somava falhas sem ter defeito nenhum: a reserva
 * diz "sem fala" (a regra acima vira "falhou") e a 2ª tentativa, no mesmo
 * processo, cai no disjuntor do M-222 e dá o mesmo. Leva a marca o "falhou":
 *   • do "sem fala" da reserva quando o primário estava sem a cota do DIA — o
 *     429 dele disse "por dia", ou o disjuntor o pulou sem chamar (com
 *     `primaryFirst` é a única razão para o primário não ser chamado) — e não
 *     recusou por sobrecarga na mesma chamada (aí vale a sobrecarga, como no
 *     motivo; a tentativa seguinte, já no disjuntor, leva a marca);
 *   • do erro que sobrou da escada quando ele é falta da cota do DIA (os dois
 *     modelos sem cota; ehCotaDoDia).
 * Sobrecarga, cota por minuto, recusa do modelo e resposta fora do contrato
 * seguem sem a marca (e são contadas), como o "erro-api" da conferência visual.
 */
export async function transcreverFalaDoClipe(
  audio: Buffer,
  mimeType: string,
  opcoes?: TranscricaoOpcoes
): Promise<TranscricaoResultado> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return { kind: "falhou", motivo: "GEMINI_API_KEY ausente" };
  }
  if (!audio || audio.length === 0) {
    // Sem áudio extraído não há fala a legendar.
    return { kind: "sem-fala" };
  }
  if (audio.length > MAX_SUBTITLE_AUDIO_BYTES) {
    return { kind: "falhou", motivo: `áudio acima do teto inline (${audio.length}b)` };
  }

  // Mesmo modelo (e override) da transcrição do talking-head (W-41).
  const primary = process.env.GEMINI_TRANSCRIBE_MODEL ?? "gemini-2.5-flash";
  // Fase 14 (2d) — a reserva é a da legenda, medida (não a geral do motor).
  const reserva = modeloReservaDaLegenda();
  let usedModel = primary;
  // Fase 14 (2a, revisão) — o primário recusou por sobrecarga NESTA chamada?
  // Diz se a reserva respondeu no lugar dele por causa do 503 ou por cota (o
  // motivo do "falhou" e, na revisão do 2d, se vale refazer sem a reserva).
  let primarioSobrecarregado = false;
  // Revisão da integração das Etapas 1 e 2 — o primário chegou a ser chamado?
  // E recusou por falta da cota do DIA? (a marca `semCota` — ver o comentário
  // da função)
  let primarioChamado = false;
  let primarioSemCotaDoDia = false;
  try {
    const genAI = new GoogleGenerativeAI(apiKey);
    const chamar = async (modelName: string): Promise<GenerateContentResult> => {
      usedModel = modelName;
      if (modelName === primary) primarioChamado = true;
      try {
        return await genAI
          .getGenerativeModel({
            model: modelName,
            generationConfig: {
              responseMimeType: "application/json",
              temperature: 0, // transcrição/tradução fiel — sem criatividade
            },
          })
          .generateContent([
            { text: buildSubtitlePrompt(opcoes?.trechosDeFala) },
            { inlineData: { mimeType, data: audio.toString("base64") } },
          ]);
      } catch (err) {
        if (modelName === primary && isOverloadError(err)) primarioSobrecarregado = true;
        if (modelName === primary && ehCotaDoDia(err)) primarioSemCotaDoDia = true;
        throw err;
      }
    };
    // Fase 14 (2a) — a escada liga a tolerância a sobrecarga: o 503 "model is
    // currently overloaded" deixava o reel sem legenda queimada (medido de
    // 24/11 a 01/12/2026). Agora troca de modelo na hora e, se os dois
    // recusarem, espera 15 s e 45 s antes de desistir. Fase 14 (2d): a reserva
    // é a da legenda (modeloReservaDaLegenda), na sobrecarga e na cota.
    // `primaryFirst`: o modelo primário sempre tem a 1ª tentativa — o disjuntor
    // curto não desvia a transcrição para a reserva.
    let result: GenerateContentResult;
    try {
      result = await withModelFallback(chamar, primary, reserva, ESCADA_DA_LEGENDA);
    } catch (err) {
      // Revisão do 2d — a reserva recusada pelo Gemini (ver o comentário da
      // função): erro no log e, com o primário sobrecarregado, tudo de novo sem
      // a reserva. Qualquer outro erro segue para o "falhou" de sempre.
      const status = reserva !== primary && usedModel === reserva ? statusDeRecusa(err) : null;
      if (status === null) throw err;
      console.error(
        `[tweet-reel-transcript] o Gemini recusou a reserva da legenda ${reserva} (HTTP ${status}) — confira GEMINI_TRANSCRIBE_FALLBACK_MODEL` +
          (primarioSobrecarregado
            ? `; tentando de novo só o ${primary}, com as esperas de 15 s e 45 s`
            : "")
      );
      if (!primarioSobrecarregado) throw err;
      result = await withModelFallback(chamar, primary, "", ESCADA_DA_LEGENDA);
    }
    // Tag `gemini-quota` (grep do watchdog/dashboard): custo por reel visível.
    console.log(
      `[tweet-reel-transcript] gemini-quota: legenda do tweet-reel (M-235) — 1 chamada (${usedModel})`
    );
    const veredito = classificaRespostaLegenda(result.response.text());
    if (veredito.kind === "sem-fala" && usedModel !== primary) {
      // "Sem fala" dito pela reserva no lugar do primário — por sobrecarga ou,
      // desde a revisão do 2d, por cota: não libera o reel (ver o comentário da
      // função).
      // Revisão da integração das Etapas 1 e 2 — se quem tirou o primário foi
      // a cota do DIA, a falha leva a marca `semCota`.
      const semCota =
        !primarioSobrecarregado && (primarioSemCotaDoDia || !primarioChamado);
      return {
        kind: "falhou",
        motivo:
          `${usedModel} respondeu "sem fala" no lugar do ${primary}, que ` +
          `${primarioSobrecarregado ? "recusou por sobrecarga" : "estava sem cota"} — ` +
          'o "sem fala" da reserva não foi medido; veredito não confirmado',
        ...(semCota ? { semCota: true as const } : {}),
      };
    }
    return veredito;
  } catch (err) {
    return {
      kind: "falhou",
      motivo: `${usedModel}: ${err instanceof Error ? err.message : String(err)}`.slice(0, 300),
      // Revisão da integração das Etapas 1 e 2 — os dois modelos sem a cota do DIA.
      ...(ehCotaDoDia(err) ? { semCota: true as const } : {}),
    };
  }
}

/**
 * Compatibilidade (M-235): segmentos ou null. Código novo usa
 * transcreverFalaDoClipe, que diz POR QUE não há legenda.
 */
export async function transcribeTweetReelSubtitles(
  audio: Buffer,
  mimeType: string
): Promise<SubtitleSegment[] | null> {
  const r = await transcreverFalaDoClipe(audio, mimeType);
  if (r.kind === "falhou") {
    console.warn(`[tweet-reel-transcript] M-235: transcrição falhou — ${r.motivo}`);
  }
  return r.kind === "legendas" ? r.segments : null;
}
