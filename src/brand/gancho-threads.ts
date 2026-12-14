/**
 * gancho-threads — P-0009/T-02, etapa 1 (Playbook §8.18.7, "Gatilho sem
 * relógio", RB10): roda NO COMEÇO do run do `enqueue-threads-text`, antes da
 * janela do Threads, da saída sem cadência e do pulo da conta sem cadência.
 *
 * Lê só as contas Instagram do dono com `playbookRegimeFor` e
 * `produtor.threads_texto.demo ≠ off`, roda `vagasDoDia` e, para a vaga de
 * Threads do dia (da madrugada até a hora dela) sem linha em `produtor_vagas`, dispara a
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

/**
 * PORTÃO DO REVISOR (decisão do dono de 06/12/2026): o post é gerado com
 * antecedência, na MADRUGADA do dia da vaga, para o Revisor ter tempo de
 * liberar antes da hora. O gancho dispara a partir de 01:00 BRT (o cron é de
 * hora em hora) e até a hora da vaga; depois dela, não dispara mais.
 * Antes (deploy 1): até 60 min antes da vaga.
 */
export const INICIO_DA_MADRUGADA_MIN = 60;

/** As linhas do Threads em texto que o produtor monta (etapa 1 e T-21). */
export const LINHAS_DO_GANCHO: readonly string[] = ["demo", "por_tras_robo"];

export async function ganchoProdutorThreads(deps: DepsGancho): Promise<{ disparos: number }> {
  let disparos = 0;
  try {
    const { data, hora } = agoraBrt(deps.agora);
    const agoraMin = minutos(hora);
    const contas = await deps.listarContas();
    for (const conta of contas) {
      const params = playbookRegimeFor(conta.userId, conta.parametrosMarca, deps.env);
      if (!params) continue;
      // T-21: além da Demo, a linha Por trás do robô (quarta e sexta), quando
      // `produtor.threads_texto.por_tras_robo ≠ off` (vagasDoDia já tira o off).
      const vagas = vagasDoDia(params, data).filter(
        (v) => v.rede === "threads" && v.formato === "threads_texto" && LINHAS_DO_GANCHO.includes(v.linha)
      );
      for (const vaga of vagas) {
        const delta = minutos(vaga.hora) - agoraMin;
        if (delta < 0 || agoraMin < INICIO_DA_MADRUGADA_MIN) continue;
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
