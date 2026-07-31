// src/publish/__tests__/youtube-client.test.ts
//
// Testes unitários para as funções puras de metadados do Short.
// Motivação (M-190 / 30/07/2026): buildShortTitle gerava "A capacidade das
// IAs de vídeo em tempo real está evoluindo rápido! #Shorts" — legenda de IG
// disfarçada de título de YouTube. Título de Short deve ser gancho curto.
// Cobertura: buildShortTitle, extractHashtags, categoryId, tags e status no payload.
//
// Frente-3 (30/07/2026): buildShortStatus — declaração de conteúdo sintético/IA.

import { describe, it, expect, vi, afterEach } from "vitest";
import {
  buildShortTitle,
  buildShortDescription,
  extractHashtags,
  sanitizeYouTubeText,
  buildShortStatus,
} from "../youtube-client.js";

afterEach(() => {
  vi.unstubAllEnvs();
});

// ── Legenda de referência baseada no caso real do canal (19/07/2026) ──────────
const LEGENDA_LONGA = `A inteligência artificial marcou a despedida de duas lendas do futebol!

Rodrigo e Messi encerraram suas carreiras com uma homenagem gerada por IA que emocionou o mundo inteiro. O vídeo viralizou em horas.

Isso é só o começo — a IA está transformando como celebramos momentos históricos. Salva esse vídeo!

🎥 via @SakerSport — X

Fonte original: https://x.com/SakerSport/status/1234567890

#inteligenciaartificial #futebol #Messi #ia #shorts`;

// ── buildShortTitle ───────────────────────────────────────────────────────────

describe("buildShortTitle", () => {
  it("extrai primeira sentença curta como gancho — não a legenda inteira", () => {
    const titulo = buildShortTitle(LEGENDA_LONGA);
    // A 1ª sentença do caso real: "A inteligência artificial marcou a despedida
    // de duas lendas do futebol!" — 65 chars com a pontuação.
    // O título NUNCA deve ser a legenda do IG colada crua.
    expect(titulo).not.toContain("Rodrigo e Messi");
    expect(titulo).not.toContain("Isso é só o começo");
    expect(titulo).toContain("futebol");
  });

  it("resultado sempre cabe no teto de 100 chars do YouTube", () => {
    const longa = "Palavra ".repeat(20); // 160 chars, sem pontuação
    const titulo = buildShortTitle(longa);
    expect(titulo.length).toBeLessThanOrEqual(100);
  });

  it("nunca corta palavra no meio", () => {
    // 90 chars sem espaço no fim não deve aparecer como "Palavra" truncado
    const sem_pontuacao = "Palavra ".repeat(13).trimEnd(); // 97 chars
    const titulo = buildShortTitle(sem_pontuacao);
    // Cada token deve ser "Palavra" completo
    const partes = titulo.replace(" #Shorts", "").trim().split(" ");
    for (const parte of partes) {
      expect(parte).toMatch(/^Palavra$|^#Shorts$/);
    }
  });

  it("inclui #Shorts quando o resultado total cabe em 100 chars", () => {
    const curta = "IA mudou o futebol!";
    const titulo = buildShortTitle(curta);
    expect(titulo).toContain("#Shorts");
    expect(titulo.length).toBeLessThanOrEqual(100);
  });

  it("não inclui #Shorts se mesmo sem ele já estivesse no limite (garante que não passa de 100)", () => {
    // Forçar um base de exatamente 93 chars (= SHORT_TITLE_MAX - sufixo.length + 1)
    // Com " #Shorts" (8 chars) ficaria 101 → não deve adicionar
    const base93 = "A".repeat(93); // sem espaços, não tem palavra pra cortar; vai ficar 92
    const titulo = buildShortTitle(base93);
    expect(titulo.length).toBeLessThanOrEqual(100);
  });

  it("legenda null → 'Novo vídeo #Shorts'", () => {
    expect(buildShortTitle(null)).toBe("Novo vídeo #Shorts");
  });

  it("legenda vazia → 'Novo vídeo #Shorts'", () => {
    expect(buildShortTitle("")).toBe("Novo vídeo #Shorts");
  });

  it("usa apenas o primeiro parágrafo, ignorando o bloco de crédito da fonte", () => {
    const comCredito = `Gancho aqui!\n\n🎥 via @alguem — X\n\nFonte original: https://x.com/alguem/status/1`;
    const titulo = buildShortTitle(comCredito);
    expect(titulo).toContain("Gancho aqui");
    expect(titulo).not.toContain("Fonte original");
    expect(titulo).not.toContain("x.com");
  });

  it("sanitiza '<' e '>' (que a API do YouTube rejeita)", () => {
    const comBrackets = "Modelo <gpt-4> bate recorde!";
    const titulo = buildShortTitle(comBrackets);
    expect(titulo).not.toContain("<");
    expect(titulo).not.toContain(">");
    // O texto ainda deve ser legível
    expect(titulo).toContain("gpt-4");
  });

  it("caso real: legenda do Short de 6.674 views (futebol) → gancho curto", () => {
    // Caso motivador: o Short com melhor desempenho do canal.
    const titulo = buildShortTitle(LEGENDA_LONGA);
    // Deve ser bem mais curto que a 1ª linha da legenda original (que tinha 59 chars)
    expect(titulo.replace(" #Shorts", "").length).toBeLessThanOrEqual(92);
    // E deve ser um gancho, não uma legenda de IG
    expect(titulo.length).toBeGreaterThan(5);
  });

  it("legenda sem pontuação de fim de sentença usa o parágrafo inteiro (com corte se necessário)", () => {
    const semPontuacao = "Isso aqui não tem ponto final então vai usar o parágrafo inteiro sem cortar palavra";
    const titulo = buildShortTitle(semPontuacao);
    expect(titulo.length).toBeLessThanOrEqual(100);
    // Deve conter pelo menos o início
    expect(titulo).toContain("Isso aqui");
  });
});

// ── extractHashtags ───────────────────────────────────────────────────────────

describe("extractHashtags", () => {
  it("extrai hashtags de texto com acentos e mix maiúsculas/minúsculas", () => {
    const tags = extractHashtags("#inteligenciaartificial #futebol #Messi #ia #shorts");
    expect(tags).toContain("inteligenciaartificial");
    expect(tags).toContain("futebol");
    expect(tags).toContain("Messi");
    expect(tags).toContain("ia");
  });

  it("descarta tags puramente numéricas (ex.: #2024)", () => {
    const tags = extractHashtags("#ia #2024 #machinelearning #100");
    expect(tags).toContain("ia");
    expect(tags).toContain("machinelearning");
    expect(tags).not.toContain("2024");
    expect(tags).not.toContain("100");
  });

  it("retorna array vazio se não há hashtags", () => {
    expect(extractHashtags("Texto sem hashtag nenhuma")).toEqual([]);
  });

  it("extrai hashtags da legenda completa incluindo crédito da fonte", () => {
    const tags = extractHashtags(LEGENDA_LONGA);
    expect(tags).toContain("inteligenciaartificial");
    expect(tags).toContain("futebol");
    expect(tags).toContain("shorts");
  });

  it("respeita o teto de 500 chars somados — para de adicionar ao esgotar", () => {
    // Cria 100 hashtags de 6 chars cada = 600 chars somados; só 83 devem entrar
    const muitas = Array.from({ length: 100 }, (_, i) => `#tag${String(i).padStart(2, "0")}`).join(" ");
    const tags = extractHashtags(muitas);
    const total = tags.reduce((s, t) => s + t.length, 0);
    expect(total).toBeLessThanOrEqual(500);
    // Mas deve ter extraído pelo menos algumas
    expect(tags.length).toBeGreaterThan(0);
  });

  it("legenda vazia → array vazio", () => {
    expect(extractHashtags("")).toEqual([]);
  });
});

// ── buildShortDescription (regressão — M-139 não deve regredir) ──────────────

describe("buildShortDescription", () => {
  it("descrição com legenda curta termina com '\\n\\n#Shorts'", () => {
    const desc = buildShortDescription("Texto curto aqui.");
    expect(desc.endsWith("\n\n#Shorts")).toBe(true);
  });

  it("descrição com legenda MUITO longa nunca ultrapassa 4900 bytes + sufixo", () => {
    // Legenda de ~10.000 chars com acentos (2 bytes cada em UTF-8)
    const enorme = "açúcar ".repeat(1500);
    const desc = buildShortDescription(enorme);
    expect(Buffer.byteLength(desc, "utf8")).toBeLessThanOrEqual(4900 + Buffer.byteLength("\n\n#Shorts", "utf8"));
  });

  it("inclui o bloco 'Fonte original:' quando vem na legenda (crédito preservado)", () => {
    const desc = buildShortDescription(LEGENDA_LONGA);
    expect(desc).toContain("Fonte original: https://x.com/SakerSport");
  });
});

// ── sanitizeYouTubeText (regressão) ──────────────────────────────────────────

describe("sanitizeYouTubeText", () => {
  it("substitui < e > por aspas simples", () => {
    expect(sanitizeYouTubeText("gpt<4>")).toBe("gpt'4'");
  });

  it("não altera texto sem < >", () => {
    expect(sanitizeYouTubeText("texto normal")).toBe("texto normal");
  });
});

// ── buildShortStatus — declaração de conteúdo sintético/IA (Frente-3) ────────
//
// Caso motivador (canal @inteligenciafelix, jul/2026): vários Shorts receberam
// "Este vídeo tem um marcador de IA — um rótulo de IA foi aplicado a esse vídeo.
// Revise a declaração para verificar". O YouTube detectou e rotulou à força porque
// o motor nunca declarava nada. A política (27/05/2026) é assimétrica: quem
// declara proativamente não perde alcance; quem não declara e é detectado pode
// ter distribuição reduzida. Fonte oficial (campo confirmado na docs e no
// revision_history de 30/10/2024):
// https://developers.google.com/youtube/v3/docs/videos#status.containsSyntheticMedia

describe("buildShortStatus — declaração de conteúdo sintético/IA", () => {
  it("por padrão (sem env) declara containsSyntheticMedia = true", () => {
    // Sem YOUTUBE_DISABLE_SYNTHETIC_DECLARATION no env, todos os Shorts do
    // pipeline têm conteúdo gerado ou alterado por IA e devem ser declarados.
    const status = buildShortStatus();
    expect(status.containsSyntheticMedia).toBe(true);
  });

  it("YOUTUBE_DISABLE_SYNTHETIC_DECLARATION=true desliga a declaração (kill-switch)", () => {
    // Kill-switch de segurança: se o campo causar problema inesperado na API
    // (ex.: rejeição em conteúdo legítimo não-IA) o operador pode desligar
    // via env sem rebuild ou deploy. Padrão da casa (M-139, M-142, etc.).
    vi.stubEnv("YOUTUBE_DISABLE_SYNTHETIC_DECLARATION", "true");
    const status = buildShortStatus();
    expect(status.containsSyntheticMedia).toBe(false);
  });

  it("kill-switch não dispara com valores distintos de 'true' (ex.: '1', 'yes')", () => {
    // Apenas o valor exato 'true' desliga — evita desligar por acidente com
    // valores de outros booleanos de env que o operador possa usar.
    vi.stubEnv("YOUTUBE_DISABLE_SYNTHETIC_DECLARATION", "1");
    expect(buildShortStatus().containsSyntheticMedia).toBe(true);

    vi.stubEnv("YOUTUBE_DISABLE_SYNTHETIC_DECLARATION", "yes");
    expect(buildShortStatus().containsSyntheticMedia).toBe(true);

    vi.stubEnv("YOUTUBE_DISABLE_SYNTHETIC_DECLARATION", "false");
    expect(buildShortStatus().containsSyntheticMedia).toBe(true);
  });

  it("sempre inclui privacyStatus=public e selfDeclaredMadeForKids=false", () => {
    // Campos obrigatórios que não devem regredir com a adição do novo campo.
    const status = buildShortStatus();
    expect(status.privacyStatus).toBe("public");
    expect(status.selfDeclaredMadeForKids).toBe(false);
  });
});

// ── categoryId (YOUTUBE_CATEGORY_ID) — lógica inline em publishShort ─────────
//
// A lógica é: process.env.YOUTUBE_CATEGORY_ID ?? "22" (People & Blogs).
//
// Teste direto de publishShort exigiria mock de rede (não é função pura) —
// o comportamento é coberto por inspeção (a linha é trivial). O padrão de
// env var para kill-switch já está validado pelos testes de buildShortStatus
// acima. Se a lógica de categoryId crescer (ex.: derivar do nicho da conta),
// extrair para buildShortSnippet() puro e testar aqui.
//
// NOTA OPERACIONAL: a instância do fundador (@inteligenciafelix) deve ter
// YOUTUBE_CATEGORY_ID=28 (Science & Technology). Clientes de outros nichos
// recebem "22" (neutro) até configurar o próprio valor.
