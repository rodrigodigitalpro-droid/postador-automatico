// trigger/generate-content.ts
import { task, AbortTaskRunError } from "@trigger.dev/sdk";
import { ClientConfigSchema } from "../src/schemas/client-config.js";
import { generateContent } from "../src/generation/gemini-client.js";
import type { GeneratedContent } from "../src/schemas/generated-content.js";
import { loadActiveStrategy } from "../src/orchestration/strategy-loader.js";
import { pickEditorial } from "../src/orchestration/editorial-planner.js";
import {
  loadPerformanceProfile,
  loadOutlierSeries,
} from "../src/orchestration/performance-loader.js";
import { formatPerformanceForPrompt } from "../src/intelligence/performance-analyzer.js";
import {
  getOrCreateDailyBrief,
  formatMarketBriefForPrompt,
  hasHotNewsAngle,
  sourceProofMatchesBrief,
  type MarketBrief,
} from "../src/intelligence/market-intel.js";
import {
  loadRecentContent,
  summarizeRecentContentForPrompt,
} from "../src/generation/recent-content.js";
// M-201 — anti-repetição de FORMA. O loader é o mesmo das lanes do radar; as
// legendas COMPLETAS alimentam o bloco <anti_formula> e a cota de posts sem CTA.
import { loadRecentCaptionsForAccount } from "../src/intelligence/radar-autopilot.js";
// M-169 — a denylist de tema genérico (M-167) age AQUI, dentro do gerador:
// o descarte do enqueue (M-93) pula manual/regeneração por design, então sem
// esta checagem o "gerar agora" entregava o tema banido (caso real 21/07).
import {
  evaluateGeneratedContent,
  hasGenericThemeViolation,
  buildGenericThemeRetryNote,
} from "../src/generation/anti-slop-guard.js";

/**
 * Atribuição editorial + destino de oferta anexados ao conteúdo gerado, para a
 * task enqueue-content persistir na linha de publicação (Fases 3 e 4).
 */
export type EditorialMeta = {
  pillar: string;
  stage: string;
  intent: string;
  /** URL de destino da oferta (Fase 4) — só para construir link rastreável. */
  destinationUrl?: string;
};

/** Conteúdo gerado + metadados editoriais opcionais (Fases 1B/3/4). */
export type GenerateContentResult = GeneratedContent & {
  editorial?: EditorialMeta;
  // M-65 #5: nota do otimizador (modo "gate" reaproveita no enqueue, sem re-avaliar).
  quality?: { score: number; notes: string } | null;
};

/**
 * generate-content — geração de conteúdo (núcleo do pipeline).
 *
 * Condiciona a geração, quando disponível, por:
 *   - Fase 1B/3: estratégia de marca ATIVA → pilar/etapa/intenção, com os
 *     pilares PONDERADOS pelo histórico de performance da conta (o que engaja
 *     mais é escolhido com mais frequência).
 *   - Fase 2: "pulso de mercado" do dia para o nicho (ângulos oportunos).
 *
 * Todos os condicionamentos degradam graciosamente: sem estratégia, sem
 * performance ou sem pulso, gera como antes.
 *
 * Returns: GenerateContentResult (GeneratedContent + editorial opcional)
 *
 * Retry: 3 attempts com backoff exponencial. clientConfig inválido = fatal.
 */
export const generateContentTask = task({
  id: "generate-content",
  // AUD-F3 — a geração encadeia Gemini multi-stage (draft + score + refine) e,
  // sob 429, os backoffs de quota somam até ~165s (45s no primário + 75s no
  // fallback saturado) ANTES da resposta. O default global de 300s estourava no
  // pico (todas as contas gerando às 9h UTC) e o run morria com o post órfão.
  maxDuration: 600,
  retry: {
    maxAttempts: 3,
    factor: 2,
    minTimeoutInMs: 1000,
    maxTimeoutInMs: 10000,
    randomize: true,
  },
  run: async (payload: {
    clientConfig: unknown;
    recentFormats?: string[];
    // M-69: formato decidido pelo autopilot (rodízio que garante reels). Quando
    // presente, força a geração nesse formato; ausente = modelo escolhe (sob demanda).
    forceFormat?: string;
  }): Promise<GenerateContentResult> => {
    // Validate client config — bad input is NOT retriable
    const configResult = ClientConfigSchema.safeParse(payload.clientConfig);
    if (!configResult.success) {
      throw new AbortTaskRunError(
        `Invalid clientConfig: ${configResult.error.message}`
      );
    }
    const client = configResult.data;

    console.log(
      `[generate-content] client=${client.clientId} niche=${client.nicho} lang=${client.idioma}`
    );

    // ── Fase 1B/3: estratégia ativa → pilar/etapa/intenção (pilares ponderados
    // pela performance histórica da conta). Fallback gracioso sem estratégia. ──
    let strategyContext;
    let editorial: EditorialMeta | undefined;
    let performancePulse: string | undefined;
    if (client.userId) {
      const strategy = await loadActiveStrategy(client.userId);
      if (strategy) {
        // Fase 3: pesos de pilar a partir do histórico (se houver sinal).
        let pillarWeights: Record<string, number> | undefined;
        if (client.socialAccountId) {
          const profile = await loadPerformanceProfile(client.socialAccountId);
          if (profile && Object.keys(profile.pillarWeights).length > 0) {
            pillarWeights = profile.pillarWeights;
            console.log(
              `[generate-content] performance: top pillars=${profile.topPillars
                .slice(0, 3)
                .join(", ")}`
            );
          }
          // v4.5: dados reais de engajamento POR FORMATO direto no prompt —
          // o gerador passa a preferir o formato que performa NESTA conta.
          if (profile) {
            const block = formatPerformanceForPrompt(profile);
            if (block) {
              performancePulse = block;
              console.log("[generate-content] performance_pulse=on");
            }
          }
        }

        const pick = pickEditorial(strategy, { pillarWeights });
        strategyContext = { strategy, pick };
        editorial = {
          pillar: pick.pillar,
          stage: pick.stage,
          intent: pick.intent,
          destinationUrl: strategy.destinationUrl,
        };
        console.log(
          `[generate-content] strategy=active pillar="${pick.pillar}" stage=${pick.stage} intent="${pick.intent}"`
        );
      } else {
        console.log("[generate-content] strategy=none (fallback)");
      }
    }

    // ── M-141 (cérebro viral): MECÂNICA DE SÉRIE ──
    // Post da conta atingiu ≥3x a mediana de alcance → o próximo post do mesmo
    // formato replica a ESTRUTURA como episódio numerado (tema novo). Única
    // mecânica 0→100k documentada em todos os casos da pesquisa. Best-effort:
    // null/erro → geração segue sem a diretiva.
    if (client.socialAccountId) {
      try {
        const seriesBlock = await loadOutlierSeries(client.socialAccountId);
        if (seriesBlock) {
          performancePulse = [performancePulse, seriesBlock]
            .filter(Boolean)
            .join("\n\n");
          console.log("[generate-content] series_directive=on");
        }
      } catch {
        // série é bônus, nunca derruba a geração
      }
    }

    // ── Fase 2: pulso de mercado do dia para o nicho (cacheado por nicho/dia). ──
    // M-77 — NEWS MODE: em ~NEWS_RATE dos posts (default 70%), quando o brief tem
    // um ângulo QUENTE (lançamento/evento/debate real), a notícia vira o TEMA do
    // post (não tempero). Mata o conteúdo "engessado" — espelha o que o texto do
    // Threads já faz. Gated por NEWS_DRIVEN (default on).
    let marketPulse: string | undefined;
    let newsMode = false;
    // M-110 — o brief é hoisted (era local do try) para o cross-check da prova
    // documental abaixo poder validar o sourceProof contra o MESMO brief usado.
    let brief: MarketBrief | null = null;
    try {
      brief = await getOrCreateDailyBrief(
        client.nicho,
        undefined,
        strategyContext?.strategy.positioning
      );
      if (brief) {
        const gateOn = !["0", "false", "off"].includes(
          (process.env.NEWS_DRIVEN ?? "on").toLowerCase()
        );
        // NEWS_RATE saneada: env inválida (ex.: "0,7" com vírgula, "70%") viraria
        // NaN e desligaria o news mode SILENCIOSAMENTE → fallback explícito p/ 0.7,
        // clampado a [0,1]. Sem isso, um typo na env mata a feature sem aviso.
        // Trendjacking POR PADRÃO (pedido do fundador): aproveitar o hype na
        // maioria dos posts. Default 0.9 (era 0.7); NEWS_RATE=1 = sempre.
        let rate = Number(process.env.NEWS_RATE ?? "0.9");
        if (!Number.isFinite(rate)) {
          console.warn(
            `[generate-content] NEWS_RATE inválida ("${process.env.NEWS_RATE}") — usando 0.9`
          );
          rate = 0.9;
        }
        rate = Math.min(1, Math.max(0, rate));
        const hot = hasHotNewsAngle(brief);
        // M-109 #controle-de-marca — o CLIENTE controla o trendjacking. Quando
        // desligado na conta (trendjackingEnabled === false), o news mode NÃO
        // liga (posts atemporais) E o brief é filtrado pra remover os ângulos de
        // TREND AMPLO (esporte/pop-cultura em ponte pro nicho) — o brief é
        // cacheado por nicho, então o filtro é aqui no FORMAT, não na criação.
        // Precedência: o gate global do operador (NEWS_DRIVEN) continua mandando;
        // este é um "AND" por conta. Brand-safety é SEMPRE ativa (sem toggle).
        const trendjackingOn = client.trendjackingEnabled !== false;
        newsMode = gateOn && trendjackingOn && hot && Math.random() < rate;
        marketPulse = formatMarketBriefForPrompt(brief, newsMode, {
          allowBroadTrends: trendjackingOn,
        });
        console.log(
          `[generate-content] market_pulse=on angles=${brief.angles.length} news_mode=${newsMode} trendjacking=${trendjackingOn}${
            hot ? "" : " (sem ângulo quente)"
          }`
        );
      }
    } catch {
      // pulso é best-effort — nunca derruba a geração
    }

    // ── Anti-repetição de TÓPICO: ganchos/temas dos posts RECENTES da conta →
    // o gerador evita repetir tema/gancho/ferramenta (autoral + diverso).
    // Fecha a lacuna que só cobria mídia (M-39) e formato (recentFormats). ──
    let recentContent: string | undefined;
    if (client.socialAccountId) {
      const items = await loadRecentContent(client.socialAccountId);
      const block = summarizeRecentContentForPrompt(items);
      if (block) {
        recentContent = block;
        console.log(
          `[generate-content] recent_content=on (${items.length} posts p/ anti-repetição)`
        );
      }
    }

    // ── M-201 — anti-repetição de FORMA (diferente do bloco acima, que é de
    // TÓPICO). Aqui vão as legendas COMPLETAS: delas saem as aberturas e as
    // perguntas finais já usadas, e a cota de 1-em-3 posts sem CTA medida nos
    // 42 posts manuais do dono (M-186). Falha graciosa → [] → prompt idêntico
    // ao de antes. ──
    let recentCaptions: string[] = [];
    if (client.socialAccountId) {
      try {
        recentCaptions = [
          ...(await loadRecentCaptionsForAccount(client.socialAccountId)),
        ];
        if (recentCaptions.length > 0) {
          console.log(
            `[generate-content] M-201 anti_formula=on (${recentCaptions.length} legendas)`
          );
        }
      } catch (err) {
        console.warn(
          `[generate-content] M-201: legendas recentes indisponíveis (segue sem anti-fórmula): ${
            err instanceof Error ? err.message : String(err)
          }`
        );
      }
    }

    if (payload.forceFormat) {
      console.log(`[generate-content] force_format=${payload.forceFormat} (rodízio M-69)`);
    }

    // generateContent handles JSON parsing and Zod validation internally
    let { content, quality, genericThemeRetried } = await generateContent(
      client,
      payload.recentFormats,
      strategyContext,
      marketPulse,
      performancePulse,
      recentContent,
      payload.forceFormat,
      newsMode,
      recentCaptions
    );

    // ── M-169: TEMA GENÉRICO BATIDO → 1 REGENERAÇÃO DIRIGIDA ──
    // A denylist M-167 precisa valer em TODOS os caminhos (auto, gate, manual,
    // regenerate) — e o único ponto comum é o gerador. Caso real (21/07, 1ª
    // geração manual pós-reforma): "Cansado de pagar por cada ferramenta..."
    // atravessou porque o descarte M-93 no enqueue pula manual/regeneração.
    // Uma tentativa só (padrão do auto-conserto M-135 — custo de cota
    // controlado); persistiu → segue o fluxo atual (auto descarta no enqueue,
    // manual cai pending pro humano ver — nunca silencioso).
    // M-218 — a checagem agora roda no RASCUNHO, dentro do gerador (1 chamada
    // extra em vez do ciclo completo). Esta regeneração fica como rede de
    // segurança só quando o gerador NÃO refez o rascunho (kill switch
    // GENERIC_THEME_DRAFT_RETRY=off, ou o otimizador introduziu o tema).
    const firstReport = evaluateGeneratedContent(content);
    if (genericThemeRetried && hasGenericThemeViolation(firstReport)) {
      console.warn(
        "[generate-content] M-218: tema genérico persistiu após o novo rascunho no gerador — seguindo pro tratamento jusante (auto descarta / manual pending)"
      );
    } else if (hasGenericThemeViolation(firstReport)) {
      const bannedHook = (content.caption ?? "").slice(0, 200);
      console.warn(
        `[generate-content] M-169: tema genérico banido na 1ª tentativa ("${bannedHook.slice(0, 80)}") — regenerando 1x com diretiva`
      );
      const retryNote = buildGenericThemeRetryNote(
        bannedHook,
        firstReport.hardViolations
      );
      // A diretiva viaja no bloco de anti-repetição (é semanticamente isso:
      // "não repita este tema") — zero mudança de assinatura no gerador.
      const retryRecent = [recentContent, retryNote]
        .filter(Boolean)
        .join("\n\n");
      const second = await generateContent(
        client,
        payload.recentFormats,
        strategyContext,
        marketPulse,
        performancePulse,
        retryRecent,
        payload.forceFormat,
        newsMode,
        // M-218 — sem isto a regeneração perdia o bloco <anti_formula> (M-201).
        recentCaptions
      );
      const secondReport = evaluateGeneratedContent(second.content);
      if (hasGenericThemeViolation(secondReport)) {
        // Modelo insistiu — mantém a 2ª (teve a diretiva; tende a ser menos
        // ruim) e deixa o log claro: jusante, o auto descarta e o manual cai
        // pending pro humano decidir.
        console.warn(
          "[generate-content] M-169: tema genérico PERSISTIU na regeneração — seguindo pro tratamento jusante (auto descarta / manual pending)"
        );
      } else {
        console.log(
          "[generate-content] M-169: regeneração dirigida limpou o tema genérico"
        );
      }
      content = second.content;
      quality = second.quality;
    }

    console.log(
      `[generate-content] format=${content.format} hashtags=${(content.hashtags ?? []).length}`
    );

    // ── M-110 #prova-documental — CROSS-CHECK da fonte contra o brief real. ──
    // Arquitetura de honestidade: a IA só emite uma REFERÊNCIA (sourceProof); o
    // MOTOR é quem decide se ela é confiável. A url do proof precisa constar do
    // brief que gerou o post (URLs reais do grounding). Reprovou → DESCARTA o
    // campo e o post segue SEM o slide (best-effort, nunca bloqueia). É o que
    // impede a IA de "escrever URL solta": um link inventado simplesmente some.
    if (content.format === "carousel" && content.sourceProof) {
      if (sourceProofMatchesBrief(content.sourceProof, brief)) {
        console.log(
          `[generate-content] M-110: sourceProof validado (${content.sourceProof.publisher}) — slide de prova habilitado`
        );
      } else {
        console.warn(
          "[generate-content] M-110: sourceProof descartado (fonte não verificada no brief)"
        );
        delete content.sourceProof;
      }
    }

    return { ...content, editorial, quality };
  },
});
