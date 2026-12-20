'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { PERSONA_SPECS, type SessionDoc } from '@echospar/shared';
import { CaseStrengthMeter } from '../../../components/CaseStrengthMeter';
import { ScoreBreakdown } from '../../../components/ScoreBreakdown';
import { SessionHistory } from '../../../components/SessionHistory';
import { DEMO_HISTORY, DEMO_SESSION_DOC, subscribeToSessionDoc } from '../../../lib/syncClient';

export default function LiveSessionPage() {
  const params = useParams<{ sessionId: string }>();
  const sessionId = params.sessionId ?? 'demo-session';
  const [doc, setDoc] = useState<SessionDoc>(DEMO_SESSION_DOC);
  const [mode, setMode] = useState<'loading' | 'sync' | 'fixture'>('loading');

  useEffect(() => {
    let cancelled = false;
    let cleanup: (() => void) | undefined;

    (async () => {
      const sub = await subscribeToSessionDoc(sessionId, (updated) => {
        if (!cancelled) setDoc(updated);
      });
      if (cancelled) {
        sub.close();
        return;
      }
      setMode(sub.mode);
      cleanup = sub.close;
    })();

    return () => {
      cancelled = true;
      cleanup?.();
    };
  }, [sessionId]);

  const latestStrength =
    doc.caseStrength[doc.caseStrength.length - 1]?.smoothed ?? doc.lastEval?.case_strength ?? 50;
  const scores = doc.lastEval?.scores ?? { clarity: 50, evidence: 50, logic: 50, resilience: 50 };

  return (
    <main className="container">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
        <div>
          <Link href="/live" className="muted" style={{ fontSize: '0.88rem' }}>
            &larr; All Live Calls
          </Link>
          <h1 style={{ fontSize: '1.85rem', marginTop: '0.25rem' }}>
            Live Session · <span className="mono">{sessionId}</span>
          </h1>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <span className="pill pill-warn">{PERSONA_SPECS[doc.persona].displayName}</span>
          <span className="pill">{doc.language.toUpperCase()}</span>
          <span className="pill">{doc.difficulty.toUpperCase()}</span>
          <span className="pill mono">#{doc.pairingCode}</span>
          <span className={`pill ${mode === 'sync' ? 'pill-good' : ''}`}>
            {mode === 'sync' ? 'Twilio Sync Live' : mode === 'fixture' ? 'Fixture Mode' : 'Connecting...'}
          </span>
        </div>
      </div>

      <div className="grid-2" style={{ marginTop: '1.5rem' }}>
        <CaseStrengthMeter
          smoothedStrength={latestStrength}
          state={doc.state}
          evalDegraded={doc.evalDegraded}
          weakestObjection={doc.lastEval?.weakest_objection}
        />
        <ScoreBreakdown scores={scores} turnIndex={doc.turnIndex} />
      </div>

      <div className="card" style={{ marginTop: '1.25rem' }}>
        <h3 style={{ fontSize: '1rem', marginBottom: '0.55rem' }}>Live Transcript Tail</h3>
        <pre
          className="mono muted"
          style={{ whiteSpace: 'pre-wrap', fontSize: '0.85rem', lineHeight: 1.55 }}
        >
          {doc.transcriptTail || 'Waiting for first caller utterance...'}
        </pre>
      </div>

      <div style={{ marginTop: '1.25rem' }}>
        <SessionHistory history={DEMO_HISTORY} />
      </div>
    </main>
  );
}
