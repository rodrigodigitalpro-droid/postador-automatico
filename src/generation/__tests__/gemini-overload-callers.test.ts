// src/generation/__tests__/gemini-overload-callers.test.ts
//
// Fase 14 (2a) — QUEM liga a tolerância a 503/sobrecarga do Gemini.
//
// Só o caminho do radar passa a opção de sobrecarga ao withModelFallback: a
// legenda queimada do tweet-reel (tweet-reel-transcript), a legenda do post
// (tweet-reel-copy), o juiz da descoberta (radar-phrase) e, desde o item 2c, a
// conferência visual do clipe (reviewRadarClip, em visual-qa). A geração de
// conteúdo dos clientes do SaaS e os juízes dela (quality-gate, juiz visual,
// reescrita de legenda, resposta a comentário) NÃO mudam: sob 503 fazem UMA
// chamada, sem espera, e o erro segue o caminho de antes.
//
// Revisão do 2a — na legenda queimada, "sem fala" dito pela reserva no lugar do
// primário sobrecarregado NÃO libera o reel: a transcrição de áudio foi medida
// no modelo primário (M-240) e o "sem fala" da reserva nunca foi medido. Desde a
// revisão do 2d, nem no lugar do primário sem cota.
//
// Fase 14 (2d) — a reserva da legenda queimada é a PRÓPRIA dela
// (GEMINI_TRANSCRIBE_FALLBACK_MODEL, default gemini-3.1-flash-lite); os outros
// chamadores seguem com a reserva geral (GEMINI_FALLBACK_MODEL). O detalhe da
// reserva nova está em tweet-reel-transcript-reserva.test.ts.
//
// SDK do Gemini mockado (padrão do judge-thinking.test): nenhuma chamada real.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import type { ClientConfig } from "../../schemas/client-config.js";
import type { GeneratedContent } from "../../schemas/generated-content.js";

const { getModelMock } = vi.hoisted(() => ({ getModelMock: vi.fn() }));

vi.mock("@google/generative-ai", () => ({
  GoogleGenerativeAI: class {
    getGenerativeModel(cfg: { model: string }) {
      return getModelMock(cfg);
    }
  },
}));

import {
  GEMINI_FALLBACK_MODEL,
  GEMINI_PRIMARY_MODEL,
  resetQuotaCircuit,
  setQuotaSleeper,
} from "../model-fallback.js";
import {
  MODELO_RESERVA_DA_LEGENDA_PADRAO,
  transcreverFalaDoClipe,
} from "../tweet-reel-transcript.js";
import {
  generateTweetReelCopy,
  generateTweetReelCopyDetailed,
} from "../tweet-reel-copy.js";
import { judgeAndPhraseBatch } from "../../intelligence/radar-phrase.js";
import {
  deveSegurarSemLegenda,
  prepareTweetReelSubtitles,
} from "../../media/tweet-reel-subtitles.js";
import { generateContent } from "../gemini-client.js";
import { scoreContentQuality } from "../quality-gate.js";
import { reviewRenderedPost } from "../visual-qa.js";
import { rewriteCaptionFromEditorNotes } from "../caption-rewrite.js";
import { generateCommentReply } from "../../engagement/comment-replier.js";

/**
 * 503 do SDK por duck typing: o GoogleGenerativeAIFetchError traz `status`
 * numérico e esta mensagem (a medida em produção).
 */
function sobrecarga(): Error {
  const err = new Error(
    "[GoogleGenerativeAI Error]: Error fetching from https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent: [503 Service Unavailable] This model is currently overloaded. Please try again later."
  ) as Error & { status: number };
  err.status = 503;
  return err;
}

/** 429 por minuto, sem errorDetails: a escada de cota espera o teto de 45 s. */
function cota(): Error {
  return new Error("[GoogleGenerativeAI Error]: [429 Too Many Requests] quota exceeded");
}

/** 429 de cota DIÁRIA (M-222): o QuotaFailure traz um quotaId "...PerDay...". */
function cotaDiaria(): Error {
  const err = new Error(
    "[GoogleGenerativeAI Error]: [429 Too Many Requests] quota exceeded"
  ) as Error & { status: number; errorDetails: unknown[] };
  err.status = 429;
  err.errorDetails = [
    {
      "@type": "type.googleapis.com/google.rpc.QuotaFailure",
      violations: [{ quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier" }],
    },
  ];
  return err;
}

/** Modelos pedidos ao SDK, na ordem das chamadas. */
let chamadas: string[] = [];
/** Esperas pedidas (o sleeper registrado não espera de verdade). */
let sleeper: ReturnType<typeof vi.fn<(ms: number) => Promise<void>>>;

/** SDK falso: `responder` decide, por modelo, o texto devolvido ou o erro lançado. */
function sdk(responder: (model: string) => string | Error): void {
  getModelMock.mockImplementation((cfg: { model: string }) => ({
    generateContent: async () => {
      chamadas.push(cfg.model);
      const r = responder(cfg.model);
      if (r instanceof Error) throw r;
      return { response: { text: () => r } };
    },
  }));
}

/**
 * O primário recusa por sobrecarga; só a reserva responde. Fase 14 (2d): a
 * legenda queimada tem reserva própria — passe-a em `reserva`.
 */
const soAReservaResponde =
  (texto: string, reserva: string = GEMINI_FALLBACK_MODEL) =>
  (model: string) =>
    model === reserva ? texto : sobrecarga();

/** Fase 14 (2d) — reserva da legenda queimada (env ausente: o default medido). */
const RESERVA_DA_LEGENDA = MODELO_RESERVA_DA_LEGENDA_PADRAO;

const ENV_ORIGINAL = { ...process.env };

beforeEach(() => {
  chamadas = [];
  getModelMock.mockReset();
  resetQuotaCircuit();
  sleeper = vi.fn(async (_ms: number) => {});
  setQuotaSleeper(sleeper);
  process.env.GEMINI_API_KEY = "chave-de-teste";
  delete process.env.GEMINI_OVERLOAD_RETRY;
  delete process.env.GEMINI_TRANSCRIBE_FALLBACK_MODEL;
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
});

afterEach(() => {
  setQuotaSleeper(null);
  resetQuotaCircuit();
  process.env = { ...ENV_ORIGINAL };
  vi.restoreAllMocks();
});

describe("fase 14 (2a) — o caminho do radar tolera 503 do Gemini", () => {
  // Mesmo default do tweet-reel-transcript (override de transcrição do W-41).
  const TRANSCRIBE_MODEL = process.env.GEMINI_TRANSCRIBE_MODEL ?? "gemini-2.5-flash";
  const AUDIO = Buffer.from("fLaC-fake");
  const LEGENDAS = JSON.stringify({
    segments: [{ start: "00:00", end: "00:02", text: "Isso é incrível" }],
  });
  const COPY = JSON.stringify({
    caption:
      "A OpenAI acabou de liberar o Sora de graça.\nSem lista de espera e sem assinatura.\nVocê vai testar?",
    hashtags: ["sora", "openai"],
  });
  const VEREDITO = JSON.stringify({
    items: [{ i: 1, relevant: true, phrase: "O Sora agora é de graça", note: "" }],
  });
  const TWEET = {
    tweetText: "OpenAI just made Sora free for everyone. No waitlist, no subscription.",
    phrase: "O Sora agora é de graça",
    author: "@OpenAI",
    niche: "inteligência artificial",
  };
  const CANDIDATO = [{ sourcePlatform: "x", title: "Sora is now free", author: "@openai" }];

  it("legenda queimada: primário 503 → reserva DA LEGENDA na hora → legendas (antes: reel sem legenda)", async () => {
    sdk(soAReservaResponde(LEGENDAS, RESERVA_DA_LEGENDA));
    const r = await transcreverFalaDoClipe(AUDIO, "audio/flac");
    expect(r).toEqual({
      kind: "legendas",
      segments: [{ start: 0, end: 2, text: "Isso é incrível" }],
    });
    expect(chamadas).toEqual([TRANSCRIBE_MODEL, RESERVA_DA_LEGENDA]);
    expect(sleeper).not.toHaveBeenCalled();
  });

  it("legenda do post: primário 503 → reserva na hora → copy específica (antes: legenda determinística)", async () => {
    sdk(soAReservaResponde(COPY));
    const r = await generateTweetReelCopyDetailed(TWEET);
    expect(r.motivo).toBeNull();
    expect(r.copy?.caption).toContain("Sora de graça");
    expect(chamadas).toEqual([GEMINI_PRIMARY_MODEL, GEMINI_FALLBACK_MODEL]);
    expect(sleeper).not.toHaveBeenCalled();
  });

  it("juiz da descoberta: primário 503 → reserva na hora → veredito (antes: varredura sem juiz)", async () => {
    sdk(soAReservaResponde(VEREDITO));
    const out = await judgeAndPhraseBatch(CANDIDATO);
    // Desde o item 1d (merge das Etapas 1 e 2) o veredito traz classe, nota e
    // `judged`; o juiz de antes (sem descobertaDoDono) deixa classe e nota vazias.
    expect(out).toEqual([
      {
        relevant: true,
        phrase: "O Sora agora é de graça",
        note: null,
        judgeClass: null,
        judgeScore: null,
        judged: true,
      },
    ]);
    expect(chamadas).toEqual([GEMINI_PRIMARY_MODEL, GEMINI_FALLBACK_MODEL]);
    expect(sleeper).not.toHaveBeenCalled();
  });

  it("os dois modelos recusando: espera 15 s e 45 s, 4 tentativas, e só então desiste", async () => {
    sdk(() => sobrecarga());
    const r = await generateTweetReelCopyDetailed(TWEET);
    expect(r.copy).toBeNull();
    expect(r.motivo).toBe("erro-api");
    expect(chamadas).toEqual([
      GEMINI_PRIMARY_MODEL,
      GEMINI_FALLBACK_MODEL,
      GEMINI_PRIMARY_MODEL,
      GEMINI_FALLBACK_MODEL,
    ]);
    expect(sleeper.mock.calls.map(([ms]) => ms)).toEqual([15_000, 45_000]);
  });

  it("os dois modelos recusando: a legenda queimada vira 'falhou' com o motivo (a montagem segura o reel)", async () => {
    sdk(() => sobrecarga());
    const r = await transcreverFalaDoClipe(AUDIO, "audio/flac");
    expect(r.kind).toBe("falhou");
    if (r.kind === "falhou") {
      expect(r.motivo).toContain(RESERVA_DA_LEGENDA);
      expect(r.motivo).toContain("503");
    }
    expect(chamadas).toEqual([
      TRANSCRIBE_MODEL,
      RESERVA_DA_LEGENDA,
      TRANSCRIBE_MODEL,
      RESERVA_DA_LEGENDA,
    ]);
  });

  it("os dois modelos recusando: o juiz continua LANÇANDO (o chamador trata)", async () => {
    sdk(() => sobrecarga());
    await expect(judgeAndPhraseBatch(CANDIDATO)).rejects.toThrow(/overloaded/);
    expect(chamadas).toHaveLength(4);
  });

  // ── Revisão do 2a — "sem fala" dito pela reserva não libera o reel ────────
  // O "sem fala" da reserva nunca foi medido (o M-240 e o 2d mediram a
  // sincronia, em clipes com fala). Com a tolerância, a reserva responde na
  // hora a cada 503 do primário; se ela disser "sem fala" para um clipe com
  // fala em inglês, o reel iria ao ar sem legenda. Antes do 2a esse mesmo 503
  // dava "falhou" e o reel ficava segurado. Revisão do 2d: vale também quando
  // a reserva responde por COTA do primário.
  describe("legenda queimada: 'sem fala' só vale vindo do modelo medido", () => {
    const SEM_FALA = JSON.stringify({ segments: [] });
    const esperas = () => sleeper.mock.calls.map(([ms]) => ms);
    /** A montagem de verdade (2 tentativas do M-240), só sem ffmpeg e sem pausa. */
    const legendaDaMontagem = () =>
      prepareTweetReelSubtitles({
        videoPath: "/tmp/clipe.mp4",
        maxSeconds: 300,
        jobId: "revisao-2a",
        extrair: async () => AUDIO,
        dormir: async () => {},
      });
    /** O primário (qualquer modelo que não seja a reserva) recusa as N primeiras chamadas. */
    const primarioRecusa = (vezes: number, depois: string) => {
      let faltam = vezes;
      return (model: string) => {
        if (model === RESERVA_DA_LEGENDA) return SEM_FALA;
        return faltam-- > 0 ? sobrecarga() : depois;
      };
    };

    it("primário 503 → a reserva diz 'sem fala' → 'falhou', com o motivo", async () => {
      sdk(soAReservaResponde(SEM_FALA, RESERVA_DA_LEGENDA));
      const r = await transcreverFalaDoClipe(AUDIO, "audio/flac");
      expect(r.kind).toBe("falhou");
      if (r.kind === "falhou") {
        expect(r.motivo).toContain(RESERVA_DA_LEGENDA);
        expect(r.motivo).toContain("sem fala");
        expect(r.motivo).toContain("sobrecarga");
      }
      expect(chamadas).toEqual([TRANSCRIBE_MODEL, RESERVA_DA_LEGENDA]);
    });

    it("montagem: primário sobrecarregado nas 2 tentativas → reel SEGURADO, e a 2ª tentativa começa no primário", async () => {
      sdk(soAReservaResponde(SEM_FALA, RESERVA_DA_LEGENDA));
      const veredito = await legendaDaMontagem();
      expect(veredito.kind).toBe("falhou");
      expect(deveSegurarSemLegenda(veredito, true)).toBe(true);
      // Se o disjuntor curto desviasse a 2ª tentativa direto para a reserva, o
      // "sem fala" dela passaria sem o primário ter sido consultado.
      expect(chamadas).toEqual([
        TRANSCRIBE_MODEL,
        RESERVA_DA_LEGENDA,
        TRANSCRIBE_MODEL,
        RESERVA_DA_LEGENDA,
      ]);
    });

    it("montagem: o primário volta na 2ª tentativa e confirma 'sem fala' → o reel segue sem legenda (clipe só com música)", async () => {
      sdk(primarioRecusa(1, SEM_FALA));
      const veredito = await legendaDaMontagem();
      expect(veredito).toEqual({ kind: "sem-fala" });
      expect(deveSegurarSemLegenda(veredito, true)).toBe(false);
      expect(chamadas).toEqual([TRANSCRIBE_MODEL, RESERVA_DA_LEGENDA, TRANSCRIBE_MODEL]);
    });

    it("montagem: o primário volta na 2ª tentativa e ACHA fala → legendas (a reserva tinha errado o 'sem fala')", async () => {
      sdk(primarioRecusa(1, LEGENDAS));
      const veredito = await legendaDaMontagem();
      expect(veredito.kind).toBe("legendas");
      expect(chamadas).toEqual([TRANSCRIBE_MODEL, RESERVA_DA_LEGENDA, TRANSCRIBE_MODEL]);
    });

    it("disjuntor marcado por OUTRA chamada do processo (legenda do post) não desvia a transcrição", async () => {
      sdk(soAReservaResponde(COPY));
      await generateTweetReelCopyDetailed(TWEET); // primário 503 → marca o disjuntor curto
      chamadas = [];

      // O primário voltou. A reserva, se fosse consultada primeiro, diria "sem
      // fala" — e, sem recusa do primário nesta chamada, a resposta passaria.
      sdk((model) => (model === RESERVA_DA_LEGENDA ? SEM_FALA : LEGENDAS));
      const r = await transcreverFalaDoClipe(AUDIO, "audio/flac");
      expect(r.kind).toBe("legendas");
      expect(chamadas).toEqual([TRANSCRIBE_MODEL]);
    });

    it("'sem fala' do PRIMÁRIO vale, mesmo depois de a escada passar pela reserva", async () => {
      // Primário 503 → reserva 503 → 15 s → o primário responde "sem fala".
      let recusas = 1;
      sdk((model) => {
        if (model === RESERVA_DA_LEGENDA) return sobrecarga();
        return recusas-- > 0 ? sobrecarga() : SEM_FALA;
      });
      expect(await transcreverFalaDoClipe(AUDIO, "audio/flac")).toEqual({ kind: "sem-fala" });
      expect(chamadas).toEqual([TRANSCRIBE_MODEL, RESERVA_DA_LEGENDA, TRANSCRIBE_MODEL]);
      expect(esperas()).toEqual([15_000]);
    });

    // Revisão do 2d — a regra vale também quando quem tirou o primário foi a
    // COTA: com a reserva da legenda em pool próprio (2d), ela responde nesse
    // caminho, e o "sem fala" dela continua sem medida.
    it("reserva alcançada por COTA: o 'sem fala' dela também não vale (revisão do 2d)", async () => {
      sdk((model) => (model === RESERVA_DA_LEGENDA ? SEM_FALA : cota()));
      const r = await transcreverFalaDoClipe(AUDIO, "audio/flac");
      expect(r.kind).toBe("falhou");
      if (r.kind === "falhou") {
        expect(r.motivo).toContain(RESERVA_DA_LEGENDA);
        expect(r.motivo).toContain("sem cota");
      }
      expect(chamadas).toEqual([TRANSCRIBE_MODEL, TRANSCRIBE_MODEL, RESERVA_DA_LEGENDA]);
      expect(esperas()).toEqual([45_000]);
    });

    it("primário sem cota hoje + reserva com um soluço de sobrecarga: o 'sem fala' da reserva também não vale (revisão do 2d)", async () => {
      let recusasDaReserva = 1;
      sdk((model) => {
        if (model !== RESERVA_DA_LEGENDA) return cotaDiaria();
        return recusasDaReserva-- > 0 ? sobrecarga() : SEM_FALA;
      });
      expect((await transcreverFalaDoClipe(AUDIO, "audio/flac")).kind).toBe("falhou");
      expect(chamadas).toEqual([
        TRANSCRIBE_MODEL,
        RESERVA_DA_LEGENDA,
        RESERVA_DA_LEGENDA,
      ]);
      expect(esperas()).toEqual([15_000]);
    });

    it("montagem com o primário sem cota o dia todo: a reserva diz 'sem fala' nas 2 tentativas → reel SEGURADO e o candidato volta à fila (revisão do 2d)", async () => {
      sdk((model) => (model === RESERVA_DA_LEGENDA ? SEM_FALA : cotaDiaria()));
      const veredito = await legendaDaMontagem();
      expect(veredito.kind).toBe("falhou");
      expect(deveSegurarSemLegenda(veredito, true)).toBe(true);
      // Sem `causa`: falha passageira (o primário volta a ter cota amanhã).
      expect(veredito.kind === "falhou" && veredito.causa).toBeFalsy();
      // A 2ª tentativa vai direto à reserva: o primário está no disjuntor do M-222.
      expect(chamadas).toEqual([TRANSCRIBE_MODEL, RESERVA_DA_LEGENDA, RESERVA_DA_LEGENDA]);
    });

    it("cota e DEPOIS sobrecarga no primário: o 'sem fala' da reserva não vale", async () => {
      // 429 → 45 s → 503 no retry do primário → reserva na hora → "sem fala".
      let chamadasAoPrimario = 0;
      sdk((model) => {
        if (model === RESERVA_DA_LEGENDA) return SEM_FALA;
        return chamadasAoPrimario++ === 0 ? cota() : sobrecarga();
      });
      expect((await transcreverFalaDoClipe(AUDIO, "audio/flac")).kind).toBe("falhou");
      expect(chamadas).toEqual([TRANSCRIBE_MODEL, TRANSCRIBE_MODEL, RESERVA_DA_LEGENDA]);
      expect(esperas()).toEqual([45_000]);
    });
  });

  describe("GEMINI_OVERLOAD_RETRY=off → comportamento de antes (1 chamada, sem espera)", () => {
    beforeEach(() => {
      process.env.GEMINI_OVERLOAD_RETRY = "off";
      sdk(soAReservaResponde("nunca chega aqui"));
    });

    it("legenda queimada → 'falhou' na 1ª recusa", async () => {
      const r = await transcreverFalaDoClipe(AUDIO, "audio/flac");
      expect(r.kind).toBe("falhou");
      expect(chamadas).toEqual([TRANSCRIBE_MODEL]);
      expect(sleeper).not.toHaveBeenCalled();
    });

    it("legenda do post → null (cai na determinística) na 1ª recusa", async () => {
      expect(await generateTweetReelCopy(TWEET)).toBeNull();
      expect(chamadas).toEqual([GEMINI_PRIMARY_MODEL]);
      expect(sleeper).not.toHaveBeenCalled();
    });

    it("juiz da descoberta → lança na 1ª recusa", async () => {
      await expect(judgeAndPhraseBatch(CANDIDATO)).rejects.toThrow(/overloaded/);
      expect(chamadas).toEqual([GEMINI_PRIMARY_MODEL]);
      expect(sleeper).not.toHaveBeenCalled();
    });
  });
});

describe("fase 14 (2a) — geração de clientes NÃO muda sob 503", () => {
  // Conta de CLIENTE do SaaS (nada de radar/tweet-reel).
  const CLIENTE: ClientConfig = {
    clientId: "cliente-de-teste",
    nicho: "fitness",
    tom: "inspirador",
    idioma: "pt-BR",
    frequencia: 3,
    modoAgendamento: "manual",
    instagram: { pageId: "123", accessTokenEnvVar: "TEST_TOKEN" },
  };
  const CONTEUDO = {
    format: "image",
    script: "Três ferramentas gratuitas de IA para quem produz conteúdo.",
    caption:
      "Três ferramentas gratuitas de IA que resolvem o dia a dia. Me conta qual você vai testar.",
    hashtags: ["#ia"],
  } as GeneratedContent;

  // A reserva responderia — mas, sem a opção, ninguém chega a perguntar a ela.
  beforeEach(() => sdk(soAReservaResponde("{}")));

  const umaChamadaSemEspera = () => {
    expect(chamadas).toHaveLength(1);
    expect(chamadas[0]).not.toBe(GEMINI_FALLBACK_MODEL);
    expect(sleeper).not.toHaveBeenCalled();
  };

  it("post do cliente (generateContent): o 503 sobe na 1ª chamada, como antes", async () => {
    await expect(generateContent(CLIENTE)).rejects.toThrow(/overloaded/);
    expect(chamadas).toEqual([GEMINI_PRIMARY_MODEL]);
    umaChamadaSemEspera();
  });

  it("juiz de qualidade (quality-gate): 1 chamada → null (revisão humana)", async () => {
    expect(await scoreContentQuality(CONTEUDO, "tecnologia")).toBeNull();
    umaChamadaSemEspera();
  });

  it("juiz visual do post (visual-qa): 1 chamada → null", async () => {
    expect(
      await reviewRenderedPost({
        images: [Buffer.from("png-fake")],
        caption: "Legenda com CTA único.",
        format: "carousel",
        niche: "IA",
      })
    ).toBeNull();
    umaChamadaSemEspera();
  });

  it("reescrita de legenda: 1 chamada → null (mantém a original)", async () => {
    expect(
      await rewriteCaptionFromEditorNotes({
        caption: CONTEUDO.caption,
        critique: "Deixe o gancho mais forte.",
        niche: "tecnologia",
      })
    ).toBeNull();
    umaChamadaSemEspera();
  });

  it("resposta a comentário: 1 chamada → 'unavailable' (fica para o próximo ciclo)", async () => {
    expect(
      await generateCommentReply({
        comment: { id: "c1", text: "Adorei!", username: "fa", timestamp: null },
        postCaption: "legenda",
        niche: "tecnologia",
      })
    ).toEqual({ kind: "unavailable" });
    umaChamadaSemEspera();
  });
});

// ── Guarda estática: a opção não vaza para fora do radar ─────────────────────
// Lê os arquivos como texto (padrão do env-example-contract): quem passar a
// opção de sobrecarga fora desta lista quebra aqui e precisa justificar.
//
// Fase 14 (2c) — o visual-qa.ts entrou na lista por causa da conferência visual
// do clipe do radar (reviewRadarClip), e SÓ por ela: dentro do arquivo a opção
// aparece uma vez, no ramo do radar, e o juiz dos posts de clientes
// (reviewRenderedPost / reviewRenderedReel) continua sem ela — o teste "juiz
// visual do post" acima e o visual-qa-radar-clip.test.ts travam os dois lados.
describe("fase 14 (2a) — só o caminho do radar liga a tolerância a sobrecarga", () => {
  const RAIZ = process.cwd();

  function arquivosTs(dir: string): string[] {
    const out: string[] = [];
    for (const nome of readdirSync(dir)) {
      if (nome === "node_modules" || nome === "__tests__") continue;
      const caminho = join(dir, nome);
      if (statSync(caminho).isDirectory()) out.push(...arquivosTs(caminho));
      else if (nome.endsWith(".ts") && !nome.endsWith(".test.ts")) out.push(caminho);
    }
    return out;
  }

  /** Remove linhas que são só comentário (// ... ou * ... de bloco JSDoc). */
  const semComentarios = (src: string) =>
    src
      .split("\n")
      .filter((linha) => !/^\s*(\/\/|\/\*|\*)/.test(linha))
      .join("\n");

  it("lista fechada de arquivos que passam { overload: true }", () => {
    const ligam = ["src", "trigger"]
      .flatMap((dir) => arquivosTs(join(RAIZ, dir)))
      .filter((arquivo) =>
        /\boverload\s*:\s*true\b/.test(semComentarios(readFileSync(arquivo, "utf8")))
      )
      .map((arquivo) => relative(RAIZ, arquivo).replace(/\\/g, "/"))
      .sort();
    expect(
      ligam,
      "só o caminho do radar tolera 503; geração de clientes segue propagando o erro na hora"
    ).toEqual([
      "src/generation/tweet-reel-copy.ts",
      "src/generation/tweet-reel-transcript.ts",
      "src/generation/visual-qa.ts",
      "src/intelligence/radar-phrase.ts",
    ]);
  });
});
