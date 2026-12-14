// P-0009/T-21 — ENSAIO do Threads "Por trás do robô" (BP-18 a BP-20), FORA da
// produção (Playbook §8.18.5). Fluxo real do produtor: pauta do dia, fatos do
// robô, 1 chamada ao Gemini com a chave LOCAL (no máximo 1 reescrita),
// legenda e conferência. Sem banco (a contagem do BP-18 fica nula: o texto sai
// sem número), sem a Meta, sem o R2. Grava em arquivo, na pasta de mídia.
//
//   npx vitest run --config vitest.harness.config.ts src/brand/__tests__/_ensaio-threads-por-tras.harness.test.ts
//
// Variáveis: ENSAIO_RODADA (1 ou 2), ENSAIO_DIR_TEXTO, ENSAIO_DIR_MIDIA,
// GEMINI_API_KEY (lida do .env do repositório principal se faltar). Na rodada 2,
// os textos da rodada 1 entram como "anteriores" do quase-clone (RB49), como
// na produção, onde a mesma pauta volta em 1 ou 2 semanas.
import { it } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PARAMETROS_MARCA_INICIAIS, lerParametrosMarca, type Dia } from "../parametros-marca.js";
import { PAUTAS_POR_TRAS_ROBO, DIAS_DA_PAUTA, montarThreadsPorTras } from "../produtor-por-tras.js";
import { gravarPecaThreads, type LinhaEnsaio, type ProdutorStore } from "../gravar-post.js";
import { geradorGemini } from "../redacao.js";
import { stripSystemAppends } from "../../publish/strip-system-appends.js";
import { detectCtaViolationsInText } from "../../generation/quality-gate.js";
import { findNearClonedWinner } from "../../intelligence/threads-performance.js";

function chaveLocal(): string | undefined {
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY;
  const env = "C:/Users/Rodrigo Felix/Desktop/postador-automatico/.env";
  if (!existsSync(env)) return undefined;
  const linha = readFileSync(env, "utf8").split(/\r?\n/).find((l) => l.startsWith("GEMINI_API_KEY="));
  return linha?.slice("GEMINI_API_KEY=".length).trim().replace(/^["']|["']$/g, "") || undefined;
}

it(
  "ensaio Threads Por trás do robô: 1 texto por pauta (BP-18, BP-19, BP-20)",
  async () => {
    const rodada = Number(process.env.ENSAIO_RODADA ?? "1");
    const dirTexto = process.env.ENSAIO_DIR_TEXTO!;
    const dirMidia = process.env.ENSAIO_DIR_MIDIA!;
    if (!dirTexto || !dirMidia) throw new Error("defina ENSAIO_DIR_TEXTO e ENSAIO_DIR_MIDIA");
    await mkdir(dirTexto, { recursive: true });
    await mkdir(dirMidia, { recursive: true });

    const bloco = JSON.parse(JSON.stringify(PARAMETROS_MARCA_INICIAIS));
    bloco.produtor.threads_texto.por_tras_robo = "ensaio";
    const params = lerParametrosMarca(bloco).params!;
    const linhas: LinhaEnsaio[] = [];
    const store: ProdutorStore = {
      async gravarEnsaio(l) { linhas.push(l); },
      async reservarVaga() { throw new Error("o ensaio nunca reserva vaga"); },
      async gravarPublicacao() { throw new Error("o ensaio nunca grava publicação"); },
      async marcarVaga() { throw new Error("o ensaio nunca marca vaga"); },
      async marcarPautaUsada() { throw new Error("o ensaio nunca gasta a pauta"); },
    };
    const anteriores: string[] = [];
    const anteriorJson = join(dirMidia, "rodada1-ensaio_produtor.json");
    if (rodada > 1 && existsSync(anteriorJson)) {
      for (const l of JSON.parse(readFileSync(anteriorJson, "utf8")) as LinhaEnsaio[]) if (l.texto) anteriores.push(l.texto);
    }
    const gerar = geradorGemini(chaveLocal());
    const dataBrt = process.env.ENSAIO_DATA ?? new Date().toISOString().slice(0, 10);

    for (const pauta of PAUTAS_POR_TRAS_ROBO) {
      const inicio = Date.now();
      const dia = (DIAS_DA_PAUTA[pauta.id]?.[0] ?? "qua") as Dia;
      const peca = await montarThreadsPorTras({
        params,
        pautas: [pauta],
        dia,
        contagemAvisados: null, // sem banco no ensaio: o BP-18 sai sem número
        respostaPropria: false,
        gerar,
        anteriores,
        quaseClone: (t, ant) => findNearClonedWinner(t, [...ant]),
      });
      await gravarPecaThreads({
        peca,
        modo: "ensaio",
        store,
        conta: { socialAccountId: "ensaio-dono", userId: "ensaio-dono", autoPublishMode: "auto" },
        vaga: { rede: "threads", formato: "threads_texto", linha: "por_tras_robo", vaga: "por_tras_robo", hora: "08:00", modo: "ensaio" },
        dataBrt,
        scheduledFor: new Date(),
        duracaoMs: Date.now() - inicio,
      });
      // como na produção: o texto que sairia entra nos "anteriores" da linha
      // (o fecho repetido e o quase-clone olham os textos que já saíram)
      if (!peca.bloqueado && peca.principal) anteriores.unshift(peca.principal);
    }

    await writeFile(join(dirMidia, `rodada${rodada}-ensaio_produtor.json`), JSON.stringify(linhas, null, 2));
    for (const l of linhas) {
      const md = [
        `# ${l.pautaId} · rodada ${rodada} · Threads Por trás do robô (ensaio)`,
        "",
        `- linha: ${l.linha} · molde: ${l.molde ?? "-"} · semente: ${(l.marcas as Record<string, unknown>).seed_type}`,
        `- backstop M-73 na publicação: ${l.legenda ? JSON.stringify(detectCtaViolationsInText(stripSystemAppends(l.legenda))) : "-"}`,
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
      console.log(`\n=== rodada ${rodada} · ${l.pautaId} · bloqueado=${l.bloqueado} · ${l.motivo ?? "ok"} · gemini=${l.geminiChamadas}\n${l.legenda ?? "(sem texto)"}\n--- conferência: ${JSON.stringify(l.conferencia)}`);
    }
  },
  600_000
);
