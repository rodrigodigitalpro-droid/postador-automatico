// W-66 — lint real do painel (antes "next lint" rodava sem ESLint instalado).
// Flat config com eslint-config-next via FlatCompat (padrão do Next 15).
// Regras ruidosas ficam em "warn": o objetivo inicial é sinalizar sem travar
// o CI; o build da Vercel ignora lint (next.config.ts → ignoreDuringBuilds).
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FlatCompat } from '@eslint/eslintrc';

const compat = new FlatCompat({
  baseDirectory: dirname(fileURLToPath(import.meta.url)),
});

const eslintConfig = [
  {
    ignores: [
      '.next/**',
      'node_modules/**',
      'drizzle/**',
      'public/**',
      '_mobile-shots/**',
      'samples/**',
      'next-env.d.ts',
    ],
  },
  ...compat.extends('next/core-web-vitals', 'next/typescript'),
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-unused-vars': 'warn',
      '@typescript-eslint/no-require-imports': 'warn',
      '@typescript-eslint/no-empty-object-type': 'warn',
      'react/no-unescaped-entities': 'warn',
      'react-hooks/exhaustive-deps': 'warn',
      '@next/next/no-img-element': 'warn',
      'prefer-const': 'warn',
      // Links <a> para rotas /api (ex.: início do OAuth) são intencionais:
      // <Link> faria prefetch de rota de API. Fica em warn.
      '@next/next/no-html-link-for-pages': 'warn',
    },
  },
];

export default eslintConfig;
