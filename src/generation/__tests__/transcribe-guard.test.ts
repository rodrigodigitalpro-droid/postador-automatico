import { describe, it, expect } from "vitest";
import { transcribeAudioWithTimestamps } from "../gemini-client.js";

// AUD-F9 — o guard de tamanho roda ANTES de tocar o Gemini (antes do base64 e do
// getGeminiClient), então dá pra testar a rejeição sem chave/rede: um buffer
// acima de 200MB precisa falhar com mensagem AMIGÁVEL em pt-BR, e o buffer não
// pode ser materializado em base64 (evita o OOM que motivou o guard).
describe("transcribeAudioWithTimestamps — guard de tamanho (AUD-F9)", () => {
  it("recusa mídia > 200MB com erro amigável ANTES do base64", async () => {
    // Aloca 201MB (acima do teto de 200MB) — sem preencher, aloc é barato.
    const tooBig = Buffer.alloc(201 * 1024 * 1024);
    await expect(
      transcribeAudioWithTimestamps(tooBig, "video/mp4")
    ).rejects.toThrow(/muito grande para transcrição/i);
  });

  it("a mensagem inclui o tamanho em MB e o limite de 200MB", async () => {
    const tooBig = Buffer.alloc(250 * 1024 * 1024);
    await expect(
      transcribeAudioWithTimestamps(tooBig, "video/mp4")
    ).rejects.toThrow(/250 MB > 200MB/);
  });
});
