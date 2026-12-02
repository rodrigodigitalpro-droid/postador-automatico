// src/publish/__tests__/schedules-m224.test.ts
//
// M-224 — UM SCHEDULE A MENOS E NENHUM RUN OCIOSO.
//
// O plano free do Trigger.dev tem 10 schedules e estavam 10/10 usados. O
// reply-comments (0 */2) virou parte do ciclo do comment-dm (*/15), que já lê
// os mesmos comentários — sobra 1 schedule para o próximo item. E o cron de
// publicação deixou de disparar um run filho a cada 10min com a fila vazia.
//
// Contrato ESTÁTICO (lê os arquivos de verdade em trigger/, no padrão do
// trigger-alvos-m205): comentário não impede, teste impede.
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const DIR_TRIGGER = join(process.cwd(), "trigger");
const ler = (f: string) => readFileSync(join(DIR_TRIGGER, f), "utf8");

function agendadas(): string[] {
  const ids: string[] = [];
  for (const arquivo of readdirSync(DIR_TRIGGER).filter((f) => f.endsWith(".ts"))) {
    for (const m of ler(arquivo).matchAll(
      /schedules\.task\(\{[^}]*?id:\s*["'`]([^"'`]+)["'`]/gs
    )) {
      ids.push(m[1]);
    }
  }
  return ids;
}

describe("M-224 — orçamento de schedules (plano free: 10)", () => {
  it("no máximo 9 schedules.task em trigger/", () => {
    const ids = agendadas();
    expect(ids.length).toBeGreaterThan(0); // o regex ainda casa
    expect(ids.length, `schedules: ${ids.join(", ")}`).toBeLessThanOrEqual(9);
  });

  // Fase 14 (1d) — a varredura contínua NÃO gasta schedule: as 6 horas da
  // descoberta cabem num cron só (um cron pode ter várias horas). Continuam 9.
  it("a descoberta do radar roda em 6 horas num schedule só — o total continua 9", () => {
    const src = ler("discover-viral-clips.ts");
    expect(src.match(/schedules\.task\(\{/g)).toHaveLength(1);
    expect(src).toMatch(
      /schedules\.task\(\{\s*id: "discover-viral-clips",\s*cron: "30 1,8,12,16,19,22 \* \* \*",/
    );
    // O cron de uma hora só (07:00 UTC) saiu: não ficou um segundo agendamento.
    expect(src).not.toContain('cron: "0 7 * * *"');
    const ids = agendadas();
    expect(ids.filter((id) => id.startsWith("discover-viral-clips"))).toEqual([
      "discover-viral-clips",
    ]);
    expect(ids, `schedules: ${ids.join(", ")}`).toHaveLength(9);
  });

  // Fase 14 (1f) — a guarda diária ganhou o FECHAMENTO (20:00 de Brasília)
  // sem gastar schedule: as duas horas cabem no mesmo cron. Continuam 9.
  it("a guarda diária roda às 11:00 e às 23:00 UTC num schedule só — o total continua 9", () => {
    const src = ler("daily-guard.ts");
    expect(src.match(/schedules\.task\(\{/g)).toHaveLength(1);
    expect(src).toMatch(/schedules\.task\(\{\s*id: "daily-guard",\s*cron: "0 11,23 \* \* \*",/);
    // O cron de uma hora só (11:00 UTC) saiu: não ficou um segundo agendamento.
    expect(src).not.toContain('cron: "0 11 * * *"');
    const ids = agendadas();
    expect(ids.filter((id) => id.startsWith("daily-guard"))).toEqual(["daily-guard"]);
    expect(ids, `schedules: ${ids.join(", ")}`).toHaveLength(9);
  });

  it("reply-comments NÃO é agendada, mas segue existindo como task normal", () => {
    expect(agendadas()).not.toContain("reply-comments");
    const src = ler("reply-comments.ts");
    expect(src).not.toMatch(/schedules\.task\(/);
    expect(src).not.toMatch(/cron:/);
    expect(src).toMatch(/\btask\(\{\s*id:\s*["']reply-comments["']/);
  });

  it("o comment-dm chama as respostas em try/catch isolado e com cadência", () => {
    const src = ler("comment-dm.ts");
    expect(src).toMatch(/import \{ runReplyComments \} from "\.\/reply-comments\.js"/);
    expect(src).toMatch(/deveResponderComentariosNoCiclo\(/);
    expect(src).toMatch(/REPLY_COMMENTS_FAST/);
    // A chamada fica DENTRO de um try (erro de resposta não derruba o DM).
    expect(src).toMatch(/try \{\s*replies = await runReplyComments\(/);
  });
});

describe("M-224 — cron de publicação sem run ocioso", () => {
  it("o wrapper checa a fila ANTES do triggerAndWait e retorna sem disparar", () => {
    const src = ler("publish-approved.ts");
    const inicio = src.indexOf('id: "publish-approved",');
    expect(inicio).toBeGreaterThan(-1);
    const wrapper = src.slice(inicio);
    const checagem = wrapper.indexOf(".limit(1)");
    const disparo = wrapper.indexOf("publishApprovedRunTask.triggerAndWait()");
    expect(checagem).toBeGreaterThan(-1);
    expect(disparo).toBeGreaterThan(checagem);
    expect(wrapper.slice(0, disparo)).toMatch(/skipped: true/);
    expect(wrapper.slice(0, disparo)).toMatch(/"publishing"/);
    expect(wrapper.slice(0, disparo)).toMatch(/"approved"/);
  });
});
