import type Twilio from 'twilio';
import {
  CALLERS_SYNC_MAP_NAME,
  CallerHistorySchema,
  MAX_STORED_SESSIONS,
  type CallerHistory,
  type CallerSessionSummary,
} from '@echospar/shared';

export interface CallerStore {
  get(callerHash: string): Promise<CallerHistory | null>;
  appendSession(callerHash: string, summary: CallerSessionSummary): Promise<CallerHistory>;
  forget(callerHash: string): Promise<void>;
}

export class InMemoryCallerStore implements CallerStore {
  private readonly map = new Map<string, CallerHistory>();

  async get(callerHash: string): Promise<CallerHistory | null> {
    return this.map.get(callerHash) ?? null;
  }

  async appendSession(callerHash: string, summary: CallerSessionSummary): Promise<CallerHistory> {
    const existing = this.map.get(callerHash);
    const sessions = [summary, ...(existing?.sessions ?? [])].slice(0, MAX_STORED_SESSIONS);
    const next: CallerHistory = {
      callerKeyHash: callerHash,
      sessions,
      bestStrength: Math.max(existing?.bestStrength ?? 0, summary.caseStrength),
      totalSessions: (existing?.totalSessions ?? 0) + 1,
    };
    this.map.set(callerHash, next);
    return next;
  }

  async forget(callerHash: string): Promise<void> {
    this.map.delete(callerHash);
  }
}

/**
 * Twilio Sync Map-backed caller history (replaces Supabase in MVP).
 * Stores ONLY salted SHA-256 hashes, numeric scores, and short `weakest_objection` strings.
 */
export class TwilioSyncCallerStore implements CallerStore {
  constructor(
    private readonly client: ReturnType<typeof Twilio>,
    private readonly syncServiceSid: string,
  ) {}

  private mapRef() {
    return this.client.sync.v1.services(this.syncServiceSid).syncMaps(CALLERS_SYNC_MAP_NAME);
  }

  async get(callerHash: string): Promise<CallerHistory | null> {
    try {
      const item = await this.mapRef().syncMapItems(callerHash).fetch();
      const parsed = CallerHistorySchema.safeParse(item.data);
      return parsed.success ? parsed.data : null;
    } catch (err: unknown) {
      const status = (err as { status?: number })?.status;
      if (status === 404) return null;
      throw err;
    }
  }

  async appendSession(callerHash: string, summary: CallerSessionSummary): Promise<CallerHistory> {
    const existing = await this.get(callerHash);
    const sessions = [summary, ...(existing?.sessions ?? [])].slice(0, MAX_STORED_SESSIONS);
    const next: CallerHistory = {
      callerKeyHash: callerHash,
      sessions,
      bestStrength: Math.max(existing?.bestStrength ?? 0, summary.caseStrength),
      totalSessions: (existing?.totalSessions ?? 0) + 1,
    };

    try {
      await this.mapRef().syncMapItems(callerHash).update({ data: next });
    } catch (err: unknown) {
      const status = (err as { status?: number })?.status;
      if (status === 404) {
        await this.ensureMapExists();
        await this.mapRef().syncMapItems.create({ key: callerHash, data: next });
      } else {
        throw err;
      }
    }
    return next;
  }

  async forget(callerHash: string): Promise<void> {
    try {
      await this.mapRef().syncMapItems(callerHash).remove();
    } catch (err: unknown) {
      const status = (err as { status?: number })?.status;
      if (status !== 404) throw err;
    }
  }

  private async ensureMapExists(): Promise<void> {
    try {
      await this.client.sync.v1
        .services(this.syncServiceSid)
        .syncMaps.create({ uniqueName: CALLERS_SYNC_MAP_NAME });
    } catch (err: unknown) {
      const status = (err as { status?: number })?.status;
      if (status !== 409) throw err;
    }
  }
}
