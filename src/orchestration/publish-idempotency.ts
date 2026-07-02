// src/orchestration/publish-idempotency.ts
// M-65 — idempotência por alvo no fan-out de publicação.
//
// Bug que isto resolve (achado ALTA da bateria de validação): o loop de fan-out
// do publish-approved republicava num alvo (ex.: Threads/YouTube) que JÁ tinha
// publicado, quando o Instagram deferia por rate-limit DEPOIS daquela rede
// secundária sair — gerando um POST DUPLICADO e público. Também atinge a
// re-aprovação de um claim órfão que já publicou numa rede.
//
// Solução: antes de publicar num alvo, consultar o estado atual dos
// publication_targets e PULAR os que já estão 'published' (preservando o
// platformMediaId, importante para manter os insights do IG ancorados).

export interface PublicationTargetRow {
  platform: string;
  status: string;
  platformMediaId: string | null;
}

// AUD-F2 — mensagem única de "estado INCERTO" (reusada no recovery do Passo 0 e
// no tratamento de alvos 'processing' num retry). Um alvo 'processing' significa
// que o envio ARRANCOU (marcamos 'processing' ANTES de chamar a rede) mas nunca
// terminou (o run morreu no meio). Não sabemos se o post SAIU ou não naquela
// rede — republicar às cegas arriscaria uma DUPLICATA pública. Regra do projeto:
// jamais degradar em silêncio, jamais arriscar duplicata. Marcamos 'failed' com
// este aviso para o dono conferir na própria rede antes de reaprovar.
export const UNCERTAIN_STATE_REASON =
  "Envio interrompido no meio — estado INCERTO: verifique se o post saiu nesta " +
  "rede antes de reaprovar (risco de duplicata)";

/**
 * Mapa plataforma → platformMediaId dos alvos JÁ publicados de uma publicação.
 * O fan-out usa este mapa para não republicar (idempotência entre re-execuções:
 * defer/retry/recuperação de órfão).
 */
export function buildAlreadyPublishedMap(
  rows: PublicationTargetRow[]
): Map<string, string | null> {
  return new Map(
    rows
      .filter((r) => r.status === "published")
      .map((r) => [r.platform, r.platformMediaId])
  );
}

/**
 * AUD-F2 — conjunto de plataformas cujos alvos estão 'processing' (envio
 * ARRANCOU num run anterior mas nunca terminou → estado INCERTO). Num retry, o
 * fan-out NÃO deve republicar nessas redes (risco de duplicata): marca o alvo
 * como 'failed' com UNCERTAIN_STATE_REASON e segue. Só surge se um run morreu
 * entre marcar 'processing' e gravar 'published'/'failed'.
 */
export function buildUncertainProcessingSet(
  rows: PublicationTargetRow[]
): Set<string> {
  return new Set(
    rows.filter((r) => r.status === "processing").map((r) => r.platform)
  );
}
