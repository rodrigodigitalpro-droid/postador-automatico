// scripts/upload-music.mjs — F-16: sobe a biblioteca de trilhas local pro R2.
//
// Lê os .mp3 de  Desktop/music/<mood>/  e envia pro bucket R2 em  music/<mood>/
// (de onde o motor lê via music-library.ts). Idempotente: pula o que já está no
// R2, então pode rodar de novo quando você adicionar mais faixas.
//
// Requer no .env (raiz): CLOUDFLARE_ACCOUNT_ID, R2_ACCESS_KEY_ID,
// R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME (as MESMAS que estão no motor/Trigger.dev).
//
// Uso:  node scripts/upload-music.mjs
import {
  S3Client,
  PutObjectCommand,
  ListObjectsV2Command,
} from "@aws-sdk/client-s3";
import { readFileSync, readdirSync } from "fs";
import { join } from "path";

const MUSIC_DIR = "C:/Users/Rodrigo Felix/Desktop/music";
const MOODS = [
  "energetic",
  "uplifting",
  "chill",
  "cinematic",
  "dark",
  "electronic",
  "acoustic",
];
const AUDIO = /\.(mp3|m4a|aac|ogg|wav)$/i;
const CONTENT_TYPE = {
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  aac: "audio/aac",
  ogg: "audio/ogg",
  wav: "audio/wav",
};

// --- carrega o .env raiz ---
const env = {};
for (const line of readFileSync(".env", "utf8").split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m) env[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
}
const NEED = [
  "CLOUDFLARE_ACCOUNT_ID",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "R2_BUCKET_NAME",
];
const missing = NEED.filter((k) => !env[k]);
if (missing.length) {
  console.error(
    `\n[upload-music] Faltam no .env raiz: ${missing.join(", ")}\n` +
      `Copie esses valores do env do MOTOR (Trigger.dev) pro arquivo .env e rode de novo.\n`
  );
  process.exit(1);
}

const client = new S3Client({
  region: "auto",
  endpoint: `https://${env.CLOUDFLARE_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  credentials: {
    accessKeyId: env.R2_ACCESS_KEY_ID,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY,
  },
});
const bucket = env.R2_BUCKET_NAME;

let total = 0,
  sent = 0,
  skipped = 0,
  failed = 0;

for (const mood of MOODS) {
  const dir = join(MUSIC_DIR, mood);
  let files = [];
  try {
    files = readdirSync(dir).filter((f) => AUDIO.test(f));
  } catch {
    console.log(`[${mood}] (pasta local não encontrada — pulando)`);
    continue;
  }

  // o que já está no R2 (idempotência)
  const existing = new Set();
  let tokenC;
  do {
    const l = await client.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: `music/${mood}/`,
        ContinuationToken: tokenC,
      })
    );
    for (const o of l.Contents ?? []) existing.add(o.Key);
    tokenC = l.IsTruncated ? l.NextContinuationToken : undefined;
  } while (tokenC);

  console.log(
    `\n[${mood}] ${files.length} locais · ${existing.size} já no R2`
  );
  for (const f of files) {
    total++;
    const key = `music/${mood}/${f}`;
    if (existing.has(key)) {
      skipped++;
      continue;
    }
    try {
      const ext = f.split(".").pop().toLowerCase();
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: readFileSync(join(dir, f)),
          ContentType: CONTENT_TYPE[ext] ?? "audio/mpeg",
        })
      );
      sent++;
      if (sent % 10 === 0) console.log(`  ...${sent} enviados`);
    } catch (e) {
      failed++;
      console.error(`  FALHA ${key}: ${e.message}`);
    }
  }
}

console.log(
  `\n=== FIM ===\n  total: ${total}\n  enviados: ${sent}\n  já existiam: ${skipped}\n  falhas: ${failed}`
);
