// src/publish/__tests__/trigger-alvos-m205.test.ts
//
// M-205 — NINGUÉM PODE DISPARAR UM `schedules.task` PELA API.
//
// A armadilha: a API do Trigger ACEITA o disparo de uma schedules.task e
// devolve ok. O run entra QUEUED — e fica lá até expirar em 10min, sem nunca
// executar. Não há erro, não há log, não há falha visível. Quem chamou
// acredita que disparou.
//
// ISSO JÁ CUSTOU DUAS VEZES NESTE PROJETO:
//   • 08/08 — tentei disparar `publish-approved` pela API para recuperar um
//     post e fiquei esperando um run que nunca ia rodar; cheguei a dizer ao
//     fundador que podia ser cota de compute e mandei conferir o painel.
//   • 11/08 — o botão "Vasculhar agora" do /radar (M-155) chamava
//     `discover-viral-clips`, que é schedules.task. O botão dizia "varredura
//     disparada" DESDE O M-155 e nunca varreu nada. Só apareceu quando o
//     radar passou 61h sem trazer material e não havia como forçar: o dia
//     saiu sem reel, sem Story, com conteúdo de 50h de idade.
//
// Este teste lê os arquivos de verdade em trigger/ e as chamadas de
// triggerTask no painel, e falha se alguém apontar uma para a outra.
// Comentário não impede — teste impede.
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";

const RAIZ = join(process.cwd());
const DIR_TRIGGER = join(RAIZ, "trigger");

/** Lê trigger/ e separa os IDs por tipo de task. */
function mapearTasks(): { agendadas: Set<string>; normais: Set<string> } {
  const agendadas = new Set<string>();
  const normais = new Set<string>();
  if (!existsSync(DIR_TRIGGER)) return { agendadas, normais };

  for (const arquivo of readdirSync(DIR_TRIGGER).filter((f) => f.endsWith(".ts"))) {
    const src = readFileSync(join(DIR_TRIGGER, arquivo), "utf8");
    // Casa `schedules.task({ ... id: "x"` e `task({ ... id: "x"`, pegando o
    // id que aparece logo depois da abertura. O `[^}]*?` impede atravessar
    // o fim de uma task e capturar o id da seguinte.
    for (const m of src.matchAll(/schedules\.task\(\{[^}]*?id:\s*["'`]([^"'`]+)["'`]/gs)) {
      agendadas.add(m[1]);
    }
    for (const m of src.matchAll(/(?<!schedules\.)\btask\(\{[^}]*?id:\s*["'`]([^"'`]+)["'`]/gs)) {
      if (!agendadas.has(m[1])) normais.add(m[1]);
    }
  }
  return { agendadas, normais };
}

/** Todos os `triggerTask('<id>')` do painel, com arquivo e linha. */
function chamadasDoPainel(): Array<{ id: string; onde: string }> {
  const achados: Array<{ id: string; onde: string }> = [];
  const raizWeb = join(RAIZ, "web", "app");
  if (!existsSync(raizWeb)) return achados;

  const percorrer = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.name === "node_modules" || e.name === ".next") continue;
      const p = join(dir, e.name);
      if (e.isDirectory()) percorrer(p);
      else if (/\.(ts|tsx)$/.test(e.name)) {
        const src = readFileSync(p, "utf8");
        src.split("\n").forEach((linha, i) => {
          const m = linha.match(/triggerTask\(\s*["'`]([^"'`]+)["'`]/);
          if (m) achados.push({ id: m[1], onde: `${p.replace(RAIZ, "")}:${i + 1}` });
        });
      }
    }
  };
  percorrer(raizWeb);
  return achados;
}

describe("M-205 — disparo de task pelo painel", () => {
  const { agendadas, normais } = mapearTasks();

  it("o mapeamento encontrou tasks dos dois tipos (o teste não é vazio)", () => {
    // Se um refactor mudar o formato de declaração, os regex param de casar e
    // o teste passaria vazio — protegendo nada. Este caso trava isso.
    expect(agendadas.size).toBeGreaterThan(0);
    expect(normais.size).toBeGreaterThan(0);
  });

  it("a varredura do radar é task NORMAL, e o cron é só a casca", () => {
    expect(normais).toContain("discover-viral-clips-run");
    expect(agendadas).toContain("discover-viral-clips");
  });

  it("NENHUMA chamada do painel aponta para um schedules.task", () => {
    const chamadas = chamadasDoPainel();
    expect(chamadas.length).toBeGreaterThan(0); // o teste precisa ter o que checar

    const quebradas = chamadas.filter((c) => agendadas.has(c.id));
    // Mensagem que explica o porquê — quem quebrar isso amanhã não vai ter
    // lido este cabeçalho.
    expect(
      quebradas,
      quebradas.length
        ? `Estas chamadas apontam para schedules.task e NUNCA vão executar ` +
            `(o run fica QUEUED e expira em 10min, sem erro):\n` +
            quebradas.map((c) => `  ${c.onde} → triggerTask('${c.id}')`).join("\n") +
            `\nAponte para a task NORMAL correspondente.`
        : ""
    ).toEqual([]);
  });

  it("toda chamada do painel aponta para uma task que EXISTE", () => {
    // Um id com erro de digitação também falha em silêncio na API.
    const chamadas = chamadasDoPainel();
    const orfas = chamadas.filter((c) => !normais.has(c.id) && !agendadas.has(c.id));
    expect(
      orfas,
      orfas.length
        ? `Chamadas para task inexistente:\n` +
            orfas.map((c) => `  ${c.onde} → '${c.id}'`).join("\n")
        : ""
    ).toEqual([]);
  });
});
