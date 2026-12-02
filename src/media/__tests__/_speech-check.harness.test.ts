/**
 * HARNESS (manual, fora do npm test) — DETECTOR DE FALA LOCAL com áudio de
 * verdade (fase 14, item 2b).
 *
 * O CI só instala Pillow, então nada do `npm test` pode importar onnxruntime.
 * Este arquivo é a prova ponta a ponta, rodada na máquina de quem mexe no
 * detector: ffmpeg REAL (extractTranscriptionAudio com a 2ª saída PCM) →
 * Python + Silero VAD REAIS (detectSpeech → src/python/detect_speech.py) →
 * classifySpeech → prepareTweetReelSubtitles com a transcrição simulada (nenhuma
 * chamada ao Gemini).
 *
 * Precisa de: ffmpeg e ffprobe no PATH (ou FFMPEG_PATH/FFPROBE_PATH) e um
 * Python com onnxruntime e numpy (PYTHON_BIN_PATH, default "python").
 *
 * Amostras:
 *   • sintéticas, geradas aqui pelo ffmpeg: silêncio, tom puro de 440 Hz, ruído
 *     rosa e um vídeo sem faixa de áudio;
 *   • controle positivo, gerado aqui (sem arquivo e sem variável de ambiente):
 *     voz sintética — pulsos glotais e formantes de vogal (ver vozSintetica). É
 *     o que prova que o detector OUVE: sem ele, um detector surdo passava em
 *     todos os casos sintéticos, que só esperam "sem fala";
 *   • reais (opcionais): AMOSTRA_FALA e AMOSTRA_MUSICA — caminho local ou URL
 *     http(s) de um vídeo COM fala e de um SÓ com música. Sem as variáveis, os
 *     dois casos reais são pulados. Os arquivos ficam na pasta temporária do
 *     sistema e são apagados no fim — nunca vão para o repositório.
 *
 * Rode:
 *   AMOSTRA_FALA=<mp4 com fala> AMOSTRA_MUSICA=<mp4 só com música> \
 *   npx vitest run --config vitest.harness.config.ts \
 *     src/media/__tests__/_speech-check.harness.test.ts
 *
 * MEDIDO em 01/12/2026 (silero-vad 6.3, onnxruntime 1.25.1, numpy 2.3.5,
 * ffmpeg 8.0.1, Python 3.11.9, Windows) — "detector" = o processo Python
 * inteiro (subida + modelo + inferência):
 *   reel com fala em inglês (24/11, 82,9 s) → 71,264 s de fala (85,9% das
 *     janelas), p_max 1,00, maior sequência 5,824 s, 11 trechos → "fala";
 *     detector em 1,5 a 2,9 s (0,77 s de inferência);
 *   reel só com música (28/11, 59,2 s)      → 0,0 s, p_max 0,0551 → "sem-fala";
 *     detector em 1,3 a 2,5 s (0,55 s de inferência);
 *   os mesmos 83 s de fala repetidos até 300 s (o teto do reel) → detector em
 *     3,6 s (2,75 s de inferência);
 *   silêncio (20 s) → 0,0 s, p_max 0,039; tom de 440 Hz (20 s) → 0,0 s,
 *     p_max 0,231; ruído rosa (20 s, semente 14) → 0,0 s, p_max 0,096 (sem
 *     semente fixa variou de 0,06 a 0,21) → "sem-fala"; detector em 1 a 1,5 s;
 *   vídeo sem faixa de áudio → a extração não sai e a sonda diz "nao" →
 *     "sem-audio";
 *   voz sintética (8 s, controle positivo) → PCM direto no detector: 6,432 s de
 *     fala (80,4% das janelas), p_max 0,9986; pelo ffmpeg (clipe com AAC):
 *     6,8 s (85% das janelas), p_max 1,00 → "fala".
 * A 2ª saída (PCM) do ffmpeg custou ~0,2 s a mais na extração dos 83 s e o
 * FLAC que vai ao Gemini saiu byte a byte igual ao de antes.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  detectSpeech,
  extractTranscriptionAudio,
  prepareTweetReelSubtitles,
} from "../tweet-reel-subtitles.js";
import { probeMedia } from "../media-probe.js";
import {
  classifySpeech,
  formatSpeechMeasure,
  speechIntervalsForPrompt,
  type SpeechClass,
  type SpeechMeasure,
} from "../speech-check.js";
import type {
  TranscricaoOpcoes,
  TranscricaoResultado,
} from "../../generation/tweet-reel-transcript.js";

const ROOT = path.resolve(__dirname, "..", "..", "..");
const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";
const PY = process.env.PYTHON_BIN_PATH || "python";
const SCRIPT = path.join(ROOT, "src", "python", "detect_speech.py");
const TMP = path.join(os.tmpdir(), "speech-check-harness-2b");

/** Linha da tabela impressa no fim. */
const tabela: string[] = [];

function ffmpeg(args: string[]) {
  execFileSync(FFMPEG, ["-v", "error", "-y", ...args], { stdio: "pipe" });
}

/** Clipe 640x360 de `segundos` com a fonte de áudio lavfi dada (null = sem faixa). */
function clipeSintetico(nome: string, segundos: number, audio: string | null): string {
  const out = path.join(TMP, `${nome}.mp4`);
  const video = ["-f", "lavfi", "-i", `testsrc=size=640x360:rate=30:duration=${segundos}`];
  const codec = ["-c:v", "libx264", "-pix_fmt", "yuv420p"];
  if (audio === null) ffmpeg([...video, ...codec, "-an", out]);
  else ffmpeg([...video, "-f", "lavfi", "-i", audio, "-t", String(segundos), ...codec, "-c:a", "aac", "-shortest", out]);
  return out;
}

/**
 * CONTROLE POSITIVO sem arquivo e sem variável de ambiente (revisão do 2b): VOZ
 * SINTÉTICA em PCM s16le mono 16 kHz — um trem de pulsos glotais (~120 Hz, com
 * entonação e vibrato) passando por três formantes de vogal, em sílabas de
 * 180 ms com 60 ms de pausa (a-e-i-o-u). Não é fala de gente: é o sinal mais
 * simples que o Silero mede como voz, gerado aqui e sempre igual (nada de
 * sorteio).
 *
 * Por que existe: rodado do jeito padrão, o harness só tinha controles
 * NEGATIVOS (silêncio, tom, ruído → 0 s) e os reels com fala dependiam de
 * AMOSTRA_FALA. Um detector SURDO (bytes lidos na ordem errada, por exemplo)
 * responde ok:true com 0 s para qualquer áudio e passava em tudo — e "sem fala"
 * é justamente a classe em que a matriz deixa o reel sair sem legenda quando o
 * Gemini falha.
 */
function vozSintetica(segundos: number): Buffer {
  const SR = 16000;
  /** Três formantes por vogal: [frequência, largura de banda], em Hz. */
  const VOGAIS: Array<Array<[number, number]>> = [
    [[730, 90], [1090, 110], [2440, 170]], // a
    [[530, 80], [1840, 120], [2480, 170]], // e
    [[270, 60], [2290, 130], [3010, 180]], // i
    [[570, 80], [840, 100], [2410, 170]], // o
    [[300, 60], [870, 100], [2240, 170]], // u
  ];
  const n = Math.round(segundos * SR);
  const silaba = Math.round(0.18 * SR);
  const passo = silaba + Math.round(0.06 * SR);
  const borda = Math.round(0.02 * SR); // ataque e queda de cada sílaba
  const onda = new Float64Array(n);
  const y1 = [0, 0, 0];
  const y2 = [0, 0, 0];
  let fase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const k = Math.floor(i / passo);
    const pos = i - k * passo;
    const vogal = VOGAIS[k % VOGAIS.length];
    const f0 =
      120 * (1 + 0.15 * Math.sin(2 * Math.PI * 0.4 * t)) * (1 + 0.03 * Math.sin(2 * Math.PI * 5.5 * t));
    fase += f0 / SR;
    let pulso = 0;
    if (fase >= 1) {
      fase -= 1;
      pulso = 1;
    }
    const envelope = pos < silaba ? Math.min(1, pos / borda, (silaba - pos) / borda) : 0;
    const x = pulso * envelope;
    let soma = 0;
    for (let f = 0; f < 3; f++) {
      // ressonador de 2ª ordem na frequência do formante
      const [fc, bw] = vogal[f];
      const r = Math.exp((-Math.PI * bw) / SR);
      const y = x * (1 - r) + 2 * r * Math.cos((2 * Math.PI * fc) / SR) * y1[f] - r * r * y2[f];
      y2[f] = y1[f];
      y1[f] = y;
      soma += y / (f + 1);
    }
    onda[i] = soma;
  }
  let pico = 0;
  for (const v of onda) pico = Math.max(pico, Math.abs(v));
  const pcm = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) pcm.writeInt16LE(Math.round((onda[i] / pico) * 0.5 * 32767), i * 2);
  return pcm;
}

/** Clipe 640x360 cujo áudio é um PCM s16le mono 16 kHz (a voz sintética). */
function clipeComPcm(nome: string, segundos: number, pcmPath: string): string {
  const out = path.join(TMP, `${nome}.mp4`);
  ffmpeg([
    "-f", "lavfi", "-i", `testsrc=size=640x360:rate=30:duration=${segundos}`,
    "-f", "s16le", "-ar", "16000", "-ac", "1", "-i", pcmPath,
    "-t", String(segundos), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", out,
  ]);
  return out;
}

/** Caminho local de uma amostra real: baixa se for URL. null se a env não veio. */
async function amostraReal(env: string, nome: string): Promise<string | null> {
  const origem = process.env[env];
  if (!origem) return null;
  if (!/^https?:\/\//i.test(origem)) return origem;
  const destino = path.join(TMP, `${nome}.mp4`);
  const res = await fetch(origem, { signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`download da amostra ${env} respondeu ${res.status}`);
  fs.writeFileSync(destino, Buffer.from(await res.arrayBuffer()));
  return destino;
}

/** Extração REAL (duas saídas) + detector REAL + classe, com os tempos. */
async function medir(
  nome: string,
  videoPath: string
): Promise<{ classe: SpeechClass; medida: SpeechMeasure | null; flac: Buffer | null }> {
  const pcmPath = path.join(TMP, `${nome}.pcm`);
  const t0 = Date.now();
  const flac = await extractTranscriptionAudio({
    videoPath,
    maxSeconds: 300,
    jobId: `harness-2b-${nome}`,
    pcmPath,
  });
  const tExtracao = Date.now() - t0;
  let medida: SpeechMeasure | null = null;
  let tDetector = 0;
  let audio: "sim" | "nao" | "erro" = "sim";
  if (flac) {
    expect(fs.existsSync(pcmPath), "a 2ª saída (PCM) tem de existir").toBe(true);
    const t1 = Date.now();
    medida = await detectSpeech(pcmPath);
    tDetector = Date.now() - t1;
  } else {
    expect(fs.existsSync(pcmPath), "extração falhou: o PCM não pode ficar para trás").toBe(false);
    audio = (await probeMedia(videoPath)).audio;
  }
  const classe = classifySpeech({ audio, medida });
  tabela.push(
    `${nome.padEnd(10)} classe=${classe.padEnd(13)} ` +
      (medida ? formatSpeechMeasure(medida) : `sem medida (faixa de áudio: ${audio})`) +
      ` | trechos=${medida?.segments.length ?? 0} | extração ${tExtracao} ms | detector ${tDetector} ms`
  );
  fs.rmSync(pcmPath, { force: true });
  return { classe, medida, flac };
}

/**
 * Medidas de referência (01/12/2026) dos dois reels publicados usados na
 * medição, pelo SHA-256 do arquivo. Quando a amostra é um deles, o harness
 * confere também os NÚMEROS (com folga para outra versão do ffmpeg), não só a
 * classe — é o que pega um erro no protocolo do modelo. Medido trocando uma
 * coisa por vez numa cópia do script (reel com fala, 71,264 s de referência):
 * sem o contexto de 64 amostras → 24,3 s; sem levar o estado de uma janela
 * para a outra → 65,3 s; janela de 256 → 4,7 s; contexto de 32 → 0 s; bytes
 * invertidos → 0 s; amplitude ×10 → 72,6 s; limiar 0,4 ou 0,6 → 72,0 ou
 * 70,8 s. A folga de 0,3 s pega todos.
 */
const REFERENCIA: Record<string, { speechSeconds: number; pMax: number }> = {
  // reel de 24/11/2026 — fala em inglês
  e8d82913d7a67594c3d1a912e076f8b6839b4f13d9cf4c38f87cc79b553bda04: { speechSeconds: 71.264, pMax: 1 },
  // reel de 28/11/2026 — só música
  "3e23d4aa7ed2bd31b0038bc9c82733f919ebc795a14c32e810b672ed358e81a8": { speechSeconds: 0, pMax: 0.0551 },
};

function conferirReferencia(arquivo: string, medida: SpeechMeasure) {
  const sha = createHash("sha256").update(fs.readFileSync(arquivo)).digest("hex");
  const ref = REFERENCIA[sha];
  if (!ref) return;
  expect(Math.abs(medida.speechSeconds - ref.speechSeconds), "segundos de fala da referência").toBeLessThanOrEqual(0.3);
  expect(Math.abs(medida.pMax - ref.pMax), "p_max da referência").toBeLessThanOrEqual(0.05);
}

/** Transcrição simulada: devolve o roteiro e guarda as opções recebidas. */
function geminiSimulado(roteiro: TranscricaoResultado[]) {
  const chamadas: Array<TranscricaoOpcoes | undefined> = [];
  const transcrever = async (_a: Buffer, _m: string, opcoes?: TranscricaoOpcoes) => {
    chamadas.push(opcoes);
    return roteiro[chamadas.length - 1] ?? { kind: "falhou" as const, motivo: "roteiro acabou" };
  };
  return { transcrever, chamadas };
}

/** Fontes lavfi dos clipes sintéticos (null = vídeo sem faixa de áudio). */
const SINTETICOS: Record<string, { segundos: number; audio: string | null }> = {
  silencio: { segundos: 20, audio: "anullsrc=r=44100:cl=stereo" },
  "tom-440hz": { segundos: 20, audio: "sine=frequency=440:duration=20" },
  // semente fixa: sem ela o p_max do ruído muda a cada geração (0,06 a 0,21 em três rodadas)
  "ruido-rosa": { segundos: 20, audio: "anoisesrc=d=20:c=pink:a=0.5:seed=14" },
  mudo: { segundos: 8, audio: null },
};
const clipes: Record<string, string> = {};
/** Segundos da voz sintética do controle positivo. */
const VOZ_SEGUNDOS = 8;
/** PCM da voz sintética, como o detector o recebe (sem passar pelo ffmpeg). */
const VOZ_PCM = path.join(TMP, "voz-sintetica.pcm");
let fala: string | null = null;
let musica: string | null = null;
const FLAG_ORIGINAL = process.env.TWEET_REEL_SPEECH_CHECK;

beforeAll(async () => {
  process.env.TWEET_REEL_SPEECH_CHECK = "on";
  fs.rmSync(TMP, { recursive: true, force: true });
  fs.mkdirSync(TMP, { recursive: true });
  for (const [nome, c] of Object.entries(SINTETICOS)) {
    clipes[nome] = clipeSintetico(nome, c.segundos, c.audio);
  }
  fs.writeFileSync(VOZ_PCM, vozSintetica(VOZ_SEGUNDOS));
  clipes.voz = clipeComPcm("voz", VOZ_SEGUNDOS, VOZ_PCM);
  fala = await amostraReal("AMOSTRA_FALA", "real-fala");
  musica = await amostraReal("AMOSTRA_MUSICA", "real-musica");
}, 300_000);

afterAll(() => {
  console.log(`\n── detector de fala (fase 14, 2b) ──\n${tabela.join("\n")}\n`);
  fs.rmSync(TMP, { recursive: true, force: true });
  if (FLAG_ORIGINAL === undefined) delete process.env.TWEET_REEL_SPEECH_CHECK;
  else process.env.TWEET_REEL_SPEECH_CHECK = FLAG_ORIGINAL;
});

describe("detector de fala local (fase 14, 2b) — áudio sintético", () => {
  it.each(["silencio", "tom-440hz", "ruido-rosa"])(
    "%s → sem-fala (0 s de fala e p_max abaixo de 0,6)",
    async (nome) => {
      const r = await medir(nome, clipes[nome]);
      expect(r.flac, "o FLAC para o Gemini continua saindo").not.toBeNull();
      expect(r.medida).not.toBeNull();
      expect(r.medida!.speechSeconds).toBe(0);
      expect(r.medida!.pMax).toBeLessThan(0.6);
      expect(r.medida!.segments).toEqual([]);
      expect(r.classe).toBe("sem-fala");
    },
    120_000
  );

  it("vídeo sem faixa de áudio → a extração não sai, a sonda diz 'nao' e a classe é sem-audio", async () => {
    const r = await medir("mudo", clipes.mudo);
    expect(r.flac).toBeNull();
    expect(r.classe).toBe("sem-audio");
  }, 120_000);

  it("ponta a ponta: sem faixa → 'sem fala' sem chamar o Gemini; só ruído + Gemini fora do ar → sai sem legenda", async () => {
    const mudo = geminiSimulado([]);
    expect(
      await prepareTweetReelSubtitles({
        videoPath: clipes.mudo,
        maxSeconds: 300,
        jobId: "harness-2b-e2e-mudo",
        transcrever: mudo.transcrever,
      })
    ).toEqual({ kind: "sem-fala", fala: { classe: "sem-audio", medida: null } });
    expect(mudo.chamadas).toHaveLength(0);

    const ruido = geminiSimulado([{ kind: "falhou", motivo: "503 simulado" }]);
    const veredito = await prepareTweetReelSubtitles({
      videoPath: clipes["ruido-rosa"],
      maxSeconds: 300,
      jobId: "harness-2b-e2e-ruido",
      transcrever: ruido.transcrever,
      dormir: async () => {},
    });
    expect(veredito.kind).toBe("sem-fala");
    expect(veredito.fala?.classe).toBe("sem-fala");
    expect(ruido.chamadas).toHaveLength(1);
  }, 120_000);

  it("faixa de áudio existe e o ffmpeg da extração falha → 'falhou' (sonda REAL)", async () => {
    const antes = process.env.FFMPEG_PATH;
    process.env.FFMPEG_PATH = path.join(TMP, "ffmpeg-que-nao-existe");
    try {
      const gemini = geminiSimulado([]);
      const veredito = await prepareTweetReelSubtitles({
        videoPath: clipes["tom-440hz"],
        maxSeconds: 300,
        jobId: "harness-2b-e2e-extracao",
        transcrever: gemini.transcrever,
      });
      expect(veredito.kind).toBe("falhou");
      expect(veredito.kind === "falhou" && veredito.causa).toBe("extracao");
      expect(gemini.chamadas).toHaveLength(0);
    } finally {
      if (antes === undefined) delete process.env.FFMPEG_PATH;
      else process.env.FFMPEG_PATH = antes;
    }
  }, 120_000);
});

describe("detector de fala local (fase 14, 2b) — controle positivo (voz sintética)", () => {
  /**
   * Referência do PCM da voz sintética entregue DIRETO ao detector (sem ffmpeg
   * no meio), medida em 01/12/2026 com o silero-vad 6.3: 6,432 s de fala em 8 s
   * (80,4% das janelas), p_max 0,9986. Trocando uma coisa por vez numa cópia do
   * script, fora do repositório: bytes invertidos (detector surdo) → 0 s,
   * p_max 0,13; sem o contexto de 64 amostras → 5,152 s; sem levar o estado de
   * uma janela para a outra → 6,080 s; limiar 0,4 ou 0,6 → 7,040 ou 5,984 s;
   * amplitude ×10 ou ÷10 → 6,048 ou 3,136 s; taxa de 8 kHz → 0,640 s. A folga
   * de 0,2 s pega todos (a menor diferença é 0,352 s).
   */
  const VOZ_REFERENCIA = { speechSeconds: 6.432, folga: 0.2 };

  it("PCM direto no detector → fala, p_max a partir de 0,9 e os segundos da referência", async () => {
    const t0 = Date.now();
    const medida = await detectSpeech(VOZ_PCM);
    expect(medida, "o detector tem de responder (Python + onnxruntime + modelo)").not.toBeNull();
    tabela.push(
      `${"voz-pcm".padEnd(10)} classe=${classifySpeech({ audio: "sim", medida }).padEnd(13)} ` +
        `${formatSpeechMeasure(medida!)} | trechos=${medida!.segments.length} | detector ${Date.now() - t0} ms`
    );
    expect(classifySpeech({ audio: "sim", medida })).toBe("fala");
    expect(medida!.pMax).toBeGreaterThanOrEqual(0.9);
    expect(
      Math.abs(medida!.speechSeconds - VOZ_REFERENCIA.speechSeconds),
      `segundos de fala da voz sintética (medido: ${medida!.speechSeconds})`
    ).toBeLessThanOrEqual(VOZ_REFERENCIA.folga);
    expect(medida!.segments.length).toBeGreaterThan(0);
  }, 120_000);

  it("clipe com a voz, ponta a ponta (ffmpeg → detector → matriz): fala; 'sem fala' do Gemini é contestado com os trechos e, persistindo, falhou", async () => {
    const r = await medir("voz", clipes.voz);
    expect(r.flac).not.toBeNull();
    expect(r.medida).not.toBeNull();
    expect(r.classe).toBe("fala");
    expect(r.medida!.pMax).toBeGreaterThanOrEqual(0.9);

    const gemini = geminiSimulado([{ kind: "sem-fala" }, { kind: "sem-fala" }]);
    const veredito = await prepareTweetReelSubtitles({
      videoPath: clipes.voz,
      maxSeconds: 300,
      jobId: "harness-2b-e2e-voz",
      transcrever: gemini.transcrever,
      dormir: async () => {},
    });
    expect(veredito.kind).toBe("falhou");
    expect(veredito.kind === "falhou" && veredito.causa).toBe("fala-sem-legenda");
    expect(veredito.fala?.classe).toBe("fala");
    expect(gemini.chamadas).toHaveLength(2);
    expect(gemini.chamadas[0]).toBeUndefined();
    expect(gemini.chamadas[1]?.trechosDeFala?.length).toBeGreaterThan(0);
    // o PCM do detector não fica para trás
    expect(fs.existsSync(path.join(os.tmpdir(), "tweetreel-vad-harness-2b-e2e-voz.pcm"))).toBe(false);

    // a transcrição acha a fala na nova tentativa → legendas, e a medida vai junto
    const achou = geminiSimulado([
      { kind: "sem-fala" },
      { kind: "legendas", segments: [{ start: 0, end: 2, text: "Olá, pessoal" }] },
    ]);
    const comLegenda = await prepareTweetReelSubtitles({
      videoPath: clipes.voz,
      maxSeconds: 300,
      jobId: "harness-2b-e2e-voz-legenda",
      transcrever: achou.transcrever,
      dormir: async () => {},
    });
    expect(comLegenda.kind).toBe("legendas");
    expect(comLegenda.fala?.classe).toBe("fala");
  }, 120_000);
});

describe("detector de fala local (fase 14, 2b) — reels reais", () => {
  it("reel COM fala (AMOSTRA_FALA) → fala; 'sem fala' do Gemini é contestado com os trechos e, persistindo, falhou", async (ctx) => {
    if (!fala) return ctx.skip();
    const r = await medir("real-fala", fala);
    expect(r.medida).not.toBeNull();
    expect(r.classe).toBe("fala");
    expect(r.medida!.speechSeconds).toBeGreaterThanOrEqual(3);
    expect(r.medida!.segments.length).toBeGreaterThan(0);
    conferirReferencia(fala, r.medida!);
    console.log(
      `trechos para o prompt: ${JSON.stringify(speechIntervalsForPrompt(r.medida!.segments))}`
    );

    const gemini = geminiSimulado([{ kind: "sem-fala" }, { kind: "sem-fala" }]);
    const veredito = await prepareTweetReelSubtitles({
      videoPath: fala,
      maxSeconds: 300,
      jobId: "harness-2b-e2e-fala",
      transcrever: gemini.transcrever,
      dormir: async () => {},
    });
    expect(veredito.kind).toBe("falhou");
    expect(veredito.kind === "falhou" && veredito.causa).toBe("fala-sem-legenda");
    expect(veredito.fala?.classe).toBe("fala");
    expect(gemini.chamadas).toHaveLength(2);
    expect(gemini.chamadas[0]).toBeUndefined();
    expect(gemini.chamadas[1]?.trechosDeFala?.length).toBeGreaterThan(0);
    // o PCM do detector não fica para trás
    expect(fs.existsSync(path.join(os.tmpdir(), "tweetreel-vad-harness-2b-e2e-fala.pcm"))).toBe(false);
  }, 300_000);

  it("reel SÓ com música (AMOSTRA_MUSICA) → sem-fala; Gemini fora do ar não segura o reel", async (ctx) => {
    if (!musica) return ctx.skip();
    const r = await medir("real-musica", musica);
    expect(r.medida).not.toBeNull();
    expect(r.classe).toBe("sem-fala");
    expect(r.medida!.speechSeconds).toBeLessThan(1);
    expect(r.medida!.pMax).toBeLessThan(0.6);
    conferirReferencia(musica, r.medida!);

    const gemini = geminiSimulado([{ kind: "falhou", motivo: "503 simulado" }]);
    const veredito = await prepareTweetReelSubtitles({
      videoPath: musica,
      maxSeconds: 300,
      jobId: "harness-2b-e2e-musica",
      transcrever: gemini.transcrever,
      dormir: async () => {},
    });
    expect(veredito.kind).toBe("sem-fala");
    expect(veredito.fala?.classe).toBe("sem-fala");
    expect(gemini.chamadas).toHaveLength(1);
  }, 300_000);
});

describe("detect_speech.py (fase 14, 2b) — contrato do script", () => {
  /** Roda o script com os argumentos dados e devolve [código de saída, JSON]. */
  function rodar(args: string[]): [number | null, Record<string, unknown>] {
    const r = spawnSync(PY, [SCRIPT, ...args], { encoding: "utf-8", cwd: ROOT });
    return [r.status, JSON.parse(r.stdout.trim().split(/\r?\n/).pop() ?? "null")];
  }

  it("nunca lança: todo erro vira {ok:false} com exit 0", () => {
    const pcmCurto = path.join(TMP, "contrato.pcm");
    fs.writeFileSync(pcmCurto, Buffer.alloc(3200));
    const naoEModelo = path.join(TMP, "nao-e-modelo.onnx");
    fs.writeFileSync(naoEModelo, "isto não é um modelo");
    const vazio = path.join(TMP, "vazio.pcm");
    fs.writeFileSync(vazio, Buffer.alloc(0));
    const casos: Array<[string, string[]]> = [
      ["args ausentes", []],
      ["args nao sao JSON", ["nao-e-json"]],
      ["args nao sao um objeto JSON", ["[1]"]],
      ["pcm_path obrigatorio", ["{}"]],
      ["pcm nao encontrado", [JSON.stringify({ pcm_path: path.join(TMP, "nao-existe.pcm") })]],
      ["pcm vazio", [JSON.stringify({ pcm_path: vazio })]],
      ["modelo nao encontrado", [JSON.stringify({ pcm_path: pcmCurto, model_path: path.join(TMP, "sumiu.onnx") })]],
      ["modelo nao carregou", [JSON.stringify({ pcm_path: pcmCurto, model_path: naoEModelo })]],
    ];
    for (const [erroEsperado, args] of casos) {
      const [status, saida] = rodar(args);
      expect(status, erroEsperado).toBe(0);
      expect(saida.ok, erroEsperado).toBe(false);
      expect(String(saida.error), erroEsperado).toContain(erroEsperado);
    }
  }, 120_000);

  it("áudio mais curto que uma janela (0,1 s de zeros) → medida válida, sem fala", () => {
    const pcm = path.join(TMP, "curtinho.pcm");
    fs.writeFileSync(pcm, Buffer.alloc(100 * 2));
    const [status, saida] = rodar([JSON.stringify({ pcm_path: pcm })]);
    expect(status).toBe(0);
    expect(saida).toMatchObject({ ok: true, speech_seconds: 0, ratio: 0, longest_run: 0, segments: [] });
  }, 60_000);

  it("trechos de fala: histerese (abre em p > 0,5; fecha após ~0,3 s de p < 0,35; descarta estalos)", () => {
    // Funções puras do script, sem onnxruntime: -B não grava __pycache__.
    const codigo = [
      "import json, sys",
      `sys.path.insert(0, ${JSON.stringify(path.join(ROOT, "src", "python"))})`,
      "import detect_speech as d",
      "W = d.WINDOW_SECONDS",
      "fala = [0.9] * 50; sil = [0.05] * 20; neutro = [0.4] * 20; estalo = [0.9] * 3",
      "casos = {",
      "  'um_trecho': fala + sil,",
      "  'pausa_curta_nao_divide': fala + [0.05] * 5 + fala + sil,",
      "  'zona_neutra_nao_fecha': fala + neutro + fala + sil,",
      "  'silencio_longo_divide': fala + sil + fala + sil,",
      "  'estalo_descartado': sil + estalo + sil,",
      "  'fala_ate_o_fim': sil + fala,",
      "  'so_silencio': sil * 3,",
      "}",
      "print(json.dumps({k: d.summarize(v, len(v) * W) for k, v in casos.items()}))",
    ].join("\n");
    const r = spawnSync(PY, ["-B", "-c", codigo], { encoding: "utf-8", cwd: ROOT });
    expect(r.status, r.stderr).toBe(0);
    const s = JSON.parse(r.stdout) as Record<
      string,
      { speech_seconds: number; ratio: number; longest_run: number; p_max: number; segments: number[][] }
    >;
    expect(s.um_trecho.segments).toEqual([[0, 1.6]]);
    expect(s.um_trecho.speech_seconds).toBe(1.6);
    expect(s.um_trecho.longest_run).toBe(1.6);
    expect(s.um_trecho.ratio).toBeCloseTo(50 / 70, 4);
    expect(s.pausa_curta_nao_divide.segments).toEqual([[0, 3.36]]);
    expect(s.pausa_curta_nao_divide.speech_seconds).toBe(3.2);
    expect(s.pausa_curta_nao_divide.longest_run).toBe(1.6);
    expect(s.zona_neutra_nao_fecha.segments).toEqual([[0, 3.84]]);
    expect(s.silencio_longo_divide.segments).toEqual([
      [0, 1.6],
      [2.24, 3.84],
    ]);
    expect(s.estalo_descartado.segments).toEqual([]);
    expect(s.estalo_descartado.speech_seconds).toBe(0.096);
    expect(s.estalo_descartado.p_max).toBe(0.9);
    expect(s.fala_ate_o_fim.segments).toEqual([[0.64, 2.24]]);
    expect(s.so_silencio).toMatchObject({ speech_seconds: 0, ratio: 0, longest_run: 0, p_max: 0.05, segments: [] });
  }, 60_000);
});
