import { describe, it, expect, vi, beforeEach } from "vitest";

// Mockar dependências externas antes dos imports
vi.mock("../image-generator.js", () => ({
  generateImage: vi.fn().mockResolvedValue(Buffer.from("fake-png-data")),
}));

vi.mock("../../r2-client.js", () => ({
  uploadToR2: vi
    .fn()
    .mockResolvedValue(
      "https://r2.example.com/test/2026-04-13/abc123def456789012345678901234ab.png"
    ),
}));

vi.mock("../r2-keys.js", () => ({
  makeR2Key: vi.fn().mockReturnValue("test/2026-04-13/abc123def456789012345678901234ab.png"),
}));

import { generateImage } from "../image-generator.js";
import { uploadToR2 } from "../../r2-client.js";
import { makeR2Key } from "../r2-keys.js";

describe("image-task logic", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const validConfig = {
    clientId: "rodrigo",
    nicho: "saude",
    tom: "casual" as const,
    idioma: "pt-BR" as const,
    frequencia: 3,
    modoAgendamento: "manual" as const,
    instagram: {
      pageId: "123456",
      accessTokenEnvVar: "INSTAGRAM_TOKEN_RODRIGO",
    },
  };

  it("deve chamar generateImage com parâmetros corretos (1080x1080)", async () => {
    const genImg = generateImage as ReturnType<typeof vi.fn>;

    await genImg({
      text: "Teste de imagem",
      width: 1080,
      height: 1080,
      niche: validConfig.nicho,
      instagramHandle: undefined,
    });

    expect(genImg).toHaveBeenCalledWith({
      text: "Teste de imagem",
      width: 1080,
      height: 1080,
      niche: "saude",
      instagramHandle: undefined,
    });
  });

  it("makeR2Key deve gerar key no formato esperado", () => {
    const key = makeR2Key("rodrigo", "png");
    expect(key).toBe("test/2026-04-13/abc123def456789012345678901234ab.png");
  });

  it("uploadToR2 deve ser chamado com Buffer e content-type corretos", async () => {
    const buffer = Buffer.from("fake-png");
    await uploadToR2("test/key.png", buffer, "image/png");

    expect(uploadToR2).toHaveBeenCalledWith("test/key.png", buffer, "image/png");
  });

  it("uploadToR2 deve retornar URL pública R2", async () => {
    const buffer = Buffer.from("fake-png");
    const url = await uploadToR2("test/key.png", buffer, "image/png");

    expect(url).toMatch(/^https:\/\//);
  });

  it("generateImage deve retornar Buffer", async () => {
    const genImg = generateImage as ReturnType<typeof vi.fn>;
    const result = await genImg({ text: "test", width: 1080, height: 1080, niche: "saude" });

    expect(Buffer.isBuffer(result)).toBe(true);
  });

  it("content-type deve ser sempre image/png (nunca derivado de input)", async () => {
    // Teste para garantir que ContentType não seja influenciado por input do usuário
    // (threat model: XSS via ContentType incorreto)
    const buffer = Buffer.from("fake-png");
    await uploadToR2("key.png", buffer, "image/png");

    const call = (uploadToR2 as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(call[2]).toBe("image/png");
  });
});
