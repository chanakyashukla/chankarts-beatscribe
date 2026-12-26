/**
 * Welcome screen — the official entrance to ChankArts BeatScribe.
 *
 * This is the product's front door: identity, what the product does, and one
 * deliberate action ("OPEN BEATSCRIBE") into the existing workspace. It does not
 * replace the workspace and does not touch any processing flow — the approval
 * gate, transcription and score editing are all downstream and unchanged.
 *
 * Visual identity: percussion notation (staff, noteheads), gold on ink, in the
 * ChankArts product system. No stock imagery, no drum-kit illustration — the
 * product reads and writes notation; it is not a virtual instrument.
 */

import { isBackendConfigured } from '../services/api';
import { useTheme } from '../hooks/useTheme';
import { routeTo } from '../router';

const BASE_URL = import.meta.env.BASE_URL;

/* -------------------------------------------------------------- notation motif */

/**
 * Percussion-notation motif: a staff with x noteheads (cymbals / hi-hat) above and
 * filled noteheads (drums) on the staff — the same vocabulary as the BeatScribe mark.
 *
 * Strokes use solid colours rather than a CSS-variable gradient: SVG gradient stops
 * referencing custom properties do not resolve reliably across renderers.
 */
function PercussionMotif() {
  return (
    <svg
      className="welcome-motif"
      viewBox="0 0 680 132"
      role="img"
      aria-label="Percussion notation: a drum score written on a staff"
      preserveAspectRatio="xMidYMid meet"
    >
      {/* five-line percussion staff, fading at both edges */}
      <g stroke="var(--welcome-gold)" strokeWidth="1.6" strokeLinecap="round">
        {[52, 68, 84, 100, 116].map((y) => (
          <line key={y} x1="24" y1={y} x2="656" y2={y} opacity="0.42" />
        ))}
      </g>

      {/* percussion clef — two heavy bars on the staff */}
      <g fill="var(--welcome-gold)" opacity="0.8">
        <rect x="42" y="56" width="3.6" height="56" rx="1.7" />
        <rect x="51" y="56" width="3.6" height="56" rx="1.7" />
      </g>

      {/* hi-hat / cymbal line: x noteheads just above the staff, beamed */}
      <g stroke="var(--welcome-gold)" strokeWidth="2.3" strokeLinecap="round">
        {[150, 230, 310, 390, 470, 550].map((x) => (
          <g key={`x-${x}`}>
            <line x1={x - 7} y1={31} x2={x + 7} y2={45} />
            <line x1={x - 7} y1={45} x2={x + 7} y2={31} />
            <line x1={x + 6} y1={38} x2={x + 6} y2={52} strokeWidth="1.6" />
          </g>
        ))}
        <line x1="156" y1="27" x2="556" y2="27" strokeWidth="3.2" />
      </g>

      {/* drum line: filled noteheads on the staff */}
      <g fill="var(--welcome-gold)">
        {[
          { x: 190, y: 108, up: false },
          { x: 270, y: 76, up: true },
          { x: 350, y: 108, up: false },
          { x: 430, y: 92, up: true },
          { x: 510, y: 76, up: true },
        ].map((n) => (
          <g key={`n-${n.x}`}>
            <ellipse cx={n.x} cy={n.y} rx="7.6" ry="5.6" transform={`rotate(-20 ${n.x} ${n.y})`} />
            {n.up ? (
              <rect x={n.x + 5.8} y={n.y - 34} width="1.8" height="34" rx="0.9" />
            ) : (
              <rect x={n.x - 7.6} y={n.y} width="1.8" height="32" rx="0.9" />
            )}
          </g>
        ))}
      </g>
    </svg>
  );
}

/* -------------------------------------------------------------- capabilities */

const CAPABILITIES: { step: string; title: string; body: string }[] = [
  {
    step: '1',
    title: 'Separate',
    body: 'Isolate drum performances from mixed audio.',
  },
  {
    step: '2',
    title: 'Analyze',
    body: 'Detect percussion hits and estimate tempo and metre.',
  },
  {
    step: '3',
    title: 'Transcribe',
    body: 'Generate readable percussion notation.',
  },
  {
    step: '4',
    title: 'Edit',
    body: 'Review and refine the generated score.',
  },
  {
    step: '5',
    title: 'Export',
    body: 'Create a PDF score.',
  },
];

/* -------------------------------------------------------------- screen */

export function WelcomePage() {
  const { theme, setTheme } = useTheme();

  return (
    <main className="welcome">
      <header className="welcome-top">
        <a className="welcome-brand" href="https://chankarts.com/" target="_blank" rel="noopener noreferrer">
          <span className="welcome-brand-name">ChankArts</span>
          <span className="welcome-brand-sub">Digital Labs</span>
        </a>
        <div className="welcome-top-actions">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setTheme(theme === 'standard' ? 'gold_on_black' : 'standard')}
            aria-label="Switch theme"
            title="Switch theme"
          >
            {theme === 'standard' ? '◐ Gold' : '◑ Standard'}
          </button>
          <a
            className="btn btn-ghost btn-sm"
            href="https://chankarts.com/"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Back to the ChankArts website"
          >
            ← Back to ChankArts
          </a>
        </div>
      </header>

      <section className="welcome-hero">
        <div className="welcome-hero-inner">
          <div className="welcome-presents-row">
            <img
              className="welcome-labs-logo"
              src={`${BASE_URL}chankarts-digital-labs.png`}
              alt="ChankArts Digital Labs"
              width={64}
              height={64}
              draggable={false}
            />
            <p className="welcome-presents">ChankArts Digital Labs presents</p>
          </div>

          <h1 className="welcome-product">BeatScribe</h1>
          <p className="welcome-category">Drum Transcription &amp; Notation</p>
          <p className="welcome-tagline">From audio to notation.</p>

          <PercussionMotif />

          <p className="welcome-lede">Turn drum recordings into editable percussion scores.</p>
          <p className="welcome-detail">
            Separate drums, analyze rhythmic patterns, generate percussion notation, refine your
            score, and export it as a PDF.
          </p>

          <a className="btn btn-primary btn-lg welcome-cta" href={routeTo('workspace')}>
            OPEN BEATSCRIBE →
          </a>
        </div>
      </section>

      {!isBackendConfigured ? (
        <div className="welcome-notice">
          <span className="welcome-notice-icon" aria-hidden="true">
            ⓘ
          </span>
          <p>
            <strong>Online audio processing is currently unavailable.</strong> The BeatScribe
            interface and notation preview are accessible; live transcription requires the
            connected processing backend.
          </p>
        </div>
      ) : null}

      <section className="welcome-capabilities" aria-labelledby="welcome-capabilities-title">
        <h2 id="welcome-capabilities-title" className="welcome-section-title">
          What BeatScribe does
        </h2>
        <ol className="welcome-capability-list">
          {CAPABILITIES.map((capability) => (
            <li key={capability.step} className="welcome-capability">
              <span className="welcome-capability-step" aria-hidden="true">
                {capability.step}
              </span>
              <div>
                <h3 className="welcome-capability-title">{capability.title}</h3>
                <p className="welcome-capability-body">{capability.body}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <footer className="welcome-footer">
        <p className="welcome-footer-brand">A ChankArts product</p>
        <p className="welcome-footer-meta">Developed by ChankArts Digital Labs</p>
        <p className="welcome-footer-meta">© 2026 Chanakya Shukla</p>
        <p className="welcome-footer-links">
          <a href="https://chankarts.com/" target="_blank" rel="noopener noreferrer">
            Back to ChankArts
          </a>
          <span aria-hidden="true"> · </span>
          <a href={routeTo('workspace')}>Open BeatScribe</a>
        </p>
      </footer>
    </main>
  );
}
