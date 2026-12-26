import type { LLMProvider, StreamTurnRequest } from '@echospar/shared';
import { FIRST_TOKEN_TIMEOUT_MS } from './timeouts';
import { MockLLMProvider } from './mock';

/**
 * Streams a persona's reply for the voice call. If the model fails or stays silent before its
 * first word, the caller hears one of the `SAFE_MODE` lines instead of dead air.
 */
export function withBackupLines(
  llm: LLMProvider,
  firstTokenTimeoutMs = FIRST_TOKEN_TIMEOUT_MS,
): (req: StreamTurnRequest) => AsyncIterable<string> {
  const backup = new MockLLMProvider();

  return async function* (req) {
    const tooSlow = new AbortController();
    const timer = setTimeout(() => tooSlow.abort(new Error('no reply in time')), firstTokenTimeoutMs);
    let spoke = false;
    try {
      for await (const token of llm.streamTurn({ ...req, signal: AbortSignal.any([req.signal, tooSlow.signal]) })) {
        clearTimeout(timer);
        spoke = true;
        yield token;
      }
      if (!spoke) tooSlow.signal.throwIfAborted();
    } catch (err) {
      // A barge-in is not a failure, and half a reply is better left as it is than restarted
      if (req.signal.aborted) throw err;
      console.warn(`[LLM] ${llm.name} ${spoke ? 'broke off mid-reply' : 'failed, using a backup line'}:`, err);
    } finally {
      clearTimeout(timer);
    }
    if (!spoke && !req.signal.aborted) yield* backup.streamTurn(req);
  };
}
