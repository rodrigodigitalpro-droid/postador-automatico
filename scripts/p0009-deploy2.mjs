// P-0009/T-05 — DEPLOY 2 do produtor (Playbook §8.18.12): os DADOS em produção.
// PRONTO, NÃO APLICADO. Rodar só com o ok do dono, DEPOIS da migração 0030
// (portão do Revisor) e ANTES de virar o robô.
//
//   node scripts/p0009-deploy2.mjs --conferir     # só leitura: 0029, 0030, pautas, parametros_marca
//   node scripts/p0009-deploy2.mjs --aplicar      # pautas de carrossel + produtor.carrossel.demo = publica
//
// Lê DATABASE_URL e VIRAL_RADAR_USER_ID do ambiente (nunca imprime). No --aplicar:
//   1) confere a 0030 (sem ela, o portão do Revisor não existe: para);
//   2) acrescenta `carrossel` nos formatos das pautas de p0009-deploy2-dados.json
//      (BP-03 e BP-05; BP-04 e BP-07 já têm; BP-06 fora até o recorte no celular passar), sem tirar nada;
//   3) muda SÓ produtor.carrossel.demo para `publica` no parametros_marca da conta
//      Instagram do dono (o resto do bloco fica), com a linha no histórico.
// Desfazer: produtor.carrossel.demo = off (a ponte volta a ocupar a quarta no dia
// seguinte); os formatos das pautas ficam (lei 5: nada se apaga).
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
  console.error("uso: node scripts/p0009-deploy2.mjs --conferir | --aplicar");
  process.exit(1);
}
const dados = JSON.parse(readFileSync(join(aqui, "p0009-deploy2-dados.json"), "utf8"));
const sql = postgres(process.env.DATABASE_URL, { prepare: false, max: 1 });
try {
  const m29 = await sql`SELECT name FROM _migrations_applied WHERE name LIKE '0029%'`;
  const m30 = await sql`SELECT name FROM _migrations_applied WHERE name LIKE '0030%'`;
  const ig = await sql`SELECT id, parametros_marca FROM social_accounts
    WHERE user_id = ${dono} AND platform = 'instagram' AND is_active = true`;
  const pautas = await sql`SELECT id, formatos FROM brand_pautas WHERE id IN ${sql(dados.pautas_carrossel)}`;
  console.log("0029 aplicada:", m29.length === 1, "| 0030 aplicada:", m30.length === 1);
  console.log("conta Instagram do dono:", ig.length, "| carrossel hoje:", ig[0]?.parametros_marca?.produtor?.carrossel?.demo ?? "(sem bloco)");
  for (const p of pautas) console.log(`pauta ${p.id}: formatos ${JSON.stringify(p.formatos)}`);
  if (modo === "--conferir") process.exit(0);

  if (m30.length !== 1) throw new Error("aplique a 0030 (portão do Revisor) antes");
  if (ig.length !== 1) throw new Error("esperava 1 conta Instagram ativa do dono");
  if (!ig[0].parametros_marca) throw new Error("parametros_marca vazio: o deploy 1 não foi aplicado");

  await sql.begin(async (tx) => {
    for (const id of dados.pautas_carrossel) {
      await tx`UPDATE brand_pautas SET formatos = formatos || '["carrossel"]'::jsonb
        WHERE id = ${id} AND NOT (formatos ? 'carrossel')`;
    }
    const antes = ig[0].parametros_marca;
    const depois = structuredClone(antes);
    depois.produtor = depois.produtor ?? {};
    depois.produtor.carrossel = { ...(depois.produtor.carrossel ?? {}), demo: dados.carrossel_demo };
    await tx`UPDATE social_accounts SET parametros_marca = ${tx.json(depois)} WHERE id = ${ig[0].id}`;
    await tx`INSERT INTO parametros_marca_historico (id, social_account_id, chave, antes, depois, regra, numero, quem)
      VALUES (${randomUUID()}, ${ig[0].id}, 'produtor.carrossel.demo', ${tx.json(antes?.produtor?.carrossel ?? null)},
              ${tx.json(depois.produtor.carrossel)}, 'deploy 2 (P-0009/T-05)', NULL, 'dono (ok à §8.18, 04/12/2026)')`;
  });
  console.log("pautas com carrossel:", dados.pautas_carrossel.join(", "), "| produtor.carrossel.demo =", dados.carrossel_demo);
} finally {
  await sql.end();
}
