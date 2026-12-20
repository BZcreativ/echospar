# Team Workstreams & Conflict-Avoidance Rules

We are 3 engineers working in parallel off frozen `packages/shared` contracts. Role assignments stay flexible ("go with the flow") — pick a lane per sprint and respect the file boundaries below so PRs merge cleanly.

## Lanes

| Lane | Owns | Mocks / Works Offline Using | Key Deliverables |
| :--- | :--- | :--- | :--- |
| **E1 — Voice & TAC Platform** | `apps/server/src/{voice,state,security,messaging}/`, `apps/server/src/index.ts`, `scripts/spike-*.ts` | `LLM_PROVIDER=mock`, `InMemoryCallerStore`, `NoopSessionDocWriter` | TwiML schema builder, TAC `2.8.0` server, `cr-config.ts` L1/L2 swap, `interrupt.ts`, `silence.ts`, 3-way idempotent finish, HMAC WS token, UK/FR SMS, `[SPIKE-1..3]` |
| **E2 — AI, Personas, Memory & Evaluator** | `apps/server/src/{ai,store}/`, `scripts/cli-sim.ts` | `pnpm sim -- --demo` (zero Twilio cost), `InMemoryCallerStore` | 4 persona prompts + Switchboard router tuning, `openai`/`gemini` streaming adapters, `ShadowEvaluatorWorker` Zod/clamp/degrade, Conversation Memory wiring, `"forget me"` flow |
| **E3 — Web, Sync, Voice SDK & Demo** | `apps/web/**`, `README.md`, `docs/architecture.md` | Built-in fixture mode in `apps/web/lib/syncClient.ts` | Landing page + UK/FR dial instructions, live `CaseStrengthMeter`, `ScoreBreakdown`, `SessionHistory`, scoped `/api/sync-token`, Voice JS SDK `CallButton`, <3-min YouTube demo |

## Conflict-Avoidance Rules

1. **`packages/shared` is frozen after Day 1** — schema changes require approval from all 3 engineers.
2. **Single writer for `SessionState` / Sync Document:** only E1's server state path writes; E3 only reads.
3. **Single raw-WS seam:** only `apps/server/src/voice/cr-config.ts` may send control frames over `voiceChannel.getWebsocket(conversationId)`.
4. **Prompt ownership:** all spoken persona/evaluator prompts live in `apps/server/src/ai/prompts.ts` (E2).
5. **TTS decision (`D-09`):** use native Twilio ConversationRelay **Google TTS** (`en-GB-Neural2-B`, `en-GB-Journey-F`, `en-GB-Journey-D`, `en-US-Journey-D`) — zero ElevenLabs dependency. See `docs/decision-log.md`.
6. **Token authority (`D-10`):** `apps/server` is the sole minter for `/api/sync-token` and `/api/voice-token`; `apps/web/app/api/*` only proxies.
7. **No secrets in git:** only `.env.example` is committed; every engineer runs with local `.env`.
8. **Zero-credit holiday week (Dec 23 – Jan 4):** run exploratory prompt, state-machine, and UI work on `pnpm sim` and Sync fixtures — save the $25 Twilio promo credit for live voice/barge-in checks and demos.
