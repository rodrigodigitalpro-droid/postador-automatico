import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { captureException } = vi.hoisted(() => ({ captureException: vi.fn() }));
vi.mock('@sentry/nextjs', () => ({ captureException }));

import { getAuthResend, googleProviderFromEnv, sendAuthEmail } from './auth-email';

const payload = { to: 'a@b.com', subject: 'Assunto', html: '<p>oi</p>' };

describe('W-52 — googleProviderFromEnv', () => {
  it('sem as duas credenciais: sem provedor Google', () => {
    expect(googleProviderFromEnv({})).toBeUndefined();
    expect(googleProviderFromEnv({ GOOGLE_CLIENT_ID: 'id' })).toBeUndefined();
    expect(googleProviderFromEnv({ GOOGLE_CLIENT_SECRET: 's' })).toBeUndefined();
  });
  it('com ID e SECRET: provedor Google configurado', () => {
    expect(googleProviderFromEnv({ GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 's' })).toEqual({
      google: { clientId: 'id', clientSecret: 's' },
    });
  });
});

describe('W-52 — sendAuthEmail', () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;
  const saved = process.env.RESEND_API_KEY;

  beforeEach(() => {
    captureException.mockReset();
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    errorSpy.mockRestore();
    if (saved === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = saved;
  });

  it('sem RESEND_API_KEY: getAuthResend lança só na chamada, não no import', () => {
    delete process.env.RESEND_API_KEY;
    expect(() => getAuthResend()).toThrow('RESEND_API_KEY');
  });

  it('sucesso: não registra alerta', async () => {
    const insert = vi.fn().mockResolvedValue(undefined);
    const send = vi.fn().mockResolvedValue({ data: { id: '1' }, error: null });
    await sendAuthEmail('verification', payload, insert, () => ({ emails: { send } }) as never);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ to: 'a@b.com' }));
    expect(insert).not.toHaveBeenCalled();
    expect(captureException).not.toHaveBeenCalled();
  });

  it('rejeição do Resend: Sentry + system_alerts (auth-email, userId null)', async () => {
    const insert = vi.fn().mockResolvedValue(undefined);
    const send = vi.fn().mockRejectedValue(new Error('rede caiu'));
    await sendAuthEmail('reset-password', payload, insert, () => ({ emails: { send } }) as never);
    expect(captureException).toHaveBeenCalledTimes(1);
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'auth-email', userId: null, severity: 'error', error: 'rede caiu' }),
    );
    // O e-mail do destinatário não vai pra linha operacional.
    expect(JSON.stringify(insert.mock.calls[0][0])).not.toContain('a@b.com');
  });

  it('Resend devolve { error } (ex.: 403 domínio): também registra', async () => {
    const insert = vi.fn().mockResolvedValue(undefined);
    const send = vi.fn().mockResolvedValue({ data: null, error: { message: 'domínio não verificado' } });
    await sendAuthEmail('verification', payload, insert, () => ({ emails: { send } }) as never);
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ error: 'domínio não verificado' }));
  });

  it('chave ausente (erro síncrono) e falha no insert: nunca rejeita', async () => {
    const insert = vi.fn().mockRejectedValue(new Error('db fora'));
    await expect(
      sendAuthEmail('verification', payload, insert, () => {
        throw new Error('RESEND_API_KEY não está configurada');
      }),
    ).resolves.toBeUndefined();
    expect(insert).toHaveBeenCalledTimes(1);
    expect(captureException).toHaveBeenCalledTimes(1);
  });
});
