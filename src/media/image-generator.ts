import { python } from "@trigger.dev/python";

export interface ImageParams {
  text: string;
  width?: number;
  height?: number;
  niche: string;
  instagramHandle?: string;
  slideNumber?: number;
  totalSlides?: number;
}

/**
 * Invoca src/python/generate_image.py e retorna Buffer PNG.
 *
 * O script recebe JSON via argv[1] e imprime base64 em stdout.
 * Integração Python→Node.js via base64 conforme padrão documentado em
 * 03-RESEARCH.md (Pattern 2).
 *
 * @throws Error se o script retornar stdout vazio (indica falha no script)
 */
export async function generateImage(params: ImageParams): Promise<Buffer> {
  const args = {
    text: params.text,
    width: params.width ?? 1080,
    height: params.height ?? 1080,
    niche: params.niche,
    instagram_handle: params.instagramHandle,
    slide_number: params.slideNumber,
    total_slides: params.totalSlides,
  };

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
}
