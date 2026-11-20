import { describe, expect, it } from 'vitest';
import { SOCIAL_SIGN_IN_ERROR_MESSAGE, socialSignInErrorMessage } from './social-sign-in';

describe('W-68 — socialSignInErrorMessage', () => {
  it('retorno com error (ex.: 500 do servidor) → mensagem amigável', () => {
    expect(
      socialSignInErrorMessage({ data: null, error: { status: 500, message: 'db down' } }),
    ).toBe(SOCIAL_SIGN_IN_ERROR_MESSAGE);
  });

  it('não expõe detalhe técnico do erro', () => {
    const msg = socialSignInErrorMessage({ error: { status: 500, message: 'ECONNREFUSED neon' } });
    expect(msg).not.toMatch(/ECONNREFUSED|500|neon/);
    expect(msg).toContain('e-mail e senha');
  });

  it('sem URL de redirecionamento → mensagem amigável', () => {
    expect(socialSignInErrorMessage({ data: {}, error: null })).toBe(SOCIAL_SIGN_IN_ERROR_MESSAGE);
    expect(socialSignInErrorMessage({ data: { url: '' }, error: null })).toBe(
      SOCIAL_SIGN_IN_ERROR_MESSAGE,
    );
    expect(socialSignInErrorMessage({ data: null, error: null })).toBe(SOCIAL_SIGN_IN_ERROR_MESSAGE);
  });

  it('retorno ausente → mensagem amigável', () => {
    expect(socialSignInErrorMessage(undefined)).toBe(SOCIAL_SIGN_IN_ERROR_MESSAGE);
    expect(socialSignInErrorMessage(null)).toBe(SOCIAL_SIGN_IN_ERROR_MESSAGE);
  });

  it('sucesso com URL do provedor → null (mantém o loading até o redirect)', () => {
    expect(
      socialSignInErrorMessage({
        data: { url: 'https://accounts.google.com/o/oauth2/auth?x=1' },
        error: null,
      }),
    ).toBeNull();
  });
});
