import { neon } from "@neondatabase/serverless";
import { randomUUID } from "crypto";
import fs from "fs";
function readEnv(file, key) {
  try {
    const m = new RegExp(`^${key}=(.+)$`, "m").exec(fs.readFileSync(file, "utf8"));
    return m ? m[1].trim().replace(/^["']|["']$/g, "") : null;
  } catch { return null; }
}
const url = readEnv("web/.env.local", "DATABASE_URL") || process.env.DATABASE_URL;
const sql = neon(url);

const id = randomUUID();
const userId = "q1sIQS9G5PQni1lZY5A576zQ2nyeYdzy";
const accountId = "74086dcc-5fa2-4182-a432-87c71349d0ba";
const caption = `BRASIL 2x1 JAPÃO — e a melhor aula de IA do dia não tava em curso nenhum. 🇧🇷

O Japão abriu o placar. O Brasil virou no fim: Casemiro aos 78, Martinelli aos 90+6.

É assim que IA funciona: o 1º prompt é o gol do Japão. Quem desiste no primeiro resultado ruim perde. Quem ajusta e insiste vira o jogo no apito final.

Não é mágica. É iteração.

Você larga no 1º prompt ruim ou refina até virar? 👇`;

await sql`
  INSERT INTO publications
    (id, user_id, social_account_id, format, caption, status, target_platforms, created_at, updated_at)
  VALUES
    (${id}, ${userId}, ${accountId}, 'text', ${caption}, 'approved', '["threads"]', now(), now())
`;
console.log("INSERIDA publicação aprovada id =", id);
console.log("target = threads | status = approved | format = text");
