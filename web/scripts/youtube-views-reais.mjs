/**
 * SOMENTE-LEITURA: puxa as estatísticas REAIS dos Shorts já publicados.
 * Pedido do fundador (30/07): entender por que o YouTube "flopou" depois de
 * 6k de views no primeiro vídeo.
 *
 * Usa a YouTube Data API v3 (videos.list) — nenhuma escrita, nenhum upload.
 */
import postgres from "postgres";
import { readFileSync } from "node:fs";
import crypto from "node:crypto";

const webEnv = readFileSync(new URL("../.env.local", import.meta.url), "utf8");
const rootEnv = readFileSync(new URL("../../.env", import.meta.url), "utf8");
const pick = (src, k) =>
  src.match(new RegExp(`^${k}=(.+)$`, "m"))?.[1]?.trim().replace(/^["']|["']$/g, "");

const sql = postgres(pick(webEnv, "DATABASE_URL"), { prepare: false });

// Mesmo esquema do src/crypto/token-crypto.ts: AES-256-GCM, formato versionado
// "v1:iv:tag:ct" (4 partes). Valor legado sem prefixo é texto puro.
function decryptToken(value) {
  const parts = value.split(":");
  if (parts[0] !== "v1" || parts.length !== 4) return value;
  const key = Buffer.from(
    pick(rootEnv, "TOKEN_ENCRYPTION_KEY") || pick(webEnv, "TOKEN_ENCRYPTION_KEY"),
    "base64"
  );
  const [, ivB64, tagB64, ctB64] = parts;
  const d = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64"));
  d.setAuthTag(Buffer.from(tagB64, "base64"));
  return d.update(Buffer.from(ctB64, "base64"), undefined, "utf8") + d.final("utf8");
}

const [yt] = await sql`
  SELECT access_token, refresh_token FROM social_accounts
  WHERE platform = 'youtube' AND is_active = true LIMIT 1`;

const alvos = await sql`
  SELECT t.platform_media_id AS video_id,
         to_char(t.published_at AT TIME ZONE 'America/Sao_Paulo', 'DD/MM HH24:MI') AS quando,
         left(p.caption, 60) AS legenda
  FROM publication_targets t
  JOIN publications p ON p.id = t.publication_id
  WHERE t.platform = 'youtube' AND t.status = 'published'
    AND t.platform_media_id IS NOT NULL
  ORDER BY t.published_at`;

// Access token novo a partir do refresh (o de acesso dura 1h).
const refresh = decryptToken(yt.refresh_token);
const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({
    client_id: pick(rootEnv, "GOOGLE_CLIENT_ID"),
    client_secret: pick(rootEnv, "GOOGLE_CLIENT_SECRET"),
    refresh_token: refresh,
    grant_type: "refresh_token",
  }),
});
const tokenJson = await tokenRes.json();
if (!tokenJson.access_token) {
  console.error("FALHA no refresh do token:", JSON.stringify(tokenJson));
  process.exit(1);
}

const ids = alvos.map((a) => a.video_id);
const res = await fetch(
  `https://www.googleapis.com/youtube/v3/videos?part=statistics,status,contentDetails,snippet&id=${ids.join(",")}`,
  { headers: { Authorization: `Bearer ${tokenJson.access_token}` } }
);
const data = await res.json();

const porId = new Map((data.items ?? []).map((v) => [v.id, v]));
const linhas = alvos.map((a) => {
  const v = porId.get(a.video_id);
  return {
    quando: a.quando,
    videoId: a.video_id,
    views: v ? Number(v.statistics?.viewCount ?? 0) : null,
    likes: v ? Number(v.statistics?.likeCount ?? 0) : null,
    comentarios: v ? Number(v.statistics?.commentCount ?? 0) : null,
    privacidade: v?.status?.privacyStatus ?? "SUMIU DA API",
    uploadStatus: v?.status?.uploadStatus ?? null,
    podeIncorporar: v?.status?.embeddable ?? null,
    duracao: v?.contentDetails?.duration ?? null,
    restricaoRegiao: v?.contentDetails?.regionRestriction ?? null,
    titulo: (v?.snippet?.title ?? a.legenda ?? "").slice(0, 55),
  };
});

console.log(JSON.stringify(linhas, null, 1));

const comViews = linhas.filter((l) => l.views !== null);
const total = comViews.reduce((s, l) => s + l.views, 0);
console.log("\n=== RESUMO ===");
console.log("vídeos publicados :", alvos.length);
console.log("achados na API    :", comViews.length);
console.log("views totais      :", total);
console.log("views médias      :", comViews.length ? Math.round(total / comViews.length) : 0);
console.log("com 0 views       :", comViews.filter((l) => l.views === 0).length);
console.log("privacidades      :", JSON.stringify(
  comViews.reduce((acc, l) => ({ ...acc, [l.privacidade]: (acc[l.privacidade] ?? 0) + 1 }), {})
));

await sql.end();
