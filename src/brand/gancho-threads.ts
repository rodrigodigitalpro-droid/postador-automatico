/**
 * gancho-threads — P-0009/T-02, etapa 1 (Playbook §8.18.7, "Gatilho sem
 * relógio", RB10): roda NO COMEÇO do run do `enqueue-threads-text`, antes da
 * janela do Threads, da saída sem cadência e do pulo da conta sem cadência.
 *
 * Lê só as contas Instagram do dono com `playbookRegimeFor` e
 * `produtor.threads_texto.demo ≠ off`, roda `vagasDoDia` e, para a vaga de
 * Threads com hora até 1 h à frente e sem linha em `produtor_vagas`, dispara a
 * task `produtor-playbook`. A hora vem de `horarios.threads`, não da janela do
 * Threads. Não grava cadência na conta.
 *
 * NUNCA lança: qualquer falha vira 1 linha `[produtor]` no log e o run segue.
 * Dependências injetadas para teste.
 */
import { playbookRegimeFor } from "../orchestration/owner-regime.js";
import { agoraBrt, minutos, vagasDoDia, type VagaDoDia } from "./vagas.js";

export interface ContaDono {
  id: string;
  userId: string;
  parametrosMarca: unknown;
}

export interface DepsGancho {
  agora: Date;
  /** contas Instagram ativas do dono (VIRAL_RADAR_USER_ID) */
  listarContas(): Promise<ContaDono[]>;
  vagaExiste(socialAccountId: string, rede: string, dataBrt: string, vaga: string): Promise<boolean>;
  disparar(payload: { socialAccountId: string; vaga: VagaDoDia; dataBrt: string; idempotencyKey: string }): Promise<void>;
  log(linha: string): void;
  env?: Record<string, string | undefined>;
}

/** Janela do disparo: a vaga com hora até 60 min à frente (e não passada). */
export const ANTECEDENCIA_MIN = 60;

export async function ganchoProdutorThreads(deps: DepsGancho): Promise<{ disparos: number }> {
  let disparos = 0;
  try {
    const { data, hora } = agoraBrt(deps.agora);
    const agoraMin = minutos(hora);
    const contas = await deps.listarContas();
    for (const conta of contas) {
      const params = playbookRegimeFor(conta.userId, conta.parametrosMarca, deps.env);
      if (!params) continue;
      const vagas = vagasDoDia(params, data).filter(
        (v) => v.rede === "threads" && v.formato === "threads_texto" && v.linha === "demo"
      );
      for (const vaga of vagas) {
        const delta = minutos(vaga.hora) - agoraMin;
        if (delta < 0 || delta > ANTECEDENCIA_MIN) continue;
        if (await deps.vagaExiste(conta.id, vaga.rede, data, vaga.vaga)) continue;
        await deps.disparar({
          socialAccountId: conta.id,
          vaga,
          dataBrt: data,
          // o cron rodando 2 vezes na hora dispara 1 vez só
          idempotencyKey: `produtor:${conta.id}:${vaga.rede}:${data}:${vaga.vaga}`,
        });
        disparos++;
      }
    }
  } catch (err) {
    deps.log(`[produtor] gancho do Threads falhou, o run segue: ${err instanceof Error ? err.message : String(err)}`);
  }
  return { disparos };
}
