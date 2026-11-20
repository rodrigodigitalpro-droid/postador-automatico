#!/usr/bin/env node
// AUD-F5 — Guard de drift de schema entre o canônico e o espelho do motor.
//
// CONTEXTO: web/db/schema.ts é a FONTE canônica (Drizzle + Neon). O motor
// mantém um ESPELHO read-only em src/db/schema.ts (o motor NÃO dá drizzle-kit
// push). Historicamente o espelho saiu de sincronia à mão (ex.: `users` só com
// id/name/email enquanto o canônico ganhou emailVerified/onboarding/...), o que
// quebra SELECT * em produção. Este script falha o CI quando uma tabela
// espelhada perde colunas que existem no canônico.
//
// POLÍTICA: o espelho pode ter MENOS TABELAS que o canônico (o motor só espelha
// o que lê/escreve). Mas para CADA tabela que o espelho define, ele deve conter
// TODAS as colunas do canônico (espelho 1:1 por tabela). Ver docs/SCHEMA-SYNC.md.
//
// Uso: node scripts/check-schema-drift.mjs
// Saída: exit 0 (em sincronia) | exit 1 (drift — lista as colunas faltantes).

import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CANONICAL = join(ROOT, 'web', 'db', 'schema.ts');
const MIRROR = join(ROOT, 'src', 'db', 'schema.ts');

// Builders de COLUNA do drizzle-orm/pg-core usados no projeto. index() e
// uniqueIndex() NÃO estão aqui de propósito: seus literais são nomes de ÍNDICE,
// não de coluna, e não devem entrar na comparação.
// W-66 — uuid incluído: colunas uuid (ids de tabelas novas) ficavam fora da checagem.
const COLUMN_BUILDERS = ['text', 'integer', 'real', 'boolean', 'timestamp', 'uuid'];

/**
 * Extrai um mapa { tabelaSql: Set<colunaSql> } de um arquivo de schema Drizzle.
 * Pragmático via regex (sem deps): isola cada bloco pgTable("nome", { ... }) e,
 * dentro dele, casa cada builder('nome_sql') / builder("nome_sql").
 */
function extractTables(source) {
  const tables = {};
  // Casa: pgTable('nome'  ou  pgTable("nome"
  const tableRe = /pgTable\(\s*["']([^"']+)["']/g;
  const builderRe = new RegExp(
    `(?:${COLUMN_BUILDERS.join('|')})\\(\\s*["']([^"']+)["']`,
    'g',
  );

  const matches = [...source.matchAll(tableRe)];
  for (let i = 0; i < matches.length; i++) {
    const tableName = matches[i][1];
    const start = matches[i].index;
    // Fatia até o próximo pgTable (ou fim do arquivo): tudo que define ESTA
    // tabela vive nesse intervalo (colunas + índices).
    const end = i + 1 < matches.length ? matches[i + 1].index : source.length;
    const block = source.slice(start, end);

    const cols = new Set();
    for (const m of block.matchAll(builderRe)) {
      cols.add(m[1]);
    }
    tables[tableName] = cols;
  }
  return tables;
}

async function main() {
  const [canonicalSrc, mirrorSrc] = await Promise.all([
    readFile(CANONICAL, 'utf8'),
    readFile(MIRROR, 'utf8'),
  ]);

  const canonical = extractTables(canonicalSrc);
  const mirror = extractTables(mirrorSrc);

  const drifts = [];
  for (const [table, mirrorCols] of Object.entries(mirror)) {
    const canonicalCols = canonical[table];
    if (!canonicalCols) {
      // O espelho define uma tabela que não existe no canônico → drift grave
      // (o canônico é a fonte; o espelho não pode inventar tabelas).
      drifts.push(
        `  [${table}] existe no espelho (src/db) mas NÃO no canônico (web/db)`,
      );
      continue;
    }
    for (const col of canonicalCols) {
      if (!mirrorCols.has(col)) {
        drifts.push(
          `  [${table}] coluna "${col}" existe no canônico (web/db) e falta no espelho (src/db)`,
        );
      }
    }
  }

  if (drifts.length > 0) {
    console.error('DRIFT DE SCHEMA detectado (web/db canônico vs src/db espelho):');
    console.error(drifts.join('\n'));
    console.error(
      '\nCorrija src/db/schema.ts para espelhar 1:1 as tabelas do canônico.',
    );
    console.error('Ver docs/SCHEMA-SYNC.md.');
    process.exit(1);
  }

  const mirroredCount = Object.keys(mirror).length;
  console.log(
    `OK — schema em sincronia: ${mirroredCount} tabela(s) espelhada(s), sem colunas faltantes.`,
  );
}

main().catch((err) => {
  console.error('check-schema-drift: erro inesperado:', err);
  process.exit(1);
});
