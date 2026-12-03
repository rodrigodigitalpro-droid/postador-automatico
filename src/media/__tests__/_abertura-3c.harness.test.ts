/**
 * HARNESS (manual, fora do npm test) — ABERTURA NO RESULTADO (fase 14, 3c) nos
 * reels do backtest da conferência visual (2c). NENHUMA chamada ao Gemini: as
 * respostas do juiz são as que o scripts/backtest-clip-check.mjs guardou.
 *
 *   1. Para cada pasta <id>/ do backtest (clipe.mp4 + conferencia-r1.json e/ou
 *      conferencia-r2.json): refaz os quadros-chave com o MESMO código da
 *      montagem (ffmpeg real) para saber o instante de cada quadro — e confere
 *      que os JPEGs saem iguais aos que o backtest guardou —, mede a fala com o
 *      detector local (Python real, o mesmo caminho da legenda) e aplica
 *      decidirAbertura: quanto seria cortado do início de cada reel.
 *   2. Para os ids de AMOSTRA_3C (default: os que cortam com e sem recuo de
 *      fala, até 3), monta o reel de verdade com e sem a abertura
 *      (buildTweetReel; overlay do generate_image.py; uma tela de legenda por
 *      trecho de fala, com o tempo do trecho escrito nela, para ver o
 *      deslocamento) e confere com o ffprobe: a duração do reel cortado é
 *      min(fonte, teto) − início, o reel sem abertura dura o clipe todo e o
 *      áudio termina junto com o vídeo. Salva o 1º quadro de cada um, o quadro
 *      do resultado que o juiz viu, a capa e um quadro com a legenda.
 *
 * Entrada: BACKTEST_DIR (default: a pasta padrão do backtest,
 * <tmp>/postador-backtest-clip-check). Saída: PROVA_3C_DIR (default:
 * <tmp>/prova-3c), fora do repositório.
 *
 *   BACKTEST_DIR=/caminho PROVA_3C_DIR=/saida npx vitest run \
 *     --config vitest.harness.config.ts src/media/__tests__/_abertura-3c.harness.test.ts
 */
import { describe, it, expect } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { buildTweetReel } from "../tweet-reel-builder.js";
import { extractClipKeyframes } from "../tweet-reel-keyframes.js";
import { detectSpeech, extractTranscriptionAudio, type SubtitleCue } from "../tweet-reel-subtitles.js";
import { probeMedia } from "../media-probe.js";
import { extractCoverFromVideo } from "../video-cover.js";
import {
  ABERTURA_RESULTADO_MAXIMO,
  capaDaAbertura,
  decidirAbertura,
  duracaoDoReel,
  type AberturaDecidida,
} from "../tweet-reel-abertura.js";
import type { SpeechSegment } from "../speech-check.js";

const ROOT = path.resolve(__dirname, "..", "..", "..");
const BACKTEST = process.env.BACKTEST_DIR || path.join(os.tmpdir(), "postador-backtest-clip-check");
const SAIDA = process.env.PROVA_3C_DIR || path.join(os.tmpdir(), "prova-3c");
const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";
const FFPROBE = process.env.FFPROBE_PATH || "ffprobe";
const PY = process.env.PYTHON_BIN || "python";
const TETO = 300;
const PISO = 10;

const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

interface Medida {
  id: string;
  duracao: number | null;
  tempos: Array<number | null>;
  quadrosIguais: string;
  fala: string;
  trechos: SpeechSegment[] | null;
  rodadas: Record<string, { modelo: string; classe: string; quadro: number | null; decisao: AberturaDecidida }>;
}

async function medir(id: string): Promise<Medida> {
  const dir = path.join(BACKTEST, id);
  const clipe = path.join(dir, "clipe.mp4");
  const sonda = await probeMedia(clipe);
  const kf = await extractClipKeyframes({ videoPath: clipe, jobId: `prova-3c-${id}`, maxSeconds: TETO });
  const salvos = fs.existsSync(path.join(dir, "quadros"))
    ? fs.readdirSync(path.join(dir, "quadros")).filter((f) => /^q\d+\.jpg$/.test(f)).length
    : 0;
  const iguais = kf.frames.filter((f, i) => {
    const salvo = path.join(dir, "quadros", `q${i}.jpg`);
    return fs.existsSync(salvo) && sha(fs.readFileSync(salvo)) === sha(f.jpeg);
  }).length;

  // A fala: o mesmo caminho do prepareTweetReelSubtitles (extração com PCM + detector).
  const pcm = path.join(os.tmpdir(), `prova-3c-${id}.pcm`);
  let trechos: SpeechSegment[] | null = null;
  let fala: string;
  const audio = await extractTranscriptionAudio({
    videoPath: clipe,
    maxSeconds: TETO,
    jobId: `prova-3c-${id}`,
    pcmPath: pcm,
  });
  if (!audio) {
    trechos = sonda.audio === "nao" ? [] : null;
    fala = sonda.audio === "nao" ? "sem faixa de áudio" : "a extração do áudio falhou";
  } else {
    const medida = await detectSpeech(pcm);
    trechos = medida ? medida.segments : null;
    fala = medida
      ? `${medida.speechSeconds.toFixed(1)} s de fala em ${medida.segments.length} trechos (p_max ${medida.pMax.toFixed(2)})`
      : "detector indisponível";
  }
  fs.rmSync(pcm, { force: true });

  const rodadas: Medida["rodadas"] = {};
  for (const rodada of ["r1", "r2"]) {
    const arquivo = path.join(dir, `conferencia-${rodada}.json`);
    if (!fs.existsSync(arquivo)) continue;
    const review = JSON.parse(fs.readFileSync(arquivo, "utf8"));
    const quadro: number | null = typeof review.quadro_do_resultado === "number" ? review.quadro_do_resultado : null;
    rodadas[rodada] = {
      modelo: review.modelo,
      classe: review.classe,
      quadro,
      decisao: decidirAbertura(
        {
          resultadoEmSegundos: quadro === null ? null : (kf.frames[quadro]?.timeSeconds ?? null),
          quadroDoResultado: quadro,
          trechosDoDetector: trechos,
        },
        { duracaoDaFonte: sonda.durationSeconds, maxSeconds: TETO, minSeconds: PISO }
      ),
    };
  }
  return {
    id,
    duracao: sonda.durationSeconds,
    tempos: kf.frames.map((f) => f.timeSeconds),
    quadrosIguais: `${iguais}/${kf.frames.length} (backtest: ${salvos})`,
    fala,
    trechos,
    rodadas,
  };
}

function overlay(frase: string): Buffer {
  const args = {
    tweet_overlay: true,
    width: 1080,
    height: 1920,
    niche: "inteligência artificial",
    author_name: "Rodrigo Felix",
    instagram_handle: "postador.ai",
    avatar_path: null,
    phrase: frase,
    show_read_caption: true,
    tweet_card: true,
  };
  const r = spawnSync(PY, [path.join(ROOT, "src", "python", "generate_image.py"), JSON.stringify(args)], {
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.status !== 0) throw new Error(`overlay falhou: ${r.stderr?.toString()}`);
  return Buffer.from(r.stdout.toString("utf-8").trim(), "base64");
}

/** Duração do contêiner e de cada faixa (s), pelo ffprobe. */
function duracoes(mp4: string): { formato: number; video: number; audio: number | null } {
  const ler = (args: string[]) =>
    execFileSync(FFPROBE, ["-v", "error", ...args, "-of", "default=nw=1:nk=1", mp4]).toString().trim();
  const audio = ler(["-select_streams", "a:0", "-show_entries", "stream=duration"]);
  return {
    formato: Number(ler(["-show_entries", "format=duration"])),
    video: Number(ler(["-select_streams", "v:0", "-show_entries", "stream=duration"])),
    audio: audio ? Number(audio) : null,
  };
}

function quadro(mp4: string, segundos: number, png: string) {
  execFileSync(FFMPEG, ["-y", "-ss", String(segundos), "-i", mp4, "-frames:v", "1", png], { stdio: "pipe" });
}

/** Uma tela de legenda por trecho de fala, com o tempo do trecho escrito (segundos do clipe). */
function telasDosTrechos(trechos: readonly SpeechSegment[]): SubtitleCue[] {
  return trechos.map((t) => ({
    start: t.start,
    end: t.end,
    lines: [`fala do clipe ${t.start.toFixed(1)}–${t.end.toFixed(1)} s`],
  }));
}

describe("fase 14 (3c) — abertura no resultado nos reels do backtest do 2c", () => {
  it("mede o corte de cada reel e monta as amostras", async () => {
    if (!fs.existsSync(BACKTEST)) {
      console.warn(`[harness 3c] pasta do backtest não encontrada: ${BACKTEST}`);
      return;
    }
    fs.mkdirSync(SAIDA, { recursive: true });
    const ids = fs
      .readdirSync(BACKTEST)
      .filter((d) => /^[0-9a-f]{8}$/.test(d) && fs.existsSync(path.join(BACKTEST, d, "clipe.mp4")))
      .sort();
    const medidas: Medida[] = [];
    for (const id of ids) medidas.push(await medir(id));

    const linhas = medidas.map((m) => {
      const rodadas = Object.entries(m.rodadas)
        .map(([r, v]) => {
          const t = v.quadro === null ? null : m.tempos[v.quadro];
          const o = v.decisao.corta
            ? `corta ${v.decisao.startAt.toFixed(2)} s (${((100 * v.decisao.startAt) / (m.duracao ?? 1)).toFixed(1)}%${v.decisao.recuo > 0 ? `, recuo ${v.decisao.recuo.toFixed(2)} s` : ""})`
            : `não corta — ${v.decisao.motivo}`;
          return `${r} [${v.modelo}, ${v.classe}] quadro ${v.quadro ?? "null"}${t != null ? ` = ${t.toFixed(2)} s` : ""}: ${o}`;
        })
        .join("\n    ");
      return `${m.id} (${m.duracao?.toFixed(1)} s; quadros iguais ao backtest ${m.quadrosIguais}; ${m.fala})\n    ${rodadas}`;
    });
    fs.writeFileSync(path.join(SAIDA, "medicao-3c.txt"), linhas.join("\n") + "\n");
    fs.writeFileSync(path.join(SAIDA, "medicao-3c.json"), JSON.stringify(medidas, null, 2));
    console.log(linhas.join("\n"));

    // ── Amostras dos cortes de verdade ────────────────────────────────────
    // AMOSTRA_3C = ids separados por vírgula (default: todo id que corta em
    // alguma rodada); AMOSTRA_3C_SEM=1 também monta o reel sem a abertura.
    const pedidas = (process.env.AMOSTRA_3C ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    const comSem = process.env.AMOSTRA_3C_SEM === "1";
    const vistos = new Set<string>();
    const escolhidas = medidas
      .flatMap((m) =>
        Object.values(m.rodadas)
          .filter((v) => v.decisao.corta)
          .map((v) => ({ m, decisao: v.decisao as Extract<AberturaDecidida, { corta: true }>, quadro: v.quadro! }))
      )
      .filter((c) => (pedidas.length === 0 || pedidas.includes(c.m.id)) && !vistos.has(c.m.id) && vistos.add(c.m.id));
    const png = overlay("Amostra da abertura no resultado — fase 14 (3c)");
    for (const { m, decisao, quadro: q } of escolhidas) {
      await amostra(m, decisao, q, png, comSem);
    }

    // ── O recuo para o começo da fala, medido no áudio do reel ────────────
    // Nenhum corte de verdade da amostra cai numa fala (os quadros do
    // resultado caem em silêncio ou numa fala longa demais). Para conferir o
    // recuo com o ffmpeg e o detector reais, um quadro do resultado SIMULADO
    // 1 s depois do começo de um trecho de fala: o reel tem de começar 0,2 s
    // antes da fala — e o detector, rodando no áudio do reel montado, tem de
    // ouvir a fala começar aí, não no meio. Revisão do 3c — o quadro simulado
    // também fica na abertura (até ABERTURA_RESULTADO_MAXIMO), e o trecho é
    // curto (até 6 s) para o detector medir o fim dele no reel com a folga.
    const comFala = medidas
      .filter((m) => (process.env.AMOSTRA_3C_FALA ? m.id === process.env.AMOSTRA_3C_FALA : true))
      .flatMap((m) =>
        (m.trechos ?? [])
          .filter(
            (t) =>
              t.start >= 3 &&
              t.end - t.start >= 2 &&
              t.end - t.start <= 6 &&
              t.start + 1 <= Math.min(ABERTURA_RESULTADO_MAXIMO, 0.4 * Math.min(m.duracao ?? 0, TETO))
          )
          .map((t) => ({ m, t }))
      )[0];
    if (comFala) {
      const { m, t } = comFala;
      const decisao = decidirAbertura(
        { resultadoEmSegundos: t.start + 1, quadroDoResultado: 2, trechosDoDetector: m.trechos },
        { duracaoDaFonte: m.duracao, maxSeconds: TETO, minSeconds: PISO }
      );
      expect(decisao).toMatchObject({ corta: true, recuo: 1.2 });
      const corte = decisao as Extract<AberturaDecidida, { corta: true }>;
      expect(corte.startAt).toBeCloseTo(t.start - 0.2, 3);
      const mp4 = await amostra(m, corte, 2, png, false, "-fala-simulada");
      // a fala no reel montado: o detector de verdade, no áudio do MP4
      const pcm = path.join(os.tmpdir(), `prova-3c-${m.id}-reel.pcm`);
      const audio = await extractTranscriptionAudio({
        videoPath: mp4,
        maxSeconds: TETO,
        jobId: `prova-3c-${m.id}-reel`,
        pcmPath: pcm,
      });
      expect(audio).not.toBeNull();
      const medida = await detectSpeech(pcm);
      fs.rmSync(pcm, { force: true });
      expect(medida).not.toBeNull();
      const primeira = medida!.segments[0];
      console.log(
        `[harness 3c] ${m.id} (quadro simulado aos ${(t.start + 1).toFixed(2)} s, fala de ${t.start.toFixed(2)} a ${t.end.toFixed(2)} s): o reel começa aos ${corte.startAt} s; no áudio do reel, a 1ª fala vai de ${primeira.start.toFixed(2)} a ${primeira.end.toFixed(2)} s (esperado: começar em ~0,2 s e durar ~${(t.end - t.start).toFixed(2)} s)`
      );
      expect(Math.abs(primeira.start - 0.2)).toBeLessThan(0.15);
      expect(Math.abs(primeira.end - (t.end - corte.startAt))).toBeLessThan(0.3);
    }
  }, 1_800_000);
});

/**
 * Monta a amostra com a abertura (e, se pedido, sem ela), confere as durações
 * no ffprobe e salva os quadros. Devolve o caminho do MP4 com a abertura.
 */
async function amostra(
  m: Medida,
  decisao: Extract<AberturaDecidida, { corta: true }>,
  q: number,
  png: Buffer,
  comSem: boolean,
  sufixo = ""
): Promise<string> {
  const clipe = path.join(BACKTEST, m.id, "clipe.mp4");
  const telas = telasDosTrechos(m.trechos ?? []);
  const nome = `${m.id}${sufixo}`;
  const com = await buildTweetReel({
    videoPath: clipe,
    overlayPng: png,
    jobId: `prova-3c-${nome}-com`,
    subtitles: telas,
    endCardQuestion: "Você usaria isso: sim ou não?",
    abertura: {
      resultadoEmSegundos: decisao.resultadoEmSegundos,
      quadroDoResultado: q,
      trechosDoDetector: m.trechos,
    },
  });
  expect(com.abertura).toEqual(decisao);
  const mp4Com = path.join(SAIDA, `${nome}-com-abertura.mp4`);
  fs.writeFileSync(mp4Com, com.buffer);
  const dCom = duracoes(mp4Com);
  // O fim do reel é o fim da faixa de VÍDEO do clipe (o contêiner pode durar
  // um pouco mais, pela cauda do áudio): reel = vídeo do clipe − início.
  const fonte = Math.min(duracoes(clipe).video, TETO);
  const esperado = fonte - decisao.startAt;
  console.log(
    `[harness 3c] ${nome}: início ${decisao.startAt} s (recuo ${decisao.recuo} s) — reel ${dCom.formato.toFixed(3)} s (vídeo ${dCom.video.toFixed(3)}, áudio ${dCom.audio?.toFixed(3) ?? "—"}), esperado ${esperado.toFixed(3)} s = vídeo do clipe ${fonte.toFixed(3)} − início`
  );
  // o FIM: o reel cortado termina onde o vídeo do clipe termina (folga de 1 quadro a 30 fps)
  expect(Math.abs(dCom.video - esperado)).toBeLessThan(0.05);
  // a conta do motor (duração sondada do contêiner − início)
  expect(Math.abs(duracaoDoReel(com)! - (Math.min(m.duracao!, TETO) - decisao.startAt))).toBeLessThan(0.001);
  if (dCom.audio !== null) expect(Math.abs(dCom.audio - dCom.video)).toBeLessThan(0.1);

  quadro(mp4Com, 0, path.join(SAIDA, `${nome}-com-abertura-quadro0.png`));
  quadro(mp4Com, decisao.recuo + 0.05, path.join(SAIDA, `${nome}-com-abertura-no-resultado.png`));
  // o quadro do clipe no instante do corte, para comparar com o 1º do reel
  quadro(clipe, decisao.startAt, path.join(SAIDA, `${nome}-clipe-no-inicio-do-corte.png`));
  if (!sufixo) {
    fs.copyFileSync(
      path.join(BACKTEST, m.id, "quadros", `q${q}.jpg`),
      path.join(SAIDA, `${nome}-quadro-do-resultado-q${q}.jpg`)
    );
  }
  const capa = await extractCoverFromVideo(com.buffer, duracaoDoReel(com), capaDaAbertura(com.abertura));
  if (capa) fs.writeFileSync(path.join(SAIDA, `${nome}-capa-com-abertura.png`), capa);
  // a 1ª tela de legenda depois do corte, no meio dela (tempo do reel)
  const primeira = telas.find((t) => t.end > decisao.startAt + 0.8);
  if (primeira) {
    const meio = (Math.max(primeira.start, decisao.startAt) + primeira.end) / 2;
    quadro(mp4Com, meio - decisao.startAt, path.join(SAIDA, `${nome}-com-abertura-legenda.png`));
  }
  // o card final: 1 s antes do fim
  quadro(mp4Com, Math.max(0, dCom.video - 1), path.join(SAIDA, `${nome}-com-abertura-card.png`));

  if (comSem) {
    const sem = await buildTweetReel({
      videoPath: clipe,
      overlayPng: png,
      jobId: `prova-3c-${nome}-sem`,
      subtitles: telas,
      endCardQuestion: "Você usaria isso: sim ou não?",
    });
    const mp4Sem = path.join(SAIDA, `${nome}-sem-abertura.mp4`);
    fs.writeFileSync(mp4Sem, sem.buffer);
    const dSem = duracoes(mp4Sem);
    expect(Math.abs(dSem.video - fonte)).toBeLessThan(0.05);
    // começo + duração do reel cortado = o fim do reel sem abertura
    expect(Math.abs(decisao.startAt + dCom.video - dSem.video)).toBeLessThan(0.05);
    quadro(mp4Sem, 0, path.join(SAIDA, `${nome}-sem-abertura-quadro0.png`));
  }
  return mp4Com;
}
