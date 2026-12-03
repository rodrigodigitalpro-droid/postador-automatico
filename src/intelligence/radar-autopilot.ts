// src/intelligence/radar-autopilot.ts
//
// M-119c — O RADAR ABASTECE O PILOTO AUTOMÁTICO.
//
// O Radar de Virais (M-111) era só manual: o fundador triava candidatos na
// página /radar e clicava "Montar reel". Este módulo dá ao MOTOR o mesmo poder,
// no lugar certo: no dia em que o rodízio de formatos (M-69/M-109) escolhe
// reel, se existir candidato 'new' com vídeo BAIXÁVEL, o slot vira um
// tweet-reel automático (frase de recontextualização + crédito da fonte na
// legenda) em vez do reel animado gerado do zero.
//
// M-127 — ESCADA DE PRIORIDADE DO SLOT DE REEL (mandato do fundador,
// 2026-07-15: "os mesmos slides dos carrosséis formando um vídeo" não têm
// fundamento de engajamento):
//   1º tweet-reel de viral do X — este módulo, com a fonte X PRIMEIRO no
//      picker (X > notícias/manual > Reddit > YouTube);
//   2º reel b-roll DE VERDADE (vídeo em todas as cenas de conteúdo, voz
//      masculina, música; senão degrada pra imagem) — fluxo do enqueue;
//   3º avatar UGC (futuro, M-80).
// O degrau 1º>2º já está wired no enqueue-for-active-accounts: o branch do
// radar roda ANTES do enqueueContentTask que gera o reel animado.
//
// GUARDA-CORPOS (inegociáveis):
//   • kill-switch global por env RADAR_AUTOPILOT (default ON — lido no enqueue);
//   • gate por conta via coluna radar_autopilot_enabled (default true; o radar
//     já é restrito ao fundador via VIRAL_RADAR_USER_ID — blast radius mínimo);
//   • SEM frase de recontextualização NUNCA publica (a frase É o post);
//   • crédito da fonte na legenda é do buildTweetReelCaption (caminho único);
//   • qualquer falha → fallback pro fluxo atual (reel animado), nunca slot vazio.
//
// As funções PURAS (pickAutoRadarCandidate, radarStatusForMode) são testáveis
// sem rede/DB; as com I/O (fetch/claim/release/resolve) isolam o acesso a banco
// pra o cron de enqueue não ganhar queries novas difíceis de mockar.
//
// M-185 — ANTI-REPETIÇÃO DE ASSUNTO NO RADAR: as três lanes (reel, print,
// carousel) agora recebem `recentCaptions` opcionais (legendas dos posts
// publicados/agendados dos últimos 5 dias) e usam detectTopicOverlap pra
// pular candidatos cujo assunto já foi coberto. Caso Jensen Huang / IA aberta
// (25/07 publicado, 26/07 quase igual aprovado) não se repete.
//
// Fase 14 (1e) — ESCOLHA PELA IDADE REAL E ORDEM NOVA, só na fila do dono
// (options.xTrendsOnly): a idade conta da data do post (id da URL), post com
// mais de 72 h não entra na fila automática, a ordem passa a ser a nota do
// juiz × frescor × velocidade × duração, e quem falhou na legenda perde a vez.
// Conta de cliente não lê os sinais gravados e escolhe como antes. Ver o bloco
// "A FILA DO DONO" mais abaixo.
import { and, desc, eq, gte, inArray } from "drizzle-orm";
import { db } from "../db/client.js";
import { viralCandidates, publications } from "../db/schema.js";
// Revisão do 1e — as classes que o juiz da descoberta SEMPRE reprova: numa
// fila de 'new' elas só aparecem no link que o dono colou de novo no painel
// (ver entradaDaOrdemNova).
import { judgeAndPhraseBatch, JUDGE_CLASSES_BARRADAS } from "./radar-phrase.js";
import type { AutoPublishMode } from "../orchestration/auto-publish-mode.js";
// M-179 — o gate de suprimento do slot de CARROSSEL re-resolve as fotos reais
// do post (não ficam no banco); a resolução vem do MESMO módulo do tweet-print
// (uma régua anti-SSRF do CDN do X só).
import { fetchXPostForPrint } from "../media/x-post-print.js";
// M-185 — anti-repetição de assunto: detectTopicOverlap é DETERMINÍSTICO (sem
// IA — é decisão de fila). TOPIC_OVERLAP_WINDOW_DAYS define a janela de
// proteção (5 dias). Caso motivador: Jensen Huang / IA aberta publicado em
// 25/07 e quase idêntico aprovado em 26/07.
import { detectTopicOverlap, TOPIC_OVERLAP_WINDOW_DAYS } from "./topic-overlap.js";
import {
  findIdentityCollision,
  findCaptionDuplicate,
  type CandidateIdentity,
} from "../publish/duplicate-guard.js";
// M-190 — classificador determinístico de "ímã de audiência" (tema de massa).
// O feed de Shorts é descoberta FRIA: 1 em 3 slots é reservado pra candidatos
// de massa (esporte, música, cinema...). Caso motivador: @SakerSport / futebol
// → 6.674 views vs. média 0-1 dos técnicos de IA.
import { classifyAudienceMagnet, nicheAffinity } from "./viral-radar.js";
// M-208 — o ranking passa a olhar o desempenho REAL dos posts da conta.
import {
  performanceBoost,
  buildPerformanceSignal,
  isSlotDeExploracao,
  radarPerfSignalEnabled,
  type PerformanceSignal,
} from "./performance-signal.js";
import { envEnum, envFlag, envInt } from "../config/env.js";
import { isXTrendCandidate } from "../orchestration/x-trends-only.js";
// Fase 14 (1e) — a data REAL do post sai do id da URL; os sinais gravados na
// descoberta (nota do juiz, velocidade, duração, falhas de legenda) vêm do
// módulo dos sinais, que tem o próprio try/catch. Os dois só são usados na
// fila do dono.
import { xPostedAtFromUrl } from "./radar-prescore.js";
import { loadSignals, type RadarSignals } from "./radar-signals.js";
// M-192 — o filtro de produzibilidade do rodízio precisa saber se há MATERIAL,
// não só se a lane existe. Ver loadRadarSupply no fim deste módulo.
import type { RadarSupply } from "../generation/format-rotation.js";

/** Subconjunto de viral_candidates que o autopilot usa (shape do fetch). */
export interface AutoRadarCandidate {
  id: string;
  status: string;
  /** MP4 direto (hoje só Reddit tem). null = não baixável → INUTILIZÁVEL aqui. */
  videoUrl: string | null;
  /**
   * Upvotes (Reddit) / views (YouTube). Agora o CRITÉRIO PRINCIPAL de ranking
   * (normalizado por fonte e combinado com frescor — M-194). Antes era só
   * desempate dentro da mesma fonte; a fonte em si não entra mais na decisão.
   */
  score: number | null;
  /** Frase PT-BR da varredura; null sob 429 → o autopilot gera uma na hora. */
  suggestedPhrase: string | null;
  sourcePlatform: string;
  title: string | null;
  author: string | null;
  /**
   * M-179 — permalink da fonte. O slot de CARROSSEL re-resolve as fotos reais
   * do post por aqui (o banco não guarda a lista de fotos, só o thumb). Ausente
   * no fetch antigo do reel — opcional pra não quebrar callers existentes.
   */
  sourceUrl?: string | null;
  /**
   * M-181 — opinião do juiz quando ele REPROVOU (M-159). Desde o M-181 o
   * candidato reprovado também ganha `suggestedPhrase` pronta (o humano
   * discorda e monta em 1 clique), então a frase deixou de ser o sinal de
   * "aprovado": quem separa é ESTE campo. Não-nulo = o juiz recusou → NENHUMA
   * lane automática pode escolhê-lo (só o clique do dono no painel).
   * Opcional pra não quebrar callers/fixtures antigos (ausente = sem nota).
   */
  judgeNote?: string | null;
  /**
   * M-194 — instante em que o candidato foi descoberto (carimbo do banco).
   * Usado no cálculo de frescor: candidato mais recente leva vantagem sobre
   * um mais antigo com engajamento maior. Opcional pra não quebrar callers e
   * fixtures que não selecionam esta coluna. Ausente → tratado como a MEDIANA
   * da janela (ageHours = meia-vida), não como recém-chegado: candidato sem
   * carimbo é incógnita, não novidade, e não pode furar a fila de um recente.
   */
  discoveredAt?: Date | null;
}

// M-127 — ordem de fonte do mandato (menor = mais prioritário): X > manual
// (curadoria/notícias do fundador) > Reddit > YouTube por último. Fonte nova
// ainda não ranqueada fica acima SÓ do YouTube: o mandato rebaixa o YouTube
// explicitamente, então nada desconhecido deve cair abaixo dele.
//
// M-194 — ATENÇÃO: esta tabela NÃO decide mais o vencedor do picker (isso era
// a violação #2 do mandato do fundador). Ela é mantida exportada porque outros
// módulos podem referenciá-la; mas dentro do bestOf() o critério agora é
// SCORE DE RELEVÂNCIA (engajamento normalizado × decaimento por frescor).
// Kill-switch RADAR_SOURCE_PRIORITY_FALLBACK=1 reverte ao comportamento antigo.
const SOURCE_PRIORITY: Record<string, number> = {
  x: 0,
  manual: 1,
  reddit: 2,
  youtube: 4,
};
const UNKNOWN_SOURCE_PRIORITY = 3;

/**
 * M-198 — Fontes cujo vídeo o motor consegue OBTER, mesmo sem `videoUrl`
 * gravado no candidato.
 *
 * O YouTube entra aqui porque o `assemble-tweet-reel` baixa o clipe na hora
 * (yt-dlp + PO token, infra do M-152d). A descoberta do YouTube usa a API
 * oficial, que não devolve URL de mídia — então o candidato nasce com
 * `video_url` NULL e sempre nasceu; o campo nunca foi sinal de "tem vídeo",
 * só de "a fonte me deu a URL de graça".
 */
const DOWNLOADABLE_SOURCES = new Set(["youtube"]);

/**
 * PURA — o candidato tem material de vídeo utilizável para um reel?
 *
 * FONTE ÚNICA da regra: o picker (quem escolhe) e o `loadRadarSupply` (quem
 * conta se há material para o rodízio sortear reel) PRECISAM responder isto
 * igual. Foi a lição do M-192: lá o filtro de produzibilidade e a contagem de
 * suprimento divergiram, e o resultado foi um filtro que não filtrava nada.
 * Duas cópias da mesma pergunta divergem no primeiro ajuste.
 */
export function isDownloadableSource(c: {
  videoUrl?: string | null;
  sourcePlatform?: string;
}): boolean {
  if (c.videoUrl) return true;
  return DOWNLOADABLE_SOURCES.has(c.sourcePlatform ?? "");
}

/** PURA — rank da fonte pro picker (M-127). Mantida exportada pra compatibilidade
 * com outros módulos; não é mais o critério do bestOf() — veja M-194. */
export function radarSourcePriority(sourcePlatform: string): number {
  return SOURCE_PRIORITY[sourcePlatform] ?? UNKNOWN_SOURCE_PRIORITY;
}

// ============================================================
// M-194 — RANKING POR RELEVÂNCIA (engajamento + frescor).
//
// DIAGNÓSTICO (02/08/2026): os 20 últimos posts vieram TODOS da watchlist fixa
// de 14 contas do X porque o bestOf() usava PRIORIDADE DE FONTE como critério
// primário. Um post do X de ontem com 3 likes batia um vídeo do YouTube com
// 800k views de 2h atrás. Isso violava 3 dos 4 mandatos do fundador:
//   • "sem fontes fixas" — a fonte decidia;
//   • "por engajamento" — o score só desempatava dentro da mesma fonte;
//   • "mais atuais possível" — discoveredAt carimbado mas NUNCA lido.
//
// SOLUÇÃO: scoreRadar = scoreNorm × 1 / (1 + ageHours / halfLife)²
//   • scoreNorm: escala FIXA por fonte (piso/teto por env), não min-max sobre o
//     pool — min-max relativo faria a fonte com 1 candidato vencer sempre.
//   • Decaimento quadrático: em halfLife horas o candidato tem 25% do score;
//     em 2× halfLife tem 11%; em 4× tem 4%. Notícias de IA envelhecem em ~12h.
//   • Sem data (discoveredAt ausente): ageHours = meia-vida (mediana da janela).
//     Dar frescor MÁXIMO nesse caso — como fazia a 1ª versão — não é neutro:
//     faria o candidato sem carimbo ganhar de um recente com carimbo, o oposto
//     do mandato. Os 4 SELECTs agora trazem a coluna, então o caso é raro.
// ============================================================

/**
 * Pisos e tetos de engajamento por fonte (ajustáveis por env sem tocar o código).
 * Fonte desconhecida usa os valores de "reddit" como proxy razoável.
 *
 * Referências da pesquisa (02/08/2026):
 *   Reddit: 100–2000 upvotes no período do radar (subreddits r/aivideo etc.)
 *   YouTube: 50k–1M views para vídeos virais de IA
 *   X (fxtwitter): views variam muito; 1k–500k é razoável pro nicho
 *   manual: curadoria humana → usa os pisos do reddit (sem melhor referência)
 */
// M-195 — ESCALAS DAS FONTES ABERTAS. A diretiva do M-194 é explícita:
// "ao adicionar fonte nova, calibrar piso/teto dela por env ANTES de ligar —
// sem escala o score dela fica incomparável". Sem estas linhas as três fontes
// novas cairiam no fallback (100/2000) e um post do Mastodon com 300 favoritos
// empataria com um vídeo do YouTube de 1M de views.
//
// Os números abaixo são ESTIMATIVA DE ORDEM DE GRANDEZA, não medição — as
// fontes ainda não rodaram uma vez. A régua usada: o TETO é "excepcional para
// aquela rede" e o PISO é "abaixo disso é ruído". Bluesky é uma rede menor que
// o X (um post forte de tech fica na casa dos milhares, não das centenas de
// milhares); o Mastodon é menor ainda e mais técnico (dezenas a centenas);
// o Hacker News raramente passa de ~1000 pontos mesmo no topo da home.
// RECALIBRAR com dado real depois da primeira semana — a telemetria do M-192
// mostra qual fonte está vencendo os slots.
const ENGAGEMENT_FLOOR: Record<string, number> = {
  reddit: 100,
  youtube: 50_000,
  x: 1_000,
  "x-text": 1_000,
  manual: 100,
  bluesky: 50,
  "bluesky-text": 50,
  mastodon: 20,
  "mastodon-text": 20,
  hn: 50,
};
const ENGAGEMENT_CEILING: Record<string, number> = {
  reddit: 2_000,
  youtube: 1_000_000,
  x: 500_000,
  "x-text": 500_000,
  manual: 2_000,
  bluesky: 5_000,
  "bluesky-text": 5_000,
  mastodon: 1_000,
  "mastodon-text": 1_000,
  hn: 1_000,
};
const FALLBACK_FLOOR = 100;
const FALLBACK_CEILING = 2_000;

/**
 * PURA — normaliza o score bruto de uma fonte para [0, 1].
 *
 * Usa min-max linear (não logarítmica) porque a diferença entre viral real
 * (1M views) e mediano (100k views) importa pro picker — log comprimiria demais.
 * O resultado é clampeado em [0, 1] para candidatos fora da faixa esperada.
 *
 * @param rawScore  Valor bruto (upvotes, views, likes). null ou 0 → 0.
 * @param platform  Plataforma de origem (redis env não suportada aqui, usa default).
 */
export function normalizeEngagement(
  rawScore: number | null | undefined,
  platform: string
): number {
  const v = rawScore ?? 0;
  const floor = ENGAGEMENT_FLOOR[platform] ?? FALLBACK_FLOOR;
  const ceiling = ENGAGEMENT_CEILING[platform] ?? FALLBACK_CEILING;
  if (ceiling <= floor) return 0; // guarda contra config inválida
  return Math.min(1, Math.max(0, (v - floor) / (ceiling - floor)));
}

/**
 * Meia-vida padrão do decaimento de frescor (horas). Configurável por env
 * RADAR_HALF_LIFE_HOURS (padrão 12h). Em 12h o score cai pra 25%; em 24h
 * pra 11%; em 48h pra 4% — suficientemente agressivo pra favorecer notícias
 * de IA do dia sem eliminar candidatos de ontem quando não há alternativa.
 */
const DEFAULT_HALF_LIFE_HOURS = 12;

function halfLifeHours(): number {
  const raw = process.env.RADAR_HALF_LIFE_HOURS;
  if (!raw) return DEFAULT_HALF_LIFE_HOURS;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) {
    console.warn(`[radar-autopilot] M-194: RADAR_HALF_LIFE_HOURS=${raw} inválido, usando ${DEFAULT_HALF_LIFE_HOURS}h`);
    return DEFAULT_HALF_LIFE_HOURS;
  }
  return n;
}

/**
 * PURA — score de relevância combinando engajamento normalizado e frescor.
 *
 * Fórmula: scoreNorm × 1 / (1 + ageHours / halfLife)²
 *
 * Sem discoveredAt: ageHours = 0 → frescor = 1.0 (neutro, não punido).
 * O instante atual entra como parâmetro (sem I/O) — a função é pura e testável.
 *
 * @param candidate  Candidato com score e discoveredAt (ambos opcionais).
 * @param now        Referência de tempo do "agora" (puro — sem Date.now() interno).
 * @param halfLife   Meia-vida em horas (padrão lido do env pelo caller).
 */
export function computeRelevanceScore(
  candidate: {
    score: number | null | undefined;
    sourcePlatform: string;
    discoveredAt?: Date | null;
    // M-203 — título e autor entram no ranking. Opcionais: caller antigo
    // (ou fixture) sem eles cai em AFFINITY_UNKNOWN, que é neutro.
    title?: string | null;
    author?: string | null;
    /** M-208 — vocabulário dos posts que furaram o teto de alcance. */
    performanceSignal?: PerformanceSignal | null;
  },
  now: Date,
  halfLife: number = DEFAULT_HALF_LIFE_HOURS
): number {
  const scoreNorm = normalizeEngagement(candidate.score, candidate.sourcePlatform);

  // M-194 — SEM DATA NÃO É "FRESCOR MÁXIMO". A 1ª versão usava ageHours = 0
  // nesse caso e chamava isso de neutro, mas não é: frescor máximo faz um
  // candidato SEM data ganhar de um recente COM data, que é o oposto do
  // mandato ("priorize as notícias mais atuais possível"). Um candidato sem
  // carimbo é uma incógnita, não uma novidade.
  // Neutro de verdade = a mediana da janela de meia-vida: ele não leva prêmio
  // nem castigo e o desempate cai no engajamento, que é conhecido.
  // Na prática isso quase não ocorre — os 4 SELECTs agora trazem discoveredAt
  // (a coluna é notNull defaultNow desde a criação da tabela); o caso restante
  // é fixture de teste ou caller antigo.
  const ageHours = candidate.discoveredAt
    ? Math.max(0, (now.getTime() - candidate.discoveredAt.getTime()) / 3_600_000)
    : halfLife;

  const freshness = 1 / Math.pow(1 + ageHours / halfLife, 2);

  // M-203 — TERCEIRO FATOR: para quem esse conteúdo serve. Sem ele o ranking
  // premiava views de qualquer assunto e a conta crescia com seguidor que não
  // interage com IA. Ver o bloco de doutrina em viral-radar.ts::nicheAffinity.
  const afinidade = nicheAffinity(candidate.title, candidate.author);

  // ── M-208 — QUARTO FATOR: o que JÁ funcionou nesta conta. ─────────────
  // Até aqui o ranking era cego ao próprio resultado: o motor usava o mesmo
  // critério tivesse o post anterior feito 4 ou 1.865 de alcance. O sinal
  // é BÔNUS (1.0 a 1.3), nunca penalidade — quem não casa fica em 1.0 e
  // continua competindo pelos três fatores de sempre. O teto baixo é contra
  // câmara de eco: se perseguir demais o que deu certo, o motor para de
  // explorar e o repertório congela.
  //
  // Ausente (sinal vazio ou slot de exploração) → 1, e o ranking é
  // exatamente o do M-203.
  const desempenho = candidate.performanceSignal
    ? performanceBoost(candidate.title, candidate.performanceSignal)
    : 1;

  return scoreNorm * freshness * afinidade * desempenho;
}

/**
 * PURA — detalhes do score para log auditável (o fundador precisa ver POR QUE
 * um candidato venceu o outro). Retornado junto ao candidato pelo bestOf().
 */
export interface CandidateScoreDebug {
  candidateId: string;
  sourcePlatform: string;
  rawScore: number | null;
  scoreNorm: number;
  ageHours: number;
  relevanceScore: number;
}

// ============================================================
// Fase 14 (1e) — A FILA DO DONO: IDADE REAL E ORDEM NOVA.
//
// DIAGNÓSTICO (02/12/2026): a escolha media a idade pela DESCOBERTA e a
// qualidade pelas views da 1ª leitura. Nos 18 vídeos do X dos últimos 14
// dias o post já tinha de 11 a 43 h (mediana 22 h) quando o motor o achou —
// para o frescor ele "nascia" ali. E a descoberta passou a gravar (itens 1c e
// 1d) o que separa o vídeo que prende do que só é grande: a nota do juiz
// ("quanto uma pessoa leiga pararia para ver"), as views por hora, a duração.
//
// O QUE MUDA — só sob options.xTrendsOnly (conta do dono). Cliente não lê
// nada disto e escolhe exatamente como antes:
//   • IDADE REAL (RADAR_REAL_AGE, on): a idade conta da data do post, lida do
//     id da URL (xPostedAtFromUrl); na falta dela, a posted_at gravada; sem
//     as duas, a descoberta — NUNCA idade 0 ("sem data não é frescor máximo",
//     M-194). Acima de RADAR_MAX_TWEET_AGE_HOURS (72; 0 = sem teto) o post
//     não entra na fila automática. Nada é apagado e o clique em /radar não
//     muda (esta fila é só a do piloto automático).
//   • ORDEM NOVA (RADAR_RANK_V2: off | shadow | on, default on):
//       rank = nota/10 × frescor(idade real) × velocidade × preferênciaDeDuração × pesoDaClasse
//     para quem tem nota, velocidade e duração gravadas. Quem não tem cai no
//     computeRelevanceScore, intacto (caminho antigo e de rollback), e entra
//     na ordem nova pela POSIÇÃO que ele lhe dá entre os que têm os sinais
//     (escalaPelaPosicao). Vídeo acima de 180 s sai da fila da ordem nova.
//     shadow = decide a ordem antiga e o log mostra as duas.
//   • FALHAS DE LEGENDA (a montagem conta — item 2b): 2 ou mais = metade da
//     prioridade; 3 ou mais = fora da fila automática. Valem em qualquer modo
//     da ordem: é o que impede o mesmo vídeo de voltar à montagem para sempre
//     (o M-240 devolve à fila o candidato cuja legenda falhou).
// O predicado da fila é UM só (elegivelNaFilaAutomatica): o picker e a
// contagem de suprimento perguntam a ele — lição do M-192/M-198. O que as
// regras novas tiram da fila sai numa linha de log por leitura de suprimento
// e por escolha (linhaForaDaFila): o painel /radar segue mostrando esses
// cards como 'new', e sem a linha o slot vazio não teria pista.
// ============================================================

/** Teto padrão de idade (h) do post na fila automática do dono. */
export const IDADE_MAXIMA_PADRAO_H = 72;

/** Vídeo mais longo que isso (s) sai da fila da ordem nova. */
export const DURACAO_MAXIMA_S = 180;

/** Falhas de legenda a partir das quais o candidato perde metade da prioridade. */
export const FALHAS_DE_LEGENDA_PENALIDADE = 2;

/** Falhas de legenda a partir das quais o candidato sai da fila automática. */
export const FALHAS_DE_LEGENDA_FORA = 3;

/** RADAR_RANK_V2: off = ordem antiga; shadow = decide a antiga e loga a nova; on = decide a nova. */
export type ModoOrdemNova = "off" | "shadow" | "on";

/** As regras da fila do dono, como as flags as definem. */
export interface RegrasDaFilaDoDono {
  /** RADAR_REAL_AGE — a idade conta da data do post, não da descoberta. */
  idadeReal: boolean;
  /** RADAR_MAX_TWEET_AGE_HOURS — acima disso o post fica fora da fila automática (0 = sem teto). */
  idadeMaximaH: number;
  /** RADAR_RANK_V2. */
  ordemNova: ModoOrdemNova;
}

/** Lê as flags da fila do dono. Valor torto → aviso no log e o default (envFlag/envInt/envEnum). */
export function regrasDaFilaDoDono(): RegrasDaFilaDoDono {
  return {
    idadeReal: envFlag("RADAR_REAL_AGE", true),
    idadeMaximaH: envInt("RADAR_MAX_TWEET_AGE_HOURS", IDADE_MAXIMA_PADRAO_H),
    ordemNova: envEnum("RADAR_RANK_V2", ["off", "shadow", "on"] as const, "on"),
  };
}

/**
 * Os sinais gravados que a fila do dono usa (uma linha da tabela de apoio do
 * item 1c, lida por loadSignals). Tudo opcional: campo vazio = não sei.
 */
export type SinaisDaFila = Partial<
  Pick<
    RadarSignals,
    "postedAt" | "durationS" | "vph" | "judgeScore" | "judgeClass" | "legendFailures"
  >
>;

/** O que o predicado da fila lê de um candidato (linha de viral_candidates). */
export interface CandidatoDaFila {
  /** Chave dos sinais gravados. */
  id?: string;
  /** Ausente = a linha veio de consulta que já filtra 'new' (loadRadarSupply). */
  status?: string;
  videoUrl?: string | null;
  sourcePlatform?: string;
  judgeNote?: string | null;
  title?: string | null;
  author?: string | null;
  /** Link do post — a data real sai do id. */
  sourceUrl?: string | null;
  discoveredAt?: Date | null;
}

/** O contexto em que o predicado responde. */
export interface ContextoDaFila {
  /** Conta do dono sob X_TRENDS_ONLY. false = cliente: só as regras de antes. */
  xTrendsOnly?: boolean;
  /** Sinais gravados por id do candidato — só têm efeito na fila do dono. */
  sinais?: ReadonlyMap<string, SinaisDaFila>;
  agora: Date;
  /** Ausente → as flags de agora (regrasDaFilaDoDono). */
  regras?: RegrasDaFilaDoDono;
}

/** Os sinais gravados do candidato, se houver. */
function sinaisGravadosDe(
  c: { id?: string },
  sinais: ReadonlyMap<string, SinaisDaFila> | undefined
): SinaisDaFila | undefined {
  return c.id && sinais ? sinais.get(c.id) : undefined;
}

/** Falhas de legenda gravadas (sem linha ou campo torto = 0). */
function falhasDeLegenda(gravados: SinaisDaFila | undefined): number {
  const n = gravados?.legendFailures;
  return typeof n === "number" && Number.isFinite(n) ? n : 0;
}

/**
 * PURA — de quando conta a idade do candidato na fila do dono.
 *
 * Com a idade real: a data do post lida do id da URL; na falta dela, a
 * posted_at gravada na descoberta; sem as duas — e com RADAR_REAL_AGE=off —
 * a data da descoberta, como antes. Devolve null/undefined só quando não há
 * data NENHUMA (fixture, caller antigo): quem ordena trata como a mediana da
 * janela, nunca como idade 0. xPostedAtFromUrl devolve null para "não sei"
 * de propósito — o atalho idadeEmHoras(NaN) daria 0, frescor máximo.
 */
export function referenciaDeIdade(
  c: Pick<CandidatoDaFila, "sourceUrl" | "discoveredAt">,
  gravados: SinaisDaFila | undefined,
  idadeReal: boolean
): Date | null | undefined {
  if (idadeReal) {
    const doId = xPostedAtFromUrl(c.sourceUrl);
    if (doId) return doId;
    const postadoEm = gravados?.postedAt;
    if (postadoEm instanceof Date && Number.isFinite(postadoEm.getTime())) return postadoEm;
  }
  return c.discoveredAt;
}

/** PURA — idade em horas desde a referência; null = sem data (NÃO é idade 0). */
export function idadeNaFilaH(
  referencia: Date | null | undefined,
  agora: Date
): number | null {
  if (!referencia) return null;
  const ms = agora.getTime() - referencia.getTime();
  return Number.isFinite(ms) ? Math.max(0, ms / 3_600_000) : null;
}

/**
 * Por que o candidato ficou FORA da fila automática. Os quatro primeiros
 * motivos são as regras de antes (o tema, só na fila do dono); os três do fim
 * são as regras do 1e, só na fila do dono.
 */
export type MotivoForaDaFila =
  /** Não está 'new'. */
  | "status"
  /** Sem vídeo baixável (M-198). */
  | "sem-material"
  /** O juiz reprovou: judge_note gravada (M-181). */
  | "juiz-reprovou"
  /** Fila do dono: não é vídeo do X sobre IA (M-239). */
  | "fora-do-tema"
  /** Fila do dono: FALHAS_DE_LEGENDA_FORA ou mais montagens sem legenda. */
  | "falhas-de-legenda"
  /** Fila do dono: idade real acima do teto (RADAR_MAX_TWEET_AGE_HOURS). */
  | "idade"
  /** Fila do dono, com a ordem nova decidindo: vídeo acima de DURACAO_MAXIMA_S. */
  | "duracao";

/**
 * PURA — o candidato entra na FILA AUTOMÁTICA do slot de reel?
 *
 * PREDICADO ÚNICO: o picker (pickAutoRadarCandidate) e a contagem de
 * suprimento (summarizeRadarSupply, que o rodízio e a guarda diária usam)
 * perguntam a esta função — duas cópias da mesma pergunta divergem no
 * primeiro ajuste (M-192/M-198: o painel dizia que havia material quando o
 * picker não achava nada). Fica de fora só o que depende do slot (assunto já
 * coberto, mesmo vídeo de um já usado), que o picker confere depois.
 *
 * Conta de cliente (`xTrendsOnly` falso): as regras de antes, nada mais.
 * Fila do dono: + vídeo do X sobre IA, falhas de legenda, teto de idade real
 * e — com a ordem nova decidindo — o teto de duração. O motivo de cada
 * exclusão vem de motivoForaDaFilaAutomatica (a mesma pergunta, com a
 * resposta por extenso).
 */
export function elegivelNaFilaAutomatica(
  c: CandidatoDaFila,
  contexto: ContextoDaFila
): boolean {
  return motivoForaDaFilaAutomatica(c, contexto) === null;
}

/**
 * PURA — por que o candidato está fora da fila automática; null = está nela.
 * É o predicado da fila (elegivelNaFilaAutomatica pergunta a esta função) com
 * o motivo da exclusão — a primeira regra que barra, na ordem abaixo.
 */
export function motivoForaDaFilaAutomatica(
  c: CandidatoDaFila,
  contexto: ContextoDaFila
): MotivoForaDaFila | null {
  // Só 'new' (aguardando triagem); 'building'/'used'/'dismissed'/'failed' nunca.
  if (c.status !== undefined && c.status !== "new") return "status";
  // M-198 — MATERIAL BAIXÁVEL, não "material já baixado".
  //
  // O picker exigia `videoUrl` preenchido, mas o assemble-tweet-reel BAIXA o
  // vídeo do YouTube na hora (aceita candidato sem videoUrl quando
  // sourcePlatform === 'youtube'). O montador sabia fazer e o picker nunca
  // deixava chegar lá.
  //
  // CUSTO MEDIDO (05/08): 7 candidatos do YouTube parados com 86k-836k views
  // — Bruce Lee, Ghost Rider, Ramayan, "Elon Musk então vs agora" — e outros
  // 13 já tinham expirado sem uso, com fail_reason literal "expirado". São
  // exatamente os temas de MASSA que a descoberta fria do Shorts/TikTok exige
  // (o Short de futebol fez 6.674 views contra 0-1 dos técnicos de IA).
  // O download funciona: 3 candidatos do YouTube já viraram post em 23/07,
  // sem falha — mas pelo caminho MANUAL, porque o automático os barrava aqui.
  if (!isDownloadableSource(c)) return "sem-material";
  // M-181 — juiz reprovou (judgeNote gravada) → fora da lane AUTOMÁTICA.
  if (c.judgeNote) return "juiz-reprovou";
  if (!contexto.xTrendsOnly) return null;

  // ── Daqui para baixo, só a fila do dono. ──
  // M-239 — conta do dono sob X_TRENDS_ONLY: só vídeo do X sobre IA.
  if (!isXTrendCandidate(c)) return "fora-do-tema";
  const regras = contexto.regras ?? regrasDaFilaDoDono();
  const gravados = sinaisGravadosDe(c, contexto.sinais);
  // Fase 14 (1e) — a legenda falhou de novo e de novo: o vídeo não volta
  // sozinho à montagem (o clique em /radar continua podendo).
  if (falhasDeLegenda(gravados) >= FALHAS_DE_LEGENDA_FORA) return "falhas-de-legenda";
  // Fase 14 (1e) — teto de idade REAL. Sem a data do post vale a descoberta,
  // que é limite INFERIOR da idade: descoberto há mais de 72 h, o post tem
  // mais de 72 h com certeza. Sem data nenhuma não há o que provar: fica.
  if (regras.idadeReal && regras.idadeMaximaH > 0) {
    const idade = idadeNaFilaH(referenciaDeIdade(c, gravados, true), contexto.agora);
    if (idade !== null && idade > regras.idadeMaximaH) return "idade";
  }
  // Fase 14 (1e) — vídeo acima de 180 s: a ordem nova não o quer. Regra da
  // ordem nova; com ela fora de decisão (off/shadow) a fila é a de antes.
  if (regras.ordemNova === "on") {
    const duracao = gravados?.durationS;
    if (typeof duracao === "number" && Number.isFinite(duracao) && duracao > DURACAO_MAXIMA_S) {
      return "duracao";
    }
  }
  return null;
}

/** Quantos candidatos as regras do 1e tiraram da fila automática do dono, por regra. */
export interface ForaDaFilaDoDono {
  /** Idade real acima do teto (RADAR_MAX_TWEET_AGE_HOURS). */
  idade: number;
  /** FALHAS_DE_LEGENDA_FORA ou mais montagens sem legenda. */
  legenda: number;
  /** Acima de DURACAO_MAXIMA_S — só com a ordem nova decidindo. */
  duracao: number;
}

/**
 * PURA — conta, pelo predicado da fila, o que as regras do 1e tiraram da fila
 * automática do dono (as regras de antes — status, material, juiz, tema — não
 * entram: já eram assim). Conta de cliente: tudo 0.
 */
export function contarForaDaFila(
  candidatos: ReadonlyArray<CandidatoDaFila>,
  contexto: ContextoDaFila
): ForaDaFilaDoDono {
  const fora: ForaDaFilaDoDono = { idade: 0, legenda: 0, duracao: 0 };
  if (!contexto.xTrendsOnly) return fora;
  // As flags lidas uma vez para a lista toda.
  const ctx: ContextoDaFila = { ...contexto, regras: contexto.regras ?? regrasDaFilaDoDono() };
  for (const c of candidatos) {
    const motivo = motivoForaDaFilaAutomatica(c, ctx);
    if (motivo === "idade") fora.idade++;
    else if (motivo === "falhas-de-legenda") fora.legenda++;
    else if (motivo === "duracao") fora.duracao++;
  }
  return fora;
}

/**
 * PURA — a linha de log do que as regras do 1e tiraram da fila do dono, por
 * regra. Sai uma por leitura de suprimento (rodízio e guarda diária) e uma
 * por escolha: o /radar segue listando esses cards como 'new', e é por esta
 * linha que se explica o slot vazio com material no painel (M-192/M-198).
 */
export function linhaForaDaFila(
  fora: ForaDaFilaDoDono,
  regras: RegrasDaFilaDoDono,
  onde: "suprimento" | "escolha"
): string {
  const teto =
    regras.idadeReal && regras.idadeMaximaH > 0
      ? `acima de ${regras.idadeMaximaH} h de idade real`
      : "acima do teto de idade (sem teto)";
  return (
    `[radar-autopilot] Fase 14 (1e) fora da fila automática (${onde}): ` +
    `${fora.idade} ${teto}, ` +
    `${fora.legenda} com ${FALHAS_DE_LEGENDA_FORA} ou mais falhas de legenda, ` +
    `${fora.duracao} acima de ${DURACAO_MAXIMA_S} s`
  );
}

/** PURA — velocidade da ordem nova: clamp(log10(1 + vph) / 4, 0,2, 1). 10 mil views/h já é o teto. */
export function velocidadeDaFila(vph: number): number {
  const v = Number.isFinite(vph) && vph > 0 ? vph : 0;
  return Math.min(1, Math.max(0.2, Math.log10(1 + v) / 4));
}

/**
 * PURA — preferência de duração: 1 até 60 s, 0,8 até 120 s, 0,6 até 180 s.
 * Acima disso 0 — o predicado da fila já tirou o vídeo (DURACAO_MAXIMA_S).
 */
export function preferenciaDeDuracao(duracaoS: number): number {
  if (!(duracaoS <= DURACAO_MAXIMA_S)) return 0;
  if (duracaoS <= 60) return 1;
  if (duracaoS <= 120) return 0.8;
  return 0.6;
}

/**
 * PURA — peso da classe que o juiz deu ao conteúdo. 1 para todas até a
 * Etapa 4: o item 4c (classWeights, a partir do desempenho por classe) entra
 * AQUI. O peso entra só no rank novo de quem tem os sinais; quem não tem
 * entra pela posição entre eles (ver escalaPelaPosicao).
 */
export function pesoDaClasse(_classe: string | null | undefined): number {
  return 1;
}

/** A classe gravada é uma das que o juiz da descoberta SEMPRE reprova (item 1d)? */
function classeDaReprovacao(classe: string | null | undefined): boolean {
  return (
    typeof classe === "string" &&
    (JUDGE_CLASSES_BARRADAS as readonly string[]).includes(classe)
  );
}

/** O que a ordem nova precisa saber de um candidato. */
export interface EntradaDaOrdemNova {
  /** Nota do juiz, de 0 a 10. */
  notaJuiz: number;
  /** Idade em horas (idade real); null = sem data. */
  idadeH: number | null;
  /** Views por hora de vida. */
  vph: number;
  /** Duração do vídeo, em segundos. */
  duracaoS: number;
  /** Classe do juiz. */
  classe?: string | null;
}

/**
 * PURA — os sinais gravados bastam para a ordem nova? null = não: o candidato
 * vai pelo caminho antigo (computeRelevanceScore). Faltando qualquer um dos
 * três números, a conta da ordem nova não tem como sair honesta:
 *   • nota vazia = SEM NOTA (juiz de antes, juiz novo desligado ou resposta
 *     sem o campo — item 1d). Não é nota 0;
 *   • vph vazio = velocidade DESCONHECIDA (views que a fonte não mandou —
 *     item 1c). Não é a velocidade mínima;
 *   • duração vazia = sem a preferência de duração.
 *
 * Revisão do 1e — nota de classe BARRADA também é "sem nota". O juiz da
 * descoberta sempre reprova anuncio-corporativo, para-desenvolvedor e
 * pessoa-falando (item 1d), e o reprovado é gravado como dispensado: numa
 * fila de 'new' essa classe só aparece no link que o dono colou de novo no
 * /radar (M-131 revive o dispensado; colar de novo é INTENÇÃO). A nota dele é
 * a da reprovação — opinião do passado, como a judge_note que o revive limpa
 * (M-159) — e o deixaria em último na fila. Quando o juiz do painel aprova,
 * o enrich-radar-candidate apaga a classe e a nota da descoberta
 * (clearJudgeVerdict), o que cobre também a reprovação por relevant=false
 * com outra classe; esta regra cobre a janela até lá e o paste em que o
 * fxtwitter falhou (sem enrich).
 */
export function entradaDaOrdemNova(
  gravados: SinaisDaFila | undefined,
  idadeH: number | null
): EntradaDaOrdemNova | null {
  if (!gravados) return null;
  const { judgeScore, vph, durationS } = gravados;
  if (typeof judgeScore !== "number" || !Number.isFinite(judgeScore)) return null;
  if (classeDaReprovacao(gravados.judgeClass)) return null;
  if (typeof vph !== "number" || !Number.isFinite(vph) || vph < 0) return null;
  if (typeof durationS !== "number" || !Number.isFinite(durationS) || durationS <= 0) {
    return null;
  }
  return {
    notaJuiz: judgeScore,
    idadeH,
    vph,
    duracaoS: durationS,
    classe: gravados.judgeClass ?? null,
  };
}

/**
 * PURA — rank da ordem nova:
 * `nota/10 × frescor(idade) × velocidade × preferênciaDeDuração × pesoDaClasse`.
 *
 * O frescor é o MESMO do computeRelevanceScore (1 / (1 + idade/meia-vida)²,
 * meia-vida de RADAR_HALF_LIFE_HOURS), com a mesma idade. Sem data, a
 * mediana da janela (idade = meia-vida), como lá. Quem não tem os sinais
 * entra nesta escala pela posição (ver escalaPelaPosicao).
 */
export function rankDaOrdemNova(
  e: EntradaDaOrdemNova,
  meiaVidaH: number = DEFAULT_HALF_LIFE_HOURS
): number {
  const nota = Math.min(10, Math.max(0, e.notaJuiz)) / 10;
  const idade = e.idadeH ?? meiaVidaH;
  const frescor = 1 / Math.pow(1 + idade / meiaVidaH, 2);
  return (
    nota *
    frescor *
    velocidadeDaFila(e.vph) *
    preferenciaDeDuracao(e.duracaoS) *
    pesoDaClasse(e.classe)
  );
}

/**
 * PURA — leva a relevância ANTIGA (computeRelevanceScore) de quem não tem os
 * sinais para a escala da ordem nova PELA POSIÇÃO NA FILA: entre os
 * candidatos da mesma fila que têm os sinais, ele fica no MESMO lugar em que
 * a régua antiga o põe. Devolve a conversão (relevância antiga → valor na
 * ordem nova); null = não há com o que comparar, e a fila inteira fica na
 * régua antiga.
 *
 * POR QUE: as duas contas não falam a mesma língua. A antiga é LINEAR nas
 * views (régua do X de 1 mil a 500 mil: 5 mil valem 0,008 e 100 mil, 0,2);
 * a nova comprime (nota 8 a 9 entre os aprovados, velocidade em log que
 * satura em 10 mil views/h). Comparadas cruas, o vídeo COM sinais ganharia
 * sempre do vídeo SEM — só por ter sinais. E a razão entre as duas varia
 * com o inverso das views, então nenhum fator único as alinha: a 1ª versão
 * (a mediana de novo ÷ antigo — revisão do 1e) jogava o sem sinais para as
 * pontas da fila quando as views eram dispersas (com sinais 100 mil e 6 mil,
 * o sem sinais de 15 mil passava na frente do de 100 mil).
 *
 * COMO: os valores antigos e os novos de quem tem os sinais, cada lista em
 * ordem crescente. O sem sinais que cai entre o k-ésimo e o (k+1)-ésimo
 * valor antigo recebe um valor entre o k-ésimo e o (k+1)-ésimo valor novo —
 * a mesma fração do caminho, em escala logarítmica (as views variam em
 * ordens de grandeza). Abaixo do menor ou acima do maior, a proporção do
 * vizinho da ponta. Assim:
 *   • com um só candidato com sinais, decide a régua antiga;
 *   • com vários, a ordem nova ordena os que têm sinais entre si, e o sem
 *     sinais acima de k deles na régua antiga fica acima de k deles na nova
 *     — não ganha nem perde lugar só por não ter sinais;
 *   • entre dois sem sinais, a régua antiga nunca é invertida.
 *
 * Só entram pares de número positivo e finito (nota 0, views abaixo do piso
 * da régua antiga ficam de fora). As falhas de legenda (×0,5) entram depois,
 * candidato a candidato: a posição é a da qualidade, não a da penalidade.
 */
export function escalaPelaPosicao(
  pares: ReadonlyArray<{ novo: number; antigo: number }>
): ((antigo: number) => number) | null {
  const validos = pares.filter(
    (p) =>
      Number.isFinite(p.novo) && Number.isFinite(p.antigo) && p.novo > 0 && p.antigo > 0
  );
  if (validos.length === 0) return null;
  const antigos = validos.map((p) => p.antigo).sort((a, b) => a - b);
  const novos = validos.map((p) => p.novo).sort((a, b) => a - b);
  const ultimo = antigos.length - 1;
  return (antigo: number): number => {
    // Relevância 0 (views abaixo do piso da régua): o fim da fila, como lá.
    if (!(antigo > 0) || !Number.isFinite(antigo)) return 0;
    if (antigo <= antigos[0]) return novos[0] * (antigo / antigos[0]);
    if (antigo >= antigos[ultimo]) return novos[ultimo] * (antigo / antigos[ultimo]);
    // antigos[k] <= antigo < antigos[k + 1] — os dois vizinhos, distintos.
    let k = 0;
    while (antigos[k + 1] <= antigo) k++;
    const fracao = Math.log(antigo / antigos[k]) / Math.log(antigos[k + 1] / antigos[k]);
    return novos[k] * Math.pow(novos[k + 1] / novos[k], fracao);
  };
}

/** O que cada ordem escolheu na fila do dono (para o log e os testes). */
export interface OrdemDaFila<T> {
  modo: ModoOrdemNova;
  /** A escolha da ordem antiga (computeRelevanceScore, idade real). */
  antiga: T | null;
  /** A escolha da ordem nova. */
  nova: T | null;
  /** Candidatos na fila (ordem antiga). */
  fila: number;
  /** Quantos deles têm nota, velocidade e duração gravadas. */
  comSinais: number;
}

/** PURA — a linha de log de uma escolha: o que cada ordem escolheria, lado a lado. */
export function linhaDaOrdemNova(ordem: OrdemDaFila<{ id?: string }>): string {
  const id = (c: { id?: string } | null) => (c ? c.id ?? "(sem id)" : "nenhum");
  const mesma = ordem.antiga === ordem.nova;
  return (
    `[radar-autopilot] Fase 14 (1e) ordem da fila (${ordem.modo}): ` +
    `antiga → ${id(ordem.antiga)} · nova → ${id(ordem.nova)} ` +
    `(${mesma ? "a mesma" : "diferentes"}) · decide a ${ordem.modo === "on" ? "nova" : "antiga"} · ` +
    `${ordem.comSinais} de ${ordem.fila} na fila com nota, velocidade e duração`
  );
}

// ============================================================
// M-190 — COTA DE ÍMÃ DE AUDIÊNCIA: 1 slot em cada 3 é reservado pra
// candidatos de TEMA DE MASSA (esporte, música, cinema...). Motivação:
// todos os 18 Shorts técnicos de IA fizeram 0-1 view no feed de Shorts;
// o único de massa (IA + futebol, @SakerSport) fez 6.674 views com 70.3%
// de retenção. O feed de Shorts é DESCOBERTA FRIA — jargão técnico não
// prende o brasileiro aleatório.
//
// COMO A COTA É DECIDIDA (e por que não é um contador):
//   olha as 3 legendas mais recentes e classifica cada uma. Se MENOS de 1 em 3
//   foi de tema de massa, este slot é de massa; senão segue técnico normal.
//   Sem candidato de massa disponível → cai pro técnico (slot nunca fica vazio).
//   A 1ª versão usava um índice de slot, mas ele chegava sempre 0 do enqueue e
//   TODO slot virava de massa. Histórico não depende de ninguém propagar nada.
//
// Kill-switch: RADAR_MASS_QUOTA_ENABLED=0 desabilita a cota (todos os slots
// seguem o algoritmo técnico original, M-127).
// ============================================================

/**
 * M-190 — Resultado do pick com informação de trilha para log auditável.
 * O caller (que tem acesso ao logger do Trigger) registra `massTrack`.
 */
export interface PickAutoRadarResult<T> {
  candidate: T | null;
  /** Trilha efetiva usada: 'massa' | 'tecnico' | 'cota-sem-massa' | 'desligado'. */
  massTrack: "massa" | "tecnico" | "cota-sem-massa" | "desligado";
  /** Motivo legível quando a cota de massa não foi atendida. */
  massTrackReason?: string;
  /**
   * Fase 14 (1e) — só na fila do dono com RADAR_RANK_V2 em shadow ou on: o
   * que cada ordem escolheu (o caller loga numa linha — linhaDaOrdemNova).
   */
  ordem?: OrdemDaFila<T>;
}

/**
 * PURA — escolhe o melhor candidato UTILIZÁVEL do lote: status 'new' (aguardando
 * triagem; 'building'/'used'/'dismissed'/'failed' nunca entram) e videoUrl
 * presente (baixável — fonte sem resolução fica pra curadoria manual).
 * Ordenação (M-127): PRIORIDADE DE FONTE antes do score — 'x' > 'manual' >
 * 'reddit' > 'youtube' (mandato do fundador: tweet-reel do X é o 1º degrau da
 * escada; score alto no YouTube NÃO fura a fila). Dentro da mesma fonte, MAIOR
 * score; empate total → o primeiro na ordem recebida (ordem de descoberta).
 * Retorna null quando nada serve (o chamador desce pro 2º degrau: reel b-roll).
 *
 * M-185 — `recentCaptions`: legendas dos posts publicados/agendados dos últimos
 * TOPIC_OVERLAP_WINDOW_DAYS dias. Quando fornecidas, candidatos cujo assunto
 * colide com posts recentes são pulados (trava determinística, sem IA). Se TODOS
 * os candidatos colidirem, retorna null e o slot cai na geração normal.
 * Caso motivador: Jensen Huang / IA aberta publicado 25/07 → 26/07 quase igual.
 *
 * M-190 — COTA DE TEMA DE MASSA (1 em cada 3), decidida pelo HISTÓRICO.
 * Regra do fundador (30/07/2026) depois da prova real: o mesmo pipeline fez
 * 6.674 views no Shorts com "IA homenageia lendas do futebol" (@SakerSport) e
 * 0-1 view com "MiniMax H3", "Flux 3", "Unitree G1". O feed de Shorts e o do
 * TikTok são DESCOBERTA FRIA — jargão técnico não segura desconhecido; o
 * Instagram tolera porque entrega aos seguidores do nicho primeiro.
 *
 * A cota é derivada das `recentCaptions` (as mesmas que o M-185 já traz até
 * aqui) e NÃO de um contador de slot. A primeira versão usava `slotIndex % 3`,
 * mas o índice chegava sempre 0 do enqueue e TODO slot virava slot de massa —
 * o oposto do pedido. Índice propagado por N camadas quebra silenciosamente
 * assim que um caller esquece de passá-lo; o histórico está sempre certo e é
 * auto-corrigente (se a cota atrasou, o próximo slot puxa massa sozinho).
 * `slotIndex` fica aceito e ignorado só para não quebrar callers existentes.
 * Kill-switch: RADAR_MASS_QUOTA_ENABLED=0.
 */
export function pickAutoRadarCandidate<
  T extends Pick<
    AutoRadarCandidate,
    "status" | "videoUrl" | "score" | "sourcePlatform" | "judgeNote" | "title" | "suggestedPhrase"
  > & {
    audienceMagnet?: boolean;
    discoveredAt?: Date | null;
    // M-203 — o autor entra no ranking junto com o título (um handle como
    // "@SakerSport" classifica esporte sozinho). Opcional e não obrigatório
    // no Pick de propósito: fixture antiga sem autor continua compilando.
    author?: string | null;
    // Fase 14 (1e) — só a fila do dono lê: o id (chave dos sinais gravados)
    // e o link do post (a data real sai do id). Opcionais pelo mesmo motivo.
    id?: string;
    sourceUrl?: string | null;
  },
>(
  candidates: readonly T[],
  recentCaptions: readonly string[] = [],
  slotIndex: number = 0,
  /**
   * M-194 — instante de "agora" para o cálculo de frescor. Entra como
   * parâmetro para manter a função PURA e testável (sem Date.now() interno).
   * Ausente → usa new Date() — o caller de produção pode omitir.
   */
  now?: Date,
  /**
   * M-197 — candidatos que JÁ viraram post (ou estão virando). Um candidato
   * que compartilhe vídeo ou post citado com qualquer um deles é a MESMA
   * notícia com outro comentarista na frente. Default [] mantém os callers
   * antigos e os testes existentes intactos.
   */
  usadosRecentes: readonly CandidateIdentity[] = [],
  /**
   * M-208 — vocabulário dos posts que furaram o teto de alcance nesta conta.
   * Ausente → o ranking é exatamente o do M-203 (nada muda).
   *
   * A COTA DE EXPLORAÇÃO vive aqui: `isSlotDeExploracao(slotIndex)` zera o
   * sinal no primeiro slot do dia. Sem isso o motor perseguiria só o que já
   * deu certo e o repertório congelaria — foi o risco que a revisão
   * adversarial levantou, e é real: o vocabulário se forma de ~27 posts.
   */
  performanceSignal?: PerformanceSignal | null,
  /**
   * M-239 — `xTrendsOnly`: conta do dono com X_TRENDS_ONLY ligada. Só entra
   * candidato que passa isXTrendCandidate (fonte 'x' + vídeo + tema de IA) e a
   * cota de massa M-190 fica desligada (massa sem sinal de IA é o oposto do
   * pedido). Ausente/false → ranking idêntico ao anterior.
   *
   * Fase 14 (1e) — `sinais`: os sinais gravados por id do candidato (o fetch
   * lê para o dono). Só valem com `xTrendsOnly`: idade real, teto de idade,
   * ordem nova e falhas de legenda (ver o bloco "A FILA DO DONO"). Sem
   * `xTrendsOnly` são ignorados e a escolha é a de antes.
   */
  options?: { xTrendsOnly?: boolean; sinais?: ReadonlyMap<string, SinaisDaFila> }
): PickAutoRadarResult<T> {
  const xTrendsOnly = options?.xTrendsOnly === true;
  // Slot de exploração ignora o desempenho passado de propósito.
  const sinal = isSlotDeExploracao(slotIndex) ? null : performanceSignal ?? null;
  // M-194 — o instante atual entra como parâmetro (função pura; sem Date.now()
  // interno). O caller do fetch passa `now` explícito; pickAutoRadarCandidate
  // aceita `now` opcional (default = Date.now()) para testes determinísticos.
  const nowRef = now ?? new Date();
  // Fase 14 (1e) — as regras novas e os sinais gravados só existem na fila do
  // dono. Para cliente os dois ficam vazios e nada abaixo muda.
  const regrasDono = xTrendsOnly ? regrasDaFilaDoDono() : undefined;
  const gravados = xTrendsOnly ? options?.sinais : undefined;
  // A fila da ordem ANTIGA não tem o teto de duração (regra da ordem nova —
  // ver filaNova mais abaixo).
  const contexto: ContextoDaFila = {
    xTrendsOnly,
    sinais: gravados,
    agora: nowRef,
    regras: regrasDono ? { ...regrasDono, ordemNova: "off" } : undefined,
  };
  // Primeiro, aplica a trava M-185: monta a lista de candidatos elegíveis SEM
  // colisão de assunto. A prioridade de fonte ainda decide a ordem final.
  const eligible: T[] = [];
  for (const c of candidates ?? []) {
    // Predicado ÚNICO da fila automática — o mesmo da contagem de suprimento
    // (summarizeRadarSupply): status 'new', material baixável (M-198), juiz
    // não reprovou (M-181) e, na fila do dono, vídeo do X de IA (M-239),
    // falhas de legenda e teto de idade real (1e).
    if (!elegivelNaFilaAutomatica(c, contexto)) continue;
    // M-197 — IDENTIDADE EXATA: mesmo vídeo ou mesmo post citado que algo já
    // usado = mesma notícia, por mais diferente que o texto do autor seja.
    // Sem limiar e sem heurística — é igualdade de um id que a plataforma de
    // origem atribuiu, então não existe falso positivo aqui.
    if (usadosRecentes.length > 0) {
      if (findIdentityCollision(c, usadosRecentes as CandidateIdentity[])) {
        continue;
      }
    }
    // M-185 — trava anti-repetição de assunto: candidato sobre evento já
    // coberto nos últimos TOPIC_OVERLAP_WINDOW_DAYS dias é pulado.
    if (recentCaptions.length > 0) {
      // Texto do candidato: título preferido (tem entidades); frase de reconto
      // como fallback (também carrega o assunto); sem nenhum → não bloqueamos.
      const candText = c.title ?? c.suggestedPhrase ?? "";
      if (candText) {
        const overlap = detectTopicOverlap(candText, recentCaptions as string[]);
        if (overlap.collides) {
          // Log [radar] M-185: emitido pelo CALLER (que tem o logger do Trigger)
          // pra não acoplar este módulo puro ao logger da infra.
          continue;
        }
        // ── M-202 — A VERIFICAÇÃO DE DUPLICATA VIVE AQUI, NÃO NO PUBLISH ──
        //
        // Mandato do fundador (08/08): "o juiz deveria verificar ANTES de
        // puxar o conteúdo pro postador... não deixaria as redes sem
        // postagens". Aqui é o ponto certo: se este candidato repete assunto,
        // o `continue` faz o picker seguir para o PRÓXIMO — o slot é
        // preenchido por outro material, em vez de morrer no fim da esteira.
        //
        // Régua mais forte que a do M-185: `compareCaptions` tira os appends
        // do motor (M-197b) e o vocabulário genérico do nicho (M-202), então
        // o que resta são ENTIDADES — e nome próprio atravessa idioma, o que
        // faz o título em inglês do candidato casar com a legenda em
        // português do post recente. Era esse cruzamento EN×PT que fazia o
        // M-185 sozinho ser cego.
        const dup = findCaptionDuplicate(
          candText,
          recentCaptions.map((cap, i) => ({ id: String(i), caption: cap }))
        );
        if (dup) continue;
      }
    }
    eligible.push(c);
  }

  const hl = halfLifeHours();

  // M-194 — kill-switch: RADAR_SOURCE_PRIORITY_FALLBACK=1 reverte ao algoritmo
  // antigo de M-127 (prioridade de fonte antes do score). Útil para rollback de
  // emergência sem deploy (basta alterar a env e reiniciar).
  const sourcePriorityFallback = envFlag("RADAR_SOURCE_PRIORITY_FALLBACK", false);

  // M-194 — helper interno: escolhe o MELHOR candidato do pool.
  //
  // ALGORITMO NOVO (quando kill-switch desligado):
  //   vencedor = maior scoreRadar = scoreNorm × 1/(1 + ageHours/halfLife)²
  //   Empate exato (raro) → primeiro na ordem recebida (estável, auditável).
  //   Post recente com engajamento médio VENCE post antigo com engajamento alto.
  //   A fonte NÃO é critério — mandato do fundador (02/08/2026).
  //
  // ALGORITMO LEGADO (kill-switch RADAR_SOURCE_PRIORITY_FALLBACK=1):
  //   prioridade de fonte (M-127) decide primeiro; score desempata.
  //
  // Fase 14 (1e) — `prioridade` troca a conta do algoritmo novo; o default é
  // a relevância do M-194, a de sempre (é a que o cliente usa). O legado
  // segue valendo acima de tudo, inclusive da ordem nova.
  const relevancia = (c: T): number =>
    computeRelevanceScore({ ...c, performanceSignal: sinal }, nowRef, hl);
  function bestOf(pool: T[], prioridade: (c: T) => number = relevancia): T | null {
    if (pool.length === 0) return null;
    if (sourcePriorityFallback) {
      // Algoritmo legado M-127 (prioridade de fonte).
      let best: T | null = null;
      for (const c of pool) {
        if (best === null) { best = c; continue; }
        const cRank = radarSourcePriority(c.sourcePlatform);
        const bestRank = radarSourcePriority(best.sourcePlatform);
        if (cRank < bestRank) best = c;
        else if (cRank === bestRank && (c.score ?? 0) > (best.score ?? 0)) best = c;
      }
      return best;
    }

    // Algoritmo M-194: relevância = engajamento normalizado × frescor.
    let best: T | null = null;
    let bestRelevance = -1;
    for (const c of pool) {
      const relevance = prioridade(c);
      if (relevance > bestRelevance) {
        best = c;
        bestRelevance = relevance;
      }
      // Empate exato → mantém o primeiro (estável; não trocamos pra não tornar
      // o resultado dependente da ordem de chegada do banco).
    }
    return best;
  }

  // ── Fase 14 (1e) — A FILA DO DONO ─────────────────────────────────────
  // M-239 — sob X_TRENDS_ONLY a cota de massa não se aplica (tema IA sempre).
  if (regrasDono) {
    const gravadosDe = (c: T) => sinaisGravadosDe(c, gravados);
    const referenciaDe = (c: T) => referenciaDeIdade(c, gravadosDe(c), regrasDono.idadeReal);
    // ORDEM ANTIGA: o computeRelevanceScore de sempre, intacto — com a idade
    // real, a data de referência que ele recebe é a do post (com a idade real
    // desligada é a própria descoberta e a conta é a de antes).
    const antigaDe = new Map<T, number>();
    const relevanciaAntiga = (c: T): number => {
      let v = antigaDe.get(c);
      if (v === undefined) {
        v = computeRelevanceScore(
          { ...c, discoveredAt: referenciaDe(c), performanceSignal: sinal },
          nowRef,
          hl
        );
        antigaDe.set(c, v);
      }
      return v;
    };
    // Falhou na legenda 2 vezes: metade da prioridade, em qualquer ordem.
    const penalidade = (c: T): number =>
      falhasDeLegenda(gravadosDe(c)) >= FALHAS_DE_LEGENDA_PENALIDADE ? 0.5 : 1;
    const antiga = bestOf(eligible, (c) => relevanciaAntiga(c) * penalidade(c));
    const modo = regrasDono.ordemNova;
    if (modo === "off") return { candidate: antiga, massTrack: "desligado" };

    // ORDEM NOVA: a fila dela tira também o vídeo acima de 180 s (o mesmo
    // predicado, com a ordem nova decidindo).
    const contextoNovo: ContextoDaFila = {
      ...contexto,
      regras: { ...regrasDono, ordemNova: "on" },
    };
    const filaNova = eligible.filter((c) => elegivelNaFilaAutomatica(c, contextoNovo));
    const novoDe = new Map<T, number>();
    for (const c of filaNova) {
      const entrada = entradaDaOrdemNova(gravadosDe(c), idadeNaFilaH(referenciaDe(c), nowRef));
      if (entrada) novoDe.set(c, rankDaOrdemNova(entrada, hl));
    }
    // As duas escalas na mesma fila: quem não tem os sinais entra pela
    // POSIÇÃO que a régua antiga lhe dá entre os que têm (ver
    // escalaPelaPosicao). Sem com quem comparar, a fila inteira fica na
    // régua antiga.
    const escala = escalaPelaPosicao(
      [...novoDe].map(([c, novo]) => ({ novo, antigo: relevanciaAntiga(c) }))
    );
    const prioridadeNova = (c: T): number => {
      const base =
        escala === null ? relevanciaAntiga(c) : novoDe.get(c) ?? escala(relevanciaAntiga(c));
      return base * penalidade(c);
    };
    const nova = bestOf(filaNova, prioridadeNova);
    return {
      candidate: modo === "on" ? nova : antiga,
      massTrack: "desligado",
      ordem: { modo, antiga, nova, fila: eligible.length, comSinais: novoDe.size },
    };
  }

  // M-190 — kill-switch: cota desligada → algoritmo original.
  const massQuotaEnabled = envFlag("RADAR_MASS_QUOTA_ENABLED", true);
  if (!massQuotaEnabled) {
    return { candidate: bestOf(eligible), massTrack: "desligado" };
  }

  // M-190 — a cota olha os 3 posts mais recentes e pergunta: "menos de 1 em 3
  // foi de tema de massa?". Se sim, este slot é de massa. Sem histórico (conta
  // nova) começa por massa — é o que abre a porta da descoberta fria.
  const JANELA_COTA = 3;
  const recentes = recentCaptions.slice(0, JANELA_COTA);
  const deMassa = recentes.filter((c) => classifyAudienceMagnet(c, null)).length;
  const isMassSlot = recentes.length === 0 || deMassa * JANELA_COTA < recentes.length;

  if (isMassSlot) {
    // Classifica candidatos: 'audienceMagnet' carimbado na varredura tem
    // prioridade; quando ausente (banco antigo / pick manual), reclassifica
    // pelo título + autor usando classifyAudienceMagnet (puro, barato).
    const massPool = eligible.filter((c) => {
      if (c.audienceMagnet !== undefined) return c.audienceMagnet;
      // Fallback: classifica na hora (candidatos do banco sem campo carimbado).
      return classifyAudienceMagnet(c.title, null);
    });

    if (massPool.length > 0) {
      return { candidate: bestOf(massPool), massTrack: "massa" };
    }

    // Nenhum candidato de massa disponível: cota cai pro técnico (slot não
    // fica vazio). Log legível pro caller auditar o motivo.
    return {
      candidate: bestOf(eligible),
      massTrack: "cota-sem-massa",
      massTrackReason:
        `slot de massa (cota do histórico) mas nenhum candidato de tema de massa disponível — usando melhor técnico`,
    };
  }

  // Slot técnico normal (M-127 original).
  return { candidate: bestOf(eligible), massTrack: "tecnico" };
}

/**
 * M-167 — PURA: escolhe o melhor candidato de POST DE TEXTO do X ('x-text',
 * status 'new') pro slot de IMAGEM do autopilot — o tweet-print (formato que
 * os dados validaram) substitui a imagem genérica gerada. Maior score (views)
 * vence; empate → ordem de descoberta. Retorna null quando não há (o chamador
 * cai na geração normal).
 *
 * M-185 — `recentCaptions`: mesma trava de assunto das outras lanes. Candidatos
 * cujo title colide com posts recentes são pulados (sem IA, determinístico).
 */
export function pickAutoRadarPrintCandidate<
  T extends Pick<
    AutoRadarCandidate,
    "status" | "score" | "sourcePlatform" | "judgeNote" | "title"
  > & { author?: string | null; discoveredAt?: Date | null },
>(
  candidates: readonly T[],
  recentCaptions: readonly string[] = [],
  /**
   * M-197 — mesma trava de identidade da lane de reel. Aqui a chave que pega é
   * o "[post citado]": o print nasce de post de TEXTO (x-text, sem vídeo), e
   * dois autores comentando o mesmo anúncio produzem exatamente o caso do
   * incidente com outra roupa.
   */
  usadosRecentes: readonly CandidateIdentity[] = [],
  /**
   * M-203 — instante de "agora" para frescor e afinidade. Parâmetro (e não
   * `new Date()` interno) para a função continuar PURA, igual à lane de reel.
   */
  now?: Date
): T | null {
  const agora = now ?? new Date();
  let best: T | null = null;
  for (const c of candidates ?? []) {
    if (c.status !== "new") continue;
    if (c.sourcePlatform !== "x-text") continue;
    // M-181 — trava anti auto-publicação (idêntica às lanes de reel/carrossel):
    // reprovado pelo juiz só sai por clique do dono, nunca pelo cron.
    if (c.judgeNote) continue;
    // M-197 — identidade exata contra o que já virou post.
    if (
      usadosRecentes.length > 0 &&
      findIdentityCollision(c, usadosRecentes as CandidateIdentity[])
    ) {
      continue;
    }
    // M-185 — trava anti-repetição de assunto (mesma régua das outras lanes).
    if (recentCaptions.length > 0 && c.title) {
      const overlap = detectTopicOverlap(c.title, recentCaptions as string[]);
      if (overlap.collides) continue;
    }
    // M-203 — MESMA RÉGUA DAS TRÊS LANES. Esta linha era `(c.score ?? 0) >
    // (best.score ?? 0)`: score CRU, sem frescor (buraco do M-194) e sem
    // afinidade. A revisão adversarial pegou; a atenuante oferecida foi
    // "esta lane é x-text, já pré-filtrada pelo nicho" — e é verdade que o
    // risco é menor, mas essa é exatamente a conversa que precedeu o M-201
    // (mudança certa aplicada em 1 lane de 3) e as cinco voltas do M-199.
    // Uma régua só, nas três lanes.
    if (best === null || compararCandidatos(c, best, agora) < 0) best = c;
  }
  return best;
}

/**
 * M-203 — atalho interno: score de relevância com a meia-vida do env.
 * Existe para as três lanes chamarem a MESMA função sem cada uma repetir a
 * leitura do env — se alguém trocar a fórmula, troca num lugar só.
 */
function relevanciaDe(
  c: {
    score: number | null | undefined;
    sourcePlatform: string;
    discoveredAt?: Date | null;
    title?: string | null;
    author?: string | null;
    performanceSignal?: PerformanceSignal | null;
  },
  agora: Date
): number {
  return computeRelevanceScore(c, agora, halfLifeHours());
}

/**
 * M-203 — comparador das lanes: relevância primeiro, SCORE CRU no empate.
 *
 * O desempate não é decoração. `normalizeEngagement` clampa em 0 tudo que
 * está abaixo do piso da fonte (x-text: 1.000). Quando o lote inteiro é
 * fraco — que é exatamente quando a escolha importa, porque só sobrou ele —
 * todos zeram, a relevância empata e a ordem viraria a de chegada do SELECT.
 * A lane de carrossel ordenava por score cru antes do M-203 e o M-179 depende
 * dessa ordem ("testa candidatos EM ORDEM até um passar no gate de 2+ fotos");
 * trocar por relevância pura teria PIORADO essa lane em silêncio.
 *
 * Descoberto porque os fixtures do M-179 usam score 50/300/900 — todos sob o
 * piso — e o teste virou vermelho. Sem esses fixtures o buraco passaria.
 */
function compararCandidatos(
  a: { score: number | null | undefined; sourcePlatform: string; discoveredAt?: Date | null; title?: string | null; author?: string | null; performanceSignal?: PerformanceSignal | null },
  b: typeof a,
  agora: Date
): number {
  const d = relevanciaDe(b, agora) - relevanciaDe(a, agora);
  return d !== 0 ? d : (b.score ?? 0) - (a.score ?? 0);
}

/**
 * M-197 — IDENTIDADE DO QUE JÁ VIROU POST (ou está virando).
 *
 * No caso Qwen (04/08) os dois candidatos tinham `video_url` byte a byte
 * IDÊNTICO e o mesmo "[post citado]" — os dois campos já estavam no banco e
 * ninguém os consultava, porque a dedup só olhava `sourceUrl`. Barrar aqui,
 * ANTES de montar, evita gastar o compute do Trigger (que é $5/mês e depois
 * para) produzindo um reel que a trava do publish rejeitaria no fim.
 *
 * Inclui 'building' de propósito: candidato que ESTÁ virando post agora ainda
 * não é 'used', e sem ele dois slots do mesmo run escapariam — que é
 * exatamente como o incidente nasceu.
 */
async function loadUsedIdentities(userId: string): Promise<CandidateIdentity[]> {
  return db
    .select({
      videoUrl: viralCandidates.videoUrl,
      title: viralCandidates.title,
      sourceUrl: viralCandidates.sourceUrl,
    })
    .from(viralCandidates)
    .where(
      and(
        eq(viralCandidates.userId, userId),
        inArray(viralCandidates.status, ["used", "building"]),
        gte(
          viralCandidates.discoveredAt,
          new Date(Date.now() - TOPIC_OVERLAP_WINDOW_DAYS * 86_400_000)
        )
      )
    );
}

/**
 * M-185 — Carrega as legendas dos posts publicados/agendados da conta nos
 * últimos TOPIC_OVERLAP_WINDOW_DAYS dias. Usado pelas três lanes pra detectar
 * colisão de assunto antes de escolher um candidato do radar.
 *
 * Falha graciosa: [] em qualquer erro (nunca derruba a escolha do candidato).
 * O campo `caption` pode ser null (post sem legenda) — filtrado antes de retornar.
 */
export async function loadRecentCaptionsForAccount(
  socialAccountId: string
): Promise<string[]> {
  try {
    const since = new Date(
      Date.now() - TOPIC_OVERLAP_WINDOW_DAYS * 24 * 60 * 60 * 1000
    );
    const rows = await db
      .select({ caption: publications.caption })
      .from(publications)
      .where(
        and(
          eq(publications.socialAccountId, socialAccountId),
          inArray(publications.status, ["published", "approved", "pending"]),
          gte(publications.createdAt, since)
        )
      )
      // M-201 — ORDEM IMPORTA aqui. Para o M-185 (colisão de assunto) a lista
      // era percorrida inteira e a ordem era indiferente; o anti-fórmula, ao
      // contrário, corta em FORMULA_WINDOW e calcula a cota de CTA sobre esse
      // recorte. Sem ORDER BY o Postgres devolve na ordem que quiser, e o
      // recorte viraria uma amostra arbitrária dos últimos 5 dias — a cota
      // ficaria certa no papel e errada no ar.
      .orderBy(desc(publications.createdAt));
    return rows
      .map((r) => r.caption)
      .filter((c): c is string => typeof c === "string" && c.length > 0);
  } catch {
    // Banco indisponível: não bloqueia o slot (comportamento conservador).
    return [];
  }
}

/** M-167 — fetch + picker do candidato de PRINT (x-text) pro slot de imagem.
 *
 * M-185 — aceita `recentCaptions` pré-carregadas (pelo caller que já tem o
 * socialAccountId) para repassar ao picker e aplicar a trava de assunto.
 */
export async function fetchAutoRadarPrintCandidate(
  userId: string,
  recentCaptions: readonly string[] = []
): Promise<AutoRadarCandidate | null> {
  const rows = await db
    .select({
      id: viralCandidates.id,
      status: viralCandidates.status,
      videoUrl: viralCandidates.videoUrl,
      score: viralCandidates.score,
      suggestedPhrase: viralCandidates.suggestedPhrase,
      // M-181 — a trava anti auto-publicação lê este campo (juiz
      // reprovou = fora da lane automática); sem ele no SELECT a
      // guarda seria cega e o robô montaria o recusado.
      judgeNote: viralCandidates.judgeNote,
      // M-194 — o frescor do scoreRadar SÓ funciona se a data vier no SELECT.
      // Sem esta linha todo candidato chega com ageHours=0 e o ranking por
      // atualidade vira decorativo (a lane do reel era um dos 3 furos).
      discoveredAt: viralCandidates.discoveredAt,
      sourcePlatform: viralCandidates.sourcePlatform,
      title: viralCandidates.title,
      author: viralCandidates.author,
      // M-179 — o sourceUrl vem no shape pra o gate de carrossel re-resolver as
      // fotos; inofensivo pro slot de imagem (que não usa este campo).
      sourceUrl: viralCandidates.sourceUrl,
    })
    .from(viralCandidates)
    .where(
      and(eq(viralCandidates.userId, userId), eq(viralCandidates.status, "new"))
    );
  const usados = await loadUsedIdentities(userId);
  return pickAutoRadarPrintCandidate(rows, recentCaptions, usados);
}

/**
 * M-179 — PURA: ordena os candidatos x-text 'new' do MELHOR pro pior score pro
 * slot de CARROSSEL. Diferente do slot de IMAGEM (que só quer o TOP), o slot de
 * carrossel testa candidatos EM ORDEM até um passar no gate de suprimento (2+
 * fotos reais) — por isso devolve a LISTA ranqueada, não um só. Só x-text
 * (mesmo formato do M-172: post de texto do X vira card + fotos reais).
 *
 * M-185 — `recentCaptions`: candidatos cujo title colide com posts recentes são
 * excluídos da lista antes de rankear (mesma trava das outras lanes).
 */
export function rankAutoRadarCarouselCandidates<
  T extends Pick<
    AutoRadarCandidate,
    "status" | "score" | "sourcePlatform" | "judgeNote" | "title"
  > & { author?: string | null; discoveredAt?: Date | null },
>(
  candidates: readonly T[],
  recentCaptions: readonly string[] = [],
  /** M-203 — instante de "agora" (frescor + afinidade). Mantém a função pura. */
  now?: Date
): T[] {
  const agora = now ?? new Date();
  return (candidates ?? [])
    // M-181 — mesma trava do picker de reel: reprovado pelo juiz nunca entra
    // na lane automática do carrossel (radar-first M-179), só pelo clique.
    .filter((c) => {
      if (c.status !== "new") return false;
      if (c.sourcePlatform !== "x-text") return false;
      if (c.judgeNote) return false;
      // M-185 — trava anti-repetição de assunto: exclui candidatos sobre evento
      // já coberto nos últimos TOPIC_OVERLAP_WINDOW_DAYS dias.
      if (recentCaptions.length > 0 && c.title) {
        const overlap = detectTopicOverlap(c.title, recentCaptions as string[]);
        if (overlap.collides) return false;
      }
      return true;
    })
    // M-203 — mesma régua das outras duas lanes (era score cru: sem frescor
    // do M-194, sem afinidade). Ver o comentário em pickAutoRadarPrintCandidate.
    .sort((a, b) => compararCandidatos(a, b, agora));
}

/**
 * M-179 — GATE DE SUPRIMENTO do slot de CARROSSEL radar-first: um candidato só
 * é elegível se o post RE-RESOLVER pra 2+ FOTOS REAIS UTILIZÁVEIS (o M-172 já
 * monta card + fotos originais + follow — mas SÓ vale a pena servir o slot de
 * carrossel quando há 2+ fotos; 0-1 foto é trabalho do slot de IMAGEM/print).
 *
 * PORQUÊ re-resolver (M-179): as fotos NÃO ficam no banco (viral_candidates só
 * guarda thumbnailUrl = 1ª foto). A contagem só existe consultando o fxtwitter,
 * a MESMA fonte que a montagem usa — então o gate reflete exatamente o que o
 * assemble-tweet-print vai conseguir montar. Testa os candidatos por ORDEM DE
 * SCORE e retorna o PRIMEIRO com 2+ fotos (limite de tentativas pra não varrer
 * o lote inteiro num tick — resolveXPost é I/O). NUNCA lança: falha de
 * resolução pula o candidato; nada elegível → null (o caller cai na geração
 * normal).
 */
const CAROUSEL_MIN_PHOTOS = 2;
const CAROUSEL_SUPPLY_PROBE_LIMIT = 5;

export async function fetchAutoRadarCarouselCandidate(
  userId: string,
  recentCaptions: readonly string[] = []
): Promise<AutoRadarCandidate | null> {
  const rows = await db
    .select({
      id: viralCandidates.id,
      status: viralCandidates.status,
      videoUrl: viralCandidates.videoUrl,
      score: viralCandidates.score,
      suggestedPhrase: viralCandidates.suggestedPhrase,
      // M-181 — a trava anti auto-publicação lê este campo (juiz
      // reprovou = fora da lane automática); sem ele no SELECT a
      // guarda seria cega e o robô montaria o recusado.
      judgeNote: viralCandidates.judgeNote,
      // M-194 — o frescor do scoreRadar SÓ funciona se a data vier no SELECT.
      // Sem esta linha todo candidato chega com ageHours=0 e o ranking por
      // atualidade vira decorativo (a lane do reel era um dos 3 furos).
      discoveredAt: viralCandidates.discoveredAt,
      sourcePlatform: viralCandidates.sourcePlatform,
      title: viralCandidates.title,
      author: viralCandidates.author,
      sourceUrl: viralCandidates.sourceUrl,
    })
    .from(viralCandidates)
    .where(
      and(eq(viralCandidates.userId, userId), eq(viralCandidates.status, "new"))
    );

  // M-185 — recentCaptions repassadas ao rank para excluir assuntos cobertos.
  const ranked = rankAutoRadarCarouselCandidates(rows, recentCaptions);
  let probed = 0;
  for (const candidate of ranked) {
    if (probed >= CAROUSEL_SUPPLY_PROBE_LIMIT) break;
    if (!candidate.sourceUrl) continue;
    probed++;
    try {
      const post = await fetchXPostForPrint(candidate.sourceUrl);
      if ((post?.photoUrls?.length ?? 0) >= CAROUSEL_MIN_PHOTOS) {
        return candidate;
      }
    } catch {
      // Falha de resolução (rede/fxtwitter fora) → pula este candidato.
    }
  }
  return null;
}

/**
 * PURA — status inicial da publication do tweet-reel automático, respeitando o
 * autoPublishMode da conta (M-119c):
 *   • 'auto'   → 'approved' (o dono pediu piloto total; kill-switch + gate por
 *     conta continuam valendo por fora);
 *   • 'manual' → 'pending' (revisão humana, default do produto);
 *   • 'gate'   → 'pending': o quality-gate (M-65) pontua CONTEÚDO GERADO pela
 *     IA (legenda/roteiro autorais) — não se aplica a clipe de terceiro + frase
 *     curta. Sem nota aplicável, o caminho SEGURO do modo gate é revisão humana.
 */
export function radarStatusForMode(
  mode: AutoPublishMode
): "pending" | "approved" {
  return mode === "auto" ? "approved" : "pending";
}

/**
 * Busca os candidatos 'new' do usuário e aplica o picker puro. O cap de 30
 * 'new' vivos por usuário (NEW_CANDIDATES_CAP, aplicado na descoberta) limita
 * o resultado — sem necessidade de LIMIT aqui, e o ranking fica em UM lugar
 * testado (pickAutoRadarCandidate). Retorna null quando nada é utilizável.
 *
 * M-185 — `recentCaptions` repassadas ao picker para aplicar trava de assunto.
 * M-190 — `slotIndex` repassado ao picker para a cota de tema de massa.
 *   O retorno inclui `massTrack` + `massTrackReason` para o caller logar.
 *   `fetchAutoRadarCandidate` mantém assinatura retrocompat (retorna só o
 *   candidato); use `fetchAutoRadarCandidateWithTrack` para obter o log da trilha.
 */
export async function fetchAutoRadarCandidateWithTrack(
  userId: string,
  recentCaptions: readonly string[] = [],
  slotIndex: number = 0,
  /**
   * M-208 — conta cujo DESEMPENHO alimenta o quarto fator do ranking.
   * Opcional para não quebrar callers/fixtures: ausente → sinal nulo e o
   * ranking é exatamente o do M-203.
   */
  socialAccountId?: string,
  /** M-239 — repassado ao picker (ver pickAutoRadarCandidate). */
  options?: { xTrendsOnly?: boolean }
): Promise<PickAutoRadarResult<AutoRadarCandidate>> {
  const rows = await db
    .select({
      id: viralCandidates.id,
      status: viralCandidates.status,
      videoUrl: viralCandidates.videoUrl,
      score: viralCandidates.score,
      suggestedPhrase: viralCandidates.suggestedPhrase,
      // M-181 — a trava anti auto-publicação lê este campo (juiz
      // reprovou = fora da lane automática); sem ele no SELECT a
      // guarda seria cega e o robô montaria o recusado.
      judgeNote: viralCandidates.judgeNote,
      sourcePlatform: viralCandidates.sourcePlatform,
      title: viralCandidates.title,
      author: viralCandidates.author,
      // M-194 — necessário para o cálculo de frescor do scoreRadar.
      // Campo existe no banco (discoveredAt notNull defaultNow) desde a criação
      // da tabela — o SELECT é retroativo, nenhuma migration necessária.
      discoveredAt: viralCandidates.discoveredAt,
      // Fase 14 (1e) — a data REAL do post sai do id deste link (fila do
      // dono). Coluna antiga, notNull — nenhuma migration.
      sourceUrl: viralCandidates.sourceUrl,
    })
    .from(viralCandidates)
    .where(
      and(
        eq(viralCandidates.userId, userId),
        eq(viralCandidates.status, "new")
      )
    );

  const usados = await loadUsedIdentities(userId);
  // M-208 — carrega o vocabulário dos posts que furaram o teto de alcance
  // NESTA conta e passa ao picker. Sem esta linha o quarto fator do ranking
  // existiria no código e nunca chegaria — o defeito exato do M-199 (guard
  // declarado sem o dado que o alimenta). O picker zera o sinal no slot de
  // exploração, então a cota continua valendo.
  // M-241 — DESLIGADO por padrão: fora da amostra o sinal não previu nada
  // (Spearman 0,01; posts com bônus tiveram alcance MENOR). Ver
  // radarPerfSignalEnabled. RADAR_PERF_SIGNAL=on religa.
  const perfSignal =
    socialAccountId && radarPerfSignalEnabled()
      ? await loadPerformanceSignal(socialAccountId)
      : null;
  if (!options?.xTrendsOnly) {
    // Conta de cliente: nenhuma consulta nova e a escolha de antes.
    return pickAutoRadarCandidate(
      rows,
      recentCaptions,
      slotIndex,
      undefined,
      usados,
      perfSignal,
      options
    );
  }
  // Fase 14 (1e) — fila do dono: os sinais gravados na descoberta (nota do
  // juiz, velocidade, duração, falhas de legenda). Sem a tabela de apoio, ou
  // com a leitura falhando, loadSignals devolve vazio (com um aviso único no
  // log) e a fila segue pela ordem antiga — com a idade real, que vem do link.
  const sinais = await loadSignals(rows.map((r) => r.id));
  // O mesmo instante para a escolha e para a contagem do que ficou de fora.
  const agora = new Date();
  const resultado = pickAutoRadarCandidate(
    rows,
    recentCaptions,
    slotIndex,
    agora,
    usados,
    perfSignal,
    { ...options, sinais }
  );
  // Revisão do 1e — o que a idade real, as falhas de legenda e a duração
  // tiraram da fila, em qualquer modo da ordem (ver linhaForaDaFila).
  const regras = regrasDaFilaDoDono();
  const fora = contarForaDaFila(rows, { xTrendsOnly: true, sinais, agora, regras });
  console.log(linhaForaDaFila(fora, regras, "escolha"));
  // RADAR_RANK_V2 em shadow ou on: uma linha por escolha, com o que cada
  // ordem escolheria — é por ela que se compara as duas em produção.
  if (resultado.ordem) console.log(linhaDaOrdemNova(resultado.ordem));
  return resultado;
}

/**
 * Wrapper retrocompat: retorna só o candidato (sem massTrack).
 * Callers antigos (trigger/enqueue-for-active-accounts.ts) não mudam.
 * Internamente usa slotIndex=0 (primeiro slot → pode ser massa, dependendo
 * do kill-switch), mas o log de trilha não é emitido aqui — use
 * fetchAutoRadarCandidateWithTrack quando o caller precisa logar a trilha.
 */
export async function fetchAutoRadarCandidate(
  userId: string,
  recentCaptions: readonly string[] = [],
  /**
   * ⚠️ M-208 — ÍNDICE REAL DO SLOT, e isto tem história. Esta função fixava
   * `slotIndex = 0` internamente. Como 0 é o slot de EXPLORAÇÃO da cota do
   * M-208 (e o primeiro slot da cota de massa do M-190), o sinal de
   * desempenho seria ignorado SEMPRE — o quarto fator existiria no código e
   * nunca agiria.
   *
   * É literalmente o bug que o M-190 já documentou: "o `slotIndex % 3`
   * chegava sempre 0 e a cota nunca acontecia". O chamador agora passa
   * `radarReelsUsed`, o contador de slots de reel já servidos no run — que é
   * um número que EXISTE, em vez de um índice que ninguém propaga.
   */
  slotIndex: number = 0,
  socialAccountId?: string,
  /** M-239 — repassado ao picker (ver pickAutoRadarCandidate). */
  options?: { xTrendsOnly?: boolean }
): Promise<AutoRadarCandidate | null> {
  const result = await fetchAutoRadarCandidateWithTrack(
    userId,
    recentCaptions,
    slotIndex,
    socialAccountId,
    options
  );
  return result.candidate;
}

/**
 * Resolve a frase de recontextualização do candidato:
 *   1. a suggested_phrase da varredura (caminho normal);
 *   2. ausente (429 na descoberta) → gera UMA agora com o MESMO juiz/prompt da
 *      varredura (judgeAndPhraseBatch com lote de 1, withModelFallback por
 *      dentro). Se o juiz reprovar a relevância OU não devolver frase OU
 *      falhar (quota/JSON), retorna null — o candidato NÃO é usado (nunca
 *      publicamos clipe de terceiro sem recontextualização; ele segue 'new'
 *      pra curadoria manual no painel).
 */
/** Frase publicável tem corpo: o contrato do juiz pede 15-25 palavras; abaixo
 * de 5 é lixo de parse/modelo desobediente — melhor não usar o candidato
 * (review M-119c). PURA. */
export function isUsablePhrase(phrase: string): boolean {
  return phrase.trim().split(/\s+/).filter(Boolean).length >= 5;
}

export async function resolveRadarPhrase(
  candidate: Pick<
    AutoRadarCandidate,
    "suggestedPhrase" | "sourcePlatform" | "title" | "author"
  >,
  // M-159 (achado do red-team) — sem isto, o re-julgamento do autopilot
  // jogava a opinião fora e o candidato ficava mudo no painel (a recusa
  // silenciosa que o M-159 matou persistia na lane automática). Com os ids,
  // a reprova PERSISTE a nota — o card mostra e o humano decide.
  persistNoteTo?: { candidateId: string; userId: string }
): Promise<string | null> {
  const existing = candidate.suggestedPhrase?.trim();
  if (existing && isUsablePhrase(existing)) return existing;
  try {
    const [verdict] = await judgeAndPhraseBatch([candidate]);
    const phrase = verdict?.phrase?.trim() ?? "";
    if (verdict?.relevant && isUsablePhrase(phrase)) return phrase;
    if (persistNoteTo && verdict && !verdict.relevant && verdict.note) {
      // M-181 (mandato do fundador 24/07: "quero que ela faça a frase mesmo
      // com o alerta") — reprovar deixava o card com o aviso âmbar e a frase
      // VAZIA: o dono que discordasse tinha de escrever à mão. Agora a frase
      // sugerida é GRAVADA junto com a nota (o card chega pronto pra 1 clique).
      //
      // SEPARAÇÃO INEGOCIÁVEL: gravar ≠ autorizar. Esta função é o caminho do
      // AUTOPILOT — ela continua devolvendo null pra candidato reprovado (o
      // `return null` abaixo), então o motor NUNCA monta/publica sozinho o que
      // o juiz recusou (brand-safety do M-159/M-97 intacta). Frase preenchida
      // é conveniência do HUMANO no painel; nunca licença pro robô.
      const suggested = isUsablePhrase(phrase) ? phrase : undefined;
      // Mesmas guardas do enrich: ownership + status='new' (nunca sobrescreve
      // candidato em montagem). Best-effort — falha aqui não muda o fluxo.
      await db
        .update(viralCandidates)
        .set(
          suggested
            ? { judgeNote: verdict.note, suggestedPhrase: suggested }
            : { judgeNote: verdict.note }
        )
        .where(
          and(
            eq(viralCandidates.id, persistNoteTo.candidateId),
            eq(viralCandidates.userId, persistNoteTo.userId),
            eq(viralCandidates.status, "new")
          )
        );
    }
    return null;
  } catch {
    // Falha do juiz (429 duplo / sem chave / JSON inválido) → sem frase, sem
    // candidato. O chamador loga e cai no reel animado.
    return null;
  }
}

/**
 * Claim atômico 'new' → 'building' (MESMO lock otimista da action buildViralReel
 * do painel /radar): o WHERE status='new' garante que uma corrida — clique
 * manual simultâneo ou dois slots de reel no mesmo dia — nunca monta o mesmo
 * candidato duas vezes. false = outro fluxo ganhou (o chamador cai no fallback).
 */
export async function claimRadarCandidate(
  candidateId: string,
  userId: string
): Promise<boolean> {
  const claimed = await db
    .update(viralCandidates)
    .set({ status: "building" })
    .where(
      and(
        eq(viralCandidates.id, candidateId),
        eq(viralCandidates.userId, userId),
        eq(viralCandidates.status, "new")
      )
    )
    .returning({ id: viralCandidates.id });
  return claimed.length > 0;
}

/**
 * Rollback do claim quando o DISPARO da montagem falhou (o motor nem rodou):
 * devolve o candidato pra triagem. WHERE status='building' pra não sobrescrever
 * estado alheio (mesmo padrão do rollback do painel). Best-effort: falha aqui é
 * engolida (o pior caso é um candidato preso em 'building', visível no painel).
 */
export async function releaseRadarCandidate(
  candidateId: string,
  userId: string
): Promise<void> {
  try {
    await db
      .update(viralCandidates)
      .set({ status: "new" })
      .where(
        and(
          eq(viralCandidates.id, candidateId),
          eq(viralCandidates.userId, userId),
          eq(viralCandidates.status, "building")
        )
      );
  } catch (err) {
    console.warn(
      `[radar-autopilot] rollback do claim falhou (candidato ${candidateId} pode ficar 'building'): ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }
}

/**
 * PURA — resume o suprimento dos candidatos vivos (juiz não reprovou).
 * M-239 — com `xTrendsOnly`, `comVideo` usa a MESMA régua do picker
 * (isXTrendCandidate) e `xTextComFrase` zera (o print não é lane do dono).
 *
 * Fase 14 (1e) — `comVideo` conta pelo PREDICADO DO PICKER
 * (elegivelNaFilaAutomatica), com os mesmos sinais gravados e as mesmas
 * flags: na fila do dono, o post acima do teto de idade, o que falhou 3 vezes
 * na legenda e — com a ordem nova decidindo — o vídeo acima de 180 s não
 * contam como material, porque o picker não os escolheria. `sinais` só vale
 * com `xTrendsOnly`.
 */
export function summarizeRadarSupply(
  vivos: ReadonlyArray<
    CandidatoDaFila & {
      sourcePlatform: string;
      videoUrl: string | null;
      suggestedPhrase: string | null;
    }
  >,
  options?: {
    xTrendsOnly?: boolean;
    sinais?: ReadonlyMap<string, SinaisDaFila>;
    /** Instante de "agora" (teto de idade); ausente → new Date(). */
    agora?: Date;
  }
): RadarSupply {
  const xTrendsOnly = options?.xTrendsOnly === true;
  const contexto: ContextoDaFila = {
    xTrendsOnly,
    sinais: xTrendsOnly ? options?.sinais : undefined,
    agora: options?.agora ?? new Date(),
    // As flags de agora, lidas uma vez — as mesmas que o picker lê.
    regras: xTrendsOnly ? regrasDaFilaDoDono() : undefined,
  };
  // M-198 — MESMA régua do picker. Antes esta contagem exigia videoUrl
  // preenchido enquanto o assemble sabia baixar do YouTube: o rodízio via
  // "sem material" e nem sorteava reel, com 7 candidatos bons parados no banco.
  const comVideo = vivos.filter((r) => elegivelNaFilaAutomatica(r, contexto)).length;
  if (xTrendsOnly) return { comVideo, xTextComFrase: 0 };
  return {
    comVideo,
    xTextComFrase: vivos.filter(
      (r) => r.sourcePlatform === "x-text" && !!r.suggestedPhrase
    ).length,
  };
}

/**
 * M-192 — SUPRIMENTO do radar por conta, em UMA query.
 *
 * O incidente de 31/07/2026 (dia inteiro sem post) aconteceu porque o rodízio
 * sorteava formato cuja LANE existia mas que não tinha CANDIDATO — e o M-187,
 * corretamente, devolvia 'none' em vez de publicar genérico. Saber que a lane
 * existe não basta; o filtro de produzibilidade precisa saber se há material.
 *
 * NUNCA lança: qualquer erro devolve suprimento "otimista" (tudo disponível),
 * que reproduz o comportamento anterior — falha de telemetria/consulta não pode
 * encolher a agenda.
 */
export async function loadRadarSupply(
  userId: string,
  /** M-239 — conta do dono sob X_TRENDS_ONLY: conta só isXTrendCandidate. */
  options?: {
    xTrendsOnly?: boolean;
    /**
     * Fase 14 (1f) — só na fila do dono: recebe a contagem do que as regras do
     * 1e tiraram do estoque (a mesma da linha de log), para o planejamento
     * levá-la ao motivo do slot vazio. Conta de cliente: nunca é chamada.
     */
    aoContarForaDaFila?: (fora: ForaDaFilaDoDono, regras: RegrasDaFilaDoDono) => void;
  }
): Promise<RadarSupply> {
  try {
    const rows = await db
      .select({
        // Fase 14 (1e) — id (chave dos sinais gravados) e link do post (data
        // real pelo id): a contagem do dono usa o MESMO predicado do picker.
        id: viralCandidates.id,
        sourcePlatform: viralCandidates.sourcePlatform,
        videoUrl: viralCandidates.videoUrl,
        suggestedPhrase: viralCandidates.suggestedPhrase,
        judgeNote: viralCandidates.judgeNote,
        // M-239 — título/autor alimentam o sinal de tema IA (isXTrendCandidate).
        title: viralCandidates.title,
        author: viralCandidates.author,
        // M-194 — o frescor do scoreRadar SÓ funciona se a data vier no SELECT.
        // Sem esta linha todo candidato chega com ageHours=0 e o ranking por
        // atualidade vira decorativo (a lane do reel era um dos 3 furos).
        discoveredAt: viralCandidates.discoveredAt,
        sourceUrl: viralCandidates.sourceUrl,
      })
      .from(viralCandidates)
      .where(
        and(eq(viralCandidates.userId, userId), eq(viralCandidates.status, "new"))
      );

    // Mesmas exigências das lanes: juiz não pode ter reprovado (M-181), o
    // tweet-reel precisa de vídeo baixável e o tweet-print de frase pronta.
    const vivos = rows.filter((r) => !r.judgeNote);
    if (!options?.xTrendsOnly) return summarizeRadarSupply(vivos, options);
    // Fase 14 (1e) — fila do dono: conta com os mesmos sinais gravados que o
    // picker lê (sem a tabela, mapa vazio e a contagem segue sem eles).
    const sinais = await loadSignals(vivos.map((r) => r.id));
    const agora = new Date();
    // Revisão do 1e — o que as regras novas tiraram do estoque, por regra: é
    // o que explica o slot vazio com cards 'new' no /radar.
    const regras = regrasDaFilaDoDono();
    const fora = contarForaDaFila(vivos, { xTrendsOnly: true, sinais, agora, regras });
    console.log(linhaForaDaFila(fora, regras, "suprimento"));
    // A contagem é só informação: quem a recebe não pode derrubar o suprimento.
    try {
      options.aoContarForaDaFila?.(fora, regras);
    } catch {
      // segue: o suprimento vale do mesmo jeito
    }
    return summarizeRadarSupply(vivos, { ...options, sinais, agora });
  } catch (err) {
    console.warn(
      `[radar-autopilot] M-192: falha ao ler suprimento — assumindo disponível (${err instanceof Error ? err.message : "erro"})`
    );
    return { comVideo: 1, xTextComFrase: 1 };
  }
}

/**
 * M-208 — carrega o sinal de desempenho da conta (posts que furaram o teto).
 *
 * Lê as legendas dos posts PUBLICADOS com alcance acima do piso e destila o
 * vocabulário recorrente. Só 'published' de propósito: `approved`/`pending`
 * ainda não têm métrica, e incluí-los envenenaria a amostra com posts que
 * ninguém viu.
 *
 * NUNCA lança — falha devolve sinal vazio e o ranking volta a ser exatamente
 * o do M-203. O bônus é acréscimo; não pode derrubar a escolha do slot.
 */
export async function loadPerformanceSignal(
  socialAccountId: string
): Promise<PerformanceSignal> {
  try {
    const rows = await db
      .select({ caption: publications.caption, reach: publications.reach })
      .from(publications)
      .where(
        and(
          eq(publications.socialAccountId, socialAccountId),
          eq(publications.status, "published")
        )
      );
    const sinal = buildPerformanceSignal(rows);
    console.log(
      `[radar-autopilot] M-208: sinal de desempenho — ${sinal.amostra} posts acima do piso, ` +
        `${sinal.termos.size} termos recorrentes`
    );
    return sinal;
  } catch (err) {
    console.warn(
      `[radar-autopilot] M-208: sinal de desempenho indisponível (ranking segue sem ele) — ${
        err instanceof Error ? err.message : String(err)
      }`
    );
    return { termos: new Set(), amostra: 0 };
  }
}
