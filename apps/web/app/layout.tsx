import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'EchoSpar — The world’s toughest conversations, one phone call away',
  description:
    'Phone-native adversarial voice training simulator powered by Twilio Agent Connect, ConversationRelay, Conversation Memory, and Twilio Sync.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
