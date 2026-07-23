// M-177 — driver postgres-js (era @neondatabase/serverless): banco migrado
// pro Supabase após a cota de compute do Neon free suspender o produto
// (23/07). Conexão via pooler Supavisor em TRANSACTION mode (porta 6543) —
// prepare:false é OBRIGATÓRIO (o pooler troca de conexão por transação e
// prepared statements quebram). max:1 é o padrão pra serverless: cada
// instância da função segura no máximo 1 conexão e o pooler multiplexa.
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '@/db/schema';

const client = postgres(process.env.DATABASE_URL!, {
  prepare: false,
  max: 1,
});

export const db = drizzle(client, { schema });
