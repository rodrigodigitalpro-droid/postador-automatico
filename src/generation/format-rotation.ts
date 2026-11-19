// src/generation/format-rotation.ts
//
// M-69 — RODÍZIO DE FORMATO DO AUTOPILOT.
//
// Problema: deixar a IA escolher o formato livremente puxa tudo pra CARROSSEL
// (descrito com 3 sub-estilos ricos no prompt) e quase nunca gera REEL (vídeo
// narrado, o formato de MAIOR alcance). Resultado real observado: 11 carrossel,
// 5 imagem, 0 reel automático.
//
// Solução: o autopilot DECIDE o formato por post num rodízio equilibrado e
// FORÇA a geração nesse formato, em vez de confiar no "varie" mole do prompt.
//
// Regra: menos-usado na janela recente vence; empate desempata por LRU (o usado
// há mais tempo entra primeiro). Formato nunca usado vence na hora → reels
// aparecem rápido e a distribuição converge para ~1/3 de cada (carousel/image/
// video). 'text' (Threads, lane separada) é ignorado.
//
// M-192 — FILTRO DE PRODUZIBILIDADE.
//
// Problema (31/07/2026): o rodízio distribuía slots igualmente entre
// carousel/image/video, mas o M-187 desligou a geração do zero de carousel
// (CAROUSEL_GENERATED=off) e image (IMAGE_GENERATED=off). O radar-first de
// carousel exige candidato com 2+ fotos (raro). Resultado: 2 de cada 3 slots
// morriam em 'none' silencioso — nenhuma publication criada no dia.
//
// Solução: pickNextFormat recebe o conjunto de formatos EFETIVAMENTE
// produzíveis (producibleFromAllowed) e só sorteia dentro desse subconjunto.
// Um formato é "produzível" quando tem lane funcional E MATERIAL pra ela:
//   • geração do zero ativa (kill-switch do M-187)  OU
//   • lane radar-first ativa (RADAR_AUTOPILOT) COM candidato disponível agora
// Checar só a lane não bastava: com RADAR_AUTOPILOT ligado (default) todo
// formato passava e o filtro ficava inócuo — foi assim que 31/07 virou um dia
// inteiro sem post. O suprimento vem de loadRadarSupply (1 query por conta por
// run do cron, fora do loop de slots — sem N+1).
// Kill-switch FORMAT_PRODUCIBLE_FILTER=off volta ao comportamento anterior.

import { envFlag } from "../config/env.js";
import { tweetPrintLaneEnabled } from "../orchestration/slot-material.js";

/** Formatos que a GERAÇÃO emite. 'video' vira 'reel' depois (produce-media). */
export type GenFormat = "image" | "carousel" | "video";

/**
 * M-192 — SUPRIMENTO REAL do radar no instante do sorteio. Contagens simples,
 * lidas UMA vez por conta no enqueue (ver loadRadarSupply). Sem isto, o filtro
 * de produzibilidade só sabia que a LANE existe — e com RADAR_AUTOPILOT ligado
 * (default) todo formato passava, deixando o filtro inócuo.
 */
export interface RadarSupply {
  /** Candidatos 'new' com vídeo baixável → alimentam o tweet-reel. */
  comVideo: number;
  /** Candidatos 'x-text' 'new' com frase pronta → alimentam o tweet-print. */
  xTextComFrase: number;
}

/**
 * Vocabulário PRODUZIDO/prometido (igual a web/lib/plans.ts e src/billing/
 * plan-formats.ts): reel, não video. O gating por plano fala nessa língua; o
 * rodízio fala GenFormat (video). A ponte é feita abaixo (allowedToGen).
 */
export type ProducedFormat = "image" | "carousel" | "reel";

/**
 * M-192 — Filtra `allowed` pelos formatos EFETIVAMENTE produzíveis agora,
 * considerando os kill-switches do M-187 e as lanes radar-first.
 *
 * REGRA POR FORMATO (com `suprimento` informado):
 *   • "image"   — IMAGE_GENERATED=on OU (radar ligado E lane tweet-print
 *                 ligada [M-220] E há x-text com frase)
 *   • "carousel"— só CAROUSEL_GENERATED=on. A lane radar dele (M-179) exige
 *                 candidato com 2+ FOTOS, e descobrir isso custa re-resolver o
 *                 post na fxtwitter — caro demais pra um filtro por conta. Como
 *                 esse suprimento é raro, o carrossel sai do rodízio automático
 *                 em vez de queimar 1/3 dos slots (segue vivo no manual).
 *   • "reel"    — radar ligado: exige candidato COM VÍDEO. Radar desligado:
 *                 permanece no sorteio (conservador).
 *
 * SEM `suprimento` (chamada legada/teste), assume material disponível — o
 * comportamento vira o filtro só-por-capacidade da 1ª versão.
 *
 * Se nenhum formato do plano for produzível (ex.: starter com IMAGE_GENERATED=off
 * e RADAR_AUTOPILOT=off), retorna o array original intacto — melhor uma tentativa
 * que falha explicitamente com log do que um rodízio silencioso vazio.
 *
 * Kill-switch: FORMAT_PRODUCIBLE_FILTER=off desativa este filtro inteiramente
 * (volta ao comportamento pré-M-192: o rodízio pode sortear formatos cujas
 * lanes estão desligadas). A leitura de process.env é feita em tempo de chamada
 * (não no load do módulo) para que o kill-switch possa ser manipulado em testes
 * com vi.stubEnv / process.env direto.
 */
export function producibleFromAllowed(
  allowed: readonly ProducedFormat[],
  suprimento?: RadarSupply
): ProducedFormat[] {
  // Lemos FORMAT_PRODUCIBLE_FILTER em tempo de chamada (não no load do módulo)
  // para que vi.stubEnv nos testes consiga alterá-lo. O custo é uma leitura de
  // process.env por chamada — negligível (1x por conta por run do cron).
  const filterOn = !["off", "0", "false"].includes(
    (process.env.FORMAT_PRODUCIBLE_FILTER ?? "").toLowerCase()
  );
  if (!filterOn) return [...allowed];

  const imageGenOn =
    (process.env.IMAGE_GENERATED ?? "").toLowerCase() === "on";
  const carouselGenOn =
    (process.env.CAROUSEL_GENERATED ?? "").toLowerCase() === "on";
  // RADAR_AUTOPILOT default ON (mesma semântica do envFlag usado no enqueue).
  const radarOn = !["off", "0", "false"].includes(
    (process.env.RADAR_AUTOPILOT ?? "").toLowerCase()
  );

  // M-192 — CAPACIDADE NÃO BASTA, PRECISA DE SUPRIMENTO. A 1ª versão perguntava
  // só "existe lane?" — e com RADAR_AUTOPILOT ligado (default) TODO formato
  // passava, deixando o filtro inócuo e o bug de pé. O incidente de 31/07 (dia
  // inteiro sem post) foi exatamente isso: o rodízio sorteou um formato cuja
  // lane existia mas não tinha candidato, e o M-187 devolveu 'none'.
  // Quando `suprimento` é informado, a lane do radar só conta se houver
  // candidato DE VERDADE pra servi-la.
  const temVideo = suprimento ? suprimento.comVideo > 0 : true;
  const temTexto = suprimento ? suprimento.xTextComFrase > 0 : true;
  // M-220 — x-text só abastece a IMAGEM se a lane tweet-print estiver ligada:
  // o M-214 a desligou no piloto, e contar o estoque mesmo assim sorteava
  // 'image' para um slot que gerava o post inteiro (LLM) e morria em 'none'.
  // PREGEN_PRODUCIBLE_CHECK=off volta à contagem antiga.
  const printLaneOn =
    !envFlag("PREGEN_PRODUCIBLE_CHECK", true) || tweetPrintLaneEnabled();

  const filtered = allowed.filter((f) => {
    // imagem: gerada do zero (kill-switch) OU tweet-print de um x-text real.
    if (f === "image") return imageGenOn || (radarOn && printLaneOn && temTexto);
    // carrossel: a lane radar-first dele (M-179) exige candidato com 2+ FOTOS,
    // e saber isso custa re-resolver o post na fxtwitter — caro demais pra um
    // filtro que roda por conta. Como o suprimento de 2+ fotos é raro, tratamos
    // o carrossel como produzível apenas quando a geração do zero está ligada.
    // Efeito prático hoje (CAROUSEL_GENERATED off): carrossel sai do rodízio
    // automático em vez de queimar 1/3 dos slots — segue vivo no manual e volta
    // sozinho se o kill-switch for religado.
    if (f === "carousel") return carouselGenOn;
    // reel: a via viva hoje é o tweet-reel do radar (vídeo REAL). O reel animado
    // do zero depende de material real desde o M-187, então não conta como
    // suprimento garantido. Com o radar desligado mantemos 'reel' no sorteio
    // (conservador: melhor tentar e falhar com log do que sumir com o slot).
    return radarOn ? temVideo : true;
  });

  // Proteção: se o filtro zerasse tudo (ex.: starter + radar off + image off),
  // retorna o original — melhor uma tentativa que falha com log.
  return filtered.length > 0 ? filtered : [...allowed];
}

const ROTATION: readonly GenFormat[] = ["carousel", "image", "video"];

// M-141 (CÉREBRO VIRAL, referencias/internas/cerebro-viral-2026.md) — pesos do
// mix medido: reel = DESCOBERTA (55% das views vêm de não-seguidores; reach
// +36% vs carrossel) → 2 vagas; carrossel = SAVES/engajamento (ER 1,92% vs
// 0,50%) → 1 vaga; imagem única = -17% engajamento YoY e 0 recomendado →
// peso 0 = FORA do rodízio automático (segue viva no "Gerar agora"/manual e
// como fail-safe quando o plano só libera imagem). Resultado do rodízio:
// ~2/3 reel + ~1/3 carrossel, o mix 60-70/20-30 da pesquisa.
const ROTATION_WEIGHTS: Record<GenFormat, number> = {
  video: 2,
  carousel: 1,
  image: 0,
};

// review M-141 — plano SEM reel liberado (ou REEL_AUTOPILOT=off): 100%
// carrossel viraria monotonia (o próprio prompt manda variar). Sem o formato
// de descoberta, o mix vira carrossel-pesado com imagem como respiro.
const NO_VIDEO_WEIGHTS: Record<GenFormat, number> = {
  video: 0,
  carousel: 2,
  image: 1,
};

/** Ponte de vocabulário: 'reel' (plano) → 'video' (geração); resto passa igual. */
function allowedToGen(allowed: readonly ProducedFormat[]): GenFormat[] {
  return allowed.map((f) => (f === "reel" ? "video" : f));
}

/** No histórico, a geração 'video' aparece como 'reel' (formato PRODUZIDO). */
function matches(historyItem: string, f: GenFormat): boolean {
  return historyItem === f || (f === "video" && historyItem === "reel");
}

/** Quantas vezes o formato apareceu na janela. */
function countIn(window: string[], f: GenFormat): number {
  return window.filter((h) => matches(h, f)).length;
}

/** Índice da ÚLTIMA ocorrência na janela (-1 = nunca → entra primeiro). */
function lastIndexIn(window: string[], f: GenFormat): number {
  for (let i = window.length - 1; i >= 0; i--) {
    if (matches(window[i], f)) return i;
  }
  return -1;
}

/**
 * Escolhe o PRÓXIMO formato a gerar, equilibrando a janela recente.
 * @param history formatos PRODUZIDOS recentes (mais antigo → mais novo), ex.:
 *   ["carousel","reel","image","carousel"]. 'text' é ignorado.
 * @param allowed M-109 #escada-de-formatos — formatos que o PLANO libera
 *   (vocabulário produzido: image/carousel/reel). Default = todos os 3
 *   (retrocompat: chamadas antigas sem gating seguem rodando com a ROTATION
 *   cheia). O rodízio só escolhe entre a interseção ROTATION ∩ allowed; se a
 *   interseção ficar vazia (plano sem nenhum formato do rodízio) → 'image',
 *   o piso do produto (nunca zera a geração).
 * @param effectiveAllowed M-192 — formatos já filtrados por produzibilidade
 *   (producibleFromAllowed). Quando presente, substitui `allowed` para a
 *   decisão do rodízio (mas o default de `allowed` continua como retrocompat).
 *   O enqueue passa este parâmetro para evitar que producibleFromAllowed seja
 *   chamado duas vezes por slot.
 */
export function pickNextFormat(
  history: string[],
  allowed: readonly ProducedFormat[] = ["image", "carousel", "reel"],
  effectiveAllowed?: readonly ProducedFormat[],
): GenFormat {
  // M-192 — o filtro de produzibilidade é do CHAMADOR, não desta função. Quem
  // chama tem o suprimento do radar em mãos (o enqueue roda loadRadarSupply uma
  // vez por conta e repassa em `effectiveAllowed`). Aplicá-lo aqui dentro por
  // default duplicaria a regra em dois lugares que divergem na refatoração
  // seguinte, e faria esta função — que só decide RODÍZIO — passar a depender
  // de process.env e do estado do banco. Sem `effectiveAllowed`, o rodízio
  // opera sobre o que o plano permite, exatamente como sempre fez.
  const candidateAllowed = effectiveAllowed ?? allowed;
  const window = (history ?? []).filter((h) => h !== "text").slice(-6);
  const allowedGen = new Set(allowedToGen(candidateAllowed));
  // M-141 — pesos contextuais: com reel liberado, mix 2/3 reel + 1/3
  // carrossel (imagem fora); sem reel, carrossel-pesado com imagem de respiro.
  const weights = allowedGen.has("video") ? ROTATION_WEIGHTS : NO_VIDEO_WEIGHTS;
  const pool = ROTATION.filter((f) => allowedGen.has(f) && weights[f] > 0);
  if (pool.length === 0) {
    // Plano só libera formatos fora do rodízio → o piso do produto continua
    // sendo publicar o que o plano permite.
    const fallback = ROTATION.filter((f) => allowedGen.has(f));
    return fallback[0] ?? "image";
  }
  // Menos-usado RELATIVO AO PESO primeiro (count/peso): com janela 6 e pesos
  // 2:1, converge pra ~4:2. Empate: LRU (usado há mais tempo).
  return [...pool].sort((a, b) => {
    const ratioA = countIn(window, a) / weights[a];
    const ratioB = countIn(window, b) / weights[b];
    if (ratioA !== ratioB) return ratioA - ratioB;
    return lastIndexIn(window, a) - lastIndexIn(window, b);
  })[0];
}
