/**
 * viral-radar — O RADAR (M-111): descoberta de vídeos virais de IA prontos pra
 * RECONTEXTUALIZAR num tweet-reel.
 *
 * Este módulo tem os FETCHERS (Reddit JSON + YouTube Data — ambos DE GRAÇA) e as
 * funções PURAS de parse/mapeamento (testáveis com fixtures). Nada aqui publica:
 * o radar só DESCOBRE candidatos; virar reel exige ação humana no painel
 * (segurança editorial — conteúdo de terceiros nunca é auto-publicado).
 *
 * Robustez (regra da casa): fonte fora do ar → loga e devolve lista vazia
 * (NUNCA crash). Um item malformado é pulado sem derrubar o lote.
 *
 * Créditos: a fonte (source_url/author) é preservada em cada candidato pra ser
 * creditada na legenda quando identificável.
 */
import type { RadarSinais } from "./radar-prescore.js";

/** User-Agent próprio — o Reddit bloqueia UAs genéricos/vazios com 429. */
const REDDIT_USER_AGENT = "PostadorAutomatico/1.0";

/** Duração máxima do clipe de origem (s). Reels de recontexto são curtos. */
export const MAX_CLIP_SECONDS = 90;

/** Subreddits default do radar (env VIRAL_SUBREDDITS sobrepõe, CSV). */
export const DEFAULT_SUBREDDITS = [
  "aivideo",
  "ChatGPT",
  "singularity",
  "OpenAI",
  "artificial",
];

/** Queries default do YouTube (env VIRAL_YT_QUERIES sobrepõe, CSV). */
// M-111b — queries ANCORADAS EM FERRAMENTA: "AI video viral" pescava spam
// global de hashtag (queixa do fundador). Cada query nomeia um gerador — é
// onde vivem as showcases cinematográficas do nicho.
export const DEFAULT_YT_QUERIES = [
  "Higgsfield AI showcase",
  "Kling AI cinematic",
  "Veo 3 showcase",
  "AI generated short film",
];

/** Queries do modo SURGING (M-119b; env VIRAL_YT_QUERIES_SURGING sobrepõe, CSV).
 * CURTAS de propósito: a matriz de teste real (2026-07-10) mostrou que as
 * queries longas/ancoradas retornam ZERO numa janela de 48h com order=date —
 * o pool recente só aparece com o nome cru da ferramenta. O lixo que a query
 * curta pesca junto morre nas camadas seguintes (heurísticas de idioma/
 * hashtag, piso de 10k views em 48h e juiz Gemini fail-closed). */
export const DEFAULT_YT_QUERIES_SURGING = [
  "Kling AI",
  "Veo 3",
  "Higgsfield",
  "AI short film",
];

// ============================================================
// M-146 — ROTAÇÃO DIÁRIA DE QUERIES: com 5 queries FIXAS, o top da semana
// (order=viewCount) é estável e o dedup esgota o pool em 1-2 dias — o radar
// achava 8-17/dia com deduped=0 SEMPRE (série real 10-14/07). Um pool maior
// rotacionado por dia devolve sangue novo sem mexer na calibração por modo.
// Env VIRAL_YT_QUERIES/SURGING sobrepõe (aí a rotação não se aplica).
// ============================================================

/** Pool PROVEN (campeões da semana, queries ancoradas em ferramenta). */
export const QUERY_POOL_PROVEN = [
  "Higgsfield AI showcase",
  "Kling AI cinematic",
  "Veo 3 showcase",
  "AI generated short film",
  "Runway Gen-4 film",
  "AI commercial ad",
  "AI music video",
  "Luma Dream Machine video",
  "Pika labs video",
  "AI movie trailer",
  "Midjourney video showcase",
  "AI VFX breakdown",
  "Grok Imagine video",
  "Hailuo AI video",
  // M-153 — pool ampliado (mais diversidade por ciclo da rotação).
  "AI animation short",
  "Seedance AI video",
  "AI influencer video",
  "text to video demo",
  "AI film festival",
  // M-159b — ÍMÃ DE AUDIÊNCIA (comparações de época/nostalgia feitas por IA).
  // Validados EMPIRICAMENTE por sondagem yt-dlp (18/07/2026): hits curtos
  // ≥500k views ("Then (1984) vs Now (2026)" 787k/110s; "How we treated AI
  // in 2023 vs 2026" 4,7M/131s). 13 variantes testadas foram REJEITADAS com
  // evidência ("generations/decades/evolution" caem em explainer técnico e
  // documentário) — não recolocar termo daquela família sem sondar de novo.
  "then vs now AI",
  "AI then and now celebrities",
  // ── M-206 — POOL AMPLIADO: 22 → 48 queries. ─────────────────────────
  // O tamanho do pool É a régua de quanto tempo o radar leva para repetir
  // busca. Com 22 queries e 8 por varredura, o ciclo fechava em 3 DIAS: no
  // 4º dia as mesmas queries voltavam, o topo do YouTube é estável nessa
  // janela, e o dedup (que compara contra TODO o histórico, qualquer
  // status) matava 100% do achado. Medido em produção 06→12/08/2026:
  // varreduras acharam 24 a 54 candidatos e inseriram ZERO em 06, 07, 10 e
  // 11/08 — foi isso que deixou 11/08 sem reel, sem Story e publicando
  // material de 50h. Com 48 queries o ciclo passa a ~6 dias, tempo em que
  // o topo do YouTube já girou.
  //
  // VERSÕES ATUALIZADAS (pesquisa de 12/08/2026): o pool citava "Sora 2",
  // e a OpenAI anunciou a descontinuação do Sora (web/app já, API ainda em
  // 2026) — query condenada a render cada vez menos. As ferramentas de
  // ponta hoje são Veo 3.1, Kling 3.0, Runway Gen-4, Hailuo MiniMax,
  // Seedance 2.0 e PixVerse.
  "Veo 3.1 cinematic",
  "Kling 3.0 video",
  "Runway Gen-4 Turbo",
  "Seedance 2.0",
  "PixVerse AI video",
  "MiniMax Hailuo video",
  "Wan 2 AI video",
  "Hunyuan video AI",
  "Nano Banana edit",
  "Qwen AI video",
  // Tipos de CONTEÚDO (não ferramenta): variam o resultado mesmo quando as
  // queries de ferramenta já esgotaram o topo.
  "AI product commercial",
  "AI cinematic b-roll",
  "AI character consistency",
  "AI lip sync video",
  "AI storyboard to video",
  "image to video AI",
  "AI motion capture",
  "AI 3D animation short",
  "AI documentary style",
  "AI music video generated",
  "AI anime short",
  "AI fashion film",
  "AI food commercial",
  "AI car commercial",
  "AI real estate video",
  "AI sports highlight",
];

/** Pool SURGING (nomes crus — janela de 48h só responde a query curta). */
export const QUERY_POOL_SURGING = [
  "Kling AI",
  "Veo 3",
  "Higgsfield",
  "AI short film",
  "Runway Gen-4",
  "Pika 2",
  "Luma AI",
  "Grok Imagine",
  "Hailuo AI",
  "AI trailer",
  "AI ad",
  // M-153 — pool ampliado.
  "Seedance",
  "AI animation",
  "Midjourney video",
  "AI film",
  // M-159b — ímã de audiência em variante CURTA (a janela de 48h responde
  // melhor a 1-3 palavras): encurtadas dos termos sondados + "AI reimagined"
  // extraído do padrão dos títulos vencedores da sondagem. Risco anotado:
  // "AI time travel"/"historical events AI" tangenciam guerra/tragédia — o
  // juiz segura (fronteira M-97/M-159b); não afrouxar o prompt por eles.
  "AI time travel",
  "historical events AI",
  "AI reimagined",
  // ── M-206 — POOL AMPLIADO: 19 → 44 queries. ─────────────────────────
  // Mesma razão do PROVEN: com 19 queries e 8 por varredura o ciclo fechava
  // em 3 dias e o dedup zerava o achado no 4º. Aqui os nomes são CURTOS de
  // propósito (M-119b): a janela de 48h com order=date só responde a 1-3
  // palavras — query longa devolve zero. Não alongar os termos abaixo.
  "Veo 3.1",
  "Kling 3.0",
  "Seedance 2",
  "PixVerse",
  "MiniMax video",
  "Wan 2.2",
  "Hunyuan video",
  "Nano Banana",
  "Qwen video",
  "Gen-4 Turbo",
  "AI commercial",
  "AI b-roll",
  "AI anime",
  "AI lip sync",
  "AI 3D short",
  "image to video",
  "AI music clip",
  "AI VFX",
  "AI character",
  "AI cinematic",
  "AI product video",
  "AI motion",
  "AI documentary",
  "AI fashion",
  "AI car ad",
];

/**
 * M-206 — AMOSTRAGEM DETERMINÍSTICA (era janela deslizante).
 *
 * ⚠️ A JANELA SÓ FUNCIONAVA POR ACIDENTE, e parou de funcionar ao ampliar o
 * pool. O comentário antigo prometia "o ciclo percorre o pool inteiro"; o que
 * mandava de verdade era a aritmética modular. A semente é a janela de 6h
 * (M-156b) e sobe 4 por dia, então o passo diário era `4 × count = 32` — e
 * `start = (seed × count) % len` percorre só `len / gcd(32, len)` posições:
 *
 *   pool 22 (antes) → gcd(32,22)=2  → 11 posições → cobria tudo, por sorte
 *   pool 48 (M-206) → gcd(32,48)=16 →  3 posições → 50% do pool inalcançável
 *
 * Ou seja: ampliar o pool sem trocar isto teria PIORADO a variedade, que é
 * exatamente o que o M-206 veio consertar. Eu cheguei a reverter esta função
 * ao medir que ela não ajudava com pool 22 — e o teste de cobertura reprovou
 * assim que o pool cresceu. As duas mudanças só valem juntas.
 *
 * A correção não depende de aritmética frágil: embaralha os índices com um
 * PRNG semeado (Fisher-Yates) e corta os `count` primeiros. Mesma semente →
 * mesma lista (segue PURA e testável), mas a amostra vem do pool INTEIRO
 * qualquer que seja o tamanho dele.
 */
export function rotateQueries(
  pool: readonly string[],
  count: number,
  seed: number
): string[] {
  if (pool.length === 0 || count <= 0) return [];
  const n = Math.min(count, pool.length);
  const idx = pool.map((_, i) => i);
  // AVALANCHE NA SEMENTE ANTES DE USAR (splitmix32). Sem isto, sementes
  // VIZINHAS geram embaralhamentos quase idênticos — o LCG puro tem
  // correlação forte nos primeiros valores, e o teste do M-146 ("dias
  // consecutivos cobrem janelas diferentes") pegou exatamente isso: as
  // sementes 1 e 2 devolviam a MESMA lista. Como a semente aqui é a janela
  // de 6h (números consecutivos por construção), esse era o caso comum, não
  // o raro.
  // ATENÇÃO ao `|| 1`: a 1ª versão fazia `(seed >>> 0) || 1` ANTES da mistura,
  // e isso colapsava a semente 0 em 1 — as duas devolviam a MESMA lista. O
  // teste do M-146 pegou. A soma da constante já garante estado não-nulo sem
  // perder a distinção entre sementes.
  let s = (Math.abs(Math.trunc(seed)) >>> 0) + 0x9e3779b9;
  s = Math.imul(s ^ (s >>> 16), 0x21f0aaad) >>> 0;
  s = Math.imul(s ^ (s >>> 15), 0x735a2d97) >>> 0;
  s = ((s ^ (s >>> 15)) >>> 0) || 0x6d2b79f5;
  const rnd = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4_294_967_296;
  };
  for (let i = idx.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [idx[i], idx[j]] = [idx[j], idx[i]];
  }
  return idx.slice(0, n).map((i) => pool[i]);
}

/** Índice do dia (dias desde a época, UTC) — semente da rotação diária. */
export function utcDayIndex(now: Date = new Date()): number {
  return Math.floor(now.getTime() / 86_400_000);
}

/**
 * M-156b — semente por JANELA DE 6H (4 janelas/dia): a semente por DIA fazia
 * o "Vasculhar agora" repetir as MESMAS queries da varredura da manhã (caso
 * real 18/07: manual às 17h achou 2, inseriu 0 — tudo já visto). Com a
 * janela de 6h, cada disparo em horário diferente varre um trecho NOVO do
 * pool; o cron diário (07:00 UTC na época; 08:30 UTC desde a Fase 14) continua
 * determinístico dentro da janela.
 */
export function rotationWindowIndex(now: Date = new Date()): number {
  return Math.floor(now.getTime() / (6 * 3_600_000));
}

// ============================================================
// Fase 14 (1d) — AS RODADAS DO CRON DA DESCOBERTA
//
// A descoberta passou de 1 para 6 execuções por dia num schedule só (o plano
// do Trigger.dev tem 10 e o projeto usa 9): `30 1,8,12,16,19,22 * * *`, em
// trigger/discover-viral-clips.ts. A das 08:30 UTC (05:30 de Brasília) é a
// PRINCIPAL — a 1ª varredura do dia de Brasília, a que já existia. As outras
// cinco são EXTRAS: só trabalham com a flag RADAR_ROUNDS ligada e no regime
// X_TRENDS_ONLY do dono (decisão na casca do cron); desligadas, retornam sem
// ler nada.
// ============================================================

/** Hora UTC da rodada PRINCIPAL do cron da descoberta (08:30 UTC). */
export const RADAR_MAIN_ROUND_UTC_HOUR = 8;

/** Horas UTC do cron da descoberta — as mesmas do `cron` da task (um teste confere). */
export const RADAR_ROUND_UTC_HOURS = [1, 8, 12, 16, 19, 22] as const;

/** Rodada do cron da descoberta: a principal (08:30 UTC) ou uma das extras. */
export type RadarRound = "principal" | "extra";

/**
 * PURA — qual rodada é a execução agendada para `timestamp` (o horário do
 * AGENDAMENTO que o Trigger.dev entrega, não o relógio de quando o run
 * começou: atraso na fila não troca a rodada). Sem horário válido a resposta é
 * "extra" — na dúvida a execução é a que pode ser desligada, nunca a que
 * dispara a varredura completa.
 */
export function radarRoundOf(timestamp: Date | null | undefined): RadarRound {
  return timestamp instanceof Date &&
    timestamp.getUTCHours() === RADAR_MAIN_ROUND_UTC_HOUR
    ? "principal"
    : "extra";
}

/** Um candidato descoberto — espelha o subconjunto do contrato viral_candidates
 * que o fetcher preenche. userId/status/discoveredAt são carimbados no cron.
 * M-168 — 'x'/'x-text' entram pela watchlist do X (mesmos valores do fluxo
 * manual M-123/M-151, então o resto do pipeline já sabe montar).
 * M-195 — 'bluesky'/'bluesky-text' entram pela descoberta do Bluesky
 * (bluesky-discovery.ts): 'bluesky' = post com vídeo nativo (reel),
 * 'bluesky-text' = post de texto/imagem (card). */
export interface RadarCandidate {
  sourcePlatform: "reddit" | "youtube" | "x" | "x-text" | "bluesky" | "bluesky-text" | "mastodon" | "mastodon-text";
  sourceUrl: string;
  videoUrl: string | null;
  audioUrl: string | null;
  title: string | null;
  author: string | null;
  score: number;
  thumbnailUrl: string | null;
  /** M-168 — veio de DESCOBERTA ABERTA (watchlist/busca, não curadoria
   * humana)? Decide o default do juiz caído (fail-closed). NÃO persiste —
   * só vive no lote em memória da varredura. */
  openDiscovery?: boolean;
  /**
   * M-190 — ÍMÃ DE AUDIÊNCIA: este candidato é IA aplicada a um tema de MASSA
   * (esporte, música, cinema/série, celebridade, nostalgia, animais, culinária,
   * automobilismo)? Carimbado pelo classifyAudienceMagnet() na varredura e
   * reaproveitado pelo picker de slot sem reclassificar. NÃO persiste no banco
   * (só vive no lote em memória) — o picker usa o title quando ausente.
   *
   * Por que guardar no candidato em vez de no banco: a regra é sobre ESCOLHA
   * de slot (1 em 3), não sobre o candidato per se; o banco já está cheio de
   * colunas voláteis e o campo não acrescenta nada pra triagem humana.
   */
  audienceMagnet?: boolean;
  /**
   * Fase 14 (1a) — SINAIS medidos na leitura do post: idade real, views por
   * hora, razão contra a mediana do próprio autor e a pré-nota que ordena a
   * fila (contas em radar-prescore.ts). Preenchido pela leitura do X
   * (x-watchlist.ts); as outras fontes não trazem. NÃO persiste em
   * viral_candidates — só vive no lote em memória da varredura. Quem grava é
   * a tabela de apoio viral_candidate_signals (radar-signals.ts, item 1c).
   */
  sinais?: RadarSinais;
  /**
   * Fase 14 (1c) — CONTA LIDA: handle (sem @) da conta cuja página trouxe este
   * post. No repost é diferente de `author`, que é o autor ORIGINAL e leva o
   * crédito: sem este campo, a conta que rende por repost nunca aparecia como
   * "quente" no rodízio da watchlist. Preenchido pela leitura de timeline do X
   * (mapFxTimeline); a ponte, que relê UM post por id, não lê conta nenhuma e
   * deixa vazio. NÃO persiste em viral_candidates — viaja no lote em memória
   * até a gravação em viral_candidate_signals.source_handle
   * (signalsFromCandidate, em radar-signals.ts).
   */
  contaLida?: string;
}

// ============================================================
// M-190 — CLASSIFICADOR DE ÍMÃ DE AUDIÊNCIA (determinístico).
//
// CONTEXTO: a watchlist de 14 contas técnicas de IA (instalada no M-168,
// 21/07/2026) passou a ocupar quase todos os slots do radar. O único Short
// que decolou de verdade (6.674 views, 70.3% retenção, 20/07/2026) era
// "A inteligência artificial marcou a despedida de duas lendas do futebol"
// (fonte @SakerSport) — IA como VEÍCULO de um assunto de massa. O feed de
// Shorts é DESCOBERTA FRIA: jargão técnico de IA não segura brasileiro
// aleatório; futebol segura.
//
// DESIGN: dicionários de termos de domínio MASSA vs TÉCNICO extraídos dos
// casos reais. O algoritmo é de bag-of-words: pontua acertos em cada
// categoria e declara "massa" quando a pontuação de massa > 0 E a pontuação
// técnica é baixa (limiar 2). Sem IA — é decisão de fila.
//
// Por que bag-of-words e não regex: os títulos vêm em EN e PT-BR, em vários
// estilos. Um match simples de substring é mais robusto que regex com âncoras
// pra textos heterogêneos (e mais legível pro time).
// ============================================================

/**
 * Termos de domínio MASSA: IA aplicada a tema que qualquer brasileiro conhece.
 * Caso motivador: "despedida de lendas do futebol" (@SakerSport, 6.674 views).
 * Agrupados por categoria pra facilitar manutenção futura.
 */
export const MASS_DOMAIN_TERMS = [
  // Esporte — a categoria de maior alcance no Brasil
  "futebol", "soccer", "football", "neymar", "messi", "ronaldo", "cr7",
  "copa", "world cup", "olimpiadas", "olympics", "nba", "nfl",
  // ATENÇÃO: "f1" omitido — substring curta demais; bate em "function f1()",
  // "f1 score", "f1 key" em títulos técnicos. Use "formula 1" / "formula one".
  "formula 1", "formula one", "moto gp", "ufc", "boxing", "wrestl",
  "athlete", "atleta", "jogador", "campeao", "campeonato",
  // "lenda" aparece duplicado abaixo (nostalgia); mantido só aqui (esporte).
  "lenda",
  // Música — 2º maior alcance em viralização
  "music", "musica", "song", "cancao", "singer", "cantor", "cantora",
  "album", "remix", "taylorswift", "taylor swift", "beyonce",
  "drake", "billie", "ariana", "anitta",
  // "mc" e "hit" omitidos — "mc" bate em "MCP" (protocolo técnico);
  // "hit" bate em "github" e outros jargões tech. Risco alto de falso positivo.
  // Cinema e séries — nostalgia forte no Shorts
  "movie", "filme", "series", "netflix", "disney", "marvel",
  "star wars", "game of thrones", "breaking bad", "trailer", "oscar",
  "animation", "animacao", "pixar", "dreamworks", "cartoon",
  // "serie" omitido — "series" já cobre; "serie" bate em "serialization" etc.
  // Celebridades / pop culture
  "celebrity", "celebridade", "kardashian", "influencer", "youtuber",
  "streamer", "podcast",
  // "viral", "trend", "trending" REMOVIDOS — descrevem COMO o conteúdo se
  // espalhou, não o domínio do assunto. Causam falso positivo crítico:
  // "MiniMax H3 vai viral" → massScore=1, techScore=1 → classificado como
  // MASSA (errado). O post técnico roubaria o slot de massa do futebol real.
  // Nostalgia / "then vs now"
  "then vs now", "anos 80", "anos 90", "nostalgia", "retro", "vintage",
  "childhood", "infancia", "classic", "classico", "legend",
  // "lenda" removido daqui (duplicata — já aparece em Esporte acima).
  // Animais — alto CTR universal
  "animal", "dog", "cachorro", "gato", "lion", "leao", "tiger",
  // "cat" omitido — bate em "concatenate", "category", "scatter" etc.
  // Culinária
  "food", "comida", "recipe", "receita", "chef", "cooking", "culinaria",
  // Automobilismo (além do F1 já listado)
  "carro", "supercar", "lamborghini", "ferrari", "tesla",
  // "car" omitido — bate em "carbon", "carbon footprint", "scar", "cardiac" etc.
] as const;

/**
 * Termos de domínio TÉCNICO: ferramentas, modelos, benchmarks e jargão
 * que só o público especializado de IA processa. Caso motivador: "MiniMax H3",
 * "Flux 3 vs Seedance", "Unitree G1", "11 repos do GitHub" — todos zeraram
 * no feed de Shorts (descoberta fria).
 *
 * Regra: se o candidato tem 2+ termos técnicos E nenhum de massa, é técnico.
 */
export const TECHNICAL_DOMAIN_TERMS = [
  "minimax", "seedance", "unitree", "flux 3", "sora", "kling", "veo",
  "higgsfield", "runway", "pika", "hailuo", "luma", "midjourney",
  "benchmark", "parameter", "llm", "llama", "mistral",
  "gemini", "gpt-4", "gpt-5", "claude", "anthropic", "openai",
  "hugging face", "huggingface", "github", "repo", "open source",
  "weight", "fine-tun", "rlhf", "rag", "vector", "embedding",
  "token", "inference", "latency", "throughput", "api", "sdk",
  "robotics", "drone tech", "computer vision", "diffusion model",
  // ── M-203 — o vocabulário acima reconhecia "token" e "repo" mas NÃO
  // reconhecia os nomes próprios que dominam o nicho hoje. Medido em
  // 08/08/2026 sobre a fila real: "Qwen3.8-Max", "DeepSeek V4-Flash" e
  // "GPT-Live" pontuavam 1, 1 e ZERO — ou seja, o motor não identificava
  // o próprio nicho quando o candidato dizia o nome dele.
  "chatgpt", "deepseek", "qwen", "grok", "copilot", "perplexity",
  "stable diffusion", "comfyui", "hunyuan", "nano banana", "ollama",
  "nvidia", "replit", "agentic", "chatbot", "deepfake", "multimodal",
  "artificial intelligence", "inteligencia artificial",
  "machine learning", "aprendizado de maquina",
  "text-to-video", "image-to-video", "text-to-image",
  // ── NÃO ADICIONE AQUI sem testar a substring contra palavra comum. ──
  // Esta lista casa por SUBSTRING. A revisão adversarial do M-203 pegou
  // QUATRO termos que eu tinha posto aqui sem pensar nisso:
  //   "lovable"  → "this lovable dog went viral"      (removido de vez)
  //   "cursor"   → "move the cursor to the corner"    (removido de vez)
  //   "generativ"→ "degenerative brain disease"       (foi p/ palavra inteira)
  //   "windsurf" → "best windsurfing spots"           (foi p/ palavra inteira)
  //   "transformer" → o filme "Transformers"          (foi p/ palavra inteira)
  // Os dois primeiros são palavra comum e nem palavra inteira salva:
  // "lovable" e "cursor" são exatamente a palavra do outro sentido.
] as const;

/**
 * M-203 — Termos que identificam IA de forma inequívoca mas são CURTOS demais
 * para busca por SUBSTRING: "ai" bate em "said", "rain", "email", "chain",
 * "again"; "ia" bate em "social", "media", "especial". Estes são casados por
 * PALAVRA INTEIRA (\b), o que resolve o problema sem inflar falsos positivos.
 *
 * É o mesmo cuidado que levou a lista de massa a omitir "car" (bate em
 * "carbon") e "cat" (bate em "category") — só que ali a saída foi descartar
 * o termo, e aqui não dá: "AI" é o nome do nicho.
 */
export const AI_CORE_WORD_TERMS = [
  "ai", "a.i", "ia", "agi", "gpt", "llm", "llms", "ml", "prompt", "prompts",
  // Estes NÃO são curtos — estão aqui porque a busca por substring os fazia
  // bater em palavra de outro domínio. Como palavra inteira ficam corretos:
  //   "generative" ≠ "degenerative" (doença)
  //   "transformer" ≠ "transformers" (o filme)
  //   "windsurf"   ≠ "windsurfing"   (o esporte)
  //   "neural"     ≠ "neuralgia"     (o sintoma)
  "generative", "generativa", "generativo",
  "transformer", "windsurf", "neural",
] as const;

/** Pontuação mínima de termos técnicos pra um candidato ser classificado
 * como "técnico" (quando não há sinal de massa). */
const TECHNICAL_SCORE_THRESHOLD = 2;

/**
 * M-203 — PURA. Conta os sinais de domínio de um texto. É a FONTE ÚNICA
 * de contagem: `classifyAudienceMagnet` (classificação binária de massa) e
 * `nicheAffinity` (fator de ranking) consomem daqui, então as duas nunca
 * divergem sobre o que é técnico. Antes do M-203 a contagem vivia inline
 * dentro do classify — quem escrevesse uma segunda leitura do vocabulário
 * a copiaria e as duas envelheceriam separado.
 */
export function domainSignals(
  text: string | null | undefined,
  author: string | null | undefined = null
): { massScore: number; techScore: number } {
  // Normaliza em NFD e remove diacríticos pra "música" bater em "musica".
  const haystack = `${text ?? ""} ${author ?? ""}`
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");
  if (!haystack.trim()) return { massScore: 0, techScore: 0 };

  let massScore = 0;
  for (const term of MASS_DOMAIN_TERMS) {
    if (haystack.includes(term)) massScore++;
  }

  let techScore = 0;
  for (const term of TECHNICAL_DOMAIN_TERMS) {
    if (haystack.includes(term)) techScore++;
  }
  // Termos curtos: palavra inteira. Fronteira montada à mão em vez de \b
  // porque \b não fecha depois de "." em "a.i" e o termo sairia sem match.
  // O ponto conta como caractere de palavra (para "a.i" sobreviver ao split),
  // então pontuação de fim de frase gruda no token: "the a.i. revolution"
  // produzia "a.i." e o Set procurava "a.i" — nunca casava. Tirar os pontos
  // das PONTAS resolve sem desmontar "a.i" no miolo.
  const palavras = new Set(
    haystack
      .split(/[^a-z0-9.]+/)
      .map((p) => p.replace(/^\.+|\.+$/g, ""))
      .filter(Boolean)
  );
  for (const term of AI_CORE_WORD_TERMS) {
    if (palavras.has(term)) techScore++;
  }

  return { massScore, techScore };
}

/**
 * M-190 — Classifica se um candidato é "ímã de audiência" (tema de massa)
 * com base em bag-of-words DETERMINÍSTICA sobre o título e o autor.
 *
 * Retorna `true` quando o texto contém ao menos 1 termo de domínio massa
 * E a pontuação técnica NÃO é alta demais (ou seja: "IA no futebol" é massa,
 * mas "Flux 3 rendeu 50k views no campeonato" é técnico com sinal de massa —
 * neste caso a MASSA ganha, porque o tema principal é o campeonato).
 *
 * PURA: sem I/O, sem IA. Testável.
 *
 * @param text - Título do candidato (ou qualquer texto de contexto).
 * @param author - Handle/nome do autor; entra no mesmo saco de busca do texto.
 *
 * ⚠️ ACHADO M-203 (08/08/2026): este parágrafo dizia que "@SakerSport"
 * classificava esporte. NÃO classifica, e nunca classificou — "sport" e
 * "esporte" não estão em MASS_DOMAIN_TERMS (só "futebol", "soccer", "nba"...).
 * O handle só é útil quando contém um termo que está na lista de fato.
 * Corrigir a lista é mudança de escopo próprio (mexe na classificação de
 * massa de todo o radar) — registrado em docs/MELHORIAS.md, não remendado
 * de carona aqui.
 */
export function classifyAudienceMagnet(
  text: string | null | undefined,
  author: string | null | undefined = null
): boolean {
  // M-203 — contagem delegada a domainSignals (fonte única).
  const { massScore, techScore } = domainSignals(text, author);

  // Sem nenhum sinal de massa → técnico por padrão.
  if (massScore === 0) return false;

  // Com sinal de massa: só é técnico SE a pontuação técnica for alta o
  // suficiente para SUPERAR o sinal de massa. Na prática, um título como
  // "Flux 3 recriou a Copa do Mundo" tem 1 técnico + 1 massa → massa vence.
  // Massa vence a menos que o sinal técnico seja muito mais forte.
  return techScore < TECHNICAL_SCORE_THRESHOLD || massScore >= techScore;
}

// ============================================================
// M-203 — AFINIDADE COM O NICHO COMO FATOR DE RANKING.
//
// MANDATO (08/08/2026): "olhar as postagens por engajamento sem levar em
// consideração o público, o nicho, o tom de comunicação é um erro (...) o
// postador foi criado não só pra postar aleatoriamente mas postar o que
// funciona e gerar engajamento e seguidores REAIS construindo autoridade
// sólida no nicho proposto, pensando em futuras parcerias, publicidade e
// vendas".
//
// O QUE ESTAVA ERRADO: o M-194 acertou ao matar a prioridade por fonte, mas
// deixou o ranking com dois fatores só — engajamento e frescor. Nenhum deles
// pergunta PARA QUEM o conteúdo serve. O resultado apareceu na fila real de
// 08/08: 8 dos 20 candidatos mais bem colocados não tinham sinal nenhum de
// IA ("Elon Musk then vs now", "Dark Fantasy Queen Awakens"). Views altas,
// público errado, autoridade zero — seguidor que vem por isso não compra,
// não fecha parceria e ainda envenena o alcance dos posts seguintes, porque
// a rede passa a entregar para quem não interage com o nicho.
//
// A ESCALA, e por que a PONTE vale mais que o nicho puro: o M-97 já mandava
// "carona em assunto em alta COM ponte pro nicho", e a descoberta fria
// exige tema de massa (futebol fez 6.674 views no Shorts; jargão de IA fez
// 0). Massa e nicho não são opostos — a combinação é o alvo. O que precisa
// morrer é a massa PELADA, sem ponte, que traz o seguidor errado.
// ============================================================

/** Tema de massa COM ponte pro nicho — alcance e autoridade juntos (M-97). */
export const AFFINITY_BRIDGE = 1.0;
/** Nicho puro: constrói autoridade, alcance menor na descoberta fria. */
export const AFFINITY_NICHE = 0.85;
/** Sem sinal de nenhum lado — incógnita, não punida nem premiada. */
export const AFFINITY_UNKNOWN = 0.45;
/** Massa PELADA: alcance que não constrói nada. Rebaixado, não banido —
 * ainda vence um candidato de nicho com engajamento irrisório. */
export const AFFINITY_MASS_ONLY = 0.25;

/**
 * M-203 — PURA. Fator em [0,1] que mede quanto o candidato serve ao público
 * do nicho. Multiplica o score de relevância no radar-autopilot.
 *
 * Rebaixa, nunca bane: um candidato de massa com engajamento excepcional
 * ainda pode vencer um de nicho fraco — o que não pode é vencer SÓ por ter
 * mais views, que era o comportamento até aqui.
 */
export function nicheAffinity(
  text: string | null | undefined,
  author: string | null | undefined = null
): number {
  const { massScore, techScore } = domainSignals(text, author);
  if (techScore > 0 && massScore > 0) return AFFINITY_BRIDGE;
  if (techScore > 0) return AFFINITY_NICHE;
  if (massScore > 0) return AFFINITY_MASS_ONLY;
  return AFFINITY_UNKNOWN;
}

/**
 * M-111c/M-168 — default de relevância quando o juiz NÃO respondeu (caído ou
 * item sem veredito no lote): descoberta ABERTA (busca YouTube, watchlist do
 * X) = fail-closed (rejeita — sem juiz, busca aberta enchia o painel de lixo
 * e conta oficial posta muito não-postável); Reddit/manual = fail-open
 * (pré-curados por upvotes/pelo fundador — o humano segue como gate final).
 * PURA — usada no catch do cron E no default por índice do radar-phrase,
 * pra as duas pontas nunca divergirem em silêncio.
 */
export function judgeDownDefaultRelevant(c: {
  sourcePlatform: string;
  openDiscovery?: boolean;
}): boolean {
  return !(c.sourcePlatform === "youtube" || c.openDiscovery === true);
}

// ============================================================
// REDDIT — GET /r/<sub>/top.json?t=day (JSON público, sem chave).
// ============================================================

/** Desescapa entidades HTML que o Reddit injeta nas URLs (&amp; -> &, etc.). */
export function unescapeRedditUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = String(raw)
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
  return s || null;
}

/**
 * Deriva a URL da trilha DASH de ÁUDIO a partir do fallback_url do vídeo.
 *
 * FRAGILIDADE (documentada de propósito): o `fallback_url` do Reddit é o MP4 do
 * VÍDEO SEM ÁUDIO — o áudio vive num arquivo DASH separado no MESMO diretório.
 * O padrão histórico é trocar o segmento de resolução (ex.: `DASH_720.mp4`,
 * `DASH_480`) por `DASH_AUDIO_128.mp4`. Isso NÃO é contrato oficial do Reddit e
 * pode mudar/quebrar; alguns vídeos (GIFs sem som) não têm áudio nenhum. Por
 * isso: só derivamos quando `has_audio` é verdadeiro (ou desconhecido), e o
 * consumidor deve tolerar 404 na hora do download (candidato vira 'failed', sem
 * crash). Retorna null quando não dá pra derivar com segurança.
 */
export function deriveRedditAudioUrl(
  fallbackUrl: string | null | undefined,
  hasAudio: boolean | undefined
): string | null {
  const clean = unescapeRedditUrl(fallbackUrl);
  if (!clean) return null;
  // has_audio === false é o único sinal CONFIÁVEL de que não há trilha.
  if (hasAudio === false) return null;

  // Separa a query (?source=fallback&...) do path do arquivo.
  const [path, query] = clean.split("?", 2);
  // Casa o segmento de resolução no fim do path: /DASH_720.mp4 ou /DASH_720
  const m = path.match(/\/DASH_\d+(?:\.mp4)?$/i);
  if (!m) return null;
  const audioPath = path.slice(0, m.index) + "/DASH_AUDIO_128.mp4";
  return query ? `${audioPath}?${query}` : audioPath;
}

/** Shape mínimo de um child do listing do Reddit (só o que usamos). */
interface RedditListing {
  data?: {
    children?: Array<{
      data?: {
        is_video?: boolean;
        score?: number;
        title?: string;
        author?: string;
        permalink?: string;
        thumbnail?: string;
        media?: {
          reddit_video?: {
            fallback_url?: string;
            duration?: number;
            has_audio?: boolean;
          };
        };
      };
    }>;
  };
}

/**
 * Mapeia UM listing do Reddit em candidatos. PURA e testável (recebe o JSON já
 * parseado). Filtra: é vídeo nativo do Reddit, score >= minScore, duração <=
 * MAX_CLIP_SECONDS. Extrai fallback_url (mp4 sem áudio), deriva a trilha DASH,
 * desescapa a thumbnail, monta o permalink absoluto como source_url.
 */
export function parseRedditListing(
  json: unknown,
  minScore: number
): RadarCandidate[] {
  const listing = json as RedditListing;
  const children = listing?.data?.children;
  if (!Array.isArray(children)) return [];

  const out: RadarCandidate[] = [];
  for (const child of children) {
    const d = child?.data;
    if (!d || d.is_video !== true) continue;

    const rv = d.media?.reddit_video;
    if (!rv || !rv.fallback_url) continue;

    const score = typeof d.score === "number" ? d.score : 0;
    if (score < minScore) continue;

    const duration = typeof rv.duration === "number" ? rv.duration : null;
    if (duration !== null && duration > MAX_CLIP_SECONDS) continue;

    const videoUrl = unescapeRedditUrl(rv.fallback_url);
    if (!videoUrl) continue;

    const permalink = d.permalink ? `https://www.reddit.com${d.permalink}` : null;
    if (!permalink) continue; // sem source_url não há como creditar/dedup

    // thumbnail: o Reddit devolve 'self'/'default'/'nsfw' pra posts sem imagem.
    const thumb = unescapeRedditUrl(d.thumbnail);
    const thumbnailUrl =
      thumb && /^https?:\/\//i.test(thumb) ? thumb : null;

    out.push({
      sourcePlatform: "reddit",
      sourceUrl: permalink,
      videoUrl,
      audioUrl: deriveRedditAudioUrl(rv.fallback_url, rv.has_audio),
      title: d.title?.trim() || null,
      author: d.author ? `u/${d.author}` : null,
      score,
      thumbnailUrl,
    });
  }
  return out;
}

/**
 * Busca vídeos virais nos subreddits dados (top do dia). GRÁTIS (JSON público),
 * com User-Agent próprio (o Reddit bloqueia UA vazio). Uma fonte fora do ar é
 * ISOLADA: loga e segue — nunca derruba o radar. Retorna a lista agregada.
 */
/**
 * M-111 (fix pós-1ª varredura) — o Reddit BLOQUEOU o .json público (403 até
 * com UA de navegador, confirmado em 2026-07-06). O caminho oficial é a API
 * OAuth com client_credentials (grátis, 100 req/min): app criado em
 * reddit.com/prefs/apps → REDDIT_CLIENT_ID/REDDIT_CLIENT_SECRET no env.
 * Sem as envs → tenta o caminho público (pode voltar a funcionar) e falha
 * gracioso. Token cacheado no módulo (dura ~1h; margem de 5min).
 */
let redditTokenCache: { token: string; expiresAt: number } | null = null;

async function redditAccessToken(): Promise<string | null> {
  const id = process.env.REDDIT_CLIENT_ID;
  const secret = process.env.REDDIT_CLIENT_SECRET;
  if (!id || !secret) return null;
  if (redditTokenCache && Date.now() < redditTokenCache.expiresAt) {
    return redditTokenCache.token;
  }
  try {
    const res = await fetch("https://www.reddit.com/api/v1/access_token", {
      method: "POST",
      headers: {
        Authorization:
          "Basic " + Buffer.from(`${id}:${secret}`).toString("base64"),
        "Content-Type": "application/x-www-form-urlencoded",
        "User-Agent": REDDIT_USER_AGENT,
      },
      body: "grant_type=client_credentials",
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      console.warn(`[viral-radar] reddit oauth respondeu ${res.status}`);
      return null;
    }
    const json = (await res.json()) as {
      access_token?: string;
      expires_in?: number;
    };
    if (!json.access_token) return null;
    redditTokenCache = {
      token: json.access_token,
      expiresAt: Date.now() + ((json.expires_in ?? 3600) - 300) * 1000,
    };
    return json.access_token;
  } catch (err) {
    console.warn(
      `[viral-radar] reddit oauth falhou (${
        err instanceof Error ? err.message : String(err)
      })`
    );
    return null;
  }
}

export async function fetchRedditViralVideos(
  subreddits: string[],
  minScore: number
): Promise<RadarCandidate[]> {
  const all: RadarCandidate[] = [];
  // Com OAuth vai pra oauth.reddit.com (caminho suportado); sem envs, tenta o
  // público como última cartada.
  const token = await redditAccessToken();
  const base = token ? "https://oauth.reddit.com" : "https://www.reddit.com";
  for (const sub of subreddits) {
    const clean = sub.trim().replace(/^r\//i, "");
    if (!clean) continue;
    try {
      const res = await fetch(
        `${base}/r/${encodeURIComponent(clean)}/top${token ? "" : ".json"}?t=day&limit=25&raw_json=1`,
        {
          headers: {
            "User-Agent": REDDIT_USER_AGENT,
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          signal: AbortSignal.timeout(15_000),
        }
      );
      if (!res.ok) {
        console.warn(
          `[viral-radar] reddit r/${clean} respondeu ${res.status} — pulando`
        );
        continue;
      }
      const json = await res.json();
      all.push(...parseRedditListing(json, minScore));
    } catch (err) {
      // Fonte fora do ar / timeout / JSON quebrado: loga e segue (graceful).
      console.warn(
        `[viral-radar] reddit r/${clean} falhou (${
          err instanceof Error ? err.message : String(err)
        }) — pulando`
      );
    }
  }
  return all;
}

// ============================================================
// YOUTUBE — GET /youtube/v3/search (Bearer do token EXISTENTE do canal).
// O download do YouTube fica pro futuro: video_url = null, o card linka a fonte.
// ============================================================

/** Shape mínimo da resposta do search do YouTube (só o que usamos). */
interface YouTubeSearchResponse {
  items?: Array<{
    id?: { videoId?: string };
    snippet?: {
      title?: string;
      channelTitle?: string;
      thumbnails?: {
        high?: { url?: string };
        medium?: { url?: string };
        default?: { url?: string };
      };
    };
  }>;
  error?: { code?: number; message?: string };
}

/**
 * Mapeia a resposta do search do YouTube em candidatos. PURA e testável.
 * source_url = watch?v=<id>; video_url = null (download é futuro — o card do
 * painel linka a fonte). Pega a melhor thumbnail disponível. Sem score de views
 * aqui (a busca ordena por viewCount mas não devolve o número no search básico;
 * fica 0 — o sinal é o ranking). Itens sem videoId são pulados.
 */
export function mapYouTubeSearch(json: unknown): RadarCandidate[] {
  const resp = json as YouTubeSearchResponse;
  const items = resp?.items;
  if (!Array.isArray(items)) return [];

  const out: RadarCandidate[] = [];
  for (const it of items) {
    const videoId = it?.id?.videoId;
    if (!videoId) continue;
    const sn = it.snippet ?? {};
    const thumb =
      sn.thumbnails?.high?.url ??
      sn.thumbnails?.medium?.url ??
      sn.thumbnails?.default?.url ??
      null;
    out.push({
      sourcePlatform: "youtube",
      sourceUrl: `https://www.youtube.com/watch?v=${videoId}`,
      // Download do YouTube fica pro futuro (fora do escopo v1).
      videoUrl: null,
      audioUrl: null,
      title: sn.title?.trim() || null,
      author: sn.channelTitle?.trim() || null,
      score: 0,
      thumbnailUrl: thumb,
    });
  }
  return out;
}

// ============================================================
// M-111b — QUALIDADE DO RADAR (queixa do fundador: spam irrelevante em outras
// línguas). Três camadas: (1) heurísticas puras abaixo; (2) views REAIS via
// videos.list como piso de viralização; (3) juiz de relevância Gemini no cron.
// ============================================================

/** Proporção de caracteres fora do latim/comum. Título em devanágari/árabe/
 *  bengali etc. não serve pro público pt-BR (o texto na tela é ilegível). PURA. */
export function nonLatinRatio(text: string): number {
  const chars = [...(text || "")].filter((c) => /\S/.test(c));
  if (chars.length === 0) return 0;
  // Comparação por code point (sem classes unicode frágeis): latim básico e
  // estendido, pontuação geral, moeda e emojis NÃO contam como "outra língua".
  const nonLatin = chars.filter((c) => {
    const cp = c.codePointAt(0) ?? 0;
    if (cp <= 0x024f) return false; // ASCII + latim-1 + latim estendido A/B
    if (cp >= 0x1e00 && cp <= 0x1eff) return false; // latim estendido adicional
    if (cp >= 0x2000 && cp <= 0x206f) return false; // pontuação geral
    if (cp >= 0x20a0 && cp <= 0x20cf) return false; // símbolos de moeda
    if (cp >= 0x1f000) return false; // emoji
    return true;
  }).length;
  return nonLatin / chars.length;
}

/** Densidade de hashtags no título (spam-farm usa 6+). PURA. */
export function hashtagCount(text: string): number {
  return ((text || "").match(/#/g) ?? []).length;
}

/**
 * M-200 — MARCADORES DE MERCADO ESTRANGEIRO no título.
 *
 * CASO REAL (05/08/2026): o candidato de MAIOR score da fila (836.673 views)
 * era "Ramayan x Varanasi War | Telugu Trailer | Mahesh B" — um trailer
 * fan-made indiano. As 836k views são da Índia; o público desta conta é
 * brasileiro e não conhece Ramayan nem fala télugo. Como o ranking do M-194 é
 * por score, ele seria o PRIMEIRO escolhido.
 *
 * POR QUE AS DEFESAS EXISTENTES NÃO PEGARAM:
 *   • `relevanceLanguage=en&regionCode=US` na busca (M-111b, nasceu da queixa
 *     "shorts em urdu/indonésio") são DICAS de relevância, não filtros duros —
 *     o YouTube ainda devolve conteúdo de outros mercados quando é popular.
 *   • `nonLatinRatio` só pega alfabeto não-latino, e este título está todo em
 *     caracteres latinos: o idioma está NOMEADO, não escrito.
 *
 * A lista é de NOMES DE IDIOMA/INDÚSTRIA em alfabeto latino. Não bane o país
 * nem o assunto: um vídeo de IA feito na Índia com título em inglês continua
 * passando — o que sai é o que se anuncia como conteúdo PARA outro mercado.
 */
const FOREIGN_MARKET_MARKERS = [
  "telugu", "hindi", "tamil", "kannada", "malayalam", "marathi",
  "punjabi", "bhojpuri", "bangla", "bengali", "urdu", "pashto",
  "sinhala", "nepali", "gujarati", "odia", "assamese",
  "tollywood", "kollywood", "mollywood", "bollywood",
];

/** PURA — o título se anuncia como conteúdo de outro mercado linguístico? */
export function hasForeignMarketMarker(title: string): boolean {
  const t = (title || "").toLowerCase();
  // Fronteira de palavra: "hindi" não pode casar dentro de outra palavra.
  return FOREIGN_MARKET_MARKERS.some((m) =>
    new RegExp(`\\b${m}\\b`, "i").test(t)
  );
}

/** Filtro heurístico barato PRÉ-juiz: derruba o spam óbvio sem gastar IA. PURA. */
export function passesHeuristicQuality(c: RadarCandidate): boolean {
  const title = c.title ?? "";
  if (!title.trim()) return false;
  if (nonLatinRatio(title) > 0.2) return false; // ilegível pro público
  if (hashtagCount(title) > 4) return false; // spam-farm de hashtag
  // M-200 — audiência de outro mercado: views altas que não convertem aqui.
  if (hasForeignMarketMarker(title)) return false;
  return true;
}

/**
 * Busca as VIEWS reais dos vídeos (videos.list, 1 chamada por lote de até 50 ids)
 * e devolve Map id→views. A search API não retorna estatísticas — sem isto o
 * "viral" era só palavra na query. Falha graciosa → Map vazio (piso não aplica).
 */
export async function fetchYouTubeViewCounts(
  videoIds: string[],
  accessToken: string
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (videoIds.length === 0 || !accessToken) return out;
  try {
    const url =
      "https://www.googleapis.com/youtube/v3/videos?part=statistics" +
      `&id=${encodeURIComponent(videoIds.slice(0, 50).join(","))}`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json()) as {
      items?: Array<{ id?: string; statistics?: { viewCount?: string } }>;
      error?: { code?: number; message?: string };
    };
    if (!res.ok || json.error) return out;
    for (const it of json.items ?? []) {
      if (it.id) out.set(it.id, Number(it.statistics?.viewCount ?? 0));
    }
  } catch {
    // graceful — sem views, o piso simplesmente não corta
  }
  return out;
}

/** Extrai o videoId de uma sourceUrl watch?v=. PURA. */
export function youtubeIdFromUrl(url: string): string | null {
  const m = /[?&]v=([\w-]{6,})/.exec(url || "");
  return m ? m[1] : null;
}

/** publishedAfter (RFC3339) = agora - N dias. PURA. */
export function publishedAfterISO(days: number, now: Date = new Date()): string {
  return new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString();
}

/** M-119b — modos de busca do radar: "proven" = campeões da semana (viewCount/
 * 7d — topo ESTÁVEL: devolve os mesmos vídeos dia após dia, e o descartado
 * nunca volta, então o radar secava); "surging" = enviados nas últimas 48h
 * ordenados por data — combinado com o piso de views (videos.list depois),
 * sobra só vídeo NOVO que já explodiu = viralizando AGORA. As duas buscas
 * rodam por query em toda varredura; o dedup mata a sobreposição. */
export type YtSearchMode = "proven" | "surging";

/**
 * Busca showcases virais no YouTube pra UMA query. GRÁTIS via YouTube Data API
 * com o Bearer do token EXISTENTE do canal (reusa o refresh do youtube-client no
 * cron — aqui recebemos o access token já pronto). Curtos, no modo escolhido
 * (M-119b). Falha (rede/quota/403) é ISOLADA: loga e devolve [].
 */
export async function fetchYouTubeViralShowcases(
  query: string,
  accessToken: string,
  mode: YtSearchMode = "proven"
): Promise<RadarCandidate[]> {
  const q = query.trim();
  if (!q || !accessToken) return [];
  try {
    // M-111b — order=viewCount + query genérica pescava SPAM global de hashtag
    // (shorts em urdu/indonésio de #viral, queixa do fundador). relevanceLanguage
    // + regionCode puxam o pool anglófono onde vivem as showcases de IA; a
    // relevância REAL é garantida depois (heurísticas + juiz Gemini + piso de views).
    // M-119b (2ª calibração, provada em teste local): surging = MAIS VISTOS
    // dentro de 48h — order=date trazia uploads de minutos de vida com ~0 views
    // e o piso matava 100% (3 varreduras reais: inserted=0). viewCount + janela
    // DESLIZANTE de 48h rotaciona o topo diariamente (o que o proven/7d não faz).
    const modeParams =
      mode === "surging"
        ? `&order=viewCount&publishedAfter=${encodeURIComponent(publishedAfterISO(2))}`
        : `&order=viewCount&publishedAfter=${encodeURIComponent(publishedAfterISO(7))}`;
    const url =
      "https://www.googleapis.com/youtube/v3/search" +
      "?part=snippet&type=video&videoDuration=short" +
      "&relevanceLanguage=en&regionCode=US" +
      modeParams +
      // M-153 — 10→15 por query ("o radar só puxa 3 vídeos" — o funil
      // dedup+heurística+juiz+piso estreita muito; mais entrada = mais saída).
      `&q=${encodeURIComponent(q)}&maxResults=15`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json()) as YouTubeSearchResponse;
    if (!res.ok || json.error) {
      console.warn(
        `[viral-radar] youtube search "${q}" respondeu ${
          json.error?.code ?? res.status
        }: ${json.error?.message ?? "erro"} — pulando`
      );
      return [];
    }
    return mapYouTubeSearch(json);
  } catch (err) {
    console.warn(
      `[viral-radar] youtube search "${q}" falhou (${
        err instanceof Error ? err.message : String(err)
      }) — pulando`
    );
    return [];
  }
}

// ============================================================
// HELPERS PUROS DE ORQUESTRAÇÃO (dedup, cap, config) — testáveis sem rede/DB.
// ============================================================

/** Lê uma lista CSV de env com fallback pra default (vazio -> default). */
export function parseCsvEnv(
  raw: string | undefined,
  fallback: string[]
): string[] {
  if (!raw) return fallback;
  const parts = raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts : fallback;
}

/**
 * Remove candidatos cujo source_url já existe (dedup por URL). PURA: recebe o
 * conjunto de URLs conhecidas e também deduplica DENTRO do lote (dois subreddits
 * podem devolver o mesmo cross-post). Preserva a ordem de descoberta.
 */
export function dedupeCandidates(
  candidates: RadarCandidate[],
  knownUrls: Set<string>
): RadarCandidate[] {
  const seen = new Set(knownUrls);
  const out: RadarCandidate[] = [];
  for (const c of candidates) {
    if (!c.sourceUrl || seen.has(c.sourceUrl)) continue;
    seen.add(c.sourceUrl);
    out.push(c);
  }
  return out;
}

/** Cap de candidatos 'new' vivos por usuário (mais antigos além do cap saem). */
export const NEW_CANDIDATES_CAP = 30;

/** fail_reason usado quando um candidato 'new' passa do cap por idade. */
export const EXPIRED_FAIL_REASON = "expirado";

/**
 * Fase 14 (1d) — começo do fail_reason do candidato que o JUIZ reprovou na
 * descoberta. Ele é gravado como 'dismissed' (antes não era gravado): entra no
 * dedup por URL e não é julgado de novo a cada varredura. Não é material —
 * não conta como descoberto do dia, não ocupa o teto de 'new' vivos, não
 * esquenta conta no rodízio e não aparece no painel.
 */
export const JUDGE_REJECTED_FAIL_PREFIX = "reprovado pelo juiz";

/** Teto do fail_reason do reprovado (a nota do juiz já vem cortada em 280). */
const JUDGE_REJECTED_FAIL_MAX_CHARS = 400;

/**
 * PURA — fail_reason do candidato reprovado pelo juiz:
 * "reprovado pelo juiz: <motivo>". O motivo é a nota do juiz; sem nota, a
 * classe que ele deu; sem as duas, diz que não houve motivo.
 */
export function judgeRejectedFailReason(
  note: string | null | undefined,
  judgeClass?: string | null
): string {
  const motivo =
    (note ?? "").trim() ||
    ((judgeClass ?? "").trim() ? `classe ${(judgeClass ?? "").trim()}` : "") ||
    "sem motivo informado";
  return `${JUDGE_REJECTED_FAIL_PREFIX}: ${motivo}`.slice(
    0,
    JUDGE_REJECTED_FAIL_MAX_CHARS
  );
}

/**
 * Dado os IDs dos candidatos 'new' vivos ORDENADOS do mais novo pro mais antigo,
 * devolve os IDs que ESTOURAM o cap (excedentes = os mais antigos), pra virarem
 * 'dismissed' com fail_reason 'expirado'. PURA. Ex.: 35 vivos, cap 30 -> os 5
 * mais antigos são retornados.
 */
export function overCapIds(
  newestFirstIds: string[],
  cap: number = NEW_CANDIDATES_CAP
): string[] {
  if (newestFirstIds.length <= cap) return [];
  return newestFirstIds.slice(cap);
}
