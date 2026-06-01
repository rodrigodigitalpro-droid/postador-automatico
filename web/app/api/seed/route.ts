import { NextRequest, NextResponse } from 'next/server';
import { headers } from 'next/headers';
import { auth } from '@/lib/auth';
import { db } from '@/lib/db';
import { publications, socialAccounts } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { encryptToken } from '@/lib/token-crypto';

// Rota somente para desenvolvimento — seed de dados de teste
export async function GET(_request: NextRequest) {
  if (process.env.NODE_ENV !== 'development') {
    return NextResponse.json({ error: 'Disponível apenas em desenvolvimento' }, { status: 403 });
  }

  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });
  }

  const userId = session.user.id;

  // Buscar primeira socialAccount do usuário
  const [socialAccount] = await db
    .select()
    .from(socialAccounts)
    .where(eq(socialAccounts.userId, userId))
    .limit(1);

  if (!socialAccount) {
    return NextResponse.json(
      { error: 'Nenhuma conta social encontrada. Complete o onboarding primeiro.' },
      { status: 400 },
    );
  }

  const socialAccountId = socialAccount.id;

  // Grava um accessToken de teste CIFRADO em repouso (AES-256-GCM) para manter
  // o pipeline consistente com dados criptografados. O publish-approved decifra
  // com decryptToken antes de usar. NUNCA logar o token.
  await db
    .update(socialAccounts)
    .set({ accessToken: encryptToken('SEED_TEST_TOKEN') })
    .where(eq(socialAccounts.id, socialAccountId));

  // Verificar se já existem publicações de seed para não duplicar
  const existing = await db
    .select({ id: publications.id })
    .from(publications)
    .where(eq(publications.userId, userId))
    .limit(1);

  if (existing.length > 0) {
    return NextResponse.json({
      message: 'Dados de seed já existem para este usuário. Nenhuma inserção realizada.',
      count: 0,
    });
  }

  const now = new Date();

  const seedPublications = [
    {
      id: `seed-${userId}-1`,
      userId,
      socialAccountId,
      format: 'image',
      caption:
        'Dica do dia: comece sua manhã com 10 minutos de respiração consciente. Pequenos hábitos transformam grandes resultados. Qual é o seu ritual matinal? 🌅',
      hashtags: '#bemestar #habitos #mindfulness #vidaSaudavel #manha',
      mediaUrl: 'https://images.unsplash.com/photo-1506905925346-21bda4d32df4?w=800&q=80',
      status: 'draft' as const,
      scheduledFor: null,
      failureReason: null,
      createdAt: new Date(now.getTime() - 1000 * 60 * 60 * 2),
      updatedAt: new Date(now.getTime() - 1000 * 60 * 60 * 2),
    },
    {
      id: `seed-${userId}-2`,
      userId,
      socialAccountId,
      format: 'image',
      caption:
        '3 razões para investir em sua saúde hoje:\n\n1️⃣ Energia para realizar seus sonhos\n2️⃣ Clareza mental para tomar boas decisões\n3️⃣ Mais anos ao lado de quem você ama\n\nSaúde não é gasto — é investimento.',
      hashtags: '#saude #investimento #qualidadeDeVida #longlife',
      mediaUrl: 'https://images.unsplash.com/photo-1571019614242-c5c5dee9f50b?w=800&q=80',
      status: 'pending' as const,
      scheduledFor: new Date(now.getTime() + 1000 * 60 * 60 * 24),
      failureReason: null,
      createdAt: new Date(now.getTime() - 1000 * 60 * 60 * 5),
      updatedAt: new Date(now.getTime() - 1000 * 60 * 60 * 5),
    },
    {
      id: `seed-${userId}-3`,
      userId,
      socialAccountId,
      format: 'carousel',
      caption:
        '5 erros que sabotam o seu emagrecimento (e como corrigir hoje). Deslize para descobrir qual deles você ainda comete →',
      hashtags: '#emagrecimento #dieta #saude #habitos #carrossel',
      mediaUrl: null,
      // Textos dos slides do carrossel (JSON array de strings): capa com hook,
      // 4 slides de conteúdo, 1 CTA. Demonstra o preview interativo.
      slides: JSON.stringify([
        '5 erros que sabotam o seu emagrecimento',
        'Pular o café da manhã: você chega faminto ao almoço e come o dobro.',
        'Cortar carboidratos totalmente: gera compulsão e te faz desistir na primeira semana.',
        'Beber pouca água: a sede é confundida com fome o dia inteiro.',
        'Dormir mal: noites curtas aumentam o hormônio da fome no dia seguinte.',
        'Salve este post e comece corrigindo UM erro hoje.',
      ]),
      status: 'draft' as const,
      scheduledFor: null,
      failureReason: null,
      createdAt: new Date(now.getTime() - 1000 * 60 * 60 * 8),
      updatedAt: new Date(now.getTime() - 1000 * 60 * 60 * 8),
    },
    {
      id: `seed-${userId}-4`,
      userId,
      socialAccountId,
      format: 'image',
      caption:
        'Você sabia que 15 minutos de caminhada por dia reduz em 30% o risco de doenças cardiovasculares? Movimento é remédio. Levante-se agora e dê 10 passos. Só isso. Comece pequeno.',
      hashtags: '#caminhada #movimento #prevencao #coracaoSaudavel #dicaDeSaude',
      mediaUrl: 'https://images.unsplash.com/photo-1476480862126-209bfaa8edc8?w=800&q=80',
      status: 'approved' as const,
      scheduledFor: new Date(now.getTime() + 1000 * 60 * 60 * 48),
      failureReason: null,
      createdAt: new Date(now.getTime() - 1000 * 60 * 60 * 24),
      updatedAt: new Date(now.getTime() - 1000 * 60 * 30),
    },
    {
      id: `seed-${userId}-5`,
      userId,
      socialAccountId,
      format: 'image',
      caption: 'Publicação que falhou ao ser enviada — útil para testar o estado de erro na fila.',
      hashtags: '#teste #desenvolvimento',
      mediaUrl: null,
      status: 'failed' as const,
      scheduledFor: new Date(now.getTime() - 1000 * 60 * 60 * 3),
      failureReason: 'Token de acesso expirado. Reconecte sua conta do Instagram.',
      createdAt: new Date(now.getTime() - 1000 * 60 * 60 * 26),
      updatedAt: new Date(now.getTime() - 1000 * 60 * 60 * 3),
    },
  ];

  await db.insert(publications).values(seedPublications);

  return NextResponse.json({
    message: '5 publicações de seed criadas com sucesso',
    count: 5,
    socialAccountId,
    statuses: ['draft', 'draft', 'pending', 'approved', 'failed'],
  });
}
