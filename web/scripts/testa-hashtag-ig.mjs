/**
 * SOMENTE-LEITURA: testa a IG Hashtag Search ao vivo para cravar por que a
 * pauta de comentários nunca produziu alvo pela fonte de hashtags (M-183).
 * Nenhuma escrita, nenhuma publicação — só GET na Graph API.
 */
import postgres from "postgres";
import { readFileSync } from "node:fs";
import crypto from "node:crypto";

const webEnv = readFileSync(new URL("../.env.local", import.meta.url), "utf8");
const rootEnv = readFileSync(new URL("../../.env", import.meta.url), "utf8");
const pick = (s, k) =>
  s.match(new RegExp(`^${k}=(.+)$`, "m"))?.[1]?.trim().replace(/^["']|["']$/g, "");

const sql = postgres(pick(webEnv, "DATABASE_URL"), { prepare: false });

function decrypt(value) {
  const p = value.split(":");
  if (p[0] !== "v1" || p.length !== 4) return value;
  const key = Buffer.from(pick(rootEnv, "TOKEN_ENCRYPTION_KEY"), "base64");
  const d = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(p[1], "base64"));
  d.setAuthTag(Buffer.from(p[2], "base64"));
  return d.update(Buffer.from(p[3], "base64"), undefined, "utf8") + d.final("utf8");
}

const [ig] = await sql`
  SELECT platform_account_id, access_token FROM social_accounts
  WHERE platform = 'instagram' AND is_active = true LIMIT 1`;
const token = decrypt(ig.access_token);
const igId = ig.platform_account_id;
const V = "v22.0";

console.log("conta IG:", igId);

// 1. O token consegue ler o próprio perfil? (sanidade)
const me = await (
  await fetch(`https://graph.facebook.com/${V}/${igId}?fields=username,followers_count&access_token=${token}`)
).json();
console.log("perfil:", JSON.stringify(me));

// 2. As hashtags do M-183 resolvem para um id?
const HASHTAGS = ["inteligenciaartificial", "iagenerativa", "chatgptbrasil", "agentesdeia"];
for (const tag of HASHTAGS) {
  const r = await (
    await fetch(`https://graph.facebook.com/${V}/ig_hashtag_search?user_id=${igId}&q=${tag}&access_token=${token}`)
  ).json();
  if (r.error) {
    console.log(`#${tag} → ERRO ${r.error.code}/${r.error.error_subcode ?? "-"}: ${r.error.message}`);
    continue;
  }
  const id = r.data?.[0]?.id;
  console.log(`#${tag} → id ${id}`);
  if (!id) continue;

  // 3. O top_media devolve posts? Com quantas curtidas?
  const m = await (
    await fetch(
      `https://graph.facebook.com/${V}/${id}/top_media?user_id=${igId}` +
        `&fields=id,caption,like_count,comments_count,permalink,timestamp,media_type&limit=15&access_token=${token}`
    )
  ).json();
  if (m.error) {
    console.log(`   top_media ERRO ${m.error.code}: ${m.error.message}`);
    continue;
  }
  const posts = m.data ?? [];
  const agora = Date.now();
  const dentro72h = posts.filter((p) => agora - Date.parse(p.timestamp) < 72 * 3600e3);
  const curtidas = posts.map((p) => p.like_count ?? 0).sort((a, b) => b - a);
  console.log(
    `   ${posts.length} posts | ${dentro72h.length} nas últimas 72h | ` +
      `curtidas: max ${curtidas[0] ?? 0}, mediana ${curtidas[Math.floor(curtidas.length / 2)] ?? 0}`
  );
  const passam = posts.filter(
    (p) => (p.like_count ?? 0) >= 50 && agora - Date.parse(p.timestamp) < 72 * 3600e3
  );
  console.log(`   PASSARIAM no filtro atual (>=50 curtidas E <72h): ${passam.length}`);
}

await sql.end();
