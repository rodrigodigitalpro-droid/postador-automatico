/**
 * gancho-carrossel — P-0009/T-04, etapa 2 (Playbook §8.18.8, "Gatilho e
 * reserva", OR5, RB10): roda no `enqueue-for-active-accounts` (6 h BRT), ANTES
 * do laço de slots, para a conta Instagram do dono no regime `playbook`.
 *
 *   - vaga `carrossel_demo` do dia em `publica` ⇒ RESERVA a vaga em
 *     `produtor_vagas` (status `reservada`) e dispara a task: o laço trata o
 *     horário reservado como ocupado (telemetria `produtor`) e 0 tweet-reel sai
 *     nele;
 *   - em `ensaio` ⇒ só dispara: o ensaio nunca reserva vaga (§8.18.5), e a
 *     ponte segue com o horário;
 *   - `off` ⇒ nada (a ponte ocupa a quarta, como hoje).
 *
 * A guarda das 11 h UTC (8 h BRT) chama `vagasParaRepetir` e dispara de novo a
 * vaga `falhou` que ainda não passou da hora.
 *
 * NUNCA lança: qualquer falha vira 1 linha `[produtor]` no log, e o laço de
 * slots segue como hoje. Dependências injetadas para teste.
 */
import { playbookRegimeFor } from "../orchestration/owner-regime.js";
import { agoraBrt, minutos, planoDoDia, type VagaDoDia } from "./vagas.js";
import type { ContaDono } from "./gancho-threads.js";

export interface DepsGanchoCarrossel {
  agora: Date;
  conta: ContaDono;
  /** grava a vaga como `reservada`; false = já existia (outra execução) */
  reservar(v: { socialAccountId: string; rede: string; dataBrt: string; vaga: string }): Promise<boolean>;
  disparar(payload: { socialAccountId: string; vaga: VagaDoDia; dataBrt: string; idempotencyKey: string }): Promise<void>;
  /**
   * grade v1.3 (P-0009/T-25): grava a vaga do dia que fica VAZIA (ex.: Short
   * sem vídeo no ar) com o motivo, status `vazia`. Opcional; nunca lança.
   */
  marcarVazia?(v: { socialAccountId: string; rede: string; dataBrt: string; vaga: string; motivo: string }): Promise<void>;
  log(linha: string): void;
  env?: Record<string, string | undefined>;
}

/** O instante (UTC) da vaga HH:MM em Brasília (UTC-3, sem horário de verão). */
export function instanteBrt(dataBrt: string, hora: string): Date {
  return new Date(`${dataBrt}T${hora}:00-03:00`);
}

export async function ganchoProdutorCarrossel(
  deps: DepsGanchoCarrossel
): Promise<{ disparos: number; reservas: Date[] }> {
  const reservas: Date[] = [];
  let disparos = 0;
  try {
    const { data, hora } = agoraBrt(deps.agora);
    const params = playbookRegimeFor(deps.conta.userId, deps.conta.parametrosMarca, deps.env);
    if (!params) return { disparos, reservas };
    const plano = planoDoDia(params, data);
    if (deps.marcarVazia) {
      for (const z of plano.vazias) {
        try {
          await deps.marcarVazia({ socialAccountId: deps.conta.id, rede: z.rede, dataBrt: data, vaga: z.vaga, motivo: z.motivo });
        } catch (err) {
          deps.log(`[produtor] vaga vazia não gravada (${z.rede} ${z.vaga}): ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }
    const vagas = plano.vagas.filter(
      (v) => v.rede === "instagram" && v.formato === "carrossel" && v.linha === "demo"
    );
    for (const vaga of vagas) {
      if (minutos(vaga.hora) <= minutos(hora)) continue; // a hora já passou
      if (vaga.modo === "publica") {
        const nova = await deps.reservar({ socialAccountId: deps.conta.id, rede: vaga.rede, dataBrt: data, vaga: vaga.vaga });
        // reservada agora ou antes: o horário é do produtor de qualquer jeito
        reservas.push(instanteBrt(data, vaga.hora));
        if (!nova) continue; // outra execução já reservou e disparou
      }
      await deps.disparar({
        socialAccountId: deps.conta.id,
        vaga,
        dataBrt: data,
        idempotencyKey: `produtor:${deps.conta.id}:${vaga.rede}:${data}:${vaga.vaga}`,
      });
      disparos++;
    }
  } catch (err) {
    deps.log(`[produtor] gancho do carrossel falhou, o laço segue: ${err instanceof Error ? err.message : String(err)}`);
  }
  return { disparos, reservas };
}

/** O horário do slot é de uma vaga reservada pelo produtor? (mesma folga do M-138) PURO. */
export function slotDoProdutor(slot: Date, reservas: readonly Date[], folgaMs = 30 * 60 * 1000): boolean {
  return reservas.some((r) => Math.abs(r.getTime() - slot.getTime()) < folgaMs);
}

/**
 * A guarda das 8 h BRT: as vagas `falhou` de hoje, da etapa 2, com a hora
 * ainda à frente, voltam a ser disparadas (§8.18.8). PURO.
 */
export function vagasParaRepetir(
  linhas: ReadonlyArray<{ socialAccountId: string; rede: string; dataBrt: string; vaga: string; status: string }>,
  vagasDeHoje: readonly VagaDoDia[],
  agora: Date
): Array<{ socialAccountId: string; vaga: VagaDoDia; dataBrt: string; idempotencyKey: string }> {
  const { data, hora } = agoraBrt(agora);
  const out: Array<{ socialAccountId: string; vaga: VagaDoDia; dataBrt: string; idempotencyKey: string }> = [];
  for (const l of linhas) {
    if (l.status !== "falhou" || l.dataBrt !== data) continue;
    const vaga = vagasDeHoje.find((v) => v.rede === l.rede && v.vaga === l.vaga && v.formato === "carrossel");
    if (!vaga || vaga.modo !== "publica" || minutos(vaga.hora) <= minutos(hora)) continue;
    out.push({
      socialAccountId: l.socialAccountId,
      vaga,
      dataBrt: data,
      idempotencyKey: `produtor:${l.socialAccountId}:${l.rede}:${data}:${l.vaga}:repete`,
    });
  }
  return out;
}
