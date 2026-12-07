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
import { numeroNaFonte } from "./conferir-fonte.js";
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

export interface ResultadoConferencia {
  bloqueia: string[];
  remonta: string[];
  marca: string[];
}

/** RB48 — sensacionalismo e promessa (ID §2 e §13; GA4). */
const SENSACIONALISMO: Array<[string, RegExp]> = [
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
  for (const m of semUrl.matchAll(/\b\d+(?:[.,]\d+)?\s?[kK]\b/g)) out.push(m[0]);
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
  /** as frases que abrem cada campo (devem começar com maiúscula) */
  frases?: readonly string[];
  /** os números do gancho têm de estar no trecho da capa (a prova do resultado) */
  gancho?: string;
  capaTrecho?: string;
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
  if (ferramenta) {
    const re = new RegExp(ferramenta.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s*"), "gi");
    const erradas = [...t.matchAll(re)].map((m) => m[0]).filter((m) => m !== ferramenta);
    if (erradas.length) r.remonta.push(`o nome da ferramenta escrito diferente (${[...new Set(erradas)].join(", ")}); escreva "${ferramenta}"`);
  }
  return r;
}

const EXTENSO =
  /\b(?:duas|dois|tr[eê]s|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|treze|quatorze|catorze|quinze|dezesseis|dezessete|dezoito|dezenove|vinte|trinta|quarenta|cinquenta|sessenta|setenta|oitenta|noventa|cem|cento|duzent[oa]s|trezent[oa]s|quinhent[oa]s)\b/gi;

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
