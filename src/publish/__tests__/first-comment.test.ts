// M-227 — primeiro comentário pós-publicação: texto determinístico, pergunta
// fechada, e NENHUMA chamada de rede com a flag FIRST_COMMENT desligada.
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  buildFirstComment,
  extractTopicName,
  maybePostFirstComment,
} from "../first-comment.js";
import { classifyCta } from "../../generation/formula-guard.js";

const LEGENDA_SALVA =
  "A OpenAI liberou o Sora de graça pra todo mundo.\nSem fila e sem assinatura.\nSalva esse post.\n\n🎥 via @rowancheung — X";

afterEach(() => {
  delete process.env.FIRST_COMMENT;
});

describe("buildFirstComment (puro)", () => {
  it("é determinístico, ancorado no tema e sempre pergunta fechada", () => {
    const a = buildFirstComment(LEGENDA_SALVA);
    expect(a).not.toBeNull();
    expect(a).toBe(buildFirstComment(LEGENDA_SALVA));
    expect(a).toMatch(/Sora|OpenAI/);
    expect(classifyCta(a!)).toBe("closed_question");
    expect(a!.toLowerCase()).not.toContain("o que você acha");
  });

  it("sem nome próprio usa pergunta genérica (ainda fechada)", () => {
    const c = buildFirstComment("uma ferramenta nova resume reunião sozinha.");
    expect(c).not.toBeNull();
    expect(classifyCta(c!)).toBe("closed_question");
  });

  it("não empilha: legenda que já fecha com pergunta fechada → null", () => {
    expect(buildFirstComment("O Claude ganhou memória.\nClaude ou ChatGPT?")).toBeNull();
    expect(buildFirstComment("")).toBeNull();
    expect(buildFirstComment(null)).toBeNull();
  });

  it("extractTopicName pula início de frase e appends", () => {
    expect(extractTopicName(LEGENDA_SALVA)).toBe("OpenAI");
    expect(extractTopicName("Nada aqui.\n\n🎥 via @Fulano — X")).toBeNull();
  });
});

describe("maybePostFirstComment", () => {
  it("flag OFF (default): não chama a rede", async () => {
    const fetchImpl = vi.fn();
    const r = await maybePostFirstComment({
      mediaId: "123",
      caption: LEGENDA_SALVA,
      accessToken: "tok",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(r.status).toBe("disabled");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("flag ON: POST /{media}/comments com message", async () => {
    process.env.FIRST_COMMENT = "on";
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      status: 200,
      statusText: "OK",
      json: async () => ({ id: "c1" }),
    }));
    const r = await maybePostFirstComment({
      mediaId: "123",
      caption: LEGENDA_SALVA,
      accessToken: "tok",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(r.status).toBe("posted");
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/123\/comments$/);
    expect(init.method).toBe("POST");
    expect(String(init.body)).toContain("message=");
  });

  it("flag ON: erro da API vira 'failed' sem lançar (best-effort)", async () => {
    process.env.FIRST_COMMENT = "on";
    const fetchImpl = vi.fn(async () => ({
      ok: false,
      status: 400,
      statusText: "Bad Request",
      json: async () => ({ error: { code: 100, message: "boom" } }),
    }));
    const r = await maybePostFirstComment({
      mediaId: "123",
      caption: LEGENDA_SALVA,
      accessToken: "tok",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(r.status).toBe("failed");
  });
});
