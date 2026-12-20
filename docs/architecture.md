# EchoSpar Architecture (Twilio-First v2.0)

## Design Principles
1. **Deterministic Server State:** Transitions (`CONNECTED → SWITCHBOARD → PATCHING → SPARRING_ACTIVE → VERDICT_WRAPUP → ENDED`), SMS opt-in capture, Ruthless final warnings, and 3-way idempotent teardown are owned strictly by Node.js code — never LLM tool calls.
2. **Twilio-Native Everything:** Uses TAC `2.8.0`, ConversationRelay (native **Google TTS** Journey/Neural2 + optional Amazon Polly — zero ElevenLabs), Conversation Orchestrator + Conversation Memory (Week 2), Twilio Sync, Twilio Messaging, and Voice JS SDK. Zero Supabase, zero Redis, zero custom SSE event bus for scores.
3. **Never Block Voice Playback:** Shadow Evaluator runs async with per-session in-flight cap = 1; Conversation Memory uses `memoryMode: 'once'` on Voice so `/Recall` stays off the per-turn path.
4. **Privacy Split:** Twilio Conversation Memory holds managed channel address + narrative summary (disclosed in-character; `"forget me"` wipes both). EchoSpar's Twilio Sync Map (`echospar:callers`) stores only `SHA-256(salt + canonical identity)`, structured scores (last 5 sessions), and a short `weakest_objection`.

## Voice-Swap Ladder (`cr-config.ts`)
- **L1 (Primary):** After Switchboard emits `last:true`, send voice-only `{"type":"config","language":{"code":"current","ttsProvider":"Google","voice":"en-GB-Journey-F"}}` over `voiceChannel.getWebsocket(conversationId)`. Hold opening persona tokens in `VoiceSwapBuffer` until config ack or 400ms timeout. Never send `conversationConfiguration` in a `config` frame.
- **L2 (Fallback):** REST `Calls.update({ TwiML })` with `<Redirect>` into `<Connect><ConversationRelay voice="...">`.
- **L3:** Conference bridge (rejected — latency/cost).
- **L4:** Single voice emergency fallback.

## Interrupt Trimming (`interrupt.ts`)
Follows `twilio-agent-connect` (`provider.ts:618` and `voice-streaming.ts`) exactly:
1. Before streaming, store `replyIndex = history.length`.
2. TAC cancels the active stream and sends `{ type: 'text', token: '', last: true }` **only** if tokens were already sent.
3. `onInterrupt` runs `history.splice(replyIndex)` and pushes `utteranceUntilInterrupt` (incomplete) **only** if non-empty.
4. Normal completion pushes `fullResponse` **only** if `!abortSignal.aborted && history.length === replyIndex`.

## Hosting Topology
- `apps/server`: Single always-on container (Fly.io / Railway / Render, `min_machines_running = 1`, auto-stop disabled) exposing `https://` webhooks and `wss://` ConversationRelay endpoint.
- `apps/web`: Next.js App Router on Vercel or co-hosted, subscribing directly to Twilio Sync with 15-min single-key Access Tokens.
