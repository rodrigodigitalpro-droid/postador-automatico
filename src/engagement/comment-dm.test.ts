import { describe, it, expect } from "vitest";
import {
  matchesKeyword,
  buildDmMessage,
  buildDmFunnelLine,
  appendDmFunnelToCaption,
  resolveDmFunnel,
  DEFAULT_DM_KEYWORD,
} from "./comment-dm.js";

describe("matchesKeyword", () => {
  it("casa a keyword exata (default LINK)", () => {
    expect(matchesKeyword("LINK", DEFAULT_DM_KEYWORD)).toBe(true);
    expect(matchesKeyword("link", DEFAULT_DM_KEYWORD)).toBe(true);
  });

  it("ignora caixa e pontuação", () => {
    expect(matchesKeyword("Link!", "LINK")).toBe(true);
    expect(matchesKeyword("LINK.", "LINK")).toBe(true);
    expect(matchesKeyword("quero o LINK, por favor", "LINK")).toBe(true);
  });

  it("ignora acentos na comparação", () => {
    // keyword sem acento casa comentário acentuado e vice-versa.
    expect(matchesKeyword("línk", "LINK")).toBe(true);
    expect(matchesKeyword("QUERO", "quéro")).toBe(true);
  });

  it("casa keyword como PALAVRA ISOLADA no meio de uma frase", () => {
    expect(matchesKeyword("me manda o link aí então", "LINK")).toBe(true);
    expect(matchesKeyword("LINK por favor", "link")).toBe(true);
  });

  it("NÃO casa substring (linkedin ≠ link)", () => {
    expect(matchesKeyword("segue meu linkedin", "LINK")).toBe(false);
    expect(matchesKeyword("hyperlinkado", "LINK")).toBe(false);
  });

  it("comentário sem a keyword → false", () => {
    expect(matchesKeyword("adorei o post!", "LINK")).toBe(false);
    expect(matchesKeyword("quero saber mais", "LINK")).toBe(false);
  });

  it("comentário/keyword vazios → false", () => {
    expect(matchesKeyword("", "LINK")).toBe(false);
    expect(matchesKeyword("   ", "LINK")).toBe(false);
    expect(matchesKeyword(null, "LINK")).toBe(false);
    expect(matchesKeyword("LINK", "")).toBe(false);
    expect(matchesKeyword("LINK", undefined)).toBe(true); // usa default LINK
  });

  it("keyword customizada de uma palavra", () => {
    expect(matchesKeyword("EU QUERO", "QUERO")).toBe(true);
    expect(matchesKeyword("quero mesmo", "QUERO")).toBe(true);
    expect(matchesKeyword("querendo", "QUERO")).toBe(false);
  });
});

describe("buildDmMessage", () => {
  it("monta a mensagem do direct com o link (formato do contrato)", () => {
    const url = "https://app.exemplo.com/r/abc123";
    expect(buildDmMessage(url)).toBe(
      `Aqui está o link que você pediu 👉 ${url}\n\nQualquer dúvida me chama por aqui!`
    );
  });
});

describe("buildDmFunnelLine", () => {
  it("formato EXATO do contrato com a keyword default", () => {
    expect(buildDmFunnelLine()).toBe(
      '\n\n💬 Comenta "LINK" que eu te mando o link no direct.'
    );
  });

  it("respeita keyword customizada", () => {
    expect(buildDmFunnelLine("QUERO")).toBe(
      '\n\n💬 Comenta "QUERO" que eu te mando o link no direct.'
    );
  });
});

describe("appendDmFunnelToCaption", () => {
  it("appenda a linha de convite à legenda", () => {
    const out = appendDmFunnelToCaption("Minha legenda", "LINK");
    expect(out).toBe(
      'Minha legenda\n\n💬 Comenta "LINK" que eu te mando o link no direct.'
    );
  });

  it("legenda null/undefined → começa do vazio", () => {
    expect(appendDmFunnelToCaption(null, "LINK")).toBe(
      '\n\n💬 Comenta "LINK" que eu te mando o link no direct.'
    );
    expect(appendDmFunnelToCaption(undefined, "LINK")).toBe(
      '\n\n💬 Comenta "LINK" que eu te mando o link no direct.'
    );
  });

  it("idempotente: não appenda de novo se a linha já está lá (regeneração)", () => {
    const once = appendDmFunnelToCaption("Base", "LINK");
    const twice = appendDmFunnelToCaption(once, "LINK");
    expect(twice).toBe(once);
  });
});

describe("resolveDmFunnel (decisão do append no enqueue — M-114)", () => {
  const LINE = '\n\n💬 Comenta "LINK" que eu te mando o link no direct.';

  it("conta LIGADA + trackedUrl real → appenda linha + keyword LINK", () => {
    const out = resolveDmFunnel({
      caption: "Legenda base",
      commentDmEnabled: true,
      trackedUrl: "https://app.exemplo.com/r/abc",
    });
    expect(out.dmKeyword).toBe("LINK");
    expect(out.caption).toBe(`Legenda base${LINE}`);
  });

  it("conta DESLIGADA → legenda INTACTA, keyword null (mesmo com trackedUrl)", () => {
    const out = resolveDmFunnel({
      caption: "Legenda base",
      commentDmEnabled: false,
      trackedUrl: "https://app.exemplo.com/r/abc",
    });
    expect(out.dmKeyword).toBeNull();
    expect(out.caption).toBe("Legenda base");
  });

  it("SEM trackedUrl → legenda INTACTA, keyword null (mesmo com conta ligada)", () => {
    for (const trackedUrl of [null, undefined, ""]) {
      const out = resolveDmFunnel({
        caption: "Legenda base",
        commentDmEnabled: true,
        trackedUrl,
      });
      expect(out.dmKeyword).toBeNull();
      expect(out.caption).toBe("Legenda base");
    }
  });

  it("desligada E sem trackedUrl → intacta", () => {
    const out = resolveDmFunnel({
      caption: "X",
      commentDmEnabled: false,
      trackedUrl: null,
    });
    expect(out.dmKeyword).toBeNull();
    expect(out.caption).toBe("X");
  });
});
