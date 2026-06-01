// Testes do helper PURO de troca de código OAuth do Instagram.
// O helper vive em web/lib/instagram-oauth.ts; o runner vitest da raiz só
// inclui src/**/*.test.ts, então importamos por caminho relativo.
import { describe, it, expect, vi } from 'vitest';
import { exchangeCodeForAccount } from '../../web/lib/instagram-oauth';

// Helper: cria uma Response-like JSON com ok/status configuráveis.
function jsonResponse(body: unknown, init?: { ok?: boolean; status?: number }) {
  return {
    ok: init?.ok ?? true,
    status: init?.status ?? 200,
    statusText: 'OK',
    json: async () => body,
  } as unknown as Response;
}

const OPTS = {
  appId: 'app-123',
  appSecret: 'secret-xyz',
  redirectUri: 'http://localhost:3000/api/auth/instagram/callback',
};

describe('exchangeCodeForAccount', () => {
  it('caminho feliz: retorna token longo + conta IG business', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ access_token: 'short-token' }))
      .mockResolvedValueOnce(
        jsonResponse({ access_token: 'long-token', expires_in: 5184000 }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          data: [
            { id: 'page-1', name: 'Página Sem IG' },
            {
              id: 'page-2',
              name: 'Página Com IG',
              instagram_business_account: { id: 'ig-999', username: 'minha_conta' },
            },
          ],
        }),
      );

    const result = await exchangeCodeForAccount('code-abc', {
      ...OPTS,
      fetch: fetchMock as unknown as typeof fetch,
    });

    expect(result).toEqual({
      accessToken: 'long-token',
      expiresInSec: 5184000,
      platformAccountId: 'ig-999',
      username: 'minha_conta',
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    // Garante que o token não aparece na URL do me/accounts por engano de ordem.
    const accountsUrl = fetchMock.mock.calls[2][0] as string;
    expect(accountsUrl).toContain('access_token=long-token');
  });

  it('sem business account: lança erro', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ access_token: 'short-token' }))
      .mockResolvedValueOnce(jsonResponse({ access_token: 'long-token' }))
      .mockResolvedValueOnce(
        jsonResponse({ data: [{ id: 'page-1', name: 'Página Sem IG' }] }),
      );

    await expect(
      exchangeCodeForAccount('code-abc', {
        ...OPTS,
        fetch: fetchMock as unknown as typeof fetch,
      }),
    ).rejects.toThrow(/nenhuma conta Instagram business/i);
  });

  it('resposta não-ok na troca de code: lança erro', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      jsonResponse(
        { error: { message: 'Invalid code' } },
        { ok: false, status: 400 },
      ),
    );

    await expect(
      exchangeCodeForAccount('bad-code', {
        ...OPTS,
        fetch: fetchMock as unknown as typeof fetch,
      }),
    ).rejects.toThrow(/Invalid code/);
    // Não deve prosseguir para os demais fetches.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
