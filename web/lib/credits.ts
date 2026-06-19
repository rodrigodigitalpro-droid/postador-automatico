// Defaults de crédito do Roteirista (Omni Flash). Em módulo normal (NÃO
// "use server") porque arquivos "use server" só podem exportar funções async —
// exportar constantes de lá quebra o `next build` (mesmo passando no tsc).

/** Default em código do orçamento mensal de créditos. */
export const DEFAULT_MONTHLY_CREDIT_BUDGET = 1000;
/** Default em código de vídeos/mês (~2-3 reels de avatar/semana). */
export const DEFAULT_VIDEOS_PER_MONTH = 10;
