/**
 * SOMENTE-LEITURA: confere se a mídia da FILA está de fato no ar no R2.
 *
 * O caso real: um post pode estar `approved`, bonito no painel, e mesmo assim
 * falhar na hora de publicar porque o `media_url` aponta pra um objeto que não
 * existe (upload que morreu no meio, key trocada) ou porque o `cover_url` está
 * NULL e a rede exige capa. Isso só aparecia no `failure_reason` DEPOIS do
 * horário agendado. Este script antecipa: faz HEAD em cada URL da fila e
 * mostra HTTP, content-type e tamanho antes de o motor tentar publicar.
 *
 * Complementa — não substitui — o `checa-faststart.mjs`, que olha só os 3
 * reels mais recentes e só a ordem dos átomos do MP4. Aqui a varredura é a
 * fila inteira e TODO formato (reel, carrossel, imagem), media + cover.
 * Nenhuma escrita: só SELECT e HEAD.
 *
 * Quando usar:
 *   • antes de uma janela de publicação, pra ver se algo vai falhar;
 *   • quando um post falhou com erro de download/mídia na rede;
 *   • depois de mexer em upload/R2, pra confirmar que a fila continua íntegra.
 *
 * Rodar:  node web/scripts/checa-midia-fila.mjs
 * (lê o DATABASE_URL de web/.env.local por caminho relativo ao próprio arquivo,
 *  então funciona de qualquer cwd)
 *
 * O id curto que sai no cabeçalho de cada bloco é o mesmo aceito pelo
 * `scripts/remenda-faststart.mjs --ids=...`, pra emendar os dois.
 */
import postgres from "postgres";
import { readFileSync } from "node:fs";
const env = readFileSync(new URL("../.env.local", import.meta.url), "utf8");
const sql = postgres(env.match(/^DATABASE_URL=(.+)$/m)[1].trim(), { prepare: false });

const rows = await sql`
  SELECT id, format, status,
         to_char(scheduled_for AT TIME ZONE 'UTC' AT TIME ZONE 'America/Sao_Paulo','DD/MM HH24:MI') AS agendado,
         media_url, cover_url,
         left(regexp_replace(coalesce(caption,''), '\\s+', ' ', 'g'), 45) AS abertura
  FROM publications
  WHERE status IN ('approved','pending') AND scheduled_for > now() - interval '6 hours'
  ORDER BY scheduled_for`;

for (const r of rows) {
  console.log(`\n=== ${r.id.slice(0, 8)} | ${r.agendado} | ${r.format} | ${r.status}`);
  console.log(`    ${r.abertura}`);
  for (const [campo, url] of [["media_url", r.media_url], ["cover_url", r.cover_url]]) {
    if (!url) { console.log(`    ${campo}: NULL`); continue; }
    try {
      const res = await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(15000) });
      const len = res.headers.get("content-length");
      const type = res.headers.get("content-type");
      const mb = len ? (Number(len) / 1048576).toFixed(2) : "?";
      console.log(`    ${campo}: HTTP ${res.status} | ${type} | ${mb} MB`);
      console.log(`      ${url.slice(0, 95)}`);
    } catch (e) {
      console.log(`    ${campo}: FALHA -> ${e.message}`);
      console.log(`      ${url.slice(0, 95)}`);
    }
  }
}
await sql.end();
