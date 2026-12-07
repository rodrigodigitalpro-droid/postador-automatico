// P-0009/T-05 — ENSAIO da faixa colorida no recorte (volta 4 do Revisor, BP-03),
// FORA da produção: só o Chrome local lendo a página de preços do Submagic e
// recortando os trechos do 1º L3 da volta 4. Sem Gemini, sem banco, sem R2.
//
//   ENSAIO_DIR_MIDIA=<pasta> npx vitest run --config vitest.harness.config.ts src/brand/__tests__/_ensaio-faixa-recorte.harness.test.ts
import { it } from "vitest";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { capturarRecortes } from "../../media/page-capture.js";
import { PARAMETROS_MARCA_INICIAIS, lerParametrosMarca } from "../parametros-marca.js";
import { regraDaFerramenta } from "../ferramentas.js";

it(
  "ensaio da faixa: os recortes do Submagic com a regra nova",
  async () => {
    const dir = process.env.ENSAIO_DIR_MIDIA!;
    if (!dir) throw new Error("defina ENSAIO_DIR_MIDIA");
    const params = lerParametrosMarca(JSON.parse(JSON.stringify(PARAMETROS_MARCA_INICIAIS))).params!;
    const trechos = (process.env.ENSAIO_TRECHOS ?? "Pro caption templates|AI Clean audio|120 credits / month").split("|");
    const r = await capturarRecortes("https://www.submagic.co/pricing", trechos, {
      fontesOficiais: params.fontes_oficiais,
      destino: { tipo: "pasta", caminho: dir },
      prefixoArquivo: "faixa-BP-03-recorte",
      planos: regraDaFerramenta("Submagic").planos,
    });
    const linhas = r.ok
      ? r.recortes.map((x) => (x.ok ? `- "${x.recorte.trecho}": ${x.recorte.arquivo} · plano ${x.recorte.contexto?.plano ?? "-"} · faixa cortada: ${x.recorte.faixaCortada} · texto partido: ${x.recorte.textoPartido}` : `- "${x.trecho}": falhou (${x.motivo})`))
      : [`- falhou: ${r.motivo}`];
    await writeFile(join(dir, "faixa-BP-03-relatorio.md"), ["# Ensaio da faixa (T-05)", "", ...linhas, ""].join("\n"));
    console.log(linhas.join("\n"));
  },
  300_000
);
