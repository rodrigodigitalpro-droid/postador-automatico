// PROOF do renderizador de reel animado: HTML "seekável" → Chrome headless captura
// frame a frame (window.seek(t) é determinístico) → ffmpeg → MP4 9:16.
import puppeteer from "puppeteer-core";
import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const DIR = "C:/Users/RODRIG~1/AppData/Local/Temp/reel-qa";
const HTML = path.join(DIR, "anim-reel.html");
const FRAMES = path.join(DIR, "animframes");
const OUT = path.join(DIR, "anim_reel.mp4");
const DUR_MS = 7400, FPS = 30, W = 1080, H = 1920;

fs.rmSync(FRAMES, { recursive: true, force: true });
fs.mkdirSync(FRAMES, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: "new",
  args: ["--no-sandbox", "--force-device-scale-factor=1", "--hide-scrollbars"],
});
const page = await browser.newPage();
await page.setViewport({ width: W, height: H, deviceScaleFactor: 1 });
await page.goto("file:///" + HTML.replace(/\\/g, "/"), { waitUntil: "load" });
await page.evaluate(() => document.fonts && document.fonts.ready);

const n = Math.round((DUR_MS / 1000) * FPS);
const t0 = Date.now();
for (let i = 0; i < n; i++) {
  const t = (i / FPS) * 1000;
  await page.evaluate((tt) => window.seek(tt), t);
  await page.screenshot({
    path: path.join(FRAMES, `f_${String(i).padStart(4, "0")}.png`),
    clip: { x: 0, y: 0, width: W, height: H },
  });
}
await browser.close();
console.log(`frames=${n} em ${((Date.now() - t0) / 1000).toFixed(1)}s`);

execFileSync(
  "ffmpeg",
  ["-y", "-framerate", String(FPS), "-i", path.join(FRAMES, "f_%04d.png"),
   "-c:v", "libx264", "-pix_fmt", "yuv420p", "-r", "30", OUT],
  { stdio: "pipe" }
);
console.log("OUT:", OUT, (fs.statSync(OUT).size / 1024).toFixed(0), "KB");
