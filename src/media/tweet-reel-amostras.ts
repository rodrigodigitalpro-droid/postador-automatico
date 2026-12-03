/**
 * tweet-reel-amostras.ts — Fase 14 (3d): as contas das AMOSTRAS que o dono
 * assiste antes de ligar o vídeo novo do tweet-reel (TWEET_REEL_LAYOUT=v2,
 * TWEET_REEL_HOOK_STYLE=leigo e TWEET_REEL_COLD_OPEN=on).
 *
 * Quem usa é o harness src/media/__tests__/_amostras-3d.harness.test.ts, que
 * remonta tweet-reels já publicados pela task de verdade e grava, por amostra,
 * o MP4 novo, o antigo, três quadros, a capa, o Story e a comparação lado a
 * lado. Aqui fica só o que dá para conferir sem ffmpeg nem Gemini, como o
 * src/generation/radar-clip-backtest.ts faz para o backtest do 2c:
 *   • quadrosDaAmostra — os três instantes do reel novo que vão para o dono:
 *     logo depois da abertura, o meio e 2 s antes do fim (o card final);
 *   • instanteDaComparacao — o instante do reel novo que vai para a
 *     comparação: o meio, ou o meio da tela de legenda mais perto dele;
 *   • instanteNoAntigo — o mesmo instante do CONTEÚDO no reel antigo (o novo
 *     pode começar depois do início do clipe, pela abertura no resultado);
 *   • trechosNoReel e sincroniaDaLegenda — a legenda queimada contra a fala
 *     que o detector local mediu, no tempo do reel: quanto da tela tem fala,
 *     quanto da fala tem tela e o atraso de cada tela em relação ao começo da
 *     fala.
 *
 * Tudo PURO. Sem narração, voz ou TTS (decisão do dono): as amostras só
 * mostram o texto na tela e a edição.
 */
/**
 * Um intervalo em segundos. O trecho de fala do detector (SpeechSegment) e a
 * tela de legenda (SubtitleCue) servem como estão: o módulo não importa o
 * speech-check nem o tweet-reel-subtitles (listas fechadas de quem os importa,
 * em tweet-reel-speech-check.test.ts).
 */
export interface Intervalo {
  start: number;
  end: number;
}

/** "Logo depois da abertura": o 1º segundo do reel já mostra o título e o que abre o vídeo. */
export const AMOSTRA_QUADRO_DA_ABERTURA = 1;
/** "2 s antes do fim": o card final (M-237) está na tela. */
export const AMOSTRA_ANTES_DO_FIM = 2;
/** Tela de legenda mais curta que isto não serve para a comparação (pisca). */
export const AMOSTRA_TELA_MINIMA_NA_COMPARACAO = 1;
/**
 * Até quanto, antes ou depois do começo de um trecho de fala, uma tela de
 * legenda conta como a tela DESSE trecho no atraso (s). O Gemini marca a tela
 * com atraso mediano de 0,8 a 1,7 s e p90 de até 4,1 s (medido no 2a/2d).
 */
export const AMOSTRA_JANELA_DO_ATRASO = 4;
/** Trecho de fala mais curto que isto não entra no atraso (respiração, "ah"). */
export const AMOSTRA_FALA_MINIMA_NO_ATRASO = 1;

/** Milissegundos inteiros (os instantes vão para o -ss do ffmpeg). */
function arred(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function duracaoValida(duracao: number): boolean {
  return Number.isFinite(duracao) && duracao > 0;
}

/** Os três instantes (s) do reel novo que vão para o dono. */
export interface QuadrosDaAmostra {
  abertura: number;
  meio: number;
  fim: number;
}

/**
 * PURA — os três quadros da amostra num reel de `duracao` segundos. Reel curto
 * demais para os três instantes distintos (abaixo de 4 s, o que o piso de 10 s
 * do montador nunca deixa passar) devolve os instantes dentro do vídeo, na
 * ordem. Duração inválida LANÇA: sem duração não há o que mostrar.
 */
export function quadrosDaAmostra(duracao: number): QuadrosDaAmostra {
  if (!duracaoValida(duracao)) {
    throw new RangeError(`tweet-reel-amostras: duração inválida (${duracao})`);
  }
  const fim = Math.max(0, duracao - AMOSTRA_ANTES_DO_FIM);
  const abertura = Math.min(AMOSTRA_QUADRO_DA_ABERTURA, duracao / 4);
  return { abertura: arred(abertura), meio: arred(duracao / 2), fim: arred(Math.max(fim, duracao / 2)) };
}

/**
 * PURA — o instante do reel novo que vai para a comparação com o antigo: o
 * meio do reel; com legenda, o meio da tela (de pelo menos
 * AMOSTRA_TELA_MINIMA_NA_COMPARACAO) cujo meio está mais perto do meio do reel
 * — a comparação mostra as duas legendas, a de antes (sobre o vídeo) e a nova.
 * As telas vêm no tempo do REEL novo.
 */
export function instanteDaComparacao(duracao: number, telas: readonly Intervalo[] = []): number {
  if (!duracaoValida(duracao)) {
    throw new RangeError(`tweet-reel-amostras: duração inválida (${duracao})`);
  }
  const meio = duracao / 2;
  let melhor: number | null = null;
  for (const tela of telas) {
    const inicio = Math.max(0, tela.start);
    const fim = Math.min(duracao, tela.end);
    if (!(fim - inicio >= AMOSTRA_TELA_MINIMA_NA_COMPARACAO)) continue;
    const centro = (inicio + fim) / 2;
    if (melhor === null || Math.abs(centro - meio) < Math.abs(melhor - meio)) melhor = centro;
  }
  return arred(melhor ?? meio);
}

/**
 * PURA — o instante do reel ANTIGO com o mesmo quadro do clipe que o reel novo
 * mostra em `tNovo`. Os dois começam em pontos diferentes do clipe fonte:
 * `inicioDoNovo` é o startAt da abertura no resultado (0 sem corte) e
 * `inicioDoAntigo` é onde o antigo começava (0: o antigo saiu antes do 3c).
 */
export function instanteNoAntigo(tNovo: number, inicioDoNovo: number, inicioDoAntigo = 0): number {
  return arred(Math.max(0, tNovo + (inicioDoNovo || 0) - (inicioDoAntigo || 0)));
}

/**
 * PURA — os trechos de fala do detector (em segundos do CLIPE) no tempo do
 * reel que começa em `inicio` e dura `duracao`: tudo volta `inicio` segundos,
 * o que ficou antes do começo ou depois do fim some e o que atravessa uma das
 * pontas é aparado.
 */
export function trechosNoReel(
  trechos: readonly Intervalo[],
  inicio: number,
  duracao: number
): Intervalo[] {
  const desloca = Number.isFinite(inicio) && inicio > 0 ? inicio : 0;
  const teto = Number.isFinite(duracao) && duracao > 0 ? duracao : Number.POSITIVE_INFINITY;
  const saida: Intervalo[] = [];
  for (const t of trechos) {
    if (!(Number.isFinite(t.start) && Number.isFinite(t.end) && t.end > t.start)) continue;
    const start = Math.max(0, t.start - desloca);
    const end = Math.min(teto, t.end - desloca);
    if (end > start) saida.push({ start: arred(start), end: arred(end) });
  }
  return saida.sort((a, b) => a.start - b.start);
}

/** Quanto do intervalo [a, b) cai dentro dos trechos (s). */
function sobreposicao(a: number, b: number, trechos: readonly { start: number; end: number }[]): number {
  let total = 0;
  for (const t of trechos) {
    const inicio = Math.max(a, t.start);
    const fim = Math.min(b, t.end);
    if (fim > inicio) total += fim - inicio;
  }
  return total;
}

/** Os intervalos unidos (para não contar duas vezes o tempo de telas que se cruzam). */
function unidos(intervalos: readonly { start: number; end: number }[]): Array<{ start: number; end: number }> {
  const ordenados = intervalos
    .filter((i) => Number.isFinite(i.start) && Number.isFinite(i.end) && i.end > i.start)
    .map((i) => ({ start: i.start, end: i.end }))
    .sort((x, y) => x.start - y.start);
  const saida: Array<{ start: number; end: number }> = [];
  for (const i of ordenados) {
    const ultimo = saida[saida.length - 1];
    if (ultimo && i.start <= ultimo.end) ultimo.end = Math.max(ultimo.end, i.end);
    else saida.push(i);
  }
  return saida;
}

function mediana(valores: readonly number[]): number | null {
  if (valores.length === 0) return null;
  const v = [...valores].sort((a, b) => a - b);
  const meio = Math.floor(v.length / 2);
  return v.length % 2 === 1 ? v[meio] : (v[meio - 1] + v[meio]) / 2;
}

/** A legenda queimada contra a fala medida, no tempo do reel. */
export interface SincroniaDaLegenda {
  /** Telas de legenda no reel. */
  telas: number;
  /** Segundos de tela de legenda (telas que se cruzam contam uma vez). */
  segundosDeTela: number;
  /** Segundos de fala medida pelo detector. */
  segundosDeFala: number;
  /** Fração do tempo de tela em que há fala (0–1); null sem tela. */
  telaComFala: number | null;
  /** Fração do tempo de fala coberto por alguma tela (0–1); null sem fala. */
  falaComTela: number | null;
  /**
   * Para cada trecho de fala de pelo menos AMOSTRA_FALA_MINIMA_NO_ATRASO, o
   * começo da tela mais perto do começo dele (até AMOSTRA_JANELA_DO_ATRASO
   * antes ou depois) menos o começo da fala: positivo = a tela entrou depois
   * da fala. Trecho sem tela na janela fica de fora (conta em falaComTela).
   */
  atrasos: number[];
  /** Mediana dos atrasos (s); null sem nenhum. */
  atrasoMediano: number | null;
}

/**
 * PURA — o quanto a legenda acompanha a fala. `telas` e `trechos` no MESMO
 * tempo (o do reel: use trechosNoReel para os do detector). Não diz se a
 * tradução está certa — só se o texto aparece quando alguém fala.
 */
export function sincroniaDaLegenda(
  telas: readonly Intervalo[],
  trechos: readonly Intervalo[]
): SincroniaDaLegenda {
  const intervalosDeTela = unidos(telas);
  const falas = unidos(trechos);
  const segundosDeTela = intervalosDeTela.reduce((n, i) => n + (i.end - i.start), 0);
  const segundosDeFala = falas.reduce((n, i) => n + (i.end - i.start), 0);
  const telaComFala = intervalosDeTela.reduce((n, i) => n + sobreposicao(i.start, i.end, falas), 0);
  const falaComTela = falas.reduce((n, i) => n + sobreposicao(i.start, i.end, intervalosDeTela), 0);
  const atrasos: number[] = [];
  for (const fala of falas) {
    if (fala.end - fala.start < AMOSTRA_FALA_MINIMA_NO_ATRASO) continue;
    let melhor: number | null = null;
    for (const tela of telas) {
      const atraso = tela.start - fala.start;
      if (Math.abs(atraso) > AMOSTRA_JANELA_DO_ATRASO) continue;
      if (melhor === null || Math.abs(atraso) < Math.abs(melhor)) melhor = atraso;
    }
    if (melhor !== null) atrasos.push(arred(melhor));
  }
  const mediano = mediana(atrasos);
  return {
    telas: telas.length,
    segundosDeTela: arred(segundosDeTela),
    segundosDeFala: arred(segundosDeFala),
    telaComFala: segundosDeTela > 0 ? arred(telaComFala / segundosDeTela) : null,
    falaComTela: segundosDeFala > 0 ? arred(falaComTela / segundosDeFala) : null,
    atrasos,
    atrasoMediano: mediano === null ? null : arred(mediano),
  };
}
