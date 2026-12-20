import { SyncClient } from 'twilio-sync';
import {
  ACTIVE_SESSION_DOC_NAME,
  type ActiveSessionPointer,
  type CallerHistory,
  type SessionDoc,
} from '@echospar/shared';

export const DEMO_SESSION_DOC: SessionDoc = {
  sessionId: 'demo-session',
  callSid: 'CA00000000000000000000000000000000',
  callerKind: 'client',
  callerHash: 'demo-hash-000000000000',
  state: 'SPARRING_ACTIVE',
  persona: 'curie',
  difficulty: 'pressure',
  language: 'en',
  pairingCode: '4821',
  topic: 'Solid-state electrolyte dendrite suppression',
  turnIndex: 3,
  startedAt: '2026-12-20T12:00:00.000Z',
  voiceSwapAcked: true,
  warningIssued: false,
  smsConsentGranted: false,
  evalDegraded: false,
  lastEval: {
    turn_index: 3,
    scores: { clarity: 82, evidence: 58, logic: 78, resilience: 69 },
    case_strength: 72,
    weakest_objection: 'Still missing quantitative cycle-life data below 0°C.',
    evidence_quote: 'Caller explained the interface mechanism clearly but skipped low-temp proof.',
    warning_flag: false,
  },
  caseStrength: [
    { turnIndex: 1, raw: 48, smoothed: 48, at: '2026-12-20T12:00:30.000Z' },
    { turnIndex: 2, raw: 64, smoothed: 58, at: '2026-12-20T12:01:05.000Z' },
    { turnIndex: 3, raw: 72, smoothed: 66, at: '2026-12-20T12:01:40.000Z' },
  ],
  transcriptTail:
    'NPC: You repeated the theory. Explain the physical mechanism in plain English.\nCaller: Our ceramic interlayer raises local shear modulus so lithium dendrites flatten instead of piercing.\nNPC: Better. Now give me measured cycle-life numbers below zero degrees.',
};

export const DEMO_HISTORY: CallerHistory = {
  callerKeyHash: 'demo-hash-000000000000',
  bestStrength: 78,
  totalSessions: 2,
  sessions: [
    {
      sessionId: 'sess-prev-1',
      persona: 'investor',
      difficulty: 'pressure',
      endedAt: '2026-12-19T18:10:00.000Z',
      verdict: 'promising',
      scores: { clarity: 80, evidence: 54, logic: 74, resilience: 68 },
      caseStrength: 69,
      weakest_objection: 'Failed to explain why incumbents cannot copy the distribution channel.',
    },
    {
      sessionId: 'sess-prev-0',
      persona: 'socrates',
      difficulty: 'practice',
      endedAt: '2026-12-18T14:25:00.000Z',
      verdict: 'convincing',
      scores: { clarity: 84, evidence: 72, logic: 81, resilience: 76 },
      caseStrength: 78,
      weakest_objection: 'Examine whether efficiency always implies fairness.',
    },
  ],
};

export interface SyncSubscription {
  mode: 'sync' | 'fixture';
  close: () => void;
}

/**
 * Subscribes to a single Zero-PII Twilio Sync Document (`session:{sessionId}`).
 * ALWAYS calls `doc.close()` and `client.shutdown()` on unmount to protect
 * the 200 endpoint-hours/month free tier.
 */
export async function subscribeToSessionDoc(
  sessionId: string,
  onUpdate: (doc: SessionDoc) => void,
): Promise<SyncSubscription> {
  try {
    const res = await fetch(`/api/sync-token?sessionId=${encodeURIComponent(sessionId)}`);
    const payload = (await res.json()) as { mode: 'sync' | 'fixture'; token?: string; docKey?: string };

    if (payload.mode !== 'sync' || !payload.token || !payload.docKey) {
      onUpdate(DEMO_SESSION_DOC);
      return { mode: 'fixture', close: () => {} };
    }

    const client = new SyncClient(payload.token);
    const doc = await client.document(payload.docKey);
    if (doc.data && Object.keys(doc.data).length > 0) {
      onUpdate(doc.data as SessionDoc);
    }

    const handler = (event: { data: unknown }) => {
      onUpdate(event.data as SessionDoc);
    };
    doc.on('updated', handler);

    return {
      mode: 'sync',
      close: () => {
        doc.off('updated', handler);
        void doc.close();
        void client.shutdown();
      },
    };
  } catch {
    onUpdate(DEMO_SESSION_DOC);
    return { mode: 'fixture', close: () => {} };
  }
}

/**
 * Auto-attaches `/live` to the latest active PSTN or browser call via
 * the `echospar:active-session` Twilio Sync pointer Document.
 */
export async function subscribeToActiveSession(
  onPointer: (pointer: ActiveSessionPointer | null, mode: 'sync' | 'fixture') => void,
): Promise<SyncSubscription> {
  try {
    const res = await fetch('/api/sync-token?sessionId=active-watcher');
    const payload = (await res.json()) as { mode: 'sync' | 'fixture'; token?: string };

    if (payload.mode !== 'sync' || !payload.token) {
      onPointer(
        {
          sessionId: 'demo-session',
          pairingCode: DEMO_SESSION_DOC.pairingCode,
          persona: DEMO_SESSION_DOC.persona,
          language: DEMO_SESSION_DOC.language,
          updatedAt: DEMO_SESSION_DOC.startedAt,
        },
        'fixture',
      );
      return { mode: 'fixture', close: () => {} };
    }

    const client = new SyncClient(payload.token);
    const doc = await client.document(ACTIVE_SESSION_DOC_NAME);
    if (doc.data && Object.keys(doc.data).length > 0) {
      onPointer(doc.data as ActiveSessionPointer, 'sync');
    } else {
      onPointer(null, 'sync');
    }

    const handler = (event: { data: unknown }) => {
      onPointer(event.data as ActiveSessionPointer, 'sync');
    };
    doc.on('updated', handler);

    return {
      mode: 'sync',
      close: () => {
        doc.off('updated', handler);
        void doc.close();
        void client.shutdown();
      },
    };
  } catch {
    onPointer(
      {
        sessionId: 'demo-session',
        pairingCode: DEMO_SESSION_DOC.pairingCode,
        persona: DEMO_SESSION_DOC.persona,
        language: DEMO_SESSION_DOC.language,
        updatedAt: DEMO_SESSION_DOC.startedAt,
      },
      'fixture',
    );
    return { mode: 'fixture', close: () => {} };
  }
}
