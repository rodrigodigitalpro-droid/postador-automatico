import { neon } from "@neondatabase/serverless";
const sql = neon(process.env.DATABASE_URL);
const [acct] = await sql`SELECT id FROM social_accounts WHERE platform_username='inteligenciafelix' LIMIT 1`;
const rows = await sql`
  SELECT format, status, to_char(created_at,'MM-DD HH24:MI') criado,
    length(coalesce(caption,'')) cap_len, target_platforms,
    coalesce(array_length(string_to_array(coalesce(media_urls,''),','),1),0) n_urls
  FROM publications WHERE social_account_id=${acct.id}
  ORDER BY created_at DESC LIMIT 6`;
for (const r of rows) console.log(`[${r.status}] ${r.format} ${r.criado} cap_len=${r.cap_len} n_urls=${r.n_urls} redes=${r.target_platforms}`);
