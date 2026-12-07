// P-0009 — PORTÃO DO REVISOR: a LEITURA da fila (decisão do dono de 06/12/2026).
// Só leitura. Lista os posts do produtor que esperam o Revisor, com tudo o que
// ele precisa: o texto (legenda), os slides, cada captura (captura_url e
// captura_em), a conferência e o relatório por elemento.
//
//   node scripts/p0009-revisao-listar.mjs            # os que esperam (aguardando e devolvidos), em texto
//   node scripts/p0009-revisao-listar.mjs --json     # o mesmo, em JSON (com o relatório por elemento inteiro)
//   node scripts/p0009-revisao-listar.mjs --id <id>  # um post só
//
// Lê DATABASE_URL do ambiente (nunca imprime). Precisa da migração 0030.
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const aqui = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(aqui, "..", "web", "package.json"));
const postgres = require("postgres");
if (!process.env.DATABASE_URL) {
  console.error("defina DATABASE_URL no ambiente");
  process.exit(1);
}
const args = process.argv.slice(2);
const emJson = args.includes("--json");
const i = args.indexOf("--id");
const id = i >= 0 ? args[i + 1] : null;

const sql = postgres(process.env.DATABASE_URL, { prepare: false, max: 1 });
try {
  const rows = id
    ? await sql`SELECT * FROM publications WHERE id = ${id} AND origem = 'produtor'`
    : await sql`SELECT * FROM publications WHERE origem = 'produtor' AND revisao IN ('aguardando', 'devolvido')
                ORDER BY scheduled_for ASC NULLS LAST`;
  const posts = rows.map((r) => ({
    id: r.id,
    formato: r.format,
    redes: r.target_platforms,
    vaga: r.scheduled_for,
    revisao: r.revisao,
    revisao_por: r.revisao_por,
    revisao_em: r.revisao_em,
    revisao_motivo: r.revisao_motivo,
    pauta: r.pauta_id,
    ferramenta: r.ferramenta,
    fonte: r.source_url,
    rotulo_ia: r.ai_label_required,
    legenda: r.caption,
    slides: r.slides ? JSON.parse(r.slides) : null,
    midias: r.media_urls ? JSON.parse(r.media_urls) : null,
    capturas: (r.capturas ?? []).map((c) => ({ captura_url: c.url_final ?? c.url, captura_em: c.captura_em, arquivo: c.r2_key, recorte: c.recorte })),
    conferencia: r.conferencia_marca,
    relatorio: emJson ? r.marcas_imagem : r.marcas_imagem ? { n_slides: r.marcas_imagem.n_slides, sem_captura: r.marcas_imagem.sem_captura } : null,
  }));
  if (emJson) {
    console.log(JSON.stringify(posts, null, 2));
  } else if (!posts.length) {
    console.log("nenhum post do produtor esperando o Revisor");
  } else {
    for (const p of posts) {
      console.log(`\n=== ${p.id} · ${p.formato} · ${p.redes} · vaga ${p.vaga?.toISOString?.() ?? p.vaga} · revisao ${p.revisao}${p.revisao_motivo ? ` (${p.revisao_motivo})` : ""}`);
      console.log(`pauta ${p.pauta} · ${p.ferramenta} · fonte ${p.fonte} · rótulo de IA ${p.rotulo_ia}`);
      for (const c of p.capturas) console.log(`  captura: ${c.captura_url} · ${c.captura_em}${c.recorte ? ` · trecho "${c.recorte.trecho}" (plano ${c.recorte.plano ?? "-"})` : ""}`);
      if (p.slides) for (const [k, s] of p.slides.entries()) console.log(`  slide ${k + 1}: ${s}${p.midias?.[k] ? ` → ${p.midias[k]}` : ""}`);
      console.log(`  conferência: ${JSON.stringify(p.conferencia)}`);
      console.log("  legenda:\n" + String(p.legenda ?? "").replace(/^/gm, "    "));
    }
  }
} finally {
  await sql.end();
}
