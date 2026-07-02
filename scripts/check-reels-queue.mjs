import { neon } from "@neondatabase/serverless";
const sql = neon(process.env.DATABASE_URL);
const [acct] = await sql`SELECT id FROM social_accounts WHERE platform_username='inteligenciafelix' LIMIT 1`;
const rows = await sql`
  SELECT id, format, status,
         to_char(scheduled_for,'MM-DD HH24:MI') agend,
         to_char(created_at,'MM-DD HH24:MI') criado,
         media_url,
         coalesce(array_length(string_to_array(coalesce(media_urls,''),','),1),0) n_urls,
         left(coalesce(caption,''),50) cap,
         failure_reason
  FROM publications
  WHERE social_account_id=${acct.id}
    AND format IN ('reel','video')
    AND status IN ('approved','pending')
  ORDER BY scheduled_for NULLS LAST, created_at DESC`;
console.log("=== REELS NA FILA (approved/pending) ===");
if (!rows.length) console.log("(nenhum)");
for (const r of rows) {
  const hasMedia = r.media_url && r.media_url.length > 5;
  console.log(`\n[${r.status}] ${r.format} agend=${r.agend ?? "-"} criado=${r.criado}`);
  console.log(`  media_url: ${hasMedia ? "✅ " + r.media_url.slice(0, 70) : "❌ VAZIO (sem vídeo renderizado)"}`);
  console.log(`  cap: ${r.cap}`);
  if (r.failure_reason) console.log(`  FALHA: ${r.failure_reason}`);
}
console.log("\nAGORA (UTC):", new Date().toISOString());
