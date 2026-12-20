import { createHmac, timingSafeEqual } from 'node:crypto';

export interface WsTokenPayload {
  callSid: string;
  sessionId: string;
  exp: number; // unix epoch ms
}

const DEFAULT_TTL_MS = 10 * 60 * 1000; // 10 minutes

export function mintWsToken(
  params: { callSid: string; sessionId: string; ttlMs?: number },
  secret: string,
): string {
  const payload: WsTokenPayload = {
    callSid: params.callSid,
    sessionId: params.sessionId,
    exp: Date.now() + (params.ttlMs ?? DEFAULT_TTL_MS),
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyWsToken(token: string | undefined, secret: string): WsTokenPayload | null {
  if (!token || !token.includes('.')) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, providedSig] = parts;
  if (!encoded || !providedSig) return null;

  const expectedSig = createHmac('sha256', secret).update(encoded).digest('base64url');
  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as WsTokenPayload;
    if (!parsed.callSid || !parsed.sessionId || typeof parsed.exp !== 'number') return null;
    if (Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}
