// READ-ONLY: inspeciona runs por task com timestamps + erro real.
// "iniciou=NUNCA" => nunca executou (fila/máquina); senão executou e falhou.
import { runs } from "@trigger.dev/sdk";

const TASKS = ["video-task", "video-talkinghead-task", "enqueue-content"];
for (const taskId of TASKS) {
  console.log(`\n======== ${taskId} ========`);
  let n = 0;
  try {
    for await (const r of runs.list({ taskIdentifier: [taskId], limit: 8 })) {
      n++;
      let full;
      try { full = await runs.retrieve(r.id); } catch { full = r; }
      const created = full.createdAt ? new Date(full.createdAt).toISOString().slice(5, 16) : "?";
      const started = full.startedAt ? new Date(full.startedAt).toISOString().slice(5, 16) : "NUNCA";
      const dur = full.durationMs != null ? Math.round(full.durationMs / 1000) + "s" : "-";
      const e = full.error;
      const err = e ? " ERRO=" + ((e.name ? e.name + ": " : "") + (e.message || JSON.stringify(e))).slice(0, 260) : "";
      console.log(`[${full.status}] criado=${created} iniciou=${started} dur=${dur} attempts=${full.attemptCount ?? "?"} machine=${full.machine?.name ?? full.machinePreset ?? "?"}${err}`);
      if (n >= 8) break;
    }
    if (!n) console.log("(nenhum run encontrado p/ esse task)");
  } catch (err) {
    console.log("erro ao listar:", err?.message || String(err));
  }
}
