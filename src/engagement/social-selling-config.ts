/**
 * social-selling-config — P-0008/T-05: o bloco `social_accounts.social_selling`
 * (Playbook de @inteligenciafelix §11.5 e §8.17.3).
 *
 * Princípio (§8.17): o Postador é um SaaS. Toda regra de social selling vale
 * POR CONTA. Conta sem o bloco (null) = comportamento de hoje, sem mudança.
 *
 * O bloco guarda também o que o robô registra (a trava e a chave): datas da
 * App Review, da entrega confirmada, da leitura dos papéis do app e do
 * desligar sozinho. PURO e testável.
 */
import { envFlag } from "../config/env.js";

export interface SocialSellingConfig {
  respostas: {
    ligado: boolean;
    /** modelos (R$ 0) | ia_gratis (só com o ok do dono, decisão 23) */
    motor: "modelos" | "ia_gratis";
    avisoIa: string;
    maxPorExecucao: number;
    janelaPostDias: number;
    semRepetirUltimas: number;
    /** nome do dono nos modelos (c) 1 e 4 ("avatar de IA do {dono_nome}") */
    donoNome: string | null;
  };
  commentDm: {
    appReviewAprovadaEm: string | null;
    entregaConfirmadaEm: string | null;
    entregaMessageId: string | null;
    contasComPapel: string[];
    papeisLidosEm: string | null;
    papeisN: number | null;
    desligadoEm: string | null;
    desligadoMotivo: string | null;
    teste: { inicio: string | null; fim: string | null; dias: number };
    maxPostsComConviteSemana: number;
    janelaDmDias: number;
    maxPorExecucao: number;
    respostaPublica: boolean;
    desligaSe: { falhaPctDia: number; reclamacoes: number; avisoMeta: boolean };
    palavrasProibidas: string[];
  };
  /** RB93 — programas de afiliado: só `ativo: true` libera convite/DM com o link. */
  afiliados: Record<string, { ativo: boolean; link: string | null }>;
}

export const AVISO_IA_PADRAO = " · resposta do robô";
export const PALAVRAS_PROIBIDAS_PADRAO = ["LINK", "QUERO", "EU", "SIM", "MANDA", "EUQUERO"];

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const bool = (v: unknown, d: boolean): boolean => (typeof v === "boolean" ? v : d);
const num = (v: unknown, d: number): number =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : d;
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
const strs = (v: unknown, d: string[]): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "") : d;

/**
 * Lê o bloco da conta. null/indefinido/não-objeto → null (comportamento de
 * hoje). Valor inválido em uma chave cai no padrão da §11.5, nunca derruba.
 */
export function lerSocialSelling(raw: unknown): SocialSellingConfig | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Obj;
  const resp = obj(r.respostas);
  const dm = obj(r.comment_dm);
  const teste = obj(dm.teste);
  const desliga = obj(dm.desliga_se);
  const afiliados: SocialSellingConfig["afiliados"] = {};
  for (const [k, v] of Object.entries(obj(r.afiliados))) {
    const a = obj(v);
    afiliados[k.toLowerCase()] = { ativo: a.ativo === true, link: str(a.link) };
  }
  return {
    respostas: {
      ligado: bool(resp.ligado, true),
      motor: resp.motor === "ia_gratis" ? "ia_gratis" : "modelos",
      avisoIa: str(resp.aviso_ia) ?? AVISO_IA_PADRAO,
      maxPorExecucao: num(resp.max_por_execucao, 8),
      janelaPostDias: num(resp.janela_post_dias, 7),
      semRepetirUltimas: num(resp.sem_repetir_ultimas, 20),
      donoNome: str(resp.dono_nome),
    },
    commentDm: {
      appReviewAprovadaEm: str(dm.app_review_aprovada_em),
      entregaConfirmadaEm: str(dm.entrega_confirmada_em),
      entregaMessageId: str(dm.entrega_message_id),
      contasComPapel: strs(dm.contas_com_papel, []).map((u) => u.replace(/^@/, "").toLowerCase()),
      papeisLidosEm: str(dm.papeis_lidos_em),
      papeisN: typeof dm.papeis_n === "number" ? dm.papeis_n : null,
      desligadoEm: str(dm.desligado_em),
      desligadoMotivo: str(dm.desligado_motivo),
      teste: { inicio: str(teste.inicio), fim: str(teste.fim), dias: num(teste.dias, 14) },
      maxPostsComConviteSemana: num(dm.max_posts_com_convite_semana, 2),
      janelaDmDias: num(dm.janela_dm_dias, 7),
      maxPorExecucao: num(dm.max_por_execucao, 10),
      respostaPublica: bool(dm.resposta_publica, true),
      desligaSe: {
        falhaPctDia: num(desliga.falha_pct_dia, 10),
        reclamacoes: num(desliga.reclamacoes, 1),
        avisoMeta: bool(desliga.aviso_meta, true),
      },
      palavrasProibidas: strs(dm.palavras_proibidas, PALAVRAS_PROIBIDAS_PADRAO).map((p) =>
        p.toUpperCase()
      ),
    },
    afiliados,
  };
}

/**
 * Grava registros do robô em `comment_dm` sem perder nenhuma outra chave do
 * bloco (o dono pode ter chaves que esta versão não conhece). PURA: devolve o
 * jsonb novo para o UPDATE.
 */
export function comRegistroCommentDm(raw: unknown, registros: Record<string, unknown>): Obj {
  const base = obj(raw);
  return { ...base, comment_dm: { ...obj(base.comment_dm), ...registros } };
}

/**
 * Ensaio (passos 4 e 6): o robô monta, confere e grava em
 * `ensaio_social_selling`, sem publicar resposta nem mandar DM. Default
 * LIGADO: publicar de verdade exige `SOCIAL_SELLING_ENSAIO=off` explícito.
 */
export function ensaioLigado(): boolean {
  return envFlag("SOCIAL_SELLING_ENSAIO", true);
}
