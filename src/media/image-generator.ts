import { python } from "@trigger.dev/python";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeFile, unlink } from "node:fs/promises";
import { fetchPixabayPhoto } from "./image-fetcher.js";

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
}

/**
 * Invoca src/python/generate_image.py e retorna Buffer PNG.
 *
 * O script recebe JSON via argv[1] e imprime base64 em stdout.
 * Integração Python→Node.js via base64 conforme padrão documentado em
 * 03-RESEARCH.md (Pattern 2).
 *
 * Caminho opcional de fundo por IA (GATED por env, com fallback gracioso):
 *   Se IMAGE_PROVIDER === "ai" e AI_IMAGE_API_URL + AI_IMAGE_API_KEY existirem,
 *   tentamos gerar um fundo via API genérica (adapter), baixá-lo para um arquivo
 *   temporário e passá-lo ao python via o campo OPCIONAL `background_path`.
 *   Em QUALQUER falha (env ausente, rede, timeout, formato inesperado) caímos
 *   graciosamente para o render premium 100% Pillow — nunca derruba a geração.
 *
 * @throws Error se o script retornar stdout vazio (indica falha no script)
 */
export async function generateImage(params: ImageParams): Promise<Buffer> {
  const width = params.width ?? 1080;
  const height = params.height ?? 1080;

  // Seleção do FUNDO do slide (com fallback gracioso para o gradiente Pillow):
  //   IMAGE_PROVIDER === "ai"      → fundo gerado por IA (API genérica)
  //   IMAGE_PROVIDER === "none"    → desliga foto (só gradiente)
  //   caso contrário, se há PIXABAY_API_KEY → FOTO premium do Pixabay (default)
  // O modo Pixabay é o caminho premium padrão: foto editorial por slide
  // (variedade via slideNumber) + overlay escuro garantem o visual de agência.
  let backgroundPath: string | undefined;
  if (process.env.IMAGE_PROVIDER === "ai") {
    backgroundPath = await tryGenerateAiBackground(params, width, height);
  } else if (
    process.env.IMAGE_PROVIDER !== "none" &&
    process.env.PIXABAY_API_KEY
  ) {
    backgroundPath = await tryFetchPixabayBackground(params, width, height);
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
    // Limpa o arquivo temporário do fundo de IA, se houver.
    if (backgroundPath) {
      await unlink(backgroundPath).catch(() => {});
    }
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
 * Tenta gerar um fundo via API de imagem por IA e salvá-lo num arquivo temporário.
 * Retorna o caminho do arquivo em sucesso, ou `undefined` em qualquer falha
 * (fallback gracioso para o render Pillow premium).
 *
 * Env vars (documentadas no relatório, NÃO commitadas em .env.local):
 *   IMAGE_PROVIDER     "ai" ativa este caminho (qualquer outro valor = Pillow puro)
 *   AI_IMAGE_API_URL   endpoint POST que recebe { prompt, width, height }
 *   AI_IMAGE_API_KEY   bearer token enviado em Authorization
 *   AI_IMAGE_TIMEOUT_MS (opcional) timeout em ms (default 20000)
 */
async function tryGenerateAiBackground(
  params: ImageParams,
  width: number,
  height: number
): Promise<string | undefined> {
  const apiUrl = process.env.AI_IMAGE_API_URL;
  const apiKey = process.env.AI_IMAGE_API_KEY;
  if (!apiUrl || !apiKey) {
    return undefined;
  }

  const timeoutMs = Number(process.env.AI_IMAGE_TIMEOUT_MS ?? 20000);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const prompt = buildBackgroundPrompt(params);
    const res = await fetch(apiUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ prompt, width, height }),
      signal: controller.signal,
    });

    if (!res.ok) {
      throw new Error(`AI image API respondeu ${res.status}`);
    }

    const bytes = await extractImageBytes(res);
    if (!bytes || bytes.length === 0) {
      throw new Error("AI image API retornou imagem vazia");
    }

    const filePath = join(tmpdir(), `ai-bg-${randomUUID()}.img`);
    await writeFile(filePath, bytes);
    return filePath;
  } catch (err) {
    // Fallback gracioso: log em stderr e segue com Pillow premium.
    console.error(
      `[image-generator] caminho de IA falhou, usando Pillow premium: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
    return undefined;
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
  // M-45 — o tema do post (imageQuery) manda; sem ele, cai para o nicho.
  const subject = params.imageQuery?.trim() || params.niche?.trim() || "conteúdo editorial";
  return [
    `Fundo abstrato e atmosférico para post de Instagram sobre "${subject}".`,
    "Estética editorial premium, profundidade cinematográfica, cores ricas.",
    "Sem texto, sem letras, sem logos, sem pessoas em destaque.",
    "Composição limpa com espaço negativo para sobreposição de texto.",
  ].join(" ");
}
