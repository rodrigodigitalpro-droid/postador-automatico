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
 * No máximo 1 reescrita, com o motivo. Dependências injetadas (Gemini), para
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
    fecho: "avisar que é IA deixa claro para quem lê o que foi feito por máquina.",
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
    fecho: "ver a área de quem comenta ajuda a achar gente que cria no mesmo nicho que você.",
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
      "Cada post daqui passa por 4 etapas feitas por um robô: pesquisar, criar, publicar e medir. Qual você quer ver por dentro primeiro?",
    fecho: "ver as etapas ajuda a montar a sua própria rotina de conteúdo.",
    status: "ativa",
    usadaEm: null,
  },
];

/**
 * O dia de cada pauta (Banco v0.3, ordem das 2 semanas): quarta alterna BP-18
 * e BP-20; sexta é a pergunta da semana (BP-19). Pauta fora do mapa vale em
 * qualquer vaga da linha.
 */
export const DIAS_DA_PAUTA: Record<string, readonly Dia[]> = {
  "BP-18": ["qua"],
  "BP-20": ["qua"],
  "BP-19": ["sex"],
};

/**
 * O que a pergunta de cada pauta precisa ter para ser concreta (ensaio de
 * 07/12: "Qual etapa você quer ver por dentro?" sem dizer quais são).
 */
export const PERGUNTA_DA_PAUTA: Record<string, { re: RegExp; regra: string }> = {
  "BP-20": {
    re: /pesquisar[^?]*criar[^?]*publicar[^?]*medir[^?]*\?\s*$/i,
    regra: "a pergunta do fim lista as 4 opções: pesquisar, criar, publicar ou medir",
  },
};

/** O que o robô faz de fato, por pauta (o "texto da página" desta linha). PURO. */
export function fatosDaPauta(pauta: Pauta, contagemAvisados: number | null): string {
  const fatos: string[] = [];
  // Só o que o código do produtor faz hoje (Playbook §8.18; conferido no
  // código): cada fato é um ângulo, para a mesma pauta voltar sem repetir.
  if (pauta.id === "BP-18") {
    fatos.push("Todo post deste perfil é feito por um robô e termina com o aviso: Feito por IA. Avisado. Com fonte.");
    fatos.push("Antes de publicar, o robô confere se o aviso está na última linha. Sem o aviso, o post não sai.");
    fatos.push("O aviso não fica escondido: é a última linha do texto, igual em todo post.");
    if (contagemAvisados !== null) fatos.push(`${contagemAvisados} posts seguidos feitos pelo robô e avisados como IA.`);
  } else if (pauta.id === "BP-20") {
    fatos.push("Cada post daqui passa por 4 etapas feitas por um robô: pesquisar, criar, publicar e medir.");
    fatos.push("Pesquisar: o robô abre a página oficial da ferramenta e lê o que está escrito lá no dia.");
    fatos.push("Criar: o robô escreve o texto e confere se cada número está na página oficial. Número que não está lá barra o post.");
    fatos.push("Publicar: só sai o post que passa na conferência.");
    fatos.push("Medir: o robô guarda os números de cada post depois de 24 horas e de 7 dias.");
  } else if (pauta.id === "BP-19") {
    fatos.push("Este perfil fala de ferramentas de IA para quem cria conteúdo, e os posts são feitos por um robô.");
    fatos.push("Quem cria conteúdo trabalha em áreas diferentes: vídeo, design, texto, áudio, edição.");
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
      ? "- se usar número, só o número dos fatos acima, escrito igual;"
      : "- NÃO use nenhum número além dos que estão nos fatos acima; não diga há quanto tempo, quantos posts nem quantos seguidores;",
    "- nunca prometa o que vem depois: nada de 'vira pauta', 'vira post', 'vira vídeo', 'na semana que vem', 'o próximo post', 'vou fazer', 'faço um', 'o robô faz um sobre';",
    PERGUNTA_DA_PAUTA[p.id] ? `- nesta pauta, ${PERGUNTA_DA_PAUTA[p.id].regra};` : "",
    "- não cite nenhuma ferramenta de IA pelo nome, nenhum site e nenhum link;",
    "- nunca 'testei', 'usei', 'na minha experiência', 'segredo', promessa de dinheiro, caixa alta de manchete;",
    "- nunca travessão; use ponto ou vírgula;",
    "- nunca peça para comentar uma palavra nem prometa mandar nada por direct;",
    "- o fecho responde 'o que isso muda para o seu conteúdo' em uma frase concreta, sem número e sem exagero: nunca 'garante', 'assegura', 'com certeza', 'nunca mais', 'sem limite'; diga o que dá para fazer ('dá para', 'ajuda a').",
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
  const fecho = /^[A-ZÁÉÍÓÚÂÊÔÃÕÇ][a-záéíóúâêôãõç]/.test(semPrefixo)
    ? semPrefixo.charAt(0).toLowerCase() + semPrefixo.slice(1)
    : semPrefixo;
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
}): ResultadoConferencia {
  const r: ResultadoConferencia = { bloqueia: [], remonta: [], marca: [] };
  const p = input.principal;
  const blocos = p.split("\n\n");
  const exigida = input.pautaId ? PERGUNTA_DA_PAUTA[input.pautaId] : undefined;
  if (exigida && !exigida.re.test(input.corpo.trim())) r.remonta.push(`RB45: pergunta pouco concreta; ${exigida.regra}`);
  const fechoLinha = blocos.find((l) => l.startsWith(FECHO_PREFIXO)) ?? "";
  const textoIA = [input.corpo, input.resposta ?? "", fechoLinha].join("\n");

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
  for (let escrita = 0; escrita < 2; escrita++) {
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
    if (soClone && escrita === 0) {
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
