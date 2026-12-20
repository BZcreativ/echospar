import type Twilio from 'twilio';
import {
  ACTIVE_SESSION_DOC_NAME,
  syncSessionDocKey,
  type ActiveSessionPointer,
  type SessionDoc,
} from '@echospar/shared';

export interface SessionDocWriter {
  create(doc: SessionDoc): Promise<void>;
  patch(sessionId: string, partial: Partial<SessionDoc>): Promise<void>;
  setActivePointer(pointer: ActiveSessionPointer): Promise<void>;
  getActivePointer(): Promise<ActiveSessionPointer | null>;
}

export class NoopSessionDocWriter implements SessionDocWriter {
  private readonly docs = new Map<string, SessionDoc>();
  private activePointer: ActiveSessionPointer | null = null;

  async create(doc: SessionDoc): Promise<void> {
    this.docs.set(doc.sessionId, doc);
  }

  async patch(sessionId: string, partial: Partial<SessionDoc>): Promise<void> {
    const existing = this.docs.get(sessionId);
    if (!existing) return;
    this.docs.set(sessionId, { ...existing, ...partial });
  }

  async setActivePointer(pointer: ActiveSessionPointer): Promise<void> {
    this.activePointer = pointer;
  }

  async getActivePointer(): Promise<ActiveSessionPointer | null> {
    return this.activePointer;
  }

  get(sessionId: string): SessionDoc | undefined {
    return this.docs.get(sessionId);
  }
}

export class TwilioSyncSessionDocWriter implements SessionDocWriter {
  constructor(
    private readonly client: ReturnType<typeof Twilio>,
    private readonly syncServiceSid: string,
  ) {}

  private docsRef() {
    return this.client.sync.v1.services(this.syncServiceSid).documents;
  }

  async create(doc: SessionDoc): Promise<void> {
    const uniqueName = syncSessionDocKey(doc.sessionId);
    try {
      await this.docsRef().create({ uniqueName, data: doc, ttl: 86400 });
    } catch (err: unknown) {
      const status = (err as { status?: number })?.status;
      if (status === 409) {
        await this.docsRef()(uniqueName).update({ data: doc });
      } else {
        throw err;
      }
    }
  }

  async patch(sessionId: string, partial: Partial<SessionDoc>): Promise<void> {
    const uniqueName = syncSessionDocKey(sessionId);
    try {
      const existing = await this.docsRef()(uniqueName).fetch();
      const merged = { ...(existing.data as Record<string, unknown>), ...partial };
      await this.docsRef()(uniqueName).update({ data: merged });
    } catch (err) {
      console.warn(`[SessionDocWriter:${uniqueName}] patch failed (non-fatal):`, err);
    }
  }

  async setActivePointer(pointer: ActiveSessionPointer): Promise<void> {
    try {
      await this.docsRef()(ACTIVE_SESSION_DOC_NAME).update({ data: pointer });
    } catch (err: unknown) {
      const status = (err as { status?: number })?.status;
      if (status === 404) {
        await this.docsRef().create({ uniqueName: ACTIVE_SESSION_DOC_NAME, data: pointer, ttl: 86400 });
      } else {
        console.warn('[SessionDocWriter:active-pointer] update failed (non-fatal):', err);
      }
    }
  }

  async getActivePointer(): Promise<ActiveSessionPointer | null> {
    try {
      const doc = await this.docsRef()(ACTIVE_SESSION_DOC_NAME).fetch();
      if (!doc.data || Object.keys(doc.data).length === 0) return null;
      return doc.data as ActiveSessionPointer;
    } catch (err: unknown) {
      const status = (err as { status?: number })?.status;
      if (status === 404) return null;
      return null;
    }
  }
}
