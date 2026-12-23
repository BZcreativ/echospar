import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import Twilio from 'twilio';
import { WebSocket } from 'ws';

/**
 * Plays Twilio's side of a call against the real server process: signed webhooks,
 * then the ConversationRelay WebSocket. No call is placed and nothing is billed.
 */

const AUTH_TOKEN = 'local-test-auth-token';
const DOMAIN = 'echospar.test';
export const UK_NUMBER = '+447000000000';
export const FR_NUMBER = '+33600000000';

export interface Frame {
  type: string;
  [key: string]: unknown;
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      probe.close(() => resolve(port));
    });
  });
}

export const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function until(check: () => boolean, what: string, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await wait(10);
  }
}

export class LocalServer {
  private constructor(
    private readonly child: ChildProcess,
    readonly port: number,
    private readonly output: string[],
  ) {}

  static async start(env: Record<string, string> = {}): Promise<LocalServer> {
    const port = await freePort();
    const output: string[] = [];
    const child = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
      cwd: fileURLToPath(new URL('../..', import.meta.url)),
      env: {
        PATH: process.env.PATH ?? '',
        PORT: String(port),
        HOST: '127.0.0.1',
        TWILIO_ACCOUNT_SID: `AC${'0'.repeat(32)}`,
        TWILIO_AUTH_TOKEN: AUTH_TOKEN,
        TWILIO_API_KEY: `SK${'0'.repeat(32)}`,
        TWILIO_API_SECRET: 'local-test-api-secret',
        TWILIO_PHONE_NUMBERS: `${UK_NUMBER},${FR_NUMBER}`,
        TWILIO_VOICE_PUBLIC_DOMAIN: DOMAIN,
        // Explicit blanks keep a developer's own .env out of the test
        TWILIO_SYNC_SERVICE_SID: '',
        TWILIO_TWIML_APP_SID: '',
        TWILIO_CONVERSATION_CONFIGURATION_ID: '',
        TWILIO_VALIDATE_SIGNATURE: '1',
        LLM_PROVIDER: 'mock',
        SMS_ENABLED: '0',
        TAC_MODE: 'relay-only',
        CR_MIDCALL_VOICE_SWITCH: '1',
        ...env,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout?.on('data', (d: Buffer) => output.push(d.toString()));
    child.stderr?.on('data', (d: Buffer) => output.push(d.toString()));

    const server = new LocalServer(child, port, output);
    const deadline = Date.now() + 20_000;
    for (;;) {
      if (child.exitCode !== null) throw new Error(`Server exited early:\n${server.logs()}`);
      try {
        if ((await fetch(`http://127.0.0.1:${port}/health`)).ok) return server;
      } catch {
        // not listening yet
      }
      if (Date.now() > deadline) {
        await server.stop();
        throw new Error(`Server did not start:\n${server.logs()}`);
      }
      await wait(100);
    }
  }

  logs(): string {
    return this.output.join('');
  }

  async stop(): Promise<void> {
    if (this.child.exitCode !== null) return;
    const exited = new Promise((resolve) => this.child.once('exit', resolve));
    this.child.kill('SIGKILL');
    await exited;
  }

  async getJson(path: string): Promise<Record<string, unknown>> {
    const res = await fetch(`http://127.0.0.1:${this.port}${path}`);
    return (await res.json()) as Record<string, unknown>;
  }

  async postWebhook(
    path: string,
    params: Record<string, string>,
    signature = Twilio.getExpectedTwilioSignature(AUTH_TOKEN, `https://${DOMAIN}${path}`, params),
  ): Promise<{ status: number; body: string }> {
    const res = await fetch(`http://127.0.0.1:${this.port}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'x-forwarded-host': DOMAIN,
        'x-forwarded-proto': 'https',
        'x-twilio-signature': signature,
      },
      body: new URLSearchParams(params),
    });
    return { status: res.status, body: await res.text() };
  }

  async call(params: { from?: string; to?: string } = {}): Promise<FakeCall> {
    const from = params.from ?? '+447700900123';
    const to = params.to ?? UK_NUMBER;
    const callSid = `CA${randomBytes(16).toString('hex')}`;
    const { status, body: twiml } = await this.postWebhook('/twiml', { CallSid: callSid, From: from, To: to });
    if (status !== 200) throw new Error(`/twiml answered ${status}: ${twiml}`);

    const ws = new WebSocket(`ws://127.0.0.1:${this.port}/ws`, {
      headers: {
        'x-forwarded-host': DOMAIN,
        'x-forwarded-proto': 'https',
        'x-twilio-signature': Twilio.getExpectedTwilioSignature(AUTH_TOKEN, `wss://${DOMAIN}/ws`, {}),
      },
    });
    const call = new FakeCall(ws, callSid, twiml);
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });
    call.send({
      type: 'setup',
      sessionId: `VX${callSid.slice(2)}`,
      callSid,
      from,
      to,
      direction: 'inbound',
      callType: 'PSTN',
      callStatus: 'RINGING',
      accountSid: `AC${'0'.repeat(32)}`,
      customParameters: call.customParameters(),
    });
    return call;
  }
}

export class FakeCall {
  readonly frames: Frame[] = [];

  constructor(
    private readonly ws: WebSocket,
    readonly callSid: string,
    readonly twiml: string,
  ) {
    ws.on('message', (data) => this.frames.push(JSON.parse(data.toString()) as Frame));
  }

  attribute(name: string): string | undefined {
    return new RegExp(`<ConversationRelay[^>]*\\s${name}="([^"]*)"`).exec(this.twiml)?.[1];
  }

  customParameters(): Record<string, string> {
    return Object.fromEntries(
      [...this.twiml.matchAll(/<Parameter name="([^"]*)" value="([^"]*)"/g)].map((m) => [m[1], m[2]]),
    );
  }

  send(frame: Frame): void {
    this.ws.send(JSON.stringify(frame));
  }

  say(voicePrompt: string): void {
    this.send({ type: 'prompt', voicePrompt, lang: 'en-GB', last: true });
  }

  /** Complete utterances the caller hears from `fromFrame` on, one per talk cycle. */
  utterances(fromFrame = 0): string[] {
    const out: string[] = [];
    let current = '';
    for (const frame of this.frames.slice(fromFrame)) {
      if (frame.type !== 'text') continue;
      current += String(frame.token ?? '');
      if (frame.last) {
        out.push(current);
        current = '';
      }
    }
    return out;
  }

  async sayAndHear(voicePrompt: string, expected = 1): Promise<string[]> {
    const start = this.frames.length;
    this.say(voicePrompt);
    await until(() => this.utterances(start).length >= expected, `${expected} replies to "${voicePrompt}"`);
    return this.utterances(start);
  }

  hangUp(): void {
    this.ws.close();
  }
}
