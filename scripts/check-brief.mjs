import { neon } from "@neondatabase/serverless";
const sql = neon(process.env.DATABASE_URL);
const rows = await sql`
  SELECT niche, brief_date, left(brief, 1200) brief
  FROM market_intel
  ORDER BY brief_date DESC LIMIT 4`;
for (const r of rows) {
  console.log(`\n===== ${r.niche} | ${r.brief_date} =====`);
  console.log(r.brief);
}
