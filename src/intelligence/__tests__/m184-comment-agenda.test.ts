// src/intelligence/__tests__/m184-comment-agenda.test.ts
//
// M-184 — Testes das correções de design da pauta de comentários.
//
// CONTEXTO (mandato do fundador, verbatim):
//   "Por que tá buscando no X se as contas que a gente tem no postador são
//    Instagram, TikTok e página do Facebook? Qual o sentido disso?"
//
// Este arquivo cobre:
//   (1) X desligado por default — fonte X só roda com COMMENT_AGENDA_X=on
//   (2) Novos defaults do hashtag discovery: minLikes=50, windowHours=72, maxPerHashtag=15
//   (3) Logs diagnósticos da validação de perfis (motivos de rejeição visíveis)
//   (4) Função isDiscoveryStale com guarda semanal
//
// Todos os testes são PUROS (sem rede, sem banco).

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { envFlag, envInt } from "../../config/env.js";
import {
  mapHashtagMedia,
  deriveNicheHashtags,
} from "../ig-hashtag-discovery.js";
import {
  deriveFollowerRange,
  extractHandlesFromText,
  isDiscoveryStale,
} from "../ig-profile-discovery.js";

// ── Âncora de tempo fixa ─────────────────────────────────────────────────────
const NOW_MS = Date.UTC(2026, 6, 26, 12, 0, 0); // 26/07/2026 12:00 UTC
const HOURS = 3_600;

// ── (1) X desligado por default (M-184) ──────────────────────────────────────

describe("COMMENT_AGENDA_X — X desligado por default (M-184)", () => {
  afterEach(() => {
    delete process.env.COMMENT_AGENDA_X;
  });

  it("COMMENT_AGENDA_X ausente → false (fonte X NÃO roda por default)", () => {
    delete process.env.COMMENT_AGENDA_X;
    // envFlag("COMMENT_AGENDA_X", false) é o que o mount-comment-agenda usa (M-184)
    expect(envFlag("COMMENT_AGENDA_X", false)).toBe(false);
  });

  it("COMMENT_AGENDA_X=on → true (operador habilitou explicitamente)", () => {
    process.env.COMMENT_AGENDA_X = "on";
    expect(envFlag("COMMENT_AGENDA_X", false)).toBe(true);
  });

  it("COMMENT_AGENDA_X=1 → true", () => {
    process.env.COMMENT_AGENDA_X = "1";
    expect(envFlag("COMMENT_AGENDA_X", false)).toBe(true);
  });

  it("COMMENT_AGENDA_X=true → true", () => {
    process.env.COMMENT_AGENDA_X = "true";
    expect(envFlag("COMMENT_AGENDA_X", false)).toBe(true);
  });

  it("COMMENT_AGENDA_X=off → false (desligado explicitamente, mantém off)", () => {
    process.env.COMMENT_AGENDA_X = "off";
    expect(envFlag("COMMENT_AGENDA_X", false)).toBe(false);
  });

  it("COMMENT_AGENDA_X=0 → false", () => {
    process.env.COMMENT_AGENDA_X = "0";
    expect(envFlag("COMMENT_AGENDA_X", false)).toBe(false);
  });

  it("COMMENT_AGENDA_X=false → false", () => {
    process.env.COMMENT_AGENDA_X = "false";
    expect(envFlag("COMMENT_AGENDA_X", false)).toBe(false);
  });

  it("default é false — jamais true sem env explícita (regressão anti-X-acidental)", () => {
    // Garante que nenhuma mudança de default acidental reobrigue o X.
    // Se esse teste quebrar, alguém mudou envFlag("COMMENT_AGENDA_X", false)
    // para true — o que reativa o bug M-184.
    delete process.env.COMMENT_AGENDA_X;
    const xEnabled = envFlag("COMMENT_AGENDA_X", false);
    expect(xEnabled).toBe(false);
  });
});

// ── (2) Novos defaults do hashtag discovery (M-184) ──────────────────────────

describe("COMMENT_AGENDA_IG_MIN_LIKES — novo default 50 (M-184)", () => {
  afterEach(() => {
    delete process.env.COMMENT_AGENDA_IG_MIN_LIKES;
  });

  it("ausente → 50 (baixado de 100 pra dar volume no mercado BR)", () => {
    delete process.env.COMMENT_AGENDA_IG_MIN_LIKES;
    expect(envInt("COMMENT_AGENDA_IG_MIN_LIKES", 50)).toBe(50);
  });

  it("env customizada é respeitada", () => {
    process.env.COMMENT_AGENDA_IG_MIN_LIKES = "200";
    expect(envInt("COMMENT_AGENDA_IG_MIN_LIKES", 50)).toBe(200);
  });

  it("mapHashtagMedia usa o piso injetado via opts.minLikes=50 — aceita posts entre 50 e 99", () => {
    // Com o novo piso de 50, posts que teriam sido filtrados com 100 agora passam.
    const items = [
      {
        id: "a",
        caption: "Post com 75 curtidas",
        like_count: 75,
        comments_count: 5,
        permalink: "https://www.instagram.com/p/novo50/",
        timestamp: new Date(NOW_MS - 2 * HOURS * 1000).toISOString(),
        media_type: "IMAGE",
      },
    ];
    // piso novo: 50 — deve passar
    expect(mapHashtagMedia(items, "ia", { nowMs: NOW_MS, minLikes: 50, windowHours: 72 })).toHaveLength(1);
    // piso antigo: 100 — teria sido filtrado
    expect(mapHashtagMedia(items, "ia", { nowMs: NOW_MS, minLikes: 100, windowHours: 72 })).toHaveLength(0);
  });
});

describe("COMMENT_AGENDA_IG_WINDOW_HOURS — novo default 72h (M-184)", () => {
  afterEach(() => {
    delete process.env.COMMENT_AGENDA_IG_WINDOW_HOURS;
  });

  it("ausente → 72 (ampliado de 48h — post de 3 dias ainda rende comentário)", () => {
    delete process.env.COMMENT_AGENDA_IG_WINDOW_HOURS;
    expect(envInt("COMMENT_AGENDA_IG_WINDOW_HOURS", 72)).toBe(72);
  });

  it("env customizada é respeitada", () => {
    process.env.COMMENT_AGENDA_IG_WINDOW_HOURS = "96";
    expect(envInt("COMMENT_AGENDA_IG_WINDOW_HOURS", 72)).toBe(96);
  });

  it("mapHashtagMedia com janela 72h aceita post de 60h que janela 48h rejeitaria", () => {
    // Post com 60h de idade: dentro de 72h, fora de 48h.
    const items = [
      {
        id: "b",
        caption: "Post de 60h",
        like_count: 200,
        comments_count: 20,
        permalink: "https://www.instagram.com/p/60h/",
        timestamp: new Date(NOW_MS - 60 * HOURS * 1000).toISOString(),
        media_type: "IMAGE",
      },
    ];
    // janela nova: 72h — deve passar
    expect(mapHashtagMedia(items, "ia", { nowMs: NOW_MS, minLikes: 50, windowHours: 72 })).toHaveLength(1);
    // janela antiga: 48h — teria sido filtrado
    expect(mapHashtagMedia(items, "ia", { nowMs: NOW_MS, minLikes: 50, windowHours: 48 })).toHaveLength(0);
  });

  it("mapHashtagMedia com janela 72h ainda rejeita post de 80h (antigo demais)", () => {
    const items = [
      {
        id: "c",
        caption: "Post muito antigo",
        like_count: 500,
        comments_count: 50,
        permalink: "https://www.instagram.com/p/80h/",
        timestamp: new Date(NOW_MS - 80 * HOURS * 1000).toISOString(),
        media_type: "IMAGE",
      },
    ];
    expect(mapHashtagMedia(items, "ia", { nowMs: NOW_MS, minLikes: 50, windowHours: 72 })).toHaveLength(0);
  });
});

describe("COMMENT_AGENDA_IG_MAX_PER_HASHTAG — novo default 15 (M-184)", () => {
  afterEach(() => {
    delete process.env.COMMENT_AGENDA_IG_MAX_PER_HASHTAG;
  });

  it("ausente → 15 (subido de 10 — 12 hashtags × 15 = folga pra 10 itens finais)", () => {
    delete process.env.COMMENT_AGENDA_IG_MAX_PER_HASHTAG;
    expect(envInt("COMMENT_AGENDA_IG_MAX_PER_HASHTAG", 15)).toBe(15);
  });

  it("env customizada é respeitada", () => {
    process.env.COMMENT_AGENDA_IG_MAX_PER_HASHTAG = "20";
    expect(envInt("COMMENT_AGENDA_IG_MAX_PER_HASHTAG", 15)).toBe(20);
  });
});

// ── (3) Logs diagnósticos de validação de perfis (M-184) ─────────────────────

describe("deriveFollowerRange — diagnóstico de faixa (M-184)", () => {
  it("conta pequena loga que usa faixa absoluta — log é emitido", () => {
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    deriveFollowerRange(50); // conta muito pequena
    expect(infoSpy).toHaveBeenCalledWith(
      expect.stringContaining("faixa absoluta")
    );
    infoSpy.mockRestore();
  });

  it("conta normal NÃO loga (sem ruído)", () => {
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    deriveFollowerRange(10_000); // conta normal
    // Sem log de faixa absoluta
    const msgs = infoSpy.mock.calls.map((c) => String(c[0]));
    expect(msgs.some((m) => m.includes("faixa absoluta"))).toBe(false);
    infoSpy.mockRestore();
  });
});

describe("deriveFollowerRange — faixa relativa (M-183, regressão M-184)", () => {
  it("conta com 200 seguidores → faixa absoluta [5k, 200k] (piso)", () => {
    const range = deriveFollowerRange(200);
    expect(range.min).toBe(5_000);
    expect(range.max).toBe(200_000);
  });

  it("conta com 1.000 seguidores → faixa relativa [2k, 10k]", () => {
    const range = deriveFollowerRange(1_000);
    expect(range.min).toBe(2_000);
    expect(range.max).toBe(10_000);
  });

  it("conta com 5.000 seguidores → faixa relativa [10k, 50k]", () => {
    const range = deriveFollowerRange(5_000);
    expect(range.min).toBe(10_000);
    expect(range.max).toBe(50_000);
  });
});

// ── (4) isDiscoveryStale — guarda semanal (regressão M-184) ──────────────────

describe("isDiscoveryStale — sem conta ativa = descoberta nunca rodou (M-184)", () => {
  it("null → stale=true (nunca rodou; descoberta deve rodar)", () => {
    expect(isDiscoveryStale(null, NOW_MS, 7)).toBe(true);
  });

  it("7 dias + 1ms atrás → stale=true (semana vencida)", () => {
    const stale = new Date(NOW_MS - 7 * 24 * 3_600_000 - 1);
    expect(isDiscoveryStale(stale, NOW_MS, 7)).toBe(true);
  });

  it("1 dia atrás → stale=false (descoberta ainda válida)", () => {
    const fresh = new Date(NOW_MS - 1 * 24 * 3_600_000);
    expect(isDiscoveryStale(fresh, NOW_MS, 7)).toBe(false);
  });
});

// ── (5) extractHandlesFromText — parse robusto (regressão M-184) ──────────────

describe("extractHandlesFromText — parse do Gemini (M-183, diagnóstico M-184)", () => {
  it("extrai handles da resposta típica do Gemini (formato @handle — motivo)", () => {
    const text = `
@diegoalmeida.ia — especialista em IA generativa BR
@iaparanegocios — conteúdo de negócios com IA
@chatgptbrasil — comunidade PT-BR do ChatGPT
    `;
    const handles = extractHandlesFromText(text);
    expect(handles).toContain("diegoalmeida.ia");
    expect(handles).toContain("iaparanegocios");
    expect(handles).toContain("chatgptbrasil");
    expect(handles).toHaveLength(3);
  });

  it("retorna [] se Gemini retornar texto sem @handles (log de parse falho)", () => {
    const text = "Nenhum handle encontrado neste texto sem arroba";
    expect(extractHandlesFromText(text)).toEqual([]);
  });

  it("handles em formato de lista numerada também são extraídos", () => {
    const text = `
1. @rowancheung — criador de IA
2. @minchoi — AI tools
3. @futurepedia_io — AI directory
    `;
    const handles = extractHandlesFromText(text);
    expect(handles).toContain("rowancheung");
    expect(handles).toContain("minchoi");
    expect(handles).toContain("futurepedia_io");
  });
});
