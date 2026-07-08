import { and, desc, eq, isNotNull } from 'drizzle-orm';
import { db } from '@/lib/db';
import { publications, socialAccounts, brandStrategies, users } from '@/db/schema';
import { strategySchema, type Strategy } from '@/lib/strategy-synth';
import { captionToTitle, normalizeUrlForMatch } from '@/lib/link-page-format';

// Re-exporta os helpers puros para quem já importava de link-page (e testes).
export { captionToTitle, normalizeUrlForMatch };

// ============================================================
// M-114 #link-page — DADOS DA PÁGINA DE LINKS PÚBLICA (/links/[handle])
//
// A página de links pública do Postador substitui linktree/beacons usando os
// links RASTREADOS que já existem (publications.shortCode → /r/{code} conta o
// clique no funil de conversão da Fase 4).
//
// HONESTIDADE (M-114): tudo aqui é público — só o que já aparece no perfil da
// pessoa. Nenhum dado privado, nenhum link inventado. Um item só existe se há
// um trackedUrl REAL por trás dele. Se a oferta da estratégia não tem URL
// própria (destinationUrl), o card da oferta é OMITIDO — nunca fabricamos link.
// ============================================================

/** Quantos posts recentes viram botões na página (contrato do escopo). */
const MAX_ITEMS = 8;

export type LinkPageItem = {
  /** shortCode do post — usado como key e para montar /r/{code}. */
  code: string;
  /** Título curto derivado da 1ª frase do caption (fallback genérico). */
  title: string;
  /** href relativo do redirecionador rastreável (conta clique no funil). */
  href: string;
};

export type LinkPageOffer = {
  title: string;
  description: string;
  /** href do link RASTREÁVEL da oferta (/r/{code}) — nunca a URL crua. */
  href: string;
};

export type LinkPageData = {
  account: {
    /** Nome de exibição (nome do dono da conta). */
    name: string;
    /** @handle sem o "@" (o username da rede). */
    handle: string;
  };
  /** Card da oferta em destaque — só quando há oferta COM link real. */
  offer: LinkPageOffer | null;
  /** Últimos posts publicados com link rastreável, mais recentes primeiro. */
  items: LinkPageItem[];
};

/**
 * Parseia a estratégia salva (JSON string) com o mesmo schema do resto do app.
 * JSON inválido / fora do contrato → null (falha graciosa: a página renderiza
 * sem o card da oferta em vez de quebrar).
 */
function parseStrategy(json: string | null): Strategy | null {
  if (!json) return null;
  try {
    const result = strategySchema.safeParse(JSON.parse(json));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

/**
 * Monta os dados públicos da página de links a partir do @handle da rede.
 *
 * @param handle username da conta na rede (com ou sem "@" — normalizamos).
 * @returns dados públicos ou null se o handle não bate com nenhuma conta ativa.
 */
export async function getLinkPageData(handle: string): Promise<LinkPageData | null> {
  const normalized = (handle ?? '').trim().replace(/^@+/, '');
  if (!normalized) return null;

  // 1) Conta ativa cujo platform_username casa com o handle (+ nome do dono).
  //    Handle é público; comparação exata (case-sensitive como a rede guarda).
  let account: { userId: string; name: string; handle: string } | null = null;
  try {
    const [row] = await db
      .select({
        userId: socialAccounts.userId,
        name: users.name,
        handle: socialAccounts.platformUsername,
      })
      .from(socialAccounts)
      .innerJoin(users, eq(socialAccounts.userId, users.id))
      .where(
        and(
          eq(socialAccounts.platform, 'instagram'),
        eq(socialAccounts.platformUsername, normalized),
          eq(socialAccounts.isActive, true),
        ),
      )
      .limit(1);
    if (row?.handle) {
      account = { userId: row.userId, name: row.name, handle: row.handle };
    }
  } catch (err) {
    // Falha graciosa: sem conta → página 404 (notFound no componente).
    console.error('[link-page] falha ao resolver handle', normalized, err);
    return null;
  }

  if (!account) return null;

  // 2) Oferta da estratégia ATIVA do dono — só vira card se tiver link real.
  let offer: LinkPageOffer | null = null;
  try {
    const [strategyRow] = await db
      .select({ strategy: brandStrategies.strategy })
      .from(brandStrategies)
      .where(
        and(
          eq(brandStrategies.userId, account.userId),
          eq(brandStrategies.status, 'active'),
        ),
      )
      .limit(1);

    const strategy = parseStrategy(strategyRow?.strategy ?? null);
    // Só há card se a oferta EXISTE E tem destinationUrl (link real da oferta).
    // Sem URL própria → omitimos (M-114: NUNCA inventar link).
    if (strategy?.offer?.what && strategy.destinationUrl) {
      // Achamos um post do dono cujo trackedUrl aponta pra essa mesma oferta
      // (destinationUrl é a base do trackedUrl com UTMs). Assim o clique da
      // oferta também entra no funil rastreado — em vez de linkar a URL crua.
      const offerHref = await resolveOfferHref(account.userId, strategy.destinationUrl);
      if (offerHref) {
        offer = {
          title: strategy.offer.what,
          description: strategy.icp?.transformation ?? strategy.offer.monetization ?? '',
          href: offerHref,
        };
      }
    }
  } catch (err) {
    // Oferta é opcional: falhar aqui não derruba a página.
    console.error('[link-page] falha ao carregar oferta', account.userId, err);
  }

  // 3) Últimos posts publicados com shortCode + trackedUrl reais.
  let items: LinkPageItem[] = [];
  try {
    const rows = await db
      .select({
        code: publications.shortCode,
        caption: publications.caption,
      })
      .from(publications)
      .where(
        and(
          eq(publications.userId, account.userId),
          eq(publications.status, 'published'),
          isNotNull(publications.shortCode),
          isNotNull(publications.trackedUrl),
        ),
      )
      .orderBy(desc(publications.publishedAt))
      .limit(MAX_ITEMS);

    items = rows
      .filter((r): r is { code: string; caption: string | null } => !!r.code)
      .map((r) => ({
        code: r.code,
        title: captionToTitle(r.caption),
        href: `/r/${r.code}`,
      }));
  } catch (err) {
    console.error('[link-page] falha ao carregar posts', account.userId, err);
  }

  return {
    account: { name: account.name, handle: account.handle },
    offer,
    items,
  };
}

/**
 * Acha o link RASTREÁVEL (/r/{code}) de um post do dono cujo trackedUrl aponta
 * para a URL da oferta — assim o clique no card da oferta também cai no funil.
 * Se nenhum post rastreia essa oferta, devolvemos null (o card é omitido: não
 * expomos a URL crua nem inventamos rastreio).
 */
async function resolveOfferHref(
  userId: string,
  destinationUrl: string,
): Promise<string | null> {
  try {
    const rows = await db
      .select({
        code: publications.shortCode,
        trackedUrl: publications.trackedUrl,
      })
      .from(publications)
      .where(
        and(
          eq(publications.userId, userId),
          eq(publications.status, 'published'),
          isNotNull(publications.shortCode),
          isNotNull(publications.trackedUrl),
        ),
      )
      .orderBy(desc(publications.publishedAt))
      .limit(50);

    const target = normalizeUrlForMatch(destinationUrl);
    for (const r of rows) {
      if (r.code && r.trackedUrl && normalizeUrlForMatch(r.trackedUrl) === target) {
        return `/r/${r.code}`;
      }
    }
    return null;
  } catch {
    return null;
  }
}
