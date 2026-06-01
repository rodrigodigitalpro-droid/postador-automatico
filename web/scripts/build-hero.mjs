// ============================================================
// build-hero.mjs — pipeline reprodutível para gerar a MÍDIA do hero.
//
// O QUE FAZ
//   1. Sobe um servidor HTTP local servindo scripts/hero-frame.html.
//   2. Para cada frame N (0..TOTAL-1), usa Chrome headless para abrir
//      hero-frame.html?f=N&total=TOTAL e tira um screenshot PNG
//      (frame determinístico desenhado em <canvas> 1920x1080).
//   3. Codifica os PNGs em public/hero/hero.mp4 (H.264, yuv420p,
//      +faststart) com FFmpeg e extrai public/hero/poster.jpg.
//   4. Limpa os frames temporários (.hero-frames/) — não versionados.
//
// PRÉ-REQUISITOS
//   - Chrome em "C:/Program Files/Google/Chrome/Application/chrome.exe"
//     (ou defina CHROME_PATH).
//   - FFmpeg no PATH.
//
// COMO RODAR
//   cd web
//   node scripts/build-hero.mjs
//   (opcional) node scripts/build-hero.mjs --frames 200 --fps 24
//
// Saídas: web/public/hero/hero.mp4 e web/public/hero/poster.jpg
// ============================================================

import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

// ---- config (com flags) ----
function flag(name, def) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : def;
}
const TOTAL = parseInt(flag('frames', '200'), 10); // ~8.3s @24fps
const FPS = parseInt(flag('fps', '24'), 10);
const WIDTH = 1920;
const HEIGHT = 1080;
const PORT = 47813;

const CHROME =
  process.env.CHROME_PATH ||
  'C:/Program Files/Google/Chrome/Application/chrome.exe';
const FRAMES_DIR = path.join(__dirname, '.hero-frames');
const OUT_DIR = path.join(ROOT, 'public', 'hero');
const HTML = path.join(__dirname, 'hero-frame.html');

function log(...a) { console.log('[build-hero]', ...a); }

// ---- servidor estático mínimo (serve hero-frame.html) ----
function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      try {
        const html = await fs.readFile(HTML, 'utf8');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html);
      } catch (e) {
        res.writeHead(500);
        res.end(String(e));
      }
    });
    server.listen(PORT, '127.0.0.1', () => resolve(server));
  });
}

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const ps = spawn(cmd, args, { stdio: 'ignore', ...opts });
    ps.on('error', reject);
    ps.on('close', (code) =>
      code === 0 ? resolve() : reject(new Error(`${cmd} saiu com código ${code}`)),
    );
  });
}

async function captureFrame(n) {
  const out = path.join(FRAMES_DIR, `f_${String(n).padStart(4, '0')}.png`);
  const url = `http://127.0.0.1:${PORT}/?f=${n}&total=${TOTAL}`;
  // perfil temporário único por frame evita lock do Chrome
  const profile = path.join(os.tmpdir(), `hero-chrome-${process.pid}-${n}`);
  const args = [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--no-sandbox',
    '--no-first-run',
    '--no-default-browser-check',
    '--force-color-profile=srgb',
    `--user-data-dir=${profile}`,
    `--window-size=${WIDTH},${HEIGHT}`,
    `--screenshot=${out}`,
    '--virtual-time-budget=1200',
    url,
  ];
  await run(CHROME, args);
  await fs.rm(profile, { recursive: true, force: true }).catch(() => {});
  return out;
}

async function main() {
  // checagens
  if (spawnSync('ffmpeg', ['-version']).status !== 0) {
    throw new Error('FFmpeg não encontrado no PATH.');
  }
  try { await fs.access(CHROME); } catch {
    throw new Error(`Chrome não encontrado em "${CHROME}". Defina CHROME_PATH.`);
  }

  await fs.rm(FRAMES_DIR, { recursive: true, force: true });
  await fs.mkdir(FRAMES_DIR, { recursive: true });
  await fs.mkdir(OUT_DIR, { recursive: true });

  const server = await startServer();
  log(`servidor em http://127.0.0.1:${PORT}`);
  log(`renderizando ${TOTAL} frames @ ${WIDTH}x${HEIGHT} via Chrome headless...`);

  // captura sequencial (estável e determinística)
  const t0 = Date.now();
  for (let n = 0; n < TOTAL; n++) {
    await captureFrame(n);
    if (n % 20 === 0 || n === TOTAL - 1) {
      log(`  frame ${n + 1}/${TOTAL}`);
    }
  }
  log(`frames prontos em ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  server.close();

  // ---- codifica MP4 (H.264, yuv420p, faststart) ----
  const mp4 = path.join(OUT_DIR, 'hero.mp4');
  log('codificando hero.mp4 com FFmpeg...');
  await run('ffmpeg', [
    '-y',
    '-framerate', String(FPS),
    '-i', path.join(FRAMES_DIR, 'f_%04d.png'),
    '-c:v', 'libx264',
    '-profile:v', 'high',
    '-pix_fmt', 'yuv420p',
    '-crf', '20',
    '-preset', 'slow',
    '-movflags', '+faststart',
    '-an',
    mp4,
  ]);

  // ---- poster (primeiro frame nítido) ----
  const poster = path.join(OUT_DIR, 'poster.jpg');
  log('extraindo poster.jpg...');
  await run('ffmpeg', [
    '-y',
    '-i', path.join(FRAMES_DIR, 'f_0000.png'),
    '-q:v', '3',
    poster,
  ]);

  // limpa frames temporários
  await fs.rm(FRAMES_DIR, { recursive: true, force: true });

  const stat = await fs.stat(mp4);
  log(`✓ hero.mp4 (${(stat.size / 1024 / 1024).toFixed(2)} MB) e poster.jpg gerados em public/hero/`);
}

main().catch((e) => {
  console.error('[build-hero] ERRO:', e.message);
  process.exit(1);
});
