// src/config/__tests__/env-example-contract.test.ts
//
// M-232 — CONTRATO DE VARIÁVEIS DE AMBIENTE DO MOTOR.
//
// O .env.example da raiz documentava ~25 das ~180 variáveis lidas em src/ e
// trigger/: quem subia o motor do zero não sabia que flag existia, e cada
// flag nova (M-2xx) nascia sem rastro. Este teste ESTÁTICO (lê os arquivos
// como texto, no padrão do schedules-m224) extrai todo nome literal lido via
// process.env.X / process.env["X"] / envFlag("X") / envInt("X") /
// envEnum("X") e falha se algum não estiver no .env.example (comentado ou
// não) nem na lista curta de internas abaixo. Comentário não impede, teste
// impede.
//
// Fora do escopo (de propósito): nomes dinâmicos (process.env[chave],
// `ZERNIO_ACCOUNT_${plataforma}`) — documentados como PREFIXO no .env.example
// — e arquivos de teste (__tests__ / *.test.ts), que podem inventar envs.
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const RAIZ = process.cwd();

/**
 * Internas: injetadas pelo runtime/CI/Node, não configuradas pelo operador.
 * Mantenha CURTA — variável de produto vai para o .env.example.
 */
const INTERNAS = new Set<string>([
  "NODE_ENV", // Node/Vitest
  "CI", // GitHub Actions
  "TRIGGER_ENVIRONMENT", // injetada pelo Trigger.dev (dev/staging/prod)
  "VITEST", // Vitest
]);

/** Prefixos de internas (TRIGGER_* é do runtime do Trigger.dev). */
const PREFIXOS_INTERNOS = ["TRIGGER_"];

function arquivosTs(dir: string): string[] {
  const out: string[] = [];
  for (const nome of readdirSync(dir)) {
    if (nome === "node_modules" || nome === "__tests__") continue;
    const caminho = join(dir, nome);
    if (statSync(caminho).isDirectory()) {
      out.push(...arquivosTs(caminho));
    } else if (nome.endsWith(".ts") && !nome.endsWith(".test.ts")) {
      out.push(caminho);
    }
  }
  return out;
}

/** Remove linhas que são só comentário (// ... ou * ... de bloco JSDoc). */
function semComentarios(src: string): string {
  return src
    .split("\n")
    .filter((linha) => !/^\s*(\/\/|\/\*|\*)/.test(linha))
    .join("\n");
}

const PADROES = [
  /process\.env\.([A-Z_][A-Z0-9_]*)/g,
  /process\.env\[\s*["'`]([A-Z_][A-Z0-9_]*)["'`]\s*\]/g,
  /\benv(?:Flag|Int|Enum)(?:<[^>]*>)?\(\s*["'`]([A-Z_][A-Z0-9_]*)["'`]/g,
];

/** Mapa nome → primeiro arquivo (relativo) que o lê. */
function variaveisLidas(): Map<string, string> {
  const achadas = new Map<string, string>();
  for (const dir of ["src", "trigger"]) {
    for (const arquivo of arquivosTs(join(RAIZ, dir))) {
      const src = semComentarios(readFileSync(arquivo, "utf8"));
      for (const re of PADROES) {
        for (const m of src.matchAll(re)) {
          if (!achadas.has(m[1])) achadas.set(m[1], relative(RAIZ, arquivo));
        }
      }
    }
  }
  return achadas;
}

/** Nomes presentes no .env.example, ativos (X=) ou comentados (# X=). */
function variaveisDocumentadas(): Set<string> {
  const txt = readFileSync(join(RAIZ, ".env.example"), "utf8");
  const nomes = new Set<string>();
  for (const m of txt.matchAll(/^[ \t]*#?[ \t]*([A-Z_][A-Z0-9_]*)=/gm)) {
    nomes.add(m[1]);
  }
  return nomes;
}

const interna = (nome: string) =>
  INTERNAS.has(nome) || PREFIXOS_INTERNOS.some((p) => nome.startsWith(p));

describe("M-232 — .env.example cobre toda env lida pelo motor", () => {
  it("o extrator ainda casa (sanidade)", () => {
    const lidas = variaveisLidas();
    expect(lidas.size).toBeGreaterThan(100);
    // Uma de cada padrão: process.env.X, envFlag, envInt, envEnum.
    for (const nome of ["GEMINI_API_KEY", "FIRST_COMMENT", "CONTENT_OPTIMIZE_SKIP_AT", "CTA_BANDIT"]) {
      expect(lidas.has(nome), nome).toBe(true);
    }
  });

  it("toda variável lida em src/ e trigger/ está documentada no .env.example", () => {
    const documentadas = variaveisDocumentadas();
    const faltando = [...variaveisLidas()]
      .filter(([nome]) => !documentadas.has(nome) && !interna(nome))
      .map(([nome, arquivo]) => `${nome} (${arquivo})`)
      .sort();
    expect(
      faltando,
      `documente no .env.example (sem valor de segredo):\n${faltando.join("\n")}`
    ).toEqual([]);
  });

  it("o .env.example não carrega valor real de segredo (só placeholder)", () => {
    const txt = readFileSync(join(RAIZ, ".env.example"), "utf8");
    // Chaves com cara de credencial real: tr_prod_/sk_live_ seguidos de algo que não seja x.
    expect(txt).not.toMatch(/tr_prod_[A-Za-wyz0-9]{6,}/);
    expect(txt).not.toMatch(/sk_live_[A-Za-wyz0-9]{6,}/);
  });
});
