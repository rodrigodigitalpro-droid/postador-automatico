import { describe, expect, it } from 'vitest';
import { isOnboardingCompleted, oauthReturnPath } from './oauth-return';

describe('W-56 — oauthReturnPath', () => {
  it('Instagram, onboarding pendente → volta ao wizard com ?ig', () => {
    expect(oauthReturnPath('instagram', 'connected', false)).toBe('/onboarding?ig=connected');
    expect(oauthReturnPath('instagram', 'denied', false)).toBe('/onboarding?ig=denied');
  });

  it('Instagram, onboarding concluído → dashboard com ?ig (não reabre o wizard)', () => {
    expect(oauthReturnPath('instagram', 'connected', true)).toBe('/dashboard?ig=connected');
    expect(oauthReturnPath('instagram', 'error', true)).toBe('/dashboard?ig=error');
  });

  it('Threads/YouTube, onboarding pendente → wizard com ?conn=<rede>_<status>', () => {
    expect(oauthReturnPath('threads', 'connected', false)).toBe('/onboarding?conn=threads_connected');
    expect(oauthReturnPath('youtube', 'no_refresh', false)).toBe('/onboarding?conn=youtube_no_refresh');
  });

  it('Threads/YouTube, onboarding concluído → /settings como antes', () => {
    expect(oauthReturnPath('threads', 'error', true)).toBe('/settings?conn=threads_error');
    expect(oauthReturnPath('youtube', 'connected', true)).toBe('/settings?conn=youtube_connected');
  });

  it('codifica o status (nunca injeta parâmetro extra)', () => {
    expect(oauthReturnPath('instagram', 'a&b=c', true)).toBe('/dashboard?ig=a%26b%3Dc');
  });
});

describe('W-56 — isOnboardingCompleted', () => {
  it('só true quando o campo é exatamente true', () => {
    expect(isOnboardingCompleted({ onboardingCompleted: true })).toBe(true);
    expect(isOnboardingCompleted({ onboardingCompleted: false })).toBe(false);
    expect(isOnboardingCompleted({})).toBe(false);
    expect(isOnboardingCompleted(null)).toBe(false);
    expect(isOnboardingCompleted(undefined)).toBe(false);
    expect(isOnboardingCompleted({ onboardingCompleted: 'true' })).toBe(false);
  });
});
