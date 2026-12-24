import { loadServerConfig } from '../apps/server/src/config';
import { buildVoiceConfigMessage } from '../apps/server/src/voice/cr-config';

/**
 * [SPIKE-1] Mid-call ConversationRelay voice switching check.
 * Run before building heavy features on L1 voice swaps.
 */
const config = loadServerConfig();
const sample = buildVoiceConfigMessage(config, 'curie', 'pressure');

console.log('=== [SPIKE-1] ConversationRelay Mid-Call Voice Switch Checklist ===');
console.log('Payload that apps/server/src/voice/cr-config.ts sends AFTER operator last:true:\n');
console.log(JSON.stringify(sample, null, 2));
console.log('\nVerify on ONE short real call (~$0.09, native Twilio Google TTS — no ElevenLabs needed):');
console.log('  1. Does the voice audibly switch from en-GB-Neural2-O (Switchboard) -> en-GB-Chirp3-HD-Kore (Curie)?');
console.log('  2. Does the server log `voice change confirmed` (the `configUpdated` info frame from Twilio)?');
console.log('  3. After the switch, does `conversationId` inside TAC stay IDENTICAL?');
console.log('  4. Confirm `conversationConfiguration` is NOT present in the payload (verified: false).');
console.log('  Full walk-through, in French: docs/premier-appel-reel.md');
console.log('  5. Record L1 vs L2 (<Redirect>) decision in docs/decision-log.md.');
