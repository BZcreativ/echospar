/** Unhurried TTS pace, so the estimate errs towards letting a sentence finish. */
const MS_PER_CHARACTER = 75;
const NETWORK_MARGIN_MS = 1000;

/** How long to keep the line open for Twilio to finish speaking `text` before hanging up. */
export function estimateSpeechMs(text: string): number {
  return text.length * MS_PER_CHARACTER + NETWORK_MARGIN_MS;
}
