// src/publish/__tests__/duplicate-guard.test.ts
//
// M-197 — trava universal anti-duplicata.
//
// As legendas e URLs abaixo são os DADOS REAIS do incidente de 04/08/2026,
// copiados do banco de produção. O limiar do guard foi calibrado contra estes
// números medidos, não contra estimativa — o teste "margem" imprime a
// distância entre a duplicata real e os posts legítimos do mesmo nicho.
import { describe, it, expect } from "vitest";
import {
  normalizeMediaKey,
  extractQuotedPost,
  candidateIdentityKeys,
  findIdentityCollision,
  expandEntityTokens,
  captionSimilarity,
  compareCaptions,
  findCaptionDuplicate,
  CAPTION_DUPLICATE_THRESHOLD,
  MIN_SHARED_TOKENS,
  evaluateDuplicateBlock,
  type ExistingPost as ExistingPostShape,
} from "../duplicate-guard.js";
import { extractStrongTokens } from "../../intelligence/topic-overlap.js";

// ── dados reais do incidente ───────────────────────────────────────────────
const VIDEO_A =
  "https://video.twimg.com/amplify_video/2084093069323104256/vid/avc1/3840x2160/jsdhQtMnfSCXKDzY.mp4?tag=29";
const VIDEO_B = VIDEO_A; // byte a byte idêntico no banco — é o mesmo clipe

const TITULO_A = `anthropic: "oh, you wonder if mitochondria are the powerhouse of the cell? we just flagged you as a potential bioterrorist and banned your account"

quern: "yes! also, here's automated protein research while we design a new chip for you! have fun 🥰"

[post citado] Meet Qwen3.8-Max: A New Bar for Coding and Cowork.`;

const TITULO_B = `Crazy: In Alibaba's announcement video for Qwen 3.8, the company mocks the US and openly challenges it.

The video shows Qwen 3.8 working on new chips for twelve hours. Why chips? As is well known, this remains China's biggest bottleneck.

[post citado] Meet Qwen3.8-Max: A New Bar for Coding and Cowork.`;

const LEGENDA_A = `Enquanto a Anthropic bane usuários, a China surpreende com sua IA.
O Qwen 3.8-Max oferece pesquisa de proteínas automatizada e design autônomo de chips, elevando o nível para codificação e colaboração.
O que você acha dessa diferença de abordagem?`;

const LEGENDA_B = `Alibaba choca ao debochar e desafiar os EUA em vídeo do Qwen3.8-Max! A empresa mostra a IA trabalhando em chips por doze horas, uma clara declaração de batalha sobre o domínio da IA. O vídeo ainda alude ao trabalho do Google com proteínas, indicando que a China está no mesmo nível.
O que você acha dessa rivalidade na IA?`;

// Posts legítimos e DISTINTOS, também reais (mesma conta, mesmo nicho, dias
// vizinhos). São o controle: se o guard bloquear qualquer um destes contra os
// outros, ele é agressivo demais e vai esvaziar a fila.
const LEGITIMOS = [
  {
    id: "517fcee4",
    caption:
      "Grok virou um construtor de apps no seu telefone! Com o novo Build Mode, você descreve um site, ele constrói e publica na hora.",
  },
  {
    id: "11dbb596",
    caption:
      "Acha que vídeo de IA não pode ser engraçado? Então prepare-se para este viral que está provando o contrário.",
  },
  {
    id: "4fa53ff5",
    caption:
      "Prepare-se: a nova atualização do Grok Imagine 1.5 é 'wild'! O update da ferramenta está realmente impressionando.",
  },
  {
    id: "9374bab5",
    caption:
      "O próximo modelo da OpenAI já está quebrando recordes em matemática e ciência da computação! Um resultado interno mostrou 10 novos avanços.",
  },
];

describe("M-197 camada 1 — identidade exata", () => {
  it("o mesmo vídeo é reconhecido apesar da query string variável", () => {
    // ?tag=29 varia entre respostas da API para o MESMO arquivo.
    expect(normalizeMediaKey(VIDEO_A)).toBe(normalizeMediaKey(VIDEO_B + "&x=1"));
    expect(normalizeMediaKey(VIDEO_A)).toContain("2084093069323104256");
  });

  it("vídeo ausente não vira chave (senão todo candidato sem vídeo colidiria)", () => {
    expect(normalizeMediaKey(null)).toBeNull();
    expect(normalizeMediaKey("")).toBeNull();
    expect(normalizeMediaKey("   ")).toBeNull();
  });

  it("extrai o post citado — idêntico nos dois, embora os textos externos não sejam", () => {
    const qa = extractQuotedPost(TITULO_A);
    const qb = extractQuotedPost(TITULO_B);
    expect(qa).toBeTruthy();
    expect(qa).toBe(qb);
    expect(qa).toContain("qwen3.8-max");
  });

  it("título sem citação não produz chave de quote", () => {
    expect(extractQuotedPost("post normal sem citação nenhuma")).toBeNull();
    expect(extractQuotedPost(null)).toBeNull();
    // Citação curta demais identificaria qualquer coisa por acidente.
    expect(extractQuotedPost("texto\n\n[post citado] ok")).toBeNull();
  });

  it("PEGA O CASO REAL: os dois candidatos do Qwen colidem", () => {
    const a = { videoUrl: VIDEO_A, title: TITULO_A, sourceUrl: "https://x.com/IterIntellectus/status/2084174588586414247" };
    const b = { videoUrl: VIDEO_B, title: TITULO_B, sourceUrl: "https://x.com/kimmonismus/status/2084191401965666669" };
    const col = findIdentityCollision(b, [a]);
    expect(col, "os dois quote-tweets do mesmo anúncio deveriam colidir").not.toBeNull();
    // Colide pelo vídeo, que é o sinal mais forte.
    expect(col!.key.startsWith("media:")).toBe(true);
  });

  it("candidatos genuinamente diferentes NÃO colidem", () => {
    const a = { videoUrl: VIDEO_A, title: TITULO_A, sourceUrl: "https://x.com/a/status/1" };
    const outro = {
      videoUrl: "https://video.twimg.com/amplify_video/9999999999/vid/avc1/720x1280/ZZZ.mp4?tag=29",
      title: "Grok just turned your phone into an app builder.",
      sourceUrl: "https://x.com/minchoi/status/2083706485956071451",
    };
    expect(findIdentityCollision(outro, [a])).toBeNull();
  });

  it("candidato sem vídeo e sem citação não colide com ninguém (não inventa chave)", () => {
    const vazio = { videoUrl: null, title: "texto solto", sourceUrl: "" };
    expect(findIdentityCollision(vazio, [{ videoUrl: VIDEO_A, title: TITULO_A }])).toBeNull();
  });
});

describe("M-197 camada 2 — semelhança da legenda final", () => {
  it("a tokenização do M-185 sozinha NÃO liga as grafias do modelo", () => {
    // Este é o defeito que a expansão conserta — documentado como teste pra
    // ninguém "simplificar" a expansão achando que era redundante.
    const t1 = extractStrongTokens("Qwen3.8-Max");
    const t2 = extractStrongTokens("Qwen 3.8");
    expect(t1.some((t) => t2.includes(t))).toBe(false);
  });

  it("a expansão de entidade liga qwen3.8-max ↔ qwen 3.8 ↔ qwen38max", () => {
    const e1 = expandEntityTokens(extractStrongTokens("Qwen3.8-Max"));
    const e2 = expandEntityTokens(extractStrongTokens("#qwen38max"));
    expect(e1).toContain("qwen");
    expect(e2).toContain("qwen");
  });

  it("a expansão só ADICIONA (nada que casava deixa de casar)", () => {
    const base = extractStrongTokens("Alibaba desafia os EUA com chips");
    const exp = expandEntityTokens(base);
    for (const t of base) expect(exp).toContain(t);
  });

  it("PEGA O CASO REAL: as duas legendas do Qwen passam das DUAS condições", () => {
    const { score, shared } = compareCaptions(LEGENDA_A, LEGENDA_B);
    expect(score, `proporção medida: ${score.toFixed(3)}`).toBeGreaterThanOrEqual(
      CAPTION_DUPLICATE_THRESHOLD
    );
    expect(
      shared.length,
      `tokens comuns medidos (${shared.length}): ${shared.join(" ")}`
    ).toBeGreaterThanOrEqual(MIN_SHARED_TOKENS);
    // Os termos que denunciam a duplicata precisam ser de CONTEÚDO, não só
    // boilerplate de CTA — senão o guard estaria acertando por acidente.
    expect(shared).toEqual(expect.arrayContaining(["qwen", "chips", "china"]));
  });

  it("MARGEM: a separação está na CONTAGEM, não na proporção", () => {
    // Documenta o número que decidiu o design. A proporção sozinha dava 0.375
    // (duplicata) contra 0.250 (pior falso) — 0.05 de folga, apertado demais.
    // A contagem dá 9 contra 2.
    const dup = compareCaptions(LEGENDA_A, LEGENDA_B);

    let piorFalso = 0;
    let onde = "";
    const todos: Array<[string, string, string]> = [
      ...LEGITIMOS.map((p): [string, string, string] => [`A×${p.id}`, LEGENDA_A, p.caption]),
      ...LEGITIMOS.map((p): [string, string, string] => [`B×${p.id}`, LEGENDA_B, p.caption]),
    ];
    for (let i = 0; i < LEGITIMOS.length; i++) {
      for (let j = i + 1; j < LEGITIMOS.length; j++) {
        todos.push([
          `${LEGITIMOS[i].id}×${LEGITIMOS[j].id}`,
          LEGITIMOS[i].caption,
          LEGITIMOS[j].caption,
        ]);
      }
    }
    for (const [nome, x, y] of todos) {
      const n = compareCaptions(x, y).shared.length;
      if (n > piorFalso) {
        piorFalso = n;
        onde = nome;
      }
    }

    expect(
      dup.shared.length,
      `duplicata ${dup.shared.length} tokens vs pior falso ${piorFalso} (${onde})`
    ).toBeGreaterThan(piorFalso * 2);
    // E o pior falso precisa ficar abaixo do corte, com folga.
    expect(piorFalso).toBeLessThan(MIN_SHARED_TOKENS);
  });

  it("nenhum post legítimo é bloqueado contra os outros", () => {
    for (const alvo of LEGITIMOS) {
      const outros = LEGITIMOS.filter((p) => p.id !== alvo.id);
      expect(
        findCaptionDuplicate(alvo.caption, outros),
        `${alvo.id} foi bloqueado indevidamente`
      ).toBeNull();
    }
  });

  it("bloqueia a legenda B quando a A já está publicada", () => {
    const v = findCaptionDuplicate(LEGENDA_B, [
      { id: "ee92b8f5", caption: LEGENDA_A },
      ...LEGITIMOS,
    ]);
    expect(v).not.toBeNull();
    expect(v!.duplicateOfId).toBe("ee92b8f5");
    // M-202 — a mensagem mudou: não barra mais, avisa.
    expect(v!.reason).toContain("[Semelhança]");
  });

  it("escolhe o MAIS parecido quando há vários acima do limiar", () => {
    const quaseIgual = LEGENDA_A.replace("Anthropic", "Anthropic AI");
    const v = findCaptionDuplicate(LEGENDA_A, [
      { id: "parecido", caption: LEGENDA_B },
      { id: "quase-identico", caption: quaseIgual },
    ]);
    expect(v!.duplicateOfId).toBe("quase-identico");
  });

  it("legenda vazia ou sem tokens fortes NÃO bloqueia (conservador)", () => {
    expect(findCaptionDuplicate("", LEGITIMOS)).toBeNull();
    expect(findCaptionDuplicate(null, LEGITIMOS)).toBeNull();
    expect(findCaptionDuplicate("a e o de da", LEGITIMOS)).toBeNull();
  });

  it("lista de recentes vazia nunca bloqueia", () => {
    expect(findCaptionDuplicate(LEGENDA_A, [])).toBeNull();
  });
});

// ============================================================
// M-197 — CAMADA 2 no publish: a DECISÃO e o EFEITO.
//
// Estes testes cobrem a lacuna que o módulo puro sozinho deixava: não bastava
// saber que `findCaptionDuplicate` acha a duplicata — o que vai ao banco é o
// objeto do `.set()`, e é ele que o dono lê no card como motivo da falha.
// `evaluateDuplicateBlock` devolve exatamente esse objeto, então o teste trava
// o efeito real e não uma aproximação.
// ============================================================
describe("M-197 camada 2 — decisão de bloqueio no publish", () => {
  it("libera quando não há duplicata (null = pode publicar)", () => {
    expect(
      evaluateDuplicateBlock({ id: "novo", caption: LEGITIMOS[0].caption }, LEGITIMOS.slice(1))
    ).toBeNull();
  });

  it("bloqueia com status 'failed' e motivo legível pro dono", () => {
    const r = evaluateDuplicateBlock({ id: "b", caption: LEGENDA_B }, [
      { id: "a", caption: LEGENDA_A },
    ]);
    expect(r).not.toBeNull();
    // O EFEITO exato que vai pro .set() do update.
    expect(r!.update.status).toBe("failed");
    // M-202 — o publish não usa mais este `update` para barrar (a duplicata
    // virou aviso), mas a função segue devolvendo o efeito para quem quiser
    // uma política mais dura. O texto acompanha a mudança.
    expect(r!.update.failureReason).toContain("[Semelhança]");
    // E precisa mostrar os termos, pra decisão auditável.
    expect(r!.update.failureReason).toMatch(/qwen|chips|china/);
  });

  it("REPRODUZ O INCIDENTE: dois posts do mesmo lote, o segundo é barrado", () => {
    // Foi assim que aconteceu — os dois nasceram do MESMO run do enqueue e
    // foram reservados juntos pelo publish. O loop processa em sequência e o
    // primeiro já está 'published' quando o segundo é avaliado, que é o motivo
    // de a consulta dos recentes viver DENTRO do loop.
    const lote = [
      { id: "a29c6e34", caption: LEGENDA_B }, // publicado 18:03
      { id: "ee92b8f5", caption: LEGENDA_A }, // publicado 21:12
    ];
    const jaPublicados: ExistingPostShape[] = [...LEGITIMOS];
    const resultados: string[] = [];

    for (const pub of lote) {
      const bloqueio = evaluateDuplicateBlock(pub, jaPublicados);
      if (bloqueio) {
        resultados.push(`${pub.id}:BLOQUEADO`);
        continue;
      }
      resultados.push(`${pub.id}:publicado`);
      jaPublicados.push({ id: pub.id, caption: pub.caption });
    }

    expect(resultados).toEqual(["a29c6e34:publicado", "ee92b8f5:BLOQUEADO"]);
  });

  it("o primeiro do lote NUNCA é bloqueado (não some com os dois)", () => {
    // Regressão importante: uma trava que barra os dois é pior que o bug —
    // some com a notícia inteira em vez de publicá-la uma vez.
    const primeiro = evaluateDuplicateBlock({ id: "a", caption: LEGENDA_A }, []);
    expect(primeiro).toBeNull();
  });

  it("post legítimo passa mesmo com vários publicados na janela", () => {
    const r = evaluateDuplicateBlock(
      { id: "novo", caption: "Grok virou um construtor de apps no seu telefone! Com o novo Build Mode, você descreve um site." },
      [{ id: "a", caption: LEGENDA_A }, { id: "b", caption: LEGENDA_B }, ...LEGITIMOS.slice(1)]
    );
    expect(r).toBeNull();
  });
});

// ============================================================
// M-197b — FALSO POSITIVO EM PRODUÇÃO: o crédito da fonte fabricava a
// interseção.
//
// CASO REAL (07/08/2026): o post do MiniMax-H3 foi BLOQUEADO como duplicata de
// um sobre "Kids Now Vs Me Back Then" — assuntos sem nenhuma relação. Os 6
// "termos em comum" registrados no failure_reason eram:
//   video, via, fonte, original, https, status
// TODOS do bloco que o motor anexa em todo post do radar. Boilerplate presente
// em 100% das legendas é o pior insumo possível numa métrica de semelhança:
// fabrica interseção onde não existe assunto comum.
//
// O M-160 já tinha aprendido isso na trava de CTA (o crédito com URL real
// disparava "url-inventada") e criou o stripSystemAppends. Eu não o usei aqui.
//
// As legendas abaixo são as EXATAS do banco, com os appends.
// ============================================================
const MINIMAX_REAL = `O MiniMax-H3 chegou: um modelo de vídeo de 33B com áudio estéreo sincronizado, rodando em uma única RTX 5090.
Ele combina texto, imagem, vídeo e áudio para criar e editar clipes de até 15 segundos.
Porém, apesar de ser chamado de "open source", partes cruciais são server-side e seu uso é proibido legalmente na UE, EUA e outros.
Isso muda sua visão sobre o que é de fato "aberto" no universo da IA?

🎥 via @kimmonismus — X

Fonte original: https://x.com/kimmonismus/status/2084229681012711598`;

const KIDS_REAL = `Uma nova comparação "Kids Now Vs Me Back Then" surge.
Ela questiona o que será o próximo iPhone.
É um olhar sobre as expectativas de cada geração.

🎥 via Ramo Akh — YouTube

Fonte original: https://www.youtube.com/watch?v=3q49joWbIco`;

describe("M-197b — appends do motor não contam como assunto", () => {
  it("REGRESSÃO: MiniMax-H3 × Kids Now NÃO é duplicata", () => {
    // Foi este bloqueio que custou um post de verdade em 07/08.
    const v = findCaptionDuplicate(MINIMAX_REAL, [
      { id: "525af58c", caption: KIDS_REAL },
    ]);
    expect(
      v,
      `bloqueado indevidamente: ${v?.shared.join(", ") ?? ""}`
    ).toBeNull();
  });

  it("os termos do crédito somem da comparação", () => {
    const { shared } = compareCaptions(MINIMAX_REAL, KIDS_REAL);
    for (const lixo of ["via", "fonte", "original", "https", "status"]) {
      expect(shared, `"${lixo}" veio do append, não do assunto`).not.toContain(lixo);
    }
  });

  it("a duplicata VERDADEIRA continua sendo pega (não afrouxei a trava)", () => {
    // O caso Qwen tinha os mesmos appends e ainda assim é duplicata real —
    // o que a une é o assunto, não o boilerplate.
    const comAppend = (c: string, autor: string) =>
      `${c}\n\n🎥 via @${autor} — X\n\nFonte original: https://x.com/${autor}/status/123`;
    const v = findCaptionDuplicate(comAppend(LEGENDA_B, "kimmonismus"), [
      { id: "ee92b8f5", caption: comAppend(LEGENDA_A, "IterIntellectus") },
    ]);
    expect(v, "a duplicata real do Qwen deixou de ser detectada").not.toBeNull();
    expect(v!.shared).toEqual(expect.arrayContaining(["qwen"]));
  });
});

// ============================================================
// M-202 — VOCABULÁRIO DO NICHO NÃO É ASSUNTO.
//
// CASO REAL (08/08): o post do Seedance 2.5 no CapCut foi BARRADO como
// duplicata por "4 termos em comum: criar, segundos, audio, sincronizado".
// Nenhum é assunto — é o vocabulário que toda legenda sobre vídeo com IA usa.
//
// Duas coisas mudaram por causa disso:
//   1. esses termos saem da comparação (DOMAIN_STOPWORDS);
//   2. a duplicata deixou de BARRAR no publish e passou a ser evitada na
//      escolha do candidato, onde ainda existe alternativa. 06/08 e 08/08
//      fecharam com ZERO publicações porque o post morria no fim da esteira
//      e nada entrava no lugar.
// ============================================================
const SEEDANCE_CAPCUT = `O Seedance 2.5 no CapCut está insano. Agora ele permite criar vídeos de até 15 segundos com áudio sincronizado direto no editor.`;
const ANIMACAO_IA = `Uma das animações de IA mais legais já vistas foi criada com um fluxo de trabalho aberto, gerando cenas de 10 segundos com áudio sincronizado.`;

describe("M-202 — vocabulário do domínio não conta como assunto", () => {
  it("REGRESSÃO: Seedance/CapCut × animação de IA NÃO é duplicata", () => {
    // Foi este barramento que deixou o slot das 14:54 vazio em 08/08.
    const v = findCaptionDuplicate(SEEDANCE_CAPCUT, [
      { id: "outro", caption: ANIMACAO_IA },
    ]);
    expect(
      v,
      `barrado indevidamente por: ${v?.shared.join(", ") ?? ""}`
    ).toBeNull();
  });

  it("os termos genéricos do nicho somem da comparação", () => {
    const { shared } = compareCaptions(SEEDANCE_CAPCUT, ANIMACAO_IA);
    for (const generico of ["criar", "segundos", "audio", "sincronizado", "video"]) {
      expect(shared, `"${generico}" é vocabulário do nicho, não assunto`).not.toContain(
        generico
      );
    }
  });

  it("mas a duplicata REAL do Qwen continua sendo detectada", () => {
    // A régua ficou mais exigente, não cega: nomes próprios seguem contando.
    const v = findCaptionDuplicate(LEGENDA_B, [{ id: "a", caption: LEGENDA_A }]);
    expect(v, "afrouxei demais — a duplicata real escapou").not.toBeNull();
    expect(v!.shared).toEqual(expect.arrayContaining(["qwen"]));
  });

  it("nome próprio atravessa idioma (título EN × legenda PT)", () => {
    // É isto que permite verificar na ENTRADA: o candidato tem título em
    // inglês e o post recente tem legenda em português. O que casa são as
    // entidades — e é o que o M-185 sozinho não conseguia enxergar.
    const tituloEN = `Alibaba's Qwen 3.8 mocks the US in announcement video about chips`;
    const legendaPT = `Alibaba choca ao debochar dos EUA em vídeo do Qwen3.8-Max sobre chips e proteínas na China`;
    const { shared } = compareCaptions(tituloEN, legendaPT);
    expect(shared, `comuns: ${shared.join(", ")}`).toEqual(
      expect.arrayContaining(["alibaba", "qwen"])
    );
  });

  it("o aviso não fala mais em bloquear (o post SAI)", () => {
    const v = findCaptionDuplicate(LEGENDA_B, [{ id: "a", caption: LEGENDA_A }]);
    expect(v!.reason).toContain("[Semelhança]");
    expect(v!.reason).toContain("FOI publicado");
    expect(v!.reason).not.toContain("Revise antes de aprovar");
  });
});
