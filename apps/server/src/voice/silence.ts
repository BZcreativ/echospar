import type { CallLanguage } from '@echospar/shared';

export function switchboardNudge(language: CallLanguage): string {
  return language === 'fr'
    ? 'Vous êtes toujours là ? Que défendez-vous aujourd’hui ?'
    : 'Still there? What are you defending today?';
}

export function lineBusy(language: CallLanguage): string {
  return language === 'fr'
    ? 'Toutes nos lignes sont occupées pour le moment. Rappelez un peu plus tard.'
    : 'All our lines are busy right now. Please call back a little later.';
}

export function silenceGoodbye(language: CallLanguage): string {
  return language === 'fr'
    ? 'Je ne vous entends plus, je libère la ligne. Rappelez quand vous serez prêt.'
    : 'I can no longer hear you, so I will free the line. Call back when you are ready.';
}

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
  private callerIsSpeaking = false;

  constructor(
    private readonly onSilence: () => void,
    private readonly timeoutMs = 8000,
  ) {}

  /** The agent's turn has been sent and takes about `speechMs` to speak. */
  startWaiting(speechMs: number): void {
    this.waiting = true;
    this.speechMs = speechMs;
    // A barge-in starts before the interrupted turn is over
    this.schedule(this.callerIsSpeaking ? MAX_CALLER_SPEECH_MS : speechMs + this.timeoutMs);
  }

  agentSpeaking(on: boolean): void {
    this.agentIsSpeaking = on;
    this.scheduleSilence();
  }

  callerSpeaking(on: boolean): void {
    this.callerIsSpeaking = on;
    this.scheduleSilence();
  }

  cancel(): void {
    this.callerIsSpeaking = false;
    this.waiting = false;
    clearTimeout(this.timer);
  }

  private scheduleSilence(): void {
    if (this.callerIsSpeaking) this.schedule(MAX_CALLER_SPEECH_MS);
    else this.schedule(this.agentIsSpeaking ? this.speechMs + this.timeoutMs : this.timeoutMs);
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
