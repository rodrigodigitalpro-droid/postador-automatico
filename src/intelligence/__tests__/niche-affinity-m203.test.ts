import { describe, it, expect, vi } from "vitest";

// radar-autopilot importa o client Drizzle, que LANÇA no import sem
// DATABASE_URL. Mock inerte — aqui só se exercitam funções puras.
vi.mock("../../db/client.js", () => ({ db: {} }));

import {
  nicheAffinity,
  domainSignals,
  classifyAudienceMagnet,
  AFFINITY_BRIDGE,
  AFFINITY_NICHE,
  AFFINITY_UNKNOWN,
  AFFINITY_MASS_ONLY,
} from "../viral-radar.js";
import {
  computeRelevanceScore,
  pickAutoRadarCandidate,
  pickAutoRadarPrintCandidate,
  rankAutoRadarCarouselCandidates,
} from "../radar-autopilot.js";

/**
 * M-203 — o ranking do radar precisa levar em conta PARA QUEM o conteúdo
 * serve, não só quantas views ele fez.
 *
 * Mandato do fundador (08/08/2026): "olhar as postagens por engajamento sem
 * levar em consideração o público, o nicho, o tom de comunicação é um erro
 * (...) gerar engajamento e seguidores REAIS construindo autoridade sólida
 * no nicho proposto, pensando em futuras parcerias, publicidade e vendas".
 *
 * Os títulos abaixo são REAIS — capturados da fila de candidatos em
 * 08/08/2026, no dia em que o problema foi diagnosticado.
 */
describe("M-203 — afinidade com o nicho", () => {
  // ── O buraco que motivou o M-203 ──────────────────────────────────
  // Antes desta mudança o vocabulário técnico reconhecia "token" e "repo"
  // mas NÃO reconhecia "AI", "GPT", "Qwen", "DeepSeek" nem "ChatGPT".
  // O motor não identificava o próprio nicho quando o candidato dizia o
  // nome dele. Estes testes falham se alguém remover os termos.
  describe("vocabulário: o nicho reconhece o próprio nome", () => {
    const devemSerTecnicos = [
      "GPT-Live can listen while it speaks",
      "Many people outside our AI community have absolutely no idea",
      "Holy, China strikes again: Qwen3.8-Max reportedly worked autonomously",
      "DeepSeek V4-Flash isn't just cheaper per token",
      "ChatGPT agora escreve o próprio código",
      "A IA que virou meme no Twitter",
      "Nvidia anuncia chip novo",
      "Esse prompt vale mais que um curso",
    ];
    for (const titulo of devemSerTecnicos) {
      it(`reconhece sinal técnico em: "${titulo.slice(0, 45)}"`, () => {
        expect(domainSignals(titulo).techScore).toBeGreaterThan(0);
      });
    }

    // Os títulos acima são frases inteiras, e frase inteira MASCARA perda de
    // vocabulário: ao verificar por mutação eu removi "qwen" e o teste do
    // Qwen continuou verde, porque "reportedly" contém "repo". Cada nome
    // próprio precisa valer SOZINHO, sem carona de outro termo.
    const nomesProprios = [
      "chatgpt", "deepseek", "qwen", "grok", "copilot", "nvidia",
      "perplexity", "ollama", "comfyui", "hunyuan", "replit",
      "deepfake", "neural", "transformer", "multimodal", "agentic",
      // "cursor" e "lovable" NÃO entram: são palavra comum e foram
      // removidos do vocabulário. Ver o bloco de armadilhas abaixo.
    ];
    for (const termo of nomesProprios) {
      it(`"${termo}" pontua sozinho, sem carona de outro termo`, () => {
        expect(domainSignals(termo).techScore).toBeGreaterThan(0);
      });
    }

    const curtosSozinhos = ["ai", "ia", "gpt", "llm", "agi", "prompt"];
    for (const termo of curtosSozinhos) {
      it(`"${termo}" pontua sozinho como palavra inteira`, () => {
        expect(domainSignals(termo).techScore).toBeGreaterThan(0);
      });
    }
  });

  describe("termos curtos casam por palavra inteira, não por substring", () => {
    // Este é o motivo de AI_CORE_WORD_TERMS existir separado: com
    // `includes` puro, "ai" bate em metade do dicionário inglês.
    const falsosPositivosProibidos = [
      "She said the rain would stop",
      "Check your email again",
      "Social media is a chain of special moments",
      "Detail the main train station",
    ];
    for (const texto of falsosPositivosProibidos) {
      it(`NÃO vê IA em: "${texto}"`, () => {
        expect(domainSignals(texto).techScore).toBe(0);
      });
    }

    it('vê IA em "a.i" apesar do ponto no meio', () => {
      expect(domainSignals("the a.i revolution").techScore).toBeGreaterThan(0);
    });

    it('vê IA em "A.I." com ponto final de abreviatura', () => {
      // Pegado pela revisão adversarial: o ponto de fim gruda no token e
      // "a.i." nunca casava com "a.i".
      expect(domainSignals("The A.I. revolution is here").techScore).toBeGreaterThan(0);
      expect(domainSignals("tudo sobre IA.").techScore).toBeGreaterThan(0);
    });

    // ── Os falsos positivos que a revisão adversarial do M-203 pegou ────
    // Eu tinha posto "lovable", "cursor", "generativ", "windsurf" e
    // "transformer" na lista de SUBSTRING sem testar contra palavra comum.
    // Cada linha aqui é um termo que chegou a entrar e teve de sair ou
    // migrar para casamento por palavra inteira.
    describe("termos que NÃO podem voltar a casar por substring", () => {
      const armadilhas: Array<[string, string]> = [
        ["lovable (adorável)", "This lovable dog went viral on TikTok"],
        ["cursor (do mouse)", "Move the cursor to the top left corner"],
        ["degenerative (doença)", "New treatment for degenerative joint disease"],
        ["windsurfing (esporte)", "Best windsurfing spots in Brazil 2026"],
        ["Transformers (o filme)", "Transformers: the new movie trailer is out"],
        ["neuralgia (sintoma)", "How to treat neuralgia at home"],
      ];
      for (const [rotulo, frase] of armadilhas) {
        it(`não vê IA em ${rotulo}`, () => {
          expect(domainSignals(frase).techScore).toBe(0);
        });
      }
    });

    it("os termos migrados seguem valendo na forma correta", () => {
      // Migrar para palavra inteira não pode ter matado o uso legítimo.
      expect(domainSignals("generative AI is everywhere").techScore).toBeGreaterThan(0);
      expect(domainSignals("a arquitetura transformer explicada").techScore).toBeGreaterThan(0);
      expect(domainSignals("Windsurf lançou o editor novo").techScore).toBeGreaterThan(0);
      expect(domainSignals("rede neural convolucional").techScore).toBeGreaterThan(0);
      expect(domainSignals("IA generativa no Brasil").techScore).toBeGreaterThan(0);
    });
  });

  // ── A escala ──────────────────────────────────────────────────────
  describe("escala de afinidade", () => {
    it("PONTE (massa + nicho) é o topo — alcance e autoridade juntos", () => {
      // É a doutrina do M-97: carona em assunto em alta COM ponte pro nicho.
      expect(nicheAffinity("IA recriou o gol do Pelé na Copa")).toBe(AFFINITY_BRIDGE);
    });

    it("nicho puro fica abaixo da ponte, mas alto", () => {
      expect(nicheAffinity("DeepSeek V4-Flash isn't just cheaper per token")).toBe(
        AFFINITY_NICHE
      );
    });

    it("massa PELADA é rebaixada — traz seguidor que não interage com IA", () => {
      expect(nicheAffinity("Elon musk then vs now (1994-2026) journey")).toBe(
        AFFINITY_MASS_ONLY
      );
    });

    it("sem sinal de nenhum lado é neutro, não punido", () => {
      expect(nicheAffinity("Predicting cyclones accurately can help save lives")).toBe(
        AFFINITY_UNKNOWN
      );
    });

    it("texto vazio ou nulo não quebra e cai no neutro", () => {
      expect(nicheAffinity(null)).toBe(AFFINITY_UNKNOWN);
      expect(nicheAffinity("")).toBe(AFFINITY_UNKNOWN);
      expect(nicheAffinity("   ")).toBe(AFFINITY_UNKNOWN);
    });

    it("o autor entra na classificação junto com o texto", () => {
      // O texto sozinho não diz nada; o handle é que carrega o domínio.
      expect(nicheAffinity("Isso é surreal")).toBe(AFFINITY_UNKNOWN);
      expect(nicheAffinity("Isso é surreal", "@FutebolStats")).toBe(AFFINITY_MASS_ONLY);
    });

    it("ACHADO M-203: 'sport'/'esporte' NÃO estão na lista de massa", () => {
      // Este teste documenta um buraco REAL descoberto ao escrever o M-203,
      // e falha no dia em que alguém consertar — de propósito. A doc da
      // função prometia que "@SakerSport" classificava esporte; não
      // classifica. Quando a lista for corrigida, este teste avisa que a
      // promessa passou a valer e deve ser reescrito como asserção positiva.
      // Ver docs/MELHORIAS.md.
      expect(domainSignals("", "@SakerSport").massScore).toBe(0);
      expect(domainSignals("melhor momento do esporte").massScore).toBe(0);
    });

    it("REBAIXA, nunca bane: toda afinidade é > 0", () => {
      // Um candidato de massa com engajamento excepcional ainda precisa poder
      // vencer um de nicho fraco. Zerar aqui viraria banimento silencioso.
      for (const v of [AFFINITY_BRIDGE, AFFINITY_NICHE, AFFINITY_UNKNOWN, AFFINITY_MASS_ONLY]) {
        expect(v).toBeGreaterThan(0);
      }
    });
  });

  // ── O efeito real no ranking ──────────────────────────────────────
  describe("efeito no ranking (computeRelevanceScore)", () => {
    const agora = new Date("2026-08-08T20:00:00Z");
    const umaHoraAtras = new Date("2026-08-08T19:00:00Z");

    it("massa pelada com MAIS views perde de nicho com menos", () => {
      // O caso exato de 08/08: um Short de espetáculo visual com 106k views
      // liderava a fila sobre notícias de IA. Este teste é o M-203 em uma
      // linha — se ele passar a falhar, o ranking voltou a ser só views.
      const massaForte = computeRelevanceScore(
        {
          score: 300_000,
          sourcePlatform: "youtube",
          discoveredAt: umaHoraAtras,
          title: "Elon musk then vs now (1994-2026) journey",
        },
        agora
      );
      const nichoMedio = computeRelevanceScore(
        {
          score: 200_000,
          sourcePlatform: "youtube",
          discoveredAt: umaHoraAtras,
          title: "OpenAI unveiled 10 frontier math results from Astra",
        },
        agora
      );
      expect(nichoMedio).toBeGreaterThan(massaForte);
    });

    it("a ponte vence o nicho puro em igualdade de views e frescor", () => {
      const base = { score: 200_000, sourcePlatform: "youtube", discoveredAt: umaHoraAtras };
      const ponte = computeRelevanceScore(
        { ...base, title: "IA recriou o gol do Pelé na Copa" },
        agora
      );
      const nicho = computeRelevanceScore(
        { ...base, title: "OpenAI unveiled 10 frontier math results" },
        agora
      );
      expect(ponte).toBeGreaterThan(nicho);
    });

    it("engajamento esmagador ainda derrota afinidade — rebaixa, não bane", () => {
      const massaEsmagadora = computeRelevanceScore(
        {
          score: 1_000_000,
          sourcePlatform: "youtube",
          discoveredAt: umaHoraAtras,
          title: "Elon musk then vs now (1994-2026) journey",
        },
        agora
      );
      const nichoIrrisorio = computeRelevanceScore(
        {
          score: 51_000,
          sourcePlatform: "youtube",
          discoveredAt: umaHoraAtras,
          title: "OpenAI unveiled 10 frontier math results",
        },
        agora
      );
      expect(massaEsmagadora).toBeGreaterThan(nichoIrrisorio);
    });

    it("candidato sem título não quebra o ranking (fixture antiga)", () => {
      const semTitulo = computeRelevanceScore(
        { score: 200_000, sourcePlatform: "youtube", discoveredAt: umaHoraAtras },
        agora
      );
      expect(Number.isFinite(semTitulo)).toBe(true);
      expect(semTitulo).toBeGreaterThan(0);
    });

    it("frescor continua valendo: o mesmo título fica pior com o tempo", () => {
      const t = "OpenAI unveiled 10 frontier math results";
      const recente = computeRelevanceScore(
        { score: 200_000, sourcePlatform: "youtube", discoveredAt: umaHoraAtras, title: t },
        agora
      );
      const velho = computeRelevanceScore(
        {
          score: 200_000,
          sourcePlatform: "youtube",
          discoveredAt: new Date("2026-08-06T19:00:00Z"),
          title: t,
        },
        agora
      );
      expect(recente).toBeGreaterThan(velho);
    });
  });

  // ── A régua vale nas TRÊS lanes ───────────────────────────────────
  // A revisão adversarial pegou que o M-203 só tinha atuado na lane de
  // reel; print e carrossel seguiam com score CRU (sem afinidade e sem o
  // frescor do M-194). A atenuante oferecida foi "essas lanes são x-text,
  // já pré-filtradas pelo nicho" — mas foi exatamente essa conversa que
  // precedeu o M-201 e as CINCO voltas do M-199. Aqui a regra é testada
  // como CLASSE: qualquer lane que passe a rankear sem a régua quebra.
  describe("as três lanes usam a mesma régua", () => {
    const agora = new Date("2026-08-08T20:00:00Z");
    const recente = new Date("2026-08-08T19:00:00Z");

    // x-text: piso 1.000 / teto 500.000 (ENGAGEMENT_FLOOR/CEILING)
    const massaForte = {
      id: "massa",
      status: "new",
      videoUrl: null,
      score: 400_000,
      suggestedPhrase: "frase",
      sourcePlatform: "x-text",
      title: "Elon musk then vs now (1994-2026) journey",
      author: null,
      discoveredAt: recente,
    };
    const nichoMedio = {
      ...massaForte,
      id: "nicho",
      score: 250_000,
      title: "OpenAI unveiled 10 frontier math results from Astra",
    };

    it("lane de PRINT prefere nicho a massa com mais views", () => {
      const escolhido = pickAutoRadarPrintCandidate(
        [massaForte, nichoMedio],
        [],
        [],
        agora
      );
      expect(escolhido?.id).toBe("nicho");
    });

    it("lane de CARROSSEL prefere nicho a massa com mais views", () => {
      const ranked = rankAutoRadarCarouselCandidates(
        [massaForte, nichoMedio],
        [],
        agora
      );
      expect(ranked[0]?.id).toBe("nicho");
    });

    // A lane de reel tem uma camada a mais: a COTA DE MASSA do M-190, que
    // reserva 1 em 3 slots pra tema de massa (descoberta fria — futebol fez
    // 6.674 views no Shorts, jargão de IA fez 0). Os dois testes abaixo
    // mostram que cota e afinidade se COMPÕEM em vez de brigar.
    const baixavel = (c: typeof massaForte) => ({ ...c, sourcePlatform: "youtube" });
    // Histórico com massa suficiente → a cota está satisfeita, slot técnico.
    const historicoComMassa = ["gol de bicicleta na Copa", "trailer do filme novo", "IA nova"];

    it("lane de REEL, slot técnico: prefere nicho a massa com mais views", () => {
      const r = pickAutoRadarCandidate(
        [baixavel(massaForte), baixavel(nichoMedio)],
        historicoComMassa,
        0,
        agora
      );
      expect(r.massTrack).toBe("tecnico");
      expect(r.candidate?.id).toBe("nicho");
    });

    it("lane de REEL, slot de MASSA: dentro da cota, a PONTE vence a massa pelada", () => {
      // A cota garante o alcance; a afinidade escolhe QUAL massa. Massa com
      // ponte pro nicho (1.0) ganha de massa pelada (0.25) mesmo com menos
      // views — que é o M-97 ("carona em assunto em alta COM ponte") virando
      // ordenação, não só instrução de prompt.
      const ponte = {
        ...baixavel(massaForte),
        id: "ponte",
        score: 300_000,
        title: "IA recriou o gol do Pelé na Copa de 70",
      };
      const r = pickAutoRadarCandidate(
        [baixavel(massaForte), ponte],
        [], // sem histórico → cota manda slot de massa
        0,
        agora
      );
      expect(r.massTrack).toBe("massa");
      expect(r.candidate?.id).toBe("ponte");
    });

    // O desempate por score cru não é detalhe: sem ele, lote inteiro abaixo
    // do piso da fonte zera na normalização, empata, e a ordem vira a de
    // chegada do SELECT. A lane de carrossel testa candidatos EM ORDEM até
    // um passar no gate de 2+ fotos (M-179) — perder a ordem a degradaria.
    it("abaixo do piso da fonte, o score cru ainda ordena", () => {
      const fraco = (id: string, score: number) => ({
        ...massaForte,
        id,
        score,
        title: null as string | null,
      });
      const ranked = rankAutoRadarCarouselCandidates(
        [fraco("mid", 300), fraco("high", 900), fraco("low", 50)],
        [],
        agora
      );
      expect(ranked.map((c) => c.id)).toEqual(["high", "mid", "low"]);
    });
  });

  // ── Fonte única ───────────────────────────────────────────────────
  describe("domainSignals é a fonte única de contagem", () => {
    it("classifyAudienceMagnet concorda com domainSignals sobre massa", () => {
      // Se alguém reintroduzir uma contagem inline no classify, os dois
      // podem divergir em silêncio. Este teste amarra os dois lados.
      const casos = [
        "Elon musk then vs now (1994-2026) journey",
        "IA recriou o gol do Pelé na Copa",
        "DeepSeek V4-Flash isn't just cheaper per token",
        "Predicting cyclones accurately can help save lives",
      ];
      for (const t of casos) {
        const { massScore } = domainSignals(t);
        // massa == 0 implica NÃO ser ímã de audiência, sempre.
        if (massScore === 0) expect(classifyAudienceMagnet(t)).toBe(false);
      }
    });
  });
});
