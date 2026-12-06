// P-0009/T-02 — ENSAIO da etapa 1 (Playbook §8.18.5 e §8.18.7), FORA da produção.
//
// Roda o fluxo real do produtor (captura da página oficial no Chrome local,
// 1 chamada ao Gemini com a chave LOCAL, legenda, conferência) e grava o que o
// ensaio gravaria em `ensaio_produtor` num arquivo, na pasta de mídia do cofre.
// Sem banco (nenhuma conexão: 0 tokens e 0 clientes por construção), sem a
// Meta, sem o R2. Não roda no `npm test` (é *.harness.test.ts):
//
//   npx vitest run --config vitest.harness.config.ts src/brand/__tests__/_ensaio-threads-demo.harness.test.ts
//
// Variáveis: ENSAIO_RODADA (1 ou 2), ENSAIO_DIR_TEXTO e ENSAIO_DIR_MIDIA (pastas
// de saída), GEMINI_API_KEY (lida do .env do repositório principal se faltar).
import { it } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PARAMETROS_MARCA_INICIAIS, lerParametrosMarca } from "../parametros-marca.js";
import { PAUTAS_ETAPA_1 } from "../pautas.js";
import { montarThreadsDemo } from "../produtor-threads.js";
import { gravarPecaThreads, type LinhaEnsaio, type ProdutorStore } from "../gravar-post.js";
import { capturarPagina } from "../../media/page-capture.js";
import { geradorGemini } from "../redacao.js";
import { stripSystemAppends } from "../../publish/strip-system-appends.js";
import { detectCtaViolationsInText } from "../../generation/quality-gate.js";

function chaveLocal(): string | undefined {
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY;
  const env = "C:/Users/Rodrigo Felix/Desktop/postador-automatico/.env";
  if (!existsSync(env)) return undefined;
  const linha = readFileSync(env, "utf8").split(/\r?\n/).find((l) => l.startsWith("GEMINI_API_KEY="));
  return linha?.slice("GEMINI_API_KEY=".length).trim().replace(/^["']|["']$/g, "") || undefined;
}

it(
  "ensaio Threads Demo: 1 texto por pauta da carga (BP-01, BP-03 a BP-07 e BP-21)",
  async () => {
    const rodada = Number(process.env.ENSAIO_RODADA ?? "1");
    const dirTexto = process.env.ENSAIO_DIR_TEXTO!;
    const dirMidia = process.env.ENSAIO_DIR_MIDIA!;
    if (!dirTexto || !dirMidia) throw new Error("defina ENSAIO_DIR_TEXTO e ENSAIO_DIR_MIDIA");
    await mkdir(dirTexto, { recursive: true });
    await mkdir(dirMidia, { recursive: true });

    const bloco = JSON.parse(JSON.stringify(PARAMETROS_MARCA_INICIAIS));
    bloco.produtor.threads_texto.demo = "ensaio";
    const params = lerParametrosMarca(bloco).params!;
    const linhas: LinhaEnsaio[] = [];
    const store: ProdutorStore = {
      async gravarEnsaio(l) { linhas.push(l); },
      async reservarVaga() { throw new Error("o ensaio nunca reserva vaga"); },
      async gravarPublicacao() { throw new Error("o ensaio nunca grava publicação"); },
      async marcarVaga() { throw new Error("o ensaio nunca marca vaga"); },
      async marcarPautaUsada() { throw new Error("o ensaio nunca gasta a pauta"); },
    };
    const gerar = geradorGemini(chaveLocal());
    const dataBrt = process.env.ENSAIO_DATA ?? new Date().toISOString().slice(0, 10);

    for (const pauta of PAUTAS_ETAPA_1) {
      const inicio = Date.now();
      const peca = await montarThreadsDemo({
        params,
        pautas: [pauta],
        respostaPropria: false,
        capturar: (url, p) =>
          capturarPagina(url, {
            fontesOficiais: params.fontes_oficiais,
            destino: { tipo: "pasta", caminho: dirMidia },
            nomeArquivo: `rodada${rodada}-${p.id}.png`,
          }),
        gerar,
      });
      await gravarPecaThreads({
        peca,
        modo: "ensaio",
        store,
        conta: { socialAccountId: "ensaio-dono", userId: "ensaio-dono", autoPublishMode: "auto" },
        vaga: { rede: "threads", formato: "threads_texto", linha: "demo", vaga: "demo", hora: "08:00", modo: "ensaio" },
        dataBrt,
        scheduledFor: new Date(),
        duracaoMs: Date.now() - inicio,
      });
    }

    await writeFile(join(dirMidia, `rodada${rodada}-ensaio_produtor.json`), JSON.stringify(linhas, null, 2));
    for (const l of linhas) {
      const md = [
        `# ${l.pautaId} · rodada ${rodada} · Threads Demo (ensaio)`,
        "",
        `- linha: ${l.linha} · molde: ${l.molde ?? "-"} · semente: ${(l.marcas as Record<string, unknown>).seed_type} ${(l.marcas as Record<string, unknown>).seed_url}`,
        `- ferramenta: ${PAUTAS_ETAPA_1.find((p) => p.id === l.pautaId)?.ferramenta ?? "-"}`,
        `- fonte_url (primária): ${(l.marcas as Record<string, unknown>).source_url}`,
        `- backstop M-73 na publicação: ${l.legenda ? JSON.stringify(detectCtaViolationsInText(stripSystemAppends(l.legenda))) : "-"}`,
        `- captura: ${JSON.stringify((l.marcas as Record<string, unknown>).captura)}`,
        `- bloqueado: ${l.bloqueado} · motivo: ${l.motivo ?? "-"}`,
        `- conferência: ${JSON.stringify(l.conferencia)}`,
        `- chamadas ao Gemini: ${l.geminiChamadas} · duração: ${Math.round(l.duracaoMs / 1000)} s`,
        "",
        "## Texto principal (como sairia no Threads)",
        "",
        "```",
        l.legenda ?? "(nenhum texto: a peça não saiu)",
        "```",
        "",
      ].join("\n");
      await writeFile(join(dirTexto, `rodada${rodada}-${l.pautaId}.md`), md);
      console.log(`\n=== rodada ${rodada} · ${l.pautaId} · bloqueado=${l.bloqueado} · ${l.motivo ?? "ok"}\n${l.legenda ?? "(sem texto)"}`);
    }
  },
  600_000
);
