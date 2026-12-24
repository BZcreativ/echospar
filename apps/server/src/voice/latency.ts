const MAX_SAMPLES = 500;

export interface LatencySummary {
  turns: number;
  p50Ms: number | null;
  p95Ms: number | null;
}

/**
 * How long the server takes to start answering: from Twilio's final transcript to the first token
 * sent back. The caller also waits for speech recognition before it and speech synthesis after it,
 * which only a real call can show.
 */
export class LatencyTracker {
  private readonly samples: number[] = [];

  record(ms: number): void {
    this.samples.push(ms);
    if (this.samples.length > MAX_SAMPLES) this.samples.shift();
  }

  summary(): LatencySummary {
    const sorted = [...this.samples].sort((a, b) => a - b);
    const percentile = (p: number) =>
      sorted.length ? Math.round(sorted[Math.ceil(sorted.length * p) - 1] ?? 0) : null;
    return { turns: sorted.length, p50Ms: percentile(0.5), p95Ms: percentile(0.95) };
  }
}

/** Passes a token stream through, reporting when its first token comes out. */
export async function* onFirstToken(stream: AsyncIterable<string>, report: () => void): AsyncIterable<string> {
  let started = false;
  for await (const token of stream) {
    if (!started) {
      started = true;
      report();
    }
    yield token;
  }
}
