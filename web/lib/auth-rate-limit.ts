import type { BetterAuthOptions } from "better-auth";

// W-63 — rate limit do Better Auth persistido em banco (tabela rate_limit,
// migration 0022). O storage em memória não vale nada em serverless: cada
// instância da Vercel tem o próprio contador. Regras por IP + caminho.
//
// Caminhos são relativos ao basePath (/api/auth). O Better Auth casa a chave
// exata ou o glob com "*" (um segmento) e a regra customizada sobrepõe as
// regras especiais padrão (sign-in/sign-up 3 em 10 s; reset/verificação 3 em 60 s).
export const AUTH_RATE_LIMIT_RULES = {
  // Login: até 5 tentativas por minuto por IP (padrão permitia ~18/min).
  "/sign-in/*": { window: 60, max: 5 },
  // Cadastro: 3 contas a cada 10 minutos por IP.
  "/sign-up/*": { window: 600, max: 3 },
  // Pedido de redefinição de senha (dispara e-mail): 3 a cada 15 minutos.
  "/request-password-reset": { window: 900, max: 3 },
  // Rota legada de "esqueci a senha", caso algum cliente ainda a chame.
  "/forget-password": { window: 900, max: 3 },
  // Troca efetiva da senha com token: 5 a cada 15 minutos.
  "/reset-password": { window: 900, max: 5 },
  // Reenvio do e-mail de verificação: 3 a cada 10 minutos.
  "/send-verification-email": { window: 600, max: 3 },
  // /get-session é chamado em toda navegação; com storage "database" cada
  // resposta viraria um SELECT + UPDATE. Fica fora do rate limit.
  "/get-session": false,
} satisfies NonNullable<NonNullable<BetterAuthOptions["rateLimit"]>["customRules"]>;

export const authRateLimit = {
  enabled: true,
  storage: "database",
  customRules: AUTH_RATE_LIMIT_RULES,
} satisfies NonNullable<BetterAuthOptions["rateLimit"]>;
