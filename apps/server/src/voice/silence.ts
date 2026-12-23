/** Upper bound for one uninterrupted answer, in case the end-of-speech event never arrives. */
const MAX_CALLER_SPEECH_MS = 60_000;

/**
 * Fires once when the caller has said nothing for `timeoutMs` after the agent finished speaking.
 *
 * Twilio's speaker events give the real end of playback and keep a long answer from counting as
 * silence. If they never arrive, the estimated length of the agent's speech is used instead.
 */
export class SilenceWatchdog {
  private timer: NodeJS.Timeout | undefined;
  private waiting = false;
  private speechMs = 0;
  private agentIsSpeaking = false;

  constructor(
    private readonly onSilence: () => void,
    private readonly timeoutMs = 8000,
  ) {}

  /** The agent's turn has been sent and takes about `speechMs` to speak. */
  startWaiting(speechMs: number): void {
    this.waiting = true;
    this.speechMs = speechMs;
    this.schedule(speechMs + this.timeoutMs);
  }

  agentSpeaking(on: boolean): void {
    this.agentIsSpeaking = on;
    this.scheduleSilence();
  }

  callerSpeaking(on: boolean): void {
    if (on) {
      this.schedule(MAX_CALLER_SPEECH_MS);
    } else {
      this.scheduleSilence();
    }
  }

  cancel(): void {
    this.waiting = false;
    clearTimeout(this.timer);
  }

  private scheduleSilence(): void {
    this.schedule(this.agentIsSpeaking ? this.speechMs + this.timeoutMs : this.timeoutMs);
  }

  private schedule(delayMs: number): void {
    if (!this.waiting) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.waiting = false;
      this.onSilence();
    }, delayMs);
    this.timer.unref();
  }
}
