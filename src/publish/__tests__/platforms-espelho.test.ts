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
