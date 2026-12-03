// src/media/__tests__/tweet-reel-amostras.test.ts
//
// Fase 14 (3d) — as contas PURAS das amostras que o dono aprova antes de ligar
// o vídeo novo (harness _amostras-3d.harness.test.ts): os três quadros, o
// instante da comparação, o mesmo instante do conteúdo no reel antigo, a
// cobertura da legenda queimada pela fala medida pelo detector e — revisão do
// 3d — a sincronia pelo CONTEÚDO, contra a transcrição do Whisper local.
import { describe, it, expect } from "vitest";
import {
  AMOSTRA_ANTES_DO_FIM,
  AMOSTRA_ATRASO_TOLERADO,
  AMOSTRA_JANELA_DO_ATRASO,
  AMOSTRA_JANELA_DO_CONTEUDO,
  AMOSTRA_QUADRO_DA_ABERTURA,
  AMOSTRA_SEMELHANCA_MINIMA,
  instanteDaComparacao,
  instanteNoAntigo,
  palavrasNoReel,
  quadrosDaAmostra,
  semelhancaDePalavras,
  sincroniaDaLegenda,
  sincroniaPeloConteudo,
  trechosNoReel,
  type PalavraFalada,
} from "../tweet-reel-amostras.js";
import { deslocarTelas } from "../tweet-reel-abertura.js";

describe("quadrosDaAmostra — logo depois da abertura, o meio e 2 s antes do fim", () => {
  it("num reel de 56,133 s (o 1159a6c5 com a abertura no resultado)", () => {
    expect(quadrosDaAmostra(56.133)).toEqual({ abertura: 1, meio: 28.067, fim: 54.133 });
  });

  it("o quadro do fim cai na janela do card final (os 2 s antes dos 0,3 s de respiro)", () => {
    const { fim } = quadrosDaAmostra(82.9);
    expect(fim).toBeCloseTo(82.9 - AMOSTRA_ANTES_DO_FIM, 6);
    expect(AMOSTRA_QUADRO_DA_ABERTURA).toBe(1);
  });

  it("reel curtíssimo: os instantes ficam dentro do vídeo e na ordem", () => {
    const q = quadrosDaAmostra(3);
    expect(q.abertura).toBe(0.75);
    expect(q.meio).toBe(1.5);
    expect(q.fim).toBe(1.5);
    expect(q.abertura).toBeLessThanOrEqual(q.meio);
    expect(q.fim).toBeLessThan(3);
  });

  it("duração inválida lança (sem duração não há o que mostrar)", () => {
    expect(() => quadrosDaAmostra(0)).toThrow(RangeError);
    expect(() => quadrosDaAmostra(Number.NaN)).toThrow(RangeError);
    expect(() => quadrosDaAmostra(-1)).toThrow(RangeError);
  });
});

describe("instanteDaComparacao — o meio do reel, ou a tela de legenda mais perto dele", () => {
  it("sem legenda: o meio", () => {
    expect(instanteDaComparacao(59.133)).toBe(29.567);
    expect(instanteDaComparacao(59.133, [])).toBe(29.567);
  });

  it("com legenda: o meio da tela cujo meio está mais perto do meio do reel", () => {
    const telas = [
      { start: 2, end: 5, lines: ["a"] },
      { start: 38, end: 41, lines: ["b"] }, // meio 39,5 — 1,5 s do meio (41)
      { start: 44, end: 46, lines: ["c"] }, // meio 45 — 4 s
    ];
    expect(instanteDaComparacao(82, telas)).toBe(39.5);
  });

  it("tela curta demais (pisca) não entra; tela que passa do fim é aparada", () => {
    const telas = [
      { start: 29.6, end: 30.2, lines: ["curta"] },
      { start: 10, end: 14, lines: ["longe"] },
      { start: 55, end: 70, lines: ["passa do fim"] }, // vira 55–60, meio 57,5
    ];
    expect(instanteDaComparacao(60, telas)).toBe(12);
    expect(instanteDaComparacao(60, [telas[0], telas[2]])).toBe(57.5);
  });

  it("duração inválida lança", () => {
    expect(() => instanteDaComparacao(0, [])).toThrow(RangeError);
  });
});

describe("instanteNoAntigo — o mesmo quadro do clipe no reel antigo", () => {
  it("sem corte, o mesmo instante", () => {
    expect(instanteNoAntigo(12.5, 0)).toBe(12.5);
  });

  it("com a abertura no resultado aos 3 s, o antigo está 3 s à frente", () => {
    expect(instanteNoAntigo(10, 3)).toBe(13);
    expect(instanteNoAntigo(0, 3)).toBe(3);
  });

  it("o antigo também pode ter começado depois do início do clipe", () => {
    expect(instanteNoAntigo(10, 3, 1.5)).toBe(11.5);
    expect(instanteNoAntigo(0, 0, 2)).toBe(0); // nunca antes do começo do antigo
  });
});

describe("trechosNoReel — a fala do clipe no tempo do reel", () => {
  const trechos = [
    { start: 0.4, end: 2.6 },
    { start: 2.9, end: 7.2 },
    { start: 80, end: 84 },
  ];

  it("sem corte, os trechos ficam e o que passa do fim do reel é aparado", () => {
    expect(trechosNoReel(trechos, 0, 82.9)).toEqual([
      { start: 0.4, end: 2.6 },
      { start: 2.9, end: 7.2 },
      { start: 80, end: 82.9 },
    ]);
  });

  it("com o reel começando aos 3 s: volta 3 s, o que ficou antes some e o que atravessa é aparado", () => {
    expect(trechosNoReel(trechos, 3, 79.9)).toEqual([
      { start: 0, end: 4.2 },
      { start: 77, end: 79.9 },
    ]);
  });

  it("trecho inválido é ignorado", () => {
    expect(
      trechosNoReel(
        [
          { start: 5, end: 4 },
          { start: Number.NaN, end: 1 },
          { start: 1, end: 2 },
        ],
        0,
        10
      )
    ).toEqual([{ start: 1, end: 2 }]);
  });
});

describe("sincroniaDaLegenda — a legenda queimada contra a fala medida", () => {
  it("legenda em cima da fala: tudo coberto, atraso pequeno", () => {
    const telas = [
      { start: 0.5, end: 3, lines: ["Olá"] },
      { start: 3, end: 6, lines: ["mundo"] },
    ];
    const trechos = [{ start: 0.3, end: 6 }];
    const s = sincroniaDaLegenda(telas, trechos);
    expect(s.telas).toBe(2);
    expect(s.segundosDeTela).toBe(5.5);
    expect(s.segundosDeFala).toBe(5.7);
    expect(s.telaComFala).toBe(1);
    expect(s.falaComTela).toBe(0.965);
    expect(s.atrasos).toEqual([0.2]);
    expect(s.atrasoMediano).toBe(0.2);
  });

  it("legenda atrasada: o atraso positivo aparece e a tela invade o silêncio", () => {
    const telas = [
      { start: 2.5, end: 5.5, lines: ["frase 1"] },
      { start: 9.5, end: 12.5, lines: ["frase 2"] },
    ];
    const trechos = [
      { start: 1, end: 4 },
      { start: 8, end: 11 },
    ];
    const s = sincroniaDaLegenda(telas, trechos);
    expect(s.atrasos).toEqual([1.5, 1.5]);
    expect(s.atrasoMediano).toBe(1.5);
    expect(s.telaComFala).toBe(0.5); // 3 dos 6 s de tela têm fala
    expect(s.falaComTela).toBe(0.5); // 3 dos 6 s de fala têm tela
  });

  it("trecho de fala sem tela na janela fica fora do atraso (e pesa na fala sem tela)", () => {
    const telas = [{ start: 0, end: 2, lines: ["a"] }];
    const trechos = [
      { start: 0.1, end: 2 },
      { start: 20, end: 24 }, // nenhuma tela até 4 s antes ou depois
    ];
    const s = sincroniaDaLegenda(telas, trechos);
    expect(s.atrasos).toEqual([-0.1]);
    expect(s.falaComTela).toBe(0.322);
    expect(AMOSTRA_JANELA_DO_ATRASO).toBe(4);
  });

  it("respiração curta (menos de 1 s) não entra no atraso", () => {
    const s = sincroniaDaLegenda([{ start: 5, end: 6, lines: ["x"] }], [{ start: 4.6, end: 5.2 }]);
    expect(s.atrasos).toEqual([]);
    expect(s.atrasoMediano).toBeNull();
  });

  it("telas que se cruzam contam uma vez; sem tela e sem fala não há fração", () => {
    const cruzadas = sincroniaDaLegenda(
      [
        { start: 0, end: 4, lines: ["a"] },
        { start: 2, end: 6, lines: ["b"] },
      ],
      []
    );
    expect(cruzadas.segundosDeTela).toBe(6);
    expect(cruzadas.telaComFala).toBe(0);
    expect(cruzadas.falaComTela).toBeNull();
    const vazia = sincroniaDaLegenda([], [{ start: 1, end: 3 }]);
    expect(vazia.telaComFala).toBeNull();
    expect(vazia.falaComTela).toBe(0);
  });

  it("depois da abertura no resultado: as telas deslocadas e a fala no tempo do reel batem", () => {
    // Clipe: fala de 3,2 a 8,7 s; a montagem corta no início da fala (3,0 s).
    const telasDoClipe = [
      { start: 1, end: 2.5, lines: ["antes do corte"] },
      { start: 3.4, end: 6, lines: ["frase inteira"] },
      { start: 6, end: 8.8, lines: ["continua"] },
    ];
    const trechosDoClipe = [{ start: 3.2, end: 8.7 }];
    const telas = deslocarTelas(telasDoClipe, 3, trechosDoClipe);
    const trechos = trechosNoReel(trechosDoClipe, 3, 30);
    const s = sincroniaDaLegenda(telas, trechos);
    expect(telas).toHaveLength(2);
    expect(s.atrasos).toEqual([0.2]);
    expect(s.telaComFala).toBeGreaterThan(0.9);
  });
});

// ── Revisão do 3d — a sincronia PELO CONTEÚDO ──────────────────────────────

/**
 * A fala de referência a partir de frases com tempo (como o Whisper as
 * devolve por segmento): as palavras repartidas por igual dentro de cada uma.
 */
function falaDasFrases(frases: ReadonlyArray<readonly [number, number, string]>): PalavraFalada[] {
  return frases.flatMap(([inicio, fim, texto]) => {
    const palavras = texto.split(" ");
    const passo = (fim - inicio) / palavras.length;
    return palavras.map((p, i) => ({
      texto: p,
      start: Math.round((inicio + i * passo) * 100) / 100,
      end: Math.round((inicio + (i + 1) * passo) * 100) / 100,
    }));
  });
}

function telasDe(lista: ReadonlyArray<readonly [number, number, string]>) {
  return lista.map(([start, end, texto]) => ({ start, end, lines: [texto] }));
}

describe("semelhancaDePalavras — o parentesco de uma palavra da legenda com uma dita", () => {
  it("iguais sem acento e sem caixa valem 1; números só com o mesmo número", () => {
    expect(semelhancaDePalavras("vídeos", "videos")).toBe(1);
    expect(semelhancaDePalavras("Embo", "EMBO,")).toBe(1);
    expect(semelhancaDePalavras("110", "110")).toBe(1);
    expect(semelhancaDePalavras("110", "120")).toBe(0);
    // Ano parecido não é o mesmo ano (pelos trigramas daria 0,5).
    expect(semelhancaDePalavras("2025", "2026")).toBe(0);
  });

  it("cognatos passam do mínimo; palavras sem parentesco, não", () => {
    for (const [pt, en] of [
      ["robôs", "robots"],
      ["imaginação", "imagination"],
      ["força", "force"],
      ["massa", "mass"],
      ["generalizado", "generalize"],
      ["específicas", "specific"],
      ["completando", "completing"],
    ]) {
      expect(semelhancaDePalavras(pt, en), `${pt}/${en}`).toBeGreaterThanOrEqual(AMOSTRA_SEMELHANCA_MINIMA);
    }
    expect(semelhancaDePalavras("física", "physics")).toBeLessThan(AMOSTRA_SEMELHANCA_MINIMA);
    expect(semelhancaDePalavras("mundo", "world")).toBe(0);
    // Abaixo de 4 letras só vale a palavra igual ("IA" não é "AI").
    expect(semelhancaDePalavras("IA", "AI")).toBe(0);
  });
});

describe("palavrasNoReel — a fala de referência no tempo do reel", () => {
  const palavras = [
    { texto: "Before", start: 1, end: 1.5 },
    { texto: "Embo", start: 3.2, end: 3.6 },
    { texto: "robots", start: 10, end: 10.4 },
    { texto: "end", start: 59.9, end: 60.4 },
  ];

  it("sem corte, ficam todas; com o reel começando aos 3 s, voltam 3 s e as de antes saem", () => {
    expect(palavrasNoReel(palavras, 0, 82)).toHaveLength(4);
    expect(palavrasNoReel(palavras, 3, 57)).toEqual([
      { texto: "Embo", start: 0.2, end: 0.6 },
      { texto: "robots", start: 7, end: 7.4 },
      { texto: "end", start: 56.9, end: 57 },
    ]);
  });

  it("a palavra dita depois do fim do reel sai; palavra inválida é ignorada", () => {
    expect(palavrasNoReel(palavras, 0, 50).map((p) => p.texto)).toEqual(["Before", "Embo", "robots"]);
    expect(palavrasNoReel([{ texto: "x", start: Number.NaN, end: 1 }], 0, 10)).toEqual([]);
  });

  it("a palavra que começa meio segundo antes do início do reel também sai (o reel não a tem)", () => {
    expect(palavrasNoReel([{ texto: "quase", start: 2.5, end: 2.9 }], 3, 57)).toEqual([]);
    expect(palavrasNoReel([{ texto: "junto", start: 3, end: 3.4 }], 3, 57)).toEqual([{ texto: "junto", start: 0, end: 0.4 }]);
  });
});

describe("sincroniaPeloConteudo — a legenda contra a fala transcrita pelo Whisper local", () => {
  // Fala CONTÍNUA de 0 a 26 s, uma frase a cada 2 s (sem pausa: o detector
  // de fala vê um trecho só).
  const FALA = falaDasFrases([
    [0, 2, "Our humanoid robots learn physics"],
    [2, 4, "from videos on the internet."],
    [4, 6, "When one object pushes another object, it moves too."],
    [6, 8, "The model calculates friction and mass"],
    [8, 10, "to predict the velocity."],
    [10, 12, "Robots improve in their imagination"],
    [12, 14, "instead of failing in the real world."],
    [14, 16, "As a result, they become robust"],
    [16, 18, "to unexpected situations in deployments."],
    [18, 20, "Each robot completes the task"],
    [20, 22, "Other companies build specific models,"],
    [22, 24, "but we chose a general approach."],
    [24, 26, "Join our robotics laboratory."],
  ]);
  const UM_TRECHO = [{ start: 0, end: 26 }];

  // O caso do 9f87b6f4 (revisão do 3d): as telas DERIVAM 4 s (a do "internet"
  // fica na tela até os 10 s, e cada frase seguinte entra 4 s depois de ser
  // dita) e DUAS frases somem — a do objeto empurrado e a do "as a result" —,
  // que é onde a legenda volta para o tempo. As telas são seguidas, sem vão.
  const DERIVANDO = telasDe([
    [0, 2, "Nossos robôs humanoides aprendem física"],
    [2, 10, "com vídeos da internet."],
    [10, 12, "O modelo calcula atrito e massa"],
    [12, 14, "para prever a velocidade."],
    [14, 16, "Os robôs melhoram na imaginação"],
    [16, 18, "em vez de falhar no mundo real."],
    [18, 20, "Cada robô completa a tarefa."],
    [20, 22, "Outras empresas criam modelos específicos,"],
    [22, 24, "mas escolhemos uma abordagem geral."],
    [24, 26, "Venha para o nosso laboratório de robótica."],
  ]);

  it("a cobertura do detector não vê a deriva: ~100% e atraso 0 num trecho contínuo de fala", () => {
    const cobertura = sincroniaDaLegenda(DERIVANDO, UM_TRECHO);
    expect(cobertura.telaComFala).toBe(1);
    expect(cobertura.falaComTela).toBe(1);
    expect(cobertura.atrasoMediano).toBe(0);
  });

  it("telas derivando 4 s e duas frases puladas: FORA DO TEMPO, com o trecho atrasado e as duas frases", () => {
    const s = sincroniaPeloConteudo(DERIVANDO, FALA);
    expect(s.veredito).toBe("fora-do-tempo");
    // As quatro telas que entram depois da fala; o atraso medido é um piso
    // (a palavra parente vem no meio da frase), entre 2,3 e 4 s.
    const atrasadas = s.porTela.filter((t) => (t.atraso ?? 0) > AMOSTRA_ATRASO_TOLERADO);
    expect(atrasadas.map((t) => t.start)).toEqual([10, 12, 14, 16]);
    for (const t of atrasadas) {
      expect(t.atraso).toBeGreaterThanOrEqual(2.3);
      expect(t.atraso).toBeLessThanOrEqual(4);
    }
    expect(s.atrasadas).toBe(4);
    expect(s.adiantadas).toBe(0);
    expect(s.foraDoTempo).toEqual([{ start: 10, end: 18, telas: 4, pior: s.maiorAtraso }]);
    // As que estão no tempo (antes e depois da deriva) ficam em 0.
    for (const inicio of [0, 2, 18, 20, 22, 24]) {
      expect(s.porTela.find((t) => t.start === inicio)?.atraso, `tela dos ${inicio} s`).toBe(0);
    }
    // As duas frases que nenhuma tela mostra.
    expect(s.lacunas).toHaveLength(2);
    expect(s.lacunas[0].falado).toContain("When one object pushes another object, it moves too.");
    expect(s.lacunas[0].start).toBeGreaterThanOrEqual(3.6);
    expect(s.lacunas[0].end).toBeLessThanOrEqual(6.4);
    expect(s.lacunas[1].falado).toContain("As a result, they become robust to unexpected situations in deployments.");
    expect(s.lacunas[1].legendado).not.toMatch(/resultado|robust/i);
  });

  it("a mesma fala com a legenda no tempo e sem frase pulada: NO TEMPO", () => {
    const s = sincroniaPeloConteudo(
      telasDe([
        [0, 2, "Nossos robôs humanoides aprendem física"],
        [2, 4, "com vídeos da internet."],
        [4, 6, "Quando um objeto empurra outro objeto, ele se move também."],
        [6, 8, "O modelo calcula atrito e massa"],
        [8, 10, "para prever a velocidade."],
        [10, 12, "Os robôs melhoram na imaginação"],
        [12, 14, "em vez de falhar no mundo real."],
        [14, 16, "Como resultado, eles ficam robustos"],
        [16, 18, "a situações inesperadas nas implantações."],
        [18, 20, "Cada robô completa a tarefa."],
        [20, 22, "Outras empresas criam modelos específicos,"],
        [22, 24, "mas escolhemos uma abordagem geral."],
        [24, 26, "Venha para o nosso laboratório de robótica."],
      ]),
      FALA
    );
    expect(s.veredito).toBe("no-tempo");
    expect(s.atrasadas + s.adiantadas).toBe(0);
    expect(s.lacunas).toEqual([]);
    expect(s.telasComAncora).toBeGreaterThanOrEqual(10);
  });

  it("o caso real (9f87b6f4, 13–49 s): a resposta guardada do gemini-2.5-flash atrasa até 5 s e pula duas frases", () => {
    // O Whisper local (faster-whisper small) por frase e as telas do reel novo.
    const fala = falaDasFrases([
      [13.82, 17.18, "So they tend to fail when interacting with new objects or new environments."],
      [17.48, 20.36, "So we first pre-train on videos at internet scale."],
      [20.94, 25.38, "And by predicting video, the model learns a lot about physics and object interactions."],
      [25.78, 27.52, "When one object pushes another object,"],
      [27.52, 32.28, "our model needs to understand force, friction, and the mass to predict what happens next."],
      [32.54, 35.28, "World models allow robots to self-improve in their own imagination"],
      [35.28, 38.38, "instead of having to fail over and over again in the real world."],
      [38.8, 42.04, "As a result, it becomes robust to all the unexpected situations"],
      [42.04, 44.74, "that it could encounter during deployments in the world."],
      [45.14, 49.22, "I remember seeing a robot successfully completing a chore for the first time"],
    ]);
    const telas = telasDe([
      [13, 14.787, "que os modelos de IA,"],
      [14.787, 17, "então eles tendem a falhar"],
      [17, 20, "ao interagir com novos objetos ou ambientes."],
      [20, 25, "Por isso, pré-treinamos com vídeos da internet"],
      [25, 27.806, "e, ao prever vídeos, o modelo"],
      [27.806, 31, "aprende sobre física, interações,"],
      [31, 33.122, "força, atrito e massa para"],
      [33.122, 35, "prever o próximo passo."],
      [35, 38.138, "Isso permite que os robôs melhorem"],
      [38.138, 41, "sozinhos na própria imaginação,"],
      [41, 43.261, "sem precisar falhar várias"],
      [43.261, 45, "vezes no mundo real."],
      [45, 48.364, "Lembro de ver um robô completando uma"],
      [48.364, 52, "tarefa pela primeira vez e foi incrível."],
    ]);
    // A cobertura (o 93%/99% do relatório do 3d) diz que está tudo certo.
    const cobertura = sincroniaDaLegenda(telas, [
      { start: 13.89, end: 20.67 },
      { start: 21.22, end: 38.5 },
      { start: 38.85, end: 44.9 },
      { start: 45.25, end: 52 },
    ]);
    expect(cobertura.telaComFala).toBeGreaterThan(0.9);
    expect(cobertura.falaComTela).toBeGreaterThan(0.9);
    expect(Math.abs(cobertura.atrasoMediano ?? 99)).toBeLessThan(1);

    const s = sincroniaPeloConteudo(telas, fala);
    expect(s.veredito).toBe("fora-do-tempo");
    expect(s.atrasadas).toBeGreaterThanOrEqual(5);
    // "vezes no mundo real." entra 5 s depois do "real world" dito aos 37,9 s.
    expect(s.porTela.find((t) => t.texto === "vezes no mundo real.")?.atraso).toBeGreaterThan(5);
    expect(s.foraDoTempo.at(-1)).toMatchObject({ start: 35, end: 45 });
    // De volta ao tempo aos 45 s (o "robô completando" na hora).
    expect(s.porTela.find((t) => t.start === 45)?.atraso).toBe(0);
    expect(s.lacunas.map((l) => l.falado)).toEqual([
      expect.stringContaining("When one object pushes another object,"),
      expect.stringContaining("As a result, it becomes robust to all the unexpected situations"),
    ]);
  });

  it("a legenda que condensa a fala (o 'it's like, okay' que ninguém legenda) não vira frase pulada", () => {
    // RSA (2d): o Whisper e a legenda do gemini-3.1-flash-lite.
    const fala = falaDasFrases([
      [16.4, 20.34, "And what does responsible disclosure of that mean?"],
      [21.16, 26.34, "It's like, okay, you're supposed to notify the company and give it 90 days,"],
    ]);
    const s = sincroniaPeloConteudo(
      telasDe([
        [16, 20, "E o que significa divulgação responsável disso?"],
        [21, 27, "Você deve notificar a empresa e dar 90 dias."],
      ]),
      fala
    );
    expect(s.veredito).toBe("no-tempo");
    expect(s.lacunas).toEqual([]);
  });

  it("trecho longo sem âncora: resumido pela metade passa; reduzido a duas palavras é fala sem legenda", () => {
    const fala = falaDasFrases([
      [0, 2, "Our humanoid robots learn physics"],
      [2, 4, "from videos on the internet."],
      [4, 12, "We have been trying to understand how they work for years and years, all over the world, and that is a lot of reading."],
      [12, 14, "Robots improve in their imagination"],
      [14, 16, "instead of failing in the real world."],
    ]);
    const com = (meio: string) =>
      sincroniaPeloConteudo(
        telasDe([
          [0, 2, "Nossos robôs humanoides aprendem física"],
          [2, 4, "com vídeos da internet."],
          [4, 12, meio],
          [12, 14, "Os robôs melhoram na imaginação"],
          [14, 16, "em vez de falhar no mundo real."],
        ]),
        fala
      );
    // A legenda condensa (o prompt pede o sentido, não palavra por palavra).
    expect(com("Há anos tentamos entender como eles funcionam.").lacunas).toEqual([]);
    const curta = com("Há anos tentamos entender.");
    expect(curta.veredito).toBe("fora-do-tempo");
    expect(curta.lacunas).toHaveLength(1);
    expect(curta.lacunas[0].falado).toContain("all over the world, and that is a lot of reading.");
    expect(curta.lacunas[0].legendado).toBe("Há anos tentamos entender. Os");
  });

  it("palavra vazia não vira âncora: o 'really' de qualquer conversa não prende o 'real' da legenda", () => {
    expect(semelhancaDePalavras("real", "really")).toBeGreaterThanOrEqual(AMOSTRA_SEMELHANCA_MINIMA);
    const s = sincroniaPeloConteudo(telasDe([[0, 2, "Isso é real"]]), [
      { texto: "It", start: 6, end: 6.2 },
      { texto: "was", start: 6.2, end: 6.4 },
      { texto: "really", start: 6.4, end: 6.8 },
      { texto: "cool", start: 6.8, end: 7.2 },
    ]);
    expect(s.veredito).toBe("sem-medida");
  });

  it("tela que sai antes da fala: adiantada (atraso negativo)", () => {
    const fala = falaDasFrases([
      [0, 2, "Our humanoid robots learn physics"],
      [6, 8, "Friction and mass change the velocity"],
    ]);
    const s = sincroniaPeloConteudo(
      telasDe([
        [0, 2, "Nossos robôs humanoides aprendem física"],
        [2, 4, "Atrito e massa mudam a velocidade"],
      ]),
      fala
    );
    expect(s.adiantadas).toBe(1);
    expect(s.porTela[1].atraso).toBeLessThan(-AMOSTRA_ATRASO_TOLERADO);
    expect(s.foraDoTempo).toHaveLength(1);
    expect(s.foraDoTempo[0].pior).toBeLessThan(0);
  });

  it("uma tela atrasada e a seguinte adiantada: dois trechos fora do tempo, um de cada lado", () => {
    const fala = falaDasFrases([
      [0, 2, "Friction and mass change the velocity"],
      [10, 12, "Robots improve in their imagination"],
    ]);
    const s = sincroniaPeloConteudo(
      telasDe([
        [4, 6, "Atrito e massa mudam a velocidade"],
        [6, 8, "Os robôs melhoram na imaginação"],
      ]),
      fala
    );
    expect(s.atrasadas).toBe(1);
    expect(s.adiantadas).toBe(1);
    expect(s.foraDoTempo.map((f) => ({ start: f.start, end: f.end, lado: Math.sign(f.pior) }))).toEqual([
      { start: 4, end: 6, lado: 1 },
      { start: 6, end: 8, lado: -1 },
    ]);
  });

  it("a palavra dita uma vez não ancora duas da legenda: a segunda fica com a outra parente", () => {
    expect(semelhancaDePalavras("modelos", "modeling")).toBeGreaterThanOrEqual(AMOSTRA_SEMELHANCA_MINIMA);
    const s = sincroniaPeloConteudo(telasDe([[0, 2, "modelos e modelos"]]), [
      { texto: "models", start: 0.5, end: 0.9 },
      { texto: "modeling", start: 1.2, end: 1.7 },
    ]);
    expect(s.porTela[0].ancoras.map((a) => a.falada)).toEqual(["models", "modeling"]);
  });

  it("legenda telegráfica do começo ao fim: a proporção não desce de 0,5 e a frase resumida a três palavras aparece", () => {
    const fala = falaDasFrases([
      [0, 3, "Our humanoid robots learn physics from internet videos"],
      [3, 9, "and then they spend many hours practicing in a simulated kitchen until they can fold laundry"],
      [9, 12, "Robots improve in their imagination"],
    ]);
    const s = sincroniaPeloConteudo(
      telasDe([
        [0, 3, "Robôs, internet, vídeos."],
        [3, 9, "Treino na cozinha."],
        [9, 12, "Robôs, imaginação."],
      ]),
      fala
    );
    expect(s.lacunas).toHaveLength(1);
    expect(s.lacunas[0].falado).toContain("practicing in a simulated kitchen until they can fold laundry");
    expect(s.lacunas[0].legendado).toBe("Treino na cozinha.");
  });

  it("a mesma palavra dita duas vezes: a âncora fica com a vez mais perto da tela", () => {
    const fala = [
      { texto: "Embo", start: 0.5, end: 0.9 },
      { texto: "grows", start: 1, end: 1.4 },
      { texto: "and", start: 5, end: 5.2 },
      { texto: "Embo", start: 9, end: 9.4 },
      { texto: "hires", start: 9.5, end: 9.9 },
    ];
    const s = sincroniaPeloConteudo(telasDe([[0, 2, "A Embo cresce"]]), fala);
    expect(s.porTela[0].ancoras).toEqual([{ legenda: "embo", falada: "embo", ditaEm: 0.5, atraso: 0 }]);
    expect(s.veredito).toBe("no-tempo");
  });

  it("a palavra dita longe demais da tela (mais que a janela) não é a que ela traduz", () => {
    const dita = (start: number) => [{ texto: "Embo", start, end: start + 0.4 }];
    expect(sincroniaPeloConteudo(telasDe([[0, 2, "A Embo cresce"]]), dita(2 + AMOSTRA_JANELA_DO_CONTEUDO + 1))).toMatchObject({
      veredito: "sem-medida",
    });
    const dentro = sincroniaPeloConteudo(telasDe([[0, 2, "A Embo cresce"]]), dita(2 + AMOSTRA_JANELA_DO_CONTEUDO - 1));
    expect(dentro.porTela[0].atraso).toBe(-(AMOSTRA_JANELA_DO_CONTEUDO - 1));
    expect(dentro.adiantadas).toBe(1);
  });

  it("sem nenhuma âncora (outra escrita, só palavras vazias) ou sem nada: sem medida", () => {
    const outraEscrita = sincroniaPeloConteudo(telasDe([[0, 3, "Um robô dobra roupas"]]), [
      { texto: "机器人", start: 0.2, end: 1 },
      { texto: "叠衣服", start: 1, end: 2.4 },
    ]);
    expect(outraEscrita).toMatchObject({ veredito: "sem-medida", telasComAncora: 0, atrasoMediano: null, lacunas: [] });
    expect(sincroniaPeloConteudo([], [])).toMatchObject({ veredito: "sem-medida", telas: 0, maiorAtraso: null });
  });
});
