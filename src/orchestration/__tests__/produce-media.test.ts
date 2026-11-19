import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  produceMedia,
  generatedFormatBlockedReason,
  type ProduceMediaTasks,
} from "../produce-media.js";
import type { GeneratedContent } from "../../schemas/generated-content.js";
import type { ClientConfig } from "../../schemas/client-config.js";

const baseConfig = {
  clientId: "test-client",
  nicho: "saude",
  tom: "casual",
  idioma: "pt-BR",
  frequencia: 3,
  modoAgendamento: "manual",
  instagram: { pageId: "ig-123", accessTokenEnvVar: "INSTAGRAM_TOKEN_TEST" },
} as unknown as ClientConfig;

function makeTasks(overrides: Partial<ProduceMediaTasks> = {}): ProduceMediaTasks {
  return {
    imageTask: vi.fn<ProduceMediaTasks["imageTask"]>(async () => ({
      ok: true,
      output: { url: "https://r2.example.com/img.png" },
    })),
    carouselTask: vi.fn<ProduceMediaTasks["carouselTask"]>(async () => ({
      ok: true,
      output: { urls: ["https://r2.example.com/1.png", "https://r2.example.com/2.png"] },
    })),
    videoTask: vi.fn<ProduceMediaTasks["videoTask"]>(async () => ({
      ok: true,
      output: { url: "https://r2.example.com/vid.mp4", durationMs: 30000 },
    })),
    ...overrides,
  };
}

describe("produceMedia", () => {
  // M-187 — SEM MATERIAL REAL, NÃO PRODUZ. O default do motor agora é NÃO
  // gerar visual inventado (carrossel tipográfico, imagem do zero, fallback
  // reel→imagem). Os caminhos legados continuam no código atrás de
  // kill-switches, e os testes abaixo os exercitam LIGANDO os switches — a
  // cobertura do caminho legado é preservada de propósito (se um dia for
  // preciso reabrir, sabemos que ainda funciona). Os testes do comportamento
  // DEFAULT (retornar 'none') estão no bloco "M-187" no fim do arquivo.
  const M187_ENVS = [
    "CAROUSEL_GENERATED",
    "IMAGE_GENERATED",
    "REEL_IMAGE_FALLBACK",
  ] as const;
  const m187Prev: Record<string, string | undefined> = {};
  beforeEach(() => {
    for (const k of M187_ENVS) {
      m187Prev[k] = process.env[k];
      process.env[k] = "on";
    }
  });
  afterEach(() => {
    for (const k of M187_ENVS) {
      if (m187Prev[k] === undefined) delete process.env[k];
      else process.env[k] = m187Prev[k];
    }
  });

  it("image → { format: 'image', mediaUrl } e chama só imageTask", async () => {
    const tasks = makeTasks();
    const content: GeneratedContent = {
      format: "image",
      script: "texto",
      caption: "cap",
      hashtags: ["h1", "h2", "h3", "h4", "h5"],
    };

    const result = await produceMedia(content, baseConfig, baseConfig, tasks);

    expect(result).toEqual({
      format: "image",
      mediaUrl: "https://r2.example.com/img.png",
    });
    expect(tasks.imageTask).toHaveBeenCalledTimes(1);
    expect(tasks.carouselTask).toHaveBeenCalledTimes(0);
    expect(tasks.videoTask).toHaveBeenCalledTimes(0);
  });

  it("carousel → { format: 'carousel', mediaUrls, slides }", async () => {
    const tasks = makeTasks();
    const content: GeneratedContent = {
      format: "carousel",
      slides: ["s1", "s2"],
      caption: "cap",
      hashtags: ["h1", "h2", "h3", "h4", "h5"],
    };

    const result = await produceMedia(content, baseConfig, baseConfig, tasks);

    expect(result).toEqual({
      format: "carousel",
      mediaUrls: ["https://r2.example.com/1.png", "https://r2.example.com/2.png"],
      slides: ["s1", "s2"],
      // M-166 — sem reescrita do Editor Visual no caminho feliz.
      revisedCaption: null,
    });
    expect(tasks.carouselTask).toHaveBeenCalledWith(
      expect.objectContaining({ slides: ["s1", "s2"], clientConfig: baseConfig })
    );
  });

  it("M-179 — carrossel FORÇA o template 'typographic' (padrão único, zero foto), ignorando a escolha da IA", async () => {
    const tasks = makeTasks();
    const content: GeneratedContent = {
      format: "carousel",
      template: "thread", // a IA pediu thread…
      slides: ["t1", "t2"],
      caption: "cap",
      hashtags: ["h1", "h2", "h3", "h4", "h5"],
    };

    await produceMedia(content, baseConfig, baseConfig, tasks);

    // …mas o motor força "typographic" (tweet em slides, identidade Nebula, sem foto).
    expect(tasks.carouselTask).toHaveBeenCalledWith(
      expect.objectContaining({ template: "typographic", slides: ["t1", "t2"] })
    );
  });

  it("M-179 — no fluxo TIPOGRÁFICO não viajam slideQueries/slideDomains/imageQuery (sem foto)", async () => {
    const tasks = makeTasks();
    const content: GeneratedContent = {
      format: "carousel",
      slides: ["capa", "Canva::edita", "Notion::organiza", "CTA"],
      caption: "cap",
      hashtags: ["h1", "h2", "h3", "h4", "h5"],
      // a IA ainda pode ter emitido campos de imagem (schema opcional)…
      imageQuery: "ai workspace laptop",
      slideDomains: ["", "canva.com", "notion.so", ""],
      slideQueries: ["ai workspace", "canva ui", "notion ui", ""],
    };

    await produceMedia(content, baseConfig, baseConfig, tasks);

    // …mas o carrossel tipográfico ignora TODOS os campos de imagem.
    const call = (tasks.carouselTask as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(call.template).toBe("typographic");
    expect(call.imageQuery).toBeUndefined();
    expect(call.slideDomains).toBeUndefined();
    expect(call.slideQueries).toBeUndefined();
  });

  it("M-179 — env CAROUSEL_TEMPLATE=dramatic reativa o caminho LEGADO com foto (campos de imagem voltam)", async () => {
    const prev = process.env.CAROUSEL_TEMPLATE;
    process.env.CAROUSEL_TEMPLATE = "dramatic";
    try {
      const tasks = makeTasks();
      const content: GeneratedContent = {
        format: "carousel",
        slides: ["capa", "Canva::edita", "CTA"],
        caption: "cap",
        hashtags: ["h1", "h2", "h3", "h4", "h5"],
        imageQuery: "ai workspace laptop",
        slideDomains: ["", "canva.com", ""],
        slideQueries: ["ai workspace", "canva ui", ""],
      };

      await produceMedia(content, baseConfig, baseConfig, tasks);

      const call = (tasks.carouselTask as ReturnType<typeof vi.fn>).mock.calls[0][0];
      expect(call.template).toBe("dramatic");
      // no legado com foto os campos de imagem voltam a viajar (alinhados a slides)
      expect(call.imageQuery).toBe("ai workspace laptop");
      expect(call.slideDomains).toEqual(["", "canva.com", ""]);
      expect(call.slideQueries).toEqual(["ai workspace", "canva ui", ""]);
    } finally {
      if (prev === undefined) delete process.env.CAROUSEL_TEMPLATE;
      else process.env.CAROUSEL_TEMPLATE = prev;
    }
  });

  it("video → { format: 'reel', mediaUrl, durationMs } (Contract 1) e script→slides (Contract 2)", async () => {
    const tasks = makeTasks();
    const content: GeneratedContent = {
      format: "video",
      script: "Frase um. Frase dois. Frase tres.",
      caption: "cap",
      hashtags: ["h1", "h2", "h3", "h4", "h5"],
    };

    const result = await produceMedia(content, baseConfig, baseConfig, tasks);

    expect(result).toEqual({
      format: "reel",
      mediaUrl: "https://r2.example.com/vid.mp4",
      durationMs: 30000,
    });
    const call = (tasks.videoTask as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(call.slides).toEqual(["Frase um.", "Frase dois.", "Frase tres."]);
  });

  it("video M-89: remap PROPORCIONAL de brollQueries/brollDomains ao nº de cenas pós-split", async () => {
    const tasks = makeTasks();
    const content = {
      format: "video",
      script: "Frase um. Frase dois. Frase tres.", // → 3 cenas
      caption: "cap",
      hashtags: ["h1", "h2", "h3", "h4", "h5"],
      brollQueries: ["chatgpt code screen", "person editing canva"], // 2 → 3 por posição
      brollDomains: ["chatgpt.com", "canva.com", "notion.so", "extra.com"], // 4 → 3 por posição
    } as GeneratedContent;

    await produceMedia(content, baseConfig, baseConfig, tasks);

    const call = (tasks.videoTask as ReturnType<typeof vi.fn>).mock.calls[0][0];
    // remap proporcional (não truncate/pad): cena i ← fração equivalente do array origem
    expect(call.brollQueries).toEqual([
      "chatgpt code screen",
      "person editing canva",
      "person editing canva",
    ]);
    expect(call.brollDomains).toEqual(["chatgpt.com", "notion.so", "extra.com"]);
  });

  it("video M-89: contagens batem → remap é identidade (cena i ← query i)", async () => {
    const tasks = makeTasks();
    const content = {
      format: "video",
      script: "Frase um. Frase dois. Frase tres.", // → 3 cenas
      caption: "cap",
      hashtags: ["h1", "h2", "h3", "h4", "h5"],
      brollQueries: ["q chatgpt", "q canva", "q capcut"], // 3 = 3 → inalterado
      brollDomains: ["chatgpt.com", "canva.com", "capcut.com"],
    } as GeneratedContent;

    await produceMedia(content, baseConfig, baseConfig, tasks);

    const call = (tasks.videoTask as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(call.brollQueries).toEqual(["q chatgpt", "q canva", "q capcut"]);
    expect(call.brollDomains).toEqual(["chatgpt.com", "canva.com", "capcut.com"]);
  });

  it("video sem brollQueries/brollDomains → undefined (cai no nicho, comportamento atual)", async () => {
    const tasks = makeTasks();
    const content = {
      format: "video",
      script: "Uma frase só.",
      caption: "cap",
      hashtags: ["h1", "h2", "h3", "h4", "h5"],
    } as GeneratedContent;

    await produceMedia(content, baseConfig, baseConfig, tasks);

    const call = (tasks.videoTask as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(call.brollQueries).toBeUndefined();
    expect(call.brollDomains).toBeUndefined();
  });

  it("M-86: video-task falha → cai pra IMAGEM com o mesmo roteiro (não derruba o slot)", async () => {
    const tasks = makeTasks({
      videoTask: vi.fn<ProduceMediaTasks["videoTask"]>(async () => ({
        ok: false,
        error: "large-1x indisponível",
      })),
    });
    const content: GeneratedContent = {
      format: "video",
      script: "Frase um. Frase dois.",
      caption: "cap",
      hashtags: ["h1", "h2", "h3", "h4", "h5"],
    };

    const result = await produceMedia(content, baseConfig, baseConfig, tasks);

    expect(result).toEqual({
      format: "image",
      mediaUrl: "https://r2.example.com/img.png",
    });
    expect(tasks.videoTask).toHaveBeenCalledTimes(1);
    expect(tasks.imageTask).toHaveBeenCalledTimes(1);
    const imgCall = (tasks.imageTask as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(imgCall.script).toBe("Frase um. Frase dois.");
  });

  it("M-86: video falha E imagem-fallback falha → lança Error (slot realmente perdido)", async () => {
    const tasks = makeTasks({
      videoTask: vi.fn<ProduceMediaTasks["videoTask"]>(async () => ({
        ok: false,
        error: "boom-video",
      })),
      imageTask: vi.fn<ProduceMediaTasks["imageTask"]>(async () => ({
        ok: false,
        error: "boom-img",
      })),
    });
    const content: GeneratedContent = {
      format: "video",
      script: "Uma frase.",
      caption: "cap",
      hashtags: ["h1", "h2", "h3", "h4", "h5"],
    };
    // M-187 — contrato NOVO: "não havia material" é resultado legítimo
    // ('none'), não exceção. Lançar aqui acionava a escada de regeneração do
    // M-137 e o motor acabava entregando o post genérico que o fundador vetou.
    const semMaterial = await produceMedia(content, baseConfig, baseConfig, tasks);
    expect(semMaterial.format).toBe("none");
  });

  it("M-86: kill-switch REEL_IMAGE_FALLBACK=off → video falha lança sem tentar imagem", async () => {
    const prev = process.env.REEL_IMAGE_FALLBACK;
    process.env.REEL_IMAGE_FALLBACK = "off"; // M-187: agora devolve none (antes lançava)
    try {
      const tasks = makeTasks({
        videoTask: vi.fn<ProduceMediaTasks["videoTask"]>(async () => ({
          ok: false,
          error: "boom",
        })),
      });
      const content: GeneratedContent = {
        format: "video",
        script: "Uma frase.",
        caption: "cap",
        hashtags: ["h1", "h2", "h3", "h4", "h5"],
      };
      // M-187 — com o fallback desligado devolve 'none' e a imagem genérica
      // NUNCA é tentada.
      const semFallback = await produceMedia(content, baseConfig, baseConfig, tasks);
      expect(semFallback.format).toBe("none");
      expect(tasks.imageTask).toHaveBeenCalledTimes(0);
    } finally {
      if (prev === undefined) delete process.env.REEL_IMAGE_FALLBACK;
      else process.env.REEL_IMAGE_FALLBACK = prev;
    }
  });

  it("task falha (ok:false) → lança Error", async () => {
    const tasks = makeTasks({
      imageTask: vi.fn<ProduceMediaTasks["imageTask"]>(async () => ({
        ok: false,
        error: "boom",
      })),
    });
    const content: GeneratedContent = {
      format: "image",
      script: "texto",
      caption: "cap",
      hashtags: ["h1", "h2", "h3", "h4", "h5"],
    };

    await expect(
      produceMedia(content, baseConfig, baseConfig, tasks)
    ).rejects.toThrow(/image-task falhou/);
  });

  // M-126 — EDITOR-CHEFE VISUAL: a legenda desce até a task (o juiz julga o
  // post MONTADO) e o veredito sobe no ProducedMedia (o enqueue-content decide
  // status/notas com ele).
  it("M-126: carousel — caption desce pra task e visualQa reprovado sobe no resultado", async () => {
    const verdict = {
      pass: false,
      scrollStopper: 3,
      issues: [
        {
          slideIndex: 0,
          type: "imagem-incoerente" as const,
          detail: "livro físico num post sobre PDF",
          fix: "pdf document laptop screen",
        },
      ],
    };
    const tasks = makeTasks({
      carouselTask: vi.fn<ProduceMediaTasks["carouselTask"]>(async () => ({
        ok: true,
        output: { urls: ["https://r2.example.com/1.png"], visualQa: verdict },
      })),
    });
    const content: GeneratedContent = {
      format: "carousel",
      slides: ["s1", "s2"],
      caption: "PARE de ler PDF gigante — o truque tá aqui.",
      hashtags: ["h1", "h2", "h3", "h4", "h5"],
    };

    const result = await produceMedia(content, baseConfig, baseConfig, tasks);

    expect(tasks.carouselTask).toHaveBeenCalledWith(
      expect.objectContaining({
        caption: "PARE de ler PDF gigante — o truque tá aqui.",
      })
    );
    expect(result).toMatchObject({ format: "carousel", visualQa: verdict });
  });

  it("M-126: image — caption desce pra task e visualQa aprovado sobe no resultado", async () => {
    const verdict = { pass: true, scrollStopper: 8, issues: [] };
    const tasks = makeTasks({
      imageTask: vi.fn<ProduceMediaTasks["imageTask"]>(async () => ({
        ok: true,
        output: { url: "https://r2.example.com/img.png", visualQa: verdict },
      })),
    });
    const content: GeneratedContent = {
      format: "image",
      script: "texto",
      caption: "cap com CTA único",
      hashtags: ["h1", "h2", "h3", "h4", "h5"],
    };

    const result = await produceMedia(content, baseConfig, baseConfig, tasks);

    expect(tasks.imageTask).toHaveBeenCalledWith(
      expect.objectContaining({ caption: "cap com CTA único" })
    );
    expect(result).toMatchObject({ format: "image", visualQa: verdict });
  });

  it("M-126: task sem visualQa (juiz indisponível) → resultado sem veredito (fluxo intacto)", async () => {
    const tasks = makeTasks();
    const content: GeneratedContent = {
      format: "image",
      script: "texto",
      caption: "cap",
      hashtags: ["h1", "h2", "h3", "h4", "h5"],
    };
    const result = await produceMedia(content, baseConfig, baseConfig, tasks);
    expect(
      result.format === "image" ? result.visualQa : "wrong-format"
    ).toBeUndefined();
  });

  // M-127 — EDITOR-CHEFE VISUAL do REEL: a legenda desce até o video-task (o
  // juiz julga frames+roteiro+legenda MONTADOS) e o veredito sobe no
  // ProducedMedia do reel — o enqueue-content (Step 3.7) força 'pending' com
  // as notas quando reprova (applyVisualQaToPublication é agnóstico).
  it("M-127: video — caption desce pro video-task e visualQa reprovado sobe no reel", async () => {
    const verdict = {
      pass: false,
      scrollStopper: 2,
      issues: [
        {
          slideIndex: null,
          type: "reel-estatico" as const,
          detail: "frames são slides estáticos de carrossel formando vídeo",
          fix: "regravar com b-roll real em todas as cenas",
        },
      ],
    };
    const tasks = makeTasks({
      videoTask: vi.fn<ProduceMediaTasks["videoTask"]>(async () => ({
        ok: true,
        output: {
          url: "https://r2.example.com/vid.mp4",
          durationMs: 30000,
          visualQa: verdict,
        },
      })),
    });
    const content: GeneratedContent = {
      format: "video",
      script: "Frase um. Frase dois.",
      caption: "Legenda do reel com CTA único.",
      hashtags: ["h1", "h2", "h3", "h4", "h5"],
    };

    const result = await produceMedia(content, baseConfig, baseConfig, tasks);

    expect(tasks.videoTask).toHaveBeenCalledWith(
      expect.objectContaining({ caption: "Legenda do reel com CTA único." })
    );
    expect(result).toMatchObject({ format: "reel", visualQa: verdict });
  });

  it("M-127: video-task sem visualQa (juiz indisponível) → reel sem veredito (fluxo intacto)", async () => {
    const tasks = makeTasks();
    const content: GeneratedContent = {
      format: "video",
      script: "Uma frase.",
      caption: "cap",
      hashtags: ["h1", "h2", "h3", "h4", "h5"],
    };
    const result = await produceMedia(content, baseConfig, baseConfig, tasks);
    expect(
      result.format === "reel" ? result.visualQa : "wrong-format"
    ).toBeUndefined();
  });
});

// M-187 — SEM MATERIAL REAL, NÃO PRODUZ (mandato do fundador 27/07: "não
// quero mais esse modelo cru de carrosséis e reels que já se provaram
// fracassados, não repita esse tipo de criação genérica em hipótese alguma").
// Estes testes travam o DEFAULT: sem kill-switch, os 3 caminhos que inventavam
// visual devolvem 'none'. Regressão aqui = o genérico voltou.
describe("produceMedia — M-187 (default, sem kill-switch)", () => {
  const ENVS = ["CAROUSEL_GENERATED", "IMAGE_GENERATED", "REEL_IMAGE_FALLBACK"] as const;
  const prev: Record<string, string | undefined> = {};
  beforeEach(() => {
    for (const k of ENVS) { prev[k] = process.env[k]; delete process.env[k]; }
  });
  afterEach(() => {
    for (const k of ENVS) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
  });

  it("carrossel gerado do zero → none (o formato passa a ser só do radar)", async () => {
    const tasks = makeTasks();
    const content = { format: "carousel", slides: ["a", "b"], caption: "cap",
      hashtags: ["h1"] } as unknown as GeneratedContent;
    const out = await produceMedia(content, baseConfig, baseConfig, tasks);
    expect(out.format).toBe("none");
    expect(tasks.carouselTask).toHaveBeenCalledTimes(0);
  });

  it("imagem gerada do zero → none (o slot é do tweet-print do radar)", async () => {
    const tasks = makeTasks();
    const content = { format: "image", script: "t", caption: "cap",
      hashtags: ["h1"] } as unknown as GeneratedContent;
    const out = await produceMedia(content, baseConfig, baseConfig, tasks);
    expect(out.format).toBe("none");
    expect(tasks.imageTask).toHaveBeenCalledTimes(0);
  });

  it("reel que falha NÃO vira imagem genérica → none", async () => {
    const tasks = makeTasks({
      videoTask: vi.fn<ProduceMediaTasks["videoTask"]>(async () => ({
        ok: false, error: "sem b-roll real",
      })),
    });
    const content = { format: "video", script: "roteiro", caption: "cap",
      hashtags: ["h1"] } as unknown as GeneratedContent;
    const out = await produceMedia(content, baseConfig, baseConfig, tasks);
    expect(out.format).toBe("none");
    expect(tasks.imageTask).toHaveBeenCalledTimes(0);
  });

  it("texto puro do Threads segue intacto (dispensa visual por natureza)", async () => {
    const tasks = makeTasks();
    const content = { format: "text", caption: "cap",
      hashtags: ["h1"] } as unknown as GeneratedContent;
    const out = await produceMedia(content, baseConfig, baseConfig, tasks);
    expect(out.format).toBe("text");
  });
});

// M-220 — a decisão do 'none' do M-187, pura, para checar ANTES da geração.
describe("generatedFormatBlockedReason (M-220)", () => {
  it("imagem e carrossel do zero bloqueados por default, com o motivo do M-187", () => {
    expect(generatedFormatBlockedReason("image", {})).toMatch(/imagem gerada do zero.*M-187/);
    expect(generatedFormatBlockedReason("carousel", {})).toMatch(/carrossel gerado do zero.*M-187/);
  });

  it("kill-switches IMAGE_GENERATED/CAROUSEL_GENERATED=on liberam", () => {
    expect(generatedFormatBlockedReason("image", { IMAGE_GENERATED: "on" })).toBeNull();
    expect(generatedFormatBlockedReason("carousel", { CAROUSEL_GENERATED: "ON" })).toBeNull();
  });

  it("vídeo, texto e formato livre (undefined) nunca são bloqueados antes de tentar", () => {
    expect(generatedFormatBlockedReason("video", {})).toBeNull();
    expect(generatedFormatBlockedReason("text", {})).toBeNull();
    expect(generatedFormatBlockedReason(undefined, {})).toBeNull();
  });

  it("o motivo é o MESMO que o produceMedia devolve no 'none'", async () => {
    vi.stubEnv("IMAGE_GENERATED", "");
    try {
      const tasks = makeTasks();
      const res = await produceMedia(
        { format: "image", script: "x", caption: "y" } as unknown as GeneratedContent,
        baseConfig,
        baseConfig,
        tasks
      );
      expect(res).toEqual({
        format: "none",
        reason: generatedFormatBlockedReason("image", {}),
      });
      expect(tasks.imageTask).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
