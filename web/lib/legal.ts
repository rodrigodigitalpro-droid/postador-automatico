// ============================================================
// W-55 — dados PUROS das páginas legais (/privacidade e /termos).
//
// RASCUNHO: os textos ficam pendentes de revisão do responsável. Os dados da
// empresa entram como PLACEHOLDERS explícitos — NUNCA inventar razão social,
// CNPJ, endereço, encarregado ou foro. A lista de operadores é ancorada no que
// o código usa hoje; operador novo no código entra aqui (o teste em
// lib/legal.test.ts trava o mínimo exigido).
// ============================================================

export const LEGAL_DRAFT_NOTICE = 'RASCUNHO — pendente de revisão do responsável';

/** Placeholders que o responsável substitui antes de publicar a versão final. */
export const LEGAL_PLACEHOLDERS = {
  razaoSocial: '[RAZÃO SOCIAL]',
  cnpj: '[CNPJ]',
  endereco: '[ENDEREÇO]',
  emailEncarregado: '[E-MAIL DO ENCARREGADO]',
  foro: '[FORO]',
} as const;

export const LEGAL_ROUTES = {
  privacidade: '/privacidade',
  termos: '/termos',
} as const;

export type LegalOperator = {
  nome: string;
  finalidade: string;
};

/**
 * Operadores (LGPD art. 5º, VII) que tratam dados em nome do serviço, na
 * ordem do fluxo do produto. Ancorado nas integrações do código: Postgres no
 * Supabase (DATABASE_URL), deploy na Vercel, cobrança Stripe, e-mail Resend,
 * mídia no Cloudflare R2, geração com Google Gemini, publicação nas APIs
 * oficiais da Meta/Google, jobs no Trigger.dev e monitoramento de erros Sentry.
 */
export const LEGAL_OPERATORS: readonly LegalOperator[] = [
  { nome: 'Supabase', finalidade: 'banco de dados (Postgres) onde ficam conta, marca, conteúdos e métricas' },
  { nome: 'Vercel', finalidade: 'hospedagem do painel e das páginas públicas' },
  { nome: 'Stripe', finalidade: 'cobrança e gestão da assinatura (os dados do cartão ficam com o Stripe, não conosco)' },
  { nome: 'Resend', finalidade: 'envio de e-mails transacionais (verificação, recuperação de senha, avisos e relatórios)' },
  { nome: 'Cloudflare R2', finalidade: 'armazenamento das imagens e vídeos gerados ou enviados' },
  { nome: 'Google Gemini', finalidade: 'geração de estratégia, legendas, imagens, notas de qualidade e respostas a comentários' },
  { nome: 'Meta (Instagram e Threads)', finalidade: 'publicação, leitura de métricas e de comentários nas contas que você conectar' },
  { nome: 'Google (login e YouTube)', finalidade: 'login com Google e publicação/métricas no YouTube quando conectado' },
  { nome: 'Trigger.dev', finalidade: 'execução das tarefas agendadas (geração, publicação, coleta de métricas e relatórios)' },
  { nome: 'Sentry', finalidade: 'registro de erros técnicos para diagnóstico e correção' },
];
