🇬🇧 **English** | 🇫🇷 [Français](README.fr.md)

# EchoSpar

**The world's toughest conversations, one phone call away.**

An adversarial, phone-native voice training simulator built **Twilio-first** for the **Twilio Voice AI Hackathon** (Track 2 — *The Voice-First NPC*).

Callers dial a live **UK (`+44`)** or **French (`+33`)** phone number — or click **Call Now** in the browser via the **Twilio Voice JS SDK** — get patched through a vintage-inspired AI Switchboard, and defend an idea, thesis, or startup pitch against **Professor Curie**, **Socrates**, or **The Investor**. While they speak, a non-blocking **Shadow Evaluator** streams live 4-dimension scores (*Clarity, Evidence, Logic, Resilience*) to a **Twilio Sync** dashboard. After the call, EchoSpar sends an opt-in **SMS debrief** and remembers the caller's weakest argument for their next rematch.

---

## Built with Twilio (Twilio-First Architecture)

| Twilio Resource | Role in EchoSpar |
| :--- | :--- |
| **Twilio Agent Connect (`2.8.0`)** | Voice & SMS server backbone (`relay-only` Day 1 → **Conversation Orchestrator + Conversation Memory** Week 2), battle-tested `handleInterruptMessage()` cancellation, `SMSChannel`. |
| **ConversationRelay** | Real-time STT/TTS, native **Google TTS** (`Journey`/`Neural2` + SSML, optional `Amazon` Polly or `fr-FR` multilingual switching — zero ElevenLabs needed), mid-call voice switching (`config` via `cr-config.ts`), `eotThreshold` / `partialPrompts` urgency control, caller barge-in (`interrupt`). |
| **Twilio Conversation Memory** | Cross-call narrative continuity (`memoryMode: 'once'` on Voice to stay off the per-turn latency path; `'always'` on SMS for `"REMATCH"`). |
| **Twilio Sync** | Live `Document` (`session:{callSid}`) powering the Case Strength Meter + persistent `Map` (`echospar:callers`, capped at 5 sessions) replacing Supabase and custom SSE. |
| **Twilio Programmable Messaging** | Opt-in post-call SMS debrief and inbound `"REMATCH"` continuation on UK/French long codes (no US A2P 10DLC blockers). |
| **Twilio Voice JS SDK** | Zero-cost browser **Call Now** button for international judges. |
| **Twilio Conversational Intelligence** | Optional post-call QA (`CI_ENABLED=1` flag for demo recording). |

```mermaid
flowchart LR
  Caller["Caller (UK/FR Phone or Browser Voice SDK)"] -->|PSTN / WebRTC| Twilio["Twilio Programmable Voice + ConversationRelay"]
  Twilio <-->|"WSS JSON (HMAC token) + config voice swap"| Server["apps/server (Fastify + TAC 2.8.0 on Fly.io/Railway)"]
  Server <-->|"Stream tokens"| LLM["LLMProvider (mock | openai | gemini)"]
  Server -.->|"Async (cap=1, never blocks voice)"| Eval["Shadow Evaluator"]
  Server <-->|"memoryMode: once (Voice) / always (SMS)"| Mem["Twilio Conversation Memory"]
  Eval -->|"EMA Case Strength"| Sync["Twilio Sync (Doc + Map)"]
  Sync <-->|"15-min TTL token (Zero-PII docs)"| Web["apps/web (Next.js Dashboard + /live)"]
  Server -->|"Opt-in debrief"| SMS["Twilio Messaging (SMSChannel)"]
```

---

## Quickstart (Zero Twilio Credits Needed)

Requires **Node.js `>=22.13.0`** and **pnpm `>=12`**.

```bash
pnpm install
cp .env.example .env
pnpm typecheck
pnpm test
pnpm sim -- --demo          # Runs a full 2-call simulation: Curie + barge-in + verdict + rematch!
pnpm dev:web                # Opens dashboard on http://localhost:3000 (runs on fixture data offline)
```

---

## Monorepo Layout

```text
echospar/
├─ packages/shared/       # Frozen Day-1 contracts (Zod schemas, personas, state, verdict, LLM interface)
├─ apps/server/           # Fastify + twilio-agent-connect@2.8.0 (always-on Fly.io/Railway container)
├─ apps/web/              # Next.js App Router live Case Strength Meter + Voice JS SDK launcher
├─ scripts/               # Zero-cost CLI simulator + [SPIKE-1..3] verification scripts
└─ docs/                  # Architecture, decision log, and 3-engineer workstreams
```

See [docs/workstreams.md](docs/workstreams.md) for parallel ownership and conflict-avoidance rules, and [docs/decision-log.md](docs/decision-log.md) for locked architecture decisions and spike results.

---

## Estimated Cost per 3-Minute Call

| Item | Estimate |
| :--- | :--- |
| ConversationRelay (3 min × ~$0.07) | ~$0.210 |
| Carrier voice minutes | ~$0.026 |
| Conversation Memory (gen + 1 recall) | ~$0.010 |
| LLM (NPC + async Shadow Evaluator) | ~$0.020 |
| Opt-in SMS debrief | ~$0.008 |
| **Total per 3-min call** | **~$0.274** |

Safety caps enabled by default: 5-min max call duration, max 5 concurrent calls, per-caller hourly cap, and `SAFE_MODE=1` degraded persona fallback.

---

## Privacy & Disclosures
* In-character opening line discloses AI-generated voices **and** callback memory (`"say 'forget me' anytime"`).
* Twilio Sync Map stores only **keyed HMAC-SHA256** caller hashes (`ECHO_HASH_SALT` server secret), structured scores, and a short `weakest_objection` string — no raw phone numbers, names, or call audio.
* Twilio Sync browser tokens use a 15-min TTL `SyncGrant({ serviceSid })` minted solely by `apps/server` with opaque UUID `session:{id}` keys (Sync grants scope to the Service, not a single Document key; server proxy is available as post-MVP hardening).
* `X-Twilio-Signature` validation is enforced on `/status-callback` and `/twiml/voice-sdk` (plus HMAC token auth on ConversationRelay WS setup).
* SMS debriefs require explicit verbal opt-in inside the `VERDICT_WRAPUP` state.

**Note on Twilio Credits & Local Dev (Devpost Resources):** Free Twilio trials do **not** include ConversationRelay or Agent Connect — redeem the **$25 promo code** to unlock both (+ bonus voice minutes). Develop locally with **ngrok** to avoid idle hosting cost. Because promo codes **expire Jan 25, 2027 at 5:00 PM PT**, the **Feb 4–16 judging window** runs on your funded balance — keep the lower-cost **Voice JS SDK browser button**, usage triggers, and call caps active.

* **3-Account Credit Strategy ($75 across 3 teammates):** Twilio forbids stacking multiple promo codes inside one Billing Group — keep **Account A** (E1 voice/SMS spikes), **Account B** (E2 Memory/Orchestrator), and **Account C** (clean Prod/Demo holding UK/FR numbers + Sync, Auto-Recharge OFF, ~$25–30 funded backup + 3-min judge cap for **Feb 4–16**).
* **Bilingual YouTube Demo Arc (≤ 2:35):** Call 1 `+44` EN (Switchboard → Curie, barge-in, meter drop, SMS debrief) → Call 2 `+33` **FR** (same caller phone → Curie recalls Call 1's weakness in `fr-FR-Journey-F` → *Convincing*) → 30s Twilio-first architecture.

## License
[MIT](LICENSE)
