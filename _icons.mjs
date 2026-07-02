// Busca ícones Lucide (stroke SVG) e extrai o conteúdo interno pra bundlar no template.
const names = ["bot","sparkles","zap","rocket","clock","dollar-sign","trending-up","circle-check","message-square","image","pen-tool","lightbulb","target","wand-sparkles","brain","calendar"];
const out = {};
for (const n of names) {
  try {
    const r = await fetch(`https://unpkg.com/lucide-static@latest/icons/${n}.svg`);
    if (!r.ok) { console.error(n, r.status); continue; }
    const svg = await r.text();
    // pega só o miolo (entre <svg ...> e </svg>), remove quebras/espaços extras
    const inner = svg.replace(/<svg[^>]*>/, "").replace(/<\/svg>/, "").replace(/\s+/g, " ").trim();
    out[n] = inner;
  } catch (e) { console.error(n, e.message); }
}
import fs from "fs";
fs.writeFileSync("_icons.json", JSON.stringify(out));
console.log("ok", Object.keys(out).length, "ícones");
// amostra de tamanho
for (const [k,v] of Object.entries(out)) console.log(k, v.length, "chars");
