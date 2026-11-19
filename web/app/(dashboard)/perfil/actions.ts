'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'crypto';
import { auth } from '@/lib/auth';
import { db } from '@/lib/db';
import { users } from '@/db/schema';
import { presignVideoUpload } from '@/lib/r2-presign';
// W-50 — catch devolvem só mensagem escrita para o usuário (nunca err.message cru).
import { toUserMessage } from '@/lib/action-error';

// ============================================================
// W-42 — PERFIL DO USUÁRIO (nome + foto)
//
// getAvatarUploadUrl: presign de PUT pro R2 na chave avatars/{userId}/{uuid}.
//   Valida tipo (só imagem jpeg/png/webp) + tamanho (<= 5MB) no SERVIDOR.
//   O ContentLength é ASSINADO na URL → o R2 rejeita PUT acima do limite.
//
// updateProfile: valida name (1-120) + valida a imageUrl ESTRITAMENTE
//   (mesmo endurecimento do createVideoPost: host == R2_PUBLIC_DOMAIN, path
//   começa com /avatars/{userId}/, sem query/fragment/traversal) — sem SSRF
//   nem URL arbitrária — e grava em users.{name,image}. Revalida o layout
//   pra o sidebar refletir o novo nome/avatar.
// ============================================================

// Tipos de imagem aceitos para avatar → extensão usada na chave do R2.
const ALLOWED_AVATAR_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};
const MAX_AVATAR_BYTES = 5 * 1024 * 1024; // 5MB

export type GetAvatarUploadUrlResult =
  | { success: true; uploadUrl: string; publicUrl: string }
  | { success: false; error: string };

export async function getAvatarUploadUrl(
  contentType: string,
  contentLength: number,
): Promise<GetAvatarUploadUrlResult> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    redirect('/login');
  }
  const userId = session.user.id;

  // Aceita apenas imagem (defesa explícita: começa com 'image/' E está no mapa).
  const ext = contentType.startsWith('image/')
    ? ALLOWED_AVATAR_TYPES[contentType]
    : undefined;
  if (!ext) {
    return {
      success: false,
      error: 'Formato não suportado. Envie uma imagem JPG, PNG ou WEBP.',
    };
  }
  // Tamanho assinado na URL → o R2 rejeita PUT acima do limite (defesa server-side).
  if (
    !Number.isFinite(contentLength) ||
    contentLength <= 0 ||
    contentLength > MAX_AVATAR_BYTES
  ) {
    return { success: false, error: 'Imagem inválida ou muito grande (máx. 5MB).' };
  }

  try {
    const key = `avatars/${userId}/${randomUUID()}.${ext}`;
    const { uploadUrl, publicUrl } = await presignVideoUpload(
      key,
      contentType,
      contentLength,
    );
    return { success: true, uploadUrl, publicUrl };
  } catch (err) {
    return {
      success: false,
      error: toUserMessage(err, 'Erro ao preparar o upload.', 'getAvatarUploadUrl'),
    };
  }
}

const updateProfileSchema = z.object({
  name: z.string().trim().min(1, 'Informe seu nome').max(120, 'Nome muito longo (máx. 120)'),
  // Opcional: quando ausente/null, o avatar não é alterado.
  imageUrl: z.string().url().optional().nullable(),
});

export type UpdateProfileResult =
  | { success: true }
  | { success: false; error: string };

export async function updateProfile(rawData: unknown): Promise<UpdateProfileResult> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    redirect('/login');
  }
  const userId = session.user.id;

  const parsed = updateProfileSchema.safeParse(rawData);
  if (!parsed.success) {
    return { success: false, error: 'Dados inválidos — revise os campos.' };
  }
  const { name, imageUrl } = parsed.data;

  // Validação ESTRITA da imageUrl quando enviada (mesmo endurecimento do
  // createVideoPost): host EXATO do R2, caminho avatars/{userId}/, https,
  // sem query/fragment/traversal — não aceita URL arbitrária (anti-SSRF) nem
  // a chave de avatar de outro usuário (anti-IDOR).
  let image: string | undefined;
  if (imageUrl) {
    const publicDomain = process.env.R2_PUBLIC_DOMAIN;
    if (!publicDomain) {
      return { success: false, error: 'Armazenamento de imagem não configurado.' };
    }
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(imageUrl);
    } catch {
      return { success: false, error: 'Imagem inválida.' };
    }
    const prefix = `/avatars/${userId}/`;
    if (
      parsedUrl.protocol !== 'https:' ||
      parsedUrl.hostname !== publicDomain ||
      parsedUrl.search ||
      parsedUrl.hash ||
      parsedUrl.pathname.includes('..') ||
      !parsedUrl.pathname.startsWith(prefix)
    ) {
      return { success: false, error: 'Imagem inválida.' };
    }
    image = parsedUrl.toString();
  }

  try {
    // Ownership embutido no WHERE (anti-IDOR, mesmo padrão das demais actions).
    const updated = await db
      .update(users)
      .set({
        name,
        ...(image !== undefined ? { image } : {}),
        updatedAt: new Date(),
      })
      .where(eq(users.id, userId))
      .returning({ id: users.id });

    if (updated.length === 0) {
      return { success: false, error: 'Usuário não encontrado.' };
    }

    // Revalida o layout do dashboard → sidebar reflete o novo nome/avatar.
    revalidatePath('/', 'layout');
    revalidatePath('/perfil');
    return { success: true };
  } catch (err) {
    // Não vaza detalhe interno do banco pro cliente; loga server-side.
    console.error('[updateProfile] falha ao salvar:', err);
    return { success: false, error: 'Erro ao salvar o perfil. Tente novamente.' };
  }
}
