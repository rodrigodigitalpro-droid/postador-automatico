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
  HONESTIDADE_DEMO,
  LIMITE_THREADS,
  PUBLI_1A_LINHA,
  RESPOSTA_PREFIXO,
} from "./legenda.js";
import { LINHA_FINAL_DA_MARCA } from "../media/tweet-reel-caption.js";
import { detectHardSlopInText } from "../generation/anti-slop-guard.js";

export interface ResultadoConferencia {
  bloqueia: string[];
  remonta: string[];
  marca: string[];
}

/** RB48 — sensacionalismo e promessa (ID §2 e §13; GA4). */
const SENSACIONALISMO: Array<[string, RegExp]> = [
  ["acabar-com-tudo", /vai acabar com tudo|mudar tudo para sempre|ningu[eé]m (te )?conta|segredo/i],
  ["dinheiro-facil", /dinheiro f[aá]cil|ganhe dinheiro|renda extra|fique rico/i],
  ["promessa", /garantid[oa]|100% (gr[aá]tis|garantido)|sem esfor[çc]o/i],
  ["testei-usei", /\b(testei|usei|gravei)\b(?<!n[aã]o testei)|na minha experi[eê]ncia/i],
];

/** RB52 — troca o travessão por vírgula (o post segue, marcado). */
export function semTravessao(texto: string): string {
  return texto.replace(/\s*[—–]\s*/g, ", ");
}

export function conferirThreadsDemo(input: {
  principal: string;
  resposta: string | null;
  corpo: string;
  urlFonte: string;
  textoDaPagina: string;
  linha: string;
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
  if (/\b[Cc]omenta\s+[A-ZÁÉÍÓÚÂÊÔÃÕÇ]{3,}/.test(p)) r.remonta.push("§11.3.1: convite com a trava fechada");
  // LG08 — a ordem e a última linha; o limite de 500.
  if (!p.includes(`Página oficial: ${input.urlFonte}`)) r.bloqueia.push("RB31: sem a URL da página oficial");
  if (!p.includes(HONESTIDADE_DEMO)) r.bloqueia.push("LG03: sem a frase de honestidade");
  if (!p.trimEnd().endsWith(LINHA_FINAL_DA_MARCA)) r.bloqueia.push("§5.3: a última linha não é a da marca");
  if (input.respostaPropria) {
    if (!input.resposta?.startsWith(RESPOSTA_PREFIXO)) r.bloqueia.push("RB45: resposta própria sem o fecho");
  } else if (!p.includes(FECHO_PREFIXO)) {
    r.bloqueia.push("§2.6: sem o fecho no texto principal");
  }
  if (p.length > LIMITE_THREADS) r.remonta.push(`LG08: ${p.length} caracteres (teto ${LIMITE_THREADS})`);
  return r;
}
