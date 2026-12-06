// P-0009/T-03 — DEPLOY 1 do produtor (Playbook §8.18.12): os DADOS em produção.
// Rodar DEPOIS da migração 0029 e ANTES de virar as variáveis no Trigger.dev.
//
//   node scripts/p0009-deploy1.mjs --conferir     # só leitura: Threads, conta, 0029
//   node scripts/p0009-deploy1.mjs --aplicar      # carga de brand_pautas + parametros_marca
//
// Lê DATABASE_URL do ambiente (nunca imprime). O que faz no --aplicar:
//   1) confere a pré-condição: a conta Threads do dono ATIVA (senão, para);
//   2) carga de brand_pautas (BP-01, BP-03 a BP-07 e BP-21) com ON CONFLICT DO NOTHING;
//   3) grava parametros_marca na conta Instagram do dono (só se estiver nula),
//      com produtor.threads_texto.demo = publica, os outros formatos off, a
//      ponte ligada e as redes da ponte SEM threads; guarda o valor antigo no
//      parametros_marca_historico.
// Desfazer: parametros_marca = NULL na conta (ou OWNER_REGIME=x_trends).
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
  console.error("uso: node scripts/p0009-deploy1.mjs --conferir | --aplicar");
  process.exit(1);
}
const dados = JSON.parse(readFileSync(join(aqui, "p0009-deploy1-dados.json"), "utf8"));
const sql = postgres(process.env.DATABASE_URL, { prepare: false, max: 1 });
try {
  const m = await sql`SELECT name FROM _migrations_applied WHERE name LIKE '0029%'`;
  const th = await sql`SELECT is_active FROM social_accounts WHERE user_id = ${dono} AND platform = 'threads'`;
  const ig = await sql`SELECT id, parametros_marca IS NULL AS vazio FROM social_accounts
    WHERE user_id = ${dono} AND platform = 'instagram' AND is_active = true`.catch(() => []);
  console.log("0029 aplicada:", m.length === 1);
  console.log("Threads do dono ativa:", th.some((t) => t.is_active));
  console.log("conta Instagram do dono:", ig.length, "| parametros_marca vazio:", ig[0]?.vazio);
  if (modo === "--conferir") process.exit(0);

  if (m.length !== 1) throw new Error("aplique a 0029 antes");
  if (!th.some((t) => t.is_active)) throw new Error("pré-condição: reconectar o Threads no painel (só o dono)");
  if (ig.length !== 1) throw new Error("esperava 1 conta Instagram ativa do dono");

  for (const p of dados.brand_pautas) {
    await sql`INSERT INTO brand_pautas (id, linha, formatos, molde, gancho, semente_tipo, semente_url, fontes, ferramenta, texto_threads, fecho, status)
      VALUES (${p.id}, ${p.linha}, ${sql.json(p.formatos)}, ${p.molde}, ${p.gancho}, ${p.sementeTipo}, ${p.sementeUrl},
              ${sql.json(p.fontes)}, ${p.ferramenta}, ${p.textoThreads}, ${p.fecho}, ${p.status})
      ON CONFLICT (id) DO NOTHING`;
  }
  console.log("brand_pautas carregadas:", dados.brand_pautas.map((p) => p.id).join(", "));

  if (!ig[0].vazio) {
    console.log("parametros_marca já preenchido: nada gravado (mude à mão, com o histórico)");
  } else {
    await sql.begin(async (tx) => {
      await tx`UPDATE social_accounts SET parametros_marca = ${tx.json(dados.parametros_marca)}
        WHERE id = ${ig[0].id} AND parametros_marca IS NULL`;
      await tx`INSERT INTO parametros_marca_historico (id, social_account_id, chave, antes, depois, regra, numero, quem)
        VALUES (${randomUUID()}, ${ig[0].id}, 'parametros_marca', NULL, ${tx.json(dados.parametros_marca)},
                'deploy 1 (P-0009/T-03)', NULL, 'dono (ok à §8.18, 04/12/2026)')`;
    });
    console.log("parametros_marca gravado (produtor.threads_texto.demo = publica; ponte sem threads)");
  }
} finally {
  await sql.end();
}
