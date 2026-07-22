// web/lib/facebook-page-status.ts
//
// M-175c — STATUS REAL da Página do Facebook no card de conexões.
//
// O card mostrava o CTA de reconexão pra sempre (não há linha 'facebook' em
// social_accounts — a rede deriva da conexão do IG), mesmo depois do
// fundador reautorizar (caso real 22/07: "já reconectei mas ainda pede").
// Este helper pergunta à Graph API a VERDADE: com o token da conta IG, a
// Página vinculada aparece em /me/accounts com access_token (= permissão de
// publicar)? Sim → o card mostra "Conectado · <nome da Página>".
//
// Server-only (decripta token — NUNCA logar). Falha/timeout → null (o card
// cai no CTA de reconexão; nunca quebra a página).
import { decryptToken } from './token-crypto';

// Espelho da versão pinada do motor (src/publish/meta-api-version.ts) —
// mudam juntos.
const META_GRAPH_BASE = 'https://graph.facebook.com/v22.0';

export async function resolveLinkedFacebookPageName(
  encryptedAccessToken: string,
  igAccountId: string,
): Promise<string | null> {
  try {
    const token = decryptToken(encryptedAccessToken);
    const res = await fetch(
      `${META_GRAPH_BASE}/me/accounts?fields=id,name,access_token,instagram_business_account&limit=100&access_token=${encodeURIComponent(token)}`,
      { signal: AbortSignal.timeout(10_000), cache: 'no-store' },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      data?: Array<{
        name?: string;
        access_token?: string;
        instagram_business_account?: { id?: string };
      }>;
    };
    const pages = (data.data ?? []).filter((p) => p.access_token);
    const linked = pages.find(
      (p) => p.instagram_business_account?.id === igAccountId,
    );
    const chosen = linked ?? (pages.length === 1 ? pages[0] : undefined);
    return chosen?.name ?? null;
  } catch {
    return null;
  }
}
