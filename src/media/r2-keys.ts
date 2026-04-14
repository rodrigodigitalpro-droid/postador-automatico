import { randomUUID } from "crypto";

/**
 * Gera key R2 no formato {clientId}/{date}/{uuid}.{ext}
 *
 * Per D-16:
 *   - uuid sem hífens (evita problemas de URL)
 *   - date = YYYY-MM-DD (data de geração em UTC)
 *   - clientId já validado pelo ClientConfigSchema (/^[a-zA-Z0-9_-]+$/)
 *
 * Exemplos:
 *   makeR2Key("rodrigo", "png") → "rodrigo/2026-04-13/3f8a2c1bdef04a9e.png"
 *   makeR2Key("cliente123", "mp4") → "cliente123/2026-04-13/7d4e9a2fabcd1234.mp4"
 */
export function makeR2Key(clientId: string, ext: "png" | "mp4"): string {
  const date = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
  const uuid = randomUUID().replace(/-/g, "");
  return `${clientId}/${date}/${uuid}.${ext}`;
}
