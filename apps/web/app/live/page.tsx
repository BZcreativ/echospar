'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { PERSONA_SPECS, type ActiveSessionPointer } from '@echospar/shared';
import { subscribeToActiveSession } from '../../lib/syncClient';

export default function AutoAttachLivePage() {
  const router = useRouter();
  const [pointer, setPointer] = useState<ActiveSessionPointer | null>(null);
  const [mode, setMode] = useState<'loading' | 'sync' | 'fixture'>('loading');
  const [codeInput, setCodeInput] = useState('');
  const [lookupError, setLookupError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let cleanup: (() => void) | undefined;

    (async () => {
      const sub = await subscribeToActiveSession((nextPointer, nextMode) => {
        if (!cancelled) {
          setPointer(nextPointer);
          setMode(nextMode);
        }
      });
      if (cancelled) {
        sub.close();
        return;
      }
      cleanup = sub.close;
    })();

    return () => {
      cancelled = true;
      cleanup?.();
    };
  }, []);

  function handlePairSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = codeInput.trim();
    if (!cleaned) return;
    if (pointer && cleaned === pointer.pairingCode) {
      router.push(`/live/${encodeURIComponent(pointer.sessionId)}`);
      return;
    }
    if (cleaned.length > 4) {
      router.push(`/live/${encodeURIComponent(cleaned)}`);
      return;
    }
    setLookupError('Enter a valid session ID or the active 4-digit pairing code.');
  }

  return (
    <main className="container">
      <Link href="/" className="muted" style={{ fontSize: '0.88rem' }}>
        &larr; Back to Switchboard
      </Link>
      <h1 style={{ fontSize: '2rem', marginTop: '0.35rem' }}>Live Call Monitor</h1>
      <p className="muted" style={{ maxWidth: '640px', marginTop: '0.35rem' }}>
        Auto-attaches to the most recent active UK (`+44`), French (`+33`), or browser call via
        Twilio Sync. For concurrent callers, enter a 4-digit pairing code or session ID below.
      </p>

      <div className="grid-2" style={{ marginTop: '1.5rem' }}>
        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
            <span style={{ fontWeight: 600 }}>Latest Active Call</span>
            <span className={`pill ${mode === 'sync' ? 'pill-good' : ''}`}>
              {mode === 'sync' ? 'Twilio Sync Live' : mode === 'fixture' ? 'Fixture Mode' : 'Connecting...'}
            </span>
          </div>

          {pointer ? (
            <>
              <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap', marginBottom: '0.65rem' }}>
                <span className="pill pill-warn">{PERSONA_SPECS[pointer.persona].displayName}</span>
                <span className="pill">{pointer.language.toUpperCase()}</span>
                <span className="pill mono">Code #{pointer.pairingCode}</span>
              </div>
              <p className="muted mono" style={{ fontSize: '0.82rem', marginBottom: '1rem' }}>
                Session: {pointer.sessionId}
              </p>
              <Link href={`/live/${encodeURIComponent(pointer.sessionId)}`} className="btn btn-primary">
                Attach to Live Case Strength Meter &rarr;
              </Link>
            </>
          ) : (
            <p className="muted">Waiting for an incoming call on +44, +33, or Browser Voice SDK...</p>
          )}
        </div>

        <div className="card">
          <h3 style={{ fontSize: '1rem', marginBottom: '0.5rem' }}>Pair by Code or Session ID</h3>
          <p className="muted" style={{ fontSize: '0.86rem', marginBottom: '0.9rem' }}>
            Running multiple simultaneous calls? Paste a 4-digit pairing code or direct session ID.
          </p>
          <form onSubmit={handlePairSubmit} style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
            <input
              type="text"
              value={codeInput}
              onChange={(e) => {
                setCodeInput(e.target.value);
                setLookupError(null);
              }}
              placeholder="e.g. 4821 or session-id"
              className="mono"
              style={{
                flex: 1,
                minWidth: '170px',
                padding: '0.65rem 0.85rem',
                borderRadius: '10px',
                border: '1px solid var(--border)',
                background: 'var(--surface-elevated)',
                color: 'var(--text)',
              }}
            />
            <button type="submit" className="btn btn-secondary">
              Open
            </button>
          </form>
          {lookupError && (
            <p style={{ color: 'var(--bad)', fontSize: '0.82rem', marginTop: '0.5rem' }}>
              {lookupError}
            </p>
          )}
        </div>
      </div>
    </main>
  );
}
