import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";

/**
 * Cria uma instância do cliente S3 configurada para Cloudflare R2.
 * Todas as credenciais lidas de process.env — nunca hardcoded.
 * region: "auto" é obrigatório para R2 (mesmo não sendo usada).
 */
function createR2Client(): S3Client {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;

  if (!accountId || !accessKeyId || !secretAccessKey) {
    throw new Error(
      "Variáveis de ambiente R2 não configuradas. Necessário: CLOUDFLARE_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY"
    );
  }

  return new S3Client({
    region: "auto",
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId,
      secretAccessKey,
    },
  });
}

/**
 * Faz upload de um arquivo para o bucket R2 e retorna a URL pública.
 *
 * @param key - Caminho do arquivo no bucket (ex: "media/test.txt")
 * @param body - Conteúdo do arquivo como Buffer
 * @param contentType - MIME type (ex: "image/png", "video/mp4", "text/plain")
 * @returns URL pública do arquivo (usa R2_PUBLIC_DOMAIN do env)
 */
export async function uploadToR2(
  key: string,
  body: Buffer,
  contentType: string
): Promise<string> {
  const r2 = createR2Client();
  const bucket = process.env.R2_BUCKET_NAME;
  const publicDomain = process.env.R2_PUBLIC_DOMAIN;

  if (!bucket) throw new Error("R2_BUCKET_NAME não configurado");
  if (!publicDomain) throw new Error("R2_PUBLIC_DOMAIN não configurado");

  await r2.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: body,
      ContentType: contentType,
    })
  );

  return `https://${publicDomain}/${key}`;
}
