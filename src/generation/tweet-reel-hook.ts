// src/generation/tweet-reel-hook.ts
//
// M-236 — a frase PT-BR do overlay do tweet-reel é o GANCHO do primeiro
// segundo: o overlay é um PNG estático composto desde o frame 0 (filtro
// `[bg][2:v]overlay=x=0:y=0` do tweet-reel-builder, sem `enable=`), então a
// frase já está na tela no frame 1 — o que faltava era ela ser CURTA o
// bastante pra ser lida de relance (o prompt pedia 15–25 palavras).
//
// Regras deste módulo (PURO, sem SDK):
//   • limite de palavras vem da flag TWEET_REEL_HOOK_MAX_WORDS (default 8;
//     0 = desligado → volta ao prompt antigo de 15–25 palavras);
//   • o piso é TWEET_REEL_HOOK_MIN_WORDS (5) — o mesmo do isUsablePhrase do
//     radar-autopilot; um teto abaixo disso faria toda frase ser descartada;
//   • NUNCA trunca a frase (cortar no meio quebra o sentido): entre as
//     variantes que o gerador devolveu, escolhe a 1ª que cabe; se nenhuma
//     cabe, fica com a mais curta e o chamador registra aviso.
//
// Fase 14 (3b) — GANCHO LEIGO (flag TWEET_REEL_HOOK_STYLE, default
// descritivo): a regra 3 do Cérebro Viral (referencias/internas/cerebro-viral-
// 2026.md) para a frase da tela — fala simples, do que se vê ou do que muda
// para a pessoa; nome da ferramenta + número OU pergunta; nunca abrir com
// "Esse/Essa"; nunca "segredo que ninguém conta"; sem jargão; só fatos do post.
// O gancho leigo nasce na MONTAGEM, na mesma chamada da legenda do post
// (tweet-reel-copy), e só vai para a tela se passar no validateHook; senão
// fica a frase da descoberta. A descoberta (radar-phrase) continua pedindo a
// frase descritiva: o hookPhrasePromptRule só muda com o estilo explícito.
// O validateHook usa a trava anti-slop da casa (anti-slop-guard): nenhuma
// chamada de rede, só leitura de texto.
import { envEnum, envInt } from "../config/env.js";
import { TECHNICAL_DOMAIN_TERMS } from "../intelligence/viral-radar.js";
import { countEmojis, detectHardSlopInText, isClicheOpener } from "./anti-slop-guard.js";

/** Piso de palavras — alinhado ao isUsablePhrase (radar-autopilot). */
export const TWEET_REEL_HOOK_MIN_WORDS = 5;

/**
 * M-236 — teto de palavras do gancho do overlay. Default 8; 0 desliga (prompt
 * antigo de 15–25 palavras). Valores entre 1 e 4 sobem para o piso (5).
 */
export function tweetReelHookMaxWords(): number {
  const n = envInt("TWEET_REEL_HOOK_MAX_WORDS", 8);
  if (n === 0) return 0;
  return Math.max(TWEET_REEL_HOOK_MIN_WORDS, n);
}

/** Conta palavras separadas por espaço (números e "100%" contam como 1). */
export function countHookWords(text: string | null | undefined): number {
  return String(text ?? "")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
}

export interface HookPick {
  /** Variante escolhida (null quando nenhuma veio preenchida). */
  phrase: string | null;
  /** Palavras da variante escolhida. */
  words: number;
  /** false quando nenhuma variante coube no teto — o chamador avisa no log. */
  withinLimit: boolean;
}

/**
 * Escolhe o gancho entre as variantes devolvidas pelo gerador, na ordem
 * recebida (a principal primeiro). Com `maxWords` 0 (flag desligada) devolve a
 * 1ª preenchida, como antes. Senão: a 1ª com MIN ≤ palavras ≤ max; se nenhuma
 * cabe, a MAIS CURTA que ainda tem o piso (nunca trunca); se nenhuma tem o
 * piso, a 1ª preenchida (o filtro isUsablePhrase do chamador decide).
 */
export function pickHookPhrase(
  variants: ReadonlyArray<string | null | undefined>,
  maxWords: number
): HookPick {
  const filled = variants
    .map((v) => (typeof v === "string" ? v.trim() : ""))
    .filter((v) => v.length > 0);
  if (filled.length === 0) return { phrase: null, words: 0, withinLimit: true };
  const pick = (phrase: string, withinLimit: boolean): HookPick => ({
    phrase,
    words: countHookWords(phrase),
    withinLimit,
  });
  if (maxWords <= 0) return pick(filled[0], true);

  const fits = filled.find((v) => {
    const n = countHookWords(v);
    return n >= TWEET_REEL_HOOK_MIN_WORDS && n <= maxWords;
  });
  if (fits) return pick(fits, true);

  const usable = filled.filter(
    (v) => countHookWords(v) >= TWEET_REEL_HOOK_MIN_WORDS
  );
  if (usable.length === 0) return pick(filled[0], false);
  const shortest = usable.reduce((a, b) =>
    countHookWords(b) < countHookWords(a) ? b : a
  );
  return pick(shortest, false);
}

/** Fase 14 (3b) — estilos da frase da tela do tweet-reel. */
export const TWEET_REEL_HOOK_STYLES = ["descritivo", "leigo"] as const;
export type TweetReelHookStyle = (typeof TWEET_REEL_HOOK_STYLES)[number];

/**
 * Fase 14 (3b) — estilo do gancho da tela. Default "descritivo" (a frase da
 * descoberta, como hoje); "leigo" vale só na fila automática da conta do dono
 * (ganchoLeigoNaMontagem).
 */
export function tweetReelHookStyle(): TweetReelHookStyle {
  return envEnum("TWEET_REEL_HOOK_STYLE", TWEET_REEL_HOOK_STYLES, "descritivo");
}

/**
 * Fase 14 (3b) — a montagem pede o gancho leigo? Só a fila automática da conta
 * do dono com TWEET_REEL_HOOK_STYLE=leigo. O clique manual do /radar mantém a
 * frase que o humano mandou, e conta de cliente não muda.
 */
export function ganchoLeigoNaMontagem(contexto: { dono: boolean; manual: boolean }): boolean {
  if (!contexto.dono || contexto.manual) return false;
  return tweetReelHookStyle() === "leigo";
}

/** Fase 14 (3b) — o gancho leigo tem de 3 a 8 palavras. */
export const GANCHO_LEIGO_MIN_PALAVRAS = 3;
export const GANCHO_LEIGO_MAX_PALAVRAS = 8;

/**
 * Teto do gancho leigo: o de TWEET_REEL_HOOK_MAX_WORDS quando ele é menor que
 * 8 (nunca abaixo de 3); 0 (teto desligado) = 8.
 */
export function ganchoLeigoMaxPalavras(maxWords: number = tweetReelHookMaxWords()): number {
  if (!(maxWords > 0)) return GANCHO_LEIGO_MAX_PALAVRAS;
  return Math.min(GANCHO_LEIGO_MAX_PALAVRAS, Math.max(GANCHO_LEIGO_MIN_PALAVRAS, Math.floor(maxWords)));
}

/**
 * Fase 14 (3b) — a regra do gancho leigo (regra 3 do Cérebro Viral), um
 * pedido completo: a copy do tweet-reel a usa para escrever a frase da tela.
 */
function regraDoGanchoLeigo(max: number): string {
  return (
    `Escreva UMA frase em português do Brasil, de ${GANCHO_LEIGO_MIN_PALAVRAS} a ${max} ` +
    "palavras, para quem NÃO entende de tecnologia — ela é o GANCHO que aparece escrito NA " +
    "TELA desde o primeiro segundo do vídeo e precisa ser lida de relance. Fale do que se VÊ " +
    "no vídeo ou do que MUDA para a pessoa, com palavras do dia a dia. Use o nome da " +
    "ferramenta + um número que esteja no post, OU faça uma pergunta; vale imperativo " +
    "negativo ('Pare de...'). NUNCA comece com 'Esse', 'Essa', 'Este', 'Esta' ou 'Isso'. " +
    "NUNCA escreva 'segredo que ninguém conta' nem isca de clique ('você não vai acreditar', " +
    "'chocante', 'mudou tudo'). NUNCA use jargão (benchmark, LLM, API, open source, modelo de " +
    "linguagem, parâmetros, tokens). Só fatos do post: nenhum número, nome ou detalhe que não " +
    "esteja nele. Boato continua boato: se o post fala em rumor ou 'se for verdade', o gancho " +
    "diz 'pode' ou vira pergunta — nunca afirma como fato. "
  );
}

/**
 * Trecho do prompt do radar que fixa o tamanho da frase. Com o teto ligado,
 * pede o gancho curto + uma variante `alt` ainda mais curta (mesma chamada —
 * nenhuma chamada extra de IA); desligado, devolve o texto antigo.
 *
 * Fase 14 (3b) — `estilo` "leigo" devolve a regra do gancho leigo (de 3 a
 * ganchoLeigoMaxPalavras(maxWords) palavras), um pedido completo, sem o `alt`
 * e sem a continuação que a descoberta escreve depois deste trecho. O default
 * é "descritivo": quem chama sem o estilo (a descoberta) recebe o texto de
 * sempre, byte a byte.
 */
export function hookPhrasePromptRule(
  maxWords: number,
  estilo: TweetReelHookStyle = "descritivo"
): string {
  if (estilo === "leigo") return regraDoGanchoLeigo(ganchoLeigoMaxPalavras(maxWords));
  if (maxWords <= 0) {
    return (
      "Escreva UMA frase em português do Brasil, de 15 a 25 " +
      "palavras, que RECONTEXTUALIZA o vídeo pro nicho: "
    );
  }
  return (
    `Escreva UMA frase em português do Brasil, de ${TWEET_REEL_HOOK_MIN_WORDS} a ${maxWords} ` +
    "palavras NO MÁXIMO — ela é o GANCHO que aparece escrito NA TELA desde o " +
    "primeiro segundo do vídeo e precisa ser lida de relance (curta, concreta, " +
    "sem rodeio) — e devolva também em 'alt' uma variante AINDA MAIS CURTA da " +
    `mesma ideia (mínimo ${TWEET_REEL_HOOK_MIN_WORDS} palavras). A frase RECONTEXTUALIZA o vídeo pro nicho: `
  );
}

// ── Fase 14 (3b) — validateHook ──────────────────────────────────────────────

/** De onde o gancho pode tirar números e nomes. */
export interface FontesDoGancho {
  /** Texto do post (o `title` do candidato) — a notícia. */
  titulo: string | null | undefined;
  /** A fala do clipe, já legendada em português, quando houve legenda. */
  transcricao?: string | null;
  /**
   * Revisão do 3b — o autor do post (o `author` do candidato, "@Figure_robot"):
   * a marca que só aparece no @ também é do post. Vale só para os nomes; a
   * busca já ignora o "@" e o "_".
   */
  autor?: string | null;
}

export type VereditoDoGancho = { ok: true; gancho: string } | { ok: false; motivo: string };

/**
 * Abertura com demonstrativo (regra 3 do Cérebro Viral: abrir com
 * "Esse/Essa/This" rendeu 0,67x). Lida no texto cru: "Está" (verbo) passa.
 */
const ABERTURA_PROIBIDA = /^(ess[ea]s?|est[ea]s?|isso|isto|this|these)(?![\p{L}\p{N}])/iu;

/**
 * Isca de clique, no texto sem acento e em minúsculas. O "segredo que ninguém
 * conta" também cai no isClicheOpener e no detectHardSlopInText; aqui entra
 * qualquer "segredo".
 */
const ISCAS_DE_CLIQUE: readonly RegExp[] = [
  /\bnao vai acreditar\b/,
  /\binacreditave(?:l|is|lmente)\b/,
  /\bincrive(?:l|is)\b/,
  /\bimpressionantes?\b/,
  /\bmorreu\b/,
  /\bchocante?s?\b/,
  /\bchocou\b/,
  /\bbizarr[oa]s?\b/,
  /\binsan[oa]s?\b/,
  /\babsurd[oa]s?\b/,
  /\bloucura\b/,
  /\bsegred(?:o|os|inho|inhos)\b/,
  /\bninguem (?:esperava|te conta|conta|fala|sabe|viu)\b/,
  /\bmud(?:a|ou|ar|ara|ando) tudo\b/,
  /\bvai mudar (?:tudo|sua vida|o mundo)\b/,
  /\brevolucion/,
  /\bo fim d[oa]s?\b/,
  /\bate o (?:fim|final)\b/,
  /\b(?:olha|olhe|veja) (?:so )?isso\b/,
  /\bvoce precisa ver\b/,
  /\burgente\b/,
  /\batencao\b/,
  /\bexplod(?:iu|ir|e|indo)\b/,
  /\bde cair o queixo\b/,
  /\bgame[\s-]?changer\b/,
  /\bmind[\s-]?blow/,
];

/** Jargão que a pessoa leiga não entende (texto sem acento, minúsculas). */
const JARGAO: readonly RegExp[] = [
  /\bbenchmarks?\b/,
  /\bllms?\b/,
  /\bmodelos? de linguagem\b/,
  // Revisão do 3b: a rodada real aprovou "Conheça o novo modelo aberto da Amazon".
  /\bmodelos? (?:abertos?|fechados?|de ia)\b/,
  /\bprompts?\b/,
  /\bagentes?\b/,
  /\bagi\b/,
  /\bopen[\s-]?source\b/,
  /\bcodigo aberto\b/,
  /\bopen[\s-]?weights?\b/,
  /\bpesos abertos\b/,
  /\bapis?\b/,
  /\bsdks?\b/,
  /\bframeworks?\b/,
  /\bfine[\s-]?tun/,
  /\bparametros?\b/,
  /\btokens?\b/,
  /\binferencia\b/,
  /\blatencia\b/,
  /\bmultimoda(?:l|is)\b/,
  /\bagentic[oa]?s?\b/,
  /\brag\b/,
  /\bembeddings?\b/,
  /\btransformers?\b/,
  /\bpipelines?\b/,
  /\bdeploy\b/,
  /\b[gt]pus?\b/,
  /\bcheckpoints?\b/,
  /\bdatasets?\b/,
  /\bsota\b/,
  /\bestado da arte\b/,
  /\bstate of the art\b/,
  /\b(?:zero|few)[\s-]?shot\b/,
  /\bmcp\b/,
  /\brepositorios?\b/,
  /\brepos?\b/,
  /\bgithub\b/,
  /\bcli\b/,
  /\bendpoints?\b/,
  /\b(?:back|front)[\s-]?end\b/,
  /\bcuda\b/,
  /\bquantiza/,
];

/**
 * O post (ou a fala) trata o assunto como boato: rumor, "se for verdade",
 * "supostamente" (texto sem acento, minúsculas). Caso de 02/12/2026: "If the
 * RSA rumors are true…" virou o gancho "OpenAI ou Anthropic quebraram o RSA".
 */
const BOATO_NO_POST: readonly RegExp[] = [
  /\brumou?rs?\b/,
  /\brumores?\b/,
  /\bboatos?\b/,
  /\ballegedly\b/,
  /\breportedly\b/,
  /\bsupostamente\b/,
  /\bunconfirmed\b/,
  /\bnao confirmad[oa]s?\b/,
  /\bif (?:this|these|that|the|it|they)\b[^.!?]{0,60}\b(?:true|real|confirmed|accurate)\b/,
  /\bse (?:isso )?(?:for|forem) verdade\b/,
];

/** O gancho mantém a dúvida do post: verbo de possibilidade, "boato" ou pergunta. */
const DUVIDA_NO_GANCHO =
  /\b(?:pode|podem|poderia|poderiam|teria|teriam|seria|seriam|sera|boatos?|rumores?|suposto|supostamente|dizem)\b|\?/;

/**
 * Siglas que a pessoa comum conhece e que não precisam estar no post (o resto
 * das maiúsculas é nome próprio e precisa).
 */
const SIGLAS_COMUNS = new Set(["IA", "EUA", "TV", "PC", "CEO", "GPS", "HD", "OK"]);

/** Minúsculas, sem acento: é assim que as listas comparam. */
function semAcento(texto: string): string {
  return texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/** Para procurar um nome no post: sem acento e só letras e dígitos entre espaços. */
function paraBusca(texto: string): string {
  return ` ${semAcento(texto).replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
}

/**
 * Número na forma canônica: "1.000" e "1,000" → "1000"; "1,5" e "1.5" →
 * "1.5"; "1.234,5" → "1234.5"; "3.0" → "3" (o "Kling 3.0" do post é o "Kling
 * 3" do gancho). Grupos de 3 dígitos depois do separador são milhar; senão o
 * último separador é a vírgula decimal.
 */
function numeroCanonico(bruto: string): string {
  const grupos = bruto.split(/[.,]/);
  if (grupos.length === 1) return bruto;
  if (grupos.slice(1).every((g) => g.length === 3)) return grupos.join("");
  const inteiro = grupos.slice(0, -1).join("");
  const decimal = grupos[grupos.length - 1].replace(/0+$/, "");
  return decimal ? `${inteiro}.${decimal}` : inteiro;
}

/**
 * Revisão do 3b — número por extenso também é número: "em dois dias", com o
 * post dizendo "in 5 days", passava. Texto sem acento, minúsculas. Ficam de
 * fora "um", "uma" e "one" (quase sempre artigo ou pronome) e "mil", "milhão",
 * "bilhão", "hundred", "thousand", "million" e "billion" (multiplicam o número
 * de antes: "110 milhões").
 */
const POR_EXTENSO_PT: ReadonlyArray<readonly [string, string]> = [
  ["dois", "2"], ["duas", "2"], ["tres", "3"], ["quatro", "4"], ["cinco", "5"], ["seis", "6"],
  ["sete", "7"], ["oito", "8"], ["nove", "9"], ["dez", "10"], ["onze", "11"], ["doze", "12"],
  ["treze", "13"], ["catorze", "14"], ["quatorze", "14"], ["quinze", "15"], ["dezesseis", "16"],
  ["dezessete", "17"], ["dezoito", "18"], ["dezenove", "19"], ["vinte", "20"], ["trinta", "30"],
  ["quarenta", "40"], ["cinquenta", "50"], ["sessenta", "60"], ["setenta", "70"],
  ["oitenta", "80"], ["noventa", "90"], ["cem", "100"],
];
/** O gancho é em português; o post também pode escrever em inglês ("two days"). */
const NUMEROS_DO_GANCHO = new Map(POR_EXTENSO_PT);
const NUMEROS_DA_FONTE = new Map([
  ...POR_EXTENSO_PT,
  ...([
    ["two", "2"], ["three", "3"], ["four", "4"], ["five", "5"], ["six", "6"], ["seven", "7"],
    ["eight", "8"], ["nine", "9"], ["ten", "10"], ["eleven", "11"], ["twelve", "12"],
    ["thirteen", "13"], ["fourteen", "14"], ["fifteen", "15"], ["sixteen", "16"],
    ["seventeen", "17"], ["eighteen", "18"], ["nineteen", "19"], ["twenty", "20"],
    ["thirty", "30"], ["forty", "40"], ["fifty", "50"], ["sixty", "60"], ["seventy", "70"],
    ["eighty", "80"], ["ninety", "90"],
  ] as const),
]);

/** Os números do texto na forma canônica, com os escritos por extenso (`porExtenso`). */
function numerosDe(texto: string, porExtenso: ReadonlyMap<string, string>): string[] {
  const numeros = (texto.match(/\d+(?:[.,]\d+)*/g) ?? []).map(numeroCanonico);
  for (const palavra of semAcento(texto).match(/\p{L}+/gu) ?? []) {
    const numero = porExtenso.get(palavra);
    if (numero !== undefined) numeros.push(numero);
  }
  return numeros;
}

/**
 * Palavras que não existem em português sem o acento (o modelo às vezes devolve
 * o texto sem acentos: "faz video em 4K", medido em 02/12/2026). Só entram as
 * sem forma válida sem acento — "esta", "e", "publico" e "numero" ficam de fora,
 * e também "pratico", "anuncio", "maquina" e "musica" (revisão do 3b: "eu
 * pratico", "eu anuncio", "ele maquina", "ele musica" viravam "eu prático"…).
 * Os plurais "maquinas" e "musicas" ficam: como verbo, são a forma do "tu".
 */
const SEM_ACENTO: Readonly<Record<string, string>> = {
  video: "vídeo", videos: "vídeos", voce: "você", voces: "vocês", nao: "não",
  tambem: "também", ate: "até", ja: "já", robo: "robô", robos: "robôs",
  maquinas: "máquinas", musicas: "músicas",
  fisica: "física", codigo: "código", codigos: "códigos", facil: "fácil",
  dificil: "difícil", possivel: "possível", rapido: "rápido", rapida: "rápida",
  camera: "câmera", cameras: "câmeras", audio: "áudio", inteligencia: "inteligência",
  automatico: "automático", automatica: "automática", magica: "mágica", magico: "mágico",
  unico: "único", unica: "única", proximo: "próximo", proxima: "próxima",
  grafico: "gráfico", agua: "água", ninguem: "ninguém", alguem: "alguém",
  porem: "porém", entao: "então", sao: "são", estao: "estão", cerebro: "cérebro",
  dolar: "dólar", dolares: "dólares", milhoes: "milhões", bilhoes: "bilhões",
  memoria: "memória", aviao: "avião",
  acao: "ação", acoes: "ações",
};

/** Palavras de fora que terminam em "-cao" ou "-sao" sem ser o "-ção"/"-são" ("Cacao"). */
const SEM_TIL = new Set(["cacao", "macao"]);

/**
 * Fase 14 (3b) — PURA: devolve o acento às palavras da lista e às terminações
 * "-cao", "-coes" e "-sao" (criacao → criação, versao → versão), que não
 * existem sem o til. Só mexe em palavra minúscula, ou na 1ª da frase com
 * inicial maiúscula (a caixa é preservada): "Video" no meio da frase pode ser
 * nome ("CapCut Video Studio"). Mesma ideia do fixHookAnglicisms (M-79).
 */
export function corrigirAcentosDoGancho(texto: string): string {
  let primeira = true;
  return texto.replace(/[\p{L}]+/gu, (palavra) => {
    const ehPrimeira = primeira;
    primeira = false;
    const minuscula = palavra.toLowerCase();
    const capitalizada = palavra === minuscula.charAt(0).toUpperCase() + minuscula.slice(1);
    if (palavra !== minuscula && !(ehPrimeira && capitalizada)) return palavra;
    // Object.hasOwn: "constructor" não é chave do mapa (viria a função do protótipo).
    let certa = Object.hasOwn(SEM_ACENTO, minuscula) ? SEM_ACENTO[minuscula] : undefined;
    if (!certa && /^[a-z]{2,}(?:cao|coes|sao)$/.test(minuscula) && !SEM_TIL.has(minuscula)) {
      certa = minuscula.replace(/cao$/, "ção").replace(/coes$/, "ções").replace(/sao$/, "são");
    }
    if (!certa) return palavra;
    return palavra === minuscula ? certa : certa.charAt(0).toUpperCase() + certa.slice(1);
  });
}

/**
 * Tira aspas, espaços repetidos e o ponto final de uma frase da tela, e
 * devolve os acentos que faltam (corrigirAcentosDoGancho).
 */
function limparGancho(gancho: string | null | undefined): string {
  return corrigirAcentosDoGancho(
    String(gancho ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^["'“”‘’«»]+|["'“”‘’«»]+$/g, "")
      .trim()
      .replace(/(?<![.…])\.$/, "")
      .trim()
  );
}

/**
 * Revisão do 3b — marcas que o gancho põe no COMEÇO da frase (a 1ª palavra ou a
 * que vem depois de ":"), onde a maiúscula é a da frase e não diz se é nome.
 * Na amostra real de 8 posts, 5 das 1ªs opções começaram pela marca (Embo,
 * Seedance, Gemini, Claude, Amazon), e "Gemini cria mundos jogáveis" passava
 * com o post do Genie. São os nomes de uma palavra do vocabulário técnico do
 * radar (TECHNICAL_DOMAIN_TERMS) e as empresas que o nicho mais cita.
 */
const MARCAS_NO_COMECO: ReadonlySet<string> = new Set([
  ...TECHNICAL_DOMAIN_TERMS.filter((termo) => /^[a-z]+$/.test(termo)),
  "tesla", "meta", "apple", "google", "amazon", "microsoft", "nvidia", "figure",
]);

/**
 * Os nomes próprios do gancho que NÃO estão no post nem na fala legendada. É
 * nome a palavra com maiúscula depois da 1ª letra (ChatGPT, OpenAI, iPhone,
 * GPT), com letra e dígito (GPT-5, Veo3) ou com inicial maiúscula fora do
 * começo da frase. No começo da frase (a 1ª palavra e a que vem depois de
 * ":"), a maiúscula é a da frase: ali só contam os dois primeiros sinais e as
 * marcas conhecidas (MARCAS_NO_COMECO).
 */
function nomesForaDaFonte(gancho: string, fonte: string): string[] {
  const busca = paraBusca(fonte);
  const tokens = gancho.split(/\s+/).filter(Boolean);
  const fora: string[] = [];
  tokens.forEach((bruto, i) => {
    const token = bruto.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
    if (!/\p{L}/u.test(token)) return;
    const comecoDeFrase = i === 0 || /[.!?:]["'”’)]*$/.test(tokens[i - 1]);
    const nome =
      /\p{Lu}/u.test(token.slice(1)) ||
      /\d/.test(token) ||
      (/^\p{Lu}/u.test(token) && !comecoDeFrase) ||
      (comecoDeFrase && MARCAS_NO_COMECO.has(semAcento(token)));
    if (!nome || SIGLAS_COMUNS.has(token.toUpperCase())) return;
    if (!busca.includes(paraBusca(token).trimEnd())) fora.push(token);
  });
  return fora;
}

/**
 * Fase 14 (3b) — PURA: o gancho leigo pode ir para a tela? Confere, nesta
 * ordem: vazio; emoji (a fonte do título não desenha); arroba, hashtag ou
 * link; de 3 a `maxPalavras` palavras; tudo em maiúsculas ou com Cada Palavra
 * Maiúscula; abertura com "Esse/Essa/Este/Esta/Isso"; abertura-clichê
 * (isClicheOpener — inclui o "segredo que ninguém conta"); isca de clique;
 * jargão; slop duro (detectHardSlopInText); número que não está no post nem na
 * fala legendada (também o escrito por extenso: "dois dias"); nome próprio
 * idem, ou no @ do autor; boato do post afirmado como fato (o post
 * fala em rumor e o gancho não diz "pode" nem pergunta). Aprovado, devolve a
 * frase limpa (sem aspas nem ponto final, com os acentos). O chamador usa a
 * frase da descoberta quando nada passa.
 */
export function validateHook(
  gancho: string | null | undefined,
  fontes: FontesDoGancho,
  maxPalavras: number = GANCHO_LEIGO_MAX_PALAVRAS
): VereditoDoGancho {
  const falha = (motivo: string): VereditoDoGancho => ({ ok: false, motivo });
  const limpo = limparGancho(gancho);
  if (!limpo) return falha("vazio");
  if (countEmojis(limpo) > 0) return falha("tem emoji (a fonte do título não desenha)");
  if (/[@#]|https?:\/\/|www\./i.test(limpo)) return falha("tem arroba, hashtag ou link");
  const palavras = countHookWords(limpo);
  if (palavras < GANCHO_LEIGO_MIN_PALAVRAS || palavras > maxPalavras) {
    return falha(`${palavras} palavras (o gancho tem de ${GANCHO_LEIGO_MIN_PALAVRAS} a ${maxPalavras})`);
  }
  const letras = limpo.replace(/[^\p{L}]/gu, "");
  if (letras.length >= 6 && letras === letras.toUpperCase()) return falha("tudo em maiúsculas");
  const longas = limpo.split(" ").filter((p) => p.replace(/[^\p{L}]/gu, "").length > 3);
  if (longas.length >= 3 && longas.every((p) => /^[^\p{L}]*\p{Lu}/u.test(p))) {
    return falha("com Cada Palavra Maiúscula");
  }
  const abertura = ABERTURA_PROIBIDA.exec(limpo);
  if (abertura) return falha(`abre com "${abertura[1]}"`);
  if (isClicheOpener(limpo)) return falha("abertura-clichê");
  const normal = semAcento(limpo);
  const isca = ISCAS_DE_CLIQUE.find((re) => re.test(normal));
  if (isca) return falha(`isca de clique (${normal.match(isca)?.[0]})`);
  const jargao = JARGAO.find((re) => re.test(normal));
  if (jargao) return falha(`jargão (${normal.match(jargao)?.[0]})`);
  const slop = detectHardSlopInText(limpo);
  if (slop.length > 0) return falha(`slop (${slop.join(", ")})`);
  const fonte = `${fontes.titulo ?? ""}\n${fontes.transcricao ?? ""}`;
  const numerosDaFonte = new Set(numerosDe(fonte, NUMEROS_DA_FONTE));
  const numero = numerosDe(limpo, NUMEROS_DO_GANCHO).find((n) => !numerosDaFonte.has(n));
  if (numero !== undefined) return falha(`número que não está no post (${numero})`);
  const nome = nomesForaDaFonte(limpo, `${fonte}\n${fontes.autor ?? ""}`)[0];
  if (nome) return falha(`nome que não está no post (${nome})`);
  const fonteSemAcento = semAcento(fonte);
  if (BOATO_NO_POST.some((re) => re.test(fonteSemAcento)) && !DUVIDA_NO_GANCHO.test(normal)) {
    return falha("o post fala em boato e o gancho afirma como fato");
  }
  return { ok: true, gancho: limpo };
}

/** O que vai escrito na tela e de onde veio. */
export interface EscolhaDoGancho {
  frase: string;
  origem: "leigo" | "descoberta";
  /** Por que cada opção do gancho leigo foi recusada (vazio quando uma passou). */
  recusas: string[];
}

/**
 * Fase 14 (3b) — PURA: a 1ª opção do gancho leigo que passa no validateHook;
 * nenhuma passou (ou a copy não trouxe gancho) → a frase da descoberta.
 */
export function escolherGanchoDaTela(entrada: {
  opcoes: ReadonlyArray<string | null | undefined>;
  fraseDaDescoberta: string;
  fontes: FontesDoGancho;
  maxPalavras?: number;
}): EscolhaDoGancho {
  const recusas: string[] = [];
  for (const opcao of entrada.opcoes) {
    const veredito = validateHook(opcao, entrada.fontes, entrada.maxPalavras);
    if (veredito.ok) return { frase: veredito.gancho, origem: "leigo", recusas };
    recusas.push(`"${String(opcao ?? "").trim().slice(0, 80)}": ${veredito.motivo}`);
  }
  if (entrada.opcoes.length === 0) recusas.push("a legenda do post não trouxe gancho");
  return { frase: entrada.fraseDaDescoberta, origem: "descoberta", recusas };
}
