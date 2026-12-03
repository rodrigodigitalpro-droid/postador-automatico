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
 *   • o corte só tira a ABERTURA: o quadro está até os 5 s do clipe — no X, o
 *     2º quadro da conferência, o keyframe de ~3 s — e nos primeiros 40% do
 *     trecho que vira reel. O juiz aponta o PRIMEIRO quadro do resultado MAIS
 *     FORTE, não o fim de uma introdução, e depois do quadro de ~3 s o
 *     seguinte já vem entre 6 e 27 s: um corte maior tiraria trecho que o juiz
 *     não viu (revisão do 3c);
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
 * atravessa é encurtada, e some se a fala dela ficou antes do corte
 * (deslocarTelas); o card final segue ancorado no fim do reel; a capa sai logo
 * depois do resultado (capaDaAbertura), em vez de a 15% do vídeo; o card
 * pendente ganha um aviso informativo (notaDaAbertura), como o do corte no
 * teto (M-164): o corte da abertura também não é surpresa.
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

/**
 * O resultado tem de aparecer até este instante do clipe (s): o corte só tira
 * a ABERTURA. No X é o 2º quadro da conferência (o keyframe de ~3 s); o
 * seguinte já vem entre 6 e 27 s, e o que fica entre dois quadros sumiria sem
 * o juiz ter visto. Revisão do 3c, nos reels do backtest do 2c: os cortes de
 * 3 s tiraram fade preto, círculo desfocado e cartela; os de 15 e 21 s, uma
 * máquina que já abria funcionando (e316969e) e a cartela que explicava a
 * tela de um aplicativo (48ef9d95). Corte maior só com o OK do fundador (3d).
 */
export const ABERTURA_RESULTADO_MAXIMO = 5;
/** Segundo limite: o quadro do resultado nos primeiros 40% do trecho que vira reel. */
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
  if (r > ABERTURA_RESULTADO_MAXIMO + EPS) {
    return semCorte(
      `o resultado aparece aos ${seg(r)}, depois da abertura (até ${seg(ABERTURA_RESULTADO_MAXIMO)}): o quadro aponta o resultado mais forte, não o fim de uma introdução, e o corte tiraria trecho que a conferência não viu`
    );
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
 *
 * Revisão do 3c — com os trechos do detector de fala (`trechos`, os mesmos do
 * pedido), a tela que atravessa o início só fica se alguma fala medida cai no
 * pedaço dela que fica no reel. O corte nunca cai dentro de uma fala medida,
 * e o Gemini marca a tela com atraso (mediana de 0,8 a 1,7 s, medida no
 * 2a/2d): sem fala depois do corte, a tela é a da frase que ficou ANTES dele,
 * e o reel abriria com ela sem o áudio. Fala logo depois do corte (a tela que
 * o Gemini adiantou, ou o recuo para o começo da fala) mantém a tela.
 */
export function deslocarTelas(
  telas: readonly SubtitleCue[],
  startAt: number,
  trechos?: readonly SpeechSegment[] | null
): SubtitleCue[] {
  if (!(Number.isFinite(startAt) && startAt > 0)) return [...telas];
  const falas = Array.isArray(trechos) ? trechosUnidos(trechos) : null;
  const saida: SubtitleCue[] = [];
  for (const tela of telas) {
    if (tela.end <= startAt) continue;
    const atravessa = tela.start < startAt;
    const end = arred(tela.end - startAt);
    if (atravessa && end < ABERTURA_TELA_MINIMA) continue;
    if (atravessa && falas && !falas.some((t) => t.start < tela.end && t.end > startAt)) continue;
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

/**
 * PURA — revisão do 3c: o aviso do card (quality_notes) quando o reel não
 * começa no início do clipe. Informativo, como os do corte no teto (M-164) e
 * do reel curto (M-196): o painel mostra toda nota "[Editor" no card pendente;
 * com o post já 'approved' ela só fica registrada (o publish-approved não
 * segura post por nota). null = sem corte.
 */
export function notaDaAbertura(abertura: AberturaDecidida | null | undefined): string | null {
  if (!abertura?.corta) return null;
  const onde =
    abertura.recuo > 0
      ? `${seg(abertura.recuo)} antes do resultado que a conferência visual viu (aos ${seg(abertura.resultadoEmSegundos)}), no início de uma fala`
      : "no resultado que a conferência visual viu";
  return `[Editor de montagem] Abertura no resultado: o reel começa aos ${seg(abertura.startAt)} do clipe, ${onde} — o começo do clipe ficou de fora. Assista à prévia antes de aprovar; se faltar contexto, descarte.`;
}

/** PURA — a decisão numa linha, para o log da montagem. */
export function formatarAbertura(abertura: AberturaDecidida): string {
  return abertura.corta
    ? `fase 14 (3c): abertura no resultado — ${abertura.motivo}`
    : `fase 14 (3c): abertura de sempre — ${abertura.motivo}`;
}
