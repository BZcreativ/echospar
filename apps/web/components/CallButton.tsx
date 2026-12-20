'use client';

import { useState } from 'react';

export function CallButton() {
  const [status, setStatus] = useState<string | null>(null);

  async function handleCallClick() {
    setStatus(
      'Voice JS SDK launcher ready — run [SPIKE-3] and configure TWILIO_TWIML_APP_SID to enable live WebRTC calling.',
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
      <button type="button" className="btn btn-primary" onClick={handleCallClick}>
        Call Now (Browser Voice SDK)
      </button>
      {status && (
        <span className="muted" style={{ fontSize: '0.82rem', maxWidth: '340px' }}>
          {status}
        </span>
      )}
    </div>
  );
}
