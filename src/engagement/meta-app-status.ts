/**
 * meta-app-status — P-0008/T-05, passo 5 (RB83 (1); Playbook §8.17.2 pontos
 * 1 e 2): a leitura diária do status do app da Meta.
 *
 *   GET /{app-id}/permissions?permission=instagram_manage_messages
 *       → status live | unapproved ("approved via Login Review")
 *   GET /{app-id}/roles → quantos usuários têm papel no app
 *
 * Com o token do app (META_APP_ID|META_APP_SECRET, as variáveis que o motor já
 * lê no refresh-tokens), que NUNCA é logado. Nunca lança.
 *
 * [A VALIDAR, §8.17.12 item 1] se `live` nesta aresta equivale ao Advanced
 * Access de instagram_manage_messages e se a aresta existe na v22.0. Se errar
 * para o lado do `live`, o pior caso é um post de confirmação com o link na
 * legenda e a chave desligada pela RB91 na 1ª DM.
 */
import { META_GRAPH_BASE } from "../publish/meta-api-version.js";

export const PERMISSAO_DM = "instagram_manage_messages";
export const LEITURA_DO_APP_MS = 24 * 60 * 60 * 1000;

export type StatusPermissao = "live" | "unapproved" | null;

/** PURA — o status da permissão na resposta de /{app-id}/permissions. */
export function parseStatusPermissao(data: unknown, permissao = PERMISSAO_DM): StatusPermissao {
  const lista = (data as { data?: Array<{ permission?: string; status?: string }> })?.data;
  if (!Array.isArray(lista)) return null;
  const item = lista.find((p) => p?.permission === permissao);
  if (!item) return "unapproved";
  return item.status === "live" ? "live" : "unapproved";
}

/** PURA — quantos papéis o app tem (resposta de /{app-id}/roles). */
export function parseQuantosPapeis(data: unknown): number | null {
  const lista = (data as { data?: unknown[] })?.data;
  return Array.isArray(lista) ? lista.length : null;
}

/** PURA — a leitura diária vence? (sem relógio novo: trava de 24 h). */
export function leituraDoAppVence(papeisLidosEm: string | null | undefined, agora: Date): boolean {
  if (!papeisLidosEm) return true;
  const t = Date.parse(papeisLidosEm);
  return !Number.isFinite(t) || agora.getTime() - t >= LEITURA_DO_APP_MS;
}

export interface StatusDoApp {
  permissao: StatusPermissao;
  papeis: number | null;
}

/** Lê os dois pontos do app. Sem credenciais ou com erro: tudo null. */
export async function lerStatusDoApp(
  appId: string | undefined = process.env.META_APP_ID,
  appSecret: string | undefined = process.env.META_APP_SECRET
): Promise<StatusDoApp> {
  const id = (appId ?? "").trim();
  const secret = (appSecret ?? "").trim();
  if (!id || !secret) return { permissao: null, papeis: null };
  const token = encodeURIComponent(`${id}|${secret}`);
  const get = async (path: string): Promise<unknown> => {
    try {
      const res = await fetch(`${META_GRAPH_BASE}/${id}/${path}${path.includes("?") ? "&" : "?"}access_token=${token}`, {
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  };
  const [perm, roles] = await Promise.all([
    get(`permissions?permission=${PERMISSAO_DM}`),
    get("roles"),
  ]);
  return {
    permissao: perm === null ? null : parseStatusPermissao(perm),
    papeis: roles === null ? null : parseQuantosPapeis(roles),
  };
}
