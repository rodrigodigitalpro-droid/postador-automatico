import { describe, it, expect, afterEach, beforeEach } from "vitest";
import { pickNextFormat, producibleFromAllowed } from "../format-rotation.js";

describe("pickNextFormat (M-69 — rodízio de formato)", () => {
  it("histórico vazio → começa pelo menos-usado, escolha determinística", () => {
    // tudo com count 0 e lastIndex -1 → empate total → ordem ROTATION (carousel)
    expect(pickNextFormat([])).toBe("carousel");
  });

  it("backlog de carrossel (cenário real: 11 carrossel) → força VIDEO (reel)", () => {
    expect(pickNextFormat(["carousel", "carousel", "carousel", "image", "carousel"])).toBe(
      "video"
    );
  });

  it("'reel' no histórico conta como 'video' (formato produzido ≠ gerado)", () => {
    // após um reel, video tem count 1; carousel/image têm 0 → não repete video
    expect(pickNextFormat(["reel"])).not.toBe("video");
  });

  it("M-141: mix converge pra ~2/3 reel + ~1/3 carrossel, ZERO imagem única", () => {
    // Cérebro viral: reel=descoberta (peso 2), carrossel=saves (peso 1),
    // imagem única = -17% YoY → fora do rodízio automático.
    const seq: string[] = [];
    const produced = (f: string) => (f === "video" ? "reel" : f);
    for (let i = 0; i < 6; i++) {
      seq.push(produced(pickNextFormat(seq)));
    }
    expect(seq).not.toContain("image");
    expect(seq.filter((f) => f === "reel").length).toBe(4);
    expect(seq.filter((f) => f === "carousel").length).toBe(2);
  });

  it("garante pelo menos 1 reel a cada 3 posts (cadência de reel)", () => {
    const seq: string[] = [];
    const produced = (f: string) => (f === "video" ? "reel" : f);
    for (let i = 0; i < 9; i++) seq.push(produced(pickNextFormat(seq)));
    // janelas deslizantes de 3 → cada uma tem ao menos um reel
    for (let i = 0; i + 3 <= seq.length; i++) {
      expect(seq.slice(i, i + 3)).toContain("reel");
    }
  });

  it("ignora 'text' (Threads é lane separada, não entra no rodízio visual)", () => {
    // só texto no histórico → tratado como vazio → carousel
    expect(pickNextFormat(["text", "text", "text"])).toBe("carousel");
  });

  it("desempate por LRU: o usado há mais tempo entra primeiro", () => {
    // image usado há mais tempo que carousel; video nunca usado → video vence (count 0)
    expect(pickNextFormat(["image", "carousel"])).toBe("video");
    // sem video disponível na decisão? video sempre disponível; mas validar LRU puro:
    // carousel e image com count 1, video com count 1 → todos 1 → LRU: o mais antigo
    expect(pickNextFormat(["video", "carousel", "image"])).toBe("video"); // video é o mais antigo
  });

  // ── M-109 #escada-de-formatos — o rodízio respeita a escada do plano (allowed).
  describe("gating por plano (parâmetro allowed)", () => {
    it("default (sem allowed) = retrocompat: rodízio cheio, escolhe video no backlog de carrossel", () => {
      // sem passar allowed, comportamento idêntico ao M-69 original.
      expect(
        pickNextFormat(["carousel", "carousel", "carousel", "image", "carousel"]),
      ).toBe("video");
    });

    it("starter (só image) → SEMPRE image, mesmo com backlog que pediria reel", () => {
      // interseção ROTATION ∩ {image} = [image]. Nunca gera reel pra Starter.
      expect(pickNextFormat([], ["image"])).toBe("image");
      expect(
        pickNextFormat(["image", "image", "image"], ["image"]),
      ).toBe("image");
    });

    it("pro (image+carousel, sem reel) → M-141: carrossel-pesado 2:1 com imagem de respiro", () => {
      // review M-141 — sem o formato de descoberta (reel), 100% carrossel
      // seria monotonia: pesos contextuais carousel 2 / image 1.
      const allowed = ["image", "carousel"] as const;
      const seq: string[] = [];
      const produced = (f: string) => (f === "video" ? "reel" : f);
      for (let i = 0; i < 6; i++) seq.push(produced(pickNextFormat(seq, [...allowed])));
      expect(seq).not.toContain("reel");
      expect(seq.filter((f) => f === "carousel").length).toBe(4);
      expect(seq.filter((f) => f === "image").length).toBe(2);
    });

    it("trial/agency (tudo liberado) → M-141: 2/3 reel + 1/3 carrossel, sem imagem", () => {
      const allowed = ["image", "carousel", "reel"] as const;
      const seq: string[] = [];
      const produced = (f: string) => (f === "video" ? "reel" : f);
      for (let i = 0; i < 6; i++) seq.push(produced(pickNextFormat(seq, [...allowed])));
      expect(seq).not.toContain("image");
      expect(seq.filter((f) => f === "reel").length).toBe(4);
    });

    it("allowed vazio → fail-safe 'image' (piso do produto, nunca zera a geração)", () => {
      expect(pickNextFormat(["carousel", "reel"], [])).toBe("image");
    });

    it("allowed só com 'reel' → gera video (ponte de vocabulário reel↔video)", () => {
      expect(pickNextFormat([], ["reel"])).toBe("video");
    });
  });

  // ── M-192 — filtro de produzibilidade (producibleFromAllowed + integração com pickNextFormat).
  describe("M-192: filtro de produzibilidade", () => {
    // M-220 — estes casos descrevem a lane tweet-print LIGADA (era o default
    // quando o M-192 nasceu); o M-214 a desligou e o caso desligado tem
    // describe próprio no fim do arquivo.
    beforeEach(() => {
      process.env.TWEET_PRINT_LANE = "on";
    });
    // Limpa env vars após cada teste para não vazar entre casos.
    afterEach(() => {
      delete process.env.TWEET_PRINT_LANE;
      delete process.env.IMAGE_GENERATED;
      delete process.env.CAROUSEL_GENERATED;
      delete process.env.RADAR_AUTOPILOT;
      delete process.env.FORMAT_PRODUCIBLE_FILTER;
    });

    // ── producibleFromAllowed ────────────────────────────────────────────────

    // M-192 (2ª volta) — ESTE TESTE TRAVAVA O PRÓPRIO BUG. Ele afirmava que
    // carrossel e imagem "passam" só porque a lane radar-first existe — e era
    // exatamente isso que tornava o filtro inócuo: com RADAR_AUTOPILOT ligado
    // (default) TODO formato passava, e o rodízio seguia sorteando slot que
    // morria em 'none'. Mudança DE PROPÓSITO: o carrossel só entra com a
    // geração do zero ligada, porque a lane radar dele exige candidato com 2+
    // fotos (raro e caro de verificar).
    it("sem suprimento: imagem e reel passam (compat); carrossel exige geração ligada", () => {
      const result = producibleFromAllowed(["image", "carousel", "reel"]);
      expect(result).toContain("image");
      expect(result).toContain("reel");
      expect(result).not.toContain("carousel");
    });

    it("CAROUSEL_GENERATED=on devolve o carrossel ao rodízio", () => {
      process.env.CAROUSEL_GENERATED = "on";
      const result = producibleFromAllowed(["image", "carousel", "reel"]);
      expect(result).toContain("carousel");
    });

    it("RADAR_AUTOPILOT=off + IMAGE_GENERATED=off → image REMOVIDA (nenhuma lane)", () => {
      process.env.RADAR_AUTOPILOT = "off";
      // IMAGE_GENERATED não setado = off
      const result = producibleFromAllowed(["image", "carousel", "reel"]);
      expect(result).not.toContain("image");
    });

    it("RADAR_AUTOPILOT=off + CAROUSEL_GENERATED=off → carousel REMOVIDO (nenhuma lane)", () => {
      process.env.RADAR_AUTOPILOT = "off";
      // CAROUSEL_GENERATED não setado = off
      const result = producibleFromAllowed(["image", "carousel", "reel"]);
      expect(result).not.toContain("carousel");
    });

    it("RADAR_AUTOPILOT=off + CAROUSEL_GENERATED=on → carousel MANTIDO (geração ligada)", () => {
      process.env.RADAR_AUTOPILOT = "off";
      process.env.CAROUSEL_GENERATED = "on";
      const result = producibleFromAllowed(["image", "carousel", "reel"]);
      expect(result).toContain("carousel");
    });

    it("reel é SEMPRE produzível independente dos kill-switches (video-task existe)", () => {
      process.env.RADAR_AUTOPILOT = "off";
      process.env.IMAGE_GENERATED = "off";
      process.env.CAROUSEL_GENERATED = "off";
      const result = producibleFromAllowed(["image", "carousel", "reel"]);
      // A proteção de fallback pode devolver o original se filtrar tudo, mas
      // reel nunca é filtrado → array tem pelo menos "reel".
      expect(result).toContain("reel");
    });

    it("plano starter (só image) com radar ON → image permanece (lane tweet-print)", () => {
      // RADAR_AUTOPILOT padrão ON (não setado)
      const result = producibleFromAllowed(["image"]);
      expect(result).toEqual(["image"]);
    });

    it("FORMAT_PRODUCIBLE_FILTER=off → filtro desativado, retorna allowed intacto mesmo com radar off", () => {
      process.env.FORMAT_PRODUCIBLE_FILTER = "off";
      process.env.RADAR_AUTOPILOT = "off";
      const result = producibleFromAllowed(["image", "carousel", "reel"]);
      expect(result).toEqual(["image", "carousel", "reel"]);
    });

    it("proteção: nunca devolve [] (retorna original quando filtraria tudo)", () => {
      // Cenário hipotético: starter com todos os kill-switches off. Mas
      // producibleFromAllowed retorna o original quando o filtro zeraria tudo.
      process.env.RADAR_AUTOPILOT = "off";
      // starter só tem image; image com radar off seria removida → retorna original
      const result = producibleFromAllowed(["image"]);
      // Pode retornar ["image"] (fallback) OU vazio dependendo da proteção —
      // a invariante é: não vazio.
      expect(result.length).toBeGreaterThan(0);
    });

    // ── Integração pickNextFormat com effectiveAllowed ────────────────────────

    it("M-192: com RADAR_AUTOPILOT=off + CAROUSEL_GENERATED=off, rodízio nunca devolve 'carousel'", () => {
      process.env.RADAR_AUTOPILOT = "off";
      // CAROUSEL_GENERATED não setado = off
      const allowed = ["image", "carousel", "reel"] as const;
      const effectiveAllowed = producibleFromAllowed([...allowed]);
      const seq: string[] = [];
      const produced = (f: string) => (f === "video" ? "reel" : f);
      for (let i = 0; i < 9; i++) {
        const f = pickNextFormat(seq, [...allowed], effectiveAllowed);
        seq.push(produced(f));
      }
      expect(seq).not.toContain("carousel");
      // reel deve aparecer (tem lane radar e video-task)
      expect(seq).toContain("reel");
    });

    it("M-192: com CAROUSEL_GENERATED=on, carousel volta ao rodízio", () => {
      process.env.CAROUSEL_GENERATED = "on";
      process.env.RADAR_AUTOPILOT = "off"; // elimina a contribuição do radar pra testar só o gerado
      const allowed = ["image", "carousel", "reel"] as const;
      const effectiveAllowed = producibleFromAllowed([...allowed]);
      expect(effectiveAllowed).toContain("carousel");
      // O rodízio pode então sortear carousel
      const seq: string[] = [];
      const produced = (f: string) => (f === "video" ? "reel" : f);
      for (let i = 0; i < 9; i++) {
        seq.push(produced(pickNextFormat(seq, [...allowed], effectiveAllowed)));
      }
      expect(seq).toContain("carousel");
    });

    it("M-192: escada de plano prevalece — carousel fora do plano não entra mesmo com CAROUSEL_GENERATED=on", () => {
      process.env.CAROUSEL_GENERATED = "on";
      // plano starter → só image
      const allowed = ["image"] as const;
      const effectiveAllowed = producibleFromAllowed([...allowed]);
      // producibleFromAllowed não pode adicionar carousel se não estava em allowed
      expect(effectiveAllowed).not.toContain("carousel");
      const f = pickNextFormat([], [...allowed], effectiveAllowed);
      expect(f).toBe("image");
    });
  });
});

// M-192 (2ª volta) — CAPACIDADE NÃO BASTA, PRECISA DE SUPRIMENTO.
// A 1ª versão do filtro só perguntava "existe lane?", e com RADAR_AUTOPILOT
// ligado (default) TODO formato passava — o filtro não filtrava nada e o bug
// que ele deveria corrigir continuava de pé. Caso real: 31/07/2026, dia inteiro
// sem post porque o rodízio sorteou formato sem candidato e o M-187 (que proíbe
// conteúdo genérico) devolveu 'none'.
describe("producibleFromAllowed — M-192: suprimento real do radar", () => {
  const TODOS = ["image", "carousel", "reel"] as const;

  beforeEach(() => {
    delete process.env.FORMAT_PRODUCIBLE_FILTER;
    delete process.env.IMAGE_GENERATED;
    delete process.env.CAROUSEL_GENERATED;
    delete process.env.RADAR_AUTOPILOT;
    // M-220 — lane tweet-print ligada, como no 31/07 (ver describe M-220).
    process.env.TWEET_PRINT_LANE = "on";
  });
  afterEach(() => {
    delete process.env.TWEET_PRINT_LANE;
    delete process.env.FORMAT_PRODUCIBLE_FILTER;
    delete process.env.IMAGE_GENERATED;
    delete process.env.CAROUSEL_GENERATED;
    delete process.env.RADAR_AUTOPILOT;
  });

  it("estado REAL de 31/07 (5 vídeos, 17 x-text, kill-switches no default) → reel e imagem entram, carrossel sai", () => {
    const r = producibleFromAllowed(TODOS, { comVideo: 5, xTextComFrase: 17 });
    expect(r).toContain("reel");
    expect(r).toContain("image");
    // carrossel gerado está off e a lane radar dele exige 2+ fotos (raro):
    // deixá-lo no sorteio é queimar 1/3 dos slots, que foi o bug.
    expect(r).not.toContain("carousel");
  });

  it("radar SEM vídeo → reel sai do rodízio (não adianta sortear o que não pode nascer)", () => {
    const r = producibleFromAllowed(TODOS, { comVideo: 0, xTextComFrase: 9 });
    expect(r).not.toContain("reel");
    expect(r).toContain("image");
  });

  it("radar SEM x-text → imagem sai do rodízio", () => {
    const r = producibleFromAllowed(TODOS, { comVideo: 3, xTextComFrase: 0 });
    expect(r).toContain("reel");
    expect(r).not.toContain("image");
  });

  it("radar vazio de tudo → devolve o original em vez de lista vazia (agenda nunca some por causa do filtro)", () => {
    const r = producibleFromAllowed(TODOS, { comVideo: 0, xTextComFrase: 0 });
    expect(r).toEqual([...TODOS]);
  });

  it("religar CAROUSEL_GENERATED traz o carrossel de volta (a mudança respeita o kill-switch do M-187)", () => {
    process.env.CAROUSEL_GENERATED = "on";
    const r = producibleFromAllowed(TODOS, { comVideo: 0, xTextComFrase: 0 });
    expect(r).toContain("carousel");
  });

  it("nunca devolve formato fora do plano (escada multi-cliente preservada)", () => {
    const soImagem = ["image"] as const;
    const r = producibleFromAllowed(soImagem, { comVideo: 99, xTextComFrase: 99 });
    expect(r.every((f) => soImagem.includes(f as never))).toBe(true);
  });

  it("sem suprimento informado → comportamento legado (assume material disponível)", () => {
    const r = producibleFromAllowed(TODOS);
    expect(r).toContain("reel");
    expect(r).toContain("image");
  });
});

// M-220 — com a lane tweet-print desligada (M-214, default), o estoque de
// x-text não abastece mais a IMAGEM: sortear 'image' gerava o post inteiro
// com LLM só pro produce-media devolver 'none'.
describe("producibleFromAllowed — M-220: x-text só conta com a lane tweet-print ligada", () => {
  const TODOS = ["image", "carousel", "reel"] as const;
  const limpa = () => {
    delete process.env.FORMAT_PRODUCIBLE_FILTER;
    delete process.env.IMAGE_GENERATED;
    delete process.env.CAROUSEL_GENERATED;
    delete process.env.RADAR_AUTOPILOT;
    delete process.env.TWEET_PRINT_LANE;
    delete process.env.PREGEN_PRODUCIBLE_CHECK;
  };
  beforeEach(limpa);
  afterEach(limpa);

  it("lane desligada (default) + 17 x-text → imagem sai, reel fica", () => {
    const r = producibleFromAllowed(TODOS, { comVideo: 5, xTextComFrase: 17 });
    expect(r).not.toContain("image");
    expect(r).toContain("reel");
  });

  it("lane desligada e sem suprimento informado → imagem também sai", () => {
    expect(producibleFromAllowed(TODOS)).not.toContain("image");
  });

  it("TWEET_PRINT_LANE=on devolve a imagem ao rodízio", () => {
    process.env.TWEET_PRINT_LANE = "on";
    const r = producibleFromAllowed(TODOS, { comVideo: 5, xTextComFrase: 17 });
    expect(r).toContain("image");
  });

  it("IMAGE_GENERATED=on mantém a imagem mesmo com a lane desligada", () => {
    process.env.IMAGE_GENERATED = "on";
    const r = producibleFromAllowed(TODOS, { comVideo: 5, xTextComFrase: 0 });
    expect(r).toContain("image");
  });

  it("PREGEN_PRODUCIBLE_CHECK=off volta à contagem antiga", () => {
    process.env.PREGEN_PRODUCIBLE_CHECK = "off";
    const r = producibleFromAllowed(TODOS, { comVideo: 5, xTextComFrase: 17 });
    expect(r).toContain("image");
  });
});
