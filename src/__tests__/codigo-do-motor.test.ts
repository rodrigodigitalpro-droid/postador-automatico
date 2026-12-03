// src/__tests__/codigo-do-motor.test.ts
//
// Revisão da integração do master na Etapa 3 (03/12/2026) — a varredura dos
// contratos estáticos (codigo-do-motor.ts) vai ao disco UMA vez por arquivo de
// teste. Antes, cada pergunta relia src/ e trigger/ inteiros, e o teste de três
// perguntas do visual-qa-radar-clip.test.ts estourou os 5 s do Vitest numa
// rodada com a máquina carregada.
//
// O node:fs é o DE VERDADE, só contado: os testes leem a árvore real.
import { describe, it, expect, vi } from "vitest";
import { join, relative } from "node:path";

const { idasAoDisco } = vi.hoisted(() => ({
  idasAoDisco: { listar: 0, stat: 0, ler: 0 },
}));

vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>();
  const contada =
    (chave: keyof typeof idasAoDisco, fn: (...args: never[]) => unknown) =>
    (...args: never[]) => {
      idasAoDisco[chave]++;
      return fn(...args);
    };
  return {
    ...fs,
    readdirSync: contada("listar", fs.readdirSync as (...args: never[]) => unknown),
    statSync: contada("stat", fs.statSync as (...args: never[]) => unknown),
    readFileSync: contada("ler", fs.readFileSync as (...args: never[]) => unknown),
  };
});

/** A peça recém-carregada, sem a leitura que outro teste deste arquivo já fez. */
async function pecaNova() {
  vi.resetModules();
  return import("./codigo-do-motor.js");
}

const zerarIdas = () => {
  idasAoDisco.listar = 0;
  idasAoDisco.stat = 0;
  idasAoDisco.ler = 0;
};

// Teto de 30 s, como o das varreduras que usam a peça: o teste da cópia de
// antes lê a árvore duas vezes (a peça e a cópia).
describe("revisão da integração da Etapa 3 — a varredura dos contratos estáticos lê o disco uma vez", { timeout: 30_000 }, () => {
  it("a primeira pergunta lê a árvore; as seguintes só passam a regex no texto já lido", async () => {
    const { codigoDoMotor, quemCasa } = await pecaNova();
    zerarIdas();

    // Três perguntas seguidas, como no "só a montagem lê a flag e decide o
    // destino do candidato" (visual-qa-radar-clip.test.ts).
    expect(quemCasa(/\bexport\b/).length).toBeGreaterThan(100);
    const depoisDaPrimeira = { ...idasAoDisco };
    expect(depoisDaPrimeira.listar).toBeGreaterThan(0);
    expect(depoisDaPrimeira.ler).toBe(codigoDoMotor().length); // cada arquivo, uma vez

    quemCasa(/\bimport\b/);
    quemCasa(/\bprocess\.env\b/);
    codigoDoMotor();
    expect(idasAoDisco).toEqual(depoisDaPrimeira);
  });

  it("a mesma varredura das cópias de antes: os mesmos arquivos, na mesma ordem, e o mesmo código a menos do \\r", async () => {
    const { codigoDoMotor } = await pecaNova();
    const { readFileSync, readdirSync, statSync } = await import("node:fs");
    const RAIZ = process.cwd();

    // A cópia que cada contrato estático carregava (visual-qa-radar-clip.test.ts
    // e outros nove arquivos), com o caminho com "/" e em ordem alfabética.
    function arquivosTs(dir: string): string[] {
      const out: string[] = [];
      for (const nome of readdirSync(dir)) {
        if (nome === "node_modules" || nome === "__tests__") continue;
        const caminho = join(dir, nome);
        if (statSync(caminho).isDirectory()) out.push(...arquivosTs(caminho));
        else if (nome.endsWith(".ts") && !nome.endsWith(".test.ts")) out.push(caminho);
      }
      return out;
    }
    const semComentariosDeAntes = (src: string) =>
      src
        .split("\n")
        .filter((linha) => !/^\s*(\/\/|\/\*|\*)/.test(linha))
        .join("\n");
    const antes = ["src", "trigger"]
      .flatMap((dir) => arquivosTs(join(RAIZ, dir)))
      .map((arquivo) => ({
        rel: relative(RAIZ, arquivo).split("\\").join("/"),
        codigo: semComentariosDeAntes(readFileSync(arquivo, "utf8")).replace(/\r\n/g, "\n"),
      }))
      .sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));

    expect(antes.length).toBeGreaterThan(100);
    const agora = codigoDoMotor();
    expect(agora.map(({ rel }) => rel)).toEqual(antes.map(({ rel }) => rel));
    // Só os NOMES dos arquivos que diferem: o diff de 2,5 MB de texto levaria
    // quase um minuto para sair na tela.
    const diferem = agora.filter(({ codigo }, i) => codigo !== antes[i].codigo).map(({ rel }) => rel);
    expect(diferem, "código diferente do que a cópia de antes lia").toEqual([]);
    const comCrlf = agora.filter(({ codigo }) => codigo.includes("\r\n")).map(({ rel }) => rel);
    expect(comCrlf, "fim de linha \\r\\n que sobrou").toEqual([]);
  });

  it("linha que é só comentário sai; código com comentário no fim da linha fica", async () => {
    const { semComentarios } = await import("./codigo-do-motor.js");
    const texto = [
      'import { x } from "./y.js";',
      "// radarClipCheckMode() citado num comentário",
      "  /* bloco",
      "   * radarClipCheckMode",
      "   */",
      "const modo = radarClipCheckMode(); // e aqui é código",
    ].join("\n");
    expect(semComentarios(texto)).toBe(
      ['import { x } from "./y.js";', "const modo = radarClipCheckMode(); // e aqui é código"].join("\n")
    );
  });

  it("regex com /g ou /y acha os mesmos arquivos que sem as flags (o lastIndex não passa de um arquivo para o outro)", async () => {
    // Sem recarregar: aproveita a leitura que um teste anterior já tenha feito.
    const { quemCasa } = await import("./codigo-do-motor.js");
    const semFlag = quemCasa(/\bimport\b/);
    expect(semFlag.length).toBeGreaterThan(100);
    expect(quemCasa(/\bimport\b/y)).toEqual(semFlag);
    expect(quemCasa(/\bimport\b/g)).toEqual(semFlag);
  });
});
