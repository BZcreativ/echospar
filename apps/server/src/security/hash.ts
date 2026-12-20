import { createHash } from 'node:crypto';
import { canonicalizeE164, isClientIdentity, type CallerKey } from '@echospar/shared';

export function hashCallerIdentity(canonical: string, salt: string): string {
  return createHash('sha256').update(`${salt}:${canonical}`).digest('hex');
}

export function callerKeyFromTwilio(from: string | undefined, salt: string): CallerKey {
  const safeFrom = from?.trim() || 'client:anonymous';
  if (isClientIdentity(safeFrom)) {
    return {
      kind: 'client',
      canonical: safeFrom,
      hash: hashCallerIdentity(safeFrom, salt),
    };
  }
  const canonical = canonicalizeE164(safeFrom);
  return {
    kind: 'pstn',
    canonical,
    hash: hashCallerIdentity(canonical, salt),
  };
}
