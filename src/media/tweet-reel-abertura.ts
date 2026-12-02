/**
 * tweet-reel-abertura.ts — Fase 14 (3c): ABERTURA NO RESULTADO.
 *
 * Regra 1 do Cérebro Viral (referencias/internas/cerebro-viral-2026.md): o
 * resultado no PRIMEIRO quadro, zero introdução — 50 a 60% do abandono
 * acontece nos 3 primeiros segundos. Muito vídeo do X abre com logotipo, fade,
 * cartela ou gente se apresentando, e o que faz parar de rolar o feed só
 * aparece depois. A conferência visual do item 2c já diz onde: o
 * `quadro_do_resultado` é o primeiro quadro em que o juiz viu o resultado mais
 * forte, e `RadarClipOutcome.resultadoEmSegundos` é o instante desse quadro no
 * clipe fonte. Com a flag TWEET_REEL_COLD_OPEN=on, o reel passa a começar nele.
 *
 * QUANDO CORTA (decidirAbertura, PURA) — todas as condições:
 *   • a conferência apontou um quadro do resultado que NÃO é o da abertura
 *     (quadro 0 = o resultado já abre o vídeo: sem corte);
 *   • o quadro está nos primeiros 40% do trecho que vira reel;
 *   • há a medida do detector de fala local (item 2b). Se o instante cai no
 *     meio de um trecho de fala, o início recua até 1,5 s, para o começo do
 *     trecho (com 0,2 s de folga, para não comer a primeira sílaba); se a fala
 *     começou mais de 1,5 s antes, não corta — a frase ficaria pela metade.
 *     Sem a medida (detector fora, flag do 2b desligada) não dá para saber se
 *     o corte partiria uma frase: não corta;
 *   • o corte é de pelo menos meio segundo e o reel continua acima do piso de
 *     duração do montador (TWEET_REEL_MIN_SECONDS).
 *
 * O FIM NUNCA É CORTADO (M-164: o fundador já reclamou de vídeo cortado no
 * fim). O `-ss` entra antes do `-i` do vídeo e do áudio separado, e o teto
 * `-t` desconta o mesmo tanto: o reel vai de `startAt` até o mesmo ponto do
 * clipe em que terminava antes — o fim do clipe ou, quando o clipe passa do
 * teto do reel, o teto (a legenda e os quadros da conferência só cobrem esse
 * trecho). Duração = min(fonte, teto) − startAt.
 *
 * O RESTO ANDA JUNTO: as telas de legenda (em segundos do clipe) voltam
 * `startAt` segundos — a que ficaria antes do novo início some, a que o
 * atravessa é encurtada (deslocarTelas); o card final segue ancorado no fim do
 * reel; a capa sai logo depois do resultado (capaDaAbertura), em vez de a 15%
 * do vídeo.
 *
 * Só a fila automática da conta do dono (aberturaNoResultadoNaMontagem): o
 * clique manual do /radar mantém o vídeo que o humano escolheu, inteiro, e
 * conta de cliente do SaaS não passa por aqui. A conferência visual também só
 * roda para o dono (RADAR_CLIP_CHECK em shadow ou on): sem ela não há quadro do
 * resultado, e a abertura fica como sempre.
 *
 * Flag TWEET_REEL_COLD_OPEN (off | on, default off): off = o reel de hoje,
 * byte a byte. Sem narração, voz ou TTS (decisão do dono): só edição.
 */
import { envFlag } from "../config/env.js";
import type { RadarClipOutcome } from "../generation/visual-qa.js";
import type { SpeechSegment } from "./speech-check.js";
import type { LegendaVeredito, SubtitleCue } from "./tweet-reel-subtitles.js";

/** O quadro do resultado tem de estar nos primeiros 40% do trecho que vira reel. */
export const ABERTURA_FRACAO_MAXIMA = 0.4;
/** Recuo máximo antes do resultado para não partir uma fala (s). */
export const ABERTURA_RECUO_MAXIMO = 1.5;
/**
 * Folga antes do começo medido da fala (s). O detector marca o início quando a
 * probabilidade passa de 0,5 numa janela de 32 ms: a primeira sílaba começa um
 * pouco antes. Menor que o silêncio mínimo entre dois trechos do detector
 * (0,32 s), então a folga nunca entra no trecho anterior.
 */
export const ABERTURA_FOLGA_DA_FALA = 0.2;
/** Corte menor que isto não muda a abertura (é o fade de entrada) — não corta. */
export const ABERTURA_CORTE_MINIMO = 0.5;
/**
 * A tela de legenda que atravessa o novo início e ficaria menos que isto na
 * tela some: não dá para ler (as normas de legendagem pedem ~5/6 s por tela),
 * pisca no segundo mais importante do reel e quase toda a fala dela saiu no
 * corte.
 */
export const ABERTURA_TELA_MINIMA = 0.8;
/** A capa sai tanto depois do quadro do resultado no reel (s). */
export const CAPA_DEPOIS_DO_RESULTADO = 0.6;

/** Fase 14 (3c) — flag TWEET_REEL_COLD_OPEN (default off: o reel de hoje). */
export function tweetReelColdOpenEnabled(): boolean {
  return envFlag("TWEET_REEL_COLD_OPEN", false);
}

/**
 * Fase 14 (3c) — a montagem pede a abertura no resultado? Só na fila
 * automática da conta do dono, com a flag ligada. O clique manual do /radar
 * mantém o vídeo inteiro que o humano escolheu (como a frase dele, no 3b).
 */
export function aberturaNoResultadoNaMontagem(contexto: {
  dono: boolean;
  manual: boolean;
}): boolean {
  if (!contexto.dono || contexto.manual) return false;
  return tweetReelColdOpenEnabled();
}

/** O que a montagem sabe para decidir a abertura (tudo em segundos do clipe fonte). */
export interface PedidoDeAbertura {
  /**
   * Instante do quadro do resultado (RadarClipOutcome.resultadoEmSegundos).
   * null = a conferência não rodou ou não apontou quadro.
   */
  resultadoEmSegundos: number | null;
  /** Índice do quadro do resultado (0 = o quadro da abertura); null = nenhum. */
  quadroDoResultado: number | null;
  /**
   * Trechos de fala do detector local (2b). [] = o detector não ouviu fala, ou
   * o clipe não tem áudio; null = sem medida (detector fora ou desligado).
   */
  trechosDoDetector: readonly SpeechSegment[] | null;
}

/** O que o montador decidiu. */
export type AberturaDecidida =
  | {
      corta: true;
      /** Onde o reel começa no clipe fonte (s). */
      startAt: number;
      /** Onde o resultado aparece no clipe fonte (s). */
      resultadoEmSegundos: number;
      /** Quanto o início recuou antes do resultado para não partir uma fala (s). */
      recuo: number;
      motivo: string;
    }
  | { corta: false; motivo: string };

/** Milissegundos inteiros (os tempos vão para o `-ss`, o `-t` e o enable do drawtext). */
function arred(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/** Segundos com 1 casa e vírgula, para os motivos (8.64 → "8,6 s"). */
function seg(n: number): string {
  return `${n.toFixed(1).replace(".", ",")} s`;
}

/** Folga de ponto flutuante nas comparações de fronteira (8,6 − 7,1 ≠ 1,5 exatos). */
const EPS = 1e-6;

/**
 * PURA — os trechos de fala válidos, em ordem, com os que se tocam (ou quase:
 * a distância da folga) unidos. O detector nunca entrega trechos a menos de
 * 0,32 s um do outro; a união é defesa contra entrada fora desse padrão, para
 * a folga nunca cair dentro de outra fala.
 */
function trechosUnidos(trechos: readonly SpeechSegment[]): SpeechSegment[] {
  const validos = trechos
    .filter(
      (t) => Number.isFinite(t.start) && Number.isFinite(t.end) && t.start >= 0 && t.end > t.start
    )
    .map((t) => ({ start: t.start, end: t.end }))
    .sort((a, b) => a.start - b.start);
  const unidos: SpeechSegment[] = [];
  for (const t of validos) {
    const ultimo = unidos[unidos.length - 1];
    if (ultimo && t.start - ultimo.end <= ABERTURA_FOLGA_DA_FALA) {
      ultimo.end = Math.max(ultimo.end, t.end);
    } else {
      unidos.push(t);
    }
  }
  return unidos;
}

const semCorte = (motivo: string): AberturaDecidida => ({ corta: false, motivo });

/**
 * PURA — onde o reel começa (ver o cabeçalho). `clipe.duracaoDaFonte` é a
 * duração sondada do clipe (null = desconhecida); `maxSeconds` e `minSeconds`
 * são o teto e o piso do montador.
 */
export function decidirAbertura(
  pedido: PedidoDeAbertura,
  clipe: { duracaoDaFonte: number | null; maxSeconds: number; minSeconds: number }
): AberturaDecidida {
  const r = pedido.resultadoEmSegundos;
  if (typeof r !== "number" || !Number.isFinite(r) || typeof pedido.quadroDoResultado !== "number") {
    return semCorte("a conferência visual não apontou o quadro do resultado");
  }
  if (pedido.quadroDoResultado === 0 || r <= 0) {
    return semCorte("o resultado já está na abertura do vídeo");
  }
  const duracao = clipe.duracaoDaFonte;
  if (typeof duracao !== "number" || !Number.isFinite(duracao) || duracao <= 0) {
    return semCorte("a duração do clipe é desconhecida");
  }
  // O trecho que vira reel: o que passa do teto é cortado na montagem (e nem
  // a legenda nem a conferência o cobrem).
  const trecho =
    Number.isFinite(clipe.maxSeconds) && clipe.maxSeconds > 0
      ? Math.min(duracao, clipe.maxSeconds)
      : duracao;
  const limite = ABERTURA_FRACAO_MAXIMA * trecho;
  if (r > limite + EPS) {
    return semCorte(
      `o resultado aparece aos ${seg(r)}, depois dos primeiros 40% do vídeo (até ${seg(limite)})`
    );
  }
  if (!Array.isArray(pedido.trechosDoDetector)) {
    return semCorte(
      "sem a medida do detector de fala não dá para saber se o corte partiria uma frase"
    );
  }

  let inicio = r;
  const fala = trechosUnidos(pedido.trechosDoDetector).find(
    (t) => t.start - ABERTURA_FOLGA_DA_FALA < r && r < t.end
  );
  if (fala) {
    const falaComecou = r - fala.start;
    if (falaComecou > ABERTURA_RECUO_MAXIMO + EPS) {
      // 2 casas: com 1, "começou 1,5 s antes" contradiria o máximo de 1,5 s.
      const comecou = `${falaComecou.toFixed(2).replace(".", ",")} s`;
      return semCorte(
        `o resultado (aos ${seg(r)}) cai no meio de uma fala que começou ${comecou} antes — o recuo máximo é de ${seg(ABERTURA_RECUO_MAXIMO)} e o corte deixaria a frase pela metade`
      );
    }
    // Começa na fala, com a folga — sem passar do recuo máximo (aí a folga
    // encolhe: o início fica entre o começo medido da fala e a folga inteira).
    inicio = Math.max(0, fala.start - ABERTURA_FOLGA_DA_FALA, r - ABERTURA_RECUO_MAXIMO);
  }
  const startAt = arred(inicio);
  if (startAt < ABERTURA_CORTE_MINIMO) {
    return semCorte(`o corte seria de só ${seg(startAt)}`);
  }
  const sobra = trecho - startAt;
  if (sobra < clipe.minSeconds) {
    return semCorte(
      `o reel ficaria com ${seg(sobra)}, abaixo do piso de ${seg(clipe.minSeconds)}`
    );
  }
  const recuo = arred(r - startAt);
  return {
    corta: true,
    startAt,
    resultadoEmSegundos: r,
    recuo,
    motivo:
      recuo > 0
        ? `o reel começa aos ${seg(startAt)} do clipe, ${seg(recuo)} antes do resultado (aos ${seg(r)}), no início da fala`
        : `o reel começa aos ${seg(startAt)} do clipe, no resultado`,
  };
}

/**
 * PURA — os trechos de fala que a legenda (2b) mediu. null quando o detector
 * não chegou a uma conclusão; [] quando o clipe não tem faixa de áudio.
 */
export function trechosDeFalaDaLegenda(
  legenda: LegendaVeredito | null | undefined
): readonly SpeechSegment[] | null {
  const fala = legenda?.fala;
  if (!fala) return null;
  if (fala.classe === "sem-audio") return [];
  return fala.medida ? fala.medida.segments : null;
}

/**
 * PURA — o pedido a partir do que a montagem já tem: a conferência visual (2c)
 * e o veredito da legenda (2b). Conferência ausente ou sem veredito = sem
 * quadro do resultado (decidirAbertura não corta).
 */
export function pedidoDeAbertura(
  conferencia: RadarClipOutcome | null | undefined,
  legenda: LegendaVeredito | null | undefined
): PedidoDeAbertura {
  const conferido = conferencia?.kind === "conferido" ? conferencia : null;
  return {
    resultadoEmSegundos: conferido ? conferido.resultadoEmSegundos : null,
    quadroDoResultado: conferido ? conferido.review.quadro_do_resultado : null,
    trechosDoDetector: trechosDeFalaDaLegenda(legenda),
  };
}

/**
 * PURA — as telas de legenda (em segundos do clipe fonte) em segundos do reel
 * que começa em `startAt`: tudo volta `startAt` segundos; a tela que terminaria
 * antes do novo início some; a que o atravessa é encurtada — e some se ficaria
 * menos de ABERTURA_TELA_MINIMA na tela. `startAt` 0 ou inválido devolve as
 * telas como vieram.
 */
export function deslocarTelas(telas: readonly SubtitleCue[], startAt: number): SubtitleCue[] {
  if (!(Number.isFinite(startAt) && startAt > 0)) return [...telas];
  const saida: SubtitleCue[] = [];
  for (const tela of telas) {
    if (tela.end <= startAt) continue;
    const atravessa = tela.start < startAt;
    const end = arred(tela.end - startAt);
    if (atravessa && end < ABERTURA_TELA_MINIMA) continue;
    saida.push({ ...tela, start: atravessa ? 0 : arred(tela.start - startAt), end });
  }
  return saida;
}

/** O resultado do montador, no que a duração do reel depende (TweetReelResult). */
export interface ReelMontado {
  sourceSeconds: number | null;
  trimmed: boolean;
  maxSeconds: number;
  abertura?: AberturaDecidida | null;
}

/** PURA — onde o reel começa no clipe fonte (0 = no início, como sempre). */
export function inicioDoReel(reel: Pick<ReelMontado, "abertura">): number {
  return reel.abertura?.corta ? reel.abertura.startAt : 0;
}

/**
 * PURA — a duração do reel montado: a do clipe (ou o teto, quando o clipe
 * passou dele) menos o início da abertura no resultado. Sem abertura é a conta
 * de sempre (M-164/M-196). null quando a sonda não mediu o clipe.
 */
export function duracaoDoReel(reel: ReelMontado): number | null {
  const base = reel.trimmed ? reel.maxSeconds : reel.sourceSeconds;
  if (base === null) return null;
  const inicio = inicioDoReel(reel);
  return inicio > 0 ? arred(base - inicio) : base;
}

/**
 * PURA — instante da capa no reel (extractCoverFromVideo): logo depois do
 * quadro do resultado, que agora está na abertura. undefined = sem corte (a
 * capa de sempre, a 15% do vídeo).
 */
export function capaDaAbertura(abertura: AberturaDecidida | null | undefined): number | undefined {
  if (!abertura?.corta) return undefined;
  return arred(abertura.recuo + CAPA_DEPOIS_DO_RESULTADO);
}

/** PURA — a decisão numa linha, para o log da montagem. */
export function formatarAbertura(abertura: AberturaDecidida): string {
  return abertura.corta
    ? `fase 14 (3c): abertura no resultado — ${abertura.motivo}`
    : `fase 14 (3c): abertura de sempre — ${abertura.motivo}`;
}
