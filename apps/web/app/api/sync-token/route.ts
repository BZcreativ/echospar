import { NextResponse } from 'next/server';
import Twilio from 'twilio';
import { syncSessionDocKey } from '@echospar/shared';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const sessionId = searchParams.get('sessionId');

  const accountSid = process.env.TWILIO_ACCOUNT_SID;
  const apiKey = process.env.TWILIO_API_KEY;
  const apiSecret = process.env.TWILIO_API_SECRET;
  const syncServiceSid = process.env.TWILIO_SYNC_SERVICE_SID;

  if (!sessionId || !accountSid || !apiKey || !apiSecret || !syncServiceSid) {
    return NextResponse.json({
      mode: 'fixture',
      reason: 'Twilio Sync env vars not configured — running offline fixture mode.',
    });
  }

  const AccessToken = Twilio.jwt.AccessToken;
  const SyncGrant = AccessToken.SyncGrant;
  const token = new AccessToken(accountSid, apiKey, apiSecret, {
    identity: `viewer-${sessionId}`,
    ttl: 900,
  });
  token.addGrant(new SyncGrant({ serviceSid: syncServiceSid }));

  return NextResponse.json({
    mode: 'sync',
    token: token.toJwt(),
    docKey: syncSessionDocKey(sessionId),
  });
}
