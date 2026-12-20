import { z } from 'zod';

/**
 * Browser-safe CallerKey union. Hashing (`SHA-256(salt + canonical identity)`)
 * lives in `apps/server/src/security/hash.ts` so `node:crypto` never enters Next.js client bundles.
 */
export const CallerKeySchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('pstn'),
    canonical: z.string().min(4),
    hash: z.string().min(16),
  }),
  z.object({
    kind: z.literal('client'),
    canonical: z.string().min(4),
    hash: z.string().min(16),
  }),
]);
export type CallerKey = z.infer<typeof CallerKeySchema>;

export function canonicalizeE164(raw: string): string {
  const cleaned = raw.trim().replace(/[^\d+]/g, '');
  if (cleaned.startsWith('00')) {
    return `+${cleaned.slice(2)}`;
  }
  return cleaned.startsWith('+') ? cleaned : `+${cleaned}`;
}

export function isClientIdentity(from: string | undefined): boolean {
  return typeof from === 'string' && from.startsWith('client:');
}
