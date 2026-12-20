# EchoSpar Decision Log

Append-only record of locked architectural decisions and empirical spike outcomes.

| Date | ID | Decision / Finding | Status |
| :--- | :--- | :--- | :--- |
| 2026-12-20 | D-01 | **LLM Provider:** Provider-agnostic `LLMProvider` interface (`mock` \| `openai` \| `gemini` selectable via `LLM_PROVIDER`). Start flexible; lock one funded provider before Week 3. | Locked |
| 2026-12-20 | D-02 | **TTS Provider:** *(Superseded by D-09)* Originally ElevenLabs `-v4` via ConversationRelay. | Superseded |
| 2026-12-20 | D-03 | **TAC Mode:** Pin `"twilio-agent-connect": "2.8.0"` (exact, no `^`). Run **`relay-only`** mode Day 1 (develop locally via `ngrok`); enable **Conversation Orchestrator + Conversation Memory** (`once` Voice / `always` SMS) together in Week 2 (+ optional Conversation Intelligence for summaries/observations). | Locked |
| 2026-12-20 | D-04 | **Structured Storage:** **Twilio Sync-only** (`Document session:{callSid}` + `Map echospar:callers`, capped at 5 sessions) behind `CallerStore`. **Supabase dropped from MVP.** | Locked |
| 2026-12-20 | D-05 | **Numbers & SMS:** Use **UK (`+44`)** and **French (`+33`)** numbers available in the team (`TWILIO_PHONE_NUMBERS`). Enable Voice + SMS geo-permissions for both UK & FR; avoids US A2P 10DLC delays. | Locked |
| 2026-12-20 | D-06 | **Judge Access:** Inbound PSTN + **Twilio Voice JS SDK** browser button (fallback `<Dial>` into PSTN if `[SPIKE-3]` fails). Outbound TAC "Call Me" deferred to Week 4. | Locked |
| 2026-12-20 | D-07 | **Hosting Topology:** `apps/server` on always-on container (Fly.io / Railway / Render, `min_machines_running = 1`). `apps/web` on Vercel or co-hosted. | Locked |
| 2026-12-20 | D-08 | **Team Split:** Flexible assignment across E1 (Voice/TAC), E2 (AI/Memory/Evaluator), E3 (Web/Sync/Voice SDK/Demo) using frozen `packages/shared`. | Locked |
| 2026-12-20 | D-09 | **Native Twilio TTS (Drops ElevenLabs):** Align with `twilio.devpost.com/resources` — use native ConversationRelay **Google TTS** (`en-GB-Neural2-B`, `en-GB-Journey-F`, `en-GB-Journey-D`, `en-US-Journey-D`, SSML, optional `fr-FR-Journey-*` multilingual switching) with `Amazon` Polly Generative as env alternative. Zero ElevenLabs dependency. | Locked |
| 2026-12-20 | D-10 | **Compliance P0/P1 Fixes (Post Opus 5.5 Audit):** Single-authority token routes on `apps/server` (`/api/sync-token`, `/api/voice-token` — `apps/web` proxies); explicit `fastifyInstance` passed into `TACServer`; `voiceChannel.on('setup')` populates `rawPhone` & verifies HMAC WS token; `X-Twilio-Signature` enforced on `/status-callback` & `/twiml/voice-sdk`; keyed **HMAC-SHA256** replaces bare salted SHA-256; REST `Calls.update(completed)` hang-up path for Ruthless mode; `speechTimeout` lowered (`700ms` pressure / `600ms` ruthless); honest `SyncGrant` scoping disclosure (service-wide, 15-min TTL, opaque keys). Pre-fund ~$25–40 for Feb 4–16 judge window. **Open decision:** EN/FR mid-call switching on `+33` number. | Locked |

---

## Pending Verification Spikes (Day 1–2 & Week 4)

- **`[SPIKE-1]` (`scripts/spike-cr-config.ts`):** Verify sending voice-only `{"type":"config","language":{"code":"current","ttsProvider":"Google","voice":"en-GB-Journey-F"}}` on `voiceChannel.getWebsocket(conversationId)` after `last:true` changes voice, whether `config-updated` fires, and that `conversationId` stays unchanged. Record L1 vs L2 `<Redirect>` outcome here.
- **`[SPIKE-2]` (`scripts/spike-sms.ts`):** Verify UK/FR SMS geo-permissions and send one outbound SMS via `smsChannel` / REST to a verified team handset.
- **`[SPIKE-3]` (`scripts/spike-webrtc-cr.ts`):** Verify whether a Voice JS SDK WebRTC leg attaches directly to `<ConversationRelay>`, or lock the `<Dial>` → inbound PSTN fallback.
