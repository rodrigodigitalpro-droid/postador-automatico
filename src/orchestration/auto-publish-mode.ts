// src/orchestration/auto-publish-mode.ts
//
// MODO DE PUBLICAÇÃO DO PILOTO AUTOMÁTICO (AUD-F8 item 2).
//
// PORQUÊ: o modo era lido cru do banco como `acctMode?.mode ?? 'manual'` e o
// tipo era só `string` (coluna text). Qualquer valor inesperado na coluna
// (migração manual errada, valor legado, typo) escorregava como se fosse um
// modo válido — no melhor caso um `=== "auto"` simplesmente não casava (cai em
// pending, seguro), mas SEM aviso, escondendo a corrupção. Este parser dá o
// tipo forte + o default seguro ('manual', pede revisão humana) + um warn
// quando o valor não é reconhecido, para a inconsistência aparecer no log.

/** Modos válidos de auto-publicação. 'manual' é o default seguro (revisão). */
export const AUTO_PUBLISH_MODES = ["manual", "gate", "auto"] as const;

export type AutoPublishMode = (typeof AUTO_PUBLISH_MODES)[number];

/**
 * Converte o valor cru da coluna `auto_publish_mode` num modo forte.
 * null/ausente → 'manual' (silencioso: é o default do schema, caso normal).
 * Valor presente porém desconhecido → warn + 'manual' (caminho SEGURO: pede
 * aprovação humana em vez de auto-publicar por engano).
 */
export function parseAutoPublishMode(raw: string | null | undefined): AutoPublishMode {
  if (raw == null) return "manual";
  if ((AUTO_PUBLISH_MODES as readonly string[]).includes(raw)) {
    return raw as AutoPublishMode;
  }
  console.warn(
    `[auto-publish-mode] valor desconhecido em auto_publish_mode=${raw}, usando 'manual' (revisão humana)`
  );
  return "manual";
}
