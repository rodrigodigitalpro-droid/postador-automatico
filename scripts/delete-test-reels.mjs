// Apaga os reels de TESTE (status pending, formato reel/video) da conta principal
// — disparados com forcePending pra revisão; o fundador autorizou apagar.
import { neon } from "@neondatabase/serverless";
const sql = neon(process.env.DATABASE_URL);
const [acct] = await sql`
  SELECT id FROM social_accounts WHERE platform_username='inteligenciafelix' LIMIT 1`;
const rows = await sql`
  SELECT id, format, status, left(coalesce(caption,''),45) cap
  FROM publications
  WHERE social_account_id=${acct.id} AND status='pending' AND format IN ('reel','video')`;
console.log("A APAGAR:", JSON.stringify(rows, null, 1));
const del = await sql`
  DELETE FROM publications
  WHERE social_account_id=${acct.id} AND status='pending' AND format IN ('reel','video')
  RETURNING id`;
console.log("APAGADOS:", del.length);
