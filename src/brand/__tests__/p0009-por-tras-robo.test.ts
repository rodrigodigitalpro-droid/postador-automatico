// P-0009/T-21 — Por trás do robô no Threads (BP-18 a BP-20), em ensaio.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PARAMETROS_MARCA_INICIAIS, lerParametrosMarca } from "../parametros-marca.js";
import { vagasDoDia } from "../vagas.js";
import {
  PAUTAS_POR_TRAS_ROBO,
  conferirThreadsPorTras,
  contagemUtil,
  contarAvisadosSeguidos,
  escolherPautaPorTras,
  fatosDaPauta,
  montarLegendaPorTras,
  montarThreadsPorTras,
  PROMESSA_DE_PAUTA,
  numerosPorExtenso,
  porExtensoForaDosFatos,
  problemasDoFecho,
  ROBO_NO_FECHO,
  EXEMPLOS_DE_FECHO,
  fechoCopiado,
  perguntaDaEtapa,
  objetoDaAcao,
  REESCRITAS,
  promptThreadsPorTras,
} from "../produtor-por-tras.js";
import { PAUTAS_ETAPA_1 } from "../pautas.js";
import { ganchoProdutorThreads } from "../gancho-threads.js";
import { gravarPecaThreads, type LinhaEnsaio, type ProdutorStore } from "../gravar-post.js";
import { stripSystemAppends } from "../../publish/strip-system-appends.js";
import { detectCtaViolationsInText } from "../../generation/quality-gate.js";

const clone = <T>(o: T): T => JSON.parse(JSON.stringify(o));
const DONO = "user-dono";
const FINAL = "Feito por IA. Avisado. Com fonte.";

const comPorTras = (modo: "off" | "ensaio" | "publica", demo: "off" | "ensaio" | "publica" = "publica") => {
  const p = clone(PARAMETROS_MARCA_INICIAIS) as { produtor: Record<string, Record<string, string>> };
  p.produtor.threads_texto.demo = demo;
  p.produtor.threads_texto.por_tras_robo = modo;
  return { raw: p, params: lerParametrosMarca(p).params! };
};
const resp = (corpo: string, fecho = "escrever feito com IA na legenda quando a máquina ajudou.") => JSON.stringify({ corpo, fecho });

describe("vagas e escolha da pauta", () => {
  it("quarta e sexta têm a vaga de Threads Por trás do robô às 8 h; off ⇒ nenhuma", () => {
    const qua = vagasDoDia(comPorTras("ensaio").params, "2026-12-09");
    expect(qua.filter((v) => v.linha === "por_tras_robo")).toEqual([
      { rede: "threads", formato: "threads_texto", linha: "por_tras_robo", vaga: "por_tras_robo", hora: "08:00", modo: "ensaio" },
    ]);
    expect(vagasDoDia(comPorTras("ensaio").params, "2026-12-11").some((v) => v.linha === "por_tras_robo")).toBe(true);
    expect(vagasDoDia(comPorTras("off").params, "2026-12-09").some((v) => v.linha === "por_tras_robo")).toBe(false);
  });

  it("grade v1.3 (T-25): terça, quinta e domingo alternam BP-18 e BP-20 (a menos usada); sexta é o BP-19; Demo nunca entra", () => {
    const todas = [...PAUTAS_ETAPA_1, ...PAUTAS_POR_TRAS_ROBO];
    expect(escolherPautaPorTras(todas, "ter")?.id).toBe("BP-18");
    const usada = todas.map((p) => (p.id === "BP-18" ? { ...p, usadaEm: new Date("2026-12-09") } : p));
    expect(escolherPautaPorTras(usada, "qui")?.id).toBe("BP-20");
    expect(escolherPautaPorTras(todas, "sex")?.id).toBe("BP-19");
    expect(escolherPautaPorTras(todas, "qua")).toBeNull();
    expect(escolherPautaPorTras(todas, "seg")).toBeNull();
    expect(escolherPautaPorTras(todas, "sab")).toBeNull();
  });

  it("a carga (scripts/p0009-por-tras-robo-dados.json) é a mesma de PAUTAS_POR_TRAS_ROBO", () => {
    const dados = JSON.parse(readFileSync(join(__dirname, "../../../scripts/p0009-por-tras-robo-dados.json"), "utf8"));
    expect(dados.brand_pautas).toEqual(PAUTAS_POR_TRAS_ROBO.map(({ usadaEm: _u, ...p }) => p));
    expect(dados.modo_por_tras_robo).toBe("publica");
  });

  it("nenhuma pauta da carga promete post a pedido", () => {
    for (const p of PAUTAS_POR_TRAS_ROBO) {
      expect(PROMESSA_DE_PAUTA.test(`${p.textoThreads}\n${p.fecho}`)).toBe(false);
    }
  });
});

describe("contagem do BP-18 (sem número inventado)", () => {
  it("conta do mais novo para trás até o 1º sem o aviso", () => {
    expect(contarAvisadosSeguidos([`a\n\n${FINAL}`, `b\n\n${FINAL}`, "c sem aviso", `d\n\n${FINAL}`])).toBe(2);
    expect(contarAvisadosSeguidos([null, `a\n\n${FINAL}`])).toBe(0);
  });
  it("abaixo de 2, ou leitura falhou, não há contagem", () => {
    expect(contagemUtil(1)).toBeNull();
    expect(contagemUtil(null)).toBeNull();
    expect(contagemUtil(14)).toBe(14);
  });
  it("sem contagem, os fatos do BP-18 não têm número; com contagem, têm o do dia", () => {
    const bp18 = PAUTAS_POR_TRAS_ROBO[0];
    expect(fatosDaPauta(bp18, null)).not.toMatch(/\d/);
    expect(fatosDaPauta(bp18, 14)).toMatch(/14 posts seguidos/);
    expect(promptThreadsPorTras({ pauta: bp18, fatos: fatosDaPauta(bp18, null), temContagem: false })).toMatch(/NÃO use nenhum número/);
  });
});

describe("conferirThreadsPorTras", () => {
  const conf = (corpo: string, fecho: string, fatos = fatosDaPauta(PAUTAS_POR_TRAS_ROBO[2], null)) => {
    const leg = montarLegendaPorTras({ corpo, fecho });
    return conferirThreadsPorTras({ principal: leg.principal, resposta: leg.resposta, corpo, fatos, respostaPropria: false });
  };

  it("texto certo passa e termina na linha da marca", () => {
    const r = conf("O robô guarda os números de cada post depois de 24 horas e de 7 dias. Quer ver o medir por dentro ou outra etapa: pesquisar, criar ou publicar?", "anotar os números do seu post uma semana depois mostra o que ainda roda.");
    expect(r).toEqual({ bloqueia: [], remonta: [], marca: [] });
    expect(montarLegendaPorTras({ corpo: "x?", fecho: "y" }).principal.endsWith(FINAL)).toBe(true);
  });

  it("número fora dos fatos ⇒ bloqueia (RB47)", () => {
    const r = conf("O robô já fez 300 posts seguidos. Você avisaria?", "avisar ajuda.");
    expect(r.bloqueia.join()).toMatch(/RB47.*300/);
  });

  it("BP-18 com a contagem do dia: o número da contagem passa, outro não", () => {
    const fatos = fatosDaPauta(PAUTAS_POR_TRAS_ROBO[0], 14);
    expect(conf("14 posts seguidos feitos por um robô e avisados como IA. Você avisaria?", "avisar ajuda.", fatos).bloqueia).toEqual([]);
    expect(conf("15 posts seguidos feitos por um robô. Você avisaria?", "avisar ajuda.", fatos).bloqueia.join()).toMatch(/RB47/);
  });

  it("promessa de pauta ⇒ remonta", () => {
    expect(conf("Todo post daqui é feito por um robô. Qual é a sua área?", "a área mais comentada vira pauta na semana que vem.").remonta.join()).toMatch(/promessa/);
    expect(conf("Todo post daqui é feito por um robô. Qual é a sua área?", "eu faço um post sobre ela.").remonta.join()).toMatch(/promessa/);
  });

  it("BP-20: o fato é de UMA etapa e a pergunta parte dela (Revisor de 07/12)", () => {
    const fatos = fatosDaPauta(PAUTAS_POR_TRAS_ROBO[2], null);
    const c = (corpo: string) => {
      const leg = montarLegendaPorTras({ corpo, fecho: "guardar os números de cada post ajuda a ver o que roda." });
      return conferirThreadsPorTras({ principal: leg.principal, resposta: null, corpo, fatos, pautaId: "BP-20", respostaPropria: false });
    };
    // a lista solta das 4, sem ligar ao fato (o texto 6 do ensaio de 07/12)
    expect(c("Para medir, o robô guarda os números de cada post depois de 7 dias. Qual você quer ver por dentro: pesquisar, criar ou publicar?").remonta.join()).toMatch(/não parte do fato/);
    // o fato repete a lista (o texto 3 do ensaio de 07/12)
    expect(c("O robô faz pesquisar, criar, publicar e medir. Qual você quer ver por dentro?").remonta.join()).toMatch(/4 etapas/);
    expect(c("O robô guarda os números de cada post. Qual etapa você quer ver?").remonta.join()).toMatch(/nenhuma etapa/);
    // ensaio de 14/12: fato sem o nome da etapa e "essa etapa" ⇒ quem lê não sabe qual é
    expect(c("O robô abre a página oficial e lê o que está lá no dia. Quer ver essa etapa por dentro ou prefere pesquisar, criar ou medir?").remonta.join()).toMatch(/nenhuma etapa/);
    // certo: fato de 1 etapa, pergunta cita a mesma ou "essa etapa"
    expect(c("Para medir, o robô guarda os números de cada post depois de 7 dias. Quer ver essa etapa por dentro ou pesquisar, criar ou publicar?").remonta).toEqual([]);
    expect(c("Para medir, o robô guarda os números de cada post depois de 7 dias. Prefere ver o medir por dentro ou o criar?").remonta).toEqual([]);
  });

  it("número por extenso fora dos fatos ⇒ bloqueia (RB47, Revisor de 07/12); o dos fatos passa", () => {
    expect(numerosPorExtenso("vinte e cinco posts, quatro etapas e dezenas de testes; um aviso")).toEqual([
      { texto: "vinte e cinco", valor: 25 },
      { texto: "quatro", valor: 4 },
      { texto: "dezenas", valor: null },
    ]);
    expect(numerosPorExtenso("dois mil e trezentos")).toEqual([{ texto: "dois mil e trezentos", valor: 2300 }]);
    expect(conf("O robô já fez trezentos posts com aviso. Você avisaria?", "avisar ajuda.").bloqueia.join()).toMatch(/por extenso.*trezentos/);
    expect(conf("O robô já fez dezenas de posts com aviso. Você avisaria?", "avisar ajuda.").bloqueia.join()).toMatch(/dezenas/);
    // "7 dias" está nos fatos do BP-20: "sete dias" também passa
    expect(porExtensoForaDosFatos("depois de sete dias", fatosDaPauta(PAUTAS_POR_TRAS_ROBO[2], null))).toEqual([]);
    expect(promptThreadsPorTras({ pauta: PAUTAS_POR_TRAS_ROBO[0], fatos: "x", temContagem: false })).toMatch(/algarismo, nunca por extenso/);
  });

  it("anti-IA no fecho: genérico ou repetido de um texto que já saiu ⇒ remonta", () => {
    const corpo = "Antes de publicar, o robô confere se o aviso está na última linha. Se um robô postasse por você, avisaria?";
    expect(problemasDoFecho("isso faz toda a diferença para a sua marca.", corpo).join()).toMatch(/genérico/);
    expect(problemasDoFecho("pôr uma linha de aviso no fim do seu post.", corpo)).toEqual([]);
    const velho = montarLegendaPorTras({ corpo: "x. y?", fecho: "pôr uma linha de aviso no fim do seu post." }).principal;
    expect(problemasDoFecho("pôr uma linha de aviso no fim do seu post.", corpo, [velho]).join()).toMatch(/repetido/);
    expect(problemasDoFecho("conferir o aviso à mão antes de postar o seu texto.", corpo, [velho])).toEqual([]);
    // palavra curta do fato também liga (ensaio de 14/12: "área")
    expect(problemasDoFecho("saber a sua área ajuda a achar gente do mesmo nicho.", "Quem cria conteúdo trabalha em áreas diferentes, como vídeo e design. Qual é a sua área?")).toEqual([]);
  });

  it("volta 3 do Revisor (14/12): eco, robô e benefício fora dos fatos no fecho ⇒ remonta", () => {
    const bp18 = PAUTAS_POR_TRAS_ROBO[0];
    const fatos18 = fatosDaPauta(bp18, null);
    const corpo18 = "Antes de publicar, o robô confere se o aviso está na última linha. Quando o texto vem de IA, você conta para quem lê, sim ou não?";
    const real18 = "com o aviso na última linha antes de publicar, dá para deixar claro o que é IA no seu conteúdo sem cortar o ritmo do texto.";
    const m18 = problemasDoFecho(real18, corpo18, [], fatos18).join(" | ");
    expect(m18).toMatch(/eco/);
    expect(m18).toMatch(/benefício fora dos fatos \("sem cortar o ritmo"\)/);
    const fatos19 = fatosDaPauta(PAUTAS_POR_TRAS_ROBO[1], null);
    const corpo19 = "Aqui os posts são feitos por um robô e falam de ferramentas de IA para quem cria. Você trabalha com vídeo, design, texto, áudio ou edição?";
    const real19 = "enquanto o robô publica os posts sobre ferramentas de IA, mostrar a sua área por aqui ajuda a encontrar gente que produz o mesmo tipo de conteúdo que você.";
    expect(problemasDoFecho(real19, corpo19, [], fatos19).join()).toMatch(/fala do robô/);
    // a ação concreta passa
    expect(problemasDoFecho("pôr uma linha de aviso no fim do seu post quando a IA escreveu.", corpo18, [], fatos18)).toEqual([]);
    expect(problemasDoFecho("escrever a sua área na bio, para quem cria no mesmo nicho achar você.", "Quem cria trabalha em áreas diferentes: vídeo, design, foto. Qual é a sua área?", [], fatos19)).toEqual([]);
    // e a conferência inteira barra o caso real
    const leg = montarLegendaPorTras({ corpo: corpo18, fecho: real18 });
    expect(conferirThreadsPorTras({ principal: leg.principal, resposta: null, corpo: corpo18, fatos: fatos18, pautaId: "BP-18", respostaPropria: false }).remonta.join()).toMatch(/eco/);
  });

  it("ensaio de 14/12 (tentativa 3): fecho copiado da referência ou do exemplo ⇒ remonta", () => {
    const bp18 = PAUTAS_POR_TRAS_ROBO[0];
    const refs = [bp18.fecho, ...EXEMPLOS_DE_FECHO];
    // BP-18: a referência da carga, palavra por palavra
    expect(fechoCopiado("pôr uma linha de aviso no fim do post quando a IA escreveu o texto.", refs)).toBe(bp18.fecho);
    // BP-19: o exemplo do pedido, sem ponto
    expect(fechoCopiado("abrir a página oficial antes de postar", [PAUTAS_POR_TRAS_ROBO[1].fecho, ...EXEMPLOS_DE_FECHO])).toBe("abrir a página oficial antes de postar");
    // quase igual também
    expect(fechoCopiado("pôr uma linha de aviso no fim do seu post.", refs)).not.toBeNull();
    // ação própria passa
    expect(fechoCopiado("escrever feito com IA na legenda quando a máquina ajudou.", refs)).toBeNull();
    const corpo = "Antes de publicar, o robô confere se o aviso está na última linha. Você colocaria esse aviso no seu texto?";
    const leg = montarLegendaPorTras({ corpo, fecho: "pôr uma linha de aviso no fim do post quando a IA escreveu o texto." });
    expect(conferirThreadsPorTras({ principal: leg.principal, resposta: null, corpo, fatos: fatosDaPauta(bp18, null), pautaId: "BP-18", referencias: refs, respostaPropria: false }).remonta.join()).toMatch(/copiado/);
  });

  it("ensaio de 14/12 (tentativa 3): a pergunta do BP-20 escolhe entre etapas, não entre prazos", () => {
    expect(perguntaDaEtapa("Para medir, o robô guarda os números de cada post depois de 24 horas e de 7 dias. Você prefere medir os números depois de 24 horas ou depois de 7 dias?")).toMatch(/entre etapas/);
    expect(perguntaDaEtapa("Para medir, o robô guarda os números de cada post depois de 7 dias. Quer ver essa etapa por dentro ou prefere criar?")).toBeNull();
    expect(perguntaDaEtapa("Para medir, o robô guarda os números de cada post depois de 7 dias. Quer ver o medir ou o pesquisar por dentro?")).toBeNull();
  });

  it("decisão de 14/12: o objeto da ação não conta no eco (BP-18 'digitar o aviso na última linha')", () => {
    const fatos18 = fatosDaPauta(PAUTAS_POR_TRAS_ROBO[0], null);
    const corpo18 = "Antes de publicar, o robô confere se o aviso está na última linha. Você colocaria esse aviso no seu texto?";
    expect(objetoDaAcao("digitar o aviso na última linha do post.")).toBe("aviso");
    expect(problemasDoFecho("digitar o aviso na última linha do post.", corpo18, [], fatos18)).toEqual([]);
    // o eco de verdade continua barrado
    expect(problemasDoFecho("com o aviso na última linha antes de publicar, dá para deixar claro o que é IA.", corpo18, [], fatos18).join()).toMatch(/eco/);
  });

  it("decisão de 14/12: até 2 reescritas nesta linha; número fora dos fatos segue bloqueando sem reescrita", async () => {
    expect(REESCRITAS).toBe(2);
    const corpo = "Antes de publicar, o robô confere se o aviso está na última linha. Você colocaria esse aviso no seu texto?";
    const saidas = [
      resp(corpo, "a mais comentada vira pauta na semana que vem."),
      resp(corpo, "isso faz toda a diferença."),
      resp(corpo, "digitar o aviso na última linha do seu post."),
    ];
    const ok = await montarThreadsPorTras({ params: comPorTras("ensaio").params, pautas: PAUTAS_POR_TRAS_ROBO, dia: "ter", contagemAvisados: null, respostaPropria: false, gerar: async () => saidas.shift()! });
    expect(ok.bloqueado).toBe(false);
    expect(ok.geminiChamadas).toBe(3);
    const num = await montarThreadsPorTras({ params: comPorTras("ensaio").params, pautas: PAUTAS_POR_TRAS_ROBO, dia: "ter", contagemAvisados: null, respostaPropria: false, gerar: async () => resp(corpo, "anotar o aviso depois de 1 semana.") });
    expect(num.bloqueado).toBe(true);
    expect(num.geminiChamadas).toBe(1);
    expect(num.motivo).toMatch(/RB47/);
  });

  it("Revisor (14/12): o fecho ganha ponto final quando falta; a referência do BP-20 pergunta pelas etapas", () => {
    const leg = montarLegendaPorTras({ corpo: "x. y?", fecho: "colocar a linha de aviso no fim da publicação" });
    expect(leg.principal).toContain("colocar a linha de aviso no fim da publicação.\n\n");
    expect(montarLegendaPorTras({ corpo: "x. y?", fecho: "anotar os dados." }).principal).not.toContain("..");
    expect(montarLegendaPorTras({ corpo: "x. y?", fecho: "responder o nome da área", respostaPropria: true }).resposta).toMatch(/área\.$/);
    expect(PAUTAS_POR_TRAS_ROBO[2].textoThreads).toMatch(/Quer ver essa etapa por dentro ou prefere pesquisar, criar ou publicar\?$/);
  });

  it("referências da carga: o BP-20 cita a etapa; o BP-19 sem 'edição' junto de 'vídeo'", () => {
    expect(PAUTAS_POR_TRAS_ROBO[2].textoThreads).toMatch(/^Para (pesquisar|criar|publicar|medir), o robô/);
    expect(fatosDaPauta(PAUTAS_POR_TRAS_ROBO[1], null)).not.toMatch(/edição/);
    for (const p of PAUTAS_POR_TRAS_ROBO) expect(p.fecho ?? "").not.toMatch(ROBO_NO_FECHO);
  });

  it("os fatos do BP-18 não dizem 'todo post' nem 'igual em todo post' (falso antes de 04/12)", () => {
    expect(fatosDaPauta(PAUTAS_POR_TRAS_ROBO[0], null)).not.toMatch(/todo post/i);
    expect(fatosDaPauta(PAUTAS_POR_TRAS_ROBO[2], null)).not.toMatch(/4 etapas/);
  });

  it("pergunta vaga ou só pergunta ⇒ remonta", () => {
    expect(conf("Todo post daqui é feito por um robô. O que você acha?", "ajuda.").remonta.join()).toMatch(/vaga/);
    expect(conf("Você avisaria que é IA?", "ajuda.").remonta.join()).toMatch(/só uma pergunta/);
  });

  it("link ou ferramenta pelo nome ⇒ remonta; o backstop M-73 não pega o texto certo", () => {
    expect(conf("O robô lê help.instagram.com. Você avisaria?", "ajuda.").remonta.join()).toMatch(/link/);
    expect(conf("O robô usa o Runway. Você avisaria?", "ajuda.").remonta.join()).toMatch(/RB04/);
    const leg = montarLegendaPorTras({ corpo: "Todo post daqui é feito por um robô e avisado como IA. Se um robô fizesse os seus posts, você avisaria?", fecho: "avisar deixa claro o que é máquina." });
    expect(detectCtaViolationsInText(stripSystemAppends(leg.principal))).toEqual([]);
  });
});

describe("montarThreadsPorTras", () => {
  const base = { params: comPorTras("ensaio").params, pautas: PAUTAS_POR_TRAS_ROBO, respostaPropria: false };

  it("terça (grade v1.3): BP-18 sem contagem, 1 chamada, passa", async () => {
    const peca = await montarThreadsPorTras({ ...base, dia: "ter", contagemAvisados: null, gerar: async () => resp("Todo post daqui é feito por um robô e avisado como IA. Se um robô fizesse os seus posts, você avisaria?") });
    expect(peca.pauta?.id).toBe("BP-18");
    expect(peca.bloqueado).toBe(false);
    expect(peca.geminiChamadas).toBe(1);
  });

  it("contagem 1 não vira número: o texto com '1 post' é bloqueado", async () => {
    const peca = await montarThreadsPorTras({ ...base, dia: "ter", contagemAvisados: 1, gerar: async () => resp("Já são 1 posts seguidos com aviso. Você avisaria?") });
    expect(peca.bloqueado).toBe(true);
    expect(peca.motivo).toMatch(/RB47/);
  });

  it("promessa na 1ª escrita ⇒ reescreve 1 vez com o motivo", async () => {
    const prompts: string[] = [];
    const saidas = [
      resp("Quem cria conteúdo trabalha em áreas diferentes: vídeo, design, texto. Qual é a sua área?", "a área mais comentada vira pauta na semana que vem."),
      resp("Quem cria conteúdo trabalha em áreas diferentes: vídeo, design, texto. Qual é a sua área?", "ver as áreas de quem comenta ajuda a achar gente do seu nicho."),
    ];
    const peca = await montarThreadsPorTras({ ...base, dia: "sex", contagemAvisados: null, gerar: async (p) => { prompts.push(p); return saidas.shift()!; } });
    expect(peca.pauta?.id).toBe("BP-19");
    expect(peca.bloqueado).toBe(false);
    expect(peca.geminiChamadas).toBe(2);
    expect(prompts[1].split("\n").find((l) => l.includes("recusada por"))).toMatch(/promessa/);
  });

  it("quase-clone de post anterior: reescreve até 2 vezes; ainda clone ⇒ bloqueia (RB49), o clone nunca sai", async () => {
    const corpo = "Todo post daqui é feito por um robô e avisado como IA. Se um robô fizesse os seus posts, você avisaria?";
    const prompts: string[] = [];
    const peca = await montarThreadsPorTras({ ...base, dia: "ter", contagemAvisados: null, gerar: async (p) => { prompts.push(p); return resp(corpo); }, anteriores: [corpo], quaseClone: (t, a) => (a.includes(t) ? t : null) });
    expect(peca.bloqueado).toBe(true);
    expect(peca.geminiChamadas).toBe(3);
    expect(peca.motivo).toMatch(/RB49/);
    expect(prompts[0]).toMatch(/já saíram nesta linha/);
    expect(prompts[1]).toMatch(/recusada por: quase-clone/);
    expect(prompts[2]).toMatch(/recusada por: quase-clone/);
  });

  it("quase-clone na 1ª escrita e texto novo na 2ª ⇒ sai o texto novo", async () => {
    const velho = "Todo post daqui é feito por um robô e avisado como IA. Se um robô fizesse os seus posts, você avisaria?";
    const novo = "Antes de publicar, o robô confere se o aviso está na última linha. Se um robô postasse por você, avisaria que é IA?";
    const saidas = [resp(velho), resp(novo, "deixar a linha de aviso na legenda quando a máquina ajudou.")];
    const peca = await montarThreadsPorTras({ ...base, dia: "ter", contagemAvisados: null, gerar: async () => saidas.shift()!, anteriores: [velho], quaseClone: (t, a) => (a.includes(t) ? t : null) });
    expect(peca.motivo).toBeNull();
    expect(peca.bloqueado).toBe(false);
    expect(peca.corpo).toBe(novo);
  });
});

describe("gravação e gancho", () => {
  it("ensaio grava a linha por_tras_robo, sem fonte e sem captura; 0 publicações", async () => {
    const linhas: LinhaEnsaio[] = [];
    const store: ProdutorStore = {
      async gravarEnsaio(l) { linhas.push(l); },
      async reservarVaga() { throw new Error("não"); },
      async gravarPublicacao() { throw new Error("não"); },
      async marcarVaga() { throw new Error("não"); },
      async marcarPautaUsada() { throw new Error("não"); },
    };
    const peca = await montarThreadsPorTras({ params: comPorTras("ensaio").params, pautas: PAUTAS_POR_TRAS_ROBO, dia: "ter", contagemAvisados: null, respostaPropria: false, gerar: async () => resp("Todo post daqui é feito por um robô e avisado como IA. Se um robô fizesse os seus posts, você avisaria?") });
    await gravarPecaThreads({ peca, modo: "ensaio", store, conta: { socialAccountId: "ig-1", userId: DONO, autoPublishMode: "auto" }, vaga: { rede: "threads", formato: "threads_texto", linha: "por_tras_robo", vaga: "por_tras_robo", hora: "08:00", modo: "ensaio" }, dataBrt: "2026-12-09", scheduledFor: new Date(), duracaoMs: 1 });
    expect(linhas[0].linha).toBe("por_tras_robo");
    expect(linhas[0].marcas).toMatchObject({ brand_line: "por_tras_robo", seed_type: "bastidor", source_url: null, captura: null });
  });

  const deps = (agora: string, raw: unknown) => {
    const disparos: Array<{ vaga: { linha: string }; idempotencyKey: string }> = [];
    return {
      disparos,
      d: {
        agora: new Date(agora),
        env: { VIRAL_RADAR_USER_ID: DONO, OWNER_REGIME: "playbook" },
        listarContas: async () => [{ id: "ig-1", userId: DONO, parametrosMarca: raw }],
        vagaExiste: async () => false,
        disparar: async (p: never) => { disparos.push(p); },
        log: () => {},
      },
    };
  };

  it("quarta 07:00 BRT com a linha ligada ⇒ 1 disparo da vaga por_tras_robo; desligada ⇒ 0", async () => {
    const on = deps("2026-12-09T10:00:00Z", comPorTras("publica").raw);
    expect(await ganchoProdutorThreads(on.d)).toEqual({ disparos: 1 });
    expect(on.disparos[0].vaga.linha).toBe("por_tras_robo");
    expect(on.disparos[0].idempotencyKey).toBe("produtor:ig-1:threads:2026-12-09:por_tras_robo");
    const off = deps("2026-12-09T10:00:00Z", comPorTras("off").raw);
    expect(await ganchoProdutorThreads(off.d)).toEqual({ disparos: 0 });
  });

  it("terça segue com a Demo, igual ao deploy 1", async () => {
    const t = deps("2026-12-08T10:00:00Z", comPorTras("publica").raw);
    expect(await ganchoProdutorThreads(t.d)).toEqual({ disparos: 1 });
    expect(t.disparos[0].vaga.linha).toBe("demo");
  });
});
