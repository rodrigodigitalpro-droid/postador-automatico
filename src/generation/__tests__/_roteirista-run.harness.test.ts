/**
 * Harness REAL do Roteirista (M-53) — chama generateVideoScript com credenciais
 * reais do Gemini e imprime o roteiro completo + custo em créditos do Flow.
 *
 * NÃO é teste unitário: faz chamadas de rede reais (Gemini grounding + JSON).
 * Timeout: 120s (2 chamadas Gemini: pesquisa grounded + estruturação JSON).
 *
 * Uso (excluído do `npm test`; rode sob demanda):
 *   npm run test:harness   # todos os harness
 *   npx vitest run --config vitest.harness.config.ts src/generation/__tests__/_roteirista-run.harness.test.ts
 */

// Carrega variáveis do .env antes de qualquer import que leia process.env.
// AUD-F1: resolve a partir do cwd (raiz do repo, onde o vitest roda) em vez de
// import.meta.url — o tsc compila para CommonJS e TS1470 proibia o import.meta.
import fs from "fs";
import path from "path";

const envPath = path.resolve(process.cwd(), ".env");

if (fs.existsSync(envPath)) {
  const raw = fs.readFileSync(envPath, "utf-8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx < 1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, "");
    if (key && !(key in process.env)) {
      process.env[key] = val;
    }
  }
}

import { describe, it, expect } from "vitest";
import {
  generateVideoScript,
  planScenes,
  CREDIT_COST,
  type VideoScript,
} from "../script-writer.js";

// Brief on-brand para @inteligenciafelix
const NICHE = "IA descomplicada / IA no dia a dia";
const HANDLE = "inteligenciafelix";
const BUDGET_CREDITS = 1000; // orçamento mensal total disponível

// Formato "ferramentas" — mais alinhado ao brief (ferramentas gratuitas pouco conhecidas)
const FORMAT = "ferramentas" as const;

describe("Roteirista harness REAL — @inteligenciafelix", () => {
  it(
    "gera roteiro completo de ferramentas de IA gratuitas pouco conhecidas",
    { timeout: 120_000 },
    async () => {
      const plan = planScenes(BUDGET_CREDITS);

      console.log("\n");
      console.log("=".repeat(60));
      console.log("ROTEIRISTA M-53 — HARNESS REAL");
      console.log("=".repeat(60));
      console.log(`Nicho:    ${NICHE}`);
      console.log(`Handle:   @${HANDLE}`);
      console.log(`Budget:   ${BUDGET_CREDITS} créditos`);
      console.log(`Formato:  ${FORMAT}`);
      console.log(`Plano:    ${plan.sceneCount} cenas × ${plan.sceneDurationS}s`);
      console.log(`Custo estimado: ${plan.creditsEstimated} créditos`);
      console.log("=".repeat(60));
      console.log("Gerando roteiro (2 chamadas Gemini)...");
      console.log();

      let script: VideoScript;
      try {
        script = await generateVideoScript({
          niche: NICHE,
          budgetCredits: BUDGET_CREDITS,
          instagramHandle: HANDLE,
          format: FORMAT,
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error("\n[ERRO DO ROTEIRISTA]", msg);

        // Detecta cota esgotada do Gemini
        const isQuota =
          msg.includes("429") ||
          msg.toLowerCase().includes("quota") ||
          msg.toLowerCase().includes("resource_exhausted") ||
          msg.toLowerCase().includes("rate limit");

        if (isQuota) {
          console.error(
            "\n[DIAGNÓSTICO] Cota Gemini esgotada (429/RESOURCE_EXHAUSTED)."
          );
          console.error(
            "Ação F-1: recarregar créditos no Google AI Studio ou aguardar reset."
          );
        } else {
          console.error("\n[DIAGNÓSTICO] Erro diferente de cota:", msg);
        }

        throw err;
      }

      // ── Imprimir roteiro completo ──
      console.log("\n" + "=".repeat(60));
      console.log("ROTEIRO GERADO");
      console.log("=".repeat(60));
      console.log(JSON.stringify(script, null, 2));

      // ── Sumário legível ──
      console.log("\n" + "=".repeat(60));
      console.log("SUMÁRIO PARA O FUNDADOR");
      console.log("=".repeat(60));
      console.log(`Tópico:       ${script.topic}`);
      console.log(`Hook (tarja): ${script.hookFrase}`);
      console.log(`Formato:      ${script.format}`);
      console.log(`Cenas:        ${script.sceneCount}`);
      console.log(`Duração/cena: ${script.sceneDurationS}s`);
      console.log(
        `Duração total estimada: ~${script.sceneCount * script.sceneDurationS}s`
      );
      console.log(`Créditos estimados: ${script.creditsEstimated} / ${BUDGET_CREDITS}`);
      console.log();

      console.log("─".repeat(60));
      console.log("CENAS (fala + b-roll):");
      console.log("─".repeat(60));
      for (let i = 0; i < script.scenes.length; i++) {
        const cena = script.scenes[i];
        console.log(
          `\nCENA ${i + 1} [${cena.role.toUpperCase()}] — ${cena.durationS}s (${CREDIT_COST[cena.durationS] ?? "?"} créditos)`
        );
        console.log(`  Fala:   ${cena.fala}`);
        console.log(`  B-roll: ${cena.broll}`);
        console.log(`  Flow prompt: ${cena.flowPrompt}`);
      }

      if (script.tools && script.tools.length > 0) {
        console.log("\n─".repeat(60));
        console.log("FERRAMENTAS REAIS CITADAS:");
        for (const tool of script.tools) {
          console.log(`  • ${tool.name} — ${tool.url}`);
        }
      }

      // Verificar CTA honesto (sem promessa de DM/comentário)
      const allFalas = script.scenes.map((s) => s.fala.toLowerCase()).join(" ");
      const badPatterns = [
        "manda no direct",
        "manda no dm",
        "comenta aqui",
        "deixa nos comentários",
        "comenta e eu mando",
        "me manda",
        "envio no direct",
        "te mando",
        "mando no direct",
        "pelo direct",
        "no direct",
        "no dm",
      ];
      const hasBadCta = badPatterns.filter((p) => allFalas.includes(p));

      console.log("\n─".repeat(60));
      console.log("VERIFICAÇÃO DOUTRINA @odanilogato:");
      if (hasBadCta.length > 0) {
        console.warn(
          `[AVISO] CTA proibido detectado: ${hasBadCta.join(", ")}`
        );
      } else {
        console.log("  [OK] Nenhum CTA prometendo entrega por DM/comentário.");
      }
      console.log("=".repeat(60));
      console.log();

      // Asserts mínimos para o vitest não marcar como sem asserts
      expect(script.scenes.length).toBeGreaterThan(0);
      expect(script.hookFrase).toBeTruthy();
      expect(script.creditsEstimated).toBeGreaterThan(0);
      expect(script.creditsEstimated).toBeLessThanOrEqual(BUDGET_CREDITS);
      expect(hasBadCta).toHaveLength(0);
    }
  );
});
