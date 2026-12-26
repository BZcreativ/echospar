import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FR_NUMBER, LocalServer, until, wait, type FakeCall } from './support/fakeTwilio';

const TIMEOUT_MS = 1000;

const speaking = (call: FakeCall, name: 'agentSpeaking' | 'clientSpeaking', value: 'on' | 'off') =>
  call.send({ type: 'info', name, value });

/** Lets the agent finish talking, then returns what a silent caller hears next. */
async function staySilent(call: FakeCall): Promise<string> {
  const start = call.frames.length;
  await wait(50);
  speaking(call, 'agentSpeaking', 'off');
  await until(() => call.utterances(start).length > 0, 'a reaction to the silence', TIMEOUT_MS + 1500);
  return call.utterances(start).join(' ');
}

describe('silences around the edges of a call', () => {
  let server: LocalServer;

  beforeAll(async () => {
    server = await LocalServer.start({ SILENCE_TIMEOUT_SECONDS: '1', MAX_CALLS_PER_CALLER_HOUR: '100' });
  }, 30_000);
  afterAll(async () => {
    await server?.stop();
  });

  it('prompts a caller who says nothing after the greeting, then says goodbye and hangs up', { timeout: 20_000 }, async () => {
    const call = await server.call();
    expect(await staySilent(call)).toContain('What are you defending today?');
    expect(await staySilent(call)).toContain('free the line');
    await until(() => call.frames.at(-1)?.type === 'end', 'the server to hang up', 12_000);
    call.hangUp();
  });

  it('does not talk over the greeting, and prompts in French on +33', async () => {
    const call = await server.call({ to: FR_NUMBER });
    await wait(TIMEOUT_MS * 2);
    expect(call.utterances()).toEqual([]);
    expect(await staySilent(call)).toContain('Que défendez-vous');
    call.hangUp();
  });

  it('starts the call when the caller speaks during that goodbye', { timeout: 20_000 }, async () => {
    const call = await server.call();
    await staySilent(call);
    await staySilent(call);
    const [handoff] = await call.sayAndHear('I want to defend my quantum thesis', 2);
    expect(handoff).toContain('Professor Curie');
    await wait(8000);
    expect(call.frames.some((f) => f.type === 'end')).toBe(false);
    call.hangUp();
  });

  it('caps the call duration before the first word too', { timeout: 30_000 }, async () => {
    const strict = await LocalServer.start({ MAX_CALL_DURATION_SECONDS: '1' });
    try {
      const call = await strict.call();
      await until(() => call.frames.at(-1)?.type === 'end', 'the server to hang up');
      call.hangUp();
    } finally {
      await strict.stop();
    }
  });

  it('prompts after a barge-in that leads nowhere', async () => {
    const call = await server.call();
    await call.sayAndHear('I want to defend my quantum thesis', 2);
    const start = call.frames.length;
    call.say('It relies on surface codes');
    await until(() => call.frames.slice(start).filter((f) => f.last === false).length >= 3, 'the reply to start');
    call.send({ type: 'interrupt', utteranceUntilInterrupt: 'You', durationUntilInterruptMs: 200 });
    await until(() => call.utterances(start).some((u) => u.includes('Silence is not evidence')), 'a prompt', 4000);
    call.hangUp();
  });

  it('never prompts a caller who is mid-sentence after a barge-in', async () => {
    const call = await server.call();
    await call.sayAndHear('I want to defend my quantum thesis', 2);
    const start = call.frames.length;
    speaking(call, 'agentSpeaking', 'on');
    speaking(call, 'clientSpeaking', 'on');
    call.send({ type: 'interrupt', utteranceUntilInterrupt: 'You', durationUntilInterruptMs: 200 });
    speaking(call, 'agentSpeaking', 'off');
    await wait(TIMEOUT_MS * 2.5);
    expect(call.utterances(start)).toEqual([]);
    call.hangUp();
  });

  it('counts partial transcripts as speech when Twilio sends no speaker events', async () => {
    const call = await server.call();
    await call.sayAndHear('I want to defend my quantum thesis', 2);
    speaking(call, 'agentSpeaking', 'off');
    const start = call.frames.length;
    call.send({ type: 'prompt', voicePrompt: 'Well, the error', lang: 'en-GB', last: false });
    await wait(TIMEOUT_MS * 2.5);
    expect(call.utterances(start)).toEqual([]);
    call.hangUp();
  });

  it('lets the last reply finish before the goodbye and the hang-up', { timeout: 40_000 }, async () => {
    const call = await server.call();
    await call.sayAndHear('I want to defend my quantum thesis', 2);
    const [reply = '', goodbye = ''] = await call.sayAndHear('I am done', 2);
    const heardAt = Date.now();
    await until(() => call.frames.at(-1)?.type === 'end', 'the server to hang up', 30_000);
    // 60 ms per character is brisk speech: the line must stay open at least that long
    expect(Date.now() - heardAt).toBeGreaterThan((reply.length + goodbye.length) * 60);
    call.hangUp();
  });

  it('speaks a backup line, then still watches for silence, when the language model fails', { timeout: 30_000 }, async () => {
    const offline = await LocalServer.start({
      SILENCE_TIMEOUT_SECONDS: '1',
      LLM_PROVIDER: 'openai',
      OPENAI_API_KEY: 'local-test-key',
      // Every model request fails without leaving the machine
      NODE_OPTIONS: '--import=data:text/javascript,globalThis.fetch=async()=>{throw(new(Error)("offline"))}',
    });
    try {
      const call = await offline.call();
      const [, opener] = await call.sayAndHear('I want to defend my quantum thesis', 2);
      expect(opener).toContain('textbook phrase');
      expect(await staySilent(call)).toContain('Silence is not evidence');
      call.hangUp();
    } finally {
      await offline.stop();
    }
  });
});
