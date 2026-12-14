// P-0009/T-21 — Por trás do robô no Threads (BP-18 a BP-20): os DADOS em
// produção, para ligar JUNTO do deploy 2 (Playbook §8.18.12, pergunta 2), só
// com o ok do dono e depois da aprovação do Revisor (T-22). Não muda o banco
// (nenhuma migração): só linhas de dados.
//
//   node scripts/p0009-por-tras-robo.mjs --conferir   # só leitura
//   node scripts/p0009-por-tras-robo.mjs --aplicar    # carga + liga a linha
//
// Lê DATABASE_URL e VIRAL_RADAR_USER_ID do ambiente (nunca imprime). No --aplicar:
//   1) confere: Threads do dono ativo, parametros_marca preenchido (deploy 1);
//   2) carga de brand_pautas BP-18, BP-19 e BP-20 (ON CONFLICT DO NOTHING);
//   3) produtor.threads_texto.por_tras_robo = "publica" na conta Instagram do
//      dono, com a linha no parametros_marca_historico (antes e depois).
// Desfazer: produtor.threads_texto.por_tras_robo = "off" (ou apagar a chave).
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const aqui = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(aqui, "..", "web", "package.json"));
const postgres = require("postgres");
const modo = process.argv[2];
const dono = process.env.VIRAL_RADAR_USER_ID?.trim();
if (!process.env.DATABASE_URL || !dono) {
  console.error("defina DATABASE_URL e VIRAL_RADAR_USER_ID no ambiente");
  process.exit(1);
}
if (modo !== "--conferir" && modo !== "--aplicar") {
  console.error("uso: node scripts/p0009-por-tras-robo.mjs --conferir | --aplicar");
  process.exit(1);
}
const dados = JSON.parse(readFileSync(join(aqui, "p0009-por-tras-robo-dados.json"), "utf8"));
const sql = postgres(process.env.DATABASE_URL, { prepare: false, max: 1 });
try {
  const th = await sql`SELECT is_active FROM social_accounts WHERE user_id = ${dono} AND platform = 'threads'`;
  const ig = await sql`SELECT id, parametros_marca FROM social_accounts
    WHERE user_id = ${dono} AND platform = 'instagram' AND is_active = true`;
  const ja = await sql`SELECT id FROM brand_pautas WHERE id IN ('BP-18', 'BP-19', 'BP-20')`;
  const atual = ig[0]?.parametros_marca?.produtor?.threads_texto?.por_tras_robo ?? "(ausente)";
  console.log("Threads do dono ativa:", th.some((t) => t.is_active));
  console.log("conta Instagram do dono:", ig.length, "| parametros_marca preenchido:", Boolean(ig[0]?.parametros_marca));
  console.log("BP-18 a BP-20 já carregadas:", ja.map((r) => r.id).join(", ") || "nenhuma");
  console.log("produtor.threads_texto.por_tras_robo hoje:", atual);
  // Revisor (07/12): conferir a contagem do BP-18 no banco antes de ligar. A
  // mesma regra de contarAvisadosSeguidos (src/brand/produtor-por-tras.ts):
  // do mais novo publicado para trás, até o 1º sem a linha final da marca.
  const pubs = await sql`SELECT caption FROM publications
    WHERE user_id = ${dono} AND status = 'published' AND published_at IS NOT NULL
    ORDER BY published_at DESC LIMIT 500`;
  let avisados = 0;
  for (const p of pubs) {
    if (!p.caption || !p.caption.trimEnd().endsWith("Feito por IA. Avisado. Com fonte.")) break;
    avisados++;
  }
  console.log(`BP-18: ${avisados} posts seguidos com o aviso de IA (abaixo de 2, o BP-18 sai sem número)`);
  if (modo === "--conferir") process.exit(0);

  if (!th.some((t) => t.is_active)) throw new Error("pré-condição: Threads do dono ativo (reconectar é só o dono)");
  if (ig.length !== 1 || !ig[0].parametros_marca) throw new Error("esperava 1 conta Instagram do dono com parametros_marca (deploy 1)");

  for (const p of dados.brand_pautas) {
    await sql`INSERT INTO brand_pautas (id, linha, formatos, molde, gancho, semente_tipo, semente_url, fontes, ferramenta, texto_threads, fecho, status)
      VALUES (${p.id}, ${p.linha}, ${sql.json(p.formatos)}, ${p.molde}, ${p.gancho}, ${p.sementeTipo}, ${p.sementeUrl},
              ${sql.json(p.fontes)}, ${p.ferramenta}, ${p.textoThreads}, ${p.fecho}, ${p.status})
      ON CONFLICT (id) DO NOTHING`;
  }
  console.log("brand_pautas carregadas:", dados.brand_pautas.map((p) => p.id).join(", "));

  const antes = ig[0].parametros_marca;
  const depois = structuredClone(antes);
  depois.produtor.threads_texto.por_tras_robo = dados.modo_por_tras_robo;
  await sql.begin(async (tx) => {
    await tx`UPDATE social_accounts SET parametros_marca = ${tx.json(depois)} WHERE id = ${ig[0].id}`;
    await tx`INSERT INTO parametros_marca_historico (id, social_account_id, chave, antes, depois, regra, numero, quem)
      VALUES (${randomUUID()}, ${ig[0].id}, 'produtor.threads_texto.por_tras_robo', ${tx.json({ valor: atual })},
              ${tx.json({ valor: dados.modo_por_tras_robo })}, 'Por trás do robô no Threads (P-0009/T-21)', NULL, 'dono')`;
  });
  console.log(`produtor.threads_texto.por_tras_robo = ${dados.modo_por_tras_robo}`);
} finally {
  await sql.end();
}
