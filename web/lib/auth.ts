import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { db } from "@/lib/db";
import { users, sessions, accounts, verifications, rateLimits, systemAlerts } from "@/db/schema";
import { googleProviderFromEnv, sendAuthEmail, type InsertAlert } from "@/lib/auth-email";
import { authRateLimit } from "@/lib/auth-rate-limit";

// W-52 — Resend é lazy (lib/auth-email.ts): faltar RESEND_API_KEY não derruba
// mais o import; a falha de envio vira Sentry + linha em system_alerts.
const insertAuthAlert: InsertAlert = (alert) => db.insert(systemAlerts).values(alert);

export const auth = betterAuth({
  baseURL: process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000",
  database: drizzleAdapter(db, {
    provider: "pg",
    // W-63 — rateLimit mapeia a tabela rate_limit (migration 0022).
    schema: {
      user: users,
      session: sessions,
      account: accounts,
      verification: verifications,
      rateLimit: rateLimits,
    },
  }),
  // W-63 — rate limit em banco (requer migration 0022 aplicada).
  rateLimit: authRateLimit,
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: process.env.NODE_ENV === "production",
    // W-02 — recuperação de senha. Mesmo padrão fire-and-forget do e-mail
    // de verificação (não usar await — previne timing attacks).
    sendResetPassword: async ({ user, url }) => {
      void sendAuthEmail(
        "reset-password",
        {
          to: user.email,
          subject: "Redefina sua senha",
          html: `<p>Recebemos um pedido para redefinir sua senha. Clique <a href="${url}">aqui</a> para criar uma nova senha. Se não foi você, ignore este e-mail.</p>`,
        },
        insertAuthAlert,
      );
    },
  },
  emailVerification: {
    sendVerificationEmail: async ({ user, url }) => {
      // NÃO usar await aqui — previne timing attacks (RESEARCH.md §1)
      void sendAuthEmail(
        "verification",
        {
          to: user.email,
          subject: "Verifique seu email",
          html: `<p>Clique <a href="${url}">aqui</a> para ativar sua conta.</p>`,
        },
        insertAuthAlert,
      );
    },
    sendOnSignUp: true,
  },
  // W-52 — Google só entra com GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET.
  socialProviders: googleProviderFromEnv(),
  user: {
    additionalFields: {
      onboardingCompleted: {
        type: "boolean",
        required: false,
        defaultValue: false,
        input: false,
      },
    },
  },
  session: {
    expiresIn: 60 * 60 * 24 * 30,
    updateAge: 60 * 60 * 24,
    cookieCache: { enabled: true, maxAge: 5 * 60 },
  },
});
