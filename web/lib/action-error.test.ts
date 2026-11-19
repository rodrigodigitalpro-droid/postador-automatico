import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { captureException } = vi.hoisted(() => ({ captureException: vi.fn() }));
vi.mock('@sentry/nextjs', () => ({ captureException }));

import { UserFacingError, isUserFacingError, toUserMessage } from './action-error';

describe('W-50 — toUserMessage', () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    captureException.mockReset();
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    errorSpy.mockRestore();
  });

  it('UserFacingError: devolve a mensagem escrita para o usuário', () => {
    const msg = toUserMessage(
      new UserFacingError('Publicação não encontrada ou acesso negado'),
      'Erro ao salvar.',
      'updateCaption',
    );
    expect(msg).toBe('Publicação não encontrada ou acesso negado');
    expect(captureException).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledTimes(1);
  });

  it('Error comum (driver/Stripe/SDK): NÃO vaza a mensagem crua, usa o fallback', () => {
    const raw = new Error('relation "publications" does not exist (column user_id)');
    const msg = toUserMessage(raw, 'Erro ao salvar a legenda.', 'updateCaption');
    expect(msg).toBe('Erro ao salvar a legenda.');
    expect(msg).not.toContain('relation');
  });

  it('Error comum: loga com a tag e reporta ao Sentry', () => {
    const raw = new Error('boom');
    toUserMessage(raw, 'Falhou.', 'approvePublication');
    expect(errorSpy).toHaveBeenCalledWith('[approvePublication]', raw);
    expect(captureException).toHaveBeenCalledWith(raw, {
      tags: { action: 'approvePublication' },
    });
  });

  it('valor não-Error (string/objeto) também cai no fallback', () => {
    expect(toUserMessage('texto qualquer', 'Falhou.', 't')).toBe('Falhou.');
    expect(toUserMessage({ message: 'x' }, 'Falhou.', 't')).toBe('Falhou.');
    expect(toUserMessage(undefined, 'Falhou.', 't')).toBe('Falhou.');
  });

  it('Sentry lançando não derruba a action', () => {
    captureException.mockImplementation(() => {
      throw new Error('sentry fora');
    });
    expect(toUserMessage(new Error('x'), 'Falhou.', 't')).toBe('Falhou.');
  });

  it('isUserFacingError reconhece por name (cópia duplicada da classe)', () => {
    const dup = new Error('Mensagem para o usuário');
    dup.name = 'UserFacingError';
    expect(isUserFacingError(dup)).toBe(true);
    expect(toUserMessage(dup, 'Falhou.', 't')).toBe('Mensagem para o usuário');
    expect(isUserFacingError(new Error('x'))).toBe(false);
  });
});
