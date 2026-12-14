// ============================================================
// P-0010 — PAINEL DO DONO (/admin/dono), etapa 1: as contas, sem banco.
//
// Funções PURAS (sem banco, sem relógio escondido: quem chama passa o "agora").
// A regra de ouro do painel: nenhum número inventado. Sem dado vira "sem
// dado"; conta que depende de bloco sem dado vira "não se calcula" — nunca
// Infinity, NaN ou zero de mentira.
// ============================================================

export type Estado = 'com_dado' | 'parcial' | 'zero' | 'sem_dado' | 'nao_se_calcula';

export const ROTULO_ESTADO: Record<Estado, string> = {
  com_dado: 'com dado',
  parcial: 'parcial',
  zero: 'zero',
  sem_dado: 'sem dado',
  nao_se_calcula: 'não se calcula',
};

// ------------------------------------------------------------
// TEXTOS PROVISÓRIOS — trocar aqui quando o dono confirmar (Revisor, P-0010).
// ------------------------------------------------------------
export const TEXTOS = {
  /** D4: custo declarado pelo dono (Metas.md, 04/12). O dono ainda vai confirmar. */
  custoDeclarado: 'R$ 0 · declarado pelo dono em 04/12',
  /** D4: o porquê do custo declarado, na linha de baixo do cartão. */
  custoDeclaradoMotivo: 'Não há tabela de custo no banco: o valor é o que o dono declarou (Metas.md).',
  /** D7/D8: enquanto não houver follower_snapshots do YouTube. */
  somaSemYoutube: 'soma parcial: sem YouTube',
  /** A3: o estado do bloco, igual no cartão e no resumo. */
  rotuloA3: 'parcial (rótulo de IA)',
} as const;

// ------------------------------------------------------------
// METAS FIXAS — espelho de 02-Projetos/Rodrigo-Felix/P.CT-Inteligencia-Felix/
// 1-Direcao/Metas.md (atualizado em 03/12/2026). Mudou a meta lá, muda aqui.
// ------------------------------------------------------------
export const PRAZO_METAS = '2027-03-03';

export const METAS = {
  financeira: {
    titulo: 'Financeira (receita gerada)',
    minimoTexto: 'primeira receita',
    minimo: 0.01,
    alvo: 500,
    excelente: 1500,
    unidade: 'R$',
  },
  audiencia: {
    titulo: 'Audiência (seguidores somados)',
    minimoTexto: '1.500',
    minimo: 1500,
    alvo: 5000,
    excelente: 10000,
    unidade: 'seguidores',
  },
  maquina: {
    titulo: 'Máquina (o loop)',
    minimoTexto: 'Playbook aplicado no robô',
    alvoTexto: '1 post por semana acima de 3x a mediana da conta',
    excelenteTexto: 'formato vencedor virando série',
  },
} as const;

// ------------------------------------------------------------
// Básico
// ------------------------------------------------------------

/** Mediana; lista vazia = null. Ignora valores não finitos. */
export function mediana(valores: readonly number[]): number | null {
  const v = valores.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (v.length === 0) return null;
  const meio = Math.floor(v.length / 2);
  return v.length % 2 === 1 ? v[meio] : (v[meio - 1] + v[meio]) / 2;
}

/** Agrupa uma lista por chave, na ordem em que as chaves aparecem. */
export function agruparPor<T>(lista: readonly T[], chave: (x: T) => string): Array<[string, T[]]> {
  const grupos: Record<string, T[]> = {};
  const ordem: string[] = [];
  for (const x of lista) {
    const k = chave(x);
    if (!(k in grupos)) {
      grupos[k] = [];
      ordem.push(k);
    }
    grupos[k].push(x);
  }
  return ordem.map((k) => [k, grupos[k]]);
}

/** Conta por chave, do maior para o menor. */
export function contarPor<T>(lista: readonly T[], chave: (x: T) => string): Array<{ chave: string; total: number }> {
  return agruparPor(lista, chave)
    .map(([k, itens]) => ({ chave: k, total: itens.length }))
    .sort((a, b) => b.total - a.total);
}

/** Divisão que nunca devolve Infinity/NaN: denominador ≤ 0 ou ausente = null. */
export function razao(num: number | null | undefined, den: number | null | undefined): number | null {
  if (num == null || den == null || !Number.isFinite(num) || !Number.isFinite(den) || den <= 0) {
    return null;
  }
  return num / den;
}

// ------------------------------------------------------------
// D5 ROI e D6 receita por mil
// ------------------------------------------------------------

export type Calculo = { estado: 'com_dado'; valor: number } | { estado: 'nao_se_calcula'; motivo: string };

/** (receita gerada − custo) ÷ custo. Sem receita, sem custo ou custo 0: não se calcula. */
export function calcularRoi(receita: number | null, custo: number | null): Calculo {
  if (receita == null) return { estado: 'nao_se_calcula', motivo: 'sem receita lançada' };
  if (custo == null) return { estado: 'nao_se_calcula', motivo: 'sem custo lançado' };
  if (custo <= 0) return { estado: 'nao_se_calcula', motivo: 'custo zero: o ROI não tem divisor' };
  return { estado: 'com_dado', valor: (receita - custo) / custo };
}

/** Receita do mês ÷ visualizações do mês × 1.000. */
export function receitaPorMil(receita: number | null, visualizacoes: number | null): Calculo {
  if (receita == null) return { estado: 'nao_se_calcula', motivo: 'sem receita lançada' };
  if (visualizacoes == null || visualizacoes <= 0) {
    return { estado: 'nao_se_calcula', motivo: 'sem visualizações no mês' };
  }
  return { estado: 'com_dado', valor: (receita / visualizacoes) * 1000 };
}

// ------------------------------------------------------------
// D9 (outlier 7 d) e A4 (sinal das primeiras 24 h)
// ------------------------------------------------------------

export interface RetratoPost {
  publicationId: string;
  platform: string;
  format: string;
  publishedAt: Date;
  views: number | null;
  reach: number | null;
}

/** O número que conta: carrossel usa o alcance; o resto, as visualizações. */
export function valorDoRetrato(r: Pick<RetratoPost, 'format' | 'views' | 'reach'>): number | null {
  return r.format === 'carousel' ? r.reach : r.views;
}

export type BaseUsada = 'formato' | 'rede' | 'sem_base';

export interface Comparacao {
  valor: number | null;
  mediana: number | null;
  multiplo: number | null;
  base: BaseUsada;
  /** Quantos anteriores entraram na mediana. */
  n: number;
}

const ANTERIORES = 20;
const MINIMO_FORMATO = 10;
const MINIMO_REDE = 5;

/**
 * Compara um post com os 20 anteriores da mesma rede e formato. Menos de 10
 * no recorte: usa a rede inteira. Menos de 5 na rede: "sem base".
 */
export function compararComAnteriores(alvo: RetratoPost, todos: readonly RetratoPost[]): Comparacao {
  const valor = valorDoRetrato(alvo);
  const anteriores = todos
    .filter(
      (r) =>
        r.publicationId !== alvo.publicationId &&
        r.platform === alvo.platform &&
        r.publishedAt.getTime() < alvo.publishedAt.getTime(),
    )
    .sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime());

  const valores = (lista: RetratoPost[]) =>
    lista
      .map(valorDoRetrato)
      .filter((v): v is number => v != null)
      .slice(0, ANTERIORES);

  const doFormato = valores(anteriores.filter((r) => r.format === alvo.format));
  let base: BaseUsada;
  let amostra: number[];
  if (doFormato.length >= MINIMO_FORMATO) {
    base = 'formato';
    amostra = doFormato;
  } else {
    const daRede = valores(anteriores);
    if (daRede.length >= MINIMO_REDE) {
      base = 'rede';
      amostra = daRede;
    } else {
      return { valor, mediana: null, multiplo: null, base: 'sem_base', n: daRede.length };
    }
  }
  const med = mediana(amostra);
  return { valor, mediana: med, multiplo: razao(valor, med), base, n: amostra.length };
}

export const LIMIAR_OUTLIER = 3;
export const PISO_OUTLIER = 300;

/** D9: ≥ 3x a mediana E ≥ 300 (visualizações ou, no carrossel, alcance). */
export function ehOutlier(c: Comparacao): boolean {
  if (c.base === 'sem_base' || c.valor == null || c.multiplo == null) return false;
  return c.multiplo >= LIMIAR_OUTLIER && c.valor >= PISO_OUTLIER;
}

export type SinalPrecoce = 'sinal_precoce' | 'risco' | 'normal' | 'sem_base';

/** A4: a partir de 2x a mediana = sinal precoce; até 0,5x = risco. */
export function sinalPrecoce(c: Comparacao): SinalPrecoce {
  if (c.base === 'sem_base' || c.multiplo == null) return 'sem_base';
  if (c.multiplo >= 2) return 'sinal_precoce';
  if (c.multiplo <= 0.5) return 'risco';
  return 'normal';
}

export type MetaSemana = 'sim' | 'nao' | 'parcial' | 'sem_dado';

/**
 * Meta da Máquina na semana: "sim" se algum post é outlier; "não" se todos os
 * posts tinham base e nenhum passou; "parcial" se nenhum passou mas algum
 * estava sem base; "sem dado" se não há post a avaliar.
 */
export function metaDaSemana(comparacoes: readonly Comparacao[]): MetaSemana {
  if (comparacoes.length === 0) return 'sem_dado';
  if (comparacoes.some(ehOutlier)) return 'sim';
  if (comparacoes.some((c) => c.base === 'sem_base')) return 'parcial';
  return 'nao';
}

// ------------------------------------------------------------
// D8 seguidores
// ------------------------------------------------------------

export interface RetratoSeguidores {
  capturedDate: string; // YYYY-MM-DD
  followers: number;
}

export interface SomaSeguidores {
  estado: Estado;
  total: number | null;
  /** Redes sem nenhum retrato (entram fora da soma). */
  faltam: string[];
  rotulo: string | null;
}

/** Soma o último retrato de cada rede. Rede sem retrato = soma parcial. */
export function somarSeguidores(
  redes: ReadonlyArray<{ rede: string; ultimo: number | null }>,
): SomaSeguidores {
  const com = redes.filter((r) => r.ultimo != null);
  const faltam = redes.filter((r) => r.ultimo == null).map((r) => r.rede);
  if (com.length === 0) {
    return { estado: 'sem_dado', total: null, faltam, rotulo: 'sem retrato de seguidores' };
  }
  const total = com.reduce((s, r) => s + (r.ultimo ?? 0), 0);
  if (faltam.length === 0) return { estado: 'com_dado', total, faltam, rotulo: null };
  const soYoutube = faltam.length === 1 && faltam[0].toLowerCase() === 'youtube';
  return {
    estado: 'parcial',
    total,
    faltam,
    rotulo: soYoutube ? TEXTOS.somaSemYoutube : `soma parcial: sem ${faltam.join(', ')}`,
  };
}

/** Data YYYY-MM-DD menos N dias (em UTC, como o captured_date). */
export function diasAntes(data: string, dias: number): string {
  const d = new Date(`${data}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - dias);
  return d.toISOString().slice(0, 10);
}

/** Ganho = último retrato − retrato de exatamente N dias antes dele. Sem esse retrato: null. */
export function ganhoEmDias(serie: readonly RetratoSeguidores[], dias = 7): number | null {
  if (serie.length === 0) return null;
  const ordenada = [...serie].sort((a, b) => a.capturedDate.localeCompare(b.capturedDate));
  const ultimo = ordenada[ordenada.length - 1];
  const alvo = diasAntes(ultimo.capturedDate, dias);
  const antes = ordenada.find((r) => r.capturedDate === alvo);
  return antes ? ultimo.followers - antes.followers : null;
}

// ------------------------------------------------------------
// D7 metas
// ------------------------------------------------------------

const MS_SEMANA = 7 * 24 * 60 * 60 * 1000;

/** Semanas (fracionadas) que faltam até o prazo; nunca negativo. */
export function semanasAte(prazo: string, agora: Date): number {
  const fim = new Date(`${prazo}T23:59:59-03:00`).getTime();
  return Math.max(0, (fim - agora.getTime()) / MS_SEMANA);
}

export interface RitmoMeta {
  /** Quanto falta por semana para chegar ao alvo (null se o prazo acabou). */
  ritmoNecessario: number | null;
  /** atual + ritmo das últimas 4 semanas × semanas que faltam (null sem ritmo). */
  projecao: number | null;
  /** Fração 0..1 do alvo. */
  progresso: number;
}

export function ritmoDaMeta(
  atual: number,
  alvo: number,
  semanasQueFaltam: number,
  ritmoUltimas4Semanas: number | null,
): RitmoMeta {
  const falta = Math.max(0, alvo - atual);
  const ritmoNecessario = semanasQueFaltam > 0 ? falta / semanasQueFaltam : falta === 0 ? 0 : null;
  const projecao =
    ritmoUltimas4Semanas == null || !Number.isFinite(ritmoUltimas4Semanas)
      ? null
      : atual + ritmoUltimas4Semanas * semanasQueFaltam;
  const progresso = alvo > 0 ? Math.min(1, Math.max(0, atual / alvo)) : 0;
  return { ritmoNecessario, projecao, progresso };
}

/** Ganho semanal médio nas últimas 4 semanas (último − 28 dias antes) ÷ 4. */
export function ritmo4Semanas(serie: readonly RetratoSeguidores[]): number | null {
  const ganho = ganhoEmDias(serie, 28);
  return ganho == null ? null : ganho / 4;
}

// ------------------------------------------------------------
// A1 — ligado ou parado
// ------------------------------------------------------------

/** Janela do "ligado" (dono, 06/12: era 2 h; o robô não roda toda hora). */
export const JANELA_LIGADO_HORAS = 6;

/** Ligado = alguma conta ativa e rodada do robô nas últimas 6 h. */
export function roboLigado(algumaContaAtiva: boolean, ultimaRodada: string | null, agora: Date): boolean {
  if (!algumaContaAtiva || !ultimaRodada) return false;
  const t = new Date(ultimaRodada).getTime();
  if (Number.isNaN(t)) return false;
  return agora.getTime() - t <= JANELA_LIGADO_HORAS * 60 * 60 * 1000;
}

// ------------------------------------------------------------
// A1 — a próxima vaga da grade (quando não há post com horário futuro)
// ------------------------------------------------------------

const DIAS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'] as const;

/** O dia da semana em BRT (0 = domingo). */
export function diaDaSemanaBrt(agora: Date): number {
  const brt = new Date(agora.getTime() - 3 * 60 * 60 * 1000);
  return brt.getUTCDay();
}

/**
 * A próxima vaga de `vagas_semana` a partir de amanhã (o horário da vaga não
 * mora na grade). Devolve o dia e a vaga, ou null se a grade estiver vazia.
 */
export function proximaVaga(
  vagas: Record<string, string | string[]> | null | undefined,
  agora: Date,
): { dia: string; vaga: string; emDias: number } | null {
  if (!vagas) return null;
  const hoje = diaDaSemanaBrt(agora);
  for (let i = 1; i <= 7; i++) {
    const dia = DIAS[(hoje + i) % 7];
    const valor = vagas[dia];
    // grade v1.3 (P-0009/T-25): o dia pode ter uma lista ("demo@08:00", "demo@10:30")
    const vaga = Array.isArray(valor) ? valor.join(' + ') : valor;
    if (vaga) return { dia, vaga, emDias: i };
  }
  return null;
}

/** A chave de vagas_semana para cada rede da conta. */
export function chaveDaGrade(platform: string): 'instagram' | 'shorts' | 'threads' | null {
  if (platform === 'instagram') return 'instagram';
  if (platform === 'youtube') return 'shorts';
  if (platform === 'threads') return 'threads';
  return null;
}

// ------------------------------------------------------------
// Formatação (BRT, pt-BR)
// ------------------------------------------------------------

export function formatarDataHoraBrt(d: Date | string | null | undefined): string {
  if (!d) return 'sem coleta';
  const data = typeof d === 'string' ? new Date(d) : d;
  if (Number.isNaN(data.getTime())) return 'sem coleta';
  return data.toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatarNumero(n: number | null | undefined, casas = 0): string {
  if (n == null || !Number.isFinite(n)) return 'sem dado';
  return n.toLocaleString('pt-BR', { maximumFractionDigits: casas, minimumFractionDigits: 0 });
}

export function formatarPorcentagem(f: number | null | undefined, casas = 1): string {
  if (f == null || !Number.isFinite(f)) return 'sem dado';
  return `${(f * 100).toLocaleString('pt-BR', { maximumFractionDigits: casas })}%`;
}
