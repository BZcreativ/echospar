import { createHmac } from 'node:crypto';
import { canonicalizeE164, isClientIdentity, type CallerKey } from '@echospar/shared';

/**
 * Keyed HMAC-SHA256 (replaces bare salted SHA-256).
 * Prevents offline brute-force reversal across the ~10^9 UK/FR phone number space
 * if Sync Map data were ever exposed without the server secret.
 */
export function hashCallerIdentity(canonical: string, secret: string): string {
  return createHmac('sha256', secret).update(canonical).digest('hex');
}

export function callerKeyFromTwilio(from: string | undefined, secret: string): CallerKey {
  const safeFrom = from?.trim() || 'client:anonymous';
  if (isClientIdentity(safeFrom)) {
    return {
      kind: 'client',
      canonical: safeFrom,
      hash: hashCallerIdentity(safeFrom, secret),
    };
  }
  const canonical = canonicalizeE164(safeFrom);
  return {
    kind: 'pstn',
    canonical,
    hash: hashCallerIdentity(canonical, secret),
  };
}
