/**
 * PROOF do M-90: como o brief de HOJE caiu no fallback sazonal ("Verão da IA"),
 * o getOrCreateDailyBrief deve REUSAR o brief recente com NOTÍCIA REAL. Lê o
 * banco de produção (read-only).
 *
 *   npx vitest run --config vitest.harness.config.ts src/intelligence/__tests__/_threads-topic-proof.harness.test.ts
 */
import { describe, it, expect } from "vitest";
import fs from "fs";

function loadEnv() {
  for (const f of ["web/.env.local", ".env"]) {
    if (!fs.existsSync(f)) continue;
    for (const line of fs.readFileSync(f, "utf8").split("\n")) {
      const m = /^([A-Z_][A-Z0-9_]*)=(.*)$/.exec(line.trim());
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
    }
  }
}

describe("PROOF M-90 — reuso de brief com notícia real", () => {
  it("getOrCreateDailyBrief reusa o brief recente QUENTE quando o de hoje é sazonal", async () => {
    loadEnv();
    const { getOrCreateDailyBrief, hasHotNewsAngle } = await import(
      "../market-intel.js"
    );
    const brief = await getOrCreateDailyBrief("inteligência artificial");
    console.log("HOT?", brief ? hasHotNewsAngle(brief) : "(null)");
    console.log(
      "ANGLES:",
      JSON.stringify(
        brief?.angles?.map((a) => ({ type: a.type, hook: a.hook.slice(0, 80) })),
        null,
        1
      )
    );
    expect(brief).toBeTruthy();
    // Com o fix, o brief retornado deve ser QUENTE (reusou o de 26/06), não sazonal.
    expect(hasHotNewsAngle(brief!)).toBe(true);
  }, 60_000);
});
