# Deploying `apps/server` to Fly.io

Not deployed yet. The image layout was checked by hand outside Docker; the first `fly deploy` is still the real test.

Run everything from the repository root, which must be the build context:

```bash
fly launch --no-deploy --copy-config --config apps/server/fly.toml
fly secrets import --config apps/server/fly.toml < .env.fly
fly deploy . --config apps/server/fly.toml --dockerfile apps/server/Dockerfile --ha=false
```

`.env.fly` is ignored by git, like every `.env.*` file except `.env.example`. Put only these in it, one `NAME=value` per line, without comments:
`TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_API_KEY`, `TWILIO_API_SECRET`, `TWILIO_PHONE_NUMBERS`, `TWILIO_VOICE_PUBLIC_DOMAIN` (`echospar-server.fly.dev`), `TWILIO_SYNC_SERVICE_SID`, `TWILIO_TWIML_APP_SID`, `GEMINI_API_KEY` (or `OPENROUTER_API_KEY`, with `LLM_PROVIDER = "openrouter"` in `fly.toml`), `ECHO_HASH_SALT` and `WS_TOKEN_SECRET` (`openssl rand -hex 32` for each of the last two).

- Do not import `.env` itself: it would override production settings such as `TWILIO_VALIDATE_SIGNATURE`.
- Keep one machine (`--ha=false`): live calls are held in memory.
- Set `ECHO_HASH_SALT` once. Changing it makes every returning caller unknown.
- The server refuses to start in production without `ECHO_HASH_SALT` and `WS_TOKEN_SECRET`.

In the Twilio Console, for each number:

- **A call comes in:** `https://echospar-server.fly.dev/twiml` (POST)
- **Call status changes:** `https://echospar-server.fly.dev/status-callback` (POST)

Then check `https://echospar-server.fly.dev/health`.
