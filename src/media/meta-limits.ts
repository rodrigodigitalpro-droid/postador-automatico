// src/media/meta-limits.ts
//
// M-12 — validação LOCAL dos limites de mídia da Meta ANTES do upload/uso.
// Falhar aqui é barato e dá erro claro; falhar na API da Meta queima chamada,
// é o erro mais visível ao usuário e vem com mensagem confusa.

/** Limite de imagem da publicação de conteúdo do Instagram (Graph API). */
export const META_MAX_IMAGE_BYTES = 8 * 1024 * 1024; // 8 MB

/**
 * Valida uma imagem destinada à publicação. Lança Error com mensagem
 * acionável quando fora dos limites (o chamador decide se aborta a task).
 */
export function assertImageWithinMetaLimits(
  buffer: Buffer,
  label = "imagem"
): void {
  if (buffer.length === 0) {
    throw new Error(`${label}: buffer vazio — geração da imagem falhou.`);
  }
  if (buffer.length > META_MAX_IMAGE_BYTES) {
    const mb = (buffer.length / 1024 / 1024).toFixed(1);
    throw new Error(
      `${label}: ${mb}MB excede o limite de 8MB da Meta — reduza a resolução/qualidade antes de publicar.`
    );
  }
}
