import { afterEach, describe, expect, it } from 'vitest';
import { CallLimiter } from '../src/security/limits';
import { LatencyTracker, onFirstToken } from '../src/voice/latency';
import { FR_NUMBER, LocalServer, until, wait } from './support/fakeTwilio';

describe('call limits', () => {
  let server: LocalServer | undefined;
  afterEach(async () => {
    await server?.stop();
    server = undefined;
  });
  const activeCalls = async () => (await server!.getJson('/health')).activeCalls;

  it('holds a line for a caller who has not spoken, and frees it when they hang up', { timeout: 30_000 }, async () => {
    server = await LocalServer.start({ MAX_CONCURRENT_CALLS: '1' });
    const silent = await server.call({ from: '+447700900001' });
    await wait(100);
    expect(await activeCalls()).toBe(1);

    const refused = await server.call({ from: '+447700900002', to: FR_NUMBER });
    await until(() => refused.utterances().length > 0, 'the busy line');
    expect(refused.utterances()[0]).toContain('lignes sont occupées');
    refused.hangUp();
    await wait(100);
    expect(await activeCalls()).toBe(1);

    silent.hangUp();
    await wait(100);
    expect(await activeCalls()).toBe(0);
    const next = await server.call({ from: '+447700900003' });
    expect(await next.sayAndHear('I want to defend my quantum thesis', 2)).toHaveLength(2);
    next.hangUp();
  });

  it('counts silent calls in the hourly limit, for that caller only', { timeout: 40_000 }, async () => {
    server = await LocalServer.start({ MAX_CALLS_PER_CALLER_HOUR: '2' });
    for (let i = 0; i < 2; i++) {
      const silent = await server.call();
      await wait(100);
      expect(silent.utterances()).toEqual([]);
      silent.hangUp();
    }
    const refused = await server.call();
    await until(() => refused.utterances().length > 0, 'the busy line');
    expect(refused.utterances()[0]).toContain('lines are busy');

    const other = await server.call({ from: '+447700900999' });
    expect(await other.sayAndHear('I want to defend my quantum thesis', 2)).toHaveLength(2);
    other.hangUp();
    await until(() => refused.frames.at(-1)?.type === 'end', 'the refused call to end', 25_000);
    refused.hangUp();
  });

  it('counts a call once, from pick-up to the first words', () => {
    const limiter = new CallLimiter({ maxConcurrentCalls: 1, maxCallsPerCallerHour: 1, maxCallDurationSeconds: 60 });
    expect(limiter.tryAcquire('CA1', 'caller').ok).toBe(true);
    expect(limiter.tryAcquire('CA1', 'caller').ok).toBe(true);
    limiter.release('CA1');
    expect(limiter.tryAcquire('CA2', 'caller')).toMatchObject({ ok: false, reason: 'caller_hourly_limit_reached' });
  });
});

describe('answer latency', () => {
  it('reports percentiles, and nothing before the first turn', () => {
    const tracker = new LatencyTracker();
    expect(tracker.summary()).toEqual({ turns: 0, p50Ms: null, p95Ms: null });
    for (let ms = 100; ms >= 1; ms--) tracker.record(ms);
    expect(tracker.summary()).toEqual({ turns: 100, p50Ms: 50, p95Ms: 95 });
  });

  it('reports the first token once, and passes every token through', async () => {
    let reports = 0;
    const source = async function* () {
      yield* ['a', 'b', 'c'];
    };
    const out: string[] = [];
    for await (const token of onFirstToken(source(), () => (reports += 1))) out.push(token);
    expect(out).toEqual(['a', 'b', 'c']);
    expect(reports).toBe(1);
  });

  it('is published by the server after a debate turn', { timeout: 30_000 }, async () => {
    const server = await LocalServer.start({ RELAY_DEBUG: '1' });
    try {
      const call = await server.call();
      await call.sayAndHear('I want to defend my quantum thesis', 2);
      await call.sayAndHear('It relies on surface codes');
      const { latency } = (await server.getJson('/health')) as { latency: { turns: number; p95Ms: number } };
      expect(latency.turns).toBe(1);
      expect(latency.p95Ms).toBeLessThan(1000);
      call.send({ type: 'info', name: 'agentSpeaking', value: 'off' });
      await until(() => server.logs().includes('[Relay] {"type":"info"'), 'the logged frame');
      expect(server.logs()).not.toContain('surface codes');
      call.hangUp();
    } finally {
      await server.stop();
    }
  });
});
