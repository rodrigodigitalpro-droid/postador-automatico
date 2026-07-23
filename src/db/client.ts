// Client Drizzle do banco Postgres (mesmo banco do dashboard web).
// Lê a connection string de process.env.DATABASE_URL.
//
// M-177 — driver postgres-js (era @neondatabase/serverless): a cota de
// compute do Neon free estourou em 23/07 e derrubou o produto INTEIRO
// (compute suspenso = nem SELECT). O banco migrou pro Supabase (free sem
// limite de horas; pausa só com 7 dias de inatividade — impossível aqui).
// postgres-js fala com QUALQUER Postgres (Supabase, Neon, RDS...) — a URL
// decide o provedor, o código não muda mais.
//
// prepare:false é OBRIGATÓRIO no pooler do Supabase (Supavisor transaction
// mode, porta 6543): o pooler troca de conexão a cada transação e prepared
// statements quebram. Inofensivo em conexão direta.
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "./schema.js";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error(
    "DATABASE_URL ausente. O motor precisa da connection string do Postgres " +
      "(mesmo banco do dashboard web) para enfileirar e publicar publicações."
  );
}

const sql = postgres(databaseUrl, {
  prepare: false,
  // Container de task: poucas conexões bastam (o pooler multiplexa por trás).
  max: 5,
});

export const db = drizzle(sql, { schema });
