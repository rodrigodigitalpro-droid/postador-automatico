/**
 * brand-intent — P-0008/T-05, passo 4 (RB72 a RB74; Playbook de
 * @inteligenciafelix §11.2.1). Classifica a INTENÇÃO de um comentário por
 * palavras, sem IA e a custo zero, antes de o robô escrever qualquer coisa.
 *
 * Regras:
 *   - a mesma normalização do funil DM (sem acento, sem caixa, pontuação vira
 *     espaço — normalizeForMatch);
 *   - se o comentário cai numa lista de NÃO responder e numa de responder,
 *     vale a de não responder;
 *   - na dúvida, o silêncio é mais honesto que a resposta genérica: o que não
 *     casa com nada é `desconhecida` (não responde).
 *
 * PURO e testável.
 */
import { normalizeForMatch } from "./comment-dm.js";
import { isTrivialComment } from "./canned-reply.js";

export type Intencao =
  // não responde (RB73, RB74)
  | "silencio"
  | "reclamacao_dm"
  | "correcao"
  | "ao_dono"
  | "trivial"
  | "desconhecida"
  // responde (RB76, RB80; §11.2.5 e §11.2.6)
  | "custo"
  | "ferramenta"
  | "ia"
  | "teste"
  | "area";

/** Intenções que nunca levam resposta pública. */
export const INTENCOES_SEM_RESPOSTA: ReadonlySet<Intencao> = new Set([
  "silencio",
  "reclamacao_dm",
  "correcao",
  "ao_dono",
  "trivial",
  "desconhecida",
]);

/**
 * Listas da §11.2.1 (as de silêncio, reclamação e ao dono crescem com o que o
 * dono marcar no painel [HIPÓTESE]). Cada item é uma palavra ou expressão já
 * normalizada; casa como palavra inteira (ou sequência de palavras).
 */
const LISTAS: Array<[Intencao, string[]]> = [
  // Não responder primeiro (a de não responder vence).
  [
    "ao_dono",
    ["publi", "publis", "parceria", "parcerias", "quanto cobra", "quanto voce cobra", "midia kit", "mediakit", "media kit", "permuta"],
  ],
  ["reclamacao_dm", ["nao chegou", "nao recebi", "nao veio", "nada chegou", "cade o link", "cade a mensagem"]],
  ["correcao", ["errado", "errada", "mentira", "fake", "incorreto", "incorreta", "isso ta errado"]],
  [
    "silencio",
    [
      // ofensa e acusação (RB73 a)
      "golpe", "golpista", "fraude", "lixo", "idiota", "burro", "burra", "ridiculo", "merda", "porcaria",
      // pedido pessoal de ajuda ou de contato
      "me ajuda", "me ajude", "preciso de ajuda", "whatsapp", "zap", "telefone", "meu numero", "contato",
      "me chama", "chama no privado", "dm",
    ],
  ],
  // Temas de silêncio (RB73 a). No post "comenta a sua área" não valem: "sou
  // advogado" é uma área, não pergunta de direito.
  [
    "silencio",
    [
      "saude", "remedio", "remedios", "doenca", "medico", "advogado", "processo", "processar", "juridico",
      "investimento", "investir", "cripto", "bitcoin", "acoes", "politica", "partido", "eleicao",
      "governo", "presidente",
    ],
  ],
  // Responder.
  ["custo", ["quanto", "preco", "precos", "gratis", "gratuito", "pago", "paga", "custa", "custo", "plano", "planos", "valor"]],
  ["ia", ["e ia", "eh ia", "robo", "bot", "e real", "voce mesmo", "e voce", "quem responde", "inteligencia artificial"]],
  ["teste", ["testou", "testaste", "funciona", "funciona mesmo", "usou", "ja usou", "presta"]],
  ["ferramenta", ["qual", "nome", "onde", "link", "site", "app", "aplicativo", "ferramenta"]],
];

function casa(normalizado: string, termo: string): boolean {
  return ` ${normalizado} `.includes(` ${termo} `);
}

/** Extrai a área de um comentário (RB80; §11.2.6). null = sem área clara. */
export function extrairArea(texto: string): string | null {
  const n = normalizeForMatch(texto);
  if (!n) return null;
  const m = n.match(/\b(?:sou|trabalho com|faco|area de|trabalho na area de|atuo com)\s+(.+)$/);
  let area = m ? m[1] : null;
  if (!area) {
    const palavras = n.split(" ");
    // [HIPÓTESE §11.2.6] comentário de até 3 palavras vira a própria área.
    area = palavras.length <= 3 ? n : null;
  }
  if (!area) return null;
  // Corta o resto da frase ("nutricionista faz de nutricao" → "nutricionista").
  area = area.split(/\s+(?:faz|faca|e|mas|por|pfv|pf|porfavor|please)\s+/)[0].trim();
  const palavras = area.split(" ").filter((w) => !["um", "uma", "a", "o", "de", "da", "do"].includes(w));
  if (palavras.length === 0 || palavras.length > 3) return null;
  const limpa = palavras.join(" ");
  return limpa.charAt(0).toUpperCase() + limpa.slice(1);
}

/**
 * Classifica a intenção (RB72). `ctaTipo = comenta_area` liga a leitura de
 * área (RB80); fora desse post, um nome de área solto não é intenção.
 */
export function classificarIntencao(
  texto: string | null | undefined,
  ctx: { ctaTipo?: string | null } = {}
): Intencao {
  const bruto = (texto ?? "").trim();
  if (!bruto) return "trivial";
  const n = normalizeForMatch(bruto);
  for (const [intencao, termos] of LISTAS.slice(0, 4)) {
    if (termos.some((t) => casa(n, t))) return intencao;
  }
  // RB74 — só emoji ou elogio curto sem pergunta.
  if (!bruto.includes("?") && isTrivialComment(bruto)) return "trivial";
  if (ctx.ctaTipo === "comenta_area") {
    return extrairArea(bruto) ? "area" : "desconhecida";
  }
  for (const [intencao, termos] of LISTAS.slice(4)) {
    if (termos.some((t) => casa(n, t))) return intencao;
  }
  return "desconhecida";
}
