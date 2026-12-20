import Link from 'next/link';
import { PERSONA_SPECS, type SparringPersonaId } from '@echospar/shared';
import { CallButton } from '../components/CallButton';

const PERSONAS: SparringPersonaId[] = ['curie', 'socrates', 'investor'];

export default function HomePage() {
  const ukNumber = process.env.NEXT_PUBLIC_UK_PHONE_NUMBER ?? '+44 7000 000000';
  const frNumber = process.env.NEXT_PUBLIC_FR_PHONE_NUMBER ?? '+33 6 00 00 00 00';

  return (
    <main className="container">
      <section className="hero">
        <span className="badge">Twilio Voice AI Hackathon · Track 2</span>
        <h1>
          The world&rsquo;s toughest conversations,
          <br />
          <span style={{ color: 'var(--amber)' }}>one phone call away.</span>
        </h1>
        <p>
          Dial EchoSpar&rsquo;s AI Switchboard and get patched live into Professor Curie, Socrates,
          or The Investor. Real interruptions, parallel Shadow Evaluator scoring via Twilio Sync,
          opt-in SMS debriefs, and cross-call rematches.
        </p>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.85rem', marginTop: '1.6rem' }}>
          <CallButton />
          <Link href="/live" className="btn btn-secondary">
            Open Live Case Strength Meter &rarr;
          </Link>
        </div>
      </section>

      <section className="grid-2" style={{ marginTop: '2.2rem' }}>
        <div className="card">
          <div className="pill" style={{ marginBottom: '0.5rem' }}>United Kingdom Line · EN</div>
          <div className="mono" style={{ fontSize: '1.35rem', fontWeight: 700 }}>{ukNumber}</div>
          <p className="muted" style={{ fontSize: '0.9rem', marginTop: '0.35rem' }}>
            English default (`en-GB-Journey-*`) + mid-call switch to French &amp; two-way SMS rematch debriefs.
          </p>
        </div>
        <div className="card">
          <div className="pill" style={{ marginBottom: '0.5rem' }}>France Line · FR</div>
          <div className="mono" style={{ fontSize: '1.35rem', fontWeight: 700 }}>{frNumber}</div>
          <p className="muted" style={{ fontSize: '0.9rem', marginTop: '0.35rem' }}>
            French default (`fr-FR-Journey-*`) — dial `+44` then `+33` from the same phone for a bilingual rematch!
          </p>
        </div>
      </section>

      <section style={{ marginTop: '2.6rem' }}>
        <h2 style={{ fontSize: '1.3rem', marginBottom: '0.35rem' }}>Choose Your Opponent</h2>
        <p className="muted" style={{ fontSize: '0.92rem' }}>
          The Switchboard routes you in one turn based on what you&rsquo;re defending—or name them directly.
        </p>
        <div className="grid-3">
          {PERSONAS.map((id) => {
            const p = PERSONA_SPECS[id];
            return (
              <div className="card" key={id}>
                <div className="pill pill-warn" style={{ marginBottom: '0.65rem' }}>
                  {p.domain}
                </div>
                <h3 style={{ fontSize: '1.15rem', marginBottom: '0.4rem' }}>{p.displayName}</h3>
                <p className="muted" style={{ fontSize: '0.9rem', marginBottom: '0.85rem' }}>
                  {p.tagline}
                </p>
                <p style={{ fontSize: '0.88rem', fontStyle: 'italic', color: 'var(--amber)' }}>
                  &ldquo;{p.signatureChallenge}&rdquo;
                </p>
              </div>
            );
          })}
        </div>
      </section>
    </main>
  );
}
