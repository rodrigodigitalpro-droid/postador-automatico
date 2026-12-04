/**
 * brand-reply-plan — P-0008/T-05, passo 4: decide o que o robô faz com UM
 * comentário no próprio post, pelas regras RB72 a RB81 e RB103 (Playbook de
 * @inteligenciafelix §8.16.1 e §11.2). Sem IA, sem rede: o chamador grava o
 * resultado (ensaio ou comment_replies) e, fora do ensaio, publica.
 *
 * PURO e testável.
 */
import { classificarIntencao, extrairArea, type Intencao } from "./brand-intent.js";
import {
  comAviso,
  conferirTexto,
  dataBr,
  dominio,
  escolherSemRepetir,
  montar,
  modelosDaIntencao,
} from "./brand-reply-templates.js";

export type StatusResposta = "replied" | "skipped" | "silencio" | "conferir_fonte" | "ao_dono";

export interface PostParaResposta {
  ferramenta?: string | null;
  custo?: string | null;
  sourceUrl?: string | null;
  capturaEm?: Date | string | null;
  commercial?: string | null;
  ctaTipo?: string | null;
}

export interface PlanoResposta {
  status: StatusResposta;
  intencao: Intencao;
  /** texto final, já com o aviso (só quando status = replied) */
  texto: string | null;
  templateId: string | null;
  /** o item da conferência que falhou ou o motivo do silêncio */
  conferencia: string | null;
  area: string | null;
  /** RB73 b — a reclamação de DM conta para o desligar sozinho (RB91) */
  contaReclamacao: boolean;
}

/** Status de cada intenção que não responde (RB73, RB74). */
const DESTINO: Partial<Record<Intencao, StatusResposta>> = {
  silencio: "silencio",
  reclamacao_dm: "silencio",
  correcao: "conferir_fonte",
  ao_dono: "ao_dono",
  trivial: "skipped",
  desconhecida: "skipped",
};

export function planejarResposta(input: {
  texto: string;
  post: PostParaResposta;
  /** últimas N respostas da conta + as do mesmo post, SEM o aviso */
  recentes: readonly string[];
  aviso: string;
  /** nome do dono para os modelos (c) 1 e 4; sem ele, esses dois saem */
  donoNome?: string | null;
  rng?: () => number;
}): PlanoResposta {
  const intencao = classificarIntencao(input.texto, { ctaTipo: input.post.ctaTipo });
  const base = {
    intencao,
    texto: null,
    templateId: null,
    area: null as string | null,
    contaReclamacao: intencao === "reclamacao_dm",
  };
  const destino = DESTINO[intencao];
  if (destino) return { ...base, status: destino, conferencia: null };

  // Exceção da decisão 6: só o Google Flow tem saída real; sem uma marca no
  // post dizendo que houve saída real, o robô não responde "testou?" sobre o
  // Flow (dizer "não testei" seria falso, dizer "sim" sem prova também).
  if (intencao === "teste" && /\bflow\b/i.test(input.post.ferramenta ?? "")) {
    return { ...base, status: "silencio", conferencia: "teste-flow-sem-saida-real" };
  }

  const area = intencao === "area" ? extrairArea(input.texto) : null;
  const campos = {
    ferramenta: input.post.ferramenta,
    custo: input.post.custo,
    fonte_dominio: dominio(input.post.sourceUrl),
    captura_data: dataBr(input.post.capturaEm ?? null),
    area,
    dono_nome: input.donoNome ?? null,
  };
  // RB76 — custo precisa de custo E fonte no post.
  if (intencao === "custo" && (!input.post.custo || !input.post.sourceUrl)) {
    return { ...base, area, status: "silencio", conferencia: "fonte:sem-custo-ou-fonte-no-post" };
  }
  const prontos = montar(modelosDaIntencao(intencao, input.post), campos);
  if (prontos.length === 0) {
    return { ...base, area, status: "silencio", conferencia: "fonte:sem-campo-no-post" };
  }
  const escolhido = escolherSemRepetir(prontos, input.recentes, input.rng);
  if (!escolhido) {
    return { ...base, area, status: "silencio", conferencia: "repeticao" };
  }
  const falha = conferirTexto(escolhido.texto, "resposta", {
    permitidos: [campos.fonte_dominio],
  });
  if (falha) {
    return { ...base, area, status: "silencio", templateId: escolhido.id, conferencia: falha };
  }
  return {
    ...base,
    area,
    status: "replied",
    texto: comAviso(escolhido.texto, input.aviso),
    templateId: escolhido.id,
    conferencia: null,
  };
}

/** Remove o aviso fixo, para comparar repetição (RB78). */
export function semAviso(texto: string | null | undefined, aviso: string): string {
  const t = (texto ?? "").trim();
  return t.endsWith(aviso.trim()) ? t.slice(0, t.length - aviso.trim().length).trim() : t;
}
