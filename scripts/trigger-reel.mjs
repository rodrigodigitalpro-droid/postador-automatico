// Disparo pontual de UM reel (forceFormat=video, forcePending) na conta ativa,
// pra revisão do fundador. Lê DATABASE_URL e TRIGGER_SECRET_KEY (PROD) do env.
// forcePending=true => entra na fila de revisão, NUNCA auto-publica.
import { neon } from "@neondatabase/serverless";
import { tasks } from "@trigger.dev/sdk";

const sql = neon(process.env.DATABASE_URL);

const rows = await sql`
  SELECT id, platform, platform_username, nicho, auto_publish_mode
  FROM social_accounts
  WHERE is_active = true AND platform = 'instagram'
  ORDER BY created_at DESC`;

console.log("CONTAS_IG_ATIVAS:", JSON.stringify(rows));
if (!rows.length) {
  console.error("ERRO: nenhuma conta IG ativa encontrada");
  process.exit(1);
}

const acct = rows[0];
console.log(
  `USANDO_CONTA: ${acct.id} | @${acct.platform_username} | nicho=${acct.nicho} | modo=${acct.auto_publish_mode}`
);

const handle = await tasks.trigger("regenerate-for-account", {
  socialAccountId: acct.id,
  forceFormat: "video",
  forcePending: true,
});

console.log("RUN_ID:", handle.id);
console.log(
  "RUN_URL: https://cloud.trigger.dev/projects/v3/proj_jpkqvjiwjdqcxuclruzn/runs/" +
    handle.id
);
