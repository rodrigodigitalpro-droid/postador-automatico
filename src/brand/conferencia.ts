/**
 * conferencia — P-0009/T-02 (Playbook §8.14, §8.15.7, §8.18.10): a conferência
 * determinística do post do produtor, antes de gravar, no ensaio e na
 * publicação. Sem juiz de IA. Devolve o que BLOQUEIA (não sai), o que pede
 * para REMONTAR (1 reescrita, com o motivo) e o que só MARCA. PURO.
 *
 * Nesta etapa (Threads em texto), as classes que se aplicam: a) aviso
 * comercial e Notícia com noticia_ligada = false; proibidos da §8.8 (RB47,
 * RB48, RB49, RB52); a ordem e o limite do Threads (RB45, LG08, §3.1).
 */
import { numeroNaFonte, numerosDoTexto } from "./conferir-fonte.js";
import {
  FECHO_PREFIXO,
  honestidadeDemo,
  LIMITE_THREADS,
  PUBLI_1A_LINHA,
  RESPOSTA_PREFIXO,
} from "./legenda.js";
import { LINHA_FINAL_DA_MARCA } from "../media/tweet-reel-caption.js";
import { detectHardSlopInText } from "../generation/anti-slop-guard.js";
import { FONTES_DA_FERRAMENTA, ehFerramentaDoDono, fonteDaFerramenta } from "./pautas.js";
import { linhaDaFerramenta, mesmoPlano, planoEhGratis, type RegraDaFerramenta } from "./ferramentas.js";
import type { CartaoDoPlano, Recorte } from "../media/page-capture.js";
import { ganchoSemEspecificidade, viciosDeIA } from "./vicios-ia.js";
import { conferirCobranca, itemEhAviso, precosSemMoeda, termosSemLastro } from "./cartao-do-plano.js";
import {
  conferirGlossario,
  conferirRestricaoDoLimite,
  fechoGenerico,
  limiteRepeteACapa,
  recursoViraLimite,
  limiteForaDasCapturas,
  textoDasCapturas,
  LIMITE_NAO_INFORMADO,
  precoZero,
  type RestricaoDaPauta,
} from "./conferencia-sentido.js";

export interface ResultadoConferencia {
  bloqueia: string[];
  remonta: string[];
  marca: string[];
}

/** RB48 — sensacionalismo e promessa (ID §2 e §13; GA4). */
export const SENSACIONALISMO: Array<[string, RegExp]> = [
  ["acabar-com-tudo", /vai acabar com tudo|mudar tudo para sempre|ningu[eé]m (te )?conta|segredo/i],
  ["dinheiro-facil", /dinheiro f[aá]cil|ganhe dinheiro|renda extra|fique rico/i],
  // volta 1 do Revisor, item 3: o fecho sem exagero ("garante", "assegura"...)
  [
    "promessa",
    /\bgarant(?:e|em|ido|ida|idos|idas|ia|imos|ir|indo)\b|\bassegur\w*|\bcom certeza\b|\bsem erro\b|\bnunca mais\b|\bsem limites?\b|100% (gr[aá]tis|garantido)|sem esfor[çc]o/i,
  ],
  ["testei-usei", /\b(testei|usei|gravei)\b(?<!n[aã]o testei)|na minha experi[eê]ncia/i],
];

/** RB52 — troca o travessão por vírgula (o post segue, marcado). */
export function semTravessao(texto: string): string {
  return texto.replace(/\s*[—–]\s*/g, ", ");
}

/**
 * Volta 1 do Revisor, item 2: o NOME do plano que o texto cita tem de estar na
 * página oficial lida no dia. "plano grátis/gratuito" só passa se a página
 * mostrar um plano grátis com esse nome ("Free plan", "Free tier", "Free $0",
 * "plano gratuito"); um plano com nome ("plano Starter") só passa se o nome
 * estiver na página. Devolve os nomes que faltam. PURO.
 */
// sem a flag i: com ela, o [A-Z] pegaria qualquer palavra depois de "plano"
const PLANO_RE = /\b[Pp]lanos?\s+([Gg]r[aá]tis|[Gg]ratuitos?|[Ff]ree|[A-Z][A-Za-z0-9+-]+)/g;
const GENERICOS = new Set(["pago", "pagos", "anual", "mensal", "certo", "inicial", "básico"]);
const PAGINA_TEM_PLANO_GRATIS =
  /\bfree\s+(?:plan|tier|forever)\b|\bfree\s*\$\s*0\b|\bplano\s+(?:gr[aá]tis|gratuito)\b/i;

export function planosForaDaPagina(texto: string, textoDaPagina: string): string[] {
  const pagina = textoDaPagina.replace(/\s+/g, " ");
  const faltando: string[] = [];
  for (const m of texto.matchAll(PLANO_RE)) {
    const nome = m[1];
    if (GENERICOS.has(nome.toLowerCase())) continue;
    if (/^(gr[aá]tis|gratuitos?|free)$/i.test(nome)) {
      if (!PAGINA_TEM_PLANO_GRATIS.test(pagina)) faltando.push(`plano ${nome}`);
      continue;
    }
    const re = new RegExp(`(^|[^A-Za-z0-9])${nome.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^A-Za-z0-9]|$)`, "i");
    if (!re.test(pagina)) faltando.push(`plano ${nome}`);
  }
  return [...new Set(faltando)];
}

/** Os nomes de cada ferramenta do mapa, como aparecem no texto. */
const NOMES_DA_FERRAMENTA: Record<string, RegExp> = {
  "google flow": /\bflow\b/i,
  runway: /\brunway\b/i,
  elevenlabs: /\beleven\s?labs\b/i,
  opusclip: /\bopus\s?clip\b/i,
  submagic: /\bsubmagic\b/i,
  "nano banana pro": /\bnano\s+banana\b/i,
  edits: /\bedits\b/i,
};

/**
 * T-03, pedido do dono (06/12): milhar escrito "10 mil", nunca "10k" nem
 * "10.000"/"10,000". Devolve os trechos fora da regra. URL não conta. PURO.
 */
export function milharForaDaRegra(texto: string): string[] {
  const semUrl = texto.replace(/https?:\/\/\S+/gi, " ");
  const out: string[] = [];
  for (const m of semUrl.matchAll(/\b\d+(?:[.,]\d+)?\s?[kK]\b/g)) {
    // "2K", "4K", "8K" é resolução de vídeo, não milhar (ensaio de 06/12, Submagic)
    if (/^[2468]K$/.test(m[0])) continue;
    out.push(m[0]);
  }
  for (const m of semUrl.matchAll(/\b\d{1,3}(?:[.,]000)+\b/g)) out.push(m[0]);
  for (const m of semUrl.matchAll(/\b\d{4,}\b/g)) {
    if (Number(m[0]) % 1000 === 0) out.push(m[0]);
  }
  return [...new Set(out)];
}

/**
 * T-03, caso fraco do BP-07 ("é liberado para quem tem assinatura na página
 * oficial?"): a pergunta não pode ser o corpo inteiro. Antes dela, uma frase
 * com o fato da página; ou, na própria pergunta, um número. PURO.
 */
export function perguntaSemFato(corpo: string): boolean {
  const t = corpo.trim();
  const antes = t.replace(/[^.!?:]*\?$/, "").trim();
  if (/[.!:]$/.test(antes) && antes.length >= 15) return false;
  return !/\d/.test(t);
}

/** Outras ferramentas citadas no texto, além da do post (item 5). PURO. */
export function outrasFerramentas(texto: string, ferramenta: string | null): string[] {
  const minha = (ferramenta ?? "").trim().toLowerCase();
  return Object.entries(NOMES_DA_FERRAMENTA)
    .filter(([nome, re]) => nome !== minha && re.test(texto))
    .map(([nome]) => nome);
}

/**
 * P-0009/T-04, etapa 2 (§8.18.8, §8.18.10): a conferência do TEXTO do
 * carrossel Demo (a da imagem é a `conferirImagem`). `textoIA` são os textos
 * que a IA escreveu (gancho, títulos, textos, limite, fecho, 1ª linha da
 * legenda); `trechos` são os recortes pedidos, que têm de estar na página.
 * Mesmas classes do Threads: RB47 bloqueia (troca de pauta); o resto remonta
 * 1 vez. PURO.
 */
export function conferirTextoCarrossel(input: {
  textoIA: string;
  trechos: readonly string[];
  legenda: string;
  urlFonte: string;
  textoDaPagina: string;
  ferramenta: string | null;
  linha: string;
  noticiaLigada: boolean;
  commercial?: string | null;
  cta: string;
  ctaDoSlide: string;
  trechoNaPagina: (trecho: string, pagina: string) => boolean;
  /** [título, trecho] de cada L3 (o título não pode ser a cópia do trecho) */
  titulosETrechos?: ReadonlyArray<readonly [string, string]>;
  /** os títulos dos L3 (precisam de conteúdo depois do "No <plano>:") */
  titulos?: readonly string[];
  /** as frases que abrem cada campo (devem começar com maiúscula) */
  frases?: readonly string[];
  /** os números do gancho têm de estar no trecho da capa (a prova do resultado) */
  gancho?: string;
  /** volta 4: as linhas do gancho como saem na capa (cada uma até 22 caracteres) */
  ganchoLinhas?: readonly string[];
  capaTrecho?: string;
  /** volta 3: o texto do slide do limite e o trecho da página que o prova */
  limite?: string;
  limiteTrecho?: string;
  /** volta 3: os cartões de plano da página e a regra da ferramenta (a cobrança de cada preço) */
  cartoes?: readonly CartaoDoPlano[];
  regra?: RegraDaFerramenta;
  /** T-05: a restrição que a pauta promete (BP-05: sem uso comercial) */
  restricao?: RestricaoDaPauta | null;
  /** T-05: o fecho (L6 e legenda), conferido contra o fecho genérico */
  fecho?: string;
}): ResultadoConferencia {
  const r: ResultadoConferencia = { bloqueia: [], remonta: [], marca: [] };
  const t = input.textoIA;
  if (input.linha === "noticia" && !input.noticiaLigada) r.bloqueia.push("RB11: linha Notícia desligada");
  if (input.commercial && input.commercial !== "nenhum" && !input.legenda.startsWith(PUBLI_1A_LINHA)) {
    r.bloqueia.push("RB32: post comercial sem a 1ª linha #publi");
  }
  if (!input.textoDaPagina.trim()) r.bloqueia.push("RB26: sem página oficial lida no dia");
  const fonte = numeroNaFonte(t, input.textoDaPagina);
  if (!fonte.ok) r.bloqueia.push(`RB47: número fora da página oficial (${fonte.faltando.join(", ")})`);
  const ferramenta = input.ferramenta;
  if (ferramenta && FONTES_DA_FERRAMENTA[ferramenta.trim().toLowerCase()] && !fonteDaFerramenta(input.urlFonte, ferramenta)) {
    r.bloqueia.push(`RB31: a página oficial não é da ferramenta do post (${ferramenta})`);
  }
  const fora = input.trechos.filter((tr) => !input.trechoNaPagina(tr, input.textoDaPagina));
  // cada slide prova uma coisa: o trecho não se repete (nem o da capa num L3)
  const vistos = new Set<string>();
  for (const tr of input.trechos) {
    const k = tr.trim().toLowerCase();
    if (vistos.has(k)) r.remonta.push(`o trecho "${tr}" se repete; cada L3 mostra um item diferente da capa e dos outros`);
    vistos.add(k);
  }
  if (fora.length) r.remonta.push(`F01: trecho que não está na página, letra por letra (${fora.map((f) => `"${f}"`).join(", ")}); copie o trecho exato`);
  // §8.13.3: a capa prova o resultado do gancho (o número do gancho está no recorte da capa)
  if (input.gancho && input.capaTrecho !== undefined) {
    const prova = numeroNaFonte(input.gancho, input.capaTrecho);
    if (!prova.ok) r.remonta.push(`§8.13.3: o trecho da capa não mostra o número do gancho (${prova.faltando.join(", ")}); escolha um capa_trecho com esse número`);
  }
  const planos = planosForaDaPagina(t, input.textoDaPagina);
  if (planos.length) r.remonta.push(`RB47: nome de plano fora da página oficial (${planos.join(", ")}); escreva "o uso grátis" ou o nome como está na página`);
  if (ferramenta) {
    const outras = outrasFerramentas(t, ferramenta);
    if (outras.length) r.remonta.push(`RB04: cita outra ferramenta (${outras.join(", ")}); cite só ${ferramenta}, a da página`);
  }
  if (/n[aã]o testei/i.test(t)) r.remonta.push("LG03: a frase de honestidade é do motor; a IA não escreve \"não testei\"");
  for (const [nome, re] of SENSACIONALISMO) {
    if (re.test(t)) r.remonta.push(`RB48: ${nome}`);
  }
  for (const v of detectHardSlopInText(t)) r.remonta.push(`RB48: ${v}`);
  if (/[—–]/.test(t)) r.marca.push("RB52: travessão trocado por vírgula");
  const milhar = milharForaDaRegra(t);
  if (milhar.length) r.remonta.push(`número com milhar fora da regra (${milhar.join(", ")}); escreva "10 mil", nunca "10k" nem "10.000"`);
  if (/\b[Cc]omenta\s+[A-ZÁÉÍÓÚÂÊÔÃÕÇ]{3,}/.test(t + "\n" + input.legenda)) r.remonta.push("§11.3.1: convite com a trava fechada");
  // a legenda (§5, LG03, LG06, LG07)
  const leg = input.legenda;
  if (!leg.includes(input.urlFonte)) r.bloqueia.push("LG03: a legenda sem a URL da página oficial");
  if (!leg.split("\n\n").includes(honestidadeDemo(ferramenta))) r.bloqueia.push("LG03: a legenda sem a frase de honestidade da ferramenta");
  if (!leg.includes(FECHO_PREFIXO)) r.bloqueia.push("§2.6: a legenda sem o fecho");
  if (!leg.trimEnd().endsWith(LINHA_FINAL_DA_MARCA)) r.bloqueia.push("§5.3: a última linha não é a da marca");
  if (input.cta !== input.ctaDoSlide || !leg.includes(input.cta)) r.bloqueia.push("LG07: o CTA da legenda não é o do slide final");
  if (leg.length > 2200) r.remonta.push(`legenda com ${leg.length} caracteres (teto do Instagram, 2.200)`);
  // ID §2: número em algarismo; frase normal (maiúscula no começo e no nome da ferramenta)
  const extenso = numerosPorExtenso(t);
  if (extenso.length) r.remonta.push(`número por extenso (${extenso.join(", ")}); escreva em algarismo, como a página`);
  if (input.frases) {
    const minusc = input.frases.filter((f) => /^[a-záéíóúâêôãõç]/.test(f.trim()));
    if (minusc.length) r.remonta.push(`frase começando com minúscula (${minusc.map((f) => `"${f.slice(0, 30)}"`).join(", ")}); frase normal, com maiúscula no começo`);
  }
  // volta 2 do Revisor: o gancho diz um fato que existe, com as palavras certas
  const g = input.gancho ?? "";
  if (/\b(transform\w*|vir[ae]\w*|convert\w*)\b[^.?!]*\bem \d[\d.,]*\s*(mil\s+)?cr[eé]ditos/i.test(g)) {
    r.remonta.push("gancho: o vídeo não vira crédito; diga o fato da página (ex.: '60 créditos por mês no grátis')");
  }
  if (/\b(sem|com|para|de) comercial\b/i.test(t)) r.remonta.push("escreva 'uso comercial', nunca 'comercial' sozinho");
  for (const f of input.titulos ?? []) {
    if (/^no [^:]+:\s*$/i.test(f.trim()) || f.replace(/^no [^:]+:/i, "").trim().split(/\s+/).filter(Boolean).length < 1) {
      r.remonta.push(`título sem conteúdo ("${f}"); depois do plano, diga o item`);
    }
  }
  // skills do cofre (anti-ia, headlines, ganchos): o que é verificável por código
  const vicios = viciosDeIA(t.split("\n").filter(Boolean));
  r.remonta.push(...vicios.remonta);
  r.marca.push(...vicios.marca);
  if (input.gancho && input.capaTrecho !== undefined && ganchoSemEspecificidade(input.gancho, input.capaTrecho)) {
    r.remonta.push("gancho sem número: o trecho da capa tem número, e o gancho tem de dizer (especificidade)");
  }
  // volta 2: a 2ª resposta do Gemini veio sem acento ("pagina", "creditos")
  const semAcento = palavrasSemAcento(t);
  if (semAcento.length) r.remonta.push(`texto sem acento (${semAcento.join(", ")}); escreva com os acentos do português`);
  // o título do L3 é em português, não a cópia do trecho em inglês
  for (const [titulo, trecho] of input.titulosETrechos ?? []) {
    if (titulo.trim().toLowerCase() === trecho.trim().toLowerCase()) r.remonta.push(`título igual ao trecho ("${titulo}"); escreva o título em português`);
  }
  // volta 3, item 1: o preço de cada plano com a condição de cobrança do CARTÃO daquele plano
  if (input.regra && input.cartoes) {
    const cob = conferirCobranca(t, input.cartoes, input.regra);
    r.remonta.push(...cob.remonta);
    if (cob.semCartao.length) r.marca.push(`cobrança não conferida: a página não tem cartão de plano (${cob.semCartao.join(", ")})`);
    // 3ª rodada da volta 3 ("o plano Pro custa 79 por mês"): o preço diz a moeda
    const semMoeda = precosSemMoeda(t);
    if (semMoeda.length) r.remonta.push(`preço sem a moeda (${semMoeda.join(", ")}); escreva '79 reais' ou '9 dólares', como o cartão do plano`);
  }
  // 3ª rodada da volta 3 (gancho "120 créditos / / por mês"): a barra da página não vai para o texto
  if (input.gancho && /(^|\s)\/(\s|$)/.test(input.gancho)) r.remonta.push("gancho com barra ('/'); escreva 'por mês', sem a barra da página");
  // volta 4 (BP-04, "OpusClip dá 60 créditos" com 23): a linha longa só aparecia
  // na conferência da imagem ("não cabe na caixa"), sem dizer qual linha nem o teto
  for (const l of input.ganchoLinhas ?? []) {
    if (l.trim().length > 22) r.remonta.push(`gancho: a linha "${l.trim()}" tem ${l.trim().length} caracteres (até 22 por linha); quebre em outra linha ou encurte`);
  }
  // volta 3, item 3: o limite é o que a página mostra, com o trecho dela e as palavras certas
  if (input.limiteTrecho !== undefined) {
    const lt = input.limiteTrecho.trim();
    // P-0009 (09/12): "a página não informa o limite" não tem trecho a copiar
    if (!lt && !LIMITE_NAO_INFORMADO.test(input.limite ?? "")) r.remonta.push("limite sem 'limite_trecho': copie da página, letra por letra, o texto do limite que ela mostra; se a página não mostra limite, diga que ela não informa o limite");
    else if (!input.trechoNaPagina(lt, input.textoDaPagina)) r.remonta.push(`F01: o limite_trecho "${lt}" não está na página, letra por letra; copie o texto exato do limite`);
    else if (input.limite) {
      // o limite diz o número que o trecho mostra (pode citar outros da página, mas não sem o do trecho)
      // volta 4 (BP-05, "10k credits per month" e o limite com "10 mil"): o
      // milhar da página ("10k") vale 10 mil, como o motor escreve no texto
      const doTrecho = numerosDoTexto(lt.replace(/\b(\d+)\s?[kK]\b/g, (m: string, n: string) => (/^[2468]K$/.test(m) ? m : `${n} mil`)));
      const doLimite = numerosDoTexto(input.limite);
      if (doTrecho.length && !doTrecho.some((n) => doLimite.includes(n))) {
        r.remonta.push(`o limite não diz o número do limite_trecho ("${lt}"); o limite diz o que o trecho mostra`);
      }
      // 4ª rodada ("o plano Starter tem duração máxima de 5 minutos", mas o
      // trecho está no cartão do Pro): o plano citado no limite é o do cartão do trecho
      const norm = (s: string) => s.replace(/\s+/g, " ").toLowerCase();
      const dono = (input.cartoes ?? []).filter((c) => norm(c.texto).includes(norm(lt)));
      if (input.regra && dono.length === 1) {
        const citados = input.regra.planos.filter((p) => !planoEhGratis(p, input.regra!) && new RegExp(`(^|[^A-Za-z])${p}([^A-Za-z]|$)`).test(input.limite!));
        const errados = citados.filter((p) => !mesmoPlano(p, dono[0].plano, input.regra!));
        if (errados.length) r.remonta.push(`o limite cita o plano ${errados.join(", ")}, mas o limite_trecho está no cartão do ${dono[0].plano}`);
      }
    }
  }
  if (input.limite) {
    const sem = termosSemLastro(input.limite, input.textoDaPagina);
    if (sem.length) r.remonta.push(`limite com termo que a página não usa (${sem.join(", ")}); diga só o limite que a página mostra, com as palavras dela`);
  }
  // T-05 (volta 4 do Revisor): os 4 ajustes de sentido, como regra
  if (input.limite !== undefined && input.limiteTrecho !== undefined) {
    if (input.capaTrecho && limiteRepeteACapa(input.limiteTrecho, input.capaTrecho)) {
      r.remonta.push(`o limite repete o trecho da capa ("${input.limiteTrecho.trim()}"): o que o grátis dá não é limite; diga uma restrição que a página mostra`);
    }
    // P-0009 (09/12, Revisor IA no carrossel do Submagic): recurso não vira limite
    const recurso = recursoViraLimite({ limite: input.limite, limiteTrecho: input.limiteTrecho, textoDaPagina: input.textoDaPagina });
    if (recurso) r.remonta.push(recurso);
    // P-0009 (09/12, 2ª volta): o slide n−1 só cita o que as capturas do carrossel mostram
    const visivel = textoDasCapturas([...input.trechos, input.capaTrecho ?? ""], input.cartoes ?? []);
    r.remonta.push(...limiteForaDasCapturas({ limite: input.limite, visivel, planos: input.regra?.planos ?? [] }));
    const rest = conferirRestricaoDoLimite({ restricao: input.restricao, limite: input.limite, limiteTrecho: input.limiteTrecho, textoDaPagina: input.textoDaPagina });
    r.remonta.push(...rest.remonta);
    r.marca.push(...rest.marca);
  }
  r.remonta.push(...conferirGlossario((input.titulosETrechos ?? []).map(([titulo, trecho]) => ({ titulo, trecho, texto: "" })), t));
  const zero = precoZero(t);
  if (zero.length) r.remonta.push(`preço zero do uso grátis (${zero.map((z) => `"${z}"`).join(", ")}); o grátis não tem preço: diga o que ele dá`);
  if (input.fecho !== undefined) {
    const gen = fechoGenerico(input.fecho);
    if (gen.length) r.remonta.push(`fecho genérico (${gen.join(", ")}); diga uma ação concreta com o que a página mostra ('dá para ...')`);
  }
  const repetidas = palavrasRepetidas(t);
  if (repetidas.length) r.remonta.push(`palavra repetida na mesma frase (${repetidas.join(", ")}); reescreva sem repetir`);
  if (ferramenta) {
    const re = new RegExp(ferramenta.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s*"), "gi");
    const erradas = [...t.matchAll(re)].map((m) => m[0]).filter((m) => m !== ferramenta);
    if (erradas.length) r.remonta.push(`o nome da ferramenta escrito diferente (${[...new Set(erradas)].join(", ")}); escreva "${ferramenta}"`);
  }
  return r;
}

const EXTENSO =
  /\b(?:duas|dois|tr[eê]s|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|treze|quatorze|catorze|quinze|dezesseis|dezessete|dezoito|dezenove|vinte|trinta|quarenta|cinquenta|sessenta|setenta|oitenta|noventa|cem|cento|duzent[oa]s|trezent[oa]s|quinhent[oa]s)\b/gi;

/**
 * Volta 2 do Revisor ("exatamente quantas palavras exatas"): duas palavras
 * com a mesma raiz (4 letras, palavras de 6 letras ou mais) a até 4 palavras
 * uma da outra ("exatamente ... exatos"). PURO.
 */
export function palavrasRepetidas(texto: string): string[] {
  const out = new Set<string>();
  for (const frase of texto.split(/[.!?\n]+/)) {
    const ws = frase.toLowerCase().match(/[a-záéíóúâêôãõç]{5,}/g) ?? [];
    for (let i = 0; i < ws.length; i++) {
      for (let j = i + 1; j <= i + 4 && j < ws.length; j++) {
        // mesma raiz, palavras diferentes ("exatamente ... exatas"); a mesma palavra repetida não conta
        if (ws[i] !== ws[j] && ws[i].length >= 6 && ws[j].length >= 6 && ws[i].slice(0, 4) === ws[j].slice(0, 4)) out.add(`${ws[i]} ... ${ws[j]}`);
      }
    }
  }
  return [...out];
}

/**
 * Volta 2 do Revisor: a conferência lê o CONTEXTO de cada recorte (a linha
 * da tabela, o plano), não só o número na página. PURO.
 *   - página de vários produtos (`nomeNaLinha`): todo recorte tem de estar
 *     numa linha que diz o nome da ferramenta; o L3 fora dela é recusado (vira
 *     L1); a capa fora dela remonta;
 *   - a linha da ferramenta na tabela: se a coluna do uso grátis tem ✗, o
 *     texto tem de dizer que o grátis NÃO tem, e a capa tem de mostrar essa linha;
 *   - o plano de cada recorte: o item tem de ser do plano que o texto diz.
 */
export function conferirRecortesCarrossel(input: {
  gancho: string;
  textoIA: string;
  capaTrecho: string;
  capacidades: ReadonlyArray<{ trecho: string; plano: string; titulo: string }>;
  recortes: ReadonlyMap<string, Recorte>;
  tabelas: readonly string[][][];
  regra: RegraDaFerramenta;
  /** volta 3: os cartões de plano (com os itens de aviso) */
  cartoes?: readonly CartaoDoPlano[];
}): ResultadoConferencia & { recusados: string[]; avisos: string[] } {
  const r = { bloqueia: [] as string[], remonta: [] as string[], marca: [] as string[], recusados: [] as string[], avisos: [] as string[] };
  // volta 3, item 2: item que a página marca como aviso ou limite não vira L3 de capacidade
  for (const c of input.capacidades) {
    const rec = input.recortes.get(c.trecho);
    if (!itemEhAviso(c.trecho, rec?.contexto?.aviso, input.cartoes ?? [])) continue;
    r.avisos.push(c.trecho);
    r.recusados.push(c.trecho);
    r.remonta.push(`o item "${c.trecho}" a página marca como aviso ou limite: vai no 'limite' (slide do limite), não em 'capacidades'`);
  }
  const nomes = input.regra.nomeNaLinha;
  const temNome = (rec: Recorte) => {
    const c = rec.contexto;
    const alvo = `${(c?.linha ?? []).join(" ")} ${c?.bloco ?? ""}`.toLowerCase();
    return (nomes ?? []).some((n) => alvo.includes(n.toLowerCase()));
  };
  const capa = input.recortes.get(input.capaTrecho);
  if (nomes && capa && !temNome(capa)) r.remonta.push(`a capa não está na linha de ${nomes.join(" ou ")} (é de outro produto da página)`);
  for (const c of input.capacidades) {
    const rec = input.recortes.get(c.trecho);
    if (!rec || r.avisos.includes(c.trecho)) continue;
    if (nomes && !temNome(rec)) {
      r.recusados.push(c.trecho);
      r.remonta.push(`o recorte "${c.trecho}" não é de ${nomes.join(" ou ")} (é de outro produto da página)`);
      continue;
    }
    const planoDoRecorte = rec.contexto?.plano ?? null;
    if (planoDoRecorte && c.plano && !mesmoPlano(planoDoRecorte, c.plano, input.regra)) {
      r.remonta.push(`o recorte "${c.trecho}" é do plano ${planoDoRecorte}, não do ${c.plano}; diga o plano certo no título`);
    }
    if (planoDoRecorte && !planoEhGratis(planoDoRecorte, input.regra)) r.marca.push(`L3 "${c.trecho}": plano ${planoDoRecorte}`);
  }
  if (capa?.contexto?.plano && !planoEhGratis(capa.contexto.plano, input.regra) && !input.gancho.toLowerCase().includes(capa.contexto.plano.toLowerCase())) {
    r.remonta.push(`a capa mostra o plano ${capa.contexto.plano}: o gancho tem de dizer de que plano é, ou a capa tem de ser do uso grátis`);
  }
  const lf = linhaDaFerramenta(input.tabelas, input.regra);
  if (lf && lf.gratis === "✗") {
    if (!/\b(n[aã]o|fora|s[oó] (n[oa]s? )?(planos? )?pagos?)\b/i.test(`${input.gancho}\n${input.textoIA}`)) {
      r.remonta.push(`a tabela mostra ✗ para "${lf.linha[0]}" no uso grátis: o texto tem de dizer que o grátis não tem`);
    }
    if (capa && !(capa.contexto?.linha?.[0] ?? "").toLowerCase().includes((lf.linha[0] ?? "").toLowerCase())) {
      r.remonta.push(`a capa tem de provar a linha "${lf.linha[0]}" da tabela (o capa_trecho é o texto dessa célula)`);
    }
  }
  return r;
}

const SEM_ACENTO =
  /(^|[^a-záéíóúâêôãõç])(pagina|paginas|credito|creditos|automatica|automaticas|automatico|automaticos|mes|video|videos|edicao|geracao|inteligencia|voce|nao|tambem|unico|unica|gratis|ate|ja|audio|audios|conteudo|conteudos|comecar|basico|basica|edicoes|pratica|rapido|rapida)(?![a-záéíóúâêôãõç])/gi;

/** Palavras comuns escritas sem o acento ("pagina", "creditos"). PURO. */
export function palavrasSemAcento(texto: string): string[] {
  return [...new Set([...texto.matchAll(SEM_ACENTO)].map((m) => m[2].toLowerCase()))];
}

/** ID §2 — número por extenso no texto ("sessenta créditos"). PURO. */
export function numerosPorExtenso(texto: string): string[] {
  return [...new Set([...texto.matchAll(EXTENSO)].map((m) => m[0].toLowerCase()))];
}

export function conferirThreadsDemo(input: {
  principal: string;
  resposta: string | null;
  corpo: string;
  urlFonte: string;
  textoDaPagina: string;
  linha: string;
  /** a ferramenta da pauta (frase de honestidade, fonte da mesma ferramenta) */
  ferramenta?: string | null;
  noticiaLigada: boolean;
  commercial?: string | null;
  /** textos dos posts anteriores da conta, para o quase-clone (RB49) */
  anteriores?: readonly string[];
  quaseClone?: (texto: string, anteriores: readonly string[]) => string | null;
  respostaPropria: boolean;
}): ResultadoConferencia {
  const r: ResultadoConferencia = { bloqueia: [], remonta: [], marca: [] };
  const p = input.principal;

  // a) Notícia com noticia_ligada = false (RB11).
  if (input.linha === "noticia" && !input.noticiaLigada) r.bloqueia.push("RB11: linha Notícia desligada");
  // a) aviso comercial (RB32 a RB37).
  if (input.commercial && input.commercial !== "nenhum" && !p.startsWith(PUBLI_1A_LINHA)) {
    r.bloqueia.push("RB32: post comercial sem a 1ª linha #publi");
  }
  // Proibidos: RB47 (número que não está na página).
  const fonte = numeroNaFonte(`${input.corpo}\n${input.resposta ?? ""}`, input.textoDaPagina);
  if (!fonte.ok) r.bloqueia.push(`RB47: número fora da página oficial (${fonte.faltando.join(", ")})`);
  if (!input.textoDaPagina.trim()) r.bloqueia.push("RB26: sem página oficial lida no dia");
  // Item 5: a página lida é da ferramenta do post (nunca a de outra).
  const ferramenta = input.ferramenta ?? null;
  if (ferramenta && FONTES_DA_FERRAMENTA[ferramenta.trim().toLowerCase()] && !fonteDaFerramenta(input.urlFonte, ferramenta)) {
    r.bloqueia.push(`RB31: a página oficial não é da ferramenta do post (${ferramenta})`);
  }
  const blocos = p.split("\n\n");
  const textoIA = [input.corpo, input.resposta ?? "", blocos.find((l) => l.startsWith(FECHO_PREFIXO)) ?? ""].join("\n");
  // Item 2: nome de plano fora da página.
  const planos = planosForaDaPagina(textoIA, input.textoDaPagina);
  if (planos.length) r.remonta.push(`RB47: nome de plano fora da página oficial (${planos.join(", ")}); escreva "o uso grátis" ou o nome como está na página`);
  // Item 5: uma ferramenta por post, a da página.
  if (ferramenta) {
    const outras = outrasFerramentas(textoIA, ferramenta);
    if (outras.length) r.remonta.push(`RB04: cita outra ferramenta (${outras.join(", ")}); cite só ${ferramenta}, a da página`);
  }
  // Decisão 6: no Flow, nada de "não testei" (o dono usa) nem "usei" (sem saída real).
  if (ehFerramentaDoDono(ferramenta) && /n[aã]o testei/i.test(textoIA)) {
    r.remonta.push("decisão 6: no Google Flow, sem \"não testei\"");
  }
  // RB48 — reescreve 1 vez.
  for (const [nome, re] of SENSACIONALISMO) {
    const alvo = nome === "testei-usei" ? p.replace(/n[aã]o testei/gi, "") : p;
    if (re.test(alvo)) r.remonta.push(`RB48: ${nome}`);
  }
  for (const v of detectHardSlopInText(p.replace(input.urlFonte, "a fonte"))) r.remonta.push(`RB48: ${v}`);
  // RB49 — quase-clone de post anterior.
  if (input.quaseClone && input.anteriores?.length) {
    const c = input.quaseClone(input.corpo, input.anteriores);
    if (c) r.bloqueia.push("RB49: quase-clone de post anterior");
  }
  // RB52 — travessão: troca e segue (marca).
  if (/[—–]/.test(p)) r.marca.push("RB52: travessão trocado por vírgula");
  // §3.1 e RB45 — o corpo do Threads.
  if (input.corpo.trim().length >= 200) r.remonta.push("§3.1: corpo com 200 caracteres ou mais");
  if (!input.corpo.trim().endsWith("?")) r.remonta.push("RB45: corpo não termina em pergunta");
  else if (perguntaSemFato(input.corpo)) {
    r.remonta.push("RB45: o corpo é só uma pergunta; antes dela, diga o fato concreto da página (número, limite ou o que a ferramenta faz)");
  }
  // skills do cofre (anti-ia): o que é verificável por código, no que a IA escreveu
  const viciosT = viciosDeIA([input.corpo, input.resposta ?? "", blocos.find((l) => l.startsWith(FECHO_PREFIXO)) ?? ""].filter(Boolean));
  r.remonta.push(...viciosT.remonta);
  r.marca.push(...viciosT.marca);
  const milhar = milharForaDaRegra(textoIA);
  if (milhar.length) r.remonta.push(`número com milhar fora da regra (${milhar.join(", ")}); escreva "10 mil", nunca "10k" nem "10.000"`);
  if (/\b[Cc]omenta\s+[A-ZÁÉÍÓÚÂÊÔÃÕÇ]{3,}/.test(p)) r.remonta.push("§11.3.1: convite com a trava fechada");
  // LG08 — a ordem e a última linha; o limite de 500.
  if (!p.includes(`Página oficial: ${input.urlFonte}`)) r.bloqueia.push("RB31: sem a URL da página oficial");
  if (!blocos.includes(honestidadeDemo(ferramenta))) r.bloqueia.push("LG03: sem a frase de honestidade da ferramenta");
  if (!p.trimEnd().endsWith(LINHA_FINAL_DA_MARCA)) r.bloqueia.push("§5.3: a última linha não é a da marca");
  if (input.respostaPropria) {
    if (!input.resposta?.startsWith(RESPOSTA_PREFIXO)) r.bloqueia.push("RB45: resposta própria sem o fecho");
  } else if (!p.includes(FECHO_PREFIXO)) {
    r.bloqueia.push("§2.6: sem o fecho no texto principal");
  }
  if (p.length > LIMITE_THREADS) r.remonta.push(`LG08: ${p.length} caracteres (teto ${LIMITE_THREADS})`);
  return r;
}
