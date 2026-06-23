/**
 * Harness de render TALKING-HEAD (Fase 1, passos 1-2) — roda o motor REAL
 * (buildTalkingHeadVideo) com a NOVA arquitetura de timeline contínua e prova,
 * OFFLINE (sem Gemini), que:
 *   1. NÃO há drift de timeline: duração do output ≈ duração do áudio/clipe (±0.3s).
 *   2. A legenda certa (palavra sintética) está visível no início/meio/FIM.
 *   3. Numa fronteira de chunk NÃO há legenda dupla (clamp do passo 1).
 *
 * A lista de palavras é SINTÉTICA e determinística (não depende de transcrição),
 * cobrindo a duração do clipe — assim o sync é verificável offline.
 *
 * Pré-requisito (um clipe de rosto 9:16 com áudio). Resolução, em ordem:
 *   - env TH_SAMPLE (caminho absoluto pro MP4)
 *   - C:\Users\Rodrigo Felix\Desktop\reel-teste\Cena_inicial_SEM_MARCA.mp4
 *   - C:\Users\Rodrigo Felix\Desktop\reel-teste\reel_final.mp4
 *
 * Uso (excluído do `npm test`; rode sob demanda):
 *   npm run test:harness
 *   npx vitest run --config vitest.harness.config.ts \
 *     src/media/__tests__/_talkinghead-render.harness.test.ts
 */

// F1.A: SFX e remoção de marca OFF p/ isolar drift/legenda. F1.B faz um SEGUNDO
// render com REEL_SFX=on + hookFrase (a env é ligada localmente nesse passe).
process.env.REEL_SFX = "off";
process.env.FLOW_WATERMARK_REMOVAL = "off";

import { describe, it, expect, beforeAll } from "vitest";
import { execFileSync, spawnSync } from "child_process";
import path from "path";
import fs from "fs";
import { randomUUID } from "crypto";
import {
  buildTalkingHeadVideo,
  planTalkingHeadEdl,
  buildKaraokeCaptionFilters,
  hookFraseFromWords,
  applySilenceCut,
  type TranscribedWord,
} from "../video-builder.js";
import type { ContentPlan } from "../../generation/talkinghead-planner.js";

// ----------------------------------------------------------------
// Paths — resolução do clipe de amostra
// ----------------------------------------------------------------
const REEL_DIR = "C:/Users/Rodrigo Felix/Desktop/reel-teste";
const SAMPLE_CANDIDATES = [
  process.env.TH_SAMPLE,
  path.join(REEL_DIR, "Cena_inicial_SEM_MARCA.mp4"),
  path.join(REEL_DIR, "reel_final.mp4"),
].filter((p): p is string => !!p);
const SRC_MP4 = SAMPLE_CANDIDATES.find((p) => fs.existsSync(p)) ?? "";

const BROLL_DIR = path.join(REEL_DIR, "broll");
const BROLL_FILES = [
  path.join(BROLL_DIR, "broll1_ia.png"),
  path.join(BROLL_DIR, "broll2_seguranca.png"),
  path.join(BROLL_DIR, "broll3_inovacao.png"),
].filter((p) => fs.existsSync(p));

const OUT_MP4 = path.join(REEL_DIR, "th_check_render.mp4");
// F1.B: render separado COM hook vermelho + SFX + Ken Burns.
const OUT_B_MP4 = path.join(REEL_DIR, "th_b_render.mp4");
// F1.C: render com PLANO de conteúdo (hook=face, explicação=b-roll).
const OUT_C_MP4 = path.join(REEL_DIR, "th_c_render.mp4");

// ----------------------------------------------------------------
// Helpers ffmpeg/ffprobe
// ----------------------------------------------------------------
function ffprobe(...args: string[]): string {
  try {
    return execFileSync("ffprobe", args, {
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    });
  } catch (e: unknown) {
    if (e && typeof e === "object" && "stderr" in e) {
      return String((e as { stderr: unknown }).stderr);
    }
    return String(e);
  }
}

function probeDuration(filePath: string): number {
  const out = ffprobe(
    "-v", "quiet",
    "-show_entries", "format=duration",
    "-of", "default=noprint_wrappers=1:nokey=1",
    filePath
  );
  return parseFloat(out.trim());
}

/** Extrai 1 frame no instante `t` (s) e salva em `outPng`. */
function extractFrame(srcMp4: string, t: number, outPng: string): boolean {
  try {
    execFileSync(
      "ffmpeg",
      ["-y", "-ss", t.toFixed(3), "-i", srcMp4, "-frames:v", "1", "-q:v", "2", outPng],
      { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }
    );
  } catch {
    /* ffmpeg pode retornar !=0 mas gerar o frame; checa existência */
  }
  return fs.existsSync(outPng);
}

/**
 * Roda ffmpeg e devolve TODO o stderr (onde vão volumedetect/psnr/signalstats).
 * Usa spawnSync (NÃO execFileSync): o ffmpeg sai com código 0 ao escrever em
 * `-f null -`, e nesse caso execFileSync devolve só o stdout (vazio) — o stderr,
 * onde ficam as estatísticas, se perde. spawnSync expõe `.stderr` sempre.
 */
function ffmpegStderr(...args: string[]): string {
  const r = spawnSync("ffmpeg", args, { encoding: "utf8" });
  return `${r.stderr ?? ""}${r.stdout ?? ""}`;
}

/** mean_volume (dB) do áudio de um MP4 via volumedetect. NaN se não achar. */
function meanVolumeDb(srcMp4: string): number {
  const err = ffmpegStderr("-i", srcMp4, "-af", "volumedetect", "-f", "null", "-");
  const m = err.match(/mean_volume:\s*(-?[\d.]+)\s*dB/);
  return m ? parseFloat(m[1]) : NaN;
}

/**
 * Mediana de cor (sinal) numa janela [a,b] do MP4 — proxy de "quanta coisa
 * mudou". Usamos a média de luminância (YAVG) via signalstats: se o
 * enquadramento mudou pelo zoom, a média de luma varia entre início e fim do
 * mesmo bloco de rosto. Retorna o YAVG médio na janela (NaN se não achar).
 */
function avgLuma(srcMp4: string, a: number, b: number): number {
  const err = ffmpegStderr(
    "-ss", a.toFixed(3),
    "-t", Math.max(0.05, b - a).toFixed(3),
    "-i", srcMp4,
    "-vf", "signalstats,metadata=print",
    "-f", "null", "-"
  );
  const vals = [...err.matchAll(/lavfi\.signalstats\.YAVG=([\d.]+)/g)].map((m) =>
    parseFloat(m[1])
  );
  if (vals.length === 0) return NaN;
  return vals.reduce((s, v) => s + v, 0) / vals.length;
}

/**
 * PSNR (dB) entre dois PNGs do MESMO bloco de rosto. Se o Ken Burns alterou o
 * enquadramento, os frames diferem → PSNR FINITO (e tipicamente < ~45 dB).
 * Frames idênticos dariam "inf". Retorna Infinity se idênticos, NaN se falhar.
 */
function psnrBetween(pngA: string, pngB: string): number {
  const err = ffmpegStderr(
    "-i", pngA, "-i", pngB,
    "-lavfi", "psnr",
    "-f", "null", "-"
  );
  const m = err.match(/average:([\d.]+|inf)/i);
  if (!m) return NaN;
  return m[1].toLowerCase() === "inf" ? Infinity : parseFloat(m[1]);
}

// ----------------------------------------------------------------
// Lista de palavras SINTÉTICA determinística
// ----------------------------------------------------------------
/**
 * Gera N "palavras" (P00..P{N-1}) uniformemente espalhadas em [0, duration],
 * cada uma com janela [start, end] conhecida. Determinística → o sync é
 * verificável: a palavra visível no instante t é a que contém t.
 */
function syntheticWords(duration: number, n: number): TranscribedWord[] {
  const words: TranscribedWord[] = [];
  const step = duration / n;
  for (let i = 0; i < n; i++) {
    const start = Number((i * step).toFixed(3));
    // end deixa uma pequena folga antes da próxima (~85% do passo).
    const end = Number((i * step + step * 0.85).toFixed(3));
    words.push({ word: `P${String(i).padStart(2, "0")}`, start, end });
  }
  return words;
}

/** Qual chunk (3 palavras) da legenda cobre o instante t. Espelha o chunking. */
function chunkLabelAt(words: TranscribedWord[], t: number): string | null {
  const filters = buildKaraokeCaptionFilters(words);
  // reconstrói os textos + janelas a partir do filtergraph emitido.
  const re = /text='([^']+)':[^|]*?between\(t\\,([\d.]+)\\,([\d.]+)\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(filters))) {
    const text = m[1];
    const s = parseFloat(m[2]);
    const e = parseFloat(m[3]);
    if (t >= s && t <= e) return text;
  }
  return null;
}

// ----------------------------------------------------------------
// Setup: render real
// ----------------------------------------------------------------
const JOB_ID = randomUUID().slice(0, 8);
const N_WORDS = 30;

let srcDuration = 0;
let outDuration = 0;
let words: TranscribedWord[] = [];
let edl: ReturnType<typeof planTalkingHeadEdl> = [];
let rendered = false;
let renderError = "";
const checkFrames: Array<{ label: string; t: number; png: string; expectedChunk: string | null }> = [];

// ----- F1.B (Ken Burns + hook vermelho + SFX) -----
const HOOK_FRASE = "ANOTA ESTAS SETE IAS GRATUITAS"; // frase-âncora p/ a tarja.
let bRendered = false;
let bRenderError = "";
let bOutDuration = 0;
let hookPng = ""; // frame t=1.0s — DEVE ter a tarja vermelha.
let noHookPng = ""; // frame t=3.5s — SEM tarja.
let kbStartPng = ""; // Ken Burns: início de um bloco de rosto.
let kbEndPng = ""; // Ken Burns: fim do MESMO bloco de rosto.
let kbPsnr = NaN; // PSNR entre os 2 frames (finito = enquadramento mudou).
let kbLumaStart = NaN;
let kbLumaEnd = NaN;
let volNoSfx = NaN; // mean_volume do render F1.A (SEM SFX).
let volWithSfx = NaN; // mean_volume do render F1.B (COM SFX).
// ----- F1.C (plano de conteúdo) -----
let cRendered = false;
let cRenderError = "";
let cOutDuration = 0;
let cHookPng = ""; // frame no hook → deve ser FACE (rosto cheio).
let cBrollPng = ""; // frame na explicação → deve ser SPLIT (b-roll em cima).
// ----- F1.D (corte de silêncio) -----
let dCutDuration = 0;
let dExpected = 0;
let dCutError = "";

beforeAll(async () => {
  if (!SRC_MP4) {
    console.warn("[harness TH] Nenhum clipe de amostra encontrado — testes serão pulados.");
    return;
  }
  srcDuration = probeDuration(SRC_MP4);
  console.log(`\n=== clipe de amostra ===\n${SRC_MP4}\nduração: ${srcDuration.toFixed(3)}s`);
  console.log(`b-roll PNGs: ${BROLL_FILES.length}`);

  words = syntheticWords(srcDuration, N_WORDS);
  edl = planTalkingHeadEdl(words, srcDuration, BROLL_FILES.length);
  console.log(`\n=== EDL (${edl.length} blocos) ===`);
  for (const s of edl) {
    console.log(
      `  ${s.mode.padEnd(6)} ${s.t0.toFixed(2)}–${s.t1.toFixed(2)}` +
        (s.brollIndex !== undefined ? ` broll#${s.brollIndex}` : "")
    );
  }

  const brollBuffers = BROLL_FILES.map((p) => fs.readFileSync(p));
  const faceBuffer = fs.readFileSync(SRC_MP4);

  try {
    const out = await buildTalkingHeadVideo({
      faceVideoBuffer: faceBuffer,
      brollBuffers,
      words,
      jobId: JOB_ID,
    });
    fs.writeFileSync(OUT_MP4, out);
    rendered = true;
    outDuration = probeDuration(OUT_MP4);
    console.log(`\n=== render OK ===\noutput: ${OUT_MP4}\nduração output: ${outDuration.toFixed(3)}s`);
    console.log(`drift (output - clipe): ${(outDuration - srcDuration).toFixed(3)}s`);
  } catch (e) {
    renderError = e instanceof Error ? e.message : String(e);
    console.error(`\n=== render FALHOU ===\n${renderError}`);
    return;
  }

  // Frames de verificação: início / meio / FIM + 1 fronteira de chunk.
  const instants: Array<{ label: string; t: number }> = [
    { label: "inicio", t: Math.min(1.5, srcDuration * 0.05) },
    { label: "meio", t: srcDuration * 0.5 },
    { label: "fim", t: srcDuration - 1.5 },
  ];
  // Fronteira de chunk: pega o end do 1º chunk (onde antes podia haver legenda dupla).
  const firstChunkEnd = words[2] ? words[2].end : words[0].end;
  instants.push({ label: "fronteira_chunk", t: Number((firstChunkEnd + 0.01).toFixed(3)) });

  for (const inst of instants) {
    const png = path.join(REEL_DIR, `th_check_${inst.label}.png`);
    const ok = extractFrame(OUT_MP4, inst.t, png);
    const expectedChunk = chunkLabelAt(words, inst.t);
    checkFrames.push({ label: inst.label, t: inst.t, png: ok ? png : "(falha)", expectedChunk });
  }

  console.log(`\n=== frames de verificação ===`);
  for (const f of checkFrames) {
    console.log(
      `  [${f.label}] t=${f.t.toFixed(2)}s → legenda esperada: ${
        f.expectedChunk ?? "(nenhuma)"
      }\n      ${f.png}`
    );
  }

  // ================================================================
  // F1.B — SEGUNDO render: SFX ON + HOOK VERMELHO + Ken Burns na base.
  // (Ken Burns já entra no 1º render também — ele é incondicional na base —
  //  mas aqui ligamos SFX e hook para validar TUDO num clipe só.)
  // ================================================================
  const prevSfx = process.env.REEL_SFX;
  process.env.REEL_SFX = "on"; // liga o bed de SFX só neste passe.
  try {
    const out = await buildTalkingHeadVideo({
      faceVideoBuffer: faceBuffer,
      brollBuffers,
      words,
      jobId: `${JOB_ID}b`,
      hookFrase: HOOK_FRASE,
    });
    fs.writeFileSync(OUT_B_MP4, out);
    bRendered = true;
    bOutDuration = probeDuration(OUT_B_MP4);
    console.log(
      `\n=== render F1.B OK ===\noutput: ${OUT_B_MP4}\nduração: ${bOutDuration.toFixed(
        3
      )}s\ndrift: ${(bOutDuration - srcDuration).toFixed(3)}s`
    );
  } catch (e) {
    bRenderError = e instanceof Error ? e.message : String(e);
    console.error(`\n=== render F1.B FALHOU ===\n${bRenderError}`);
  } finally {
    process.env.REEL_SFX = prevSfx;
  }

  if (bRendered) {
    // --- HOOK: frame em t=1.0s (tarja vermelha) e t=3.5s (sem tarja) ---
    hookPng = path.join(REEL_DIR, "th_b_hook_t1.0.png");
    noHookPng = path.join(REEL_DIR, "th_b_nohook_t3.5.png");
    extractFrame(OUT_B_MP4, 1.0, hookPng);
    extractFrame(OUT_B_MP4, Math.min(3.5, srcDuration - 0.5), noHookPng);

    // --- KEN BURNS: comparar enquadramento no início vs fim de um bloco de
    //     ROSTO (face). O 1º bloco da EDL é sempre 'face'. Pegamos t0+0.3 e
    //     t1-0.3 (dentro do bloco) e medimos PSNR + luma média. ---
    const faceBlock = edl.find((s) => s.mode === "face") ?? edl[0];
    const kbA = Math.min(faceBlock.t0 + 0.3, srcDuration - 0.5);
    const kbB = Math.max(kbA + 0.5, faceBlock.t1 - 0.3);
    kbStartPng = path.join(REEL_DIR, "th_b_kenburns_start.png");
    kbEndPng = path.join(REEL_DIR, "th_b_kenburns_end.png");
    extractFrame(OUT_B_MP4, kbA, kbStartPng);
    extractFrame(OUT_B_MP4, kbB, kbEndPng);
    if (fs.existsSync(kbStartPng) && fs.existsSync(kbEndPng)) {
      kbPsnr = psnrBetween(kbStartPng, kbEndPng);
    }
    kbLumaStart = avgLuma(OUT_B_MP4, kbA, kbA + 0.2);
    kbLumaEnd = avgLuma(OUT_B_MP4, kbB - 0.2, kbB);

    // --- SFX: mean_volume do render SEM SFX (F1.A) vs COM SFX (F1.B) ---
    volNoSfx = meanVolumeDb(OUT_MP4);
    volWithSfx = meanVolumeDb(OUT_B_MP4);

    console.log(`\n=== F1.B medições ===`);
    console.log(`  HOOK  t=1.0s → ${hookPng}`);
    console.log(`  NOHK  t=3.5s → ${noHookPng}`);
    console.log(
      `  KenBurns bloco face ${faceBlock.t0.toFixed(2)}–${faceBlock.t1.toFixed(
        2
      )}s | PSNR(start,end)=${kbPsnr} dB | luma ${kbLumaStart.toFixed(
        1
      )}→${kbLumaEnd.toFixed(1)}`
    );
    console.log(`    ${kbStartPng}`);
    console.log(`    ${kbEndPng}`);
    console.log(
      `  SFX volumedetect: semSFX=${volNoSfx.toFixed(
        2
      )} dB | comSFX=${volWithSfx.toFixed(2)} dB | Δ=${(
        volWithSfx - volNoSfx
      ).toFixed(2)} dB`
    );
  }

  // ================================================================
  // F1.C — render dirigido por PLANO DE CONTEÚDO. A EDL vem de
  // edlFromContentPlan (não da heurística): hook=face, explicação=b-roll (split),
  // CTA=face. Prova que o plano dita o tratamento por trecho.
  // ================================================================
  const planForC: ContentPlan = {
    hookFrase: HOOK_FRASE,
    trechos: [
      { tipo: "hook", t0: 0, t1: srcDuration * 0.25, tratamento: "face-direct", brollNeeded: false },
      { tipo: "explicacao", t0: srcDuration * 0.25, t1: srcDuration * 0.65, tratamento: "broll", brollNeeded: true, brollQuery: "ferramenta ui" },
      { tipo: "cta", t0: srcDuration * 0.65, t1: srcDuration, tratamento: "face-direct", brollNeeded: false },
    ],
  };
  try {
    const out = await buildTalkingHeadVideo({
      faceVideoBuffer: faceBuffer,
      brollBuffers,
      words,
      jobId: `${JOB_ID}c`,
      contentPlan: planForC,
    });
    fs.writeFileSync(OUT_C_MP4, out);
    cRendered = true;
    cOutDuration = probeDuration(OUT_C_MP4);
    cHookPng = path.join(REEL_DIR, "th_c_hook_face.png");
    cBrollPng = path.join(REEL_DIR, "th_c_broll_split.png");
    extractFrame(OUT_C_MP4, 1.0, cHookPng); // dentro do hook → FACE
    extractFrame(OUT_C_MP4, srcDuration * 0.45, cBrollPng); // explicação → SPLIT
    console.log(
      `\n=== render F1.C OK (plano→EDL) ===\noutput: ${OUT_C_MP4}\ndrift: ${(
        cOutDuration - srcDuration
      ).toFixed(3)}s\n  HOOK(face) → ${cHookPng}\n  EXPLIC(split) → ${cBrollPng}`
    );
  } catch (e) {
    cRenderError = e instanceof Error ? e.message : String(e);
    console.error(`\n=== render F1.C FALHOU ===\n${cRenderError}`);
  }

  // ================================================================
  // F1.D — corte de silêncio: aplica applySilenceCut com segmentos conhecidos
  // (mantém 0–30% e 60–100%, remove o meio 30%). Prova que o clipe encurta certo
  // (vídeo+áudio cortados juntos) → duração ≈ soma dos kept.
  // ================================================================
  try {
    const kept = [
      { start: 0, end: srcDuration * 0.3 },
      { start: srcDuration * 0.6, end: srcDuration },
    ];
    dExpected = srcDuration * 0.7; // 30% + 40% mantidos
    const cutPath = await applySilenceCut(SRC_MP4, kept, `${JOB_ID}d`);
    dCutDuration = probeDuration(cutPath);
    console.log(
      `\n=== F1.D corte de silêncio ===\nesperado≈${dExpected.toFixed(
        2
      )}s | obtido=${dCutDuration.toFixed(2)}s`
    );
  } catch (e) {
    dCutError = e instanceof Error ? e.message : String(e);
    console.error(`F1.D applySilenceCut FALHOU: ${dCutError}`);
  }
}, 600_000);

// ----------------------------------------------------------------
// Asserts
// ----------------------------------------------------------------
describe("harness talking-head render (Fase 1, passos 1-2)", () => {
  it("encontrou um clipe de amostra (senão: defina TH_SAMPLE)", () => {
    expect(SRC_MP4, "nenhum MP4 de amostra encontrado").not.toBe("");
  });

  it("o render REAL completou sem erro", () => {
    expect(renderError, renderError).toBe("");
    expect(rendered).toBe(true);
  });

  it("SEM DRIFT: duração do output ≈ duração do clipe (±0.3s)", () => {
    if (!rendered) return;
    expect(Math.abs(outDuration - srcDuration)).toBeLessThanOrEqual(0.3);
  });

  it("extraiu os frames de início, meio e FIM", () => {
    if (!rendered) return;
    const labels = checkFrames.map((f) => f.label);
    for (const l of ["inicio", "meio", "fim"]) {
      const f = checkFrames.find((x) => x.label === l);
      expect(f, `frame ${l} ausente`).toBeDefined();
      expect(f!.png).not.toBe("(falha)");
    }
    expect(labels).toContain("fronteira_chunk");
  });

  it("cada instante de início/meio/fim tem uma palavra sintética esperada (sync determinístico)", () => {
    if (!rendered) return;
    for (const l of ["inicio", "meio", "fim"]) {
      const f = checkFrames.find((x) => x.label === l)!;
      // Há uma palavra sintética cobrindo aquele instante (legenda não-vazia).
      expect(f.expectedChunk, `nenhuma legenda esperada em ${l}`).not.toBeNull();
    }
  });

  it("janelas de legenda mutuamente exclusivas no instante de fronteira (sem legenda dupla)", () => {
    // Verificação determinística do clamp: em QUALQUER instante no máximo 1 chunk.
    const wins = [
      ...buildKaraokeCaptionFilters(words).matchAll(
        /between\(t\\,([\d.]+)\\,([\d.]+)\)/g
      ),
    ].map((m) => [parseFloat(m[1]), parseFloat(m[2])] as [number, number]);
    // Amostra densa de instantes: nenhum t pode cair em 2 janelas.
    for (let t = 0; t <= srcDuration; t += 0.05) {
      const hits = wins.filter(([s, e]) => t >= s && t <= e).length;
      expect(hits, `t=${t.toFixed(2)} cobre ${hits} legendas`).toBeLessThanOrEqual(1);
    }
  });
});

// ----------------------------------------------------------------
// F1.B — Ken Burns + HOOK VERMELHO + SFX (render real)
// ----------------------------------------------------------------
describe("harness talking-head F1.B (Ken Burns + hook + SFX)", () => {
  it("o render F1.B (SFX on + hook) completou sem erro", () => {
    if (!rendered) return;
    expect(bRenderError, bRenderError).toBe("");
    expect(bRendered).toBe(true);
  });

  it("SEM DRIFT no render F1.B: duração ≈ clipe (±0.3s) — Ken Burns/SFX não mexem no relógio", () => {
    if (!bRendered) return;
    expect(Math.abs(bOutDuration - srcDuration)).toBeLessThanOrEqual(0.3);
  });

  it("HOOK: frame t=1.0s e frame t=3.5s foram extraídos (th_b_*.png)", () => {
    if (!bRendered) return;
    expect(fs.existsSync(hookPng), `hook png ausente: ${hookPng}`).toBe(true);
    expect(fs.existsSync(noHookPng), `nohook png ausente: ${noHookPng}`).toBe(true);
  });

  it("KEN BURNS visível: enquadramento muda do início ao fim do bloco de rosto (PSNR finito)", () => {
    if (!bRendered) return;
    expect(fs.existsSync(kbStartPng)).toBe(true);
    expect(fs.existsSync(kbEndPng)).toBe(true);
    // Frames idênticos dariam PSNR=Infinity. O zoom altera o enquadramento →
    // PSNR FINITO. (Banda larga: o clipe de rosto tem movimento próprio; o que
    // garantimos é que NÃO são byte-idênticos.)
    expect(Number.isFinite(kbPsnr), `PSNR=${kbPsnr} (frames idênticos?)`).toBe(true);
  });

  it("SFX: render COM SFX é audível e difere do SEM SFX (bed somado)", () => {
    if (!bRendered) return;
    expect(Number.isFinite(volWithSfx), "mean_volume comSFX não detectado").toBe(true);
    expect(Number.isFinite(volNoSfx), "mean_volume semSFX não detectado").toBe(true);
    // O bed de SFX soma energia → mean_volume NÃO é idêntico ao sem-SFX.
    // (Δ pode ser pequeno pois o bed é baixo; exigimos só que mudou.)
    expect(Math.abs(volWithSfx - volNoSfx)).toBeGreaterThan(0.01);
    // REGRESSÃO (amix normalize): ligar SFX NÃO pode atenuar a narração. O bug
    // do amix=inputs=2 sem normalize=0 derrubava a voz ~4.7 dB. Com o fix, a voz
    // fica cheia e o bed só soma → mean_volume não cai mais que ~1 dB.
    expect(
      volWithSfx,
      `SFX atenuou a narração (${volNoSfx.toFixed(2)}→${volWithSfx.toFixed(2)} dB)`
    ).toBeGreaterThan(volNoSfx - 1.0);
  });
});

// ----------------------------------------------------------------
// F1.C — render dirigido por PLANO DE CONTEÚDO
// ----------------------------------------------------------------
describe("harness talking-head F1.C (plano → EDL)", () => {
  it("o render com contentPlan completou sem erro", () => {
    if (!rendered) return;
    expect(cRenderError, cRenderError).toBe("");
    expect(cRendered).toBe(true);
  });

  it("SEM DRIFT no render F1.C: duração ≈ clipe (±0.3s)", () => {
    if (!cRendered) return;
    expect(Math.abs(cOutDuration - srcDuration)).toBeLessThanOrEqual(0.3);
  });

  it("frames do HOOK (face) e da EXPLICAÇÃO (split/b-roll) foram extraídos", () => {
    if (!cRendered) return;
    expect(fs.existsSync(cHookPng), `hook png ausente: ${cHookPng}`).toBe(true);
    expect(fs.existsSync(cBrollPng), `broll png ausente: ${cBrollPng}`).toBe(true);
  });
});

// ----------------------------------------------------------------
// F1.D — corte de silêncio (applySilenceCut)
// ----------------------------------------------------------------
describe("harness talking-head F1.D (corte de silêncio)", () => {
  it("applySilenceCut encurta o clipe ≈ soma dos segmentos mantidos (A/V juntos)", () => {
    if (!SRC_MP4) return;
    expect(dCutError, dCutError).toBe("");
    expect(dCutDuration).toBeGreaterThan(0);
    expect(Math.abs(dCutDuration - dExpected)).toBeLessThanOrEqual(0.5);
  });
});
