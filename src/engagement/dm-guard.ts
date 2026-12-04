/**
 * dm-guard — P-0008/T-05, passo 5: a TRAVA do comentário→DM e as regras de
 * DESLIGAR SOZINHO (Playbook de @inteligenciafelix RB82, RB83, RB90, RB91 com
 * a decisão 26, RB93; §8.17.2 ponto 3).
 *
 * O robô pode desligar a chave; ligar de novo é sempre do dono. PURO.
 */
import type { SocialSellingConfig } from "./social-selling-config.js";

/** Link real: http(s) e sem o marcador [INSERIR]. */
export function linkReal(link: string | null | undefined): boolean {
  if (!link || /\[INSERIR/i.test(link)) return false;
  return /^https?:\/\//i.test(link.trim());
}

/**
 * RB82 — a trava: App Review lida como aprovada pelo robô, link real do
 * material e a chave ligada. Fechada ⇒ sem convite, sem dm_keyword.
 */
export function travaAberta(
  cfg: SocialSellingConfig,
  estado: { commentDmEnabled: boolean; link: string | null | undefined }
): boolean {
  return Boolean(cfg.commentDm.appReviewAprovadaEm) && linkReal(estado.link) && estado.commentDmEnabled;
}

/**
 * §8.17.2 ponto 3 — erro que DESLIGA a chave no mesmo ciclo (RB91):
 * 200/2018028 (sem papel no app = Standard Access), 1/99, 2534029 (negócio
 * bloqueado: conta como aviso da Meta) e, por segurança, qualquer 3, 10 ou 200
 * no envio que não seja 10/2534022. Não desligam (só `failed` do comentário):
 * 10/2534022 (janela fechada), 100/2534025 (comentário inválido) e 551.
 * Devolve o motivo legível ou null.
 */
export function motivoDesligarPorErro(code: number | null | undefined, sub: number | null | undefined): string | null {
  if (sub === 2534029) return `aviso da Meta: negócio bloqueado de enviar mensagens (${code ?? "?"}/2534029)`;
  if (code === 200 && sub === 2018028) return "erro de Standard Access: a DM só chega a quem tem papel no app (200/2018028)";
  if (code === 1 && sub === 99) return "erro desconhecido da Meta (1/99): pode ser falta de Advanced Access ou de verificação do negócio";
  if (code === 10 && sub === 2534022) return null;
  if (code === 3 || code === 10 || code === 200) {
    return `erro de permissão no envio da DM (${code}${sub ? `/${sub}` : ""})`;
  }
  return null;
}

/**
 * Decisão 26 (a) e (b) — a falha CONTA no limiar de 10%? Contam só as do
 * lado do app ou da conta: 3, 10 (menos 2534022), 200, 1/99 e erro sem código
 * conhecido. Não contam: 10/2534022, 100/2534025, 551 e o limite de chamadas.
 */
export function falhaContaNoLimiar(code: number | null | undefined, sub: number | null | undefined): boolean {
  if (code === null || code === undefined) return true;
  if (code === 10) return sub !== 2534022;
  if (code === 3 || code === 200) return true;
  if (code === 1) return sub === 99;
  return false;
}

export interface TentativaDoDia {
  status: string;
  metaCode: number | null;
  metaSubcode: number | null;
}

/**
 * RB91 + decisão 26 (c) — o limiar do dia. Com 10 ou mais DMs tentadas no
 * dia [HIPÓTESE], desliga se as falhas que contam forem ≥ `falhaPctDia`%.
 * Abaixo de 10, desliga com 3 falhas que contam SEGUIDAS (as últimas 3
 * tentativas) [HIPÓTESE]. `tentativas` em ordem cronológica (sent e failed;
 * enviando e incerto não contam).
 */
export function motivoDesligarPeloLimiar(tentativas: readonly TentativaDoDia[], falhaPctDia: number): string | null {
  const validas = tentativas.filter((t) => t.status === "sent" || t.status === "failed");
  const conta = (t: TentativaDoDia) => t.status === "failed" && falhaContaNoLimiar(t.metaCode, t.metaSubcode);
  if (validas.length >= 10) {
    const falhas = validas.filter(conta).length;
    const pct = (falhas / validas.length) * 100;
    return pct >= falhaPctDia
      ? `falha de envio em ${Math.round(pct)}% das DMs do dia (${falhas} de ${validas.length})`
      : null;
  }
  const ultimas = validas.slice(-3);
  if (ultimas.length === 3 && ultimas.every(conta)) return "3 falhas de envio seguidas que contam no limiar";
  return null;
}

/**
 * RB93 — post com link de afiliado só leva convite ou DM se o programa está
 * ativo no bloco da conta (`afiliados.<programa>.ativo`).
 */
export function programaLiberado(
  cfg: SocialSellingConfig,
  post: { commercial?: string | null; affiliateProgram?: string | null }
): boolean {
  if (post.commercial !== "afiliado") return true;
  const prog = (post.affiliateProgram ?? "").toLowerCase();
  return Boolean(prog && cfg.afiliados[prog]?.ativo);
}

/**
 * RB83 (3) — a DM confirma a entrega? Só com message_id, num post de
 * confirmação, a alguém que não é o próprio perfil nem está em
 * `contas_com_papel` (a leitura dos papéis pela API não liga o usuário do
 * Facebook ao do Instagram: §8.17.2 ponto 2).
 */
export function confirmaEntrega(input: {
  cfg: SocialSellingConfig;
  messageId: string | null;
  postDeConfirmacao: boolean;
  comentarista: string | null;
  proprioPerfil: string | null;
}): boolean {
  if (input.cfg.commentDm.entregaConfirmadaEm) return false;
  if (!input.messageId || !input.postDeConfirmacao) return false;
  const quem = (input.comentarista ?? "").replace(/^@/, "").toLowerCase();
  if (!quem) return false;
  if (quem === (input.proprioPerfil ?? "").replace(/^@/, "").toLowerCase()) return false;
  return !input.cfg.commentDm.contasComPapel.includes(quem);
}
