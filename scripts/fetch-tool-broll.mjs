// Busca screenshot vertical da UI real das ferramentas (Microlink free tier) pro
// b-roll do reel talking-head do avatar. Salva PNGs em Desktop/reel-teste/avatar-broll.
import fs from "fs/promises";

const tools = [
  ["canva.com", "1_canva"],
  ["reclaim.ai", "2_reclaim"],
  ["perplexity.ai", "3_perplexity"],
];
const out = "C:/Users/Rodrigo Felix/Desktop/reel-teste/avatar-broll";
await fs.mkdir(out, { recursive: true });

for (const [domain, name] of tools) {
  try {
    const api =
      `https://api.microlink.io/?url=${encodeURIComponent("https://" + domain)}` +
      `&screenshot=true&meta=false&viewport.width=430&viewport.height=760&waitUntil=networkidle2`;
    const res = await fetch(api, { signal: AbortSignal.timeout(45000) });
    const j = await res.json();
    const shotUrl = j?.data?.screenshot?.url;
    if (!shotUrl) {
      console.log(`${name} FALHOU:`, JSON.stringify(j).slice(0, 180));
      continue;
    }
    const img = await fetch(shotUrl, { signal: AbortSignal.timeout(45000) });
    const buf = Buffer.from(await img.arrayBuffer());
    await fs.writeFile(`${out}/${name}.png`, buf);
    console.log(`${name} OK ${(buf.length / 1024).toFixed(0)}KB`);
  } catch (e) {
    console.log(`${name} ERRO:`, e.message);
  }
}
