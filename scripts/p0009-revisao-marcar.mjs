// P-0009 — PORTÃO DO REVISOR: a MARCAÇÃO (decisão do dono de 06/12/2026).
// O Arquiteto chama na rodada, depois de o Revisor ler o post.
//
//   node scripts/p0009-revisao-marcar.mjs --id <id> --aprovar --por "Revisor (rodada 07/12)"
//   node scripts/p0009-revisao-marcar.mjs --id <id> --devolver --motivo "o gancho não existe na página" --por "Revisor"
//
// As regras são as de src/brand/revisao.ts (aplicarDecisao), num UPDATE só
// (atômico), e o teste p0009-revisao confere que este WHERE não perdeu nenhuma:
//   - só post do produtor (origem = 'produtor'), em espera (status = 'pending');
//   - só o que espera revisão (aguardando ou devolvido);
//   - aprovar: só antes da hora da vaga (depois dela o post expira, não sai atrasado);
//     vira status = 'approved', com revisao_por e revisao_em;
//   - devolver: só com motivo; o post fica parado (nunca publica).
// Lê DATABASE_URL do ambiente (nunca imprime). Precisa da migração 0030.
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const aqui = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(aqui, "..", "web", "package.json"));
const postgres = require("postgres");
const args = process.argv.slice(2);
const val = (k) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : null;
};
const id = val("--id");
const por = (val("--por") ?? "").trim();
const motivo = (val("--motivo") ?? "").trim();
const aprovar = args.includes("--aprovar");
const devolver = args.includes("--devolver");
if (!process.env.DATABASE_URL) {
  console.error("defina DATABASE_URL no ambiente");
  process.exit(1);
}
if (!id || !por || aprovar === devolver) {
  console.error('uso: --id <id> (--aprovar | --devolver --motivo "...") --por "<quem>"');
  process.exit(1);
}
if (devolver && !motivo) {
  console.error("devolução sem motivo");
  process.exit(1);
}

const sql = postgres(process.env.DATABASE_URL, { prepare: false, max: 1 });
try {
  const r = aprovar
    ? await sql`UPDATE publications
        SET revisao = 'aprovado', revisao_por = ${por}, revisao_em = now(), revisao_motivo = NULL,
            status = 'approved', updated_at = now()
        WHERE id = ${id} AND origem = 'produtor' AND status = 'pending'
          AND revisao IN ('aguardando', 'devolvido')
          AND (scheduled_for IS NULL OR scheduled_for > now())
        RETURNING id, scheduled_for`
    : await sql`UPDATE publications
        SET revisao = 'devolvido', revisao_por = ${por}, revisao_em = now(), revisao_motivo = ${motivo}, updated_at = now()
        WHERE id = ${id} AND origem = 'produtor' AND status = 'pending'
          AND revisao IN ('aguardando', 'devolvido')
        RETURNING id, scheduled_for`;
  if (!r.length) {
    const [p] = await sql`SELECT origem, status, revisao, scheduled_for FROM publications WHERE id = ${id}`;
    console.error(
      p
        ? `nada mudou: origem=${p.origem} status=${p.status} revisao=${p.revisao} vaga=${p.scheduled_for?.toISOString?.() ?? p.scheduled_for} (a vaga passou? não é do produtor? já decidido?)`
        : "post não encontrado"
    );
    process.exit(2);
  }
  console.log(aprovar ? `aprovado: ${id} (sai na vaga ${r[0].scheduled_for?.toISOString?.() ?? "-"})` : `devolvido: ${id} (${motivo})`);
} finally {
  await sql.end();
}
