import type Twilio from 'twilio';

export type SmsClient = Pick<ReturnType<typeof Twilio>, 'messages'>;

/**
 * Picks a sender from the recipient's country when the team owns one: French operators do not
 * reliably deliver texts sent from foreign numbers (https://www.twilio.com/en-us/guidelines/fr/sms).
 */
export function pickSmsSender(to: string, ownNumbers: string[]): string | undefined {
  const sameCountry = ['+33', '+44'].find((prefix) => to.startsWith(prefix));
  return ownNumbers.find((n) => sameCountry && n.startsWith(sameCountry)) ?? ownNumbers[0];
}

/**
 * Sends the debrief through Programmable Messaging. TAC's `SMSChannel` cannot do it in
 * `relay-only` mode: it refuses to start without a Conversation Orchestrator configuration.
 */
export function createSmsSender(client: SmsClient, ownNumbers: string[]) {
  return async (to: string, body: string): Promise<void> => {
    const from = pickSmsSender(to, ownNumbers);
    if (!from) throw new Error('TWILIO_PHONE_NUMBERS is empty');
    await client.messages.create({ to, from, body });
  };
}
