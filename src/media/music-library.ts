// src/media/music-library.ts
//
// BIBLIOTECA DE TRILHAS POR MOOD (M-41)
//
// Fonte de música de fundo dos reels: faixas royalty-free hospedadas no R2
// do projeto, organizadas por mood em `music/<mood>/*.mp3`. A escolha do
// mood do dia vem do pulso de mercado (tendência de trilha por nicho —
// market-intel), com fallback para o mood padrão do nicho.
//
// POR QUE NÃO "música em alta" de verdade: as APIs oficiais de publicação
// (Meta/TikTok) NÃO permitem anexar faixas da biblioteca licenciada das
// plataformas, e embutir música comercial no arquivo de vídeo = post mudo,
// strike ou pior. A rota segura é espelhar o ESTILO em alta com trilhas
// royalty-free (Pixabay Music → R2, ação F-16 do fundador).
//
// FILOSOFIA DE FALHA (mesma do media-usage): este módulo nunca derruba a
// produção de mídia — qualquer falha resulta em null (vídeo sem música,
// comportamento histórico).

import {
  GetObjectCommand,
  ListObjectsV2Command,
  S3Client,
} from "@aws-sdk/client-s3";
import { getRecentlyUsed, recordUsage } from "./media-usage.js";

/** Moods da biblioteca — espelhados nas pastas `music/<mood>/` do R2. */
export const MUSIC_MOODS = [
  "energetic",
  "uplifting",
  "chill",
  "cinematic",
  "dark",
  "electronic",
  "acoustic",
] as const;

export type MusicMood = (typeof MUSIC_MOODS)[number];

const AUDIO_EXT = /\.(mp3|m4a|aac|ogg|wav)$/i;

/**
 * Normaliza um mood vindo de fora (IA, config) para um da biblioteca.
 * Aceita match exato ou por substring ("dark phonk" → "dark").
 * PURA. Retorna null quando não reconhece.
 */
export function normalizeMood(
  raw: string | null | undefined
): MusicMood | null {
  if (!raw) return null;
  const n = raw.trim().toLowerCase();
  if (!n) return null;
  for (const mood of MUSIC_MOODS) {
    if (n === mood || n.includes(mood)) return mood;
  }
  return null;
}

/**
 * Escolhe uma faixa do bucket: só arquivos de áudio, preferindo as que não
 * tocaram na janela anti-repetição; pool esgotado → repete (M-39: repetir é
 * melhor que não publicar). PURA. Null se o bucket não tem áudio.
 */
export function selectTrackKey(
  keys: string[],
  used: Set<string>
): string | null {
  const audio = keys.filter((k) => AUDIO_EXT.test(k));
  if (audio.length === 0) return null;
  const fresh = audio.filter((k) => !used.has(k));
  const pool = fresh.length > 0 ? fresh : audio;
  return pool[Math.floor(Math.random() * pool.length)];
}

/** Client R2 ou null se o ambiente não está configurado (nunca lança). */
function createR2(): { client: S3Client; bucket: string } | null {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  const bucket = process.env.R2_BUCKET_NAME;
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) return null;

  return {
    client: new S3Client({
      region: "auto",
      endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId, secretAccessKey },
    }),
    bucket,
  };
}

/**
 * Busca uma trilha tentando os moods NA ORDEM dada (primeiro válido com
 * faixa disponível vence). Registra o uso para a anti-repetição.
 * Nunca lança — null em qualquer falha.
 */
export async function fetchLibraryTrack(
  moodOrder: readonly (string | null | undefined)[]
): Promise<Buffer | null> {
  const r2 = createR2();
  if (!r2) {
    console.warn(
      "[music-library] ambiente R2 não configurado — vídeo sem música de fundo"
    );
    return null;
  }

  const used = await getRecentlyUsed("music-library");
  const tried = new Set<MusicMood>();

  for (const raw of moodOrder) {
    const mood = normalizeMood(typeof raw === "string" ? raw : null);
    if (!mood || tried.has(mood)) continue;
    tried.add(mood);

    try {
      const listed = await r2.client.send(
        new ListObjectsV2Command({
          Bucket: r2.bucket,
          Prefix: `music/${mood}/`,
        })
      );
      const keys = (listed.Contents ?? [])
        .map((o) => o.Key ?? "")
        .filter(Boolean);

      const key = selectTrackKey(keys, used);
      if (!key) continue;

      const obj = await r2.client.send(
        new GetObjectCommand({ Bucket: r2.bucket, Key: key })
      );
      const bytes = await obj.Body?.transformToByteArray();
      if (!bytes || bytes.length === 0) continue;

      await recordUsage("music-library", key);
      console.log(`[music-library] trilha selecionada: ${key} (mood: ${mood})`);
      return Buffer.from(bytes);
    } catch (err) {
      console.warn(
        `[music-library] falha no mood "${mood}" (${err instanceof Error ? err.message.slice(0, 120) : "erro"}) — tentando próximo`
      );
    }
  }

  console.warn(
    "[music-library] nenhuma trilha disponível na biblioteca (R2 music/<mood>/ vazio? ver ação F-16) — vídeo sem música"
  );
  return null;
}
