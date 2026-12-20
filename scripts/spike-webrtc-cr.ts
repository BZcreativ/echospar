/**
 * [SPIKE-3] Voice JS SDK WebRTC -> ConversationRelay verification checklist.
 */
console.log('=== [SPIKE-3] Browser Voice JS SDK -> ConversationRelay ===');
console.log('Question: Does a WebRTC leg from @twilio/voice-sdk attach directly to <Connect><ConversationRelay>?');
console.log('');
console.log('Steps (Week 4 or earlier):');
console.log('  1. Create a TwiML App in Twilio Console pointing Voice URL to https://<TWILIO_VOICE_PUBLIC_DOMAIN>/twiml');
console.log('  2. Set TWILIO_TWIML_APP_SID in .env.');
console.log('  3. Place a call from apps/web CallButton and observe whether setup + prompt WS messages arrive.');
console.log('  4. If WebRTC leg does NOT attach directly to ConversationRelay, use the guaranteed fallback:');
console.log('     TwiML <Dial callerId="+44..."><Number>+44...</Number></Dial> into your inbound PSTN webhook.');
console.log('  5. Record the result in docs/decision-log.md.');
