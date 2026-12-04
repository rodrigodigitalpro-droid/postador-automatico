/**
 * brand-reply-templates — P-0008/T-05: os textos do social selling montados
 * pelo MOTOR, sem IA, a R$ 0 (RB77, RB102; Playbook de @inteligenciafelix
 * §11.2.5, §11.2.6, §11.3.3, §11.3.4, §11.3.5).
 *
 * Cada modelo tem um id estável (gravado em `template_id`) e só é elegível se
 * TODOS os seus campos `{...}` existem no post (RB76: sem o dado no post, não
 * responde). A conferência da RB103 (proibidos da §11.2.4, trava anti-slop,
 * repetição) roda antes de qualquer envio.
 *
 * PURO e testável.
 */
import { detectHardSlopInText } from "../generation/anti-slop-guard.js";
import type { Intencao } from "./brand-intent.js";

export interface Modelo {
  id: string;
  texto: string;
}

// ── §11.2.5 — respostas a comentários ─────────────────────────────────────

const RESPOSTAS: Record<"custo" | "ferramenta" | "ferramenta_afiliado" | "ia" | "teste" | "area", Modelo[]> = {
  custo: [
    { id: "custo-1", texto: "{ferramenta}: {custo}, pela página oficial ({fonte_dominio}). Fonte na legenda." },
    { id: "custo-2", texto: "Pela página oficial, {custo}. Preço muda: confere no link da legenda antes de assinar." },
    { id: "custo-3", texto: "{custo}, segundo {fonte_dominio}, lido em {captura_data}." },
    { id: "custo-4", texto: "O que a página oficial mostra hoje: {custo}. A fonte está na legenda." },
    { id: "custo-5", texto: "{ferramenta} cobra {custo}, pelo site oficial. Vale conferir no dia, preço muda." },
    { id: "custo-6", texto: "Hoje é {custo} ({fonte_dominio}). O link da fonte está escrito na legenda." },
  ],
  ferramenta: [
    { id: "ferramenta-1", texto: "É a {ferramenta}. O link está escrito na legenda." },
    { id: "ferramenta-2", texto: "{ferramenta}. Endereço completo na legenda." },
    { id: "ferramenta-3", texto: "A ferramenta do post é a {ferramenta}; o link está na legenda." },
    { id: "ferramenta-6", texto: "{ferramenta}. Está escrito na legenda, com a página oficial." },
  ],
  ferramenta_afiliado: [
    {
      id: "ferramenta-4",
      texto: "É a {ferramenta}. O link da legenda é de afiliado (#publi): se assinar por ele, o perfil ganha comissão.",
    },
    { id: "ferramenta-5", texto: "{ferramenta}, link na legenda. #publi: é link de afiliado." },
  ],
  ia: [
    { id: "ia-1", texto: "Sim. Os posts e esta resposta são feitos por robô. A foto é um avatar de IA do {dono_nome}." },
    { id: "ia-2", texto: "É IA, avisada. Quem monta e publica é um robô; a foto é avatar de IA." },
    { id: "ia-3", texto: "Robô, sim. Tudo aqui é feito com IA e vem com fonte." },
    { id: "ia-4", texto: "Quem responde é o robô do perfil. O {dono_nome} não grava: a foto é avatar de IA." },
    { id: "ia-5", texto: "Feito por IA. Avisado. Com fonte. Esta resposta também." },
    { id: "ia-6", texto: "Sim, robô. Nada aqui finge ser gravado." },
  ],
  teste: [
    { id: "teste-1", texto: "Não testei à mão. O post mostra o que a página oficial mostra." },
    { id: "teste-2", texto: "Não. É o que a página oficial da {ferramenta} diz, com a fonte na legenda." },
    { id: "teste-3", texto: "Teste à mão, não. A prova do post é a captura da página oficial." },
    { id: "teste-4", texto: "Não testei. Quando um post diz que usou, a saída real aparece na tela." },
    { id: "teste-5", texto: "Não testei à mão: é a página oficial, e a fonte está na legenda." },
    { id: "teste-6", texto: "Não. O post mostra a página oficial, não um teste meu." },
  ],
  area: [
    { id: "area-1", texto: "{area} anotada. Entra na lista de pautas; se virar post, sai com fonte." },
    { id: "area-2", texto: "Anotei {area}. A área mais pedida da semana vira pauta." },
    { id: "area-3", texto: "{area} entrou na contagem. As mais pedidas viram post, com fonte." },
    { id: "area-4", texto: "{area}: anotada. Sem data prometida; a mais comentada vira pauta." },
    { id: "area-5", texto: "Anotado: {area}. Se houver ferramenta de IA com fonte para ela, vira post." },
    { id: "area-6", texto: "Sua área foi anotada na lista de pautas. A mais pedida da semana vira post." },
  ],
};

// ── §11.3.5 — a resposta pública do funil DM ──────────────────────────────

export const RESPOSTA_PUBLICA_ENVIADA: Modelo[] = [
  { id: "pub-ok-1", texto: "Mandei no direct. Se não aparecer, pode estar em Solicitações de mensagem." },
  { id: "pub-ok-2", texto: "Foi para o seu direct. O mesmo link está na legenda." },
  { id: "pub-ok-3", texto: "Enviado no direct. Não achou? Pode ter caído em Solicitações." },
  { id: "pub-ok-4", texto: "Está no seu direct. Se preferir, a legenda tem o link." },
  { id: "pub-ok-5", texto: "Link enviado por direct. Também está escrito na legenda." },
  { id: "pub-ok-6", texto: "No direct agora. Quem não segue o perfil pode receber em Solicitações de mensagem." },
  { id: "pub-ok-7", texto: "Mandado. Se o direct não abrir, o link está na legenda." },
  { id: "pub-ok-8", texto: "Chegou no direct. A legenda tem o mesmo endereço." },
];

export const RESPOSTA_PUBLICA_FALHA: Modelo[] = [
  { id: "pub-falha-1", texto: "O direct não saiu desta vez. O link está escrito na legenda." },
  { id: "pub-falha-2", texto: "Não consegui mandar no direct. Pega o link direto na legenda." },
  { id: "pub-falha-3", texto: "O envio falhou. O mesmo link está aqui na legenda." },
];

// ── §11.3.3 — o convite (legenda) ─────────────────────────────────────────

export const CONVITES: Modelo[] = [
  { id: "convite-1", texto: "Comenta {PALAVRA} que o robô te manda {material} no direct. O link também está aqui: {link}" },
  { id: "convite-2", texto: "Quer {material}? Comenta {PALAVRA}: o robô manda no direct. Ou pega direto aqui: {link}" },
  {
    id: "convite-3",
    texto: "Comenta {PALAVRA} e o robô do perfil te manda {material} por direct. Mesmo link nesta legenda: {link}",
  },
];

/** A frase curta da tela, nos últimos 3 s (V63; RB86). */
export const CONVITE_TELA = "Comenta {PALAVRA}: o robô manda {material}.";

// ── §11.3.4 — a DM ────────────────────────────────────────────────────────

const PUBLI_1A_LINHA = "#publi · Ganho comissão se você assinar por este link.";
const AVISO_DM = "Mensagem automática do robô do @{perfil}.";

export const DM_SEM_AFILIADO: Modelo = {
  id: "dm-1",
  texto: [
    AVISO_DM,
    "Você comentou {PALAVRA} no post sobre {assunto}. Aqui está {material}:",
    "{link}",
    "{linha_de_verdade}",
    "Este direct é automático e não é lido em tempo real.",
  ].join("\n"),
};

export const DM_AFILIADO: Modelo[] = [
  {
    id: "dm-a1",
    texto: [
      PUBLI_1A_LINHA,
      AVISO_DM,
      "Você comentou {PALAVRA} no post sobre {assunto}. Aqui está {material}:",
      "{link}",
      "{linha_de_verdade}",
      "Este direct é automático e não é lido em tempo real.",
    ].join("\n"),
  },
  {
    id: "dm-a2",
    texto: [
      PUBLI_1A_LINHA,
      AVISO_DM,
      "O {material} do post sobre {assunto}, como você pediu com {PALAVRA}:",
      "{link}",
      "{linha_de_verdade}",
      "Ninguém lê este direct em tempo real: é só o envio automático.",
    ].join("\n"),
  },
  {
    id: "dm-a3",
    texto: [
      PUBLI_1A_LINHA,
      AVISO_DM,
      "{material}, do post sobre {assunto}:",
      "{link}",
      "{linha_de_verdade}",
      "O mesmo link está na legenda do post. Este direct é automático e não é lido em tempo real.",
    ].join("\n"),
  },
  {
    id: "dm-a4",
    texto: [
      PUBLI_1A_LINHA,
      AVISO_DM,
      "Você pediu {material} comentando {PALAVRA}. Está aqui:",
      "{link}",
      "{linha_de_verdade}",
      "Envio automático; este direct não é lido em tempo real.",
    ].join("\n"),
  },
];

// ── Preenchimento ─────────────────────────────────────────────────────────

export type Campos = Record<string, string | null | undefined>;

/** Preenche `{campo}`; null se algum campo do modelo falta ou é [INSERIR]. */
export function preencher(texto: string, campos: Campos): string | null {
  let faltou = false;
  const out = texto.replace(/\{([a-zA-Z_]+)\}/g, (_, k: string) => {
    const v = campos[k];
    if (typeof v !== "string" || !v.trim() || /\[INSERIR/i.test(v)) {
      faltou = true;
      return "";
    }
    return v.trim();
  });
  return faltou ? null : out;
}

/** Domínio da fonte, para "pela página oficial (<domínio>)". */
export function dominio(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

/** DD/MM/AAAA no fuso de Brasília. */
export function dataBr(d: Date | string | null | undefined): string | null {
  if (!d) return null;
  const dt = typeof d === "string" ? new Date(d) : d;
  if (Number.isNaN(dt.getTime())) return null;
  return dt.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
}

/** RB75 — o aviso fixo no fim de toda resposta pública. */
export function comAviso(texto: string, aviso: string): string {
  return `${texto.trim()}${aviso}`;
}

// ── RB103 — conferência do texto (§11.2.4) ────────────────────────────────

const PROIBIDOS: Array<[string, RegExp]> = [
  ["frase-pronta", /obrigad[oa] pelo carinho|que alegria ler isso|\ba gente\b/i],
  ["me-chama", /te chamei no direct|me chama (no direct|por aqui)|qualquer d[uú]vida,? me chama/i],
  ["link-na-bio-sozinho", /link na bio/i],
  ["testei-usei", /\b(testei|usei|gravei)\b|na minha experi[eê]ncia/i],
  ["promete-post", /vou fazer (um )?post|em breve (um )?post/i],
  ["promessa", /\b(segredo|vai acabar com tudo|dinheiro f[aá]cil|ganhe seguidores|garantid[oa])\b/i],
  ["pergunta-generica", /e voc[eê],? o que acha|conta aqui embaixo|comenta a[ií] embaixo/i],
  // "segue o perfil" como pedido; "quem não segue o perfil" (o modelo 6 da
  // §11.3.5, que só informa) não é convite para seguir.
  ["segue", /(?<!n[aã]o )\bsegue o perfil\b|\bsegue para receber\b|s[oó] para quem segue/i],
  ["especialista", /\bespecialista\b/i],
  ["emoji-generico", /📩|👉|🙏|❤️|🔥|🚀/u],
  ["travessao", /[—–]/],
];

/**
 * RB79/RB103 — confere o texto (sem o aviso). Devolve o motivo do 1º item que
 * falhou, ou null quando passa. `tipo` = resposta | resposta_publica | dm.
 * Na resposta pública, link e marcação de perfil também não podem (a URL fica
 * na legenda); na DM o link é a única ação, e o "testei/usei" vale igual.
 */
export function conferirTexto(
  texto: string,
  tipo: "resposta" | "resposta_publica" | "dm",
  opts: {
    palavraPermitida?: string | null;
    /**
     * Domínios e links que vêm do PRÓPRIO post (a fonte, o /r/ da DM): não
     * são "URL inventada" para a trava anti-slop.
     */
    permitidos?: ReadonlyArray<string | null | undefined>;
    /**
     * O texto é do MOTOR e fala da DM com a verdade (o convite com a trava
     * aberta, a DM, a resposta pública depois do envio ou da falha):
     * a trava DM_DELIVERY_RE da IA não vale aqui — é a mesma inversão de
     * honestidade do M-114 (a IA nunca promete; o motor diz porque é fato).
     */
    entregaReal?: boolean;
  } = {}
): string | null {
  for (const [motivo, re] of PROIBIDOS) {
    // "Não testei à mão" é a frase honesta da decisão 6, não um proibido.
    if (motivo === "testei-usei" && /n[aã]o testei/i.test(texto) && !/\b(usei|gravei)\b/i.test(texto)) continue;
    if (re.test(texto)) return motivo;
  }
  if (tipo !== "dm") {
    if (/https?:\/\/|www\./i.test(texto)) return "link-na-resposta";
    if (/(^|\s)@\w/.test(texto)) return "marcacao";
  }
  // Caixa alta só em "#publi" e na palavra do convite.
  const permitida = (opts.palavraPermitida ?? "").toUpperCase();
  const caixaAlta = texto.match(/\b[A-ZÁÉÍÓÚÂÊÔÃÕÇ]{4,}\b/g) ?? [];
  if (caixaAlta.some((w) => w !== permitida)) return "caixa-alta";
  let paraSlop = texto;
  for (const p of opts.permitidos ?? []) {
    if (p && p.trim()) paraSlop = paraSlop.split(p.trim()).join("a fonte");
  }
  const slop = detectHardSlopInText(paraSlop).filter(
    (v) => !(opts.entregaReal && v === "cta:entrega-dm-comentario")
  );
  if (slop.length > 0) return `anti-slop:${slop[0]}`;
  return null;
}

// ── RB78 — escolher sem repetir ───────────────────────────────────────────

const norm = (t: string) => t.trim().toLowerCase().replace(/\s+/g, " ");

/**
 * Sorteia entre os textos prontos o 1º que não repete nenhum dos `recentes`
 * (as últimas 20 respostas da conta e as do mesmo post, sem o aviso). Todos
 * repetem → null (a resposta pública se cala). `rng` injetável para teste.
 */
export function escolherSemRepetir<T extends { texto: string }>(
  candidatos: readonly T[],
  recentes: readonly string[],
  rng: () => number = Math.random
): T | null {
  const vistos = new Set(recentes.map(norm));
  const livres = candidatos.filter((c) => !vistos.has(norm(c.texto)));
  if (livres.length === 0) return null;
  return livres[Math.floor(rng() * livres.length) % livres.length];
}

/**
 * Monta os textos prontos (preenchidos) dos modelos elegíveis. Modelo com
 * campo faltando sai da lista (RB76).
 */
export function montar(modelos: readonly Modelo[], campos: Campos): Array<{ id: string; texto: string }> {
  const out: Array<{ id: string; texto: string }> = [];
  for (const m of modelos) {
    const t = preencher(m.texto, campos);
    if (t) out.push({ id: m.id, texto: t });
  }
  return out;
}

/** Os modelos de resposta de uma intenção, pelo post (afiliado, ferramenta). */
export function modelosDaIntencao(
  intencao: Intencao,
  post: { commercial?: string | null }
): readonly Modelo[] {
  switch (intencao) {
    case "custo":
      return RESPOSTAS.custo;
    case "ferramenta":
      return post.commercial === "afiliado" ? RESPOSTAS.ferramenta_afiliado : RESPOSTAS.ferramenta;
    case "ia":
      return RESPOSTAS.ia;
    case "teste":
      return RESPOSTAS.teste;
    case "area":
      return RESPOSTAS.area;
    default:
      return [];
  }
}
