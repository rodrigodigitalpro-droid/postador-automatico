import postgres from "postgres";
import { readFileSync } from "node:fs";
const env = readFileSync(".env.local","utf8");
const url = env.match(/^DATABASE_URL=(.+)$/m)[1].trim().replace(/^["']|["']$/g,"");
const sql = postgres(url, { prepare: false });
const rows = await sql`
  SELECT id, media_url, cover_url, created_at
  FROM publications
  WHERE format='reel' AND media_url IS NOT NULL
  ORDER BY created_at DESC LIMIT 3`;
await sql.end();

for (const r of rows) {
  // Percorre os átomos de topo do MP4 na ORDEM real, usando range requests.
  let off = 0, ordem = [];
  for (let i = 0; i < 12; i++) {
    const res = await fetch(r.media_url, { headers: { Range: `bytes=${off}-${off+15}` } });
    if (!res.ok) { ordem.push(`HTTP ${res.status}`); break; }
    const b = Buffer.from(await res.arrayBuffer());
    if (b.length < 8) break;
    let size = b.readUInt32BE(0);
    const type = b.subarray(4, 8).toString("latin1");
    if (size === 1) size = Number(b.readBigUInt64BE(8));
    ordem.push(type);
    if (size <= 0) break;
    off += size;
    if (type === "moov" || type === "mdat") { if (ordem.includes("moov")) break; }
  }
  const iMoov = ordem.indexOf("moov"), iMdat = ordem.indexOf("mdat");
  const veredito = iMoov === -1 ? "moov NÃO encontrado no início"
    : (iMdat !== -1 && iMoov > iMdat) ? "❌ moov DEPOIS do mdat (sem faststart)"
    : "✅ moov antes do mdat (faststart ok)";
  console.log(`${r.id.slice(0,8)} | ${ordem.join(" → ")} | ${veredito} | cover=${r.cover_url ? "sim" : "NULL"}`);
}
