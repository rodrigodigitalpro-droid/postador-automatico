import { neon } from "@neondatabase/serverless";
const sql = neon(process.env.DATABASE_URL);
const [acct] = await sql`SELECT id FROM social_accounts WHERE platform_username='inteligenciafelix' LIMIT 1`;
const reels = await sql`
  SELECT to_char(created_at,'YYYY-MM-DD HH24:MI') d, status, left(coalesce(failure_reason,''),70) fail
  FROM publications
  WHERE social_account_id=${acct.id} AND format IN ('reel','video')
  ORDER BY created_at DESC LIMIT 25`;
console.log("=== TODO REEL/VIDEO desta conta (mais recentes) ===");
if (!reels.length) console.log("(NENHUMA linha reel/video JAMAIS criada por esta conta)");
for (const r of reels) console.log(`${r.d} [${r.status}]${r.fail ? " — "+r.fail : ""}`);
const byfmt = await sql`
  SELECT format, status, count(*) n
  FROM publications
  WHERE social_account_id=${acct.id} AND format!='text' AND created_at > now() - interval '10 days'
  GROUP BY 1,2 ORDER BY 1,2`;
console.log("\n=== VISUAIS por formato+status (10d) ===");
for (const f of byfmt) console.log(`${f.format} / ${f.status}: ${f.n}`);
