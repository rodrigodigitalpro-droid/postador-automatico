import 'server-only';
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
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
