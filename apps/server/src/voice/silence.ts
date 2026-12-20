/**
 * Single resettable silence watchdog.
 * Armed ONLY while waiting for caller speech — disarmed during TTS playback,
 * SWITCHBOARD routing, PATCHING voice swap, and VERDICT_WRAPUP.
 */
export class SilenceWatchdog {
  private timer: NodeJS.Timeout | undefined;
  private armed = false;

  constructor(
    private readonly onSilence: () => void,
    private readonly timeoutMs = 8000,
  ) {}

  arm(): void {
    this.cancel();
    this.armed = true;
    this.timer = setTimeout(() => {
      this.armed = false;
      this.timer = undefined;
      this.onSilence();
    }, this.timeoutMs);
    this.timer.unref();
  }

  resetIfArmed(): void {
    if (this.armed) {
      this.arm();
    }
  }

  cancel(): void {
    this.armed = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
  }

  isArmed(): boolean {
    return this.armed;
  }
}
