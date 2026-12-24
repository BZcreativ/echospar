export interface CallLimitsConfig {
  maxConcurrentCalls: number;
  maxCallsPerCallerHour: number;
  maxCallDurationSeconds: number;
}

export class CallLimiter {
  private readonly activeCalls = new Set<string>();
  private readonly callerHistory = new Map<string, number[]>();

  constructor(private readonly limits: CallLimitsConfig) {}

  /** Asking again for a call that already holds a line succeeds without counting it twice. */
  tryAcquire(callSid: string, callerHash: string, nowMs = Date.now()): { ok: boolean; reason?: string } {
    if (this.activeCalls.has(callSid)) return { ok: true };
    if (this.activeCalls.size >= this.limits.maxConcurrentCalls) {
      return { ok: false, reason: 'max_concurrent_calls_reached' };
    }
    const oneHourAgo = nowMs - 60 * 60 * 1000;
    const recent = (this.callerHistory.get(callerHash) ?? []).filter((ts) => ts >= oneHourAgo);
    if (recent.length >= this.limits.maxCallsPerCallerHour) {
      return { ok: false, reason: 'caller_hourly_limit_reached' };
    }
    recent.push(nowMs);
    this.callerHistory.set(callerHash, recent);
    this.activeCalls.add(callSid);
    return { ok: true };
  }

  release(callSid: string): void {
    this.activeCalls.delete(callSid);
  }

  activeCount(): number {
    return this.activeCalls.size;
  }

  scheduleMaxDuration(onExpire: () => void): NodeJS.Timeout {
    const timer = setTimeout(onExpire, this.limits.maxCallDurationSeconds * 1000);
    timer.unref();
    return timer;
  }
}
