import { neon } from "@neondatabase/serverless";
const sql = neon(process.env.DATABASE_URL);
const [acct] = await sql`SELECT id FROM social_accounts WHERE platform_username='inteligenciafelix' LIMIT 1`;
const rows = await sql`
  SELECT media_url, status, to_char(scheduled_for,'MM-DD HH24:MI') agend, left(coalesce(caption,''),45) cap
  FROM publications
  WHERE social_account_id=${acct.id} AND format IN ('reel','video')
    AND media_url IS NOT NULL
  ORDER BY scheduled_for DESC NULLS LAST LIMIT 5`;
for (const r of rows) console.log(`[${r.status}] agend=${r.agend} ${r.cap}\n  ${r.media_url}\n`);
