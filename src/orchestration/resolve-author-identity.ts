// M-113 — resolvedor COMPARTILHADO da identidade do autor (nome + avatar).
// Extraído do padrão do carousel-task (W-28/M-107) para o gabarito visual único:
// TODO formato com chip de identidade (carrossel, imagem única, capa de
// talking-head) resolve avatar/nome pelo MESMO caminho. Best-effort: qualquer
// falha → { } (o renderer cai no losango+@handle, gracioso).
import { eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { socialAccounts } from "../db/schema.js";
import { decryptToken } from "../crypto/token-crypto.js";
import {
  fetchInstagramProfile,
  downloadAvatarToTemp,
} from "../publish/instagram-profile.js";
import type { ClientConfig } from "../schemas/client-config.js";

export interface AuthorIdentity {
  authorName?: string;
  /** Caminho temp do avatar baixado — o CALLER deve dar unlink no finally. */
  avatarPath?: string;
}

export async function resolveAuthorIdentity(
  config: ClientConfig
): Promise<AuthorIdentity> {
  try {
    // Token do BANCO primeiro (fluxo SaaS, criptografado); env é o modo
    // single-client. Espelha o carousel-task — sem isso o avatar cai no
    // monograma no SaaS.
    let token: string | undefined;
    if (config.socialAccountId) {
      try {
        const [acc] = await db
          .select({ accessToken: socialAccounts.accessToken })
          .from(socialAccounts)
          .where(eq(socialAccounts.id, config.socialAccountId))
          .limit(1);
        if (acc?.accessToken) token = decryptToken(acc.accessToken);
      } catch {
        // segue pro env
      }
    }
    if (!token && config.instagram.accessTokenEnvVar) {
      token = process.env[config.instagram.accessTokenEnvVar];
    }
    if (!token) return { authorName: config.instagramHandle };

    const profile = await fetchInstagramProfile(config.instagram.pageId, token);
    if (!profile) return { authorName: config.instagramHandle };

    const identity: AuthorIdentity = {
      authorName: profile.name || profile.username || config.instagramHandle,
    };
    if (profile.profilePictureUrl) {
      identity.avatarPath = await downloadAvatarToTemp(
        profile.profilePictureUrl
      );
    }
    return identity;
  } catch {
    return { authorName: config.instagramHandle };
  }
}
