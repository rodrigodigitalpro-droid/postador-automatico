// P-0011/T-09 (etapa A2.4) — CARGA DE PAUTAS em brand_pautas, com simulação.
//
//   node scripts/p0011-carga-pautas.mjs --simular --arquivo scripts/dados/pautas-2026-12-07.json
//   node scripts/p0011-carga-pautas.mjs --simular --arquivo <json> --banco-arquivo <retrato.json> [--saida <relatorio.md>]
//   node scripts/p0011-carga-pautas.mjs --aplicar --arquivo <json>        # ATO DO DONO (T-16)
//
// --simular  NÃO GRAVA NADA. Lê o arquivo e as pautas do banco numa transação
//            SÓ DE LEITURA (SET TRANSACTION READ ONLY: o próprio Postgres recusa
//            qualquer escrita) e imprime a tabela: nova, já existe, repetida,
//            quase igual, recusada, e o status com que cada nova entraria
//            (ativa, pausada ou aguarda_dominio, se a fonte está fora da
//            fontes_oficiais). Com --banco-arquivo, nem abre o banco: usa um
//            retrato em JSON ({ brand_pautas: [...], fontes_oficiais: [...] }).
// --aplicar  grava só as NOVAS, com ON CONFLICT (id) DO NOTHING (2 --aplicar
//            seguidos: o 2º grava 0). Nunca grava pauta com [INVENTADO].
//            Exige a frase --confirmo "carga aprovada pelo dono".
// Desfazer: status = 'pausada' nas pautas da carga (a tabela fica, lei 5).
// Lê DATABASE_URL e VIRAL_RADAR_USER_ID do ambiente (nunca imprime).
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { classificarCarga, aGravar, tabelaMarkdown } from "./lib/carga-pautas.mjs";

const aqui = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const val = (k) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : null;
};
const simular = args.includes("--simular");
const aplicar = args.includes("--aplicar");
const arquivo = val("--arquivo");
const bancoArquivo = val("--banco-arquivo");
const saida = val("--saida");
if (simular === aplicar || !arquivo) {
  console.error("uso: --simular | --aplicar, com --arquivo <json> (e, no simular, --banco-arquivo <json> opcional)");
  process.exit(1);
}
if (aplicar && val("--confirmo") !== "carga aprovada pelo dono") {
  console.error('o --aplicar é ato do dono (T-16): passe --confirmo "carga aprovada pelo dono"');
  process.exit(1);
}
const dados = JSON.parse(readFileSync(resolve(arquivo), "utf8"));
const doArquivo = dados.brand_pautas ?? [];

function paraPauta(r) {
  return {
    id: r.id,
    linha: r.linha,
    formatos: Array.isArray(r.formatos) ? r.formatos : [],
    molde: r.molde ?? null,
    gancho: r.gancho ?? null,
    sementeTipo: r.semente_tipo ?? r.sementeTipo ?? null,
    sementeUrl: r.semente_url ?? r.sementeUrl ?? null,
    fontes: Array.isArray(r.fontes) ? r.fontes : [],
    ferramenta: r.ferramenta ?? null,
    textoThreads: r.texto_threads ?? r.textoThreads ?? null,
    fecho: r.fecho ?? null,
    status: r.status ?? "ativa",
  };
}

function imprimir(res, origemBanco, fontes) {
  const md = [
    `# Carga de pautas · ${aplicar ? "APLICAR" : "SIMULAÇÃO (nada gravado)"}`,
    "",
    `- arquivo: \`${arquivo}\` (${doArquivo.length} pautas)`,
    `- banco: ${origemBanco}`,
    `- fontes_oficiais usadas: ${fontes.join(", ")}`,
    `- quando: ${new Date().toISOString()}`,
    "",
    `**Resumo:** ${res.resumo.total} pautas · ${res.resumo.novas} novas (${res.resumo.ativas} ativas, ${res.resumo.pausadas} pausadas, ${res.resumo.aguarda_dominio} aguarda domínio) · **${res.resumo.duplicadas} duplicadas** (já existe ${res.resumo.ja_existe}, repetidas ${res.resumo.repetidas}, quase iguais ${res.resumo.quase_iguais}) · ${res.resumo.recusadas} recusadas`,
    "",
    tabelaMarkdown(res),
    "",
  ].join("\n");
  console.log(md);
  if (saida) writeFileSync(resolve(saida), md);
}

if (bancoArquivo) {
  if (aplicar) {
    console.error("--banco-arquivo só vale no --simular");
    process.exit(1);
  }
  const b = JSON.parse(readFileSync(resolve(bancoArquivo), "utf8"));
  // aceita também o formato do p0009-deploy1-dados.json (fontes em parametros_marca)
  const fontes = b.fontes_oficiais ?? b.parametros_marca?.fontes_oficiais ?? [];
  imprimir(classificarCarga(doArquivo, (b.brand_pautas ?? []).map(paraPauta), fontes), `retrato \`${bancoArquivo}\``, fontes);
  process.exit(0);
}

const dono = process.env.VIRAL_RADAR_USER_ID?.trim() || null;
if (!process.env.DATABASE_URL || (aplicar && !dono)) {
  console.error("defina DATABASE_URL (e VIRAL_RADAR_USER_ID no --aplicar) no ambiente (ou use --banco-arquivo no --simular)");
  process.exit(1);
}
const require = createRequire(join(aqui, "..", "package.json"));
const postgres = require("postgres");
const sql = postgres(process.env.DATABASE_URL, { prepare: false, max: 1 });

async function lerBanco(tx) {
  const pautas = (await tx`SELECT id, linha, formatos, molde, gancho, semente_tipo, semente_url, fontes, ferramenta, texto_threads, fecho, status FROM brand_pautas`).map(paraPauta);
  // a lista de domínios vem do parametros_marca da conta Instagram do dono; sem o
  // id do dono (só no --simular), da única conta Instagram ativa com parametros_marca
  const contas = dono
    ? await tx`SELECT parametros_marca->'fontes_oficiais' AS f FROM social_accounts
        WHERE user_id = ${dono} AND platform = 'instagram' AND is_active = true LIMIT 1`
    : await tx`SELECT parametros_marca->'fontes_oficiais' AS f FROM social_accounts
        WHERE parametros_marca IS NOT NULL AND platform = 'instagram' AND is_active = true LIMIT 2`;
  if (contas.length !== 1) throw new Error(`esperava 1 conta Instagram com parametros_marca, achei ${contas.length}`);
  return { pautas, fontes: Array.isArray(contas[0].f) ? contas[0].f : [] };
}

try {
  if (simular) {
    // SÓ LEITURA: o Postgres recusa INSERT/UPDATE/DELETE nesta transação.
    const { pautas, fontes } = await sql.begin("read only", (tx) => lerBanco(tx));
    imprimir(classificarCarga(doArquivo, pautas, fontes), `brand_pautas em produção, transação só de leitura (${pautas.length} pautas lidas)`, fontes);
  } else {
    const gravadas = await sql.begin(async (tx) => {
      const { pautas, fontes } = await lerBanco(tx);
      const res = classificarCarga(doArquivo, pautas, fontes);
      imprimir(res, `brand_pautas em produção (${pautas.length} pautas antes da carga)`, fontes);
      const ids = [];
      for (const p of aGravar(res, doArquivo)) {
        const r = await tx`INSERT INTO brand_pautas (id, linha, formatos, molde, gancho, semente_tipo, semente_url, fontes, ferramenta, texto_threads, fecho, status)
          VALUES (${p.id}, ${p.linha}, ${tx.json(p.formatos)}, ${p.molde}, ${p.gancho}, ${p.sementeTipo}, ${p.sementeUrl},
                  ${tx.json(p.fontes)}, ${p.ferramenta}, ${p.textoThreads}, ${p.fecho}, ${p.status})
          ON CONFLICT (id) DO NOTHING RETURNING id`;
        if (r.length) ids.push(p.id);
      }
      return ids;
    });
    console.log(`gravadas: ${gravadas.length} (${gravadas.join(", ") || "nenhuma"})`);
  }
} finally {
  await sql.end();
}
