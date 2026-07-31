import { describe, it, expect } from "vitest";
import {
  resolveThreadsTextIntervalHours,
  isThreadsTextDue,
} from "../threads-text-cadence.js";

describe("resolveThreadsTextIntervalHours", () => {
  it("coluna do painel (>0) manda sobre o env", () => {
    expect(resolveThreadsTextIntervalHours(2, 6)).toBe(2);
    expect(resolveThreadsTextIntervalHours(1, 0)).toBe(1);
  });

  it("coluna 0/null/undefined → cai pro fallback do env", () => {
    expect(resolveThreadsTextIntervalHours(0, 4)).toBe(4);
    expect(resolveThreadsTextIntervalHours(null, 4)).toBe(4);
    expect(resolveThreadsTextIntervalHours(undefined, 4)).toBe(4);
  });

  it("ambos desligados (<=0/ausentes) → 0", () => {
    expect(resolveThreadsTextIntervalHours(0, 0)).toBe(0);
    expect(resolveThreadsTextIntervalHours(null, null)).toBe(0);
    expect(resolveThreadsTextIntervalHours(undefined, undefined)).toBe(0);
    expect(resolveThreadsTextIntervalHours(-1, -5)).toBe(0);
  });

  it("valores inválidos (NaN) tratados como desligados", () => {
    expect(resolveThreadsTextIntervalHours(Number.NaN, 6)).toBe(6);
    expect(resolveThreadsTextIntervalHours(Number.NaN, Number.NaN)).toBe(0);
    expect(resolveThreadsTextIntervalHours(3, Number.NaN)).toBe(3);
  });

  it("F2 (M-108) — coluna negativa (sentinela 'Desligado') → 0 MESMO com env positivo", () => {
    // Antes, '0' = "usar env", então 'Desligado' não desligava se o env estivesse
    // setado. Agora o painel grava -1 e a cadência fica desligada de fato, sem o
    // env conseguir reativá-la à revelia do usuário.
    expect(resolveThreadsTextIntervalHours(-1, 6)).toBe(0);
    expect(resolveThreadsTextIntervalHours(-2, 12)).toBe(0);
  });
});

describe("isThreadsTextDue", () => {
  const NOW = new Date("2026-07-02T17:00:00Z"); // 14:00 BRT

  it("sem post publicado anterior (null/undefined) → sempre na hora", () => {
    expect(isThreadsTextDue(null, 6, NOW)).toBe(true);
    expect(isThreadsTextDue(undefined, 6, NOW)).toBe(true);
  });

  it("último publicado há menos que o intervalo → ainda NÃO é hora", () => {
    // publicado 2h atrás, intervalo 6h → falta esperar.
    const twoHoursAgo = new Date(NOW.getTime() - 2 * 3_600_000);
    expect(isThreadsTextDue(twoHoursAgo, 6, NOW)).toBe(false);
  });

  it("último publicado há exatamente o intervalo → já é hora (>=)", () => {
    const sixHoursAgo = new Date(NOW.getTime() - 6 * 3_600_000);
    expect(isThreadsTextDue(sixHoursAgo, 6, NOW)).toBe(true);
  });

  it("último publicado há mais que o intervalo → é hora", () => {
    const eightHoursAgo = new Date(NOW.getTime() - 8 * 3_600_000);
    expect(isThreadsTextDue(eightHoursAgo, 6, NOW)).toBe(true);
  });

  it("AUD-F7 — aprovado com ATRASO NÃO encurta o intervalo (usa publishedAt, não createdAt)", () => {
    // Cenário do bug: post CRIADO às 08:00 BRT (11:00Z) mas só PUBLICADO às
    // 14:00 BRT (17:00Z = NOW). Intervalo de 6h.
    //
    // Com createdAt (11:00Z), o gap até agora (17:00Z) seria 6h → liberaria um
    // texto novo AGORA, colado no que acabou de publicar. Errado.
    //
    // Com publishedAt (17:00Z = NOW), o gap é 0h → NÃO é hora. Certo: o próximo
    // texto só sai 6h após a PUBLICAÇÃO real, não após a criação.
    const publishedNow = new Date(NOW.getTime()); // publicado agora (com atraso)
    expect(isThreadsTextDue(publishedNow, 6, NOW)).toBe(false);

    // Prova complementar: se a âncora fosse o createdAt (08:00 BRT = 11:00Z),
    // o intervalo já teria "vencido" (6h), o que é exatamente o encurtamento
    // indevido que a correção elimina.
    const createdAt = new Date(NOW.getTime() - 6 * 3_600_000); // 08:00 BRT
    expect(isThreadsTextDue(createdAt, 6, NOW)).toBe(true); // seria liberado (bug)
  });
});

// ── M-141 (cérebro viral) — janela de MANHÃ do Threads ──
import {
  parseThreadsWindow,
  isWithinThreadsWindow,
} from "../threads-text-cadence.js";

describe("parseThreadsWindow / isWithinThreadsWindow (M-141)", () => {
  it("default: janela 6h-15h BRT", () => {
    expect(parseThreadsWindow(undefined)).toEqual([6, 15]);
    expect(parseThreadsWindow("lixo")).toEqual([6, 15]);
    expect(parseThreadsWindow("15-6")).toEqual([6, 15]); // invertida → default
  });

  it("parseia override válido e aceita 0-24 (desliga o gate)", () => {
    expect(parseThreadsWindow("8-12")).toEqual([8, 12]);
    expect(parseThreadsWindow("0-24")).toEqual([0, 24]);
  });

  it("manhã BRT dentro da janela; noite fora (o inverso do IG)", () => {
    // 12:00 UTC = 09:00 BRT → dentro (pico medido: qui 9h)
    expect(isWithinThreadsWindow(new Date("2026-07-16T12:00:00Z"))).toBe(true);
    // 14:59 BRT (17:59 UTC) → ainda dentro
    expect(isWithinThreadsWindow(new Date("2026-07-16T17:59:00Z"))).toBe(true);
    // 21:00 BRT (00:00 UTC do dia seguinte) → fora (noite underperforma)
    expect(isWithinThreadsWindow(new Date("2026-07-17T00:00:00Z"))).toBe(false);
    // 05:00 BRT (08:00 UTC) → fora (antes da janela)
    expect(isWithinThreadsWindow(new Date("2026-07-16T08:00:00Z"))).toBe(false);
  });

  it("janela 0-24 = sempre dentro (gate desligado)", () => {
    expect(
      isWithinThreadsWindow(new Date("2026-07-17T00:00:00Z"), [0, 24])
    ).toBe(true);
  });
});

// ── M-190 — DESLIGAMENTO DO TEXTO PURO (conta @inteligenciafelix, 30/07/2026) ──
// Dado real: 11 posts de texto puro no período, ZERO curtidas, alcance 1-68.
// Decisão do fundador: desligar por enquanto. A forma correta é via configuração
// DE CONTA (threadsTextIntervalHours = -1), NÃO no código nem no env:
//   • código = afeta todos os clientes do SaaS (produto multi-tenant).
//   • env global = afeta contas que não escolheram desligar; além disso, -1
//     na coluna ignora o env (sentinela F2/M-108 foi implementada exatamente
//     pra isso: '0' no painel caia no env; '-1' corta antes).
//   • coluna da conta = decisão isolada, reversível no painel /settings,
//     sem redeploy, sem impacto em outros clientes.
// Quando o fundador quiser religar: painel /settings → "Threads — texto puro"
// → selecionar o intervalo desejado (ex: "4h"). Isso grava um valor > 0 na
// coluna e o cron volta a funcionar na próxima hora.
// Comando SQL para produção (precisa autorização do orquestrador antes de rodar):
//   UPDATE social_accounts
//   SET threads_text_interval_hours = -1
//   WHERE platform = 'instagram'
//     AND user_id = '<userId-do-Rodrigo>';
// (A coluna fica na conta INSTAGRAM — ela é a "fonte do tom de marca" que o
//  enqueue-threads-text itera; a conta Threads é só o destino de publicação.)

describe("M-190 — desligamento do texto puro por conta (multi-tenant safe)", () => {
  it("threadsTextIntervalHours = -1 → resolveThreadsTextIntervalHours retorna 0 (sem post)", () => {
    // Com 0, o trigger exclui a conta do intervalByAccount → skipped++, sem IA,
    // sem inserção no banco. Isso é o contrato de "nenhum texto puro enfileirado".
    expect(resolveThreadsTextIntervalHours(-1, 0)).toBe(0);
  });

  it("env positivo NÃO reativa a conta desligada (isolamento multi-tenant)", () => {
    // Se outro cliente tiver THREADS_TEXT_INTERVAL_HOURS=4 no env, a conta do
    // fundador com -1 AINDA fica desligada. O sentinela corta ANTES do fallback.
    expect(resolveThreadsTextIntervalHours(-1, 4)).toBe(0);
    expect(resolveThreadsTextIntervalHours(-1, 24)).toBe(0);
  });

  it("religar: qualquer valor > 0 na coluna retoma a cadência normalmente", () => {
    // Quando o fundador quiser religar no painel, basta selecionar um intervalo.
    expect(resolveThreadsTextIntervalHours(4, 0)).toBe(4);
    expect(resolveThreadsTextIntervalHours(6, 0)).toBe(6);
    expect(resolveThreadsTextIntervalHours(24, 0)).toBe(24);
  });

  it("conta com coluna 0 (default) segue usando o env — outros clientes intactos", () => {
    // Contas que nunca tocaram no painel (default 0) continuam recebendo posts
    // caso o admin coloque THREADS_TEXT_INTERVAL_HOURS no env. Isolamento correto.
    expect(resolveThreadsTextIntervalHours(0, 4)).toBe(4);
    expect(resolveThreadsTextIntervalHours(null, 4)).toBe(4);
  });
});

// ── review M-141 — folga de cron (mata o drift de +1h/dia) ──
import { THREADS_DUE_SLACK_MS } from "../threads-text-cadence.js";

describe("isThreadsTextDue com folga de cron (review M-141)", () => {
  it("post de ontem 9h10 conta como due às 9h00 de hoje (folga 55min)", () => {
    const last = new Date("2026-07-15T12:10:00Z"); // 9h10 BRT
    const now = new Date("2026-07-16T12:00:00Z"); // 9h00 BRT (faltam 10min pras 24h)
    expect(isThreadsTextDue(last, 24, now)).toBe(false); // sem folga: drift
    expect(isThreadsTextDue(last, 24, now, THREADS_DUE_SLACK_MS)).toBe(true);
  });

  it("folga não dispara cedo demais (2h antes do intervalo segue bloqueado)", () => {
    const last = new Date("2026-07-15T12:00:00Z");
    const now = new Date("2026-07-16T10:00:00Z"); // 22h depois, intervalo 24h
    expect(isThreadsTextDue(last, 24, now, THREADS_DUE_SLACK_MS)).toBe(false);
  });
});
