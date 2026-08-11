// src/publish/__tests__/story-variant-m204.test.ts
//
// M-204 — Story de reel acima de 60s: corte em 59s + CTA queimada.
//
// CASO REAL (09/08/2026): a publicação c70a059c saiu em instagram, facebook,
// threads, tiktok e youtube — e o alvo instagram_story falhou com "Container
// de Story ... falhou com status: ERROR". Os três reels do dia foram medidos
// com ffprobe: idênticos em codec/resolução/fps/áudio, diferentes só na
// duração — 66,97s (falhou), 28,89s e 15,85s (publicaram). O limite oficial
// do Story é 60s.
//
// ESTE ARQUIVO EXISTE PORQUE O TESTE ANTERIOR ERA DECORAÇÃO. O M-199 criou
// STORY_MAX_SECONDS, o guard e um "teste" que afirmava `32 <= 60` — aritmética
// pura, incapaz de falhar por bug. Os testes abaixo exercitam o CAMINHO REAL,
// incluindo o que quebrou: duração ausente.
import { describe, it, expect } from "vitest";
import {
  needsTrim,
  buildStoryFilter,
  STORY_TRIM_SECONDS,
  STORY_CTA_TEXT,
  STORY_CTA_LINES,
} from "../../media/story-variant.js";
import { STORY_MAX_SECONDS } from "../multi-publisher.js";

describe("M-204 — quem precisa ser CORTADO para caber no Story", () => {
  // ⚠️ M-204b — esta função MUDOU DE PAPEL. Antes decidia se a variante era
  // gerada (e a CTA só existia no vídeo cortado). O fundador viu o primeiro
  // Story sair sem chamada e apontou que ela tem de estar em TODO Story: o
  // corte é acidente do vídeo longo, não a razão da CTA. Agora a variante é
  // sempre gerada e isto responde só se, além da CTA, precisa cortar.
  it("o reel de 66,97s que falhou em 09/08 precisa de corte", () => {
    expect(needsTrim(66.967)).toBe(true);
  });

  it("o de 135,95s de 10/08 precisa — o dobro do teto, não é caso de borda", () => {
    expect(needsTrim(135.95)).toBe(true);
  });

  it("os que couberam NÃO são cortados (mas ganham CTA do mesmo jeito)", () => {
    for (const d of [28.886, 15.851, 49.43, 57.89]) {
      expect(needsTrim(d)).toBe(false);
    }
  });

  it("exatamente no teto não corta; um décimo acima corta", () => {
    expect(needsTrim(STORY_MAX_SECONDS)).toBe(false);
    expect(needsTrim(STORY_MAX_SECONDS + 0.1)).toBe(true);
  });

  it("duração AUSENTE não corta — cortar por precaução mutilaria vídeo bom", () => {
    // O M-199 tratou "ausente" como "pode publicar" e o vídeo longo passou.
    // O oposto (cortar quando não sabe) seria igualmente errado: perderia
    // conteúdo de um vídeo que talvez coubesse. O guard do publish resolve.
    for (const v of [null, undefined, 0, -1, NaN, Infinity]) {
      expect(needsTrim(v as number | null | undefined)).toBe(false);
    }
  });

  it("string numérica vinda do banco não quebra a decisão", () => {
    // `real` do Postgres pode chegar como string dependendo do driver.
    expect(needsTrim("66.967" as unknown as number)).toBe(true);
    expect(needsTrim("28.886" as unknown as number)).toBe(false);
  });

  it("o corte fica ABAIXO do teto, com folga — não exatamente nele", () => {
    // 59 e não 60: a duração que o ffmpeg entrega tem fração de frame e
    // cortar rente ao teto deixa o container na mão do arredondamento.
    expect(STORY_TRIM_SECONDS).toBeLessThan(STORY_MAX_SECONDS);
    expect(needsTrim(STORY_TRIM_SECONDS)).toBe(false);
  });
});

describe("M-204 — o filtro de vídeo (o layout É a regra)", () => {
  const FONTE = "/app/src/python/fonts/Inter-Bold.ttf";

  it("escreve a CTA escolhida pelo fundador, em duas linhas", () => {
    const f = buildStoryFilter(FONTE, "@inteligenciafelix");
    // Duas linhas: a 2ª ganha a cor de destaque, então o texto não aparece
    // concatenado no filtro — conferimos linha a linha.
    for (const linha of STORY_CTA_LINES) expect(f).toContain(`text='${linha}'`);
    expect(STORY_CTA_TEXT).toBe("POST COMPLETO NO FEED");
  });

  it("a CTA não promete nada que a plataforma não entrega", () => {
    // Doutrina de CTA honesta (M-71/M-160): nunca "link na bio", nunca
    // entrega por DM. E "REEL COMPLETO" foi trocado por "POST COMPLETO" no
    // M-204b justamente porque, com a CTA em todo Story, "completo" mentia
    // no Story que já levava o vídeo inteiro.
    const proibido = [/link na bio/i, /no link/i, /chama no direct/i, /mando por dm/i];
    for (const re of proibido) expect(STORY_CTA_TEXT).not.toMatch(re);
    expect(STORY_CTA_TEXT).not.toMatch(/reel completo/i);
  });

  it("o vídeo vai em TELA CHEIA — nada de encolher para caber a CTA", () => {
    // ⚠️ M-204c — A 1ª versão encolhia o vídeo (scale=810:1440 + pad) para a
    // CTA não cobrir nada. O fundador inverteu: "o texto pode ficar em cima
    // do vídeo atrapalhando a visualização mas com o texto intacto pra gerar
    // curiosidade e levar a pessoa pro feed, é uma estratégia". Story que
    // mostra tudo confortavelmente não dá motivo para o espectador sair dele.
    const f = buildStoryFilter(FONTE, null);
    expect(f).not.toContain("scale=");
    expect(f).not.toContain("pad=");
  });

  it("a faixa SOBREPÕE o vídeo, cobre bastante e fica CENTRADA", () => {
    // M-204d — o fundador viu o Story publicado e pediu "maior e bem no
    // centro pra tampar mais o vídeo e dar mais curiosidade". Testamos a
    // REGRA (cobertura substancial + centro do quadro), não os pixels — a
    // versão anterior fixava `h=210` e virava número mágico: quebrava a cada
    // ajuste fino sem proteger nada do que importa.
    const f = buildStoryFilter(FONTE, null);
    const box = f.match(/drawbox=x=0:y=(\d+):w=(\d+):h=(\d+)/);
    expect(box).not.toBeNull();
    const [y, w, h] = box!.slice(1).map(Number);

    expect(w).toBe(1080); // faixa de ponta a ponta
    // Cobre pelo menos 15% da altura — abaixo disso vira tarja decorativa e
    // não tapa nada, que era o problema que a estratégia veio resolver.
    expect(h / 1920).toBeGreaterThanOrEqual(0.15);
    // Centrada: o meio da faixa fica a menos de 5% do meio do quadro.
    const centroFaixa = y + h / 2;
    expect(Math.abs(centroFaixa - 1920 / 2) / 1920).toBeLessThan(0.05);
  });

  it("a assinatura fica DENTRO da faixa, não solta sobre o vídeo", () => {
    // No 1º Story publicado o @ caiu logo abaixo da faixa, cinza sobre
    // imagem em movimento, e ficou quase ilegível. O fundo que protege a
    // CTA tem de proteger o @ também.
    const f = buildStoryFilter(FONTE, "@inteligenciafelix");
    const box = f.match(/drawbox=x=0:y=(\d+):w=\d+:h=(\d+)/)!;
    const topo = Number(box[1]);
    const base = topo + Number(box[2]);
    const yHandle = Number(f.match(/text='@inteligenciafelix'[^,]*:y=(\d+)/)![1]);
    expect(yHandle).toBeGreaterThan(topo);
    expect(yHandle).toBeLessThan(base);
  });

  it("o TEXTO fica intacto: fundo quase opaco por trás dele", () => {
    // O vídeo pode ser tapado; o texto não pode competir com o que passa
    // atrás. Alpha baixo devolveria texto ilegível sobre imagem em movimento.
    const f = buildStoryFilter(FONTE, null);
    const m = f.match(/color=0x0B0B14@([\d.]+)/);
    expect(m).not.toBeNull();
    expect(Number(m![1])).toBeGreaterThanOrEqual(0.85);
  });

  it("a CTA fica dentro da área que a UI do Instagram NÃO cobre", () => {
    // Erro da 2ª tentativa: faixa em y=1560 caía na zona do "Enviar
    // mensagem". O Instagram reserva ~250px em cima e embaixo de 1920.
    const SAFE_TOP = 250;
    const SAFE_BOTTOM = 1920 - 250;
    const f = buildStoryFilter(FONTE, "@x");
    const ys = [...f.matchAll(/:y=(\d+)/g)].map((m) => Number(m[1]));
    expect(ys.length).toBeGreaterThan(0);
    for (const y of ys) {
      expect(y).toBeGreaterThan(SAFE_TOP);
      expect(y).toBeLessThan(SAFE_BOTTOM);
    }
  });

  it("sem fonte não gera filtro — variante sem CTA é compute desperdiçado", () => {
    // A variante existe PARA carregar a CTA. Sem texto ela é uma cópia
    // recodificada do reel: mesmo resultado, custo à toa. O chamador
    // devolve null e o publish usa o reel original.
    expect(buildStoryFilter(null, "@inteligenciafelix")).toBe("");
  });

  it("sem handle, a CTA sai sozinha — nunca inventamos um @", () => {
    const f = buildStoryFilter(FONTE, null);
    for (const linha of STORY_CTA_LINES) expect(f).toContain(`text='${linha}'`);
    // Nenhum drawtext de assinatura. (o '@' do alpha da drawbox não conta)
    expect(f).not.toMatch(/text='@/);
  });

  it("escapa ':' do caminho e do handle — senão o filtro inteiro quebra", () => {
    // Caminho do Windows (C:\...) e handle com ':' viram sintaxe de filtro no
    // ffmpeg, e o erro sai como "Invalid argument", sem apontar a causa.
    const f = buildStoryFilter("C:\\app\\fonts\\Inter-Bold.ttf", "@a:b");
    expect(f).toContain("C\\:/app/fonts/Inter-Bold.ttf");
    expect(f).toContain("@a\\:b");
    expect(f).not.toContain("C:/app");
  });
});
