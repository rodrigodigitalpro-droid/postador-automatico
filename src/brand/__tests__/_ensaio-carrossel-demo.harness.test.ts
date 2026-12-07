// P-0009/T-04 — ENSAIO da etapa 2 (Playbook §8.18.5 e §8.18.8), FORA da produção.
//
// Roda o fluxo real do carrossel Demo (página oficial no Chrome local, 1
// chamada ao Gemini com a chave LOCAL e no máximo 1 reescrita, recortes
// reais dos trechos, render 4:5, conferência da imagem e legenda) e grava o
// que o ensaio gravaria em `ensaio_produtor` num arquivo, na pasta de mídia do
// cofre. Sem banco (0 tokens e 0 clientes por construção), sem a Meta, sem o
// R2. Não roda no `npm test` (é *.harness.test.ts):
//
//   npx vitest run --config vitest.harness.config.ts src/brand/__tests__/_ensaio-carrossel-demo.harness.test.ts
//
// Variáveis: ENSAIO_RODADA (1 ou 2), ENSAIO_DIR_SLIDES (os JPEG), ENSAIO_DIR_MIDIA
// (capturas, recortes, json e relatórios), GEMINI_API_KEY (lida do .env do
// repositório principal se faltar), ENSAIO_PAUTAS (opcional, ex. "BP-04,BP-05").
import { it } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PARAMETROS_MARCA_INICIAIS, lerParametrosMarca } from "../parametros-marca.js";
import { PAUTAS_CARROSSEL_ETAPA_2 } from "../pautas.js";
import { montarCarrosselDemo } from "../produtor-carrossel.js";
import { capturarPagina, capturarRecortes, LARGURA_DO_RECORTE } from "../../media/page-capture.js";
import { renderizarCarrossel, AREA_SEGURA, AVATAR_DO_CHIP, type ElementoRelatorio } from "../../media/brand-carousel.js";
import { geradorGemini } from "../redacao.js";
import { regraDaFerramenta } from "../ferramentas.js";

function chaveLocal(): string | undefined {
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY;
  const env = "C:/Users/Rodrigo Felix/Desktop/postador-automatico/.env";
  if (!existsSync(env)) return undefined;
  const linha = readFileSync(env, "utf8").split(/\r?\n/).find((l) => l.startsWith("GEMINI_API_KEY="));
  return linha?.slice("GEMINI_API_KEY=".length).trim().replace(/^["']|["']$/g, "") || undefined;
}

function naArea(e: ElementoRelatorio): boolean {
  return e.x0 >= AREA_SEGURA.x0 - 2 && e.x1 <= AREA_SEGURA.x1 + 2 && e.y0 >= AREA_SEGURA.y0 - 2 && e.y1 <= AREA_SEGURA.y1 + 2;
}

it(
  "ensaio carrossel Demo: 1 carrossel por pauta (BP-04, BP-05, BP-07)",
  async () => {
    const rodada = Number(process.env.ENSAIO_RODADA ?? "1");
    const dirSlides = process.env.ENSAIO_DIR_SLIDES!;
    const dirMidia = process.env.ENSAIO_DIR_MIDIA!;
    if (!dirSlides || !dirMidia) throw new Error("defina ENSAIO_DIR_SLIDES e ENSAIO_DIR_MIDIA");
    await mkdir(dirSlides, { recursive: true });
    await mkdir(dirMidia, { recursive: true });
    const bloco = JSON.parse(JSON.stringify(PARAMETROS_MARCA_INICIAIS));
    bloco.produtor.carrossel.demo = "ensaio";
    const params = lerParametrosMarca(bloco).params!;
    const avatarPng = await readFile(AVATAR_DO_CHIP);
    const filtro = (process.env.ENSAIO_PAUTAS ?? "BP-04,BP-05,BP-07").split(",").map((s) => s.trim()).filter(Boolean);
    const pautas = PAUTAS_CARROSSEL_ETAPA_2.filter((p) => filtro.includes(p.id));
    // a reserva da troca de pauta (volta 2): as pautas de carrossel fora do filtro,
    // marcadas como já usadas para o robô tentar a da vez primeiro
    const reservas = PAUTAS_CARROSSEL_ETAPA_2.filter((p) => !filtro.includes(p.id)).map((p) => ({ ...p, usadaEm: new Date("2026-11-30T12:00:00Z") }));
    // pedido do dono (06/12): o modelo da escrita lado a lado (ENSAIO_MODELOS="a,b");
    // com 2 modelos, sem modelo reserva, para saber quem escreveu cada texto
    const modelos = (process.env.ENSAIO_MODELOS ?? "").split(",").map((m) => m.trim()).filter(Boolean);
    const lista = modelos.length ? modelos : [""];
    const comparacao: string[] = ["| modelo | vaga | pauta que saiu | saiu? | chamadas ao Gemini | reescritas | o que pediu reescrita / bloqueou | marcas [HIPÓTESE] | trocas |", "|---|---|---|---|---|---|---|---|---|"];
    for (const modelo of lista) {
    const sufixo = modelo ? `-${modelo}` : "";
    // T-05: ENSAIO_COTA_ESGOTADA="gemini-4-hydrogen" simula a cota DIÁRIA esgotada
    // desse modelo (o 429 com QuotaFailure PerDay, sem chamar a rede), para ver a
    // reserva escrevendo como na produção
    const esgotados = (process.env.ENSAIO_COTA_ESGOTADA ?? "").split(",").map((m) => m.trim()).filter(Boolean);
    const gerar = geradorGemini(chaveLocal(), {
      modelo: modelo || undefined,
      reserva: modelos.length > 1 ? null : undefined,
      antesDaChamada: (m) => {
        if (!esgotados.includes(m)) return;
        const e = new Error(`[429 Too Many Requests] ensaio: cota diária de ${m} simulada como esgotada`) as Error & { status: number; errorDetails: unknown[] };
        e.status = 429;
        e.errorDetails = [{ "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier" }] }];
        throw e;
      },
    });
    const usadas: string[] = [];
    const linhas: Record<string, unknown>[] = [];

    for (const pauta of pautas) {
      const inicio = Date.now();
      const peca = await montarCarrosselDemo({
        params,
        pautas: [pauta, ...reservas],
        excluir: usadas,
        deps: {
          capturar: (url, p) =>
            capturarPagina(url, {
              fontesOficiais: params.fontes_oficiais,
              destino: { tipo: "pasta", caminho: dirMidia },
              nomeArquivo: `rodada${rodada}${sufixo}-${p.id}-pagina.png`,
              // a mesma largura dos recortes: o Gemini só lê o que o recorte consegue mostrar
              larguraCss: LARGURA_DO_RECORTE,
              // volta 3: o cartão de cada plano (a cobrança ao lado do preço e os avisos)
              planos: regraDaFerramenta(p.ferramenta).planos,
            }),
          recortar: (url, trechos, p, v) =>
            capturarRecortes(url, trechos, {
              fontesOficiais: params.fontes_oficiais,
              destino: { tipo: "pasta", caminho: dirMidia },
              prefixoArquivo: `rodada${rodada}${sufixo}-${p.id}-v${v}-recorte`,
              planos: regraDaFerramenta(p.ferramenta).planos,
            }),
          renderizar: (slides, p, v) =>
            renderizarCarrossel(slides, {
              avatarPng,
              destino: { tipo: "pasta", caminho: dirSlides },
              prefixoArquivo: `rodada${rodada}${sufixo}-${p.id}-v${v}`,
            }),
          gerar,
        },
      });
      const duracaoMs = Date.now() - inicio;
      if (peca.pauta && !peca.bloqueado) usadas.push(peca.pauta.id);
      const motivosReescrita = (peca.respostas.length > 1 ? [peca.conferenciaTexto?.remonta ?? [], peca.conferenciaImagem?.bloqueia ?? []].flat() : []).concat(peca.bloqueado && peca.motivo ? [peca.motivo] : []);
      comparacao.push(`| ${modelo || "(padrão)"} | ${pauta.id} | ${peca.pauta?.id ?? "-"} | ${peca.bloqueado ? "não" : peca.marcado ? "sim, marcado" : "sim"} | ${peca.geminiChamadas} | ${Math.max(0, peca.geminiChamadas - peca.tentativas.length)} | ${motivosReescrita.join("; ").replace(/\|/g, "/").slice(0, 300) || "-"} | ${(peca.conferenciaImagem?.hipotese ?? []).length} | ${peca.trocas.join("; ").replace(/\|/g, "/").slice(0, 160) || "-"} |`);
      const linha = {
        modelo: modelo || "(padrão)",
        socialAccountId: "ensaio-dono",
        etapa: 2,
        rede: "instagram",
        formato: "carrossel",
        linha: "demo",
        molde: "capa com prova",
        pautaId: peca.pauta?.id ?? null,
        vagaData: process.env.ENSAIO_DATA ?? new Date().toISOString().slice(0, 10),
        texto: peca.redacao,
        legenda: peca.legenda,
        slides: peca.slides.map((s) => ({ ...s })),
        mediaCaminhos: peca.relatorios.map((r) => r.arquivo),
        marcas: {
          brand_line: "demo",
          seed_type: peca.pauta?.sementeTipo ?? null,
          seed_url: peca.pauta?.sementeUrl ?? null,
          source_url: peca.urlFonte,
          ferramenta: peca.pauta?.ferramenta ?? null,
          fase_video: "sem_avatar",
          has_ai_avatar: false,
          commercial: "nenhum",
          origem: "produtor",
          captura: peca.captura,
          marcas_imagem: { relatorio: peca.relatorios, n_slides: peca.slides.length, sem_captura: peca.semCaptura },
        },
        conferencia: { texto: peca.conferenciaTexto, imagem: peca.conferenciaImagem, tentativas: peca.tentativas, marcado: peca.marcado },
        respostasGemini: peca.respostas,
        modelosQueEscreveram: peca.modelos ?? [],
        cotaSimuladaEsgotada: esgotados,
        trocas: peca.trocas,
        bloqueado: peca.bloqueado,
        motivo: peca.motivo,
        geminiChamadas: peca.geminiChamadas,
        duracaoMs,
      };
      linhas.push(linha);

      // o relatório por elemento, legível (caixa, fonte, tamanho, área segura, captura_url e captura_em)
      const md: string[] = [
        `# ${peca.pauta?.id} · rodada ${rodada} · carrossel Demo (ensaio)`,
        "",
        `- vaga começou pela ${pauta.id}; pautas tentadas: ${peca.tentativas.join(" → ")}`,
        ...peca.trocas.map((t) => `- troca de pauta: ${t}`),
        `- bloqueado: ${peca.bloqueado} · marcado: ${peca.marcado} · motivo: ${peca.motivo ?? "-"}`,
        `- fonte: ${peca.urlFonte} · página lida em ${peca.captura?.capturaEm ?? "-"}`,
        `- chamadas ao Gemini: ${peca.geminiChamadas} · duração: ${Math.round(duracaoMs / 1000)} s`,
        `- modelo que escreveu cada chamada (T-05): ${(peca.modelos ?? []).join(" → ") || "-"} · cota simulada esgotada: ${esgotados.join(", ") || "nenhuma"}`,
        `- cartões de plano lidos (volta 3): ${JSON.stringify(peca.captura?.cartoes ?? [])}`,
        `- limite_trecho: ${peca.redacao?.limiteTrecho ?? "-"}`,
        `- conferência do texto: ${JSON.stringify(peca.conferenciaTexto)}`,
        `- conferência da imagem: ${JSON.stringify(peca.conferenciaImagem)}`,
        "",
        "## Legenda",
        "",
        "```",
        peca.legenda ?? "(sem legenda)",
        "```",
        "",
      ];
      for (const r of peca.relatorios) {
        md.push(`## Slide ${r.indice} · ${r.layout} · ${r.arquivo}`, "");
        md.push(`fontes carregadas: ${r.fontesCarregadas.join(", ")} · cor fora do lugar: Claro ${r.corForaDoLugar.claro} px, Âmbar ${r.corForaDoLugar.ambar} px`, "");
        md.push("| elemento | caixa (x0,y0 a x1,y1) | fonte | peso | tamanho | área segura | captura_url | captura_em | plano / texto partido / sublinhado | texto |");
        md.push("|---|---|---|---|---|---|---|---|---|---|");
        for (const e of r.elementos) {
          if (["chip-avatar"].includes(e.k)) continue;
          md.push(
            `| ${e.k} | ${e.x0},${e.y0} a ${e.x1},${e.y1} | ${e.fonte.split(",")[0]} | ${e.peso}${e.estilo === "italic" ? " itálico" : ""} | ${e.tamanhoPx} px | ${naArea(e) ? "sim" : "NÃO"} | ${e.capturaUrl ?? ""} | ${e.capturaEm ?? ""} | ${e.k === "cartao" ? `plano ${e.plano ?? "-"} · partido ${e.textoPartido ?? "-"}` : e.k === "sublinhado" && e.alvo ? `desvio ${Math.max(Math.abs(e.x0 - e.alvo[0]), Math.abs(e.x1 - e.alvo[2]), Math.abs(e.y0 - e.alvo[1])).toFixed(1)} px` : ""} | ${e.texto.replace(/\n/g, " / ").replace(/\|/g, "/").slice(0, 90)} |`
          );
        }
        md.push("");
      }
      await writeFile(join(dirMidia, `rodada${rodada}${sufixo}-${peca.pauta?.id}-relatorio.md`), md.join("\n"));
      console.log(`\n=== rodada ${rodada} · vaga ${pauta.id} → ${peca.tentativas.join(" → ")} · ${peca.pauta?.id} · bloqueado=${peca.bloqueado} · marcado=${peca.marcado} · modelos=${(peca.modelos ?? []).join(">")} · ${peca.motivo ?? "ok"}`);
    }
    await writeFile(join(dirMidia, `rodada${rodada}${sufixo}-ensaio_produtor-carrossel.json`), JSON.stringify(linhas, null, 2));
    }
    if (modelos.length > 1) await writeFile(join(dirMidia, `rodada${rodada}-comparacao-modelos.md`), comparacao.join("\n") + "\n");
  },
  1_200_000
);
