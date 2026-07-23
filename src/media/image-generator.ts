import { python } from "@trigger.dev/python";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeFile, unlink } from "node:fs/promises";
import { fetchPixabayPhoto, fetchPixabayPhotoRanked } from "./image-fetcher.js";
import { fetchPexelsPhoto } from "./pexels-fetcher.js";
import { isBadStockQuery } from "./image-relevance.js";
import { envFlag, envInt } from "../config/env.js";
import {
  fetchToolLogo,
  toolImageEnabled,
  fetchToolScreenshot,
  toolScreenshotEnabled,
} from "./tool-image-fetcher.js";

export interface ImageParams {
  text: string;
  width?: number;
  height?: number;
  niche: string;
  instagramHandle?: string;
  slideNumber?: number;
  totalSlides?: number;
  /** W-28 — molde visual: "default" (texto sobre foto) | "thread" (card de tweet). */
  template?: string;
  /** W-28 (thread) — nome de exibição do autor no card (ex.: nome da conta). */
  authorName?: string;
  /**
   * M-107 #1 — slide de CONVERSÃO ("__FOLLOW__", appendado pelo carousel-task):
   * o renderer curto-circuita pro follow-card e NADA de fundo é buscado
   * (a cascata de imagem é pulada — o card tem arte própria).
   */
  followSlide?: boolean;
  /** W-28 (thread) — caminho local da foto de perfil (avatar). Ausente → monograma. */
  avatarPath?: string;
  /** M-154 (tweet-print) — card em modo DARK (canvas Nebula + card do X dark). */
  dark?: boolean;
  /** M-154 (tweet-print) — MANCHETE PT-BR desenhada no topo da imagem. */
  headline?: string;
  /** M-158 (tweet-print) — FOTO do post embutida no card (caminho local).
   *  Vira o background_path do template thread, pulando a cascata de fundo. */
  photoPath?: string;
  /**
   * M-110 — slide SINTÉTICO de PROVA DOCUMENTAL (template "dramatic" de notícia):
   * card branco/creme recriando a FONTE da matéria (publisher + manchete + data +
   * URL real JÁ VALIDADA pelo motor). Quando presente, curto-circuita a cascata de
   * fundo (igual followSlide — o card tem arte própria) e é repassado ao python
   * como `proof_slide`. O motor já validou a url contra o brief; a IA nunca escreve
   * URL solta — o renderer a desenha determinísticamente a partir deste dado.
   */
  proofSlide?: {
    publisher: string;
    headline: string;
    dateISO?: string;
    url: string;
  };
  /**
   * M-45 — query da foto de fundo derivada do TEMA do post (2-4 palavras EN
   * geradas pela IA). Quando ausente, a busca cai para a query do nicho — então
   * a foto deixa de ser genérica e passa a conversar com o conteúdo do post.
   */
  imageQuery?: string;
  /**
   * W-41 — caminho local de uma imagem de fundo JÁ PRONTA (ex.: a imagem
   * dramática da capa do reel). Quando presente, é passada direto ao python
   * (background_path) e a seleção interna de fundo (IA/Pixabay) é PULADA. O
   * chamador é dono do arquivo (esta função NÃO o apaga).
   */
  backgroundPath?: string;
  /**
   * Domínio OFICIAL da ferramenta deste slide (ex.: "canva.com"). Quando
   * presente no template "dramatic" e com LOGO_DEV_TOKEN configurado, o LOGO
   * REAL (logo.dev) é composto como selo no slide. Ausente/sem token/marca
   * desconhecida → slide normal (fallback gracioso).
   */
  logoDomain?: string;
  /**
   * M-179 — texto do SLIDE 1 do carrossel, usado como SEED da composição
   * tipográfica (template "typographic"). O carousel-task passa o MESMO valor a
   * todos os slides para o carrossel inteiro compartilhar uma "família" de
   * composição (alinhamento/acento/barra) — coerência visual determinística.
   * Ausente → o Python deriva o seed do texto do próprio slide (fallback).
   */
  compSeedText?: string;
  /**
   * M-103 — ORÇAMENTO de imagem COMPARTILHADO entre os slides de um carrossel.
   * Os contadores são objetos-por-referência (mutados por slide) para que o teto
   * de cota valha para o carrossel INTEIRO, não por slide isolado. `maxShots`/
   * `maxGemini` = teto por carrossel; `shotsUsed` conta no SUCESSO (screenshot é
   * grátis); `geminiUsed` conta na TENTATIVA (a cota é escassa — limitar tries
   * protege em 429-storm). Ausente (imagem única) → a cascata do carrossel nem
   * roda. Controlado pelo carousel-task, espelha MAX_SHOTS/MAX_GEMINI do reel v2.
   */
  carouselBudget?: {
    maxShots: number;
    shotsUsed: { n: number };
    maxGemini: number;
    geminiUsed: { n: number };
    /**
     * M-105 — teto de fotos de STOCK grátis (Pexels/Pixabay COM relevância+piso)
     * por carrossel; `stockUsed` conta no SUCESSO (a foto entrou). Garante imagem
     * coerente no miolo mesmo com a cota Gemini estourada (429), sem repetir o
     * M-98: só passa quando a foto casa com a query do slide (piso de score).
     */
    maxStock: number;
    stockUsed: { n: number };
    /**
     * M-170 — domínios de ferramenta que JÁ ganharam visual (screenshot ou
     * selo de logo) NESTE carrossel. Caso real (21/07): a IA marcou o mesmo
     * domínio em 3 slides do miolo, o screenshot falhou (teto Microlink) e a
     * reserva M-124 estampou o MESMO selo da OpenAI 3x seguidas — o Editor
     * Visual reprovou tudo. Um domínio = um visual de ferramenta; os slides
     * repetidos seguem a cascata normal (stock→Gemini→gradiente limpo).
     */
    toolVisualDomains?: Set<string>;
  };
}

/**
 * Invoca src/python/generate_image.py e retorna Buffer PNG.
 *
 * O script recebe JSON via argv[1] e imprime base64 em stdout.
 * Integração Python→Node.js via base64 conforme padrão documentado em
 * 03-RESEARCH.md (Pattern 2).
 *
 * Caminho opcional de fundo por IA (GATED por env, com fallback gracioso):
 *   IMAGE_PROVIDER="ai"       → fundo por IA em todos os slides
 *   IMAGE_PROVIDER="ai-cover" → fundo por IA só na CAPA (slide 1/imagem única);
 *                               demais slides usam Pixabay (M-47, controla custo)
 *   Provedor: Gemini reusando GEMINI_API_KEY (default) OU um endpoint próprio
 *   (AI_IMAGE_API_URL + AI_IMAGE_API_KEY). O fundo vai ao python via o campo
 *   OPCIONAL `background_path`. Em QUALQUER falha (env ausente, rede, timeout,
 *   modelo 404, sem imagem) cai para Pixabay e, por fim, para o gradiente
 *   Pillow — nunca derruba a geração.
 *
 * @throws Error se o script retornar stdout vazio (indica falha no script)
 */
export async function generateImage(params: ImageParams): Promise<Buffer> {
  const width = params.width ?? 1080;
  const height = params.height ?? 1080;

  // Seleção do FUNDO do slide (fallback gracioso → gradiente Pillow):
  //   IMAGE_PROVIDER="ai"        → fundo por IA em TODOS os slides
  //   IMAGE_PROVIDER="ai-cover"  → fundo por IA só na CAPA (slide 1 / imagem única)
  //                                — M-47: chama a atenção sem o custo de IA em todos
  //   IMAGE_PROVIDER="none"      → só gradiente
  //   default                    → FOTO Pixabay (caminho premium padrão)
  const provider = process.env.IMAGE_PROVIDER;
  // Imagem única não tem slideNumber → é a própria capa.
  const isCover = (params.slideNumber ?? 1) === 1;
  const wantsAi = provider === "ai" || (provider === "ai-cover" && isCover);

  // W-41 — fundo já pronto fornecido pelo chamador: usa direto e NÃO o apaga
  // (o caller é dono). Pula toda a seleção interna de fundo.
  const callerProvidedBg = params.backgroundPath;
  let backgroundPath: string | undefined = callerProvidedBg;

  const isCarousel = !!(params.slideNumber && params.totalSlides);

  // M-103/M-105 — CASCATA POR SLIDE DO CARROSSEL (mata a incoerência do miolo).
  // Raiz do problema (confirmada): antes UMA imageQuery global servia todos os
  // slides E só a CAPA tentava imagem (M-102b) — o miolo caía direto no gradiente
  // ("removeram as fotos", queixa do fundador). Agora CADA slide tenta, em ordem
  // de custo, uma imagem CASADA COM O SEU PRÓPRIO texto (params.imageQuery já
  // chega como a slideQuery daquele slide, via carousel-task). Degraus:
  //   (1) SCREENSHOT real (grátis) da ferramenta que o slide cita — coerência
  //       perfeita, zero cota;
  //   (2) Gemini SOB MEDIDA a partir da query do slide, dentro de um TETO de cota
  //       por carrossel (contadores compartilhados via carouselBudget);
  //   (3) M-105 — STOCK grátis (Pexels→Pixabay) COM RELEVÂNCIA + PISO DE SCORE:
  //       garante imagem coerente no miolo mesmo quando a cota Gemini estoura
  //       (429) o dia inteiro. Isto MUDA a política anterior (que PROIBIA Pixabay
  //       no carrossel por causa do M-98): a defesa agora é query-por-slide +
  //       denylist + ranking + piso — a foto só entra se CASAR com a query do
  //       slide; se nem o topo casa, a fonte desiste e cai pro gradiente. É a
  //       diferença do M-98 (que pegava foto só por keyword, sem piso);
  //   (4) sem fonte/orçamento → fundo VAZIO de propósito → o Python cai no
  //       gradiente da marca (coerente por ser cor/identidade, NUNCA foto errada).
  // ORDEM por posição:
  //   • CAPA (isCover): screenshot → Gemini → stock → gradiente. Gemini sob-medida
  //     PRIMEIRO na capa (o slide mais valioso merece a imagem feita à mão).
  //   • MIOLO (!isCover): screenshot → STOCK → Gemini → gradiente. Stock primeiro
  //     garante cobertura mesmo com Gemini em 429; Gemini só se o stock não passar
  //     o piso.
  // Kill-switches: CAROUSEL_COVER_IMAGE=off → tudo no gradiente; CAROUSEL_STOCK_ENABLED=off
  // pula SÓ os degraus de stock (Pexels/Pixabay). Fail-closed: a cascata SÓ roda
  // com `budget` presente (o carousel-task sempre passa); sem budget → gradiente.
  const carouselImages =
    (process.env.CAROUSEL_COVER_IMAGE ?? "on").toLowerCase() !== "off";
  // AUD-F8 — leituras via helpers centrais (src/config/env). envFlag preserva
  // o on/off e AVISA em typo (antes qualquer valor != "off" ligava calado).
  const stockEnabled = envFlag("CAROUSEL_STOCK_ENABLED", true);
  // AUD-F8 — o piso de relevância é comparado com word-overlap INTEIRO
  // (relevanceScore), então envInt (piso 0, default 1) preserva o comportamento
  // e mata o bug do NaN: env malformado ("low"/typo/negativo) DESLIGAVA o piso
  // silenciosamente (score < NaN é SEMPRE falso → qualquer foto passa = M-98).
  // Agora cai em 1 COM warn.
  // M-106 #1 — default 1→2: com piso 1, uma única palavra casada aprovava a foto
  // (foi assim que um jogo de puzzle ilustrou "rollout do modelo" e um ônibus da
  // NASA virou capa de IA). 2 palavras + a exigência de palavra FORTE (strongScore
  // nos fetchers) = ou a foto casa de verdade, ou gradiente da marca.
  // M-167 — default 2→3 (mandato "visual real ou nada", com DADOS: manicure em
  // post de PDF, gráficos financeiros em post de IA — stock semi-relevante
  // passava e matava o post; alcance médio 8-9). Piso 3 = a foto casa de
  // verdade ou o post usa screenshot/Gemini/gradiente limpo da marca.
  const stockMinScore = envInt("CAROUSEL_STOCK_MIN_SCORE", 3);
  const budget = params.carouselBudget;
  if (
    !backgroundPath &&
    isCarousel &&
    carouselImages &&
    budget &&
    !params.followSlide &&
    !params.proofSlide // M-110 — o card de prova tem arte própria, não busca fundo
  ) {
    // Degrau STOCK (M-105 → DESLIGADO no carrossel pelo M-179): Pexels/Pixabay
    // NUNCA MAIS entram no carrossel. A premissa "existe uma foto certa pro
    // slide" falhou 22 remendos seguidos — pro passo de UI não há foto de stock
    // (o sistema pedia a genérica por design). O carrossel gerado agora é 100%
    // TIPOGRÁFICO (template typographic, ver produce-media/carousel-task) e nem
    // chama esta cascata. Este ramo só sobrevive pra COMPAT de chamadas legadas,
    // e mesmo nelas o stock fica morto (guard M-179 no topo) — só screenshot/
    // Gemini/gradiente da marca permanecem. Reativação de emergência só com o
    // env explícito CAROUSEL_STOCK_LEGACY=on (default off). Os tetos stockMinScore/
    // stockUsed seguem na assinatura/corpo pra não mudar os call-sites.
    const tryStock = async (
      minScore: number = stockMinScore
    ): Promise<string | undefined> => {
      // M-179 — stock morto no carrossel: a "foto certa" pra UI não existe.
      if (!envFlag("CAROUSEL_STOCK_LEGACY", false)) return undefined;
      if (!stockEnabled) return undefined;
      if (budget.stockUsed.n >= budget.maxStock) return undefined;
      const q = params.imageQuery?.trim();
      if (!q) return undefined;
      // M-147 — query METAFÓRICA (typewriter/mushroom/nature...) nunca chega
      // no stock: o piso confirmaria o erro (tags casam com a query errada).
      // O slide segue pro Gemini sob medida ou pro gradiente da marca.
      if (isBadStockQuery(q)) {
        console.warn(
          `[image-generator] M-147: slideQuery metafórica rejeitada ("${q}") — pulando stock`
        );
        return undefined;
      }
      const path = await tryFetchStockBackground(q, params, minScore);
      if (path) budget.stockUsed.n++;
      return path;
    };

    // M-170 — o MESMO domínio de ferramenta só ganha visual (screenshot/selo)
    // em UM slide por carrossel. Set criado aqui quando o task não passou
    // (compat) — a referência vive no budget compartilhado.
    const toolDomains = (budget.toolVisualDomains ??= new Set<string>());
    const domainAlreadyUsed = Boolean(
      params.logoDomain && toolDomains.has(params.logoDomain)
    );

    // (1) UI real da ferramenta citada neste slide (slideDomains[i]). Grátis →
    //     conta no SUCESSO (queremos tentar em cada slide de ferramenta).
    //     NUNCA na capa (M-107 #6): slideDomains[0] agora carrega a marca central
    //     do post SÓ pro selo de logo — a capa quer foto dramática (Gemini/stock),
    //     não um print de homepage como fundo.
    if (
      !isCover &&
      params.logoDomain &&
      !domainAlreadyUsed &&
      toolScreenshotEnabled() &&
      budget.shotsUsed.n < budget.maxShots
    ) {
      backgroundPath = await tryFetchToolScreenshot(params.logoDomain);
      if (backgroundPath) {
        budget.shotsUsed.n++;
        toolDomains.add(params.logoDomain);
      }
    }

    // (2) Gemini sob medida (buildBackgroundPrompt usa params.imageQuery = query
    //     do slide) dentro do teto de cota do carrossel. Conta a TENTATIVA (não só
    //     o sucesso): a cota é o recurso escasso e 429 significa "recuar" — contar
    //     o attempt limita as TENTATIVAS por carrossel (protege em 429-storm) e
    //     impede o crédito da capa "vazar" pro miolo quando a capa falha (M-102b).
    const tryGemini = async () => {
      if (
        !backgroundPath &&
        (process.env.GEMINI_API_KEY || process.env.AI_IMAGE_API_KEY) &&
        budget.geminiUsed.n < budget.maxGemini
      ) {
        budget.geminiUsed.n++;
        backgroundPath = await tryGenerateAiBackground(params, width, height);
      }
    };

    if (isCover) {
      // CAPA: Gemini sob-medida antes do stock (imagem feita à mão no slide mais
      // valioso); stock só se a capa não vier do Gemini.
      await tryGemini();
      if (!backgroundPath) backgroundPath = await tryStock();
      // M-170 — ÚLTIMO RECURSO da capa: Gemini saturado (cota do dia) + piso 3
      // sem foto deixavam a capa PELADA no gradiente (queixa direta do fundador,
      // 21/07: "ainda tá criando carrossel sem imagem"). Antes de desistir,
      // aceita a MELHOR foto no piso anterior (2 — o do M-106, que já exige 2
      // palavras casadas + palavra forte). O Editor Visual segue de guarda: foto
      // incoerente na capa continua sendo reprovada com nota (defesa em
      // profundidade). O miolo NÃO relaxa (lá o gradiente limpo é aceitável).
      if (!backgroundPath && stockMinScore > 2) {
        backgroundPath = await tryStock(2);
        if (backgroundPath) {
          console.log(
            "[image-generator] M-170: capa sem Gemini/stock no piso cheio — melhor foto do piso 2 aceita (Editor Visual julga depois)"
          );
        }
      }
    } else if (
      params.logoDomain &&
      !domainAlreadyUsed &&
      toolImageEnabled() &&
      !backgroundPath
    ) {
      // M-124 (regra do fundador: UM visual âncora por slide) — slide de
      // FERRAMENTA sem screenshot fica reservado pro LOGO sobre o gradiente
      // limpo: pular stock/Gemini aqui evita foto aleatória atrás do selo
      // (caso real: foto do WordPress sob o selo da OpenAI) e poupa cota.
      // M-170 — a reserva só vale pra PRIMEIRA aparição do domínio: slide
      // repetido segue a cascata normal (3 selos idênticos em sequência foi o
      // caso real que o Editor reprovou inteiro).
    } else {
      // MIOLO: STOCK antes do Gemini — cobertura garantida mesmo em 429-storm.
      backgroundPath = await tryStock();
      await tryGemini();
    }
    // (4) Sem fonte/orçamento → backgroundPath fica undefined → gradiente da marca.
  }

  // Fundo = SCREENSHOT real da homepage da ferramenta (Microlink) quando o slide
  // é "dramatic" + tem domínio + TOOL_SCREENSHOT on. Mostra a UI REAL ("ferramenta
  // em uso"); automático, sem upload. Fallback gracioso → IA/Pixabay/gradiente.
  // (Imagem ÚNICA — o carrossel já foi tratado na cascata por slide acima.)
  if (
    !backgroundPath &&
    !isCarousel &&
    params.template === "dramatic" &&
    params.logoDomain &&
    toolScreenshotEnabled()
  ) {
    backgroundPath = await tryFetchToolScreenshot(params.logoDomain);
  }
  if (!backgroundPath && !isCarousel && wantsAi) {
    backgroundPath = await tryGenerateAiBackground(params, width, height);
  }
  // M-106 #1 — IMAGEM ÚNICA agora passa pelo MESMO stock ranqueado do carrossel
  // (M-105: Pexels→Pixabay com denylist + ranking + piso duplo). Antes usava o
  // fetchPixabayPhoto legado por POPULARIDADE, sem relevância — o caminho "mesa
  // pra geladeira" continuava vivo neste formato. Piso reprovado → gradiente da
  // marca (nunca foto de outro assunto).
  if (!backgroundPath && !isCarousel && provider !== "none" && stockEnabled) {
    const q = params.imageQuery?.trim();
    // M-147 — mesma guarda de query metafórica da cascata do carrossel.
    if (q && !isBadStockQuery(q)) {
      backgroundPath = await tryFetchStockBackground(q, params, stockMinScore);
    } else if (q) {
      console.warn(
        `[image-generator] M-147: imageQuery metafórica rejeitada ("${q}") — pulando stock`
      );
    }
  }

  // Logo REAL da ferramenta (logo.dev) — só no template "dramatic", quando o
  // slide traz um domínio de ferramenta e o LOGO_DEV_TOKEN está configurado.
  // 100% automático, gated, fallback gracioso (sem logo → slide normal).
  // M-124 — logo e imagem NUNCA dividem o slide (regra do fundador: um visual
  // âncora por slide; selo sobre foto que não conversa com ele é ruído). O selo
  // só entra quando o fundo ficou no GRADIENTE da marca — screenshot/foto
  // presentes já são a âncora visual e seguem sem selo por cima.
  let logoPath: string | undefined;
  // M-170 — no carrossel, o selo respeita o dedup por domínio: o mesmo logo
  // NUNCA aparece em dois slides (o Set vive no budget compartilhado).
  const logoDomainBlocked = Boolean(
    isCarousel &&
      params.logoDomain &&
      params.carouselBudget?.toolVisualDomains?.has(params.logoDomain)
  );
  if (
    params.template === "dramatic" &&
    params.logoDomain &&
    !logoDomainBlocked &&
    toolImageEnabled() &&
    !backgroundPath
  ) {
    logoPath = await tryFetchToolLogo(params.logoDomain);
    if (logoPath && isCarousel) {
      params.carouselBudget?.toolVisualDomains?.add(params.logoDomain);
    }
  }

  const args = {
    text: params.text,
    width,
    height,
    niche: params.niche,
    instagram_handle: params.instagramHandle,
    slide_number: params.slideNumber,
    total_slides: params.totalSlides,
    // Campo OPCIONAL: só presente quando o caminho de IA produziu um arquivo.
    // M-158 — photoPath (foto do post no tweet-print) tem PRECEDÊNCIA sobre a
    // cascata: é a imagem REAL do post, não um fundo buscado — e o render
    // NUNCA a descarta (texto longo é truncado com "…", não a foto).
    background_path: params.photoPath ?? backgroundPath,
    photo_priority: params.photoPath ? true : undefined,
    // OPCIONAL: logo real da ferramenta (selo no slide dramatic numerado).
    logo_path: logoPath,
    // W-28 — molde "fio" (card de tweet). O renderer ignora estes no default.
    template: params.template,
    // M-179 — seed da composição tipográfica (texto do slide 1). O carousel-task
    // passa o mesmo pra todos os slides → o carrossel inteiro compartilha uma
    // "família" de composição (determinística). Só o template typographic o usa.
    _comp_seed_text: params.compSeedText,
    author_name: params.authorName,
    avatar_path: params.avatarPath,
    // M-154 — tweet-print: card dark + manchete PT-BR no topo.
    dark: params.dark || undefined,
    headline: params.headline || undefined,
    // M-107 #1 — curto-circuita o render pro slide de conversão (follow-card).
    follow_slide: params.followSlide || undefined,
    // M-110 — slide sintético de PROVA DOCUMENTAL (card de fonte). O motor já
    // validou a url contra o brief antes de chegar aqui.
    proof_slide: params.proofSlide || undefined,
  };

  try {
    const result = await python.runScript("./src/python/generate_image.py", [
      JSON.stringify(args),
    ]);

    const base64Data = result.stdout.trim();
    if (!base64Data) {
      throw new Error(
        `Python script retornou stdout vazio. stderr: ${result.stderr}`
      );
    }

    return Buffer.from(base64Data, "base64");
  } finally {
    // Limpa o arquivo temporário do fundo de IA, se houver — MAS nunca o fundo
    // fornecido pelo chamador (W-41), que é dono do arquivo.
    if (backgroundPath && backgroundPath !== callerProvidedBg) {
      await unlink(backgroundPath).catch(() => {});
    }
    if (logoPath) {
      await unlink(logoPath).catch(() => {});
    }
  }
}

/**
 * Busca o LOGO real da ferramenta (logo.dev, por domínio) e salva num arquivo
 * temporário. Retorna o caminho ou `undefined` em qualquer falha (fallback
 * gracioso → slide sem logo). Gating/sanitização ficam no tool-image-fetcher.
 */
async function tryFetchToolLogo(domain: string): Promise<string | undefined> {
  const bytes = await fetchToolLogo(domain);
  if (!bytes || bytes.length === 0) return undefined;
  try {
    const filePath = join(tmpdir(), `tool-logo-${randomUUID()}.png`);
    await writeFile(filePath, bytes);
    return filePath;
  } catch {
    return undefined;
  }
}

/**
 * Busca o SCREENSHOT da homepage da ferramenta (Microlink) e salva num temp p/
 * usar como fundo do slide. Retorna o caminho ou undefined (fallback gracioso).
 * Gating/sanitização ficam no tool-image-fetcher.
 */
async function tryFetchToolScreenshot(
  domain: string
): Promise<string | undefined> {
  const bytes = await fetchToolScreenshot(domain);
  if (!bytes || bytes.length === 0) return undefined;
  try {
    const filePath = join(tmpdir(), `tool-shot-${randomUUID()}.img`);
    await writeFile(filePath, bytes);
    return filePath;
  } catch {
    return undefined;
  }
}

/**
 * M-105 — busca uma FOTO de STOCK grátis COM RELEVÂNCIA para o slide de conteúdo
 * do carrossel e a salva num temp. Tenta Pexels primeiro, Pixabay depois; ambos
 * aplicam denylist + ranking + PISO de score (minScore) — a foto só entra se
 * CASAR com a query do slide, senão a fonte desiste (a defesa contra o M-98).
 * Retorna o caminho ou `undefined` (→ próximo degrau / gradiente da marca).
 */
async function tryFetchStockBackground(
  query: string,
  params: ImageParams,
  minScore: number
): Promise<string | undefined> {
  const width = params.width ?? 1080;
  const height = params.height ?? 1080;
  const isPortrait = height >= width * 1.4;
  const index = params.slideNumber ?? 0;

  let bytes: Buffer | null = null;
  try {
    bytes = await fetchPexelsPhoto(query, {
      orientation: isPortrait ? "portrait" : "square",
      index,
      minScore,
    });
  } catch {
    bytes = null;
  }
  if (!bytes || bytes.length === 0) {
    try {
      bytes = await fetchPixabayPhotoRanked(query, {
        orientation: isPortrait ? "vertical" : "all",
        index,
        minScore,
      });
    } catch {
      bytes = null;
    }
  }
  if (!bytes || bytes.length === 0) return undefined;
  try {
    const filePath = join(tmpdir(), `stock-bg-${randomUUID()}.img`);
    await writeFile(filePath, bytes);
    return filePath;
  } catch {
    return undefined;
  }
}

/**
 * Tenta buscar uma FOTO premium do Pixabay e salvá-la num arquivo temporário
 * para uso como fundo do slide. Retorna o caminho em sucesso, ou `undefined`
 * em qualquer falha (fallback gracioso para o gradiente Pillow premium).
 *
 * A variedade visual ("não fundo fixo") vem de `slideNumber`: cada slide
 * recebe uma foto distinta do conjunto de resultados do Pixabay.
 */
async function tryFetchPixabayBackground(
  params: ImageParams,
  width: number,
  height: number
): Promise<string | undefined> {
  // Orientação alinhada ao formato do slide: alto (stories/capa) → vertical.
  const orientation = height >= width * 1.4 ? "vertical" : "all";
  const bytes = await fetchPixabayPhoto(params.niche, {
    index: params.slideNumber ?? 0,
    orientation,
    // M-45 — busca pela query do TEMA do post; o fetcher cai para o nicho
    // quando ausente ou sem resultados.
    query: params.imageQuery,
  });
  if (!bytes || bytes.length === 0) {
    return undefined;
  }
  try {
    const filePath = join(tmpdir(), `pixabay-bg-${randomUUID()}.img`);
    await writeFile(filePath, bytes);
    return filePath;
  } catch (err) {
    console.error(
      `[image-generator] falha ao salvar foto Pixabay, usando gradiente: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
    return undefined;
  }
}

/**
 * Gera um fundo por IA e o salva num arquivo temporário. Retorna o caminho em
 * sucesso, ou `undefined` em QUALQUER falha (fallback gracioso → Pixabay/gradiente).
 *
 * Dois caminhos:
 *   1. Adapter genérico — se o fundador configurou um endpoint próprio
 *      (AI_IMAGE_API_URL + AI_IMAGE_API_KEY).
 *   2. PADRÃO (M-47) — Gemini/Google, reusando a GEMINI_API_KEY que o motor já
 *      usa (sem chave nova). Modelo via AI_IMAGE_MODEL (default gemini-2.5-flash-image).
 * Timeout via AI_IMAGE_TIMEOUT_MS (default 30000).
 */
async function tryGenerateAiBackground(
  params: ImageParams,
  width: number,
  height: number
): Promise<string | undefined> {
  const prompt = buildBackgroundPrompt(params);
  let bytes: Buffer | undefined;
  try {
    if (process.env.AI_IMAGE_API_URL && process.env.AI_IMAGE_API_KEY) {
      bytes = await tryGenericAiImage(prompt);
    } else if (process.env.GEMINI_API_KEY) {
      bytes = await tryGeminiImage(prompt, width, height);
    }
  } catch (err) {
    console.error(
      `[image-generator] geração de imagem por IA falhou, usando fallback: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
    return undefined;
  }
  if (!bytes || bytes.length === 0) return undefined;
  try {
    const filePath = join(tmpdir(), `ai-bg-${randomUUID()}.img`);
    await writeFile(filePath, bytes);
    return filePath;
  } catch {
    return undefined;
  }
}

/**
 * M-47 — gera a imagem via Gemini (modelo nativo de imagem), reusando a
 * GEMINI_API_KEY. Retorna os bytes (PNG/JPEG) ou `undefined`. Lança em erro de
 * rede/HTTP — o chamador trata como fallback.
 */
export async function tryGeminiImage(
  prompt: string,
  width: number,
  height: number
): Promise<Buffer | undefined> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return undefined;
  const model = process.env.AI_IMAGE_MODEL ?? "gemini-2.5-flash-image";
  const aspect = height >= width * 1.4 ? "vertical 9:16" : "square 1:1";
  const timeoutMs = Number(process.env.AI_IMAGE_TIMEOUT_MS ?? 30000);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        model
      )}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          contents: [{ parts: [{ text: `${prompt} ${aspect} composition.` }] }],
          generationConfig: { responseModalities: ["TEXT", "IMAGE"] },
        }),
        signal: controller.signal,
      }
    );
    if (!res.ok) {
      throw new Error(`Gemini image respondeu ${res.status}`);
    }
    const data = (await res.json()) as {
      candidates?: {
        content?: {
          parts?: Array<{
            inlineData?: { data?: string };
            inline_data?: { data?: string };
          }>;
        };
      }[];
    };
    const parts = data.candidates?.[0]?.content?.parts ?? [];
    for (const p of parts) {
      const b64 = p.inlineData?.data ?? p.inline_data?.data;
      if (b64) return Buffer.from(b64, "base64");
    }
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Adapter genérico (endpoint próprio do fundador): POST { prompt } e extrai a
 * imagem da resposta. Lança em erro de rede/HTTP — o chamador trata como fallback.
 */
async function tryGenericAiImage(prompt: string): Promise<Buffer | undefined> {
  const apiUrl = process.env.AI_IMAGE_API_URL!;
  const apiKey = process.env.AI_IMAGE_API_KEY!;
  const timeoutMs = Number(process.env.AI_IMAGE_TIMEOUT_MS ?? 30000);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(apiUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ prompt }),
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`AI image API respondeu ${res.status}`);
    }
    return await extractImageBytes(res);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Extrai os bytes da imagem da resposta da API (adapter genérico).
 * Suporta: corpo binário (image/*), JSON com { url } (baixa a URL) ou
 * JSON com { base64 } / { b64_json } / { image }.
 */
async function extractImageBytes(res: Response): Promise<Buffer | undefined> {
  const contentType = res.headers.get("content-type") ?? "";

  if (contentType.startsWith("image/")) {
    return Buffer.from(await res.arrayBuffer());
  }

  if (contentType.includes("application/json")) {
    const data = (await res.json()) as Record<string, unknown>;
    const url = pickString(data, ["url", "image_url", "output_url"]);
    if (url) {
      const imgRes = await fetch(url);
      if (!imgRes.ok) throw new Error(`Download da URL falhou: ${imgRes.status}`);
      return Buffer.from(await imgRes.arrayBuffer());
    }
    const b64 = pickString(data, ["base64", "b64_json", "image", "data"]);
    if (b64) {
      const cleaned = b64.replace(/^data:image\/\w+;base64,/, "");
      return Buffer.from(cleaned, "base64");
    }
    return undefined;
  }

  // Tipo desconhecido: tenta tratar como binário.
  return Buffer.from(await res.arrayBuffer());
}

function pickString(
  obj: Record<string, unknown>,
  keys: string[]
): string | undefined {
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === "string" && value.length > 0) {
      return value;
    }
  }
  return undefined;
}

/**
 * M-102 (reel v2) — prompt de CENA do reel: uma imagem que ILUSTRA o ponto da
 * fala, on-brand e CONSISTENTE entre cenas (STYLE_SUFFIX congelado). `subject` vem
 * do brollQuery da cena (o QUE mostrar). `tryGeminiImage` já pede vertical 9:16.
 * Negativos anti-clichê matam o "robô/cérebro de circuito" que o fundador rejeita;
 * espaço negativo no topo reserva área pro texto do template por cima.
 */
const REEL_STYLE_SUFFIX =
  "Cinematic editorial photograph, dark teal-blue atmosphere with subtle cyan (#22d3ee) and violet (#7c5cff) accent light, 35mm lens, gentle film grain, high contrast. The concrete subject sits in the LOWER portion of the frame, leaving clean DARK negative space at the TOP for a text overlay. Absolutely NO text, letters, numbers, logos, watermark or on-screen UI. NO humanoid robot, NO circuit-board brain, NO generic glowing-blue AI cliché, NO extra fingers, NO plastic skin, NO glossy 3D render.";

export function buildScenePrompt(subject: string): string {
  const s = (subject || "").trim() || "a focused person working on a laptop in a modern workspace";
  return `A concrete, real-world scene that visually illustrates: "${s}". ${REEL_STYLE_SUFFIX}`;
}

/**
 * Deriva um prompt de fundo a partir do nicho e do texto do slide.
 * Pede explicitamente um fundo abstrato/atmosférico (sem texto) para não
 * competir com a tipografia renderizada por cima.
 */
function buildBackgroundPrompt(params: ImageParams): string {
  // M-45/M-47 — o tema do post (imageQuery) manda; sem ele, cai para o nicho.
  const subject =
    params.imageQuery?.trim() || params.niche?.trim() || "tecnologia e IA no dia a dia";
  // M-102b — CAPA on-brand casada ao conteúdo (mesma direção do reel v2): cena
  // concreta e específica do assunto, paleta escura ciano/violeta da marca, cara
  // de foto profissional (não stock genérico, não "cara de IA"). O assunto fica
  // em cima e a base escura reserva espaço pro título grande (gradiente do
  // template escurece o rodapé por cima). Negativos matam os clichês de IA.
  return [
    `Foto de CAPA editorial, cinematográfica e específica sobre "${subject}".`,
    "Cena concreta e literal ligada AO ASSUNTO (não abstrata, não genérica): objeto, ambiente ou situação reais que representem o tema.",
    "Estilo: fotografia 35mm de alto contraste, atmosfera escura azul-petróleo, luz de acento em ciano (#22d3ee) e violeta (#7c5cff), granulação sutil, profundidade real — parece feito por um profissional, NÃO por IA.",
    "Enquadramento: assunto na METADE DE CIMA; base mais escura e limpa reservada para um título grande sobreposto.",
    "SEM nenhum texto, letra, número, logo ou marca-d'água.",
    "EVITE clichês de IA: nada de robô humanoide, cérebro de circuito, mãos com dedos a mais, pele plástica, render 3D liso, céu estrelado genérico ou pilha de código verde.",
    // M-121 — caso real publicado: retrato artístico de mulher com respingos de
    // tinta numa capa sobre "processo bagunçado". Pessoa só aparece FAZENDO a
    // ação do assunto; retrato-arte descolado do tema é proibido.
    "PROIBIDO retrato artístico de pessoa aleatória (respingos de tinta, dupla exposição, splash art, colagem abstrata): se houver pessoa, ela está EXECUTANDO a ação do assunto na cena, nunca posando.",
  ].join(" ");
}
