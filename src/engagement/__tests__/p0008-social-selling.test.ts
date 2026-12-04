// P-0008/T-05 — social selling, passos 4 a 6 (Playbook de @inteligenciafelix
// §8.16, §8.17 e §11). Todos os textos de comentário aqui são [INVENTADO].
import { describe, it, expect, afterEach } from "vitest";
import {
  lerSocialSelling,
  comRegistroCommentDm,
  ensaioLigado,
} from "../social-selling-config.js";

describe("bloco social_selling por conta", () => {
  afterEach(() => {
    delete process.env.SOCIAL_SELLING_ENSAIO;
  });

  it("sem bloco: null (comportamento de hoje)", () => {
    expect(lerSocialSelling(null)).toBeNull();
    expect(lerSocialSelling(undefined)).toBeNull();
    expect(lerSocialSelling("x")).toBeNull();
    expect(lerSocialSelling([])).toBeNull();
  });

  it("bloco vazio: os padrões da §11.5", () => {
    const c = lerSocialSelling({})!;
    expect(c.respostas).toEqual({
      ligado: true,
      motor: "modelos",
      avisoIa: " · resposta do robô",
      maxPorExecucao: 8,
      janelaPostDias: 7,
      semRepetirUltimas: 20,
      donoNome: null,
    });
    expect(c.commentDm.maxPostsComConviteSemana).toBe(2);
    expect(c.commentDm.janelaDmDias).toBe(7);
    expect(c.commentDm.palavrasProibidas).toEqual(["LINK", "QUERO", "EU", "SIM", "MANDA", "EUQUERO"]);
    expect(c.commentDm.appReviewAprovadaEm).toBeNull();
  });

  it("valor inválido cai no padrão, nunca derruba", () => {
    const c = lerSocialSelling({ respostas: { max_por_execucao: -3, motor: "gpt" }, comment_dm: "x" })!;
    expect(c.respostas.maxPorExecucao).toBe(8);
    expect(c.respostas.motor).toBe("modelos");
  });

  it("registro do robô preserva as outras chaves do bloco", () => {
    const novo = comRegistroCommentDm(
      { respostas: { ligado: false }, comment_dm: { contas_com_papel: ["@dono"] }, chave_futura: 1 },
      { papeis_lidos_em: "2026-12-04T10:00:00Z" }
    );
    expect(novo).toEqual({
      respostas: { ligado: false },
      comment_dm: { contas_com_papel: ["@dono"], papeis_lidos_em: "2026-12-04T10:00:00Z" },
      chave_futura: 1,
    });
    expect(lerSocialSelling(novo)!.commentDm.contasComPapel).toEqual(["dono"]);
  });

  it("ensaio ligado por padrão; só 'off' publica de verdade", () => {
    expect(ensaioLigado()).toBe(true);
    process.env.SOCIAL_SELLING_ENSAIO = "off";
    expect(ensaioLigado()).toBe(false);
  });
});

// ── Passo 4 — respostas pelos modelos (RB72 a RB81, RB103) ─────────────────
import { classificarIntencao, extrairArea } from "../brand-intent.js";
import { conferirTexto, escolherSemRepetir, preencher } from "../brand-reply-templates.js";
import { planejarResposta, semAviso } from "../brand-reply-plan.js";

const AVISO = " · resposta do robô";
const POST = {
  ferramenta: "Submagic",
  custo: "grátis até 3 vídeos por mês",
  sourceUrl: "https://www.submagic.co/pricing",
  capturaEm: "2026-12-03T15:00:00Z",
  commercial: "nenhum",
  ctaTipo: "link",
};

describe("RB72 — intenção por palavras, sem IA", () => {
  it.each([
    ["quanto custa?", "custo"],
    ["é grátis?", "custo"],
    ["qual o nome do app?", "ferramenta"],
    ["é IA?", "ia"],
    ["isso é um robô?", "ia"],
    ["você testou?", "teste"],
    ["funciona mesmo?", "teste"],
    ["faz publi para a minha marca?", "ao_dono"],
    ["isso é golpe?", "silencio"],
    ["e pra investir em cripto?", "silencio"],
    ["não chegou nada no direct", "reclamacao_dm"],
    ["isso está errado", "correcao"],
    ["🔥🔥🔥", "trivial"],
    ["top demais", "trivial"],
    ["hoje choveu aqui", "desconhecida"],
  ])("%s → %s", (texto, esperado) => {
    expect(classificarIntencao(texto)).toBe(esperado);
  });

  it("lista de não responder vence a de responder", () => {
    // "quanto" (custo) + "parceria" (ao dono)
    expect(classificarIntencao("quanto você cobra numa parceria?")).toBe("ao_dono");
  });

  it("área só no post 'comenta a sua área' (e 'advogado' ali é área, não tema)", () => {
    expect(classificarIntencao("sou nutricionista", { ctaTipo: "comenta_area" })).toBe("area");
    expect(classificarIntencao("sou advogado", { ctaTipo: "comenta_area" })).toBe("area");
    expect(classificarIntencao("sou advogado")).toBe("silencio");
    expect(extrairArea("sou nutricionista, faz de nutrição")).toBe("Nutricionista");
    expect(extrairArea("design gráfico")).toBe("Design grafico");
  });
});

describe("modelos e conferência (RB75 a RB79, RB103)", () => {
  it("campo faltando ou [INSERIR] tira o modelo", () => {
    expect(preencher("{ferramenta}: {custo}", { ferramenta: "X", custo: null })).toBeNull();
    expect(preencher("{link}", { link: "[INSERIR link]" })).toBeNull();
    expect(preencher("É a {ferramenta}.", { ferramenta: "Submagic" })).toBe("É a Submagic.");
  });

  it("proibidos da §11.2.4 barram; 'não testei' é a frase honesta", () => {
    expect(conferirTexto("Obrigado pelo carinho!", "resposta")).toBe("frase-pronta");
    expect(conferirTexto("te chamei no direct", "resposta")).toBe("me-chama");
    expect(conferirTexto("Usei e gostei", "resposta")).toBe("testei-usei");
    expect(conferirTexto("Olha o link 👉", "resposta")).toBe("emoji-generico");
    expect(conferirTexto("Está na legenda — confira", "resposta")).toBe("travessao");
    expect(conferirTexto("Veja em https://x.com", "resposta")).toBe("link-na-resposta");
    expect(conferirTexto("Não testei à mão. O post mostra a página oficial.", "resposta")).toBeNull();
  });

  it("RB78 — nunca repete as recentes; todas repetidas → null", () => {
    const c = [{ texto: "A" }, { texto: "B" }];
    expect(escolherSemRepetir(c, ["a"], () => 0)).toEqual({ texto: "B" });
    expect(escolherSemRepetir(c, ["A", "b"])).toBeNull();
  });
});

describe("planejarResposta", () => {
  it("custo com fonte no post: responde com o aviso no fim", () => {
    const p = planejarResposta({ texto: "quanto custa?", post: POST, recentes: [], aviso: AVISO, rng: () => 0 });
    expect(p.status).toBe("replied");
    expect(p.templateId).toBe("custo-1");
    expect(p.texto).toBe("Submagic: grátis até 3 vídeos por mês, pela página oficial (submagic.co). Fonte na legenda. · resposta do robô");
  });

  it("RB76 — custo sem fonte no post: silêncio registrado", () => {
    const p = planejarResposta({ texto: "é pago?", post: { ...POST, sourceUrl: null }, recentes: [], aviso: AVISO });
    expect(p).toMatchObject({ status: "silencio", intencao: "custo", texto: null });
  });

  it("ferramenta com afiliado: só os modelos com #publi", () => {
    const p = planejarResposta({
      texto: "qual o app?",
      post: { ...POST, commercial: "afiliado" },
      recentes: [],
      aviso: AVISO,
      rng: () => 0,
    });
    expect(p.templateId).toBe("ferramenta-4");
    expect(p.texto).toContain("#publi");
  });

  it("modelos (c) 1 e 4 só com o nome do dono", () => {
    const sem = planejarResposta({ texto: "é IA?", post: POST, recentes: [], aviso: AVISO, rng: () => 0 });
    expect(sem.templateId).toBe("ia-2");
    const com = planejarResposta({ texto: "é IA?", post: POST, recentes: [], aviso: AVISO, donoNome: "Rodrigo", rng: () => 0 });
    expect(com.texto).toContain("do Rodrigo");
  });

  it("RB78 — todos repetidos: a resposta se cala com conferencia = repeticao", () => {
    const todos = ["É IA, avisada. Quem monta e publica é um robô; a foto é avatar de IA.", "Robô, sim. Tudo aqui é feito com IA e vem com fonte.", "Feito por IA. Avisado. Com fonte. Esta resposta também.", "Sim, robô. Nada aqui finge ser gravado."];
    const p = planejarResposta({ texto: "é IA?", post: POST, recentes: todos, aviso: AVISO });
    expect(p).toMatchObject({ status: "silencio", conferencia: "repeticao" });
  });

  it("publi sobe ao dono; reclamação conta para a RB91; golpe é silêncio", () => {
    expect(planejarResposta({ texto: "faz publi?", post: POST, recentes: [], aviso: AVISO }).status).toBe("ao_dono");
    expect(planejarResposta({ texto: "não recebi", post: POST, recentes: [], aviso: AVISO })).toMatchObject({
      status: "silencio",
      contaReclamacao: true,
    });
    expect(planejarResposta({ texto: "isso é golpe?", post: POST, recentes: [], aviso: AVISO }).status).toBe("silencio");
  });

  it("teste no post do Google Flow: silêncio (sem marca de saída real)", () => {
    const p = planejarResposta({ texto: "você testou?", post: { ...POST, ferramenta: "Google Flow" }, recentes: [], aviso: AVISO });
    expect(p).toMatchObject({ status: "silencio", conferencia: "teste-flow-sem-saida-real" });
  });

  it("área no post 'comenta a sua área'", () => {
    const p = planejarResposta({
      texto: "sou nutricionista, faz de nutrição",
      post: { ...POST, ctaTipo: "comenta_area" },
      recentes: [],
      aviso: AVISO,
      rng: () => 0,
    });
    expect(p).toMatchObject({ status: "replied", area: "Nutricionista", templateId: "area-1" });
    expect(p.texto).toBe("Nutricionista anotada. Entra na lista de pautas; se virar post, sai com fonte. · resposta do robô");
  });

  it("semAviso tira o aviso para comparar repetição", () => {
    expect(semAviso("Robô, sim. · resposta do robô", AVISO)).toBe("Robô, sim.");
  });
});

// ── Passo 5 — a trava, o desligar sozinho e a D7 ──────────────────────────
import {
  travaAberta,
  linkReal,
  motivoDesligarPorErro,
  falhaContaNoLimiar,
  motivoDesligarPeloLimiar,
  programaLiberado,
  confirmaEntrega,
} from "../dm-guard.js";
import { parseStatusPermissao, parseQuantosPapeis, leituraDoAppVence } from "../meta-app-status.js";

describe("RB82 — a trava", () => {
  const cfg = (o: Record<string, unknown> = {}) => lerSocialSelling({ comment_dm: o })!;
  it("fechada sem App Review, sem link real ou com a chave desligada", () => {
    expect(travaAberta(cfg(), { commentDmEnabled: true, link: "https://x.co" })).toBe(false);
    expect(travaAberta(cfg({ app_review_aprovada_em: "2026-12-10" }), { commentDmEnabled: true, link: "[INSERIR link]" })).toBe(false);
    expect(travaAberta(cfg({ app_review_aprovada_em: "2026-12-10" }), { commentDmEnabled: false, link: "https://x.co" })).toBe(false);
    expect(travaAberta(cfg({ app_review_aprovada_em: "2026-12-10" }), { commentDmEnabled: true, link: "https://x.co" })).toBe(true);
    expect(linkReal("ftp://x")).toBe(false);
  });
});

describe("RB91 — desligar sozinho (§8.17.2 ponto 3 e decisão 26)", () => {
  it.each([
    [200, 2018028, true],
    [1, 99, true],
    [100, 2534029, true],
    [3, null, true],
    [10, null, true],
    [200, null, true],
    [10, 2534022, false],
    [100, 2534025, false],
    [551, null, false],
    [4, null, false],
  ])("erro %s/%s desliga no mesmo ciclo: %s", (code, sub, desliga) => {
    expect(motivoDesligarPorErro(code, sub) !== null).toBe(desliga);
  });

  it("decisão 26: quais falhas contam no limiar", () => {
    expect(falhaContaNoLimiar(10, 2534022)).toBe(false);
    expect(falhaContaNoLimiar(100, 2534025)).toBe(false);
    expect(falhaContaNoLimiar(551, null)).toBe(false);
    expect(falhaContaNoLimiar(613, null)).toBe(false);
    expect(falhaContaNoLimiar(null, null)).toBe(true);
    expect(falhaContaNoLimiar(1, 99)).toBe(true);
  });

  const t = (status: string, metaCode: number | null = null, metaSubcode: number | null = null) => ({ status, metaCode, metaSubcode });

  it("com 10 ou mais no dia: 10% das que contam desliga", () => {
    const dia = [...Array(9).fill(t("sent")), t("failed")];
    expect(motivoDesligarPeloLimiar(dia, 10)).toMatch(/10%/);
    const naoConta = [...Array(9).fill(t("sent")), t("failed", 551)];
    expect(motivoDesligarPeloLimiar(naoConta, 10)).toBeNull();
  });

  it("abaixo de 10: só 3 falhas que contam seguidas desligam (uma 551 sozinha não)", () => {
    expect(motivoDesligarPeloLimiar([t("failed", 551)], 10)).toBeNull();
    expect(motivoDesligarPeloLimiar([t("sent"), t("failed"), t("failed")], 10)).toBeNull();
    expect(motivoDesligarPeloLimiar([t("failed"), t("failed"), t("failed")], 10)).toMatch(/3 falhas/);
    expect(motivoDesligarPeloLimiar([t("failed"), t("enviando"), t("incerto")], 10)).toBeNull();
  });
});

describe("RB93 e RB83", () => {
  it("programa de afiliado só com afiliados.<programa>.ativo", () => {
    const c = lerSocialSelling({ afiliados: { Submagic: { ativo: true }, opusclip: { ativo: false } } })!;
    expect(programaLiberado(c, { commercial: "afiliado", affiliateProgram: "submagic" })).toBe(true);
    expect(programaLiberado(c, { commercial: "afiliado", affiliateProgram: "opusclip" })).toBe(false);
    expect(programaLiberado(c, { commercial: "afiliado", affiliateProgram: null })).toBe(false);
    expect(programaLiberado(c, { commercial: "nenhum" })).toBe(true);
  });

  it("a entrega só se confirma com message_id, post de confirmação e conta sem papel", () => {
    const c = lerSocialSelling({ comment_dm: { contas_com_papel: ["@teste_app"] } })!;
    const base = { cfg: c, messageId: "mid", postDeConfirmacao: true, comentarista: "fulana", proprioPerfil: "inteligenciafelix" };
    expect(confirmaEntrega(base)).toBe(true);
    expect(confirmaEntrega({ ...base, messageId: null })).toBe(false);
    expect(confirmaEntrega({ ...base, postDeConfirmacao: false })).toBe(false);
    expect(confirmaEntrega({ ...base, comentarista: "teste_app" })).toBe(false);
    expect(confirmaEntrega({ ...base, comentarista: "InteligenciaFelix" })).toBe(false);
  });

  it("leitura diária do app: status da permissão, papéis e a trava de 24 h", () => {
    expect(parseStatusPermissao({ data: [{ permission: "instagram_manage_messages", status: "live" }] })).toBe("live");
    expect(parseStatusPermissao({ data: [{ permission: "instagram_manage_messages", status: "unapproved" }] })).toBe("unapproved");
    expect(parseStatusPermissao({ data: [] })).toBe("unapproved");
    expect(parseStatusPermissao({ error: {} })).toBeNull();
    expect(parseQuantosPapeis({ data: [{}, {}] })).toBe(2);
    const agora = new Date("2026-12-05T00:00:00Z");
    expect(leituraDoAppVence(null, agora)).toBe(true);
    expect(leituraDoAppVence("2026-12-04T01:00:00Z", agora)).toBe(false);
    expect(leituraDoAppVence("2026-12-03T23:00:00Z", agora)).toBe(true);
  });
});

// ── Passo 6 — convite, palavra, DM e /r/ (RB84 a RB88) ──────────────────
import {
  derivarPalavra,
  inserirConvite,
  resolverConvite,
  montarDm,
  linkRedirect,
  assuntoDoPost,
  LINHA_FINAL_MARCA,
} from "../dm-invite.js";

const PROIBIDAS = ["LINK", "QUERO", "EU", "SIM", "MANDA", "EUQUERO"];

describe("RB85 — a palavra do post", () => {
  it("tira do material, sem acento, 4 a 12 letras, fora das proibidas e das usadas", () => {
    expect(derivarPalavra({ dmMaterial: "o link da Submagic", ferramenta: null, proibidas: PROIBIDAS, usadas30d: [] })).toBe("SUBMAGIC");
    expect(derivarPalavra({ dmMaterial: "as legendas automáticas", ferramenta: null, proibidas: PROIBIDAS, usadas30d: [] })).toBe("LEGENDAS");
    expect(derivarPalavra({ dmMaterial: "as legendas", ferramenta: "Submagic", proibidas: PROIBIDAS, usadas30d: ["legendas"] })).toBe("SUBMAGIC");
    expect(derivarPalavra({ dmMaterial: "o link", ferramenta: null, proibidas: PROIBIDAS, usadas30d: [] })).toBeNull();
    expect(derivarPalavra({ dmMaterial: "a ferramentaextremamentelonga", ferramenta: null, proibidas: PROIBIDAS, usadas30d: [] })).toBeNull();
  });
});

describe("RB86 — o convite na legenda", () => {
  it("entra antes da última linha da marca; sem ela, no fim; não duplica", () => {
    const c = "Comenta X que o robô te manda o link no direct.";
    expect(inserirConvite(`Corpo do post.\n\n${LINHA_FINAL_MARCA}`, c)).toBe(`Corpo do post.\n\n${c}\n\n${LINHA_FINAL_MARCA}`);
    expect(inserirConvite("Corpo do post.", c)).toBe(`Corpo do post.\n\n${c}`);
    expect(inserirConvite(`Corpo.\n\n${c}`, c)).toBe(`Corpo.\n\n${c}`);
  });

  it("o /r/ só com base pública", () => {
    expect(linkRedirect("https://app.postador.com.br/", "abc123")).toBe("https://app.postador.com.br/r/abc123");
    expect(linkRedirect("http://localhost:3000", "abc")).toBeNull();
    expect(linkRedirect(null, "abc")).toBeNull();
  });
});

describe("RB82 + RB84 — resolverConvite", () => {
  const aberta = lerSocialSelling({ comment_dm: { app_review_aprovada_em: "2026-12-20T00:00:00Z" } })!;
  const base = {
    cfg: aberta,
    caption: `Legenda do post.\n\n${LINHA_FINAL_MARCA}`,
    commentDmEnabled: true,
    linkDestino: "https://www.submagic.co",
    linkEscrito: "https://app.postador.com.br/r/abc123",
    targetPlatforms: ["instagram"],
    post: { dmMaterial: "o link da Submagic", ferramenta: "Submagic", commercial: "nenhum" },
    convitesNaSemana: 0,
    palavrasUsadas30d: [] as string[],
    confirmacaoAberta: false,
    rng: () => 0.9,
  };

  it("trava aberta, só Instagram: convite antes da linha final e post de confirmação", () => {
    const d = resolverConvite(base);
    expect(d.dmKeyword).toBe("SUBMAGIC");
    expect(d.dmConfirmacao).toBe(true);
    expect(d.ctaTipo).toBe("convite");
    expect(d.caption.endsWith(`https://app.postador.com.br/r/abc123\n\n${LINHA_FINAL_MARCA}`)).toBe(true);
    expect(d.caption).toContain("SUBMAGIC");
  });

  it.each([
    ["trava fechada", { cfg: lerSocialSelling({})! }],
    ["chave desligada", { commentDmEnabled: false }],
    ["link [INSERIR]", { linkDestino: "[INSERIR link de afiliado]" }],
    ["vai para o Threads também", { targetPlatforms: ["instagram", "threads"] }],
    ["teto da semana", { convitesNaSemana: 2 }],
    ["confirmação aberta", { confirmacaoAberta: true }],
    ["sem material", { post: { dmMaterial: null } }],
    ["afiliado inativo", { post: { dmMaterial: "o link", ferramenta: "Submagic", commercial: "afiliado", affiliateProgram: "submagic" } }],
  ])("sem convite: %s", (_, mudanca) => {
    const d = resolverConvite({ ...base, ...mudanca } as typeof base);
    expect(d.dmKeyword).toBeNull();
    expect(d.caption).toBe(base.caption);
    expect(d.motivo).toBeTruthy();
  });

  it("entrega já confirmada: convite sem ser post de confirmação", () => {
    const conf = lerSocialSelling({ comment_dm: { app_review_aprovada_em: "x", entrega_confirmada_em: "y" } })!;
    const d = resolverConvite({ ...base, cfg: conf, confirmacaoAberta: true });
    expect(d.dmKeyword).toBe("SUBMAGIC");
    expect(d.dmConfirmacao).toBe(false);
  });
});

describe("RB87 — a DM", () => {
  const dm = {
    perfil: "inteligenciafelix",
    palavra: "LEGENDAS",
    assunto: "legenda automática em 1 clique",
    material: "o link da Submagic",
    link: "https://app.postador.com.br/r/abc123",
    custo: "grátis até 3 vídeos por mês",
    sourceUrl: "https://www.submagic.co/pricing",
    rng: () => 0,
  };

  it("sem afiliado: aviso na 1ª linha, uma ação, linha de verdade com o custo", () => {
    const r = montarDm({ ...dm, afiliado: false });
    expect(r.texto).toBe(
      [
        "Mensagem automática do robô do @inteligenciafelix.",
        "Você comentou LEGENDAS no post sobre legenda automática em 1 clique. Aqui está o link da Submagic:",
        "https://app.postador.com.br/r/abc123",
        "Custo: grátis até 3 vídeos por mês, pela página oficial (submagic.co).",
        "Este direct é automático e não é lido em tempo real.",
      ].join("\n")
    );
  });

  it("com afiliado: #publi na 1ª linha e o aviso na 2ª", () => {
    const r = montarDm({ ...dm, afiliado: true, custo: null });
    const linhas = (r.texto ?? "").split("\n");
    expect(linhas[0]).toBe("#publi · Ganho comissão se você assinar por este link.");
    expect(linhas[1]).toBe("Mensagem automática do robô do @inteligenciafelix.");
    expect(r.texto).toContain("Não testei à mão: é o que a página oficial mostra.");
  });

  it("link [INSERIR] ou material faltando: não monta (RB103)", () => {
    expect(montarDm({ ...dm, afiliado: false, link: "[INSERIR link]" }).texto).toBeNull();
    expect(montarDm({ ...dm, afiliado: false, material: null }).texto).toBeNull();
  });

  it("o assunto é a 1ª linha da legenda sem a linha #publi", () => {
    expect(assuntoDoPost("#publi · Ganho comissão\nLegenda automática em 1 clique.\n\nCorpo")).toBe("Legenda automática em 1 clique");
  });
});

describe("a promessa de DM que o motor escreve depois da entrega real", () => {
  it("a trava da IA barra 'mandei no direct' por padrão e libera com entregaReal", () => {
    const t = "Mandei no direct. Se não aparecer, pode estar em Solicitações de mensagem.";
    expect(conferirTexto(t, "resposta_publica")).toMatch(/entrega-dm/);
    expect(conferirTexto(t, "resposta_publica", { entregaReal: true })).toBeNull();
  });

  it("todos os modelos de resposta pública (envio e falha) passam na conferência", async () => {
    const { RESPOSTA_PUBLICA_ENVIADA, RESPOSTA_PUBLICA_FALHA } = await import("../brand-reply-templates.js");
    for (const m of RESPOSTA_PUBLICA_ENVIADA) expect([m.id, conferirTexto(m.texto, "resposta_publica", { entregaReal: true })]).toEqual([m.id, null]);
    for (const m of RESPOSTA_PUBLICA_FALHA) expect([m.id, conferirTexto(m.texto, "resposta_publica", { entregaReal: true })]).toEqual([m.id, null]);
  });

  it("os 3 convites passam com a palavra e o link", async () => {
    const { CONVITES, preencher: p } = await import("../brand-reply-templates.js");
    for (const m of CONVITES) {
      const t = p(m.texto, { PALAVRA: "LEGENDAS", material: "o link da Submagic", link: "https://postador.example/r/abc" })!;
      expect([m.id, conferirTexto(t, "dm", { palavraPermitida: "LEGENDAS", permitidos: ["https://postador.example/r/abc"], entregaReal: true })]).toEqual([m.id, null]);
    }
  });
});

describe("proibido 'segue o perfil'", () => {
  it("barra o pedido, não a frase que só informa", () => {
    expect(conferirTexto("Segue o perfil para mais", "resposta")).toBe("segue");
    expect(conferirTexto("Quem não segue o perfil pode receber em Solicitações de mensagem.", "resposta_publica", { entregaReal: true })).toBeNull();
  });
});
