import { routeTo } from '../router';

export function HomePage() {
  return (
    <div>
      <section className="hero">
        <div className="hero-kicker">ChankArts Digital Labs presents</div>
        <h1>BeatScribe</h1>
        <div className="hero-descriptor">Drum Transcription &amp; Notation</div>
        <p className="hero-tagline">From audio to notation.</p>
        <div className="hero-endorsement">A ChankArts product</div>
        <p className="hero-sub">
          Turn drum recordings into editable percussion scores. BeatScribe analyzes an existing
          recording, isolates the drum performance and turns the detected rhythm into a score you
          can read, correct and print — with two mandatory human checkpoints, because AI assists
          the musician and the musician remains in control.
        </p>
        <div className="row" style={{ marginTop: '1.5rem' }}>
          <a className="btn btn-primary btn-lg" href={routeTo('new')}>
            START NEW PROJECT
          </a>
          <a className="btn btn-secondary btn-lg" href={routeTo('projects')}>
            Recent Projects
          </a>
          <a className="btn btn-ghost btn-lg" href={routeTo('about')}>
            Learn How It Works
          </a>
          <a className="btn btn-ghost btn-lg" href={routeTo('settings')}>
            Settings
          </a>
        </div>
      </section>

      <div className="grid-2">
        <section className="card gate-card">
          <div className="card-title">
            <h3>Two human checkpoints</h3>
          </div>
          <div className="stack">
            <div className="checkpoint">
              <span className="num">1</span>
              <div>
                <div className="cp-title">Approve the drum separation</div>
                <p className="small muted" style={{ margin: 0 }}>
                  Listen to the AI-separated drum stem next to the original before anything is
                  transcribed. No approval, no transcription — the gate is enforced by the
                  server, not by a greyed-out button.
                </p>
              </div>
            </div>
            <div className="checkpoint">
              <span className="num">2</span>
              <div>
                <div className="cp-title">Review and correct the score</div>
                <p className="small muted" style={{ margin: 0 }}>
                  Check every flagged hit, fix instruments and rhythm, and only then export the
                  printable PDF. Your ears finish what the model started.
                </p>
              </div>
            </div>
          </div>
        </section>

        <section className="card">
          <div className="card-title">
            <h3>Honest about accuracy</h3>
          </div>
          <p className="small muted">
            BeatScribe produces <strong>a strong first draft</strong> — the kind a student or
            teacher corrects in a few minutes. It never claims 100% accuracy. Confidence values are
            an aid to direct your attention, never proof that a note is right.
          </p>
          <p className="small muted" style={{ marginBottom: 0 }}>
            Uncertain AI output is never hidden: every low-confidence event is flagged
            <strong> needs review</strong>, and every human correction is kept visible next to the
            AI's original guess.
          </p>
        </section>
      </div>

      <section className="card" style={{ marginTop: '1.15rem' }}>
        <div className="card-title">
          <h3>The pipeline</h3>
          <span className="step-badge">Staged & auditable</span>
        </div>
        <div className="grid-3">
          {[
            ['1 · Upload', 'Your song, stored read-only. Waveform and playback preview.'],
            ['2 · Separate', 'Demucs v4 isolates the drum stem. You approve it — Human Gate 1.'],
            ['3 · Transcribe', 'ADTOF + DSP refinement turn the stem into drum events with confidence flags.'],
            ['4 · Review', 'VexFlow score, click-to-edit, bar-by-bar correction — Human Gate 2.'],
            ['5 · Export', 'A printable PDF score with legend and measure numbers — the deliverable.'],
            ['Always', 'Raw audio timing is preserved on every event. Nothing is invented or silently dropped.'],
          ].map(([title, text]) => (
            <div className="panel" key={title}>
              <div className="panel-title">{title}</div>
              <p className="small muted" style={{ margin: 0 }}>
                {text}
              </p>
            </div>
          ))}
        </div>
      </section>

      <p className="philosophy-line center" style={{ marginTop: '1.75rem' }}>
        “AI assists the musician. The musician remains in control.”
      </p>
    </div>
  );
}
