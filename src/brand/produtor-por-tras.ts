/**
 * produtor-por-tras — P-0009/T-21 (Playbook §2.5, §3.2, §8.18.12 pergunta 2;
 * Banco de Pautas v0.3, BP-18 a BP-20): o texto do Threads da linha
 * "Por trás do robô", nas vagas de quarta e sexta, 8 h.
 *
 * Diferença para a Demo: não há página oficial. O que o texto pode afirmar é
 * o que o robô faz de fato (o FATO da pauta, escrito no Banco) e, no BP-18, a
 * contagem real de posts seguidos com o aviso de IA, lida no banco no dia.
 * Todo número do texto tem de estar nesses fatos (RB47); sem contagem, o
 * BP-18 sai sem número. Nunca promete post a pedido nem "vira pauta" (o robô
 * ainda não faz isso, Banco v0.3, [A VALIDAR] 9). Sem link no texto.
 *
 * Fluxo: pauta do dia → fatos → redação (1 chamada) → legenda → conferência.
 * No máximo 2 reescritas, com o motivo (decisão de 14/12: constância, sem vaga vazia). Dependências injetadas (Gemini), para
 * rodar igual na task e no ensaio fora da produção.
 */
import type { Dia, ParametrosMarca } from "./parametros-marca.js";
import { escolherPauta, type Pauta } from "./pautas.js";
import { lerRedacao, type Gerador } from "./redacao.js";
import { FECHO_PREFIXO, LIMITE_THREADS, PUBLI_1A_LINHA, RESPOSTA_PREFIXO } from "./legenda.js";
import { LINHA_FINAL_DA_MARCA } from "../media/tweet-reel-caption.js";
import { numeroNaFonte } from "./conferir-fonte.js";
import {
  milharForaDaRegra,
  outrasFerramentas,
  perguntaSemFato,
  semTravessao,
  SENSACIONALISMO,
  type ResultadoConferencia,
} from "./conferencia.js";
import { detectHardSlopInText } from "../generation/anti-slop-guard.js";
import type { PecaThreads } from "./produtor-threads.js";

export const LINHA_POR_TRAS = "por_tras_robo";

/** Reescritas por texto nesta linha (decisão de 14/12: constância, sem vaga vazia). */
export const REESCRITAS = 2;

/**
 * As pautas da carga (Banco de Pautas v0.3). `textoThreads` é o texto do
 * Banco sem a parte que vira promessa; serve de referência ao redator, nunca
 * de texto pronto. `fecho` é a referência de fecho, já sem "vira pauta".
 * `sementeTipo = bastidor` (post-marks: o que o próprio robô faz).
 */
export const PAUTAS_POR_TRAS_ROBO: Pauta[] = [
  {
    id: "BP-18",
    linha: LINHA_POR_TRAS,
    formatos: ["threads_texto"],
    molde: "G-Robô",
    gancho: "Você avisaria que um post é feito por IA?",
    sementeTipo: "bastidor",
    sementeUrl: null,
    fontes: [],
    ferramenta: null,
    textoThreads:
      "[INSERIR] posts seguidos feitos por um robô e avisados como IA. Se um robô fizesse os seus posts, você avisaria?",
    fecho: "pôr uma linha de aviso no fim do post quando a IA escreveu o texto.",
    status: "ativa",
    usadaEm: null,
  },
  {
    id: "BP-19",
    linha: LINHA_POR_TRAS,
    formatos: ["threads_texto"],
    molde: "G-Pergunta",
    gancho: "Comenta a sua área",
    sementeTipo: "bastidor",
    sementeUrl: null,
    fontes: [],
    ferramenta: null,
    textoThreads: "Este perfil fala de IA para quem cria conteúdo. Qual é a sua área?",
    fecho: "ler a área de quem comenta e seguir quem cria no mesmo nicho que você.",
    status: "ativa",
    usadaEm: null,
  },
  {
    id: "BP-20",
    linha: LINHA_POR_TRAS,
    formatos: ["threads_texto"],
    molde: "G-Robô",
    gancho: "Pesquisar, criar, publicar ou medir: o que você quer ver por dentro?",
    sementeTipo: "bastidor",
    sementeUrl: null,
    fontes: [],
    ferramenta: null,
    textoThreads:
      "Para medir, o robô guarda os números de cada post depois de 24 horas e de 7 dias. Quer ver essa etapa por dentro ou prefere pesquisar, criar ou publicar?",
    fecho: "abrir a página oficial e conferir o número antes de postar o seu.",
    status: "ativa",
    usadaEm: null,
  },
];

/**
 * O dia de cada pauta (Banco v0.3, ordem das 2 semanas): quarta alterna BP-18
 * e BP-20; sexta é a pergunta da semana (BP-19). Pauta fora do mapa vale em
 * qualquer vaga da linha.
 *
 * Grade v1.3 (Playbook §3.0.2 e §3.0.5, E1; P-0009/T-25): a linha fica com o
 * Threads de terça 10h30, quinta 10h30, sexta 8h e domingo 8h. A sexta segue
 * com a pergunta da semana (BP-19); BP-18 e BP-20 alternam em terça, quinta e
 * domingo. A quarta sai (na v1.3 a quarta 10h30 é Do zero e, sem o placar,
 * fica com o Demo). A pauta não volta ao Threads em 7 dias: sem pauta livre,
 * a vaga vai ao Demo (a task decide).
 */
export const DIAS_DA_PAUTA: Record<string, readonly Dia[]> = {
  "BP-18": ["ter", "qui", "dom"],
  "BP-20": ["ter", "qui", "dom"],
  "BP-19": ["sex"],
};

/** As 4 etapas do robô (BP-20), pelas formas que o texto usa. */
export const ETAPAS: ReadonlyArray<{ nome: string; re: RegExp }> = [
  { nome: "pesquisar", re: /(?<![\p{L}])pesquis(?:ar|a|ou)(?![\p{L}])/iu },
  { nome: "criar", re: /(?<![\p{L}])(?:criar|criação|criacao)(?![\p{L}])/iu },
  { nome: "publicar", re: /(?<![\p{L}])(?:publicar|publica|publicação|publicacao)(?![\p{L}])/iu },
  { nome: "medir", re: /(?<![\p{L}])(?:medir|mede|medição|medicao)(?![\p{L}])/iu },
];

/** As etapas citadas num trecho. PURO. */
export function etapasCitadas(trecho: string): string[] {
  return ETAPAS.filter((e) => e.re.test(trecho)).map((e) => e.nome);
}

/** O corpo em fato (tudo antes da última frase) e pergunta (a última frase). PURO. */
export function fatoEPergunta(corpo: string): { fato: string; pergunta: string } {
  const c = corpo.trim();
  const corte = Math.max(c.lastIndexOf(". "), c.lastIndexOf("! "));
  return corte < 0 ? { fato: "", pergunta: c } : { fato: c.slice(0, corte + 1), pergunta: c.slice(corte + 2) };
}

/**
 * BP-20 (Revisor de 07/12): o fato é de UMA etapa e a pergunta parte dela
 * (cita a mesma etapa ou "essa etapa"); listar as 4 sem ligar ao fato não
 * serve. Devolve o motivo, ou null quando está certo. PURO.
 */
export function perguntaDaEtapa(corpo: string): string | null {
  const { fato, pergunta } = fatoEPergunta(corpo);
  const doFato = etapasCitadas(fato);
  if (doFato.length !== 1) {
    const quais = doFato.length === 0 ? "nenhuma etapa" : `${doFato.length} etapas (${doFato.join(", ")})`;
    return `RB45: o fato do BP-20 fala de ${quais}; fale de UMA etapa (pesquisar, criar, publicar ou medir)`;
  }
  const naPergunta = etapasCitadas(pergunta);
  const essa = /(?:ess|est)[ae]\s+etapa/i.test(pergunta);
  const liga = naPergunta.includes(doFato[0]) || essa;
  if (!liga) return `RB45: a pergunta não parte do fato; cite a etapa do fato (${doFato[0]}) ou "essa etapa" na pergunta`;
  // ensaio de 14/12: "medir depois de 24 horas ou de 7 dias?" escolhe prazo, não etapa
  const opcoes = new Set([...naPergunta, ...(essa ? [doFato[0]] : [])]);
  if (opcoes.size < 2) {
    return `RB45: a pergunta do BP-20 escolhe entre etapas (pesquisar, criar, publicar ou medir), não entre prazos ou detalhes de uma etapa; dê a etapa do fato e pelo menos mais uma`;
  }
  return null;
}

/** As regras de pergunta por pauta (o prompt e a conferência). */
export const PERGUNTA_DA_PAUTA: Record<string, { regra: string; conferir: (corpo: string) => string | null }> = {
  "BP-20": {
    regra:
      "a frase de fato fala de UMA etapa só e diz o nome dela, como nos fatos ('Para pesquisar, o robô...'); a pergunta parte dessa etapa: cita o nome da mesma etapa (ou 'essa etapa') e dá a escolha entre ela e as outras",
    conferir: perguntaDaEtapa,
  },
};

const UNIDADES_POR_EXTENSO: Record<string, number> = {
  dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10,
  onze: 11, doze: 12, treze: 13, catorze: 14, quatorze: 14, quinze: 15, dezesseis: 16, dezessete: 17,
  dezoito: 18, dezenove: 19, vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50, sessenta: 60,
  setenta: 70, oitenta: 80, noventa: 90, cem: 100, cento: 100, duzentos: 200, duzentas: 200,
  trezentos: 300, trezentas: 300, quatrocentos: 400, quatrocentas: 400, quinhentos: 500, quinhentas: 500,
  seiscentos: 600, seiscentas: 600, setecentos: 700, setecentas: 700, oitocentos: 800, oitocentas: 800,
  novecentos: 900, novecentas: 900,
};
const MULTIPLICADORES: Record<string, number> = { mil: 1000, milhao: 1_000_000, milhoes: 1_000_000 };
/** Quantidade por extenso sem número exato: sempre fora dos fatos. */
const QUANTIDADE_VAGA = /^(?:duzias?|dezenas|centenas|milhares)$/;

const semAcento = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "");

/**
 * Números escritos por extenso ("quatro etapas", "vinte e cinco posts").
 * "um" e "uma" ficam de fora (são artigo). Quantidade vaga ("dezenas") volta
 * com valor null. PURO.
 */
export function numerosPorExtenso(texto: string): Array<{ texto: string; valor: number | null }> {
  const palavras = semAcento(texto.toLowerCase()).match(/[a-z]+/g) ?? [];
  const achados: Array<{ texto: string; valor: number | null }> = [];
  const eNum = (w: string | undefined) => !!w && (w in UNIDADES_POR_EXTENSO || w in MULTIPLICADORES);
  for (let i = 0; i < palavras.length; i++) {
    const w = palavras[i];
    if (QUANTIDADE_VAGA.test(w)) {
      achados.push({ texto: w, valor: null });
      continue;
    }
    if (!eNum(w)) continue;
    let total = 0;
    let atual = 0;
    const lidas: string[] = [];
    while (i < palavras.length) {
      const p = palavras[i];
      if (p in MULTIPLICADORES) {
        total += (atual || 1) * MULTIPLICADORES[p];
        atual = 0;
      } else if (p in UNIDADES_POR_EXTENSO) {
        atual += UNIDADES_POR_EXTENSO[p];
      } else if (p === "e" && lidas.length && eNum(palavras[i + 1])) {
        lidas.push(p);
        i++;
        continue;
      } else break;
      lidas.push(p);
      i++;
    }
    i--;
    achados.push({ texto: lidas.join(" "), valor: total + atual });
  }
  return achados;
}

/**
 * RB47 por extenso (Revisor de 07/12): número escrito em palavra tem de estar
 * nos fatos (em algarismo ou na mesma palavra). Devolve os que faltam. PURO.
 */
export function porExtensoForaDosFatos(texto: string, fatos: string): string[] {
  const f = semAcento(fatos.toLowerCase());
  return numerosPorExtenso(texto)
    .filter(({ texto: t, valor }) => {
      if (valor === null) return true;
      if (new RegExp(`(^|[^0-9])${valor}([^0-9]|$)`).test(f)) return false;
      return !new RegExp(`(^|[^a-z])${t}([^a-z]|$)`).test(f);
    })
    .map(({ texto: t }) => t);
}

const PALAVRAS_VAZIAS = new Set(
  ["sobre", "quando", "porque", "quem", "para", "isso", "este", "esta", "esse", "essa", "voce", "seus", "suas",
   "conteudo", "mais", "muito", "cada", "daqui", "robo", "perfil", "ajuda", "fazer", "antes", "depois", "outro",
   "outra", "todos", "todas", "nosso", "nossa", "assim", "ainda", "pode", "podem", "sempre", "como", "qual",
   "quer", "fala", "saber", "achar", "sem", "seu", "sua", "isto", "aqui", "dela", "dele", "nela", "nele", "tudo",
   "post", "posts", "texto", "quando", "onde", "entre", "mesmo", "mesma", "voce", "faz", "fazem", "deixa"]
);

/** As raízes (4 letras) das palavras de conteúdo de um trecho. PURO. */
function raizes(trecho: string): Set<string> {
  const ws = semAcento(trecho.toLowerCase()).match(/[a-z]{4,}/g) ?? [];
  return new Set(ws.filter((w) => !PALAVRAS_VAZIAS.has(w)).map((w) => w.slice(0, 4)));
}

/** O fecho que fala do robô (reescreve o fato em vez de dar a ação do leitor). */
export const ROBO_NO_FECHO = /(?<![\p{L}])rob[oô]s?(?![\p{L}])/iu;

/** Benefício que o fecho promete sem estar nos fatos (Revisor de 14/12: "sem cortar o ritmo"). */
export const BENEFICIO_SEM_FATO =
  /(?<![\p{L}])(?:sem (?:cortar|perder|tirar|atrapalhar|quebrar|prejudicar|comprometer|afastar)(?: [\p{L}]+){0,2}|mais (?:alcance|engajamento|seguidores|views|visualiza[\p{L}]*|confian[\p{L}]*|credibilidade|resultado[\p{L}]*)|aument[\p{L}]*|melhor[ae][\p{L}]*|multiplic[\p{L}]*|turbin[\p{L}]*|impulsion[\p{L}]*|confian[çc]a|credibilidade|autoridade)(?![\p{L}])/iu;

const FIM_DO_OBJETO = new Set(
  ["na", "no", "nas", "nos", "em", "de", "do", "da", "dos", "das", "antes", "depois", "quando", "para", "com", "por",
   "ao", "aos", "a", "sem", "e", "que", "se", "ate", "entre", "sobre"]
);
const ARTIGOS = new Set(["o", "a", "os", "as", "um", "uma", "seu", "sua", "seus", "suas", "esse", "essa", "este", "esta"]);

/**
 * O objeto da ação do fecho: as palavras logo depois do verbo (e do artigo),
 * até a 1ª preposição. "digitar o aviso na última linha" ⇒ "aviso". PURO.
 */
export function objetoDaAcao(fecho: string): string {
  const ws = semAcento(fecho.toLowerCase()).match(/[a-z]+/g) ?? [];
  const obj: string[] = [];
  let i = 1;
  while (i < ws.length && ARTIGOS.has(ws[i])) i++;
  for (; i < ws.length && !FIM_DO_OBJETO.has(ws[i]); i++) obj.push(ws[i]);
  return obj.join(" ");
}

/** Os exemplos de fecho do próprio pedido ao Gemini (não podem sair como fecho). */
export const EXEMPLOS_DE_FECHO: readonly string[] = [
  "pôr uma linha de aviso no fim do seu post",
  "abrir a página oficial antes de postar",
];

/**
 * Fecho igual ou quase igual a uma referência (o fecho da carga ou um exemplo
 * do pedido): ensaio de 14/12. Devolve a referência copiada, ou null. PURO.
 */
export function fechoCopiado(fecho: string, referencias: readonly (string | null | undefined)[]): string | null {
  const norm = (t: string) => semAcento(t.toLowerCase()).replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
  const nf = norm(fecho);
  const rf = raizes(fecho);
  for (const ref of referencias) {
    if (!ref) continue;
    const nr = norm(ref);
    if (!nr) continue;
    if (nf === nr || nf.includes(nr) || nr.includes(nf)) return ref;
    const rr = raizes(ref);
    if (rf.size && rr.size) {
      const comum = [...rf].filter((r) => rr.has(r)).length;
      if (comum / new Set([...rf, ...rr]).size >= 0.6) return ref;
    }
  }
  return null;
}

/** O fecho de um texto já montado (sem o prefixo), ou "". PURO. */
export function fechoDoTexto(texto: string): string {
  const l = texto.split("\n\n").find((b) => b.startsWith(FECHO_PREFIXO)) ?? "";
  return l.slice(FECHO_PREFIXO.length).trim();
}

/**
 * anti-IA no fecho (Revisor de 07/12): o fecho retoma algo do fato (não é
 * frase genérica que serve a qualquer post) e não repete o fecho de um texto
 * que já saiu. Devolve os motivos. PURO.
 */
export function problemasDoFecho(
  fecho: string,
  corpo: string,
  anteriores: readonly string[] = [],
  fatos = ""
): string[] {
  const motivos: string[] = [];
  const rf = raizes(fecho);
  const rc = raizes(fatoEPergunta(corpo).fato || corpo);
  const doFato = [...rf].filter((r) => rc.has(r)).length;
  if (rf.size && doFato === 0) {
    motivos.push("anti-IA: fecho genérico; retome no fecho uma palavra do fato do corpo");
  }
  // volta 3 do Revisor (14/12): o fecho é uma ação do leitor, não o fato de novo
  // decisão de 14/12: o objeto da ação ("digitar O AVISO na última linha")
  // não conta no eco; a ação do leitor pode ter o mesmo objeto do fato
  const objeto = raizes(objetoDaAcao(fecho));
  const eco = [...rf].filter((r) => rc.has(r) && !objeto.has(r)).length;
  if (rc.size >= 2 && eco / rc.size > 0.5) {
    motivos.push("anti-IA: eco; o fecho reescreve o fato. Diga uma ação concreta que o leitor faz no conteúdo dele");
  }
  if (ROBO_NO_FECHO.test(fecho)) {
    motivos.push("anti-IA: o fecho fala do robô; diga uma ação concreta que o leitor faz no conteúdo dele");
  }
  const f = semAcento(fatos.toLowerCase());
  for (const m of fecho.match(new RegExp(BENEFICIO_SEM_FATO.source, "giu")) ?? []) {
    if (!f.includes(semAcento(m.toLowerCase()))) {
      motivos.push(`anti-IA: benefício fora dos fatos ("${m}"); tire a promessa de resultado`);
    }
  }
  for (const ant of anteriores) {
    const fa = raizes(fechoDoTexto(ant));
    if (!fa.size || !rf.size) continue;
    const comum = [...rf].filter((r) => fa.has(r)).length;
    if (comum / new Set([...rf, ...fa]).size >= 0.5) {
      motivos.push("anti-IA: fecho repetido de um texto que já saiu; escreva outro fecho, ligado ao fato deste");
      break;
    }
  }
  return motivos;
}

/** O que o robô faz de fato, por pauta (o "texto da página" desta linha). PURO. */
export function fatosDaPauta(pauta: Pauta, contagemAvisados: number | null): string {
  const fatos: string[] = [];
  // Só o que o código do produtor faz hoje (Playbook §8.18; conferido no
  // código): cada fato é um ângulo, para a mesma pauta voltar sem repetir.
  if (pauta.id === "BP-18") {
    // Revisor (07/12): nada de "todo post" nem "igual em todo post": antes de
    // 04/12 houve post sem o aviso. Só o que o robô faz hoje.
    fatos.push("Os posts que o robô faz terminam com o aviso: Feito por IA. Avisado. Com fonte.");
    fatos.push("Antes de publicar, o robô confere se o aviso está na última linha. Sem o aviso, o post não sai.");
    fatos.push("O aviso fica na última linha do texto, não escondido nos comentários.");
    if (contagemAvisados !== null) fatos.push(`${contagemAvisados} posts seguidos feitos pelo robô e avisados como IA.`);
  } else if (pauta.id === "BP-20") {
    // Revisor (07/12): cada fato é de UMA etapa (a pergunta parte dela).
    fatos.push("Para pesquisar, o robô abre a página oficial da ferramenta e lê o que está escrito lá no dia.");
    fatos.push("Para criar, o robô escreve o texto e confere se cada número está na página oficial. Número que não está lá barra o post.");
    fatos.push("Para publicar, o robô só solta o post que passa na conferência.");
    fatos.push("Para medir, o robô guarda os números de cada post depois de 24 horas e de 7 dias.");
  } else if (pauta.id === "BP-19") {
    fatos.push("Este perfil fala de ferramentas de IA para quem cria conteúdo, e os posts são feitos por um robô.");
    fatos.push("Quem cria conteúdo trabalha em áreas diferentes: vídeo, design, foto, texto, áudio.");
    fatos.push("Cada post daqui fala de uma ferramenta de IA e do que a página oficial dela mostra.");
  } else if (pauta.textoThreads) {
    fatos.push(pauta.textoThreads.replace(/\[INSERIR[^\]]*\]/g, ""));
  }
  return fatos.join("\n");
}

/** Mínimo para o BP-18 citar a contagem ("1 posts seguidos" não diz nada). */
export const CONTAGEM_MINIMA = 2;

/**
 * Posts seguidos com o aviso de IA: a partir do mais recente publicado, conta
 * até o 1º sem a linha final da marca. As legendas vêm em ordem do mais novo
 * para o mais velho. PURO.
 */
export function contarAvisadosSeguidos(legendas: readonly (string | null | undefined)[]): number {
  let n = 0;
  for (const l of legendas) {
    if (!l || !l.trimEnd().endsWith(LINHA_FINAL_DA_MARCA)) break;
    n++;
  }
  return n;
}

/** A contagem que pode ir para o texto: abaixo do mínimo, nenhuma. PURO. */
export function contagemUtil(n: number | null | undefined): number | null {
  return typeof n === "number" && Number.isInteger(n) && n >= CONTAGEM_MINIMA ? n : null;
}

/** A pauta do dia: só as do dia (DIAS_DA_PAUTA), a menos usada. PURO. */
export function escolherPautaPorTras(
  pautas: readonly Pauta[],
  dia: Dia,
  excluir: readonly string[] = []
): Pauta | null {
  const doDia = pautas.filter((p) => !DIAS_DA_PAUTA[p.id] || DIAS_DA_PAUTA[p.id].includes(dia));
  return escolherPauta(doDia, { linha: LINHA_POR_TRAS, formato: "threads_texto", excluir });
}

/** O prompt da redação do Threads Por trás do robô. PURO. */
export function promptThreadsPorTras(input: {
  pauta: Pauta;
  fatos: string;
  temContagem: boolean;
  motivoReescrita?: string | null;
  /** textos que já saíram nesta linha (os mais novos primeiro) */
  anteriores?: readonly string[];
}): string {
  const p = input.pauta;
  const ja = (input.anteriores ?? []).filter(Boolean).slice(0, 5);
  return [
    "Você escreve UM texto curto para o Threads do perfil @inteligenciafelix (IA para quem cria conteúdo).",
    "Linha: Por trás do robô. O perfil é feito por um robô e avisa isso. O texto mostra o que o robô faz e puxa conversa.",
    "Português do Brasil, frases curtas, tom direto e honesto, sem exagero.",
    `Pauta: ${p.gancho ?? p.id}.`,
    p.textoThreads ? `Referência de formato (não copie; reescreva com outras palavras): ${p.textoThreads.replace(/\[INSERIR[^\]]*\]/g, "N")}` : "",
    "Fatos verdadeiros que você pode usar (e SÓ estes; escolha UM como a frase de fato):",
    `"""${input.fatos}"""`,
    ja.length
      ? `Textos que já saíram nesta linha (não repita frase, fato de abertura nem pergunta; escolha outro fato e outra pergunta):\n${ja.map((t) => `- ${t.replace(/\s+/g, " ").slice(0, 220)}`).join("\n")}`
      : "",
    "Regras:",
    "- corpo com UMA ideia, menos de 180 caracteres, no máximo 2 frases (1 fato + 1 pergunta), terminando em pergunta (ponto de interrogação no fim); não cite a linha 'Feito por IA. Avisado. Com fonte.' no corpo (o sistema já põe no fim);",
    "- primeiro uma frase com um fato acima; a pergunta do fim vem depois e é concreta: dá para responder em uma palavra ou escolhendo uma opção (sim ou não, uma área, uma etapa); nunca 'o que você acha?', 'concorda?' ou 'e você?';",
    input.temContagem
      ? "- se usar número, só o número dos fatos acima, escrito igual, em algarismo;"
      : "- NÃO use nenhum número além dos que estão nos fatos acima; não diga há quanto tempo, quantos posts nem quantos seguidores;",
    "- número sempre em algarismo, nunca por extenso (nada de 'quatro', 'dez', 'dezenas', 'centenas');",
    "- nunca prometa o que vem depois: nada de 'vira pauta', 'vira post', 'vira vídeo', 'na semana que vem', 'o próximo post', 'vou fazer', 'faço um', 'o robô faz um sobre';",
    PERGUNTA_DA_PAUTA[p.id] ? `- nesta pauta, ${PERGUNTA_DA_PAUTA[p.id].regra};` : "",
    "- não cite nenhuma ferramenta de IA pelo nome, nenhum site e nenhum link;",
    "- nunca 'testei', 'usei', 'na minha experiência', 'segredo', promessa de dinheiro, caixa alta de manchete;",
    "- nunca travessão; use ponto ou vírgula;",
    "- nunca peça para comentar uma palavra nem prometa mandar nada por direct;",
    `- o fecho responde 'o que isso muda para o seu conteúdo' com UMA AÇÃO CONCRETA que o leitor faz no conteúdo dele, começando pelo verbo (o jeito, não as palavras: ${EXEMPLOS_DE_FECHO.map((e) => `'${e}'`).join(", ")}); escreva a SUA ação, ligada ao fato que escolheu, nunca o exemplo nem a referência; sem número e sem exagero: nunca 'garante', 'assegura', 'com certeza', 'nunca mais', 'sem limite';`,
    "- o fecho NÃO reescreve o fato: não fala do robô nem do que ele faz, e retoma no máximo 1 ou 2 palavras do fato (o aviso, a etapa, a área), só para ligar a ação a ele;",
    "- o fecho não promete benefício que não está nos fatos (nada de 'sem cortar o ritmo', 'sem perder', 'mais alcance', 'mais engajamento', 'confiança', 'credibilidade'); não repita o fecho de um texto que já saiu;",
    "- não repita no corpo o que a pergunta já lista: cada palavra trabalha uma vez.",
    p.fecho ? `Referência de fecho (não copie): ${p.fecho}` : "",
    input.motivoReescrita ? `A versão anterior foi recusada por: ${input.motivoReescrita}. Corrija isso.` : "",
    'Responda SÓ com JSON: {"corpo": "...", "fecho": "..."}',
  ]
    .filter(Boolean)
    .join("\n");
}

/** O texto principal e, com a resposta própria ligada, a resposta. PURO. */
export function montarLegendaPorTras(t: {
  corpo: string;
  fecho: string;
  respostaPropria?: boolean;
}): { principal: string; resposta: string | null } {
  const semPrefixo = t.fecho.trim().replace(/^o que (isso )?muda para o seu conteúdo:\s*/i, "");
  const minuscula = /^[A-ZÁÉÍÓÚÂÊÔÃÕÇ][a-záéíóúâêôãõç]/.test(semPrefixo)
    ? semPrefixo.charAt(0).toLowerCase() + semPrefixo.slice(1)
    : semPrefixo;
  // Revisor (14/12): o fecho termina com ponto final quando faltar
  const fecho = minuscula && !/[.!?…]$/.test(minuscula) ? `${minuscula}.` : minuscula;
  const linhas = [t.corpo.trim()];
  if (!t.respostaPropria) linhas.push(`${FECHO_PREFIXO} ${fecho}`);
  linhas.push(LINHA_FINAL_DA_MARCA);
  return {
    principal: linhas.join("\n\n"),
    resposta: t.respostaPropria ? `${RESPOSTA_PREFIXO} ${fecho}` : null,
  };
}

/** Promessa de conteúdo futuro que o robô não cumpre sozinho. */
export const PROMESSA_DE_PAUTA =
  /\bvir(?:a|am|ar[aã]o?)\s+(?:a\s+|o\s+|um\s+|uma\s+)?(?:pauta|post|v[ií]deo|conte[uú]do|tema)\b|\bsemana que vem\b|\bpr[oó]xim[oa]s?\s+(?:post|v[ií]deo|semana|conte[uú]do)\b|\bvou\s+(?:fazer|postar|mostrar|trazer)\b|\bfa[çc]o\s+um\b|\bfaz\s+um\s+(?:post|v[ií]deo)\b|\bprometo\b/i;

/** Pergunta vaga, que não dá para responder com uma escolha. */
export const PERGUNTA_VAGA = /(o que (voc[eê] )?acha|concorda|e voc[eê]|bora|n[aã]o [eé]\?|faz sentido)\s*\?\s*$/i;

export function conferirThreadsPorTras(input: {
  principal: string;
  resposta: string | null;
  corpo: string;
  fatos: string;
  commercial?: string | null;
  anteriores?: readonly string[];
  quaseClone?: (texto: string, anteriores: readonly string[]) => string | null;
  respostaPropria: boolean;
  /** a pauta (para a pergunta exigida, PERGUNTA_DA_PAUTA) */
  pautaId?: string | null;
  /** o fecho de referência da carga e os exemplos do pedido: o fecho não pode copiar */
  referencias?: readonly (string | null | undefined)[];
}): ResultadoConferencia {
  const r: ResultadoConferencia = { bloqueia: [], remonta: [], marca: [] };
  const p = input.principal;
  const blocos = p.split("\n\n");
  const exigida = input.pautaId ? PERGUNTA_DA_PAUTA[input.pautaId] : undefined;
  const motivoPergunta = exigida?.conferir(input.corpo);
  if (motivoPergunta) r.remonta.push(motivoPergunta);
  const fechoLinha = blocos.find((l) => l.startsWith(FECHO_PREFIXO)) ?? "";
  const textoIA = [input.corpo, input.resposta ?? "", fechoLinha].join("\n");
  // RB47 por extenso: "quatro", "dezenas" também é número (Revisor de 07/12).
  const extenso = porExtensoForaDosFatos(textoIA, input.fatos);
  if (extenso.length) r.bloqueia.push(`RB47: número por extenso fora dos fatos do robô (${extenso.join(", ")})`);
  // anti-IA no fecho: ligado ao fato e diferente dos que já saíram.
  const fecho = input.respostaPropria
    ? (input.resposta ?? "").slice(RESPOSTA_PREFIXO.length)
    : fechoLinha.slice(FECHO_PREFIXO.length);
  for (const m of problemasDoFecho(fecho, input.corpo, input.anteriores, input.fatos)) r.remonta.push(m);
  const copiado = fechoCopiado(fecho, input.referencias ?? []);
  if (copiado) r.remonta.push(`anti-IA: fecho copiado da referência ou do exemplo ("${copiado}"); escreva a sua ação, ligada ao fato`);

  // a) aviso comercial (RB32): esta linha nunca é comercial.
  if (input.commercial && input.commercial !== "nenhum" && !p.startsWith(PUBLI_1A_LINHA)) {
    r.bloqueia.push("RB32: post comercial sem a 1ª linha #publi");
  }
  // RB47: todo número tem de estar nos fatos (o que o robô faz e a contagem do dia).
  const fonte = numeroNaFonte(textoIA, input.fatos);
  if (!fonte.ok) r.bloqueia.push(`RB47: número fora dos fatos do robô (${fonte.faltando.join(", ")})`);
  // Sem link: esta linha não tem página oficial, e o backstop M-73 pegaria a URL.
  if (/https?:\/\/|www\.|\b[a-z0-9-]+\.(?:com|io|pro|co|br|ai)\b/i.test(textoIA)) {
    r.remonta.push("sem link nesta linha: tire o site ou o endereço");
  }
  // Nenhuma ferramenta pelo nome (RB04: sem página, não há fonte para ela).
  const outras = outrasFerramentas(textoIA, null);
  if (outras.length) r.remonta.push(`RB04: cita ferramenta (${outras.join(", ")}); nesta linha, nenhuma`);
  // Sem promessa de conteúdo futuro (Banco v0.3, [A VALIDAR] 9).
  if (PROMESSA_DE_PAUTA.test(textoIA)) {
    r.remonta.push("promessa: o texto promete post, pauta ou vídeo que o robô ainda não faz sozinho; tire a promessa");
  }
  // RB48 — sensacionalismo e promessa.
  for (const [nome, re] of SENSACIONALISMO) if (re.test(textoIA)) r.remonta.push(`RB48: ${nome}`);
  for (const v of detectHardSlopInText(p)) r.remonta.push(`RB48: ${v}`);
  // RB49 — quase-clone de post anterior.
  if (input.quaseClone && input.anteriores?.length && input.quaseClone(input.corpo, input.anteriores)) {
    r.bloqueia.push("RB49: quase-clone de post anterior");
  }
  if (/[—–]/.test(p)) r.marca.push("RB52: travessão trocado por vírgula");
  // §3.1 e RB45 — o corpo do Threads: uma ideia, fato antes, pergunta concreta no fim.
  const corpo = input.corpo.trim();
  if (corpo.length >= 200) r.remonta.push("§3.1: corpo com 200 caracteres ou mais");
  if (!corpo.endsWith("?")) r.remonta.push("RB45: corpo não termina em pergunta");
  else {
    if (perguntaSemFato(corpo)) r.remonta.push("RB45: o corpo é só uma pergunta; antes dela, diga o fato do robô");
    if (PERGUNTA_VAGA.test(corpo)) r.remonta.push("RB45: pergunta vaga; faça uma pergunta que se responde com uma escolha");
  }
  const milhar = milharForaDaRegra(textoIA);
  if (milhar.length) r.remonta.push(`número com milhar fora da regra (${milhar.join(", ")})`);
  if (/\b[Cc]omenta\s+[A-ZÁÉÍÓÚÂÊÔÃÕÇ]{3,}/.test(p)) r.remonta.push("§11.3.1: convite com a trava fechada");
  // LG08 — a ordem e a última linha; o limite de 500.
  if (!p.trimEnd().endsWith(LINHA_FINAL_DA_MARCA)) r.bloqueia.push("§5.3: a última linha não é a da marca");
  if (input.respostaPropria) {
    if (!input.resposta?.startsWith(RESPOSTA_PREFIXO)) r.bloqueia.push("RB45: resposta própria sem o fecho");
  } else if (!p.includes(FECHO_PREFIXO)) {
    r.bloqueia.push("§2.6: sem o fecho no texto principal");
  }
  if (p.length > LIMITE_THREADS) r.remonta.push(`LG08: ${p.length} caracteres (teto ${LIMITE_THREADS})`);
  return r;
}

export async function montarThreadsPorTras(input: {
  params: ParametrosMarca;
  pautas: readonly Pauta[];
  dia: Dia;
  /** posts seguidos com o aviso de IA, lidos no banco no dia; null = sem leitura */
  contagemAvisados: number | null;
  respostaPropria: boolean;
  gerar: Gerador;
  anteriores?: readonly string[];
  quaseClone?: (texto: string, anteriores: readonly string[]) => string | null;
  excluir?: readonly string[];
}): Promise<PecaThreads> {
  const peca: PecaThreads = {
    pauta: null,
    urlFonte: null,
    captura: null,
    corpo: null,
    principal: null,
    resposta: null,
    conferencia: null,
    bloqueado: true,
    motivo: null,
    geminiChamadas: 0,
    tentativas: [],
  };
  const pauta = escolherPautaPorTras(input.pautas, input.dia, input.excluir);
  if (!pauta) {
    peca.motivo = "sem pauta ativa de Threads na linha Por trás do robô para o dia";
    return peca;
  }
  peca.pauta = pauta;
  peca.tentativas.push(pauta.id);
  const contagem = pauta.id === "BP-18" ? contagemUtil(input.contagemAvisados) : null;
  const fatos = fatosDaPauta(pauta, contagem);

  let motivoReescrita: string | null = null;
  for (let escrita = 0; escrita < 1 + REESCRITAS; escrita++) {
    peca.geminiChamadas++;
    let red;
    try {
      red = lerRedacao(
        await input.gerar(
          promptThreadsPorTras({ pauta, fatos, temContagem: contagem !== null, motivoReescrita, anteriores: input.anteriores })
        )
      );
    } catch (err) {
      peca.motivo = `${pauta.id}: redação falhou (${err instanceof Error ? err.message : String(err)})`;
      return peca;
    }
    if (!red) {
      motivoReescrita = "a resposta não veio no JSON pedido";
      peca.motivo = `${pauta.id}: redação fora do formato`;
      continue;
    }
    const corpo = semTravessao(red.corpo);
    const leg = montarLegendaPorTras({ corpo, fecho: semTravessao(red.fecho), respostaPropria: input.respostaPropria });
    const conf = conferirThreadsPorTras({
      principal: leg.principal,
      resposta: leg.resposta,
      corpo,
      fatos,
      pautaId: pauta.id,
      referencias: [pauta.fecho, ...EXEMPLOS_DE_FECHO],
      commercial: "nenhum",
      anteriores: input.anteriores,
      quaseClone: input.quaseClone,
      respostaPropria: input.respostaPropria,
    });
    if (/[—–]/.test(red.corpo + red.fecho)) conf.marca.push("RB52: travessão trocado por vírgula");
    if (contagem !== null) conf.marca.push(`contagem lida no dia: ${contagem}`);
    peca.corpo = corpo;
    peca.principal = leg.principal;
    peca.resposta = leg.resposta;
    peca.conferencia = conf;
    // A mesma pauta volta em 1 ou 2 semanas: o quase-clone (RB49) na 1ª
    // escrita pede 1 reescrita com outro fato; na 2ª, ainda clone, bloqueia.
    // O texto clonado nunca sai.
    const soClone = conf.bloqueia.length > 0 && conf.bloqueia.every((b) => b.startsWith("RB49"));
    if (soClone && escrita < REESCRITAS) {
      motivoReescrita = "quase-clone de um texto que já saiu; use outro fato da lista e outra pergunta";
      peca.motivo = `${pauta.id}: RB49: quase-clone de post anterior`;
      continue;
    }
    if (conf.bloqueia.length > 0) {
      peca.motivo = `${pauta.id}: ${conf.bloqueia.join("; ")}`;
      return peca;
    }
    if (conf.remonta.length > 0) {
      motivoReescrita = conf.remonta.join("; ");
      peca.motivo = `${pauta.id}: ${motivoReescrita}`;
      continue;
    }
    peca.bloqueado = false;
    peca.motivo = null;
    return peca;
  }
  peca.bloqueado = true;
  return peca;
}
