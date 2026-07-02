import { describe, it, expect } from "vitest";
import { decideOn190 } from "../refresh-token-core.js";

// AUD-F2 — decisão PURA do tratamento do erro 190 (token morto). O SUCESSO só
// existe quando havia credenciais do app E o refresh funcionou → 'defer'
// (devolve a publicação à fila, NÃO desativa). Qualquer outro caso → 'deactivate'
// (comportamento antigo: desativa a conta + marca failed).
describe("decideOn190 (AUD-F2 — 190 com refresh)", () => {
  it("credenciais presentes + refresh OK → 'defer'", () => {
    expect(
      decideOn190({ hasAppCredentials: true, refreshSucceeded: true })
    ).toBe("defer");
  });

  it("credenciais presentes + refresh FALHOU → 'deactivate'", () => {
    expect(
      decideOn190({ hasAppCredentials: true, refreshSucceeded: false })
    ).toBe("deactivate");
  });

  it("credenciais AUSENTES (mesmo com refreshSucceeded=false) → 'deactivate'", () => {
    expect(
      decideOn190({ hasAppCredentials: false, refreshSucceeded: false })
    ).toBe("deactivate");
  });

  it("credenciais ausentes nunca defere, mesmo que o flag de sucesso viesse true", () => {
    // Defesa: sem credenciais não há como ter renovado; a decisão nunca defere.
    expect(
      decideOn190({ hasAppCredentials: false, refreshSucceeded: true })
    ).toBe("deactivate");
  });
});
