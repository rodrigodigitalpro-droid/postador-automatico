// P-0009/T-25 — FASE IMEDIATA DA GRADE v1.3 (Playbook §3.0.4 e §8.10 v1.3):
// a carga das 16 pautas da P-0011 + os ajustes de pauta da semana + o bloco
// v1.3 no parametros_marca da conta Instagram do dono, com histórico.
// PRONTO, NÃO APLICADO. O --aplicar é ato do dono.
//
//   npx vite-node scripts/p0009-t25-grade.ts -- --conferir
//       SÓ LEITURA (transação READ ONLY: o Postgres recusa qualquer escrita).
//       Mostra: o leitor aceita o parametros_marca de depois? a carga (nova,
//       já existe...), os ajustes de pauta, e a SIMULAÇÃO de 15 a 21/12 com o
//       histórico REAL dos posts do produtor (14 dias) e as pautas de depois.
//   npx vite-node scripts/p0009-t25-grade.ts -- --aplicar --confirmo "grade v1.3 aprovada pelo dono"
//       Numa transação: grava as pautas novas (ON CONFLICT DO NOTHING), acrescenta
//       formatos (nunca tira), muda o status de BP-07, BP-37 e BP-38 para pausada,
//       grava o parametros_marca de depois e 1 linha em parametros_marca_historico
//       com o ANTES inteiro (chave "grade_v1_3").
//   npx vite-node scripts/p0009-t25-grade.ts -- --ativar BP-38 --confirmo "grade v1.3 aprovada pelo dono"
//       Volta 1 pauta para `ativa` (o BP-38 volta em 22/12; o BP-37 com o ajuste do Revisor).
//   npx vite-node scripts/p0009-t25-grade.ts -- --desfazer --confirmo "grade v1.3 aprovada pelo dono"
//       Volta o parametros_marca ao ANTES da última linha "grade_v1_3" do histórico
//       (e grava a volta no histórico). As pautas ficam (lei 5); para tirá-las do
//       robô, status = 'pausada'.
//
// Lê DATABASE_URL e VIRAL_RADAR_USER_ID do ambiente (nunca imprime).
import { readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
// @ts-ignore — módulo .mjs sem tipos
import { classificarCarga, aGravar, tabelaMarkdown } from "./lib/carga-pautas.mjs";
import { lerParametrosMarca } from "../src/brand/parametros-marca.js";
import { AJUSTES_DE_PAUTAS, ajustarPautas, aplicarGradeV13, simularSemana, tabelaDaSimulacao } from "../src/brand/grade-v13.js";
import { historicoDaRede, type LinhaDoHistorico } from "../src/brand/trava-pauta.js";
import type { Pauta, UsoNaRede } from "../src/brand/pautas.js";

const FRASE = "grade v1.3 aprovada pelo dono";
const DATAS = ["2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20", "2026-12-21"];
const aqui = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const val = (k: string) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : null;
};
const modo = args.includes("--aplicar") ? "aplicar" : args.includes("--desfazer") ? "desfazer" : val("--ativar") ? "ativar" : args.includes("--conferir") ? "conferir" : null;
if (!modo) {
  console.error("uso: --conferir | --aplicar | --ativar <BP-xx> | --desfazer (os 3 últimos com --confirmo)");
  process.exit(1);
}
if (modo !== "conferir" && val("--confirmo") !== FRASE) {
  console.error(`--${modo} é ato do dono: passe --confirmo "${FRASE}"`);
  process.exit(1);
}
const dono = process.env.VIRAL_RADAR_USER_ID?.trim();
if (!process.env.DATABASE_URL || !dono) {
  console.error("defina DATABASE_URL e VIRAL_RADAR_USER_ID no ambiente");
  process.exit(1);
}
const dados = JSON.parse(readFileSync(join(aqui, "dados", "pautas-2026-12-07.json"), "utf8"));
const doArquivo = ajustarPautas(dados.brand_pautas as Array<{ id: string; formatos: string[]; status: string }>);
const require = createRequire(join(aqui, "..", "package.json"));
const postgres = require("postgres");
const sql = postgres(process.env.DATABASE_URL, { prepare: false, max: 1 });

function paraPauta(r: any): Pauta {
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
    usadaEm: r.usada_em ? new Date(r.usada_em) : null,
  };
}

async function ler(tx: any) {
  const contas = await tx`SELECT id, parametros_marca FROM social_accounts
    WHERE user_id = ${dono} AND platform = 'instagram' AND is_active = true`;
  if (contas.length !== 1) throw new Error(`esperava 1 conta Instagram ativa do dono, achei ${contas.length}`);
  const conta = contas[0];
  if (!conta.parametros_marca) throw new Error("parametros_marca vazio: os deploys 1 e 2 não foram aplicados");
  const pautas = (await tx`SELECT id, linha, formatos, molde, gancho, semente_tipo, semente_url, fontes, ferramenta,
      texto_threads, fecho, status, usada_em FROM brand_pautas`).map(paraPauta);
  const hist: LinhaDoHistorico[] = (await tx`SELECT pauta_id, ferramenta, scheduled_for, created_at, target_platforms, format, status, revisao
      FROM publications WHERE social_account_id = ${conta.id} AND origem = 'produtor'
      AND created_at >= now() - interval '14 days'`).map((r: any) => ({
    pautaId: r.pauta_id,
    ferramenta: r.ferramenta,
    scheduledFor: r.scheduled_for ? new Date(r.scheduled_for) : null,
    createdAt: r.created_at ? new Date(r.created_at) : null,
    targetPlatforms: r.target_platforms,
    format: r.format,
    status: r.status,
    revisao: r.revisao,
  }));
  return { conta, pautas, hist };
}

/** As pautas como ficam depois do --aplicar (em memória). */
function pautasDepois(doBanco: Pauta[], novas: Array<Record<string, unknown>>): Pauta[] {
  const juntas = [...doBanco, ...novas.map((n) => paraPauta(n))];
  return ajustarPautas(juntas);
}

function relatorio(conta: any, pautas: Pauta[], hist: LinhaDoHistorico[]) {
  const depois = aplicarGradeV13(conta.parametros_marca);
  const leitura = lerParametrosMarca(depois);
  const fontes = (depois.fontes_oficiais as string[]) ?? [];
  const carga = classificarCarga(doArquivo, pautas, fontes);
  const novas = aGravar(carga, doArquivo);
  const pDepois = pautasDepois(pautas, novas);
  const historico: Record<string, UsoNaRede[]> = {};
  for (const rede of ["threads", "instagram"]) {
    historico[rede] = historicoDaRede(hist, rede, { mesma_pauta_mesma_rede_dias: 7, mesma_ferramenta_max_por_rede_7d: 2, mesma_ferramenta_intervalo_min_h: 48, escopo: "rede" }, new Date()).historico;
  }
  const md = [
    `# P-0009/T-25 · grade v1.3 · ${modo === "aplicar" ? "APLICAR" : "CONFERÊNCIA (nada gravado)"}`,
    "",
    `- quando: ${new Date().toISOString()}`,
    `- leitor no parametros_marca de depois: ${leitura.params ? "ACEITA" : `RECUSA (${leitura.motivo})`}`,
    ...leitura.avisos.map((a) => `  - aviso: ${a}`),
    `- produtor hoje: threads_texto.demo = ${conta.parametros_marca?.produtor?.threads_texto?.demo ?? "-"} · carrossel.demo = ${conta.parametros_marca?.produtor?.carrossel?.demo ?? "-"} (o script não muda o modo)`,
    `- fontes_oficiais de depois: ${fontes.join(", ")}`,
    "",
    "## Carga das 16 pautas (P-0011/T-05 e T-06)",
    "",
    tabelaMarkdown(carga),
    "",
    "## Ajustes de pauta (Playbook §3.0.4)",
    "",
    ...Object.entries(AJUSTES_DE_PAUTAS.formatos).map(([id, f]) => `- ${id}: + ${f.join(", ")}`),
    ...Object.entries(AJUSTES_DE_PAUTAS.status).map(([id, s]) => `- ${id}: ${s.status} (${s.motivo})`),
    "",
    "## Simulação 15–21/12 (histórico real de 14 dias; captura suposta ok)",
    "",
    leitura.params ? tabelaDaSimulacao(simularSemana({ params: leitura.params, pautas: pDepois, historico, datas: DATAS })) : "(o leitor recusou: sem simulação)",
    "",
  ].join("\n");
  return { md, depois, leitura, novas };
}

try {
  if (modo === "conferir") {
    const r = await sql.begin("read only", async (tx: any) => {
      const { conta, pautas, hist } = await ler(tx);
      return relatorio(conta, pautas, hist);
    });
    console.log(r.md);
    const saida = val("--saida");
    if (saida) writeFileSync(resolve(saida), r.md);
  } else if (modo === "aplicar") {
    await sql.begin(async (tx: any) => {
      const { conta, pautas, hist } = await ler(tx);
      const r = relatorio(conta, pautas, hist);
      console.log(r.md);
      if (!r.leitura.params) throw new Error(`o leitor recusa o parametros_marca de depois: ${r.leitura.motivo}`);
      const gravadas: string[] = [];
      for (const p of r.novas as any[]) {
        const x = await tx`INSERT INTO brand_pautas (id, linha, formatos, molde, gancho, semente_tipo, semente_url, fontes, ferramenta, texto_threads, fecho, status)
          VALUES (${p.id}, ${p.linha}, ${tx.json(p.formatos)}, ${p.molde ?? null}, ${p.gancho ?? null}, ${p.sementeTipo ?? null}, ${p.sementeUrl ?? null},
                  ${tx.json(p.fontes ?? [])}, ${p.ferramenta ?? null}, ${p.textoThreads ?? null}, ${p.fecho ?? null}, ${p.status})
          ON CONFLICT (id) DO NOTHING RETURNING id`;
        if (x.length) gravadas.push(p.id);
      }
      for (const [id, formatos] of Object.entries(AJUSTES_DE_PAUTAS.formatos)) {
        for (const f of formatos) {
          await tx`UPDATE brand_pautas SET formatos = formatos || ${tx.json([f])}::jsonb WHERE id = ${id} AND NOT (formatos ? ${f})`;
        }
      }
      for (const [id, s] of Object.entries(AJUSTES_DE_PAUTAS.status)) {
        await tx`UPDATE brand_pautas SET status = ${s.status} WHERE id = ${id}`;
      }
      await tx`UPDATE social_accounts SET parametros_marca = ${tx.json(r.depois)} WHERE id = ${conta.id}`;
      await tx`INSERT INTO parametros_marca_historico (id, social_account_id, chave, antes, depois, regra, numero, quem)
        VALUES (${randomUUID()}, ${conta.id}, 'grade_v1_3', ${tx.json(conta.parametros_marca)}, ${tx.json(r.depois)},
                'fase imediata da grade v1.3 (P-0009/T-25; Playbook §3.0.4 e §8.10 v1.3)', NULL, 'dono')`;
      console.log(`pautas gravadas: ${gravadas.length} (${gravadas.join(", ") || "nenhuma"}) · parametros_marca: grade v1.3 · histórico: grade_v1_3`);
    });
  } else if (modo === "ativar") {
    const id = val("--ativar")!;
    const r = await sql`UPDATE brand_pautas SET status = 'ativa' WHERE id = ${id} AND status = 'pausada' RETURNING id`;
    console.log(r.length ? `${id} ativa` : `${id}: nada mudou (não existe ou não estava pausada)`);
  } else {
    await sql.begin(async (tx: any) => {
      const { conta } = await ler(tx);
      const [h] = await tx`SELECT antes FROM parametros_marca_historico
        WHERE social_account_id = ${conta.id} AND chave = 'grade_v1_3' ORDER BY criado_em DESC LIMIT 1`;
      if (!h?.antes) throw new Error("não há linha grade_v1_3 no histórico");
      await tx`UPDATE social_accounts SET parametros_marca = ${tx.json(h.antes)} WHERE id = ${conta.id}`;
      await tx`INSERT INTO parametros_marca_historico (id, social_account_id, chave, antes, depois, regra, numero, quem)
        VALUES (${randomUUID()}, ${conta.id}, 'grade_v1_3_desfeita', ${tx.json(conta.parametros_marca)}, ${tx.json(h.antes)},
                'desfazer a grade v1.3 (P-0009/T-25)', NULL, 'dono')`;
      console.log("parametros_marca voltou ao de antes da grade v1.3");
    });
  }
} finally {
  await sql.end();
}
