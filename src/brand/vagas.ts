/**
 * vagas — P-0009/T-02 (Playbook §8.18.6, RB10, RB11): as vagas do dia na
 * grade da marca, lidas de `vagas_semana`, `horarios`, `produtor.*` e
 * `noticia_ligada`. PURO.
 */
import {
  formatoDaVaga,
  horaDaVaga,
  linhaDaVaga,
  REDES,
  vagasDeclaradas,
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
  /**
   * a CHAVE da vaga no dia (única por rede e dia; é `produtor_vagas.vaga`):
   * "demo" no formato antigo, "demo@08:00" na lista da grade v1.3
   */
  vaga: string;
  /** o rótulo declarado na grade ("reel_do_zero"); só vem quando a vaga foi preenchida ou recuou */
  rotulo?: string;
  /** a linha da grade (a dona da vaga) quando o preenchimento pôs outra linha nela */
  linhaDaGrade?: LinhaGrade;
  /** o formato declarado quando a vaga recuou de formato (reel → carrossel) */
  formatoDaGrade?: "threads_texto" | "carrossel" | "reel_short";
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

/** Uma vaga do dia que ficou vazia, com o motivo (vai para `produtor_vagas.motivo`). */
export interface VagaVazia {
  rede: RedeGrade;
  vaga: string;
  rotulo: string;
  hora: string | null;
  motivo: string;
}

type Formato = VagaDoDia["formato"];
const FORMATOS: readonly Formato[] = ["threads_texto", "carrossel", "reel_short"];

/**
 * O plano do dia: as vagas que o produtor monta e as que ficam vazias (com o
 * motivo). `noticia_ligada = false` ⇒ 0 vagas de Notícia.
 *
 * Fora da transição (`fase_grade` ausente ou `alvo`): como sempre, formato em
 * `off` ⇒ a vaga não existe para o produtor (a ponte ou ninguém ocupa).
 *
 * Em `fase_grade = transicao` (grade v1.3, P-0009/T-25), a vaga cuja linha não
 * está no ar é PREENCHIDA (seção 5 da proposta): a 1ª linha de
 * `preenchimento.ordem` no ar naquele formato. Se o formato inteiro não está no
 * ar, RECUA de formato (Revisor, 14/12): Reel do Instagram → carrossel, na
 * mesma ordem de linhas; Short sem vídeo → vazia com o motivo. Nada no ar ⇒
 * vazia com o motivo. Nunca pauta inventada: a falta de pauta é decidida na
 * task (escolherPauta), não aqui. PURO.
 */
export function planoDoDia(params: ParametrosMarca, dataBrt: string): { vagas: VagaDoDia[]; vazias: VagaVazia[] } {
  const dia = diaDaSemana(dataBrt);
  const transicao = params.fase_grade === "transicao";
  const ordem = params.preenchimento?.ordem ?? ["por_tras_robo", "do_zero", "demo"];
  const vagas: VagaDoDia[] = [];
  const vazias: VagaVazia[] = [];
  for (const rede of REDES) {
    const declaradas = vagasDeclaradas(params.vagas_semana[rede][dia]);
    for (const [i, d] of declaradas.entries()) {
      const linha = linhaDaVaga(d.rotulo);
      if (!linha) continue;
      if (linha === "noticia" && !params.noticia_ligada) continue;
      const formato = formatoDaVaga(rede, d.rotulo) as Formato;
      if (!FORMATOS.includes(formato)) continue;
      const hora = horaDaVaga(params.horarios[rede], dia, d, i);
      if (!hora) continue;
      const modo = modoEfetivo(params, formato, linha);
      if (modo !== "off") {
        vagas.push({ rede, formato, linha, vaga: d.chave, hora, modo });
        continue;
      }
      if (!transicao) continue;
      // preenchimento: o mesmo formato, a 1ª linha no ar na ordem
      const tentar = (f: Formato): { linha: LinhaGrade; modo: ModoProdutor } | null => {
        for (const l of ordem) {
          if (l === "noticia" && !params.noticia_ligada) continue;
          const m = modoEfetivo(params, f, l);
          if (m !== "off") return { linha: l, modo: m };
        }
        return null;
      };
      const mesma = tentar(formato);
      if (mesma) {
        vagas.push({ rede, formato, linha: mesma.linha, vaga: d.chave, rotulo: d.rotulo, hora, modo: mesma.modo, linhaDaGrade: linha });
        continue;
      }
      // recuo de formato: Reel do Instagram → carrossel; Short sem vídeo fica vazio
      if (rede === "instagram" && formato === "reel_short") {
        const rec = tentar("carrossel");
        if (rec) {
          vagas.push({
            rede,
            formato: "carrossel",
            linha: rec.linha,
            vaga: d.chave,
            rotulo: d.rotulo,
            hora,
            modo: rec.modo,
            linhaDaGrade: linha,
            formatoDaGrade: "reel_short",
          });
          continue;
        }
      }
      vazias.push({
        rede,
        vaga: d.chave,
        rotulo: d.rotulo,
        hora,
        motivo:
          rede === "shorts"
            ? "Short sem vídeo no ar (reel_short off em todas as linhas): vaga vazia"
            : `nenhuma linha no ar em ${formato}${rede === "instagram" && formato === "reel_short" ? " nem em carrossel" : ""}: vaga vazia`,
      });
    }
  }
  return { vagas, vazias };
}

/** As vagas do dia que o produtor monta (o plano sem as vazias). */
export function vagasDoDia(params: ParametrosMarca, dataBrt: string): VagaDoDia[] {
  return planoDoDia(params, dataBrt).vagas;
}

/** Minutos desde 00:00 de um HH:MM. */
export function minutos(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}
