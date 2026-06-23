import { python } from "@trigger.dev/python";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeFile, unlink } from "node:fs/promises";
import { fetchPixabayPhoto } from "./image-fetcher.js";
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
  /** W-28 (thread) — caminho local da foto de perfil (avatar). Ausente → monograma. */
  avatarPath?: string;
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
  // Fundo = SCREENSHOT real da homepage da ferramenta (Microlink) quando o slide
  // é "dramatic" + tem domínio + TOOL_SCREENSHOT on. Mostra a UI REAL ("ferramenta
  // em uso"); automático, sem upload. Fallback gracioso → IA/Pixabay/gradiente.
  if (
    !backgroundPath &&
    params.template === "dramatic" &&
    params.logoDomain &&
    toolScreenshotEnabled()
  ) {
    backgroundPath = await tryFetchToolScreenshot(params.logoDomain);
  }
  if (!backgroundPath && wantsAi) {
    backgroundPath = await tryGenerateAiBackground(params, width, height);
  }
  // Fallback (e caminho dos slides não-capa no modo ai-cover): foto do Pixabay.
  if (
    !backgroundPath &&
    provider !== "none" &&
    process.env.PIXABAY_API_KEY
  ) {
    backgroundPath = await tryFetchPixabayBackground(params, width, height);
  }

  // Logo REAL da ferramenta (logo.dev) — só no template "dramatic", quando o
  // slide traz um domínio de ferramenta e o LOGO_DEV_TOKEN está configurado.
  // 100% automático, gated, fallback gracioso (sem logo → slide normal).
  let logoPath: string | undefined;
  if (
    params.template === "dramatic" &&
    params.logoDomain &&
    toolImageEnabled()
  ) {
    logoPath = await tryFetchToolLogo(params.logoDomain);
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
    background_path: backgroundPath,
    // OPCIONAL: logo real da ferramenta (selo no slide dramatic numerado).
    logo_path: logoPath,
    // W-28 — molde "fio" (card de tweet). O renderer ignora estes no default.
    template: params.template,
    author_name: params.authorName,
    avatar_path: params.avatarPath,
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
 * Deriva um prompt de fundo a partir do nicho e do texto do slide.
 * Pede explicitamente um fundo abstrato/atmosférico (sem texto) para não
 * competir com a tipografia renderizada por cima.
 */
function buildBackgroundPrompt(params: ImageParams): string {
  // M-45/M-47 — o tema do post (imageQuery) manda; sem ele, cai para o nicho.
  const subject =
    params.imageQuery?.trim() || params.niche?.trim() || "tecnologia e IA no dia a dia";
  return [
    `Imagem de CAPA editorial para um post de Instagram sobre "${subject}".`,
    "Cena concreta e on-topic que PARA o scroll: render 3D limpo OU foto cinematográfica de alto contraste, vibrante e moderna.",
    "Cores ricas, foco claro no assunto, profundidade.",
    "SEM nenhum texto, letra, número, logo ou marca-d'água na imagem.",
    "Deixe espaço negativo (área mais limpa/escura) para sobrepor um título grande por cima.",
  ].join(" ");
}
