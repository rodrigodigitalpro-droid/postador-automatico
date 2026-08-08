// src/publish/__tests__/platforms-espelho.test.ts
//
// M-199b — O ESPELHO PRECISA ESPELHAR.
//
// CASO REAL (06/08/2026): o M-199 adicionou a rede `instagram_story` em
// src/publish/platforms.ts (motor). O fundador foi marcar a opção em
// /settings e ela não existia — o painel tem uma CÓPIA própria
// (web/lib/platforms.ts), cujo cabeçalho já dizia "Espelha
// src/publish/platforms.ts do MOTOR (manter em sincronia)". Eu mexi em um
// lado só, e a rede ficou publicável pelo motor e invisível pro dono.
//
// Comentário pedindo sincronia não sincroniza. Este teste compara os VALORES
// REAIS importados dos dois módulos — não o texto dos arquivos, que qualquer
// mudança de formatação quebraria. Mesma doutrina do check-schema-drift, que
// já protege os dois schemas do banco.
//
// SE ESTE TESTE QUEBRAR: adicione a rede NOS DOIS arquivos. Não relaxe o teste.
import { describe, it, expect } from "vitest";
import {
  SUPPORTED_PLATFORMS as MOTOR_PLATFORMS,
  PLATFORM_LABEL as MOTOR_LABEL,
  PLATFORM_AUTOMATION as MOTOR_AUTO,
  platformSupportsFormat as motorSupports,
} from "../platforms.js";
import {
  SUPPORTED_PLATFORMS as PAINEL_PLATFORMS,
  PLATFORM_LABEL as PAINEL_LABEL,
  PLATFORM_AUTOMATION as PAINEL_AUTO,
  platformSupportsFormat as painelSupports,
  CONNECT_URL,
  DERIVED_FROM_INSTAGRAM,
  withDerivedPlatforms,
} from "../../../web/lib/platforms.js";

/** Todos os formatos que o pipeline produz. */
const FORMATOS = ["image", "carousel", "reel", "text"] as const;

describe("M-199b — motor e painel listam as MESMAS redes", () => {
  it("SUPPORTED_PLATFORMS é idêntico (mesmos itens, mesma ordem)", () => {
    expect(
      [...PAINEL_PLATFORMS],
      "motor e painel divergiram — adicione a rede NOS DOIS arquivos"
    ).toEqual([...MOTOR_PLATFORMS]);
  });

  it("instagram_story está nos dois (a rede que expôs o problema)", () => {
    expect(MOTOR_PLATFORMS).toContain("instagram_story");
    expect(PAINEL_PLATFORMS).toContain("instagram_story");
  });

  it("todo rótulo é igual nos dois (o dono lê o do painel)", () => {
    for (const p of MOTOR_PLATFORMS) {
      expect(
        (PAINEL_LABEL as Record<string, string>)[p],
        `rótulo divergente ou ausente para "${p}"`
      ).toBe((MOTOR_LABEL as Record<string, string>)[p]);
    }
  });

  it("a disponibilidade de automação é igual nos dois", () => {
    // Se o painel disser 'ready' e o motor não souber publicar, o dono marca
    // uma rede que nunca sai — e o contrário esconde rede que funciona.
    for (const p of MOTOR_PLATFORMS) {
      expect(
        (PAINEL_AUTO as Record<string, string>)[p],
        `disponibilidade divergente para "${p}"`
      ).toBe((MOTOR_AUTO as Record<string, string>)[p]);
    }
  });

  it("os formatos aceitos por rede são iguais nos dois", () => {
    for (const p of MOTOR_PLATFORMS) {
      for (const f of FORMATOS) {
        expect(
          painelSupports(p as never, f),
          `"${p}" aceita "${f}"? motor e painel discordam`
        ).toBe(motorSupports(p as never, f));
      }
    }
  });
});

// ============================================================
// M-199c — NENHUMA REDE 'ready' PODE TER BOTÃO MORTO.
//
// CASO REAL (08/08): o fundador clicou em "conectar" no Story e nada
// acontecia. O CONNECT_URL não tinha entrada pra `instagram_story`, então o
// href caía em '#'. É a MESMA queixa que o M-175b já tinha resolvido pra
// Página do Facebook — e a mesma causa: rede nova entrando na lista sem
// entrada no mapa de conexão.
//
// Duas vezes o mesmo bug significa que o mapa precisa de teste, não de
// atenção.
// ============================================================
describe("M-199c — toda rede publicável tem para onde o botão levar", () => {
  it("nenhuma rede 'ready' fica sem CONNECT_URL (href '#' = botão morto)", () => {
    for (const p of PAINEL_PLATFORMS) {
      if ((PAINEL_AUTO as Record<string, string>)[p] !== "ready") continue;
      expect(
        (CONNECT_URL as Record<string, string | undefined>)[p],
        `"${p}" é publicável mas o botão Conectar não leva a lugar nenhum`
      ).toBeTruthy();
    }
  });

  it("as redes derivadas apontam para o OAuth do Instagram", () => {
    // Facebook e Story não têm fluxo próprio: mesmo token, mesmo consentimento.
    for (const p of DERIVED_FROM_INSTAGRAM) {
      expect(
        (CONNECT_URL as Record<string, string | undefined>)[p],
        `"${p}" deriva do IG e deve mandar pro OAuth dele`
      ).toBe("/api/auth/instagram/start");
    }
  });

  it("instagram_story é derivada (não tem conexão própria)", () => {
    expect(DERIVED_FROM_INSTAGRAM).toContain("instagram_story");
  });

  it("rede 'credential'/'unavailable' não precisa de URL (não é botão)", () => {
    // Elas mostram cadeado + motivo, não link — o teste acima não deve exigir.
    const naoReady = PAINEL_PLATFORMS.filter(
      (p) => (PAINEL_AUTO as Record<string, string>)[p] !== "ready"
    );
    expect(naoReady.length, "esperava ao menos uma rede não-ready").toBeGreaterThan(0);
  });
});

// ============================================================
// M-199d — REDE DERIVADA CONTA COMO CONECTADA (a quarta vez).
//
// CASO REAL (08/08): o fundador conectou o Story e marcou nas redes-padrão.
// Nada foi salvo. A action de /settings validava as redes contra as contas
// conectadas e tinha um `if (connectedSet.has('instagram'))
// connectedSet.add('facebook')` — só o Facebook. O Story caía no `missing`, a
// action devolvia "Conecte primeiro: Instagram (Story)" e RECUSAVA o
// salvamento inteiro; as redes-padrão continuaram as de 27/07.
//
// Foi o QUARTO lugar nesta semana onde "rede derivada do Instagram" precisou
// ser ensinada de novo (M-197b, M-199b, M-199c e agora). O padrão do erro é
// sempre o mesmo: um `if` literal com o nome de UMA rede, escrito quando só
// existia uma. Por isso a resposta não é mais um if — é a constante
// DERIVED_FROM_INSTAGRAM, e este teste, que falha se ela esvaziar ou se
// alguém adicionar rede derivada sem incluí-la.
// ============================================================
describe("M-199d — derivadas do Instagram", () => {
  it("Facebook e Story são derivados (não têm conexão própria)", () => {
    expect(DERIVED_FROM_INSTAGRAM).toContain("facebook");
    expect(DERIVED_FROM_INSTAGRAM).toContain("instagram_story");
  });

  it("toda derivada existe na lista de redes suportadas", () => {
    for (const d of DERIVED_FROM_INSTAGRAM) {
      expect(PAINEL_PLATFORMS, `"${d}" é derivada mas não é rede`).toContain(d);
    }
  });

  it("o próprio Instagram NÃO é derivado de si mesmo", () => {
    expect(DERIVED_FROM_INSTAGRAM).not.toContain("instagram");
  });

  it("toda derivada é 'ready' — se não publica, não deveria ser derivada", () => {
    for (const d of DERIVED_FROM_INSTAGRAM) {
      expect(
        (PAINEL_AUTO as Record<string, string>)[d],
        `"${d}" é derivada mas não está pronta pra publicar`
      ).toBe("ready");
    }
  });

  it("a lista não está vazia (guarda contra apagar sem querer)", () => {
    expect(DERIVED_FROM_INSTAGRAM.length).toBeGreaterThanOrEqual(2);
  });
});

// ============================================================
// M-199e — withDerivedPlatforms: UMA resposta para "esta rede conta como
// conectada?".
//
// A mesma pergunta foi respondida à mão em CINCO lugares nesta semana, sempre
// com um `if` literal citando só o Facebook — escrito quando ele era a única
// derivada. Cada lugar esquecido virou um bug distinto pro dono:
//   M-199c  botão "conectar" morto
//   M-199d  salvamento das redes-padrão recusado inteiro
//   M-199e  checkbox do Story travado (aparecia e não deixava marcar)
// ============================================================
describe("M-199e — withDerivedPlatforms", () => {
  it("IG conectado traz junto Página do FB e Story", () => {
    const r = withDerivedPlatforms(["instagram"]);
    expect(r).toContain("instagram");
    expect(r).toContain("facebook");
    expect(r).toContain("instagram_story");
  });

  it("sem Instagram, nada é derivado", () => {
    const r = withDerivedPlatforms(["threads", "youtube"]);
    expect(r).not.toContain("facebook");
    expect(r).not.toContain("instagram_story");
    expect(r.sort()).toEqual(["threads", "youtube"]);
  });

  it("preserva as redes que já estavam e não duplica", () => {
    const r = withDerivedPlatforms(["instagram", "facebook", "tiktok"]);
    expect(r.filter((x) => x === "facebook")).toHaveLength(1);
    expect(r).toContain("tiktok");
  });

  it("lista vazia continua vazia", () => {
    expect(withDerivedPlatforms([])).toEqual([]);
  });

  it("cobre TODA derivada — não só as duas de hoje", () => {
    // Se alguém adicionar uma terceira derivada, ela vem junto sem precisar
    // editar nenhum dos cinco call sites.
    const r = withDerivedPlatforms(["instagram"]);
    for (const d of DERIVED_FROM_INSTAGRAM) {
      expect(r, `"${d}" é derivada mas não veio`).toContain(d);
    }
  });
});
