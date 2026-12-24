# Team Workstreams & Conflict-Avoidance Rules

We are 3 engineers working in parallel off frozen `packages/shared` contracts. Role assignments stay flexible ("go with the flow") — pick a lane per sprint and respect the file boundaries below so PRs merge cleanly.

## Lanes

| Lane | Owner | Owns | Mocks / Works Offline Using | Key Deliverables |
| :--- | :--- | :--- | :--- | :--- |
| **E1 — Voice & TAC Platform** | **`@Samcr97`** | `apps/server/src/{voice,state,security,messaging}/`, `apps/server/src/index.ts`, `apps/server/{Dockerfile,fly.toml}`, `scripts/spike-*.ts` | `LLM_PROVIDER=mock`, `InMemoryCallerStore`, `NoopSessionDocWriter`, `ngrok` for local live testing | Silence nudge + WS replayer, L2 `<Redirect>` fallback, Account A `[SPIKE-1..2]`, Fly.io deploy (`lhr`), `[SPIKE-3]` + 10 blind stress calls & p95 latency |
| **E2 — AI, Personas, Memory & Evaluator** | **`@BZcreativ`** | `apps/server/src/{ai,store}/`, `scripts/cli-sim.ts` | `pnpm sim -- --demo` / `--interactive` (zero Twilio cost), `InMemoryCallerStore` | 40-turn `gemini-3.5-flash-lite` EN/FR prompt calibration, Shadow Evaluator STT-noise suite + `SAFE_MODE`, Account B Conversation Orchestrator + Memory + `"forget me"`, live `TwilioSyncCallerStore` Zero-PII verification |
| **E3 — Web, Sync, Voice SDK & Demo** | *Unassigned (3rd collaborator)* | `apps/web/**`, `README.md`, `README.fr.md`, `docs/architecture.md` | Built-in fixture mode in `apps/web/lib/syncClient.ts` | Landing + `/live` polish & sparkline, live Sync Map history lookup, Vercel deploy, `CallButton` E2E UX, Bilingual Marie Curie YouTube demo (≤2:35) & Devpost submit |

## Conflict-Avoidance Rules

1. **`packages/shared` is frozen after Day 1** — schema changes require approval from all 3 engineers.
2. **Single writer for `SessionState` / Sync Document:** only E1's server state path writes; E3 only reads.
3. **Single raw-WS seam:** only `apps/server/src/voice/cr-config.ts` may send control frames over `voiceChannel.getWebsocket(conversationId)`.
4. **Prompt ownership:** all spoken persona/evaluator prompts live in `apps/server/src/ai/prompts.ts` (E2).
5. **TTS decision (`D-09`):** use native Twilio ConversationRelay **Google TTS** (`en-GB-Neural2-B`, `en-GB-Journey-F`, `en-GB-Journey-D`, `en-US-Journey-D`) — zero ElevenLabs dependency. See `docs/decision-log.md`.
6. **Token authority (`D-10`):** `apps/server` is the sole minter for `/api/sync-token` and `/api/voice-token`; `apps/web/app/api/*` only proxies.
7. **No secrets in git:** only `.env.example` is committed; every engineer runs with local `.env`.
8. **Zero-credit holiday week (Dec 23 – Jan 4):** run exploratory prompt, state-machine, and UI work on `pnpm sim` and Sync fixtures — save the $25 Twilio promo credit for live voice/barge-in checks and demos.
