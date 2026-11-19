import { describe, it, expect, vi, afterEach } from "vitest";
import {
  fetchMediaCommentCounts,
  precisaBuscarComentarios,
  deveResponderComentariosNoCiclo,
} from "./comment-cycle.js";

// M-224 — pré-filtro por comments_count + cadência do reply-comments.
const json = (body: unknown, ok = true) =>
  ({
    ok,
    status: ok ? 200 : 400,
    statusText: ok ? "OK" : "Bad Request",
    json: async () => body,
  }) as Response;

describe("M-224 — fetchMediaCommentCounts", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("faz UMA chamada /{ig}/media com id,comments_count e limit=25", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      json({
        data: [
          { id: "m1", comments_count: 3 },
          { id: "m2", comments_count: 0 },
        ],
      })
    );
    vi.stubGlobal("fetch", fetchMock);
    const counts = await fetchMediaCommentCounts("ig1", "tok");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const url = String(fetchMock.mock.calls[0][0]);
    expect(url).toContain("/ig1/media?");
    expect(url).toContain("fields=id,comments_count");
    expect(url).toContain("limit=25");
    expect(fetchMock.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal);
    expect(counts?.get("m1")).toBe(3);
    expect(counts?.get("m2")).toBe(0);
  });

  it("erro da Graph → null (chamador cai no comportamento antigo)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(json({ error: { code: 10, message: "x" } }, false))
    );
    expect(await fetchMediaCommentCounts("ig1", "tok")).toBeNull();
  });

  it("exceção de rede/timeout → null, nunca lança", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("timeout")));
    expect(await fetchMediaCommentCounts("ig1", "tok")).toBeNull();
  });
});

describe("M-224 — precisaBuscarComentarios", () => {
  const counts = new Map([
    ["com", 2],
    ["sem", 0],
  ]);

  it("só pula mídia que a Graph disse ter 0 comentários", () => {
    expect(precisaBuscarComentarios(counts, "com")).toBe(true);
    expect(precisaBuscarComentarios(counts, "sem")).toBe(false);
  });

  it("mídia fora das 25 recentes → busca (conservador)", () => {
    expect(precisaBuscarComentarios(counts, "antiga")).toBe(true);
  });

  it("sem contagem (pré-filtro falhou/desligado) → busca tudo", () => {
    expect(precisaBuscarComentarios(null, "sem")).toBe(true);
  });
});

describe("M-224 — deveResponderComentariosNoCiclo", () => {
  const at = (iso: string) => new Date(iso);

  it("flag OFF: só no ciclo :00 das horas UTC pares (= antigo 0 */2)", () => {
    expect(deveResponderComentariosNoCiclo(at("2026-11-19T10:00:00Z"), false)).toBe(true);
    expect(deveResponderComentariosNoCiclo(at("2026-11-19T10:15:00Z"), false)).toBe(false);
    expect(deveResponderComentariosNoCiclo(at("2026-11-19T11:00:00Z"), false)).toBe(false);
    expect(deveResponderComentariosNoCiclo(at("2026-11-19T00:00:03Z"), false)).toBe(true);
  });

  it("flag OFF: exatamente 12 ciclos por dia no cron */15", () => {
    let n = 0;
    for (let m = 0; m < 24 * 60; m += 15) {
      const d = new Date(Date.UTC(2026, 10, 19, 0, m));
      if (deveResponderComentariosNoCiclo(d, false)) n++;
    }
    expect(n).toBe(12);
  });

  it("flag ON (REPLY_COMMENTS_FAST): todo ciclo", () => {
    expect(deveResponderComentariosNoCiclo(at("2026-11-19T11:45:00Z"), true)).toBe(true);
  });
});
