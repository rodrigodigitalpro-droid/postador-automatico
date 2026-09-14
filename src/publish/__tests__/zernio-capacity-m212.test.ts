// src/publish/__tests__/zernio-capacity-m212.test.ts
//
// M-212 — falha de CAPACIDADE do provedor (TikTok via Zernio) ganha nome, e o
// fallback de rascunho é opt-in por env.
//
// ── O CASO REAL (auditoria de 14/09/2026) ─────────────────────────────────
// 32/32 alvos TikTok falhados de 03 a 13/09, um único motivo literal:
// "TikTok direct posting is at capacity right now. Use tiktokSettings.draft:
// true to deliver via Creator Inbox, or try again in a few hours as capacity
// frees up." O erro chegava como Error genérico e virava failure_reason
// mudo. O plano original previa RETRY com request-id por tentativa — caiu na
// leitura do client: o Zernio deduplica por CONTEÚDO em 24h (409 →
// resolveExistingPost → "post idêntico FALHOU"), então retentar o mesmo post
// hoje é inútil. O que sobra e vale: erro nomeado (a guarda M-211 lê e pausa
// após 3 dias) + rascunho opt-in (o dono publica à mão no app).
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import {
  buildZernioPostPayload,
  publishViaZernio,
  isZernioCapacityError,
  tiktokDraftFallbackEnabled,
  capacityFailureReason,
  ZernioCapacityError,
  ZernioTransientError,
  ZERNIO_TIKTOK_DRAFT_ENV,
} from "../zernio-client.js";

const AT_CAPACITY =
  "TikTok direct posting is at capacity right now. Use tiktokSettings.draft: true to deliver via Creator Inbox, or try again in a few hours as capacity frees up.";

const input = {
  platform: "tiktok" as const,
  accountId: "acc1",
  caption: "legenda",
  media: [{ type: "video" as const, url: "https://r2/v.mp4" }],
  publicationId: "pub-9",
};

beforeEach(() => {
  vi.stubEnv("ZERNIO_API_KEY", "sk_teste");
  vi.stubEnv("ZERNIO_USER_ID", "user-dono");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("M-212 — isZernioCapacityError", () => {
  it("reconhece a frase real do TikTok/Zernio", () => {
    expect(isZernioCapacityError(AT_CAPACITY)).toBe(true);
    expect(isZernioCapacityError("Please try again in a few hours")).toBe(true);
  });
  it("não confunde com outras falhas", () => {
    expect(isZernioCapacityError("duplicate")).toBe(false);
    expect(isZernioCapacityError("spam_risk")).toBe(false);
    expect(isZernioCapacityError(null)).toBe(false);
    expect(isZernioCapacityError(undefined)).toBe(false);
  });
});

describe("M-212 — fallback de rascunho é opt-in", () => {
  it("default OFF: sem env, sem draft", () => {
    expect(tiktokDraftFallbackEnabled({})).toBe(false);
    expect(tiktokDraftFallbackEnabled({ [ZERNIO_TIKTOK_DRAFT_ENV]: "off" })).toBe(false);
    expect(tiktokDraftFallbackEnabled({ [ZERNIO_TIKTOK_DRAFT_ENV]: "" })).toBe(false);
  });
  it("on / 1 / true ligam", () => {
    expect(tiktokDraftFallbackEnabled({ [ZERNIO_TIKTOK_DRAFT_ENV]: "on" })).toBe(true);
    expect(tiktokDraftFallbackEnabled({ [ZERNIO_TIKTOK_DRAFT_ENV]: "1" })).toBe(true);
    expect(tiktokDraftFallbackEnabled({ [ZERNIO_TIKTOK_DRAFT_ENV]: "TRUE" })).toBe(true);
  });
  it("payload do TikTok só leva draft:true quando pedido", () => {
    const com = buildZernioPostPayload({ ...input, tiktokDraft: true }) as {
      tiktokSettings: Record<string, unknown>;
    };
    const sem = buildZernioPostPayload(input) as { tiktokSettings: Record<string, unknown> };
    expect(com.tiktokSettings.draft).toBe(true);
    expect("draft" in sem.tiktokSettings).toBe(false);
    // Os flags legais continuam lá nos dois casos.
    expect(com.tiktokSettings.express_consent_given).toBe(true);
  });
  it("LinkedIn ignora o flag (não tem tiktokSettings)", () => {
    const p = buildZernioPostPayload({
      ...input,
      platform: "linkedin",
      media: [{ type: "image", url: "https://r2/i.png" }],
      tiktokDraft: true,
    });
    expect("tiktokSettings" in p).toBe(false);
  });
  it("com o env ligado, o POST ao Zernio leva draft:true", async () => {
    vi.stubEnv(ZERNIO_TIKTOK_DRAFT_ENV, "on");
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          post: { _id: "zp1", platforms: [{ platform: "tiktok", status: "published" }] },
        }),
        { status: 201 }
      )
    );
    vi.stubGlobal("fetch", fetchMock);
    await publishViaZernio(input);
    const body = JSON.parse(String((fetchMock.mock.calls[0] as unknown[])[1] && (fetchMock.mock.calls[0] as [string, RequestInit])[1].body));
    expect(body.tiktokSettings.draft).toBe(true);
  });
  it("com o env desligado, o POST NÃO leva draft", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          post: { _id: "zp1", platforms: [{ platform: "tiktok", status: "published" }] },
        }),
        { status: 201 }
      )
    );
    vi.stubGlobal("fetch", fetchMock);
    await publishViaZernio(input);
    const body = JSON.parse(String((fetchMock.mock.calls[0] as [string, RequestInit])[1].body));
    expect("draft" in body.tiktokSettings).toBe(false);
  });
});

describe("M-212 — capacidade vira erro NOMEADO, não transitório", () => {
  it("resultado síncrono 'failed' por capacidade → ZernioCapacityError com [capacidade]", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            post: {
              _id: "zp1",
              platforms: [{ platform: "tiktok", status: "failed", error: AT_CAPACITY }],
            },
          }),
          { status: 201 }
        )
      )
    );
    const p = publishViaZernio(input);
    await expect(p).rejects.toBeInstanceOf(ZernioCapacityError);
    await expect(p).rejects.toThrow(/\[capacidade\]/);
    // NÃO é transitório: deferir e retentar cairia no dedup de 24h.
    await expect(p).rejects.not.toBeInstanceOf(ZernioTransientError);
  });

  it("409 + post idêntico que falhou por capacidade → o mesmo erro nomeado", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (!init || init.method === "POST") {
          return new Response(JSON.stringify({ details: { existingPostId: "zp-x" } }), {
            status: 409,
          });
        }
        return new Response(
          JSON.stringify({
            post: {
              _id: "zp-x",
              platforms: [{ platform: "tiktok", status: "failed", error: AT_CAPACITY }],
            },
          }),
          { status: 200 }
        );
      })
    );
    await expect(publishViaZernio(input)).rejects.toBeInstanceOf(ZernioCapacityError);
  });

  it("outra falha síncrona continua sendo Error genérico (comportamento do M-142)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            post: {
              _id: "zp1",
              platforms: [{ platform: "tiktok", status: "failed", error: "spam_risk" }],
            },
          }),
          { status: 201 }
        )
      )
    );
    const p = publishViaZernio(input);
    await expect(p).rejects.toThrow(/spam_risk/);
    await expect(p).rejects.not.toBeInstanceOf(ZernioCapacityError);
  });

  it("o failure_reason diz a causa, o porquê de não retentar e a saída", () => {
    const r = capacityFailureReason("tiktok", AT_CAPACITY);
    expect(r.startsWith("Zernio/tiktok: [capacidade]")).toBe(true);
    expect(r).toContain("dedup de conteúdo 24h");
    expect(r).toContain(ZERNIO_TIKTOK_DRAFT_ENV);
  });
});
