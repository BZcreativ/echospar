import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CallerSessionSummary } from '@echospar/shared';
import { loadServerConfig } from '../src/config';
import { formatSmsDebrief } from '../src/messaging/debrief';
import { createSmsSender, type SmsClient } from '../src/messaging/sender';
import { parseSmsConsent } from '../src/state/machine';

const OWN = ['+447000000000', '+33600000000'];

describe('SMS debrief', () => {
  it.each([
    ['+33612345678', '+33600000000'],
    ['+447700900123', '+447000000000'],
    ['+15005550006', '+447000000000'],
  ])('texts %s from %s', async (to, from) => {
    const create = vi.fn(async () => ({}));
    await createSmsSender({ messages: { create } } as unknown as SmsClient, OWN)(to, 'Hello');
    expect(create).toHaveBeenCalledWith({ to, from, body: 'Hello' });
  });

  it('only invites a reply when inbound texts are handled', () => {
    const summary: CallerSessionSummary = {
      sessionId: 'S1',
      persona: 'curie',
      difficulty: 'pressure',
      endedAt: '2026-12-23T12:00:00.000Z',
      verdict: 'promising',
      scores: { clarity: 70, evidence: 50, logic: 60, resilience: 60 },
      caseStrength: 60,
      weakest_objection: 'No measured result.',
    };
    expect(formatSmsDebrief(summary, 'en')).toContain('Call back for your rematch');
    expect(formatSmsDebrief(summary, 'fr')).toContain('Rappelez pour votre revanche');
    expect(formatSmsDebrief(summary, 'en', true)).toContain('Reply REMATCH');
  });

  it('reads spoken national numbers in the country of the call language', () => {
    expect(parseSmsConsent('07700 900 123', undefined, 'en').number).toBe('+447700900123');
    expect(parseSmsConsent('06 12 34 56 78', undefined, 'fr').number).toBe('+33612345678');
    expect(parseSmsConsent('0033 6 12 34 56 78', undefined, 'en').number).toBe('+33612345678');
  });
});

describe('production secrets', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('refuses to start on the public placeholder secrets', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('ECHO_HASH_SALT', 'change-me-to-a-long-random-hex-string');
    expect(() => loadServerConfig()).toThrow('ECHO_HASH_SALT');
    vi.stubEnv('ECHO_HASH_SALT', 'a'.repeat(64));
    vi.stubEnv('WS_TOKEN_SECRET', 'b'.repeat(64));
    expect(loadServerConfig().echoHashSalt).toBe('a'.repeat(64));
  });
});
