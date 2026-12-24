import type { WebSocket } from 'ws';
import type { CallLanguage } from '@echospar/shared';
import { sendRawLine, watchRelayFrames } from './cr-config';
import { SilenceWatchdog, silenceGoodbye, switchboardNudge } from './silence';
import { estimateSpeechMs } from './speech';

export interface GreetingGuardOptions {
  timeoutMs: number;
  /** What Twilio is reading out when the call starts. */
  describeCall: (callSid: string) => { greeting: string; language: CallLanguage };
  scheduleMaxDuration: (onExpire: () => void) => NodeJS.Timeout;
  hangUp: (callSid: string, ws: WebSocket) => void;
  /** The line closed without the caller having said a word. */
  onAbandoned: (callSid: string) => void;
}

/**
 * Looks after a call from pick-up to the caller's first words. TAC only opens a session on the
 * first prompt, so until then a silent caller has no watchdog and no duration cap.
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
    onSetup: (sid) => {
      callSid = sid;
      const call = options.describeCall(sid);
      language = call.language;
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
    if (callSid && !callerSpoke) options.onAbandoned(callSid);
  });
}
