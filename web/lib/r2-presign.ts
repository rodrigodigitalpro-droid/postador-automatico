import 'server-only';
import {
  S3Client,
  PutObjectCommand,
  DeleteObjectsCommand,
  ListObjectsV2Command,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
// W-50 — mensagens de config ausente são escritas para o usuário (não genéricas).
import { UserFacingError } from '@/lib/action-error';

// ============================================================
// R2 PRESIGN (W-41) — gera URL pré-assinada para o navegador subir o vídeo
// DIRETO pro R2 (Cloudflare), sem passar pelo servidor (que tem limite de
// tamanho de corpo). Mesmas credenciais R2 do motor (env). server-only.
// ============================================================

function r2Client(): S3Client {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  if (!accountId || !accessKeyId || !secretAccessKey) {
    throw new UserFacingError(
      'Armazenamento de vídeo não configurado (faltam CLOUDFLARE_ACCOUNT_ID / R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY no ambiente do painel).',
    );
  }
  return new S3Client({
    region: 'auto',
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId, secretAccessKey },
  });
}

export interface PresignedUpload {
  uploadUrl: string;
  publicUrl: string;
  key: string;
}

/**
 * URL pré-assinada de PUT (10 min) + a URL pública final do objeto.
 * `contentLength` é assinado: o R2 REJEITA o PUT se o corpo não bater — limite
 * de tamanho aplicado no SERVIDOR (não só no cliente).
 */
export async function presignVideoUpload(
  key: string,
  contentType: string,
  contentLength: number,
): Promise<PresignedUpload> {
  const bucket = process.env.R2_BUCKET_NAME;
  const publicDomain = process.env.R2_PUBLIC_DOMAIN;
  if (!bucket || !publicDomain) {
    throw new UserFacingError(
      'Armazenamento de vídeo não configurado (faltam R2_BUCKET_NAME / R2_PUBLIC_DOMAIN no ambiente do painel).',
    );
  }
  const client = r2Client();
  const cmd = new PutObjectCommand({
    Bucket: bucket,
    Key: key,
    ContentType: contentType,
    ContentLength: contentLength,
  });
  const uploadUrl = await getSignedUrl(client, cmd, { expiresIn: 600 });
  return { uploadUrl, publicUrl: `https://${publicDomain}/${key}`, key };
}

// ============================================================
// W-53 — EXCLUSÃO DE CONTA (LGPD): apaga do R2 as mídias do usuário.
// `keys` = chaves vindas das publicações (já filtradas por r2KeysFromUrls) +
// tudo sob os prefixos por usuário que o painel cria nos presigns
// (uploads/{userId}/ no createVideoPost, avatars/{userId}/ no perfil).
// BEST-EFFORT: chamado DEPOIS do commit da exclusão no banco; nunca lança —
// falha (R2 não configurado, rede, permissão) só loga e segue.
// DeleteObjects aceita no máximo 1000 chaves por chamada.
// ============================================================
const R2_DELETE_BATCH = 1000;

export async function deleteR2Objects(
  userId: string,
  keys: ReadonlyArray<string>,
): Promise<{ deleted: number; failed: number }> {
  let deleted = 0;
  let failed = 0;
  const bucket = process.env.R2_BUCKET_NAME;
  if (!bucket) {
    console.error('[r2] W-53 — R2_BUCKET_NAME ausente; mídias do usuário não foram apagadas.');
    return { deleted, failed };
  }
  let client: S3Client;
  try {
    client = r2Client();
  } catch (err) {
    console.error('[r2] W-53 — R2 não configurado; mídias do usuário não foram apagadas:', err);
    return { deleted, failed };
  }

  const all = new Set(keys);
  // userId vem da sessão (Better Auth) — mesmo valor usado nas chaves dos presigns.
  for (const prefix of [`uploads/${userId}/`, `avatars/${userId}/`]) {
    try {
      let token: string | undefined;
      do {
        const listed = await client.send(
          new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token }),
        );
        for (const obj of listed.Contents ?? []) if (obj.Key) all.add(obj.Key);
        token = listed.IsTruncated ? listed.NextContinuationToken : undefined;
      } while (token);
    } catch (err) {
      console.error(`[r2] W-53 — falha ao listar ${prefix} (seguindo):`, err);
    }
  }

  const list = [...all];
  for (let i = 0; i < list.length; i += R2_DELETE_BATCH) {
    const batch = list.slice(i, i + R2_DELETE_BATCH);
    try {
      const res = await client.send(
        new DeleteObjectsCommand({
          Bucket: bucket,
          Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true },
        }),
      );
      const errs = res.Errors?.length ?? 0;
      failed += errs;
      deleted += batch.length - errs;
      if (errs) console.error(`[r2] W-53 — ${errs} objeto(s) não apagado(s) no lote`, res.Errors?.slice(0, 3));
    } catch (err) {
      failed += batch.length;
      console.error('[r2] W-53 — falha ao apagar lote (seguindo):', err);
    }
  }
  return { deleted, failed };
}
