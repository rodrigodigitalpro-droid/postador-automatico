// M-177 — aplicador das migrations num banco Postgres NOVO (Supabase).
//
// Uso: node scripts/apply-migrations.mjs "postgresql://...connection-string..."
//
// Roda TODAS as .sql de web/drizzle em ordem lexicográfica (0000 → 0015...),
// cada uma numa transação própria. Idempotência: registra as aplicadas na
// tabela _migrations_applied — re-rodar pula o que já entrou. Feito pra
// bootstrap de banco novo E pra evoluções futuras (substitui o "aplicar à
// mão no console" do fluxo Neon).
import postgres from "postgres";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const url = process.argv[2] || process.env.DATABASE_URL;
if (!url) {
  console.error("uso: node scripts/apply-migrations.mjs <DATABASE_URL>");
  process.exit(1);
}

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "drizzle");
const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();

const sql = postgres(url, { prepare: false, max: 1 });
try {
  await sql`CREATE TABLE IF NOT EXISTS _migrations_applied (
    name text PRIMARY KEY,
    applied_at timestamptz NOT NULL DEFAULT now()
  )`;
  const done = new Set(
    (await sql`SELECT name FROM _migrations_applied`).map((r) => r.name)
  );
  for (const f of files) {
    if (done.has(f)) {
      console.log(`= ${f} (já aplicada)`);
      continue;
    }
    const ddl = readFileSync(join(dir, f), "utf8");
    await sql.begin(async (tx) => {
      await tx.unsafe(ddl);
      await tx`INSERT INTO _migrations_applied (name) VALUES (${f})`;
    });
    console.log(`+ ${f} aplicada`);
  }
  const tables = await sql`
    SELECT table_name FROM information_schema.tables
    WHERE table_schema='public' ORDER BY table_name`;
  console.log(`\nOK — ${tables.length} tabelas no banco:`);
  console.log(tables.map((t) => `  ${t.table_name}`).join("\n"));
} finally {
  await sql.end();
}
