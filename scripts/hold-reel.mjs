import { neon } from "@neondatabase/serverless";
const sql = neon(process.env.DATABASE_URL);
const [acct] = await sql`SELECT id FROM social_accounts WHERE platform_username='inteligenciafelix' LIMIT 1`;
// Mostra antes
const before = await sql`
  SELECT id, status, to_char(scheduled_for,'MM-DD HH24:MI') agend, left(coalesce(caption,''),40) cap
  FROM publications
  WHERE social_account_id=${acct.id} AND format IN ('reel','video') AND status='approved'`;
console.log("APROVADOS (antes):", JSON.stringify(before, null, 1));
// Segura (approved -> pending) os reels ainda não publicados
const upd = await sql`
  UPDATE publications SET status='pending', updated_at=now()
  WHERE social_account_id=${acct.id} AND format IN ('reel','video') AND status='approved'
  RETURNING id, to_char(scheduled_for,'MM-DD HH24:MI') agend`;
console.log("SEGURADOS (approved->pending):", JSON.stringify(upd, null, 1));
