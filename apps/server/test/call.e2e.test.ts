import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FR_NUMBER, LocalServer, UK_NUMBER, until, wait, type FakeCall, type Frame } from './support/fakeTwilio';

const controlFrames = (call: FakeCall): Frame[] => call.frames.filter((f) => f.type !== 'text');

describe('a phone call, from the first webhook to hang-up', () => {
  let server: LocalServer;

  beforeAll(async () => {
    server = await LocalServer.start({ MAX_CALLS_PER_CALLER_HOUR: '100' });
  }, 30_000);
  afterAll(async () => {
    await server?.stop();
  });

  it('greets in English on +44 and in French on +33', async () => {
    const uk = await server.call({ to: UK_NUMBER });
    expect(uk.attribute('language')).toBe('en-GB');
    expect(uk.attribute('welcomeGreeting')).toContain('Welcome');
    const fr = await server.call({ to: FR_NUMBER });
    expect(fr.attribute('language')).toBe('fr-FR');
    expect(fr.attribute('welcomeGreeting')).toContain('Bienvenue');
    uk.hangUp();
    fr.hangUp();
  });

  it('refuses webhooks that Twilio did not sign', async () => {
    const res = await server.postWebhook('/twiml', { CallSid: 'CA1', From: '+447700900123', To: UK_NUMBER }, 'forged');
    expect(res.status).toBe(403);
  });

  it('hands over from the Switchboard voice to the persona voice, then the persona speaks', async () => {
    const call = await server.call();
    const [handoff, opener] = await call.sayAndHear('I want to defend my quantum thesis', 2);
    expect(handoff).toBe('Patching you through to Professor Curie.');
    expect(opener).toContain('textbook phrase');

    const swap = call.frames.findIndex((f) => f.type === 'config');
    expect(call.frames[swap]).toMatchObject({ language: { code: 'current', voice: 'en-GB-Chirp3-HD-Kore' } });
    // The handover line must be sent before the change, and the persona's first line after it
    expect(call.frames.slice(0, swap).map((f) => f.token)).toEqual([handoff]);
    call.hangUp();
  });

  it('only switches to locales declared when the call started', async () => {
    const call = await server.call();
    const declared = [...call.twiml.matchAll(/<Language [^>]*code="([^"]+)"/g)].map((m) => m[1]);
    expect(declared.sort()).toEqual(['en-US', 'fr-FR']);
    await call.sayAndHear('Pitching my startup', 2);
    await call.sayAndHear('Can we switch to French');
    expect(controlFrames(call).map((f) => f.ttsLanguage ?? (f.language as { voice: string }).voice)).toEqual([
      'en-US',
      'en-US-Chirp3-HD-Fenrir',
      'fr-FR',
      'fr-FR-Chirp3-HD-Fenrir',
    ]);
    call.hangUp();
  });

  it.each([
    ['the first line', 'I want to defend my quantum thesis', 2],
    ['a later reply', 'It relies on surface codes', 1],
  ])('stops talking when the caller interrupts %s', async (_name, prompt, cycle) => {
    const call = await server.call();
    if (cycle === 1) await call.sayAndHear('I want to defend my quantum thesis', 2);
    const start = call.frames.length;
    const spoken = () => call.frames.slice(start).filter((f) => f.type === 'text' && f.last === false).length;
    call.say(prompt);
    await until(() => spoken() >= 3, 'the reply to start');
    call.send({ type: 'interrupt', utteranceUntilInterrupt: 'You', durationUntilInterruptMs: 200 });
    await wait(60);
    const atInterrupt = call.frames.length;
    await wait(300);
    expect(call.frames).toHaveLength(atInterrupt);
    expect(call.frames.at(-1)).toMatchObject({ type: 'text', last: true });
    // and the conversation carries on
    expect(await call.sayAndHear('Let me finish, we measured 94% fidelity')).toHaveLength(1);
    call.hangUp();
  });

  it('asks again when the SMS answer is unclear, and lets the goodbye play before hanging up', { timeout: 20_000 }, async () => {
    const call = await server.call();
    await call.sayAndHear('I want to defend my quantum thesis', 2);
    const [, question] = await call.sayAndHear('I am done', 2);
    expect(question).toContain('Say yes or no');
    expect(await call.sayAndHear('What was the question')).toEqual([expect.stringContaining('Say yes or no')]);
    expect(await call.sayAndHear('No')).toEqual([expect.stringContaining('No text sent')]);
    expect((await server.getJson('/health')).activeCalls).toBeGreaterThan(0);
    // Speech over the goodbye must not start a second session
    const before = call.frames.length;
    call.say('Hello');
    await wait(200);
    expect(call.frames).toHaveLength(before);
    // With test credentials the REST hang-up fails, so the server falls back to `end`
    await until(() => call.frames.at(-1)?.type === 'end', 'the server to hang up', 12_000);
    call.hangUp();
  });

  it('warns once in ruthless mode before hanging up', async () => {
    const call = await server.call();
    await call.sayAndHear('Ruthless mode for my startup pitch', 2);
    const heard: string[] = [];
    // Mock evaluator flags answers under four words
    for (const answer of ['Trust me', 'Because', 'It works', 'Really']) {
      const start = call.frames.length;
      call.say(answer);
      await wait(900);
      heard.push(...call.utterances(start));
    }
    expect(heard.filter((u) => u.startsWith('Final warning'))).toHaveLength(1);
    expect(heard.at(-1)).toContain('This line is closed');
    call.hangUp();
  });

  it('recalls the weak point on the next call, and drops it when asked to forget', async () => {
    const from = '+447700900777';
    const first = await server.call({ from });
    await first.sayAndHear('I want to defend my quantum thesis', 2);
    await first.sayAndHear('It relies on surface codes to improve coherence');
    first.hangUp();
    await wait(200);

    const second = await server.call({ from });
    expect(second.attribute('welcomeGreeting')).toContain('Welcome back');
    await second.sayAndHear('Forget me');
    second.hangUp();
    await wait(200);

    const third = await server.call({ from });
    expect(third.attribute('welcomeGreeting')).not.toContain('Welcome back');
    third.hangUp();
  });

  it('frees the line once callers hang up', async () => {
    await wait(300);
    expect((await server.getJson('/health')).activeCalls).toBe(0);
  });
});
