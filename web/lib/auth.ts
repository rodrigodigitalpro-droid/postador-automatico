import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { db } from "@/lib/db";
import { users, sessions, accounts, verifications } from "@/db/schema";
import { Resend } from "resend";

const resendApiKey = process.env.RESEND_API_KEY;
if (!resendApiKey) {
  throw new Error('RESEND_API_KEY environment variable is not set');
}
const resend = new Resend(resendApiKey);

export const auth = betterAuth({
  baseURL: process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000",
  database: drizzleAdapter(db, {
    provider: "pg",
    schema: { user: users, session: sessions, account: accounts, verification: verifications },
  }),
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: process.env.NODE_ENV === "production",
    // W-02 — recuperação de senha. Mesmo padrão fire-and-forget do e-mail
    // de verificação (não usar await — previne timing attacks).
    sendResetPassword: async ({ user, url }) => {
      void resend.emails
        .send({
          from: "Postador Automático <noreply@postadorautomatico.com>",
          to: user.email,
          subject: "Redefina sua senha",
          html: `<p>Recebemos um pedido para redefinir sua senha. Clique <a href="${url}">aqui</a> para criar uma nova senha. Se não foi você, ignore este e-mail.</p>`,
        })
        .catch((err) => {
          console.error('[auth] Failed to send reset password email to', user.email, err);
        });
    },
  },
  emailVerification: {
    sendVerificationEmail: async ({ user, url }) => {
      // NÃO usar await aqui — previne timing attacks (RESEARCH.md §1)
      void resend.emails.send({
        from: "Postador Automático <noreply@postadorautomatico.com>",
        to: user.email,
        subject: "Verifique seu email",
        html: `<p>Clique <a href="${url}">aqui</a> para ativar sua conta.</p>`,
      }).catch((err) => {
        console.error('[auth] Failed to send verification email to', user.email, err);
      });
    },
    sendOnSignUp: true,
  },
  socialProviders: {
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID!,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
    },
  },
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
