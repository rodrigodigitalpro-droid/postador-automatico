import 'server-only';

// ============================================================
// Trigger.dev REST — dispara tasks do motor a partir do painel (W-34).
//
// O painel NÃO tem o SDK do Trigger nem a lógica de montar o ClientConfig
// (que mora no motor, lê o schema e os defaults). Para "acordar" o motor sob
// demanda (ex.: botão Regenerar), chamamos a REST API oficial com a SECRET KEY
// de PRODUÇÃO.
//
// Env: TRIGGER_SECRET_KEY — chave de produção (tr_prod_...). Sem ela, o
// disparo falha com mensagem clara (nunca derruba a request).
//
// W-50 — `error` é mostrado ao usuário pelos chamadores ("Não foi possível
// iniciar a geração: <error>"). Por isso ele carrega só texto em pt-BR sem
// detalhe interno; o corpo da resposta do Trigger, o nome da env e a mensagem
// de rede ficam SÓ no log do servidor (tag [trigger]).
// ============================================================

const TRIGGER_API_BASE = 'https://api.trigger.dev/api/v1';

export type TriggerResult =
  | { ok: true; runId: string }
  | { ok: false; error: string };

/**
 * Dispara uma task do Trigger.dev pelo seu id (taskIdentifier) com um payload.
 * Retorna { ok, runId } em sucesso ou { ok:false, error } em qualquer falha —
 * NUNCA lança (o chamador decide o que mostrar ao usuário).
 */
export async function triggerTask(
  taskId: string,
  payload: Record<string, unknown>,
): Promise<TriggerResult> {
  const secretKey = process.env.TRIGGER_SECRET_KEY;
  if (!secretKey) {
    console.error(`[trigger] ${taskId}: TRIGGER_SECRET_KEY ausente no ambiente do painel.`);
    return {
      ok: false,
      error: 'a integração com o motor não está configurada. Avise o suporte.',
    };
  }

  try {
    const res = await fetch(`${TRIGGER_API_BASE}/tasks/${taskId}/trigger`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secretKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ payload }),
      // Não deixa uma rede lenta segurar a server action indefinidamente.
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      console.error(
        `[trigger] ${taskId}: Trigger respondeu ${res.status}${detail ? `: ${detail.slice(0, 500)}` : ''}`,
      );
      return {
        ok: false,
        error: `o motor recusou o pedido (HTTP ${res.status}). Tente de novo em instantes.`,
      };
    }

    const data = (await res.json().catch(() => ({}))) as { id?: string };
    return { ok: true, runId: data.id ?? '' };
  } catch (err) {
    console.error(`[trigger] ${taskId}: falha de rede no disparo`, err);
    return {
      ok: false,
      error: 'o motor não respondeu a tempo. Tente de novo em instantes.',
    };
  }
}
