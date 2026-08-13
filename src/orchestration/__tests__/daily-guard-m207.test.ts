// src/orchestration/__tests__/daily-guard-m207.test.ts
//
// M-207 — A guarda diária: medir, consertar, re-medir, e só então avisar.
//
// ── O QUE ESTE TESTE PROTEGE ──────────────────────────────────────────────
// Mandato do fundador (13/08/2026): "era pra ser automático e eu não precisar
// ficar em cima o tempo todo pra funcionar" + "por que essas falhas
// consecutivas? não tem como evitar?".
//
// As falhas reais da semana, todas descobertas pelo dono olhando o Instagram:
//   11/08  2 de 3 posts, nenhum reel, sem Story, conteúdo de ~50h
//   12/08  1 de 3 posts
// Em nenhuma delas o sistema tentou se recuperar nem avisou.
//
// A REGRA QUE PRECISA VALER: silêncio significa "está tudo certo", e não
// "ninguém olhou". Ou seja — avisar SÓ depois de tentar consertar e falhar.
// Um alerta que chega antes da tentativa devolve o trabalho ao dono, que é
// exatamente do que ele reclamou.
import { describe, it, expect } from "vitest";
import { avaliaDia, montaAviso } from "../daily-guard-core.js";

describe("M-207 — quando o dia está saudável", () => {
  it("3 de 3 posts e estoque cheio → ok, nada a fazer", () => {
    const d = avaliaDia({ postsDoDia: 3, estoqueVideo: 10 });
    expect(d.ok).toBe(true);
    expect(d.faltamPosts).toBe(0);
    expect(d.radarSeco).toBe(false);
  });

  it("mais posts que o alvo também é saudável (não reclama de fartura)", () => {
    expect(avaliaDia({ postsDoDia: 5, estoqueVideo: 10 }).ok).toBe(true);
  });
});

describe("M-207 — os dois casos reais que passaram batido", () => {
  it("11/08: 2 de 3 posts e estoque ZERADO → não está ok", () => {
    const d = avaliaDia({ postsDoDia: 2, estoqueVideo: 0 });
    expect(d.ok).toBe(false);
    expect(d.faltamPosts).toBe(1);
    expect(d.radarSeco).toBe(true);
  });

  it("12/08: 1 de 3 posts → não está ok", () => {
    const d = avaliaDia({ postsDoDia: 1, estoqueVideo: 7 });
    expect(d.ok).toBe(false);
    expect(d.faltamPosts).toBe(2);
    expect(d.radarSeco).toBe(false);
  });
});

describe("M-207 — o radar seca ANTES de zerar", () => {
  // Esperar o estoque chegar a zero é esperar a falha: quando zera, o enqueue
  // da manhã seguinte já não tem material e o dia sai sem reel (11/08). O piso
  // dá margem para varrer a tempo.
  it("1 candidato de vídeo já conta como seco", () => {
    expect(avaliaDia({ postsDoDia: 3, estoqueVideo: 1 }).radarSeco).toBe(true);
  });

  it("2 candidatos ainda passam (é o piso, não abaixo dele)", () => {
    expect(avaliaDia({ postsDoDia: 3, estoqueVideo: 2 }).radarSeco).toBe(false);
  });

  it("estoque seco derruba o dia mesmo com os posts completos", () => {
    // O dia de hoje está bom, mas o de AMANHÃ nasce sem reel. A guarda existe
    // para agir agora, não para constatar depois.
    const d = avaliaDia({ postsDoDia: 3, estoqueVideo: 0 });
    expect(d.ok).toBe(false);
    expect(d.faltamPosts).toBe(0);
    expect(d.radarSeco).toBe(true);
  });
});

describe("M-207 — o aviso diz o que foi tentado", () => {
  it("conta que o replanejamento foi tentado e não bastou", () => {
    const { subject, html } = montaAviso({
      postsDoDia: 1,
      alvo: 3,
      estoqueVideo: 9,
      tentouEnqueue: true,
      tentouVarredura: false,
    });
    expect(subject).toContain("1 de 3");
    expect(html).toContain("tentou replanejar");
  });

  it("conta que a varredura extra foi tentada e não trouxe material", () => {
    const { html } = montaAviso({
      postsDoDia: 3,
      alvo: 3,
      estoqueVideo: 0,
      tentouEnqueue: false,
      tentouVarredura: true,
    });
    expect(html).toContain("varredura extra");
    // Explica a consequência em vez de despejar número solto.
    expect(html).toContain("sem reel não há Story");
  });

  it("deixa explícito que silêncio = tudo certo", () => {
    // Sem isso o dono continua conferindo por precaução — e o objetivo do
    // M-207 é justamente tirar essa obrigação dele.
    const { html } = montaAviso({
      postsDoDia: 1,
      alvo: 3,
      estoqueVideo: 5,
      tentouEnqueue: true,
      tentouVarredura: false,
    });
    expect(html).toMatch(/Silêncio significa/i);
  });

  it("não menciona tentativa que não houve", () => {
    const { html } = montaAviso({
      postsDoDia: 1,
      alvo: 3,
      estoqueVideo: 9,
      tentouEnqueue: false,
      tentouVarredura: false,
    });
    expect(html).not.toContain("tentou replanejar");
    expect(html).not.toContain("varredura extra");
  });
});
