import type { WebSocket } from 'ws';
import type { CallLanguage } from '@echospar/shared';
import { sendRawLine, watchRelayFrames } from './cr-config';
import { SilenceWatchdog, lineBusy, silenceGoodbye, switchboardNudge } from './silence';
import { estimateSpeechMs } from './speech';

export interface GreetingGuardOptions {
  timeoutMs: number;
  /** What Twilio is reading out when the call starts. */
  describeCall: (callSid: string) => { greeting: string; language: CallLanguage };
  /** Takes a line for this call; false when the call limits are reached. */
  admit: (callSid: string, from: string | undefined) => boolean;
  scheduleMaxDuration: (onExpire: () => void) => NodeJS.Timeout;
  hangUp: (callSid: string, ws: WebSocket) => void;
  onClosed: (callSid: string, callerSpoke: boolean) => void;
}

/**
 * Looks after a call from pick-up to the caller's first words. TAC only opens a session on the
 * first prompt, so until then a silent caller has no watchdog and escapes the call limits.
 */
export function guardGreeting(ws: WebSocket, options: GreetingGuardOptions): void {
  let callSid: string | undefined;
  let language: CallLanguage = 'en';
  let nudged = false;
  let callerSpoke = false;
  let maxDurationTimer: NodeJS.Timeout | undefined;
  let hangupTimer: NodeJS.Timeout | undefined;

  const hangUp = () => {
    if (callSid) options.hangUp(callSid, ws);
  };
  const silence = new SilenceWatchdog(() => {
    const line = nudged ? silenceGoodbye(language) : switchboardNudge(language);
    if (!sendRawLine(ws, line)) return;
    if (nudged) {
      hangupTimer = setTimeout(hangUp, estimateSpeechMs(line));
    } else {
      nudged = true;
      silence.startWaiting(estimateSpeechMs(line));
    }
  }, options.timeoutMs);

  const stop = () => {
    silence.cancel();
    clearTimeout(maxDurationTimer);
    clearTimeout(hangupTimer);
  };

  watchRelayFrames(ws, {
    onSetup: (sid, from) => {
      callSid = sid;
      const call = options.describeCall(sid);
      language = call.language;
      if (!options.admit(sid, from)) {
        const line = lineBusy(language);
        sendRawLine(ws, line);
        // Queued behind the greeting, which Twilio has already started
        hangupTimer = setTimeout(hangUp, estimateSpeechMs(call.greeting + line));
        return;
      }
      maxDurationTimer = options.scheduleMaxDuration(hangUp);
      silence.startWaiting(estimateSpeechMs(call.greeting));
    },
    // From here the session has its own watchdog. This also calls off a hang-up in progress.
    onFinalPrompt: () => {
      callerSpoke = true;
      stop();
    },
    onPartialPrompt: () => silence.callerSpeaking(true),
    onAgentSpeaking: (on) => silence.agentSpeaking(on),
    onCallerSpeaking: (on) => silence.callerSpeaking(on),
  });
  ws.on('close', () => {
    stop();
    if (callSid) options.onClosed(callSid, callerSpoke);
  });
}
