// src/orchestration/__tests__/daily-guard-m211.test.ts
//
// M-211 — falha por REDE deixa de ser invisível, e 3 dias seguidos de 100%
// falha pausam a rede.
//
// ── O CASO REAL (auditoria de 14/09/2026) ─────────────────────────────────
// TikTok: 0/32 de 03/09 a 13/09 — 11 dias, 100% falha, 3 alvos/dia, um único
// motivo literal ("Zernio/tiktok: TikTok direct posting is at capacity right
// now. Use tiktokSettings.draft: true ..."). Ninguém soube: a publicação-mãe
// fica 'published' se qualquer outra rede publicou (publish-approved.ts:809),
// o e-mail de sucesso lista só as que saíram, e a guarda contava posts do
// dia em `publications` — sem eixo "rede". 32 falhas mudas.
import { describe, it, expect } from "vitest";
import {
  avaliaDia,
  montaAviso,
  redesQuebradas,
  deveAutoPausar,
  semPlataforma,
  MIN_FALHAS_REDE_QUEBRADA,
  DIAS_PARA_AUTOPAUSA,
} from "../daily-guard-core.js";

const TIKTOK_AT_CAPACITY =
  "Zernio/tiktok: TikTok direct posting is at capacity right now. Use tiktokSettings.draft: true to deliver via Creator Inbox, or try again in a few hours as capacity frees up.";

describe("M-211 — redesQuebradas", () => {
  it("o caso real: 3 falhas e 0 sucessos no dia → quebrada, com o motivo literal", () => {
    const q = redesQuebradas([
      { platform: "tiktok", failed: 3, published: 0, motivo: TIKTOK_AT_CAPACITY },
      { platform: "instagram", failed: 0, published: 3, motivo: null },
      { platform: "threads", failed: 0, published: 3, motivo: null },
    ]);
    expect(q.map((r) => r.platform)).toEqual(["tiktok"]);
    expect(q[0].motivo).toContain("at capacity");
  });

  it("uma falha isolada com a rede publicando não é rede quebrada", () => {
    expect(
      redesQuebradas([{ platform: "youtube", failed: 1, published: 2, motivo: "x" }])
    ).toEqual([]);
  });

  it("rede que FALHOU 2x mas também PUBLICOU não está quebrada — está oscilando", () => {
    // Caso real do YouTube: 2 Shorts bloqueados por Content ID no mesmo dia
    // em que 1 saiu. É problema de conteúdo (claim), não de rede — a guarda
    // não pode pausar uma rede que ainda entrega. (Mutação que sobreviveu na
    // 1ª rodada: sem este caso, `published === 0` não era exigido.)
    expect(
      redesQuebradas([{ platform: "youtube", failed: 2, published: 1, motivo: "Bloqueado" }])
    ).toEqual([]);
    expect(
      redesQuebradas([{ platform: "youtube", failed: 5, published: 1, motivo: "Bloqueado" }])
    ).toEqual([]);
  });

  it("uma única falha sem sucesso ainda não é padrão (piso de 2)", () => {
    expect(MIN_FALHAS_REDE_QUEBRADA).toBe(2);
    expect(
      redesQuebradas([{ platform: "youtube", failed: 1, published: 0, motivo: "x" }])
    ).toEqual([]);
    expect(
      redesQuebradas([{ platform: "youtube", failed: 2, published: 0, motivo: "x" }])
    ).toHaveLength(1);
  });
});

describe("M-211 — a rede quebrada derruba o dia", () => {
  it("3 de 3 posts, radar cheio, mas o TikTok não recebeu nenhum → ok:false", () => {
    const d = avaliaDia({
      postsDoDia: 3,
      estoqueVideo: 9,
      falhasPorRede: [
        { platform: "tiktok", failed: 3, published: 0, motivo: TIKTOK_AT_CAPACITY },
      ],
    });
    expect(d.ok).toBe(false);
    expect(d.faltamPosts).toBe(0);
    expect(d.radarSeco).toBe(false);
    expect(d.redesQuebradas.map((r) => r.platform)).toEqual(["tiktok"]);
  });

  it("sem o campo (chamador antigo) nada muda", () => {
    const d = avaliaDia({ postsDoDia: 3, estoqueVideo: 9 });
    expect(d.ok).toBe(true);
    expect(d.redesQuebradas).toEqual([]);
  });
});

describe("M-211 — auto-pausa após dias seguidos", () => {
  it("3 dias seguidos → pausa; 2 → ainda não", () => {
    expect(DIAS_PARA_AUTOPAUSA).toBe(3);
    expect(deveAutoPausar(3)).toBe(true);
    expect(deveAutoPausar(11)).toBe(true);
    expect(deveAutoPausar(2)).toBe(false);
    expect(deveAutoPausar(0)).toBe(false);
  });

  it("semPlataforma tira a rede do JSON no MESMO formato que o painel grava", () => {
    expect(semPlataforma('["instagram","tiktok","threads"]', "tiktok")).toBe(
      '["instagram","threads"]'
    );
  });

  it("nunca deixa a lista vazia — o Instagram é a rede-fonte", () => {
    expect(semPlataforma('["tiktok"]', "tiktok")).toBe('["instagram"]');
    expect(semPlataforma(null, "tiktok")).toBe('["instagram"]');
  });

  it("rede ausente da lista é no-op", () => {
    expect(semPlataforma('["instagram","threads"]', "tiktok")).toBe('["instagram","threads"]');
  });
});

describe("M-211 — o aviso diz QUAL rede, o motivo e se foi pausada", () => {
  const base = { postsDoDia: 3, alvo: 3, estoqueVideo: 9, tentouEnqueue: false, tentouVarredura: false };

  it("rede quebrada aparece com o motivo literal", () => {
    const { subject, html } = montaAviso({
      ...base,
      redesQuebradas: [{ platform: "tiktok", failed: 3, published: 0, motivo: TIKTOK_AT_CAPACITY }],
    });
    expect(subject).toContain("tiktok");
    expect(html).toContain("<b>tiktok</b>");
    expect(html).toContain("at capacity");
    expect(html).not.toContain("pausou esta rede");
  });

  it("quando o motor pausou, o aviso diz isso e onde reativar", () => {
    const { html } = montaAviso({
      ...base,
      redesQuebradas: [
        { platform: "tiktok", failed: 3, published: 0, motivo: TIKTOK_AT_CAPACITY, pausada: true },
      ],
    });
    expect(html).toContain("pausou esta rede");
    expect(html).toContain("Configurações");
  });

  it("motivo com HTML não vira markup no e-mail", () => {
    const { html } = montaAviso({
      ...base,
      redesQuebradas: [{ platform: "youtube", failed: 2, published: 0, motivo: "<script>x</script>" }],
    });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("posts faltando continua mandando no assunto (regra do M-207 preservada)", () => {
    const { subject } = montaAviso({
      ...base,
      postsDoDia: 1,
      tentouEnqueue: true,
      redesQuebradas: [{ platform: "tiktok", failed: 1, published: 0, motivo: null }],
    });
    expect(subject).toContain("1 de 3");
  });
});
