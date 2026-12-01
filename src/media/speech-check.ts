/**
 * speech-check.ts — Fase 14 (2b): o que fazer com a MEDIDA DE FALA do clipe.
 *
 * PROBLEMA: quem dizia se o clipe do tweet-reel tinha fala era o próprio Gemini
 * que faz a legenda (M-240). Um "sem fala" errado dele, ou um áudio que nem
 * chegou a ser extraído, publicava o reel em inglês sem legenda — e o fundador
 * já disse que não é para postar o que não se entende. O inverso também
 * acontecia: clipe só com música ficava segurado porque o Gemini estava fora do
 * ar e ninguém sabia dizer que não havia o que legendar.
 *
 * SOLUÇÃO: um detector local (Silero VAD, src/python/detect_speech.py) mede a
 * fala no próprio áudio, sem rede. Este módulo é a parte PURA (sem I/O, toda
 * testável): lê a saída do detector, classifica o clipe e diz, a cada resposta
 * da transcrição, qual é o próximo passo. Quem executa (ffmpeg, Python,
 * Gemini) é o prepareTweetReelSubtitles, em tweet-reel-subtitles.ts.
 *
 * RÉGUAS — medidas em 16 reels reais da conta (especificação da Fase 14):
 *   • 5 com fala: 65–88% das janelas com p > 0,5 e p_max 1,00;
 *   • 8 só com música: p_max ≤ 0,54;
 *   • 2 sem faixa de áudio; 1 limítrofe, com 1,0 s de fala.
 * Conferidas de novo em 01/12/2026 com o silero-vad 6.3 (harness
 * _speech-check.harness.test.ts): reel com fala em inglês → 71,3 s de fala em
 * 82,9 s (86% das janelas), p_max 1,00; reel só com música → 0,0 s, p_max 0,06;
 * silêncio, tom puro de 440 Hz e ruído rosa → 0,0 s, p_max 0,04, 0,23 e de
 * 0,06 a 0,21 (o ruído muda a cada geração).
 */
import { z } from "zod";
import type { AudioPresence } from "./media-probe.js";

/** Trecho em que o detector ouviu fala, em segundos desde o início do clipe. */
export interface SpeechSegment {
  start: number;
  end: number;
}

/** A medida do detector (saída do detect_speech.py, já validada). */
export interface SpeechMeasure {
  /** Segundos de fala: janelas de 32 ms com p > 0,5. */
  speechSeconds: number;
  /** Fração das janelas com p > 0,5 (0 a 1). */
  ratio: number;
  /** Maior sequência ininterrupta de janelas com fala, em segundos. */
  longestRun: number;
  /** Maior probabilidade de fala entre as janelas (0 a 1). */
  pMax: number;
  /** Trechos de fala, em ordem. */
  segments: SpeechSegment[];
}

/**
 * Classe do clipe quanto à fala:
 *   • "sem-audio"     — não há faixa de áudio;
 *   • "sem-fala"      — menos de 1,0 s de fala E p_max < 0,6 (música, ruído);
 *   • "fala"          — 3 s ou mais de fala: a legenda é obrigatória;
 *   • "duvidoso"      — o resto (o Gemini decide, como no M-240);
 *   • "indeterminado" — o detector não respondeu (idem).
 */
export type SpeechClass =
  | "sem-audio"
  | "sem-fala"
  | "fala"
  | "duvidoso"
  | "indeterminado";

/** "fala": a partir de quantos segundos de fala a legenda é obrigatória. */
export const SPEECH_MIN_SECONDS = 3;
/** "sem-fala": menos de tantos segundos de fala… */
export const NO_SPEECH_MAX_SECONDS = 1;
/** …e nenhuma janela com probabilidade a partir deste valor. */
export const NO_SPEECH_MAX_P = 0.6;

const MeasureSchema = z.object({
  ok: z.literal(true),
  speech_seconds: z.number().min(0),
  ratio: z.number().min(0).max(1),
  longest_run: z.number().min(0),
  p_max: z.number().min(0).max(1),
  segments: z.array(z.tuple([z.number().min(0), z.number().min(0)])),
});

const ErrorSchema = z.object({ ok: z.literal(false), error: z.string() });

/** Resultado da leitura da saída do detector. */
export type SpeechDetectorOutput =
  | { ok: true; medida: SpeechMeasure }
  | { ok: false; erro: string };

/**
 * PURA — lê o stdout do detect_speech.py. O script imprime UMA linha JSON;
 * vale a última linha não vazia (um aviso de biblioteca antes dela não estraga
 * a leitura). Qualquer coisa fora do contrato → { ok: false, erro } — o
 * chamador trata como "indeterminado", nunca como "sem fala".
 */
export function parseSpeechDetectorOutput(stdout: string): SpeechDetectorOutput {
  const linhas = (stdout ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const ultima = linhas[linhas.length - 1];
  if (!ultima) return { ok: false, erro: "o detector não devolveu nada" };
  let dados: unknown;
  try {
    dados = JSON.parse(ultima);
  } catch {
    return { ok: false, erro: "a saída do detector não é JSON" };
  }
  const falha = ErrorSchema.safeParse(dados);
  if (falha.success) return { ok: false, erro: falha.data.error };
  const medida = MeasureSchema.safeParse(dados);
  if (!medida.success) {
    return { ok: false, erro: "a saída do detector está fora do contrato" };
  }
  const m = medida.data;
  return {
    ok: true,
    medida: {
      speechSeconds: m.speech_seconds,
      ratio: m.ratio,
      longestRun: m.longest_run,
      pMax: m.p_max,
      segments: m.segments
        .map(([start, end]) => ({ start, end }))
        .filter((s) => s.end > s.start)
        .sort((a, b) => a.start - b.start),
    },
  };
}

/**
 * PURA — classifica o clipe. `audio` é o que se sabe da faixa ("sim" quando o
 * áudio foi extraído; senão, o que a sonda disse); `medida` é null quando o
 * detector não rodou ou quebrou.
 */
export function classifySpeech(entrada: {
  audio: AudioPresence;
  medida: SpeechMeasure | null;
}): SpeechClass {
  const m = entrada.medida;
  if (!m) return entrada.audio === "nao" ? "sem-audio" : "indeterminado";
  if (!Number.isFinite(m.speechSeconds) || !Number.isFinite(m.pMax)) {
    return "indeterminado";
  }
  if (m.speechSeconds >= SPEECH_MIN_SECONDS) return "fala";
  if (m.speechSeconds < NO_SPEECH_MAX_SECONDS && m.pMax < NO_SPEECH_MAX_P) {
    return "sem-fala";
  }
  return "duvidoso";
}

/** O que a extração do áudio para a transcrição deu. */
export type AudioExtraction =
  /** O áudio saiu: há o que transcrever. */
  | "ok"
  /** Não saiu porque o clipe não tem faixa de áudio. */
  | "sem-faixa"
  /** A faixa existe e o ffmpeg não conseguiu extrair. */
  | "falhou"
  /** Não saiu e não deu para saber por quê (sonda falhou ou conferência desligada). */
  | "indeterminada";

/**
 * PURA — junta "o áudio saiu?" com o que a sonda disse da faixa. `faixa` null =
 * a sonda não foi consultada (conferência de fala desligada).
 */
export function resolveAudioExtraction(
  extraiu: boolean,
  faixa: AudioPresence | null
): AudioExtraction {
  if (extraiu) return "ok";
  if (faixa === "sim") return "falhou";
  if (faixa === "nao") return "sem-faixa";
  return "indeterminada";
}

/** Resposta de uma tentativa de transcrição (Gemini), reduzida ao que decide. */
export type TranscriptionKind = "legendas" | "sem-fala" | "falhou";

/** Por que o veredito é o que é. */
export type SubtitleCause =
  /** Vale a resposta da transcrição (regra do M-240). */
  | "transcricao"
  /** O clipe não tem faixa de áudio: não há o que legendar. */
  | "sem-faixa"
  /** O áudio não saiu e não se sabe por quê: "sem fala", como no M-240. */
  | "sem-audio-extraivel"
  /** A faixa de áudio existe e a extração falhou. */
  | "extracao"
  /** A transcrição falhou, mas o detector não ouviu fala: nada a legendar. */
  | "detector-sem-fala"
  /** O detector ouviu fala e a transcrição insistiu em "sem fala". */
  | "fala-sem-legenda";

/** Próximo passo da legenda. */
export type SubtitleStep =
  | {
      acao: "transcrever";
      /** Mandar no prompt os trechos em que o detector ouviu fala. */
      comTrechos: boolean;
      /** Esperar a pausa de nova tentativa antes (a anterior falhou). */
      aposPausa: boolean;
    }
  | { acao: "concluir"; veredito: TranscriptionKind; causa: SubtitleCause };

const transcrever = (comTrechos: boolean, aposPausa: boolean): SubtitleStep => ({
  acao: "transcrever",
  comTrechos,
  aposPausa,
});
const concluir = (veredito: TranscriptionKind, causa: SubtitleCause): SubtitleStep => ({
  acao: "concluir",
  veredito,
  causa,
});

/**
 * PURA — a MATRIZ da legenda. Dados a extração, a classe do detector e as
 * respostas da transcrição até aqui (em ordem), devolve o próximo passo.
 *
 * Antes de qualquer transcrição:
 *   • faixa de áudio existe e a extração falhou → "falhou" (antes virava "sem
 *     fala" e o reel saía sem legenda);
 *   • sem faixa, ou não deu para saber → "sem fala" (como no M-240).
 *
 * Com o áudio extraído, a 1ª transcrição acontece SEMPRE, qualquer que seja a
 * classe — é o que deixa o detector rodar em paralelo com ela. Depois:
 *   • "legendas" encerra, em qualquer classe;
 *   • classe "fala" (legenda obrigatória): "sem fala" da transcrição não é
 *     aceito — refaz mandando os trechos do detector; um 2º "sem fala" é
 *     "falhou". Falha da API segue a regra do M-240 (uma nova tentativa depois
 *     da pausa, com os trechos se a anterior já os levava; duas falhas,
 *     "falhou"). No máximo 3 chamadas e 1 pausa;
 *   • classe "sem-fala": a legenda não é obrigatória — se a transcrição
 *     falhar, o reel segue sem legenda, sem nova tentativa (não há o que
 *     legendar; antes o clipe só com música ficava segurado);
 *   • "duvidoso" e "indeterminado": exatamente o M-240 — "sem fala" encerra;
 *     falha → pausa → 2ª tentativa → o que ela disser.
 */
export function decideSubtitleVerdict(entrada: {
  extracao: AudioExtraction;
  classe: SpeechClass;
  respostas: readonly TranscriptionKind[];
}): SubtitleStep {
  const { extracao, classe, respostas } = entrada;
  if (extracao === "falhou") return concluir("falhou", "extracao");
  if (extracao === "sem-faixa") return concluir("sem-fala", "sem-faixa");
  if (extracao === "indeterminada") return concluir("sem-fala", "sem-audio-extraivel");

  const ultima = respostas[respostas.length - 1];
  if (ultima === undefined) return transcrever(false, false);
  if (ultima === "legendas") return concluir("legendas", "transcricao");

  const falhas = respostas.filter((r) => r === "falhou").length;
  const semFalas = respostas.filter((r) => r === "sem-fala").length;

  if (ultima === "falhou") {
    if (classe === "sem-fala") return concluir("sem-fala", "detector-sem-fala");
    if (falhas >= 2) return concluir("falhou", "transcricao");
    // Na classe "fala", se um "sem fala" já foi contestado, a nova tentativa
    // mantém os trechos do detector que a anterior levava.
    return transcrever(classe === "fala" && semFalas > 0, true);
  }

  // A transcrição respondeu "sem fala".
  if (classe !== "fala") return concluir("sem-fala", "transcricao");
  if (semFalas >= 2) return concluir("falhou", "fala-sem-legenda");
  return transcrever(true, false);
}

/** Máximo de trechos listados no prompt da nova tentativa. */
export const PROMPT_MAX_INTERVALS = 12;

/**
 * PURA — trechos do detector preparados para o prompt da nova tentativa:
 * arredondados para segundos inteiros (o prompt fala em MM:SS), unidos quando
 * a pausa entre eles é de até 1 s e limitados aos `max` mais longos, em ordem
 * cronológica (lista curta: o modelo precisa saber ONDE ouvir, não receber um
 * mapa de cada respiração).
 */
export function speechIntervalsForPrompt(
  segments: readonly SpeechSegment[],
  max: number = PROMPT_MAX_INTERVALS
): SpeechSegment[] {
  const inteiros = segments
    .filter(
      (s) => Number.isFinite(s.start) && Number.isFinite(s.end) && s.end > s.start && s.start >= 0
    )
    .map((s) => ({ start: Math.floor(s.start), end: Math.ceil(s.end) }))
    .sort((a, b) => a.start - b.start);
  const unidos: SpeechSegment[] = [];
  for (const s of inteiros) {
    const anterior = unidos[unidos.length - 1];
    if (anterior && s.start - anterior.end <= 1) {
      anterior.end = Math.max(anterior.end, s.end);
    } else {
      unidos.push({ ...s });
    }
  }
  if (unidos.length <= max) return unidos;
  return [...unidos]
    .sort((a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start)
    .slice(0, Math.max(0, max))
    .sort((a, b) => a.start - b.start);
}

/** Número com `casas` decimais e vírgula (1.5 → "1,5"). */
function br(n: number, casas: number): string {
  return n.toFixed(casas).replace(".", ",");
}

/** PURA — a medida numa frase, para o log e para o motivo da falha. */
export function formatSpeechMeasure(m: SpeechMeasure): string {
  return (
    `${br(m.speechSeconds, 1)} s de fala (${Math.round(m.ratio * 100)}% das janelas), ` +
    `p_max ${br(m.pMax, 2)}, maior sequência ${br(m.longestRun, 1)} s`
  );
}
