// src/generation/__tests__/formula-guard.test.ts
//
// M-201 — as legendas abaixo são REAIS, do banco de produção. A calibragem
// veio da medição das 47 dos últimos 20 dias, não de intuição.
import { describe, it, expect } from "vitest";
import {
  extractOpener,
  extractCta,
  shouldOmitCta,
  detectFormulaRepetition,
  buildFormulaPromptBlock,
  TARGET_NO_CTA_RATIO,
} from "../formula-guard.js";

// Reais, com os appends do motor — o extractCta precisa ignorá-los.
const COM_CTA = `Alibaba choca ao debochar e desafiar os EUA em vídeo do Qwen3.8-Max!
O que você acha dessa rivalidade na IA?

🎥 via @kimmonismus — X

Fonte original: https://x.com/kimmonismus/status/2084191401965666669`;

const OUTRA_CTA = `Enquanto a Anthropic bane usuários, a China surpreende com sua IA.
O que você acha dessa diferença de abordagem?

🎥 via @IterIntellectus — X`;

const SEM_CTA = `Grok virou um construtor de apps no seu telefone. Você descreve um site, ele constrói e publica na hora.

🎥 via @minchoi — X`;

describe("M-201 — leitura da forma", () => {
  it("extractCta ignora crédito, hashtag e link do motor", () => {
    expect(extractCta(COM_CTA)).toBe("O que você acha dessa rivalidade na IA?");
    expect(extractCta(`Post seco.\n\n#ia #tech`)).toBeNull();
  });

  it("post que termina afirmando não tem CTA", () => {
    expect(extractCta(SEM_CTA)).toBeNull();
  });

  it("extractOpener pega a primeira frase, cortando em : ! ? .", () => {
    expect(extractOpener("Prepare-se: a nova atualização é wild! Mais texto.")).toBe(
      "Prepare-se:"
    );
    expect(extractOpener(COM_CTA)).toContain("Alibaba choca");
  });
});

describe("M-201 — cota de posts sem CTA (medida no M-186: 33%)", () => {
  it("todos os recentes com CTA → o próximo sai SEM", () => {
    expect(shouldOmitCta([COM_CTA, OUTRA_CTA, COM_CTA])).toBe(true);
  });

  it("cota já cumprida → mantém a CTA", () => {
    // 2 de 3 sem CTA = 67%, acima do alvo de 33%.
    expect(shouldOmitCta([SEM_CTA, SEM_CTA, COM_CTA])).toBe(false);
  });

  it("na fronteira exata do alvo, não força", () => {
    const janela = [SEM_CTA, COM_CTA, COM_CTA]; // 1/3 = 0.333
    expect(1 / 3).toBeGreaterThanOrEqual(TARGET_NO_CTA_RATIO);
    expect(shouldOmitCta(janela)).toBe(false);
  });

  it("sem histórico NÃO muda a voz (conservador)", () => {
    expect(shouldOmitCta([])).toBe(false);
  });

  it("é auto-corrigente: decide por histórico, não por contador de slot", () => {
    // A armadilha do M-190: slotIndex chegava sempre 0 e a cota nunca ocorria.
    // Aqui o mesmo input dá o mesmo resultado, sem depender de quem chamou.
    const janela = [COM_CTA, COM_CTA, COM_CTA];
    expect(shouldOmitCta(janela)).toBe(shouldOmitCta(janela));
  });
});

describe("M-201 — repetição de FORMA", () => {
  it("PEGA O CASO REAL: a mesma CTA de 21% dos posts é barrada", () => {
    const v = detectFormulaRepetition(COM_CTA, [OUTRA_CTA]);
    expect(v.some((x) => x.tipo === "cta-repetida")).toBe(true);
  });

  it("PEGA O FURO DO ANTI-SLOP: 'Prepare-se:' com dois pontos", () => {
    // A regex do M-70 é /prepare-?se\s+para/ e exige "para" — as legendas
    // reais escrevem "Prepare-se: a nova atualização…" e passavam por baixo.
    const v = detectFormulaRepetition("Prepare-se: Baki ganhou uma versão em filme!", []);
    expect(v.some((x) => x.detalhe.includes("prepare-se"))).toBe(true);
  });

  it("abertura repetida é pega mesmo com assunto diferente", () => {
    const a = "A galera tá pirando com o novo modelo da OpenAI.";
    const b = "A galera tá comentando o vídeo do robô da Toyota.";
    const v = detectFormulaRepetition(b, [a]);
    expect(v.some((x) => x.tipo === "abertura-repetida")).toBe(true);
  });

  it("mesmo ASSUNTO com forma diferente NÃO é barrado", () => {
    // Forma é o critério aqui; assunto é do M-185.
    const v = detectFormulaRepetition(SEM_CTA, [COM_CTA, OUTRA_CTA]);
    expect(v.filter((x) => x.tipo !== "muleta")).toEqual([]);
  });

  it("post limpo e original não acusa nada", () => {
    const v = detectFormulaRepetition(
      "O robô da Toyota acertou 9 de 10 arremessos. O detalhe é que ninguém programou a mira.",
      [COM_CTA, SEM_CTA]
    );
    expect(v).toEqual([]);
  });

  it("sem recentes, só as muletas valem", () => {
    expect(detectFormulaRepetition("Texto original e limpo aqui.", [])).toEqual([]);
  });
});

describe("M-201 — bloco do prompt", () => {
  it("lista as aberturas e CTAs já usadas", () => {
    const b = buildFormulaPromptBlock([COM_CTA, OUTRA_CTA]);
    expect(b).toContain("<anti_formula>");
    expect(b).toContain("O que você acha dessa rivalidade na IA?");
    expect(b).toContain("MULETAS PROIBIDAS");
  });

  it("manda terminar SEM pergunta quando a cota pede", () => {
    const b = buildFormulaPromptBlock([COM_CTA, OUTRA_CTA, COM_CTA]);
    expect(b).toContain("NÃO LEVA PERGUNTA FINAL");
  });

  it("sem histórico devolve vazio (não polui o prompt)", () => {
    expect(buildFormulaPromptBlock([])).toBe("");
  });
});

// M-227 — classifyCta com legendas reais/variadas em pt-BR (appends do motor
// incluídos de propósito: a régua tem de ignorá-los).
import { classifyCta } from "../formula-guard.js";

describe("M-227 — classifyCta", () => {
  it("'o que você acha?' (a fórmula medida) é pergunta ABERTA", () => {
    expect(classifyCta(COM_CTA)).toBe("open_question");
    expect(classifyCta(OUTRA_CTA)).toBe("open_question");
    expect(classifyCta("Tá liberado.\nQual sua opinião sobre isso?")).toBe(
      "open_question"
    );
    expect(classifyCta("Mudou tudo. Como você usaria isso no trabalho?")).toBe(
      "open_question"
    );
  });

  it("A ou B, sim/não, número e 'você usaria' são pergunta FECHADA", () => {
    expect(classifyCta("O Claude ganhou memória.\nClaude ou ChatGPT pra isso?")).toBe(
      "closed_question"
    );
    expect(classifyCta("Você pagaria por isso: sim ou não?")).toBe("closed_question");
    expect(
      classifyCta("A OpenAI liberou o Sora de graça.\nSem fila.\nVocê vai testar?")
    ).toBe("closed_question");
    expect(classifyCta("De 0 a 10, quanto isso muda teu trabalho?")).toBe(
      "closed_question"
    );
    expect(classifyCta("Qual dessas você testa primeiro?\n\n#ia #chatgpt")).toBe(
      "closed_question"
    );
    expect(classifyCta('Quer o prompt? Comenta "EU QUERO".')).toBe("closed_question");
  });

  it("salvar/compartilhar, seguir e sem CTA", () => {
    expect(classifyCta("5 atalhos do Gemini.\nSalva esse post pra não esquecer.")).toBe(
      "save_share"
    );
    expect(classifyCta("Manda pra aquele amigo que ainda paga ChatGPT Plus.")).toBe(
      "save_share"
    );
    expect(classifyCta("Toda semana tem mais.\nMe segue pra não perder a próxima.")).toBe(
      "follow"
    );
    expect(classifyCta(SEM_CTA)).toBe("none");
    expect(classifyCta("")).toBe("none");
  });
});
