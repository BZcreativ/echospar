import Twilio from 'twilio';

export function resolveWebhookUrl(publicDomain: string, path: string): string {
  const cleanDomain = publicDomain.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  return `https://${cleanDomain}${cleanPath}`;
}

export function verifyTwilioWebhookSignature(params: {
  authToken: string;
  signature: string | undefined;
  url: string;
  body: Record<string, string | string[] | undefined>;
}): boolean {
  if (!params.authToken || !params.signature) {
    return false;
  }
  const normalized: Record<string, string> = {};
  for (const [k, v] of Object.entries(params.body)) {
    if (typeof v === 'string') {
      normalized[k] = v;
    } else if (Array.isArray(v) && typeof v[0] === 'string') {
      normalized[k] = v[0];
    }
  }
  return Twilio.validateRequest(params.authToken, params.signature, params.url, normalized);
}
