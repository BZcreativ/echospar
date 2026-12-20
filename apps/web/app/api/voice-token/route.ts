import { NextResponse } from 'next/server';

/**
 * Thin proxy to `apps/server`'s single-authority `/api/voice-token` endpoint
 * powering the browser Twilio Voice JS SDK "Call Now" button.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const identity = searchParams.get('identity') ?? '';
  const serverUrl = (process.env.NEXT_PUBLIC_SERVER_URL ?? 'http://localhost:8000').replace(/\/+$/, '');

  try {
    const res = await fetch(`${serverUrl}/api/voice-token?identity=${encodeURIComponent(identity)}`, {
      cache: 'no-store',
    });
    if (!res.ok) {
      return NextResponse.json({
        mode: 'unconfigured',
        reason: `EchoSpar server returned HTTP ${res.status}`,
      });
    }
    return NextResponse.json(await res.json());
  } catch {
    return NextResponse.json({
      mode: 'unconfigured',
      reason: 'EchoSpar server offline — start apps/server and configure TWILIO_TWIML_APP_SID to enable browser calling.',
    });
  }
}
