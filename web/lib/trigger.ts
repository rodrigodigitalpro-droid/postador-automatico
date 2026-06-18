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
    return {
      ok: false,
      error:
        'Integração com o motor não configurada (TRIGGER_SECRET_KEY ausente no ambiente).',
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
      return {
        ok: false,
        error: `Trigger respondeu ${res.status}${detail ? `: ${detail.slice(0, 200)}` : ''}`,
      };
    }

    const data = (await res.json().catch(() => ({}))) as { id?: string };
    return { ok: true, runId: data.id ?? '' };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
