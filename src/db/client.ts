// Client Drizzle conectado ao Neon Postgres (mesmo banco do dashboard web).
// Lê a connection string de process.env.DATABASE_URL.
import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import * as schema from "./schema.js";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error(
    "DATABASE_URL ausente. O motor precisa da connection string do Neon " +
      "(mesmo banco do dashboard web) para enfileirar e publicar publicações."
  );
}

const sql = neon(databaseUrl);

export const db = drizzle(sql, { schema });
