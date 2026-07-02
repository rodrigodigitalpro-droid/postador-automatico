import { neon } from "@neondatabase/serverless";
const sql = neon(process.env.DATABASE_URL);
const acct = await sql`
  SELECT id, platform_username, auto_publish_mode, is_active
  FROM social_accounts WHERE platform='instagram' AND is_active=true
  ORDER BY created_at DESC`;
console.log("=== CONTAS IG ===");
for (const a of acct) console.log(`${a.platform_username} | modo=${a.auto_publish_mode} | id=${a.id}`);
const id = acct[0]?.id;
const pubs = await sql`
  SELECT format, status, failure_reason, quality_score,
         left(coalesce(caption,''), 50) as cap, created_at
  FROM publications WHERE social_account_id=${id}
  ORDER BY created_at DESC LIMIT 12`;
console.log("\n=== ÚLTIMAS PUBLICAÇÕES (conta principal) ===");
for (const p of pubs) {
  console.log(`[${p.status}] ${p.format} score=${p.quality_score ?? "-"} ${p.created_at?.toISOString?.().slice(0,16) ?? ""} | ${p.failure_reason ? "FALHA: "+p.failure_reason : p.cap}`);
}
