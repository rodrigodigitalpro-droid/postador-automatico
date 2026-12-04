/**
 * legenda — P-0009/T-02 (Playbook §5, §8.18.6, §8.18.7; RB45, LG01 a LG08):
 * o texto do Threads da linha Demo, montado pelo motor. PURO.
 *
 * Ordem (Threads, texto principal):
 *   [#publi · Ganho comissão se você assinar por este link.]   (só com afiliado ativo, §5.1)
 *   o corpo: uma ideia, menos de 200 caracteres, terminando em pergunta
 *   Página oficial: <URL da fonte primária>                    (§5.2, RB02, RB31)
 *   O que a página oficial mostra; não testei à mão.           (LG03; decisão 6)
 *   O que isso muda para o seu conteúdo: <resposta>            (só com a resposta própria desligada)
 *   Feito por IA. Avisado. Com fonte.                          (§5.3, sempre por último)
 *
 * Uma chamada só (§5.4): com a trava da §11.3.1 fechada, nunca "comenta
 * PALAVRA"; a chamada é o link escrito na legenda.
 */
import { LINHA_FINAL_DA_MARCA } from "../media/tweet-reel-caption.js";

export const PUBLI_1A_LINHA = "#publi · Ganho comissão se você assinar por este link.";
export const HONESTIDADE_DEMO = "O que a página oficial mostra; não testei à mão.";
export const FECHO_PREFIXO = "O que isso muda para o seu conteúdo:";
export const RESPOSTA_PREFIXO = "O que muda para o seu conteúdo:";
export const LIMITE_THREADS = 500;

export interface ThreadsDemoTexto {
  corpo: string;
  urlFonte: string;
  /** a resposta do fecho, sem o prefixo */
  fecho: string;
  afiliadoAtivo?: boolean;
  /** PRODUTOR_THREADS_RESPOSTA ligada: o fecho vai na resposta própria */
  respostaPropria?: boolean;
}

/** O texto principal do Threads e, com a resposta própria ligada, a resposta. */
export function montarLegendaThreads(t: ThreadsDemoTexto): { principal: string; resposta: string | null } {
  const linhas: string[] = [];
  if (t.afiliadoAtivo) linhas.push(PUBLI_1A_LINHA);
  linhas.push(t.corpo.trim());
  linhas.push(`Página oficial: ${t.urlFonte.trim()}`);
  linhas.push(HONESTIDADE_DEMO);
  const semPrefixo = t.fecho.trim().replace(/^o que (isso )?muda para o seu conteúdo:\s*/i, "");
  // depois dos dois pontos, minúscula (salvo sigla ou nome: 2ª letra maiúscula)
  const fecho = /^[A-ZÁÉÍÓÚÂÊÔÃÕÇ][a-záéíóúâêôãõç]/.test(semPrefixo)
    ? semPrefixo.charAt(0).toLowerCase() + semPrefixo.slice(1)
    : semPrefixo;
  if (!t.respostaPropria) linhas.push(`${FECHO_PREFIXO} ${fecho}`);
  linhas.push(LINHA_FINAL_DA_MARCA);
  return {
    principal: linhas.join("\n\n"),
    resposta: t.respostaPropria ? `${RESPOSTA_PREFIXO} ${fecho}` : null,
  };
}
