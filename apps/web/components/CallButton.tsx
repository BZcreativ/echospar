'use client';

import { useEffect, useRef, useState } from 'react';

type CallPhase = 'idle' | 'connecting' | 'live' | 'error';

const IDENTITY_STORAGE_KEY = 'echospar:client-identity';

function getOrCreateClientIdentity(): string {
  const existing = window.localStorage.getItem(IDENTITY_STORAGE_KEY);
  if (existing && existing.startsWith('client:echospar-')) {
    return existing;
  }
  const suffix =
    typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 12)
      : Math.random().toString(36).slice(2, 14);
  const created = `client:echospar-${suffix}`;
  window.localStorage.setItem(IDENTITY_STORAGE_KEY, created);
  return created;
}

export function CallButton() {
  const [phase, setPhase] = useState<CallPhase>('idle');
  const [status, setStatus] = useState<string | null>(null);
  const deviceRef = useRef<{ destroy: () => void } | null>(null);
  const callRef = useRef<{ disconnect: () => void } | null>(null);

  useEffect(() => {
    return () => {
      callRef.current?.disconnect();
      deviceRef.current?.destroy();
    };
  }, []);

  async function handleToggleCall() {
    if (phase === 'live' || phase === 'connecting') {
      callRef.current?.disconnect();
      deviceRef.current?.destroy();
      callRef.current = null;
      deviceRef.current = null;
      setPhase('idle');
      setStatus('Call ended.');
      return;
    }

    setPhase('connecting');
    setStatus('Requesting browser Voice token...');

    try {
      const identity = getOrCreateClientIdentity();
      const res = await fetch(`/api/voice-token?identity=${encodeURIComponent(identity)}`);
      const payload = (await res.json()) as {
        mode: 'voice' | 'unconfigured';
        token?: string;
        identity?: string;
        reason?: string;
      };

      if (payload.mode !== 'voice' || !payload.token) {
        setPhase('idle');
        setStatus(
          payload.reason ??
            'Voice JS SDK ready — configure TWILIO_TWIML_APP_SID on apps/server and run [SPIKE-3].',
        );
        return;
      }

      // Dynamic import keeps @twilio/voice-sdk strictly client-side (avoids Next.js SSR errors)
      const { Device } = await import('@twilio/voice-sdk');
      const device = new Device(payload.token, { closeProtection: true });
      deviceRef.current = device;

      const call = await device.connect();
      callRef.current = call;

      call.on('accept', () => {
        setPhase('live');
        setStatus(`Connected as ${payload.identity ?? identity}`);
      });
      call.on('disconnect', () => {
        setPhase('idle');
        setStatus('Call ended.');
        callRef.current = null;
      });
      call.on('error', (err: unknown) => {
        setPhase('error');
        setStatus(`Voice error: ${err instanceof Error ? err.message : String(err)}`);
      });
    } catch (err) {
      setPhase('error');
      setStatus(`Failed to connect: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const label =
    phase === 'live'
      ? 'Hang Up (Live Call)'
      : phase === 'connecting'
        ? 'Connecting...'
        : 'Call Now (Browser Voice SDK)';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
      <button type="button" className="btn btn-primary" onClick={handleToggleCall}>
        {label}
      </button>
      {status && (
        <span className="muted" style={{ fontSize: '0.82rem', maxWidth: '360px' }}>
          {status}
        </span>
      )}
    </div>
  );
}
