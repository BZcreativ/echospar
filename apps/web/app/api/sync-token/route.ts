import { NextResponse } from 'next/server';

/**
 * Thin proxy to `apps/server`'s single-authority `/api/sync-token` endpoint.
 * Falls back cleanly to offline fixture mode when the voice server is unavailable.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const sessionId = searchParams.get('sessionId');
  const serverUrl = (process.env.NEXT_PUBLIC_SERVER_URL ?? 'http://localhost:8000').replace(/\/+$/, '');

  if (!sessionId) {
    return NextResponse.json({ mode: 'fixture', reason: 'Missing sessionId' });
  }

  try {
    const res = await fetch(`${serverUrl}/api/sync-token?sessionId=${encodeURIComponent(sessionId)}`, {
      cache: 'no-store',
    });
    if (!res.ok) {
      return NextResponse.json({ mode: 'fixture', reason: `Server returned HTTP ${res.status}` });
    }
    return NextResponse.json(await res.json());
  } catch {
    return NextResponse.json({
      mode: 'fixture',
      reason: 'EchoSpar server offline — running fixture mode.',
    });
  }
}
