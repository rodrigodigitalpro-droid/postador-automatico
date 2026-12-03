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
 *     fala. É COBERTURA, não sincronia: num trecho contínuo de fala (o
 *     9f87b6f4 tem um de 17 s) as telas podem derivar segundos e pular frases
 *     sem que nada aqui mude;
 *   • palavrasNoReel e sincroniaPeloConteudo — revisão do 3d: a sincronia
 *     PELO CONTEÚDO, contra a transcrição do Whisper local (faster-whisper
 *     small, a mesma referência da medição do 2d): cada palavra da legenda
 *     que é parente de uma palavra dita (cognatos como robôs/robots,
 *     imaginação/imagination, números e nomes iguais) diz quando aquilo foi
 *     falado; a tela que só aparece depois disso está atrasada, e a fala sem
 *     nada correspondente na legenda é uma frase pulada.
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
 *
 * Revisão do 3d — isto é COBERTURA, não sincronia. O atraso só olha o começo
 * de cada trecho contínuo de fala: com telas seguidas dentro de um trecho
 * longo, a legenda pode chegar 5 s atrasada e pular duas frases (o 9f87b6f4,
 * de 17 a 45 s) com ~100% de cobertura e atraso ~0. Quem mede a sincronia é
 * sincroniaPeloConteudo.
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

// ── Revisão do 3d — a sincronia PELO CONTEÚDO ──────────────────────────────

/**
 * Uma palavra da fala de referência: a transcrição do Whisper local
 * (faster-whisper small, scripts/whisper-words.py), no idioma em que foi
 * dita, com o tempo em segundos.
 */
export interface PalavraFalada {
  texto: string;
  start: number;
  end: number;
}

/** Uma tela de legenda com o texto (o SubtitleCue serve como está). */
export interface TelaComTexto extends Intervalo {
  lines: readonly string[];
}

/**
 * Até quanto (s) a tela pode entrar depois da palavra que traduz, ou sair
 * antes dela, sem contar como fora do tempo. O Gemini marca a legenda em
 * segundos inteiros, e a tela que nasce da divisão de um segmento longo
 * reparte o tempo pelos caracteres. Nas respostas no tempo medidas no 2d
 * (Embo, OpenWorks, GPT-Rosalind e RSA), nenhuma tela passou de 0,5 s; a
 * resposta do 9f87b6f4 que derivou chegou a 5,3 s.
 */
export const AMOSTRA_ATRASO_TOLERADO = 1.5;
/**
 * Até quanto (s) antes do começo ou depois do fim de uma tela a palavra dita
 * ainda pode ser a que ela traduz — o maior desvio que a medida enxerga (o
 * gemini-2.5-flash-lite atrasava a legenda até ~8 s, no 2d).
 */
export const AMOSTRA_JANELA_DO_CONTEUDO = 12;
/**
 * Parentesco mínimo (Dice dos trigramas, 0–1) para uma palavra da legenda
 * ser a tradução de uma palavra dita: robôs/robots 0,57, imaginação/
 * imagination 0,59, força/force 0,67.
 */
export const AMOSTRA_SEMELHANCA_MINIMA = 0.5;
/**
 * Caracteres da fala sem nada correspondente na legenda, entre duas âncoras,
 * para virar uma frase pulada: ~7 palavras em inglês, ~2,5 s de fala. Abaixo
 * disso é a condensação normal da legenda ("it's like, okay", que ninguém
 * legenda) ou a ordem das palavras, que muda de uma língua para a outra.
 */
export const AMOSTRA_LACUNA_MINIMA = 40;
/** E a legenda entre as duas âncoras tem menos da metade do tamanho esperado. */
export const AMOSTRA_LACUNA_FRACAO = 0.5;

/**
 * Palavras que nunca são âncora: as de ligação do português e do inglês com 4
 * letras ou mais (as menores já ficam de fora), sem acento. "really" está aqui
 * porque é parente de "real" (0,67) e aparece em qualquer conversa.
 */
const PALAVRAS_VAZIAS = new Set(
  (
    "para pela pelo pelas pelos como mais isso essa esse esta este estas estes essas esses aquele aquela " +
    "aquilo aqui onde quando porque pois sobre entre muito muita muitos muitas todo toda todos todas tudo " +
    "mesmo mesma ainda depois antes agora sempre nunca cada outro outra outros outras nosso nossa nossos " +
    "nossas voce voces eles elas dele dela deles delas sera seria pode podem fazer feito estao estamos temos " +
    "foram vamos assim entao tambem apenas quer querem numa umas qual quais seus suas algo alguem nada coisa " +
    "coisas that this with from have they them their there what when where which will would could should " +
    "about into than then very also just more most some such only over other your been were being does " +
    "doing here these those while because after before again really actually going want know like make " +
    "made thing things okay yeah well right much many even back look need needs gonna kind every something " +
    "anything everything"
  ).split(" ")
);

/** Minúsculas, sem acento, só letras e dígitos (o resto vira espaço). */
function normalizarParaConferir(s: string): string {
  return String(s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Pode ser âncora: número de 2 dígitos ou mais, ou palavra de 4 letras ou mais que não é vazia. */
function podeSerAncora(t: string): boolean {
  if (/\d/.test(t)) return t.length >= 2;
  return t.length >= 4 && !PALAVRAS_VAZIAS.has(t);
}

function trigramas(t: string): Set<string> {
  const saida = new Set<string>();
  for (let i = 0; i + 3 <= t.length; i++) saida.add(t.slice(i, i + 3));
  return saida;
}

/** O parentesco de duas palavras já normalizadas (ver semelhancaDePalavras). */
function parentesco(a: string, b: string, ta?: Set<string>, tb?: Set<string>): number {
  if (a === b) return 1;
  if (/\d/.test(a) || /\d/.test(b) || a.length < 4 || b.length < 4) return 0;
  const x = ta ?? trigramas(a);
  const y = tb ?? trigramas(b);
  let comuns = 0;
  for (const t of x) if (y.has(t)) comuns++;
  return (2 * comuns) / (x.size + y.size);
}

/**
 * PURA — o parentesco de duas palavras (0–1), uma de cada língua: 1 quando
 * são iguais sem acento ("vídeos"/"videos", "Embo"/"EMBO"); número só com o
 * mesmo número; senão o Dice dos trigramas, só entre palavras de 4 letras ou
 * mais (cognatos: "robôs"/"robots", "imaginação"/"imagination").
 */
export function semelhancaDePalavras(a: string, b: string): number {
  return parentesco(normalizarParaConferir(a), normalizarParaConferir(b));
}

/**
 * PURA — as palavras da fala de referência (em segundos do CLIPE) no tempo do
 * reel que começa em `inicio` e dura `duracao`: a palavra dita antes do começo
 * ou depois do fim sai; as outras voltam `inicio` segundos.
 */
export function palavrasNoReel(
  palavras: readonly PalavraFalada[],
  inicio: number,
  duracao: number
): PalavraFalada[] {
  const desloca = Number.isFinite(inicio) && inicio > 0 ? inicio : 0;
  const teto = Number.isFinite(duracao) && duracao > 0 ? duracao : Number.POSITIVE_INFINITY;
  const saida: PalavraFalada[] = [];
  for (const p of palavras) {
    if (!(Number.isFinite(p.start) && Number.isFinite(p.end) && p.end >= p.start)) continue;
    const start = p.start - desloca;
    if (start < 0 || start >= teto) continue;
    saida.push({ texto: p.texto, start: arred(start), end: arred(Math.min(teto, p.end - desloca)) });
  }
  return saida.sort((a, b) => a.start - b.start);
}

/** Uma palavra da legenda presa a uma palavra dita. */
export interface AncoraDaLegenda {
  /** A palavra da legenda e a palavra dita que ela traduz (normalizadas). */
  legenda: string;
  falada: string;
  /** Quando a palavra foi dita (s, no tempo das telas). */
  ditaEm: number;
  /**
   * Positivo: a tela só apareceu esse tanto DEPOIS de a palavra começar a ser
   * dita. Negativo: a tela saiu esse tanto ANTES. 0: a palavra foi dita com a
   * tela na tela. É um piso — a frase da tela começou antes da palavra.
   */
  atraso: number;
}

/** Uma tela de legenda conferida pelo conteúdo. */
export interface TelaConferida extends Intervalo {
  texto: string;
  ancoras: AncoraDaLegenda[];
  /** Mediana dos atrasos das âncoras; null = tela sem âncora (não medida). */
  atraso: number | null;
}

/** Telas seguidas fora do tempo para o mesmo lado (as sem âncora no meio não interrompem). */
export interface TrechoForaDoTempo extends Intervalo {
  telas: number;
  /** O atraso mais longe de 0 no trecho (positivo = atrasada, negativo = adiantada). */
  pior: number;
}

/** Fala sem nada correspondente na legenda, entre duas âncoras seguidas. */
export interface LacunaDaLegenda extends Intervalo {
  /** O que foi dito (Whisper) e o que a legenda mostra entre as duas âncoras. */
  falado: string;
  legendado: string;
  /** Caracteres da fala sem tradução, na proporção legenda/fala do clipe. */
  semTraducao: number;
}

/** A legenda queimada contra a fala de referência, pelo conteúdo. */
export interface SincroniaPeloConteudo {
  /** "sem-medida": nenhuma palavra da legenda virou âncora (outro alfabeto, fala sem cognato). */
  veredito: "no-tempo" | "fora-do-tempo" | "sem-medida";
  telas: number;
  telasComAncora: number;
  ancoras: number;
  /** Mediana dos atrasos das telas medidas (s); null sem nenhuma. */
  atrasoMediano: number | null;
  /** Telas que entram mais de AMOSTRA_ATRASO_TOLERADO depois da fala que traduzem. */
  atrasadas: number;
  /** Telas que saem mais de AMOSTRA_ATRASO_TOLERADO antes da fala. */
  adiantadas: number;
  /** O maior atraso de uma tela (s); null sem nenhuma medida. */
  maiorAtraso: number | null;
  foraDoTempo: TrechoForaDoTempo[];
  lacunas: LacunaDaLegenda[];
  porTela: TelaConferida[];
}

interface PedacoDaLegenda {
  t: string;
  tri: Set<string> | null;
  tela: number;
  /** Índice da palavra no texto da legenda (o texto da lacuna sai com acento). */
  palavra: number;
}
interface PedacoFalado {
  t: string;
  tri: Set<string> | null;
  palavra: number;
}

/**
 * PURA — a sincronia da legenda queimada pelo CONTEÚDO (revisão do 3d).
 * `telas` e `palavras` no MESMO tempo (o do reel: use palavrasNoReel).
 *
 * 1. Âncoras: as palavras da legenda parentes de uma palavra dita (número ou
 *    nome igual, cognato — semelhancaDePalavras ≥ AMOSTRA_SEMELHANCA_MINIMA),
 *    dita até AMOSTRA_JANELA_DO_CONTEUDO antes ou depois da tela, escolhidas
 *    na ORDEM das duas falas (a maior soma de parentesco em que a ordem da
 *    legenda e a da fala andam juntas). Entre duas vezes a mesma palavra
 *    ("Embo"), fica a mais perto da tela.
 * 2. Atraso da tela: a mediana dos atrasos das âncoras dela (AncoraDaLegenda);
 *    a tela sem âncora não é medida.
 * 3. Frase pulada: entre duas âncoras seguidas, a fala que não tem nada
 *    correspondente na legenda (AMOSTRA_LACUNA_MINIMA, AMOSTRA_LACUNA_FRACAO),
 *    na proporção de caracteres legenda/fala do clipe.
 *
 * Não confere a tradução — só QUANDO o texto aparece e se alguma fala ficou
 * sem texto. Limite: uma palavra repetida (o "robots" de duas frases
 * seguidas) presa a uma tela fora do tempo pode ficar com a vez errada, a
 * mais perto da tela, quando nenhuma âncora vizinha amarra a ordem — a tela
 * parece mais no tempo do que está. O relatorio.json traz as âncoras de cada
 * tela para conferir.
 */
export function sincroniaPeloConteudo(
  telas: readonly TelaComTexto[],
  palavras: readonly PalavraFalada[]
): SincroniaPeloConteudo {
  const telasValidas = telas.filter(
    (t) => Number.isFinite(t.start) && Number.isFinite(t.end) && t.end >= t.start
  );
  const textos = telasValidas.map((t) => t.lines.join(" ").replace(/\s+/g, " ").trim());
  const palavrasDaLegenda: string[] = [];
  const legenda: PedacoDaLegenda[] = [];
  textos.forEach((texto, tela) => {
    for (const p of texto.split(" ").filter(Boolean)) {
      const palavra = palavrasDaLegenda.push(p) - 1;
      for (const t of normalizarParaConferir(p).split(" ").filter(Boolean)) {
        legenda.push({ t, tri: podeSerAncora(t) ? trigramas(t) : null, tela, palavra });
      }
    }
  });
  const ditas = palavras.filter((p) => Number.isFinite(p.start) && Number.isFinite(p.end));
  const falado: PedacoFalado[] = [];
  ditas.forEach((p, palavra) => {
    for (const t of normalizarParaConferir(p.texto).split(" ").filter(Boolean)) {
      falado.push({ t, tri: podeSerAncora(t) ? trigramas(t) : null, palavra });
    }
  });

  // ── 1. Âncoras: a maior soma de parentesco com as duas ordens juntas ──
  const n = legenda.length;
  const m = falado.length;
  const peso = (i: number, j: number): number => {
    const a = legenda[i];
    const b = falado[j];
    if (!a.tri || !b.tri) return 0;
    const tela = telasValidas[a.tela];
    const dita = ditas[b.palavra].start;
    const distancia = dita < tela.start ? tela.start - dita : dita > tela.end ? dita - tela.end : 0;
    if (distancia > AMOSTRA_JANELA_DO_CONTEUDO) return 0;
    const s = parentesco(a.t, b.t, a.tri, b.tri);
    if (s < AMOSTRA_SEMELHANCA_MINIMA) return 0;
    // Desempate: a mesma palavra dita duas vezes fica com a vez mais perto da tela.
    return s + 0.01 * (1 - distancia / AMOSTRA_JANELA_DO_CONTEUDO);
  };
  const soma: Float64Array[] = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      let v = Math.max(soma[i - 1][j], soma[i][j - 1]);
      const w = peso(i - 1, j - 1);
      if (w > 0) v = Math.max(v, soma[i - 1][j - 1] + w);
      soma[i][j] = v;
    }
  }
  const pares: Array<{ i: number; j: number }> = [];
  for (let i = n, j = m; i > 0 && j > 0; ) {
    const w = peso(i - 1, j - 1);
    if (w > 0 && soma[i][j] === soma[i - 1][j - 1] + w) {
      pares.push({ i: i - 1, j: j - 1 });
      i--;
      j--;
    } else if (soma[i - 1][j] >= soma[i][j - 1]) {
      i--;
    } else {
      j--;
    }
  }
  pares.reverse();

  // ── 2. O atraso de cada tela ──
  const porTela: TelaConferida[] = telasValidas.map((t, k) => ({
    start: t.start,
    end: t.end,
    texto: textos[k],
    ancoras: [],
    atraso: null,
  }));
  for (const { i, j } of pares) {
    const tela = porTela[legenda[i].tela];
    const dita = ditas[falado[j].palavra].start;
    const atraso = dita < tela.start ? tela.start - dita : dita > tela.end ? tela.end - dita : 0;
    tela.ancoras.push({ legenda: legenda[i].t, falada: falado[j].t, ditaEm: arred(dita), atraso: arred(atraso) });
  }
  for (const tela of porTela) {
    const doMeio = mediana(tela.ancoras.map((a) => a.atraso));
    tela.atraso = doMeio === null ? null : arred(doMeio);
  }
  const medidas = porTela.filter((t) => t.atraso !== null);
  const foraDoTempo: TrechoForaDoTempo[] = [];
  let aberto: TrechoForaDoTempo | null = null;
  for (const tela of medidas) {
    const a = tela.atraso as number;
    const fora = Math.abs(a) > AMOSTRA_ATRASO_TOLERADO;
    if (aberto && (!fora || Math.sign(a) !== Math.sign(aberto.pior))) aberto = null;
    if (!fora) continue;
    if (aberto) {
      aberto.end = tela.end;
      aberto.telas++;
      if (Math.abs(a) > Math.abs(aberto.pior)) aberto.pior = a;
    } else {
      aberto = { start: tela.start, end: tela.end, telas: 1, pior: a };
      foraDoTempo.push(aberto);
    }
  }

  // ── 3. Frases puladas: fala sem legenda entre duas âncoras seguidas ──
  const lacunas: LacunaDaLegenda[] = [];
  if (pares.length > 0) {
    const caracteres = <T extends { t: string }>(v: readonly T[], de: number, ate: number) =>
      v.slice(Math.max(0, de), Math.max(0, ate)).reduce((s, x) => s + x.t.length + 1, 0);
    const primeiro = pares[0];
    const ultimo = pares[pares.length - 1];
    const naLegenda = caracteres(legenda, primeiro.i, ultimo.i + 1);
    const naFala = caracteres(falado, primeiro.j, ultimo.j + 1);
    // A proporção legenda/fala do clipe (a legenda condensa; o português é mais longo).
    const proporcao = Math.min(1.5, Math.max(0.5, naFala > 0 ? naLegenda / naFala : 1));
    const limites = [{ i: -1, j: -1 }, ...pares, { i: n, j: m }];
    for (let q = 1; q < limites.length; q++) {
      const a = limites[q - 1];
      const b = limites[q];
      const fala = caracteres(falado, a.j + 1, b.j);
      const texto = caracteres(legenda, a.i + 1, b.i);
      const semTraducao = fala - texto / proporcao;
      if (semTraducao < AMOSTRA_LACUNA_MINIMA || texto >= AMOSTRA_LACUNA_FRACAO * proporcao * fala) continue;
      const ditasNoVao = [...new Set(falado.slice(a.j + 1, b.j).map((x) => x.palavra))];
      const legendadas = [...new Set(legenda.slice(a.i + 1, b.i).map((x) => x.palavra))];
      lacunas.push({
        start: arred(ditas[ditasNoVao[0]].start),
        end: arred(ditas[ditasNoVao[ditasNoVao.length - 1]].end),
        falado: ditasNoVao.map((k) => ditas[k].texto.trim()).join(" "),
        legendado: legendadas.map((k) => palavrasDaLegenda[k]).join(" "),
        semTraducao: Math.round(semTraducao),
      });
    }
  }

  const atrasadas = medidas.filter((t) => (t.atraso as number) > AMOSTRA_ATRASO_TOLERADO).length;
  const adiantadas = medidas.filter((t) => (t.atraso as number) < -AMOSTRA_ATRASO_TOLERADO).length;
  const atrasoMediano = mediana(medidas.map((t) => t.atraso as number));
  return {
    veredito:
      pares.length === 0
        ? "sem-medida"
        : atrasadas + adiantadas + lacunas.length === 0
          ? "no-tempo"
          : "fora-do-tempo",
    telas: telasValidas.length,
    telasComAncora: medidas.length,
    ancoras: pares.length,
    atrasoMediano: atrasoMediano === null ? null : arred(atrasoMediano),
    atrasadas,
    adiantadas,
    maiorAtraso: medidas.length > 0 ? arred(Math.max(...medidas.map((t) => t.atraso as number))) : null,
    foraDoTempo,
    lacunas,
    porTela,
  };
}
