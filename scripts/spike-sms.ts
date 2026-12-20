import Twilio from 'twilio';
import { loadServerConfig } from '../apps/server/src/config';

/**
 * [SPIKE-2] Verify UK (+44) / French (+33) SMS geo-permissions and deliverability
 * to one verified team handset before building the full inbound REMATCH loop.
 *
 * Usage:
 *   pnpm spike:sms -- +447xxxxxxxxx
 */
async function main() {
  const to = process.argv[2];
  const config = loadServerConfig();
  const from = config.twilioPhoneNumbers[0];

  if (!to || !from || !config.twilioAccountSid || !config.twilioAuthToken) {
    console.log('=== [SPIKE-2] UK/FR SMS Deliverability Check ===');
    console.log('Set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_PHONE_NUMBERS in .env, then run:');
    console.log('  pnpm spike:sms -- +447xxxxxxxxx   (or +336xxxxxxxx)');
    console.log('Console prerequisites: enable SMS Geo Permissions for United Kingdom & France.');
    return;
  }

  const client = Twilio(config.twilioAccountSid, config.twilioAuthToken);
  const msg = await client.messages.create({
    to,
    from,
    body: 'EchoSpar [SPIKE-2]: UK/FR SMS debrief test OK. Reply REMATCH to verify two-way routing.',
  });
  console.log(`Sent SMS sid=${msg.sid} status=${msg.status} from=${from} to=${to}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
