// trigger/produtor-playbook.ts
//
// P-0009/T-02 — o PRODUTOR do Playbook de @inteligenciafelix (§8.18.6), etapa 1:
// Threads em texto da linha Demo (§8.18.7).
//
// `task` comum (NÃO schedules.task): zero relógio novo. Quem dispara é o gancho
// no começo do `enqueue-threads-text`. Só para a conta do dono, com o regime
// `playbook` e `parametros_marca` válido; o modo (ensaio ou publica) vem das
// duas travas da §8.18.5 (PRODUTOR_ENSAIO e produtor.threads_texto.demo).
//
// Captura: a página oficial no Chrome da máquina do Trigger.dev; em ensaio de
// produção, o print vai ao R2 sob o prefixo `ensaio/`. A Meta NUNCA é chamada
// aqui: quem publica é o publish-approved, só com a publicação gravada.
import { task, logger } from "@trigger.dev/sdk";
import { randomUUID } from "node:crypto";
import { and, desc, eq, gte, inArray, isNotNull } from "drizzle-orm";
import { travaEmVigor } from "../src/brand/parametros-marca.js";
import { historicoDaRede, pautaDaAgenda, pautasReservadas, porTrasLivre, type LinhaDoHistorico } from "../src/brand/trava-pauta.js";
import { db } from "../src/db/client.js";
import {
  brandPautas,
  ensaioProdutor,
  produtorVagas,
  publications,
  socialAccounts,
} from "../src/db/schema.js";
import { playbookRegimeFor, modoEfetivo } from "../src/orchestration/owner-regime.js";
import { montarThreadsDemo } from "../src/brand/produtor-threads.js";
import { gravarPecaCarrossel, gravarPecaThreads, type ProdutorStore } from "../src/brand/gravar-post.js";
import { montarCarrosselDemo } from "../src/brand/produtor-carrossel.js";
import { regraDaFerramenta } from "../src/brand/ferramentas.js";
import { AVATAR_DO_CHIP, renderizarCarrossel } from "../src/media/brand-carousel.js";
import { capturarRecortes, LARGURA_DO_RECORTE } from "../src/media/page-capture.js";
import { rotuloPorFerramenta } from "../src/publish/ai-label.js";
import { readFile } from "node:fs/promises";
import {
  LINHA_POR_TRAS,
  contarAvisadosSeguidos,
  escolherPautaPorTras,
  montarThreadsPorTras,
} from "../src/brand/produtor-por-tras.js";
import { diaDaSemana } from "../src/brand/vagas.js";
import type { VagaDoDia } from "../src/brand/vagas.js";
import type { Pauta } from "../src/brand/pautas.js";
import { capturarPagina } from "../src/media/page-capture.js";
import { geradorGemini } from "../src/brand/redacao.js";
import { uploadToR2 } from "../src/r2-client.js";
import { findNearClonedWinner } from "../src/intelligence/threads-performance.js";
import { envFlag } from "../src/config/env.js";

export interface ProdutorPayload {
  socialAccountId: string;
  vaga: VagaDoDia;
  dataBrt: string;
}

/** O store em produção (Drizzle). */
export const storeProdutor: ProdutorStore = {
  async gravarEnsaio(l) {
    await db.insert(ensaioProdutor).values({ id: randomUUID(), ...l });
  },
  async reservarVaga(v) {
    const rows = await db
      .insert(produtorVagas)
      .values({ id: randomUUID(), ...v, status: "montando" })
      .onConflictDoNothing()
      .returning({ id: produtorVagas.id });
    if (rows[0]) return rows[0].id;
    // etapa 2: a vaga já foi reservada pelo gancho (ou falhou e a guarda tenta
    // de novo) ⇒ toma a vaga num UPDATE só; montando ou pronta não se toma
    const tomada = await db
      .update(produtorVagas)
      .set({ status: "montando" })
      .where(
        and(
          eq(produtorVagas.socialAccountId, v.socialAccountId),
          eq(produtorVagas.rede, v.rede),
          eq(produtorVagas.dataBrt, v.dataBrt),
          eq(produtorVagas.vaga, v.vaga),
          inArray(produtorVagas.status, ["reservada", "falhou"])
        )
      )
      .returning({ id: produtorVagas.id });
    return tomada[0]?.id ?? null;
  },
  async gravarPublicacao(p) {
    const id = randomUUID();
    const seedType = typeof p.marcas.seed_type === "string" ? p.marcas.seed_type : null;
    const brandLine = p.marcas.brand_line === LINHA_POR_TRAS ? LINHA_POR_TRAS : "demo";
    await db.insert(publications).values({
      id,
      userId: p.userId,
      socialAccountId: p.socialAccountId,
      format: p.format ?? "text",
      caption: p.caption,
      hashtags: null,
      status: p.status,
      revisao: p.revisao,
      scheduledFor: p.scheduledFor,
      targetPlatforms: JSON.stringify(p.targetPlatforms ?? ["threads"]),
      mediaUrls: p.mediaUrls ? JSON.stringify(p.mediaUrls) : null,
      slides: p.slides ? JSON.stringify(p.slides) : null,
      marcasImagem: p.marcasImagem ?? null,
      aiLabelRequired: p.aiLabelRequired ?? false,
      origem: "produtor",
      pautaId: p.pautaId,
      brandLine,
      seedType,
      seedUrl: p.seedUrl,
      sourceUrl: p.sourceUrl,
      ferramenta: p.ferramenta,
      hasAiAvatar: false,
      commercial: "nenhum",
      faseVideo: "sem_avatar",
      vozLigada: false,
      capturas: p.capturas,
      conferenciaMarca: p.conferencia,
      qualityNotes:
        p.qualityNotes ??
        (brandLine === LINHA_POR_TRAS
          ? "[produtor] Threads Por trás do robô (P-0009/T-21) · aguardando o Revisor"
          : "[produtor] P-0009 · aguardando o Revisor"),
    });
    return id;
  },
  async marcarVaga(id, campos) {
    await db.update(produtorVagas).set(campos).where(eq(produtorVagas.id, id));
  },
  async marcarPautaUsada(pautaId) {
    await db.update(brandPautas).set({ usadaEm: new Date() }).where(eq(brandPautas.id, pautaId));
  },
};

/**
 * T-21 (BP-18): posts seguidos com o aviso de IA, do mais novo para trás, nas
 * publicações JÁ publicadas do dono (todas as contas dele). Só leitura. Falha
 * na leitura ⇒ null (o BP-18 sai sem número, nunca com número inventado).
 */
export async function contarAvisadosDoDono(userId: string): Promise<number | null> {
  try {
    const rows = await db
      .select({ c: publications.caption })
      .from(publications)
      .where(and(eq(publications.userId, userId), eq(publications.status, "published"), isNotNull(publications.publishedAt)))
      .orderBy(desc(publications.publishedAt))
      .limit(500);
    return contarAvisadosSeguidos(rows.map((r) => r.c));
  } catch (err) {
    logger.warn("[produtor] contagem de avisados falhou; BP-18 sai sem número", { erro: String(err) });
    return null;
  }
}

/** T-21: as legendas do produtor na linha Por trás do robô nos últimos 30 dias (RB49). */
async function legendasPorTras(socialAccountId: string): Promise<string[]> {
  const mes = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const rows = await db
    .select({ c: publications.caption })
    .from(publications)
    .where(
      and(
        eq(publications.socialAccountId, socialAccountId),
        eq(publications.origem, "produtor"),
        eq(publications.brandLine, LINHA_POR_TRAS),
        gte(publications.createdAt, mes),
        isNotNull(publications.caption)
      )
    )
    .orderBy(desc(publications.createdAt))
    .limit(30);
  return rows.map((r) => r.c ?? "");
}

/** A hora da vaga (HH:MM em Brasília) no dia dataBrt → instante UTC. */
export function instanteDaVaga(dataBrt: string, hora: string): Date {
  // Brasília sem horário de verão: UTC-3.
  return new Date(`${dataBrt}T${hora}:00-03:00`);
}

export const produtorPlaybook = task({
  id: "produtor-playbook",
  queue: { concurrencyLimit: 1 },
  maxDuration: 900,
  run: async (payload: ProdutorPayload) => {
    const inicio = Date.now();
    const [conta] = await db
      .select()
      .from(socialAccounts)
      .where(eq(socialAccounts.id, payload.socialAccountId))
      .limit(1);
    if (!conta) return { ok: false, motivo: "conta não encontrada" };
    const params = playbookRegimeFor(conta.userId, conta.parametrosMarca);
    if (!params) return { ok: false, motivo: "fora do regime playbook ou parametros_marca inválido" };
    const formato = payload.vaga.formato === "carrossel" ? "carrossel" : "threads_texto";
    // T-21: no Threads, a linha Por trás do robô tem a trava dela; o carrossel é só Demo
    let linha = formato === "threads_texto" && payload.vaga.linha === LINHA_POR_TRAS ? LINHA_POR_TRAS : "demo";
    const modoDeclarado = modoEfetivo(params, formato, linha);
    if (modoDeclarado === "off") return { ok: false, motivo: `produtor.${formato}.${linha} = off` };
    let modo: "ensaio" | "publica" = modoDeclarado;

    const pautasDb = await db.select().from(brandPautas).where(eq(brandPautas.status, "ativa"));
    const pautas: Pauta[] = pautasDb.map((p) => ({
      id: p.id,
      linha: p.linha,
      formatos: Array.isArray(p.formatos) ? (p.formatos as string[]) : [],
      molde: p.molde,
      gancho: p.gancho,
      sementeTipo: p.sementeTipo,
      sementeUrl: p.sementeUrl,
      fontes: Array.isArray(p.fontes) ? (p.fontes as string[]) : [],
      ferramenta: p.ferramenta,
      textoThreads: p.textoThreads,
      fecho: p.fecho,
      status: p.status,
      usadaEm: p.usadaEm,
    }));
    // sem repetir a ferramenta dos últimos 7 dias
    const semana = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const recentes = await db
      .select({ f: publications.ferramenta, c: publications.caption })
      .from(publications)
      .where(
        and(
          eq(publications.socialAccountId, conta.id),
          eq(publications.origem, "produtor"),
          gte(publications.createdAt, semana),
          isNotNull(publications.caption)
        )
      )
      .orderBy(desc(publications.createdAt))
      .limit(30);

    // grade v1.3 (P-0009/T-25): a trava de pauta por rede. Sem `trava_pauta`
    // no parametros_marca, vale a de antes (ferramenta 1 vez em 7 dias, conta inteira).
    const regra = travaEmVigor(params);
    const instante = instanteDaVaga(payload.dataBrt, payload.vaga.hora);
    let trava: ReturnType<typeof historicoDaRede> | undefined;
    let pautasPorTras: Pauta[] = pautas;
    if (params.trava_pauta || linha === LINHA_POR_TRAS) {
      const linhasHist: LinhaDoHistorico[] = await db
        .select({
          pautaId: publications.pautaId,
          ferramenta: publications.ferramenta,
          scheduledFor: publications.scheduledFor,
          createdAt: publications.createdAt,
          targetPlatforms: publications.targetPlatforms,
          format: publications.format,
          status: publications.status,
          revisao: publications.revisao,
        })
        .from(publications)
        .where(
          and(
            eq(publications.socialAccountId, conta.id),
            eq(publications.origem, "produtor"),
            gte(publications.createdAt, new Date(instante.getTime() - 30 * 24 * 60 * 60 * 1000))
          )
        );
      if (params.trava_pauta) trava = historicoDaRede(linhasHist, payload.vaga.rede, regra, instante);
      if (linha === LINHA_POR_TRAS) {
        // grade v1.3 (§3.0.5, regra 1): a vaga vai ao Por trás do robô só com pauta LIVRE
        // (do dia e sem ter ido ao Threads em 7 dias); senão, ao Demo. Sem a trava de ferramenta.
        const dia = diaDaSemana(payload.dataBrt);
        const livre = porTrasLivre(pautas, linhasHist, instante, dia, escolherPautaPorTras);
        pautasPorTras = livre.pautas;
        const modoDemo = modoEfetivo(params, "threads_texto", "demo");
        if (!livre.pauta && payload.vaga.formato === "threads_texto" && modoDemo !== "off") {
          logger.info("[produtor] Por trás do robô sem pauta livre: a vaga vai ao Demo", { vaga: payload.vaga.vaga, dia });
          linha = "demo";
          modo = modoDemo;
        }
      }
    }
    const preferida = pautaDaAgenda(params, payload.dataBrt, payload.vaga.rede, payload.vaga.hora);
    const reservadas = pautasReservadas(params, payload.vaga.rede, payload.dataBrt, payload.vaga.hora);

    const prefixo = modo === "ensaio" ? `ensaio/${payload.dataBrt}` : `produtor/${payload.dataBrt}`;

    // ── etapa 2 (§8.18.8): o carrossel Demo do Instagram ──────────────────
    if (formato === "carrossel") {
      const avatarPng = await readFile(AVATAR_DO_CHIP);
      const r2png = (chave: string, png: Buffer) => uploadToR2(`${prefixo}/${chave}`, png, "image/png");
      const pecaC = await montarCarrosselDemo({
        params,
        pautas,
        ferramentasRecentes: recentes.map((r) => r.f ?? "").filter(Boolean),
        trava,
        preferida,
        reservadas,
        deps: {
          capturar: (url, pauta) =>
            capturarPagina(url, {
              fontesOficiais: params.fontes_oficiais,
              destino: { tipo: "r2", enviar: r2png },
              nomeArquivo: `${pauta.id}-pagina-${Date.now()}.png`,
              larguraCss: LARGURA_DO_RECORTE,
              // volta 3: o cartão de cada plano (a cobrança ao lado do preço e os avisos)
              planos: regraDaFerramenta(pauta.ferramenta).planos,
            }),
          recortar: (url, trechos, pauta, v) =>
            capturarRecortes(url, trechos, {
              fontesOficiais: params.fontes_oficiais,
              destino: { tipo: "r2", enviar: r2png },
              prefixoArquivo: `${pauta.id}-v${v}-${Date.now()}`,
              planos: regraDaFerramenta(pauta.ferramenta).planos,
            }),
          renderizar: async (slides, pauta, v) => {
            // os recortes estão no R2: o render lê pela URL
            return renderizarCarrossel(slides, {
              avatarPng,
              destino: { tipo: "r2", enviar: (chave, jpg) => uploadToR2(`${prefixo}/carrossel/${chave}`, jpg, "image/jpeg") },
              prefixoArquivo: `${pauta.id}-v${v}-${Date.now()}`,
              lerImagem: async (url) => Buffer.from(await (await fetch(url)).arrayBuffer()),
            });
          },
          gerar: geradorGemini(),
        },
      });
      const rc = await gravarPecaCarrossel({
        peca: pecaC,
        modo,
        store: storeProdutor,
        conta: { socialAccountId: conta.id, userId: conta.userId },
        vaga: payload.vaga,
        dataBrt: payload.dataBrt,
        scheduledFor: instanteDaVaga(payload.dataBrt, payload.vaga.hora),
        duracaoMs: Date.now() - inicio,
        aiLabelRequired: rotuloPorFerramenta(pecaC.pauta?.ferramenta, params.ferramentas_saida_fotorrealista ?? []),
      });
      logger.info("[produtor] carrossel Demo", {
        socialAccountId: conta.id,
        modo,
        gravado: rc.gravado,
        pauta: pecaC.pauta?.id,
        trocas: pecaC.trocas,
        bloqueado: pecaC.bloqueado,
        marcado: pecaC.marcado,
        motivo: pecaC.motivo,
        geminiChamadas: pecaC.geminiChamadas,
      });
      return { ok: !pecaC.bloqueado, modo, gravado: rc.gravado, pauta: pecaC.pauta?.id ?? null, motivo: pecaC.motivo };
    }

    const peca = linha === LINHA_POR_TRAS
      ? await montarThreadsPorTras({
          params,
          pautas: pautasPorTras,
          dia: diaDaSemana(payload.dataBrt),
          contagemAvisados: await contarAvisadosDoDono(conta.userId),
          respostaPropria: envFlag("PRODUTOR_THREADS_RESPOSTA", false),
          gerar: geradorGemini(),
          // a linha repete a cada 1 ou 2 semanas: o quase-clone olha 30 dias
          anteriores: await legendasPorTras(conta.id),
          quaseClone: (t, ant) => findNearClonedWinner(t, [...ant]),
        })
      : await montarThreadsDemo({
          params,
          pautas,
          ferramentasRecentes: recentes.map((r) => r.f ?? "").filter(Boolean),
          trava,
          preferida,
          reservadas,
          respostaPropria: envFlag("PRODUTOR_THREADS_RESPOSTA", false),
          capturar: (url, pauta) =>
            capturarPagina(url, {
              fontesOficiais: params.fontes_oficiais,
              destino: { tipo: "r2", enviar: (chave, png) => uploadToR2(`${prefixo}/${chave}`, png, "image/png") },
              nomeArquivo: `${pauta.id}-${Date.now()}.png`,
            }),
          gerar: geradorGemini(),
          anteriores: recentes.map((r) => r.c ?? ""),
          quaseClone: (t, ant) => findNearClonedWinner(t, [...ant]),
        });

    const r = await gravarPecaThreads({
      peca,
      modo,
      store: storeProdutor,
      conta: { socialAccountId: conta.id, userId: conta.userId, autoPublishMode: conta.autoPublishMode },
      vaga: payload.vaga,
      dataBrt: payload.dataBrt,
      scheduledFor: instanteDaVaga(payload.dataBrt, payload.vaga.hora),
      duracaoMs: Date.now() - inicio,
    });
    logger.info(`[produtor] Threads ${linha}`, {
      socialAccountId: conta.id,
      modo,
      gravado: r.gravado,
      pauta: peca.pauta?.id,
      bloqueado: peca.bloqueado,
      motivo: peca.motivo,
      geminiChamadas: peca.geminiChamadas,
    });
    return { ok: !peca.bloqueado, modo, gravado: r.gravado, pauta: peca.pauta?.id ?? null, motivo: peca.motivo };
  },
});
