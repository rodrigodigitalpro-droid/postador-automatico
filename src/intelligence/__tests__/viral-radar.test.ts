import { describe, it, expect } from "vitest";
import {
  parseRedditListing,
  mapYouTubeSearch,
  deriveRedditAudioUrl,
  unescapeRedditUrl,
  dedupeCandidates,
  overCapIds,
  parseCsvEnv,
  publishedAfterISO,
  DEFAULT_SUBREDDITS,
  NEW_CANDIDATES_CAP,
  type RadarCandidate,
  nonLatinRatio,
  hashtagCount,
  passesHeuristicQuality,
  hasForeignMarketMarker,
  youtubeIdFromUrl,
  classifyAudienceMagnet,
} from "../viral-radar.js";

// ── Fixture: listing do Reddit /r/<sub>/top.json (subconjunto real dos campos) ──
function redditChild(overrides: Record<string, unknown> = {}) {
  return {
    data: {
      is_video: true,
      score: 500,
      title: "This AI video is insane",
      author: "someuser",
      permalink: "/r/aivideo/comments/abc123/this_ai_video/",
      thumbnail: "https://b.thumbs.redditmedia.com/x.jpg?width=140&amp;crop=smart",
      media: {
        reddit_video: {
          fallback_url:
            "https://v.redd.it/xyz/DASH_720.mp4?source=fallback",
          duration: 30,
          has_audio: true,
        },
      },
      ...overrides,
    },
  };
}

function redditListing(children: unknown[]) {
  return { data: { children } };
}

describe("parseRedditListing (M-111)", () => {
  it("mapeia um post de vídeo viral em candidato completo", () => {
    const out = parseRedditListing(redditListing([redditChild()]), 150);
    expect(out).toHaveLength(1);
    const c = out[0];
    expect(c.sourcePlatform).toBe("reddit");
    expect(c.sourceUrl).toBe(
      "https://www.reddit.com/r/aivideo/comments/abc123/this_ai_video/"
    );
    expect(c.videoUrl).toBe("https://v.redd.it/xyz/DASH_720.mp4?source=fallback");
    expect(c.audioUrl).toBe(
      "https://v.redd.it/xyz/DASH_AUDIO_128.mp4?source=fallback"
    );
    expect(c.title).toBe("This AI video is insane");
    expect(c.author).toBe("u/someuser");
    expect(c.score).toBe(500);
    // thumbnail com &amp; desescapado
    expect(c.thumbnailUrl).toBe(
      "https://b.thumbs.redditmedia.com/x.jpg?width=140&crop=smart"
    );
  });

  it("filtra por score mínimo, não-vídeo e duração > 90s", () => {
    const listing = redditListing([
      redditChild({ score: 10 }), // abaixo do minScore
      redditChild({ is_video: false }), // não é vídeo
      redditChild({
        media: {
          reddit_video: {
            fallback_url: "https://v.redd.it/long/DASH_1080.mp4",
            duration: 120, // > 90s
            has_audio: true,
          },
        },
      }),
      redditChild({ score: 300 }), // passa
    ]);
    const out = parseRedditListing(listing, 150);
    expect(out).toHaveLength(1);
    expect(out[0].score).toBe(300);
  });

  it("pula posts de vídeo sem fallback_url (nada pra baixar) e sem permalink", () => {
    const listing = redditListing([
      redditChild({ media: { reddit_video: { duration: 20 } } }), // sem fallback_url
      redditChild({ permalink: undefined }), // sem source_url
    ]);
    expect(parseRedditListing(listing, 150)).toHaveLength(0);
  });

  it("thumbnail 'self'/'default' (sem imagem) vira null", () => {
    const out = parseRedditListing(
      redditListing([redditChild({ thumbnail: "default" })]),
      150
    );
    expect(out[0].thumbnailUrl).toBeNull();
  });

  it("JSON malformado devolve lista vazia (nunca crash)", () => {
    expect(parseRedditListing(null, 150)).toEqual([]);
    expect(parseRedditListing({}, 150)).toEqual([]);
    expect(parseRedditListing({ data: { children: "nope" } }, 150)).toEqual([]);
  });
});

describe("deriveRedditAudioUrl (M-111 — fragilidade documentada)", () => {
  it("troca o segmento de resolução por DASH_AUDIO_128.mp4 preservando a query", () => {
    expect(
      deriveRedditAudioUrl(
        "https://v.redd.it/xyz/DASH_720.mp4?source=fallback",
        true
      )
    ).toBe("https://v.redd.it/xyz/DASH_AUDIO_128.mp4?source=fallback");
  });

  it("lida com segmento sem extensão (DASH_480)", () => {
    expect(
      deriveRedditAudioUrl("https://v.redd.it/abc/DASH_480", undefined)
    ).toBe("https://v.redd.it/abc/DASH_AUDIO_128.mp4");
  });

  it("has_audio=false → null (não deriva trilha inexistente)", () => {
    expect(
      deriveRedditAudioUrl("https://v.redd.it/xyz/DASH_720.mp4", false)
    ).toBeNull();
  });

  it("URL sem padrão DASH reconhecível → null", () => {
    expect(
      deriveRedditAudioUrl("https://v.redd.it/xyz/HLSPlaylist.m3u8", true)
    ).toBeNull();
    expect(deriveRedditAudioUrl(null, true)).toBeNull();
  });

  it("desescapa &amp; antes de derivar", () => {
    expect(
      deriveRedditAudioUrl(
        "https://v.redd.it/xyz/DASH_720.mp4?source=fallback&amp;x=1",
        true
      )
    ).toBe("https://v.redd.it/xyz/DASH_AUDIO_128.mp4?source=fallback&x=1");
  });
});

describe("unescapeRedditUrl", () => {
  it("desescapa entidades HTML comuns", () => {
    expect(unescapeRedditUrl("a&amp;b&lt;c&gt;")).toBe("a&b<c>");
    expect(unescapeRedditUrl("")).toBeNull();
    expect(unescapeRedditUrl(undefined)).toBeNull();
  });
});

describe("mapYouTubeSearch (M-111)", () => {
  it("mapeia itens do search em candidatos (source_url watch?v=, video_url null)", () => {
    const json = {
      items: [
        {
          id: { videoId: "aBc123" },
          snippet: {
            title: "Sora 2 showcase reel",
            channelTitle: "AI Creators",
            thumbnails: {
              high: { url: "https://i.ytimg.com/vi/aBc123/hq.jpg" },
              default: { url: "https://i.ytimg.com/vi/aBc123/def.jpg" },
            },
          },
        },
      ],
    };
    const out = mapYouTubeSearch(json);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject<Partial<RadarCandidate>>({
      sourcePlatform: "youtube",
      sourceUrl: "https://www.youtube.com/watch?v=aBc123",
      videoUrl: null,
      audioUrl: null,
      title: "Sora 2 showcase reel",
      author: "AI Creators",
      score: 0,
      thumbnailUrl: "https://i.ytimg.com/vi/aBc123/hq.jpg",
    });
  });

  it("pula itens sem videoId (ex.: type=channel na resposta)", () => {
    const json = {
      items: [
        { id: { channelId: "UCxxxx" }, snippet: { title: "canal" } },
        { id: { videoId: "ok1" }, snippet: {} },
      ],
    };
    const out = mapYouTubeSearch(json);
    expect(out).toHaveLength(1);
    expect(out[0].sourceUrl).toBe("https://www.youtube.com/watch?v=ok1");
  });

  it("resposta sem items (ou de erro) → lista vazia", () => {
    expect(mapYouTubeSearch({})).toEqual([]);
    expect(mapYouTubeSearch({ error: { code: 403 } })).toEqual([]);
    expect(mapYouTubeSearch(null)).toEqual([]);
  });

  it("cai pra thumbnail medium/default quando não há high", () => {
    const out = mapYouTubeSearch({
      items: [
        {
          id: { videoId: "v2" },
          snippet: {
            thumbnails: { medium: { url: "https://i.ytimg.com/vi/v2/mq.jpg" } },
          },
        },
      ],
    });
    expect(out[0].thumbnailUrl).toBe("https://i.ytimg.com/vi/v2/mq.jpg");
  });
});

describe("dedupeCandidates (M-111)", () => {
  const c = (url: string): RadarCandidate => ({
    sourcePlatform: "reddit",
    sourceUrl: url,
    videoUrl: null,
    audioUrl: null,
    title: null,
    author: null,
    score: 0,
    thumbnailUrl: null,
  });

  it("remove candidatos cujo source_url já é conhecido", () => {
    const known = new Set(["https://x/1"]);
    const out = dedupeCandidates([c("https://x/1"), c("https://x/2")], known);
    expect(out.map((x) => x.sourceUrl)).toEqual(["https://x/2"]);
  });

  it("deduplica dentro do próprio lote (cross-post entre subreddits)", () => {
    const out = dedupeCandidates(
      [c("https://x/3"), c("https://x/3"), c("https://x/4")],
      new Set()
    );
    expect(out.map((x) => x.sourceUrl)).toEqual(["https://x/3", "https://x/4"]);
  });

  it("lista vazia de entrada → vazia", () => {
    expect(dedupeCandidates([], new Set(["a"]))).toEqual([]);
  });
});

describe("overCapIds (M-111 — cap de 30 'new' por usuário)", () => {
  it("abaixo/igual ao cap → nada expira", () => {
    const ids = Array.from({ length: NEW_CANDIDATES_CAP }, (_, i) => `id${i}`);
    expect(overCapIds(ids)).toEqual([]);
    expect(overCapIds(ids.slice(0, 5))).toEqual([]);
  });

  it("acima do cap → retorna os EXCEDENTES (os mais antigos, no fim da lista)", () => {
    // Lista já ordenada do mais novo pro mais antigo; excedentes = a cauda.
    const ids = Array.from({ length: 33 }, (_, i) => `id${i}`);
    const expired = overCapIds(ids);
    expect(expired).toHaveLength(3);
    expect(expired).toEqual(["id30", "id31", "id32"]);
  });

  it("respeita um cap customizado", () => {
    expect(overCapIds(["a", "b", "c", "d"], 2)).toEqual(["c", "d"]);
  });
});

describe("parseCsvEnv (M-111)", () => {
  it("undefined/vazio → fallback", () => {
    expect(parseCsvEnv(undefined, DEFAULT_SUBREDDITS)).toBe(DEFAULT_SUBREDDITS);
    expect(parseCsvEnv("  , ,", DEFAULT_SUBREDDITS)).toBe(DEFAULT_SUBREDDITS);
  });

  it("CSV é trimado e filtrado", () => {
    expect(parseCsvEnv(" aivideo , StableDiffusion ,", ["x"])).toEqual([
      "aivideo",
      "StableDiffusion",
    ]);
  });
});

describe("publishedAfterISO (M-111)", () => {
  it("retorna RFC3339 de agora - N dias", () => {
    const now = new Date("2026-07-05T00:00:00.000Z");
    expect(publishedAfterISO(7, now)).toBe("2026-06-28T00:00:00.000Z");
  });
});


describe("M-111b — heurísticas de qualidade do radar", () => {
  it("nonLatinRatio: título em devanágari/urdu estoura o limite; pt/en não", () => {
    expect(nonLatinRatio("Sora 2 cinematic showcase")).toBe(0);
    expect(nonLatinRatio("A IA mudou o jogo — çãé!")).toBe(0);
    expect(nonLatinRatio("یا اللہ نمازی کی مدد فرما")).toBeGreaterThan(0.5);
    expect(nonLatinRatio("नमस्ते दुनिया AI")).toBeGreaterThan(0.2);
  });

  it("hashtagCount conta farm de hashtag", () => {
    expect(hashtagCount("Sora 2 é surreal")).toBe(0);
    expect(hashtagCount("bus #video #viral #magic #ai #grandma #viralvideo")).toBe(6);
  });

  it("passesHeuristicQuality derruba spam e mantém showcase", () => {
    const base = {
      sourcePlatform: "youtube" as const,
      sourceUrl: "https://www.youtube.com/watch?v=abc12345",
      videoUrl: null, audioUrl: null, author: null, score: 0, thumbnailUrl: null,
    };
    expect(passesHeuristicQuality({ ...base, title: "Higgsfield Seedance 2.0 cinematic demo" })).toBe(true);
    expect(passesHeuristicQuality({ ...base, title: "rangka bus dengan penumpang #video #viral #magic #automobile #ai #grandma #viralvideo" })).toBe(false);
    expect(passesHeuristicQuality({ ...base, title: "یا اللہ نمازی کی مدد فرما #viral" })).toBe(false);
    expect(passesHeuristicQuality({ ...base, title: null })).toBe(false);
  });

  it("youtubeIdFromUrl extrai o id de watch?v=", () => {
    expect(youtubeIdFromUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
    expect(youtubeIdFromUrl("https://v.redd.it/abc")).toBe(null);
  });
});

// M-146 — rotação diária de queries (o pool fixo esgotava no dedup).
import {
  rotateQueries,
  utcDayIndex,
  rotationWindowIndex,
  QUERY_POOL_PROVEN,
  QUERY_POOL_SURGING,
} from "../viral-radar.js";

describe("rotateQueries (M-146)", () => {
  it("dias consecutivos cobrem janelas diferentes do pool", () => {
    const d0 = rotateQueries(QUERY_POOL_PROVEN, 5, 0);
    const d1 = rotateQueries(QUERY_POOL_PROVEN, 5, 1);
    const d2 = rotateQueries(QUERY_POOL_PROVEN, 5, 2);
    expect(d0).toHaveLength(5);
    expect(d0).not.toEqual(d1);
    expect(d1).not.toEqual(d2);
  });

  // ⚠️ M-206 — OS TRÊS TESTES ABAIXO FORAM REESCRITOS, e vale saber por quê.
  // Eles travavam a semântica de JANELA DESLIZANTE (bloco contíguo com
  // wrap-around). Essa semântica saiu: ao ampliar o pool de 22 para 48
  // queries, o passo modular da janela (gcd(32,48)=16) passou a alcançar só
  // 3 posições — metade do pool virava inatingível, o oposto do que a
  // ampliação buscava. A rotação virou amostragem determinística.
  // O CONTRATO REAL não mudou: cobrir o pool inteiro e não repetir dentro da
  // varredura. Só deixou de se expressar em índices contíguos.
  it("em ciclos suficientes, alcança o pool inteiro (nenhuma query órfã)", () => {
    const seen = new Set<string>();
    // Amostragem tem cauda: 3× o tamanho do pool dá folga sem virar teste
    // frouxo. O que importa é que NENHUMA query seja inatingível.
    for (let day = 0; day < QUERY_POOL_PROVEN.length * 3; day++) {
      for (const q of rotateQueries(QUERY_POOL_PROVEN, 5, day)) seen.add(q);
    }
    expect(seen.size).toBe(QUERY_POOL_PROVEN.length);
  });

  it("a amostra não repete query dentro da mesma varredura", () => {
    const pool = ["a", "b", "c", "d", "e"];
    for (const seed of [0, 1, 7, 999]) {
      const out = rotateQueries(pool, 3, seed);
      expect(out).toHaveLength(3);
      expect(new Set(out).size).toBe(3); // sem duplicata
      for (const q of out) expect(pool).toContain(q); // e nada inventado
    }
  });

  it("count maior que o pool devolve o pool inteiro (sem repetir)", () => {
    const pool = ["a", "b"];
    // A ORDEM agora depende do sorteio — o contrato é o CONJUNTO.
    expect([...rotateQueries(pool, 5, 0)].sort()).toEqual(["a", "b"]);
  });

  it("pool vazio / count 0 → []", () => {
    expect(rotateQueries([], 5, 0)).toEqual([]);
    expect(rotateQueries(["a"], 0, 0)).toEqual([]);
  });

  it("surging: pools distintos e dia determinístico", () => {
    const day = utcDayIndex(new Date("2026-07-16T07:00:00Z"));
    expect(day).toBe(utcDayIndex(new Date("2026-07-16T23:59:00Z")));
    expect(day + 1).toBe(utcDayIndex(new Date("2026-07-17T00:00:01Z")));
    expect(rotateQueries(QUERY_POOL_SURGING, 5, day)).toHaveLength(5);
  });

  // M-156b — semente por janela de 6h: o "Vasculhar agora" da tarde varre
  // um trecho diferente do pool da varredura da manhã.
  it("rotationWindowIndex muda a cada 6h (4 janelas/dia)", () => {
    const w7 = rotationWindowIndex(new Date("2026-07-18T07:00:00Z"));
    const w11 = rotationWindowIndex(new Date("2026-07-18T11:59:00Z"));
    const w17 = rotationWindowIndex(new Date("2026-07-18T17:07:00Z"));
    expect(w7).toBe(w11); // mesma janela 06-12h
    expect(w17).toBeGreaterThan(w7); // janela da tarde é OUTRA
    // janelas diferentes ⇒ queries diferentes
    expect(rotateQueries(QUERY_POOL_PROVEN, 8, w7)).not.toEqual(
      rotateQueries(QUERY_POOL_PROVEN, 8, w17)
    );
  });
});

// ── M-190 — CLASSIFICADOR DE ÍMÃ DE AUDIÊNCIA ────────────────────────────────
//
// CASO REAL que motivou a implementação (23-30/07/2026, dados verificados):
//   • @SakerSport / "A inteligência artificial marcou a despedida de duas lendas
//     do futebol" → 6.674 views, 70.3% retenção, 100% feed de Shorts.
//   • "MiniMax H3 está redefinindo a criação de vídeos com IA" → ~0-1 views.
// O classificador deve acertar o caso real e os cases-limite documentados.

describe("classifyAudienceMagnet (M-190 — classificador determinístico)", () => {
  // CASO REAL POSITIVO — o Short viral do canal (@SakerSport / futebol).
  it("classifica como massa: @SakerSport + 'despedida de lendas do futebol'", () => {
    expect(
      classifyAudienceMagnet(
        "A inteligência artificial marcou a despedida de duas lendas do futebol",
        "@SakerSport"
      )
    ).toBe(true);
  });

  // CASO REAL NEGATIVO — técnicos que zeraram no feed de Shorts.
  it("NÃO classifica como massa: 'MiniMax H3 está redefinindo a criação de vídeos com IA'", () => {
    expect(
      classifyAudienceMagnet(
        "MiniMax H3 está redefinindo a criação de vídeos com IA",
        "@FutureVibesAi"
      )
    ).toBe(false);
  });

  it("NÃO classifica como massa: 'Flux 3 vs Seedance — qual gerador de vídeo ganhou?'", () => {
    expect(
      classifyAudienceMagnet("Flux 3 vs Seedance — qual gerador de vídeo ganhou?", "@kimmonismus")
    ).toBe(false);
  });

  it("NÃO classifica como massa: '11 repos do GitHub com mais de 1.5M de estrelas'", () => {
    expect(
      classifyAudienceMagnet("11 repos do GitHub com mais de 1.5M de estrelas", "@unicodef1wn")
    ).toBe(false);
  });

  it("NÃO classifica como massa: 'Unitree G1 agora corre mais rápido que qualquer humano'", () => {
    expect(
      classifyAudienceMagnet("Unitree G1 agora corre mais rápido que qualquer humano", "@dr_cintas")
    ).toBe(false);
  });

  // Casos de MASSA esperados (outros domínios além do futebol).
  it("classifica como massa: conteúdo de música", () => {
    expect(
      classifyAudienceMagnet("IA recriou a voz de Michael Jackson para nova música", null)
    ).toBe(true);
  });

  it("classifica como massa: conteúdo de cinema", () => {
    expect(
      classifyAudienceMagnet("IA recriou o trailer de Star Wars com atores de 1977", null)
    ).toBe(true);
  });

  it("classifica como massa: nostalgia 'then vs now'", () => {
    expect(
      classifyAudienceMagnet("Brazil then vs now AI — anos 80 vs 2026 recriados pela IA", null)
    ).toBe(true);
  });

  // Edge cases.
  it("texto vazio → false (sem sinal, não é massa)", () => {
    expect(classifyAudienceMagnet("", null)).toBe(false);
    expect(classifyAudienceMagnet(null, null)).toBe(false);
    expect(classifyAudienceMagnet(null, undefined)).toBe(false);
  });

  it("IA com futebol no mesmo título → massa vence (sinal de massa presente)", () => {
    // "Flux 3 recriou a copa do mundo" — 1 técnico, 1 massa → massa ganha.
    expect(
      classifyAudienceMagnet("Flux 3 recriou a copa do mundo inteira em 4K", null)
    ).toBe(true);
  });

  it("sinal de massa via AUTOR mesmo com título técnico → massa (futebol no handle)", () => {
    // @SakerSport tem "sport" → não está nos termos, mas futebol no título basta.
    // Este teste confirma que o AUTOR puro "@SakerSport" sem título não classifica
    // como massa (o handle "sport" não está nos termos de domínio — é correto;
    // queremos o sinal no CONTEÚDO do título, não num handle genérico de esporte).
    expect(classifyAudienceMagnet(null, "@SakerSport")).toBe(false);
    // Mas futebol no título + qualquer autor → massa.
    expect(classifyAudienceMagnet("Copa do Mundo recriada com IA", "@SakerSport")).toBe(true);
  });

  // ── FALSOS POSITIVOS CORRIGIDOS NA REVISÃO (M-190) ──────────────────────────
  //
  // Os termos abaixo foram REMOVIDOS de MASS_DOMAIN_TERMS por causar falso
  // positivo crítico: posts técnicos do radar (que devem ficar no slot técnico)
  // eram classificados como "massa" e roubavam o slot reservado pra futebol/música/etc.
  //
  // "viral" / "trend" / "trending": descrevem COMO o conteúdo se espalhou,
  //   não o domínio do assunto. "MiniMax H3 vai viral" ficava como MASSA (errado).
  // "mc": substring curta bate em "MCP" (protocolo técnico de IA).
  // "car": bate em "carbon footprint", "car detection" (computer vision técnico).
  // "cat": bate em "concatenate", "category", "scatter".
  // "f1": bate em "function f1()", "f1 score" (métrica ML), "f1 key".
  // "serie": subset de "series" (já presente) e bate em "serialization".
  // "lenda" (duplicata): remov. duplicata da seção Nostalgia; mantido em Esporte.
  // "parameter" (duplicata em TECHNICAL_DOMAIN_TERMS): remov. uma ocorrência.

  it("NÃO classifica como massa: título técnico com 'viral' (falso positivo corrigido)", () => {
    // Antes da correção: 'viral' nos termos de massa → massScore=1 → MASSA (errado).
    // Com 1 técnico (minimax) e 1 'massa' (viral), massScore >= techScore → classificava errado.
    // Após correção: 'viral' removido → massScore=0 → tecnico (correto).
    expect(
      classifyAudienceMagnet("MiniMax H3 vai viral depois do lançamento", "@FutureVibesAi")
    ).toBe(false);
  });

  it("NÃO classifica como massa: título técnico com 'trending' (falso positivo corrigido)", () => {
    expect(
      classifyAudienceMagnet("GitHub Copilot está trending agora", null)
    ).toBe(false);
  });

  it("NÃO classifica como massa: 'carbon footprint' com 'car' (falso positivo corrigido)", () => {
    // 'car' removido — bate em 'carbon' em títulos de sustentabilidade técnica.
    expect(
      classifyAudienceMagnet("IA reduz carbon footprint em 40% nos data centers", null)
    ).toBe(false);
  });

  it("NÃO classifica como massa: 'f1 score' de ML (falso positivo corrigido)", () => {
    // 'f1' removido — métrica de avaliação de modelos (precision/recall).
    expect(
      classifyAudienceMagnet("Novo modelo bate f1 score de 0.98 em benchmark médico", null)
    ).toBe(false);
  });
});

// ============================================================
// M-200 — MARCADOR DE MERCADO ESTRANGEIRO no título.
//
// Caso real (05/08): o candidato de MAIOR score da fila (836.673 views) era
// "Ramayan x Varanasi War | Telugu Trailer" — trailer fan-made indiano. As
// views são da Índia; o público desta conta é brasileiro. Como o ranking do
// M-194 é por score, ele seria o PRIMEIRO escolhido.
//
// As defesas existentes não pegaram: relevanceLanguage/regionCode são DICAS,
// e o nonLatinRatio só vê alfabeto — aqui o idioma está NOMEADO, em latim.
// ============================================================
describe("M-200 — audiência de outro mercado", () => {
  it("PEGA O CASO REAL: o Ramayan em télugo é barrado", () => {
    expect(
      hasForeignMarketMarker("Ramayan x Varanasi War | Telugu Trailer | Mahesh B")
    ).toBe(true);
    expect(
      passesHeuristicQuality({
        sourcePlatform: "youtube" as const,
        sourceUrl: "https://www.youtube.com/watch?v=abc12345",
        videoUrl: null, audioUrl: null, author: null, score: 836673, thumbnailUrl: null,
        title: "Ramayan x Varanasi War | Telugu Trailer | Mahesh B",
      })
    ).toBe(false);
  });

  it("os outros 6 candidatos reais da mesma fila CONTINUAM passando", () => {
    // Se a trava derrubasse estes junto, ela estaria cobrando caro demais.
    const reais = [
      "😱 Giant Man Picks Up a Real Car! 🚗 | Cinematic AI",
      "Bruce Lee Dodges Bolo Yeung's Deadly Sword Attack",
      "GHOST RIDER (2028) – Teaser Trailer | Ryan Gosling",
      "Kids Now Vs Me Back Then: The Next iPhone????",
      "Elon musk then vs now (1994-2026) journey",
      "This AI Turned Baki Into a Real Movie",
    ];
    for (const title of reais) {
      expect(hasForeignMarketMarker(title), `barrou indevidamente: ${title}`).toBe(false);
    }
  });

  it("não bane o PAÍS nem o assunto — só o mercado linguístico anunciado", () => {
    // Vídeo de IA feito na Índia, título em inglês: passa.
    expect(hasForeignMarketMarker("Indian startup builds AI robot in Bangalore")).toBe(false);
    expect(hasForeignMarketMarker("AI trained on 1M images from India")).toBe(false);
  });

  it("exige fronteira de palavra (não casa dentro de outra)", () => {
    // "hindi" dentro de "behindings" seria falso positivo grosseiro.
    expect(hasForeignMarketMarker("Whatever is behind this AI model")).toBe(false);
    expect(hasForeignMarketMarker("The tamilarasan effect on models")).toBe(false);
  });

  it("pega as indústrias regionais também", () => {
    expect(hasForeignMarketMarker("Bollywood actor recreated with AI")).toBe(true);
    expect(hasForeignMarketMarker("Tollywood VFX breakdown")).toBe(true);
  });
});
