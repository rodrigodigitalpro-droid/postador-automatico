import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  parseQualityVerdict,
  buildQualityGatePrompt,
  detectCtaViolations,
  QUALITY_GATE_THRESHOLD,
} from "./quality-gate.js";
import type { GeneratedContent } from "../schemas/generated-content.js";

describe("parseQualityVerdict", () => {
  it("aceita JSON válido com score numérico", () => {
    const v = parseQualityVerdict('{"score": 82, "notes": "Hook forte."}');
    expect(v).toEqual({ score: 82, notes: "Hook forte." });
  });

  it("tolera fences de markdown", () => {
    const v = parseQualityVerdict('```json\n{"score": 70, "notes": "ok"}\n```');
    expect(v?.score).toBe(70);
  });

  it("coage score em string para número", () => {
    const v = parseQualityVerdict('{"score": "65", "notes": "x"}');
    expect(v?.score).toBe(65);
  });

  it("clampa score fora de 0-100", () => {
    expect(parseQualityVerdict('{"score": 140, "notes": ""}')?.score).toBe(100);
    expect(parseQualityVerdict('{"score": -5, "notes": ""}')?.score).toBe(0);
  });

  it("arredonda score fracionário", () => {
    expect(parseQualityVerdict('{"score": 79.6, "notes": ""}')?.score).toBe(80);
  });

  it("retorna null para JSON inválido", () => {
    expect(parseQualityVerdict("não é json")).toBeNull();
  });

  it("retorna null sem score", () => {
    expect(parseQualityVerdict('{"notes": "sem nota"}')).toBeNull();
  });

  it("retorna null para score não-numérico", () => {
    expect(parseQualityVerdict('{"score": "alto", "notes": ""}')).toBeNull();
  });

  it("notes ausente vira string vazia", () => {
    expect(parseQualityVerdict('{"score": 50}')?.notes).toBe("");
  });
});

describe("buildQualityGatePrompt", () => {
  const carousel: GeneratedContent = {
    format: "carousel",
    slides: ["Hook aqui", "Ponto 1", "CTA final"],
    caption: "Legenda com CTA",
    hashtags: ["#cha", "#emagrecimento"],
  } as GeneratedContent;

  it("inclui slides numerados para carrossel", () => {
    const p = buildQualityGatePrompt(carousel, "emagrecimento");
    expect(p).toContain("1. Hook aqui");
    expect(p).toContain("3. CTA final");
    expect(p).toContain("emagrecimento");
  });

  it("usa script para formatos não-carrossel", () => {
    const image = {
      format: "image",
      script: "Uma linha de impacto",
      caption: "Legenda",
      hashtags: ["#x"],
    } as GeneratedContent;
    const p = buildQualityGatePrompt(image, "fitness");
    expect(p).toContain("Uma linha de impacto");
  });

  it("pede o contrato JSON de saída", () => {
    const p = buildQualityGatePrompt(carousel, "x");
    expect(p).toContain('"score"');
    expect(p).toContain('"notes"');
  });

  it("injeta o CHECKLIST DA DOUTRINA só para reel/video (M-54)", () => {
    const video = {
      format: "video",
      script: "Roteiro do reel aqui",
      caption: "Legenda",
      hashtags: ["#ia"],
    } as GeneratedContent;
    const pVideo = buildQualityGatePrompt(video, "ia");
    expect(pVideo).toContain("CHECKLIST DA DOUTRINA");
    // Estrutura coesa: corpo sem CTA + CTA só no final (substitui follow precoce/interação no corpo).
    expect(pVideo).toContain("COESÃO");
    expect(pVideo).toContain("CORPO SEM CTA");
    expect(pVideo).toContain("CTA FINAL");
    expect(pVideo).toContain("NEWSJACKING");
    // A doutrina antiga premiava follow precoce / interação NO CORPO — agora é proibido.
    expect(pVideo).not.toContain("FOLLOW PRECOCE");
    expect(pVideo).not.toContain("comando de interação no corpo");

    // Carrossel NÃO recebe o checklist de reel.
    const pCarousel = buildQualityGatePrompt(carousel, "x");
    expect(pCarousel).not.toContain("CHECKLIST DA DOUTRINA");
  });

  it("injeta a REGRA-TETO DE COMPLETUDE (M-125 — promete e não entrega o COMO → máx 50)", () => {
    const p = buildQualityGatePrompt(carousel, "ia");
    expect(p).toContain("REGRA-TETO DE COMPLETUDE");
    expect(p).toContain("NÃO PODE passar de 50");
    // O caso real que motivou a regra fica documentado no prompt do juiz.
    expect(p).toContain("truque com o Gemini");
  });

  it("injeta a REGRA-TETO DE CTA ÚNICA (M-125 — 2+ CTAs empilhadas → máx 65)", () => {
    const p = buildQualityGatePrompt(carousel, "ia");
    expect(p).toContain("REGRA-TETO DE CTA ÚNICA");
    expect(p).toContain("NÃO PODE passar de 65");
    // A CTA final legítima de reel (seguir + "links na legenda") NÃO conta.
    expect(p).toContain("NÃO aciona este teto");
  });

  it("M-125 NÃO mexe na soma dos 5 critérios (30+20+15+20+15 = 100)", () => {
    const p = buildQualityGatePrompt(carousel, "ia");
    expect(p).toContain("HOOK (0-30)");
    expect(p).toContain("ESPECIFICIDADE (0-20)");
    expect(p).toContain("ANTI-SLOP (0-15)");
    expect(p).toContain("VOZ HUMANA (0-20)");
    // M-141 — critério 5 virou COMPARTILHABILIDADE (sends por DM pesam 3-5x
    // um like no ranking do IG); a soma continua 100.
    expect(p).toContain("COMPARTILHABILIDADE + CTA (0-15)");
  });
});

describe("detectCtaViolations — integridade da CTA (programática)", () => {
  function video(caption: string, script = "Roteiro do reel."): GeneratedContent {
    return {
      format: "video",
      script,
      caption,
      hashtags: ["#ia"],
    } as GeneratedContent;
  }

  it("PEGA promessa de 'link na bio' na legenda", () => {
    const v = detectCtaViolations(video("Curtiu? O link tá na bio!"));
    expect(v).toContain("link-na-bio");
  });

  it("PEGA variações: 'link no perfil' e 'na minha bio'", () => {
    expect(
      detectCtaViolations(video("Acesse o link no perfil pra saber mais."))
    ).toContain("link-na-bio");
    expect(
      detectCtaViolations(video("Tudo na minha bio, corre lá."))
    ).toContain("link-na-bio");
  });

  it("também varre o SLIDE do carrossel (não só a legenda)", () => {
    const carousel = {
      format: "carousel",
      slides: ["Hook", "Ponto", "Link na bio pra baixar"],
      caption: "Legenda limpa.",
      hashtags: ["#x"],
    } as GeneratedContent;
    expect(detectCtaViolations(carousel)).toContain("link-na-bio");
  });

  it("APROVA CTA 'os links estão na legenda' SEM a IA escrever URL (M-93: links reais o sistema anexa)", () => {
    const v = detectCtaViolations(
      video("Os links estão na legenda aqui embaixo. Me segue e salva!")
    );
    expect(v).toEqual([]);
  });

  it("PEGA promessa de entrega por DM/comentário (regressão)", () => {
    expect(
      detectCtaViolations(video("Comenta 'EU QUERO' que eu te mando no direct."))
    ).toContain("entrega-dm-comentario");
    expect(
      detectCtaViolations(video("Me chama no DM que eu envio o PDF."))
    ).toContain("entrega-dm-comentario");
  });

  it("APROVA CTA de engajamento puro (sem bio, sem DM)", () => {
    expect(
      detectCtaViolations(
        video("Salva esse pra não perder e comenta qual te pegou mais.")
      )
    ).toEqual([]);
  });

  // ── M-71 — OFERTA INEXISTENTE: prometer baixar guia/material que não existe ──

  it("PEGA 'baixe o guia gratuito' (deliverable que a conta não tem)", () => {
    expect(
      detectCtaViolations(video("Gostou? Baixe o guia gratuito de prompts agora!"))
    ).toContain("oferta-inexistente");
  });

  // ── M-93 — URL/site INVENTADO no conteúdo (a IA não pode escrever URLs) ──

  it("PEGA domínio inventado na legenda (site que não existe)", () => {
    expect(
      detectCtaViolations(video("Material grátis em iadescomplicada.com.br/materiais"))
    ).toContain("url-inventada");
  });

  it("PEGA URL http(s) e domínios .io/.ai no conteúdo", () => {
    expect(detectCtaViolations(video("Acesse https://meusite.io/x"))).toContain("url-inventada");
    expect(
      detectCtaViolations({
        format: "carousel",
        slides: ["Hook", "Veja em promptspro.ai"],
        caption: "Legenda.",
        hashtags: ["#x"],
      } as GeneratedContent)
    ).toContain("url-inventada");
  });

  it("NÃO marca url-inventada em texto sem URL nem menção de ferramenta sem domínio", () => {
    expect(
      detectCtaViolations(video("Use o ChatGPT e o Canva. Salva e me segue.", "Use o ChatGPT e o Canva."))
    ).not.toContain("url-inventada");
  });

  it("PEGA 'garanta seu e-book' e 'o checklist completo tá no link'", () => {
    expect(
      detectCtaViolations(video("Garanta seu e-book exclusivo de IA."))
    ).toContain("oferta-inexistente");
    expect(
      detectCtaViolations(video("O checklist completo tá no link da descrição."))
    ).toContain("oferta-inexistente");
  });

  it("PEGA no SLIDE do carrossel (CTA final 'baixe a planilha')", () => {
    const carousel = {
      format: "carousel",
      slides: ["Hook", "Dica 1", "Baixe a planilha completa pra organizar tudo"],
      caption: "Legenda limpa.",
      hashtags: ["#x"],
    } as GeneratedContent;
    expect(detectCtaViolations(carousel)).toContain("oferta-inexistente");
  });

  it("NÃO flaga 'baixe o app Notion' (app REAL, não um deliverable fabricado)", () => {
    expect(detectCtaViolations(video("Baixe o app Notion e teste hoje."))).toEqual([]);
    expect(
      detectCtaViolations(video("É só baixar o ChatGPT no celular e usar."))
    ).toEqual([]);
  });

  // ── M-73 — buraco real: "EU PREPAREI um material gratuito" (verbo ≠ "baixe") ──

  it("PEGA 'eu preparei um material completo com guias... prompts PRONTOS' (frase do post real)", () => {
    const v = detectCtaViolations(
      video(
        "Eu preparei um material completo com guias, dicas e prompts PRONTOS para você aplicar. É gratuito."
      )
    );
    expect(v).toContain("oferta-inexistente");
  });

  it("PEGA verbos de CRIAÇÃO além de download (criei/montei/disponibilizei)", () => {
    expect(detectCtaViolations(video("Criei um e-book exclusivo de IA pra você."))).toContain(
      "oferta-inexistente"
    );
    expect(detectCtaViolations(video("Montei um kit de prompts gratuito."))).toContain(
      "oferta-inexistente"
    );
  });

  it("PEGA promessa de entrega futura recorrente ('os próximos guias')", () => {
    expect(
      detectCtaViolations(video("Me segue pra não perder os próximos guias práticos!"))
    ).toContain("oferta-inexistente");
  });

  it("PEGA 'material gratuito' / 'guias prontos' (deliverable + isca)", () => {
    expect(detectCtaViolations(video("Tenho um material gratuito sobre isso."))).toContain(
      "oferta-inexistente"
    );
  });

  it("NÃO flaga 'preparei esse post com carinho' (post ≠ deliverable de conteúdo)", () => {
    expect(detectCtaViolations(video("Preparei esse post com muito carinho pra vocês."))).toEqual(
      []
    );
  });

  // ── Novos testes BIO_PROMISE_RE: perfil + possessivos ────────────────────────

  it("PEGA 'no meu perfil' (possessivo masculino)", () => {
    expect(
      detectCtaViolations(video("O link está no meu perfil, corre lá!"))
    ).toContain("link-na-bio");
  });

  it("PEGA 'no perfil' (sem possessivo)", () => {
    expect(
      detectCtaViolations(video("O link está no perfil pra saber mais."))
    ).toContain("link-na-bio");
  });

  it("PEGA 'no seu perfil' (possessivo masculino alheio)", () => {
    expect(
      detectCtaViolations(video("Acessa o link no seu perfil."))
    ).toContain("link-na-bio");
  });

  it("PEGA 'Link na minha bio' (variação explícita do briefing)", () => {
    expect(
      detectCtaViolations(video("Link na minha bio aqui em cima."))
    ).toContain("link-na-bio");
  });

  it("PEGA formato image com 'link na bio' na legenda", () => {
    const image: GeneratedContent = {
      format: "image",
      script: "Imagem motivacional.",
      caption: "Acesse o link na bio pra baixar grátis!",
      hashtags: ["#ia"],
    } as GeneratedContent;
    expect(detectCtaViolations(image)).toContain("link-na-bio");
  });

  // ── Novos testes DM_DELIVERY_RE: verbos-gatilho adicionais ──────────────────

  it("PEGA 'escreve nos comentários que eu envio o material'", () => {
    expect(
      detectCtaViolations(
        video("Escreve nos comentários que eu envio o material pra você.")
      )
    ).toContain("entrega-dm-comentario");
  });

  it("PEGA 'Comenta IA que eu te mando o PDF no direct'", () => {
    expect(
      detectCtaViolations(
        video("Comenta IA que eu te mando o PDF no direct.")
      )
    ).toContain("entrega-dm-comentario");
  });

  // ── Testes negativos: CTA de engajamento honesta NÃO pode ser flagada ────────

  it("NÃO flaga 'Comenta qual vai testar primeiro e salva esse vídeo!'", () => {
    expect(
      detectCtaViolations(
        video("Comenta qual vai testar primeiro e salva esse vídeo!")
      )
    ).toEqual([]);
  });

  it("M-93: 'os links estão na legenda' SEM URL escrita pela IA → limpo", () => {
    expect(
      detectCtaViolations(video("Me segue, posto isso todo dia. Os links estão na legenda."))
    ).toEqual([]);
  });

  it("M-93: a MESMA CTA com URL escrita pela IA → url-inventada (política nova)", () => {
    expect(
      detectCtaViolations(
        video("Me segue. Os links estão na legenda.\n🔗 Ferramenta → https://exemplo.com")
      )
    ).toContain("url-inventada");
  });

  it("NÃO flaga 'Comenta o que você achou.'", () => {
    expect(
      detectCtaViolations(video("Comenta o que você achou."))
    ).toEqual([]);
  });
});

describe("QUALITY_GATE_THRESHOLD", () => {
  it("default é 75 (sem env override)", () => {
    // Em ambiente de teste a env não é setada — documenta o default.
    expect(QUALITY_GATE_THRESHOLD).toBe(75);
  });
});

// M-186 — CTA ausente não é penalizada quando o conteúdo é auto-suficiente
describe("M-226 — critério (a) do TESTE DO HOOK: número como fato, não listicle", () => {
  it("o juiz conta número como FATO e não aceita contagem de listicle", () => {
    const p = buildQualityGatePrompt(
      { format: "carousel", slides: ["Hook"], caption: "Legenda", hashtags: [] } as GeneratedContent,
      "ia"
    );
    expect(p).toContain("(a) número como FATO (preço, dado medido, data");
    expect(p).toContain("NÃO conta e gancho de listicle é nota baixa");
    expect(p).not.toContain("(a) número específico,");
    expect(p).not.toContain("abra com um número específico");
  });
});

describe("M-186 — rubrica de CTA no quality-gate", () => {
  // Estes testes cobrem o caminho antigo (M-186): CTA_COMMENT_MODE ficou default on em 2026-11-22.
  beforeEach(() => { process.env.CTA_COMMENT_MODE = "off"; });
  afterEach(() => { delete process.env.CTA_COMMENT_MODE; });

  it("o critério 5 (Instagram) aceita ausência de CTA quando conteúdo é auto-suficiente", () => {
    const p = buildQualityGatePrompt(
      {
        format: "video",
        script: "A China lançou uma IA open-source que transforma vídeos em cenas 3D.",
        caption: "Impressionante. Isso muda o jogo do vídeo gerado.",
        hashtags: ["#ia"],
      } as GeneratedContent,
      "inteligencia artificial"
    );
    // A rubrica deve deixar claro que ausência de CTA é aceitável (33% dos posts manuais)
    expect(p).toContain("AUSÊNCIA DE CTA EXPLÍCITA é aceitável");
    expect(p).toContain("33%");
  });

  it("o critério 5 (Instagram) define 'salva esse post' como CTA preferencial", () => {
    const p = buildQualityGatePrompt(
      { format: "carousel", slides: ["Hook"], caption: "Salva!", hashtags: [] } as GeneratedContent,
      "ia"
    );
    expect(p).toContain("salva esse post");
    expect(p).toContain("45%");
  });

  it("o Threads mantém o contrato de CTA leve/opcional (sem mudança)", () => {
    const p = buildQualityGatePrompt(
      { format: "text", caption: "IA não é mágica. É código." } as GeneratedContent,
      "ia"
    );
    // Threads permanece com seu próprio critério
    expect(p).toContain("post de TEXTO NATIVO do Threads");
    // E NÃO tem o critério de Instagram
    expect(p).not.toContain("COMPARTILHABILIDADE + CTA (0-15) [M-141");
  });
});
