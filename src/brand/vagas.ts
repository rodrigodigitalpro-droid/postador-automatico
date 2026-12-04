/**
 * vagas — P-0009/T-02 (Playbook §8.18.6, RB10, RB11): as vagas do dia na
 * grade da marca, lidas de `vagas_semana`, `horarios`, `produtor.*` e
 * `noticia_ligada`. PURO.
 */
import {
  formatoDaVaga,
  linhaDaVaga,
  REDES,
  type Dia,
  type LinhaGrade,
  type ParametrosMarca,
  type RedeGrade,
} from "./parametros-marca.js";
import { modoEfetivo, type ModoProdutor } from "../orchestration/owner-regime.js";

export interface VagaDoDia {
  rede: RedeGrade;
  /** threads_texto | carrossel | reel_short */
  formato: "threads_texto" | "carrossel" | "reel_short";
  linha: LinhaGrade;
  /** o rótulo da vaga em vagas_semana ("demo", "carrossel_demo"...) */
  vaga: string;
  /** HH:MM em Brasília */
  hora: string;
  modo: ModoProdutor;
}

const DIAS_JS: Dia[] = ["dom", "seg", "ter", "qua", "qui", "sex", "sab"];

/** O dia da semana de uma data YYYY-MM-DD (o calendário de Brasília). */
export function diaDaSemana(dataBrt: string): Dia {
  const [a, m, d] = dataBrt.split("-").map(Number);
  return DIAS_JS[new Date(Date.UTC(a, m - 1, d, 12)).getUTCDay()];
}

/** A data de hoje em Brasília (YYYY-MM-DD) e a hora (HH:MM). */
export function agoraBrt(agora: Date): { data: string; hora: string } {
  const p = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(agora);
  const v = (t: string) => p.find((x) => x.type === t)?.value ?? "00";
  return { data: `${v("year")}-${v("month")}-${v("day")}`, hora: `${v("hour") === "24" ? "00" : v("hour")}:${v("minute")}` };
}

/**
 * As vagas do dia. `noticia_ligada = false` ⇒ 0 vagas de Notícia; formato em
 * `off` ⇒ 0 vagas daquele formato e linha.
 */
export function vagasDoDia(params: ParametrosMarca, dataBrt: string): VagaDoDia[] {
  const dia = diaDaSemana(dataBrt);
  const out: VagaDoDia[] = [];
  for (const rede of REDES) {
    const vaga = params.vagas_semana[rede][dia];
    if (!vaga) continue;
    const linha = linhaDaVaga(vaga);
    if (!linha) continue;
    if (linha === "noticia" && !params.noticia_ligada) continue;
    const formato = formatoDaVaga(rede, vaga) as VagaDoDia["formato"];
    if (formato !== "threads_texto" && formato !== "carrossel" && formato !== "reel_short") continue;
    const modo = modoEfetivo(params, formato, linha);
    if (modo === "off") continue;
    const hora = params.horarios[rede][dia];
    if (!hora) continue;
    out.push({ rede, formato, linha, vaga, hora, modo });
  }
  return out;
}

/** Minutos desde 00:00 de um HH:MM. */
export function minutos(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}
