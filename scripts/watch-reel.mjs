// Monitora o run do reel (status no Trigger) E a tabela publications (status,
// MP4, legenda, nota). Sai quando o MP4 fica pronto OU o post/run falha.
import { runs } from "@trigger.dev/sdk";
import { neon } from "@neondatabase/serverless";

const runId = process.argv[2];
const acctId = process.argv[3];
const sql = neon(process.env.DATABASE_URL);
const start = Date.now();
const maxMs = 12 * 60 * 1000;
let lastRun = "";
let lastPub = "";

const TERMINAL = [
  "FAILED",
  "CRASHED",
  "TIMED_OUT",
  "SYSTEM_FAILURE",
  "CANCELED",
  "INTERRUPTED",
];

while (Date.now() - start < maxMs) {
  const t = Math.round((Date.now() - start) / 1000);

  let r = null;
  try {
    r = await runs.retrieve(runId);
  } catch (e) {
    console.log(`[${t}s] run retrieve err: ${e.message}`);
  }
  if (r && r.status !== lastRun) {
    console.log(`[${t}s] RUN=${r.status}`);
    lastRun = r.status;
  }

  const rows = await sql`
    SELECT id, status, format, caption, media_url, cover_url, failure_reason,
           quality_score, quality_notes, created_at
    FROM publications
    WHERE social_account_id = ${acctId}
      AND format IN ('video','reel')
      AND created_at > now() - interval '20 minutes'
    ORDER BY created_at DESC
    LIMIT 1`;

  if (rows.length) {
    const p = rows[0];
    const sig = `${p.status}|${p.media_url ? "mp4" : "nomp4"}`;
    if (sig !== lastPub) {
      console.log(
        `[${t}s] PUB id=${p.id} status=${p.status} mp4=${p.media_url ? "SIM" : "não"} score=${p.quality_score ?? "-"}`
      );
      if (p.failure_reason) console.log(`        falha: ${p.failure_reason}`);
      lastPub = sig;
    }
    if (p.media_url) {
      console.log("\n=== REEL PRONTO ===");
      console.log("MP4:", p.media_url);
      if (p.cover_url) console.log("CAPA:", p.cover_url);
      console.log("STATUS:", p.status, "| SCORE:", p.quality_score ?? "-");
      console.log("QUALITY_NOTES:", p.quality_notes ?? "-");
      console.log("LEGENDA:\n" + (p.caption ?? "(vazia)"));
      process.exit(0);
    }
    if (p.status === "failed") {
      console.log("\n=== POST FALHOU ===");
      console.log("MOTIVO:", p.failure_reason ?? "(sem motivo)");
      process.exit(0);
    }
  }

  if (r && TERMINAL.includes(r.status)) {
    console.log("\n=== RUN TERMINAL:", r.status, "===");
    if (r.error) console.log("RUN_ERROR:", JSON.stringify(r.error).slice(0, 600));
    // dá mais uma olhada no banco em busca do motivo do post
    const last = await sql`
      SELECT status, failure_reason FROM publications
      WHERE social_account_id = ${acctId} AND format IN ('video','reel')
        AND created_at > now() - interval '20 minutes'
      ORDER BY created_at DESC LIMIT 1`;
    if (last.length) console.log("PUB:", JSON.stringify(last[0]));
    process.exit(0);
  }

  await new Promise((res) => setTimeout(res, 15000));
}
console.log("TIMEOUT 12min — sem conclusão definitiva");
