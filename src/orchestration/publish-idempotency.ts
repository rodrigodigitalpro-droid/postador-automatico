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
