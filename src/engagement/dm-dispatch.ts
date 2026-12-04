/**
 * dm-dispatch — P-0008/T-04, passo 3: o conserto da gravação do
 * comentário→DM (Playbook de @inteligenciafelix §8.17.1, RB89). Vale para
 * TODAS as contas (é conserto de defeito, não regra da marca).
 *
 * Funções PURAS ou com dependências injetadas, para testar sem banco nem Meta.
 */

/**
 * D1 — comentário com QUALQUER linha em dm_replies (enviando, sent, failed,
 * incerto) nunca volta ao envio. Antes o filtro olhava só `sent`: o comentário
 * que falhou voltava a cada 15 min, a 2ª gravação batia no `comment_id` único
 * e derrubava o resto da conta no ciclo.
 */
export function semLinhaGravada<T extends { id: string }>(
  comentarios: readonly T[],
  idsComLinha: Iterable<string>
): T[] {
  const gravados = new Set(idsComLinha);
  return comentarios.filter((c) => !gravados.has(c.id));
}
