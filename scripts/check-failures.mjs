import { neon } from "@neondatabase/serverless";
const sql = neon(process.env.DATABASE_URL);
const [acct] = await sql`
  SELECT id FROM social_accounts WHERE platform_username='inteligenciafelix' LIMIT 1`;

// 1) Posts falhos das últimas 40h + erro REAL por target
const failed = await sql`
  SELECT p.id, p.format, p.failure_reason, to_char(p.created_at,'MM-DD HH24:MI') created
  FROM publications p
  WHERE p.social_account_id=${acct.id} AND p.status='failed'
    AND p.created_at > now() - interval '40 hours'
  ORDER BY p.created_at DESC`;
console.log("=== POSTS FALHOS + ERRO REAL POR TARGET ===");
for (const f of failed) {
  console.log(`\n[${f.format}] ${f.created} — motivo geral: ${f.failure_reason}`);
  const tgts = await sql`
    SELECT platform, status, failure_reason, platform_media_id
    FROM publication_targets WHERE publication_id=${f.id}`;
  if (!tgts.length) { console.log("   (sem linhas em publication_targets)"); continue; }
  for (const t of tgts) {
    console.log(`   -> ${t.platform}: ${t.status}${t.platform_media_id ? " mediaId="+t.platform_media_id : ""}${t.failure_reason ? " | "+t.failure_reason : ""}`);
  }
}

// 2) Posts VISUAIS por dia (o que o IG realmente recebe)
const visual = await sql`
  SELECT to_char(created_at,'MM-DD') d, count(*) n,
         count(*) filter (where status='published') pub,
         count(*) filter (where status='failed') fail,
         count(*) filter (where status in ('pending','approved')) wait
  FROM publications
  WHERE social_account_id=${acct.id}
    AND format IN ('image','carousel','reel','video')
    AND created_at > now() - interval '7 days'
  GROUP BY 1 ORDER BY 1 DESC`;
console.log("\n=== POSTS VISUAIS (IG) POR DIA — últimos 7d ===");
for (const v of visual) console.log(`${v.d}: ${v.n} gerados | ${v.pub} publicados | ${v.fail} falharam | ${v.wait} aguardando`);

// 3) Formato de TUDO por dia (pra ver o mix texto vs visual)
const mix = await sql`
  SELECT to_char(created_at,'MM-DD') d, format, count(*) n
  FROM publications
  WHERE social_account_id=${acct.id} AND created_at > now() - interval '4 days'
  GROUP BY 1,2 ORDER BY 1 DESC, 2`;
console.log("\n=== MIX DE FORMATOS POR DIA — últimos 4d ===");
let cur = "";
for (const m of mix) {
  if (m.d !== cur) { cur = m.d; process.stdout.write(`\n${m.d}: `); }
  process.stdout.write(`${m.format}=${m.n}  `);
}
console.log("\n\nAGORA (UTC):", new Date().toISOString());
