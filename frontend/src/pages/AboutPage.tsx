import { PageHeader } from '../components/common/Layout';
import { routeTo } from '../router';

export function AboutPage() {
  return (
    <div>
      <PageHeader
        eyebrow="A ChankArts product"
        title="About BeatScribe"
        subtitle={
          <>
            <strong>From audio to notation.</strong> Drum transcription &amp; notation for
            students, teachers and arrangers.
          </>
        }
      />

      <div className="stack">
        <section className="card">
          <div className="card-title">
            <h3>Why this exists</h3>
          </div>
          <p>
            Learning a song from a recording means listening over and over, guessing where the
            kick lands, arguing with a metronome. BeatScribe shortens that loop: it isolates
            the drums, transcribes the performance and engraves it as a readable score you can
            print, correct and practise from.
          </p>
          <p style={{ marginBottom: 0 }}>
            It is built for students, teachers and arrangers who want a <em>starting point</em> —
            not a black box that claims to be perfect.
          </p>
        </section>

        <section className="card gate-card">
          <div className="card-title">
            <h3>Our philosophy</h3>
          </div>
          <p className="philosophy-line">
            “AI assists the musician. The musician remains in control.”
          </p>
          <p>
            That line is not decoration. It is enforced in the product:
          </p>
          <ul>
            <li>
              <strong>Checkpoint 1 — separation approval.</strong> You listen to the separated
              drum stem and answer six review questions before transcription is even allowed. The
              server refuses to transcribe an unapproved stem (HTTP 403), so the control can never
              be bypassed by a stale UI.
            </li>
            <li>
              <strong>Checkpoint 2 — score review.</strong> You correct the engraved score before
              export: instruments, rhythm, accents, added or deleted hits. Every change is a
              recorded human edit; the AI's original guess stays visible and restorable.
            </li>
            <li>
              <strong>Confidence is an aid, not proof.</strong> Values are shown in three levels
              (high, medium, low) to direct your attention. Nothing is hidden — uncertain hits are
              flagged and rendered, never dropped.
            </li>
            <li>
              <strong>Human values win.</strong> If you enter 120 BPM and the model hears 128, the
              app reports the difference and keeps your 120.
            </li>
          </ul>
          <p style={{ marginBottom: 0 }}>
            We never claim 100% accuracy. Measured performance on isolated drum stems is roughly
            F ≈ 0.88; on real commercial mixes it is lower, which is exactly why both checkpoints
            exist.
          </p>
        </section>

        <section className="card">
          <div className="card-title">
            <h3>How it works</h3>
          </div>
          <div className="grid-3">
            <div className="panel">
              <div className="panel-title">Listen</div>
              <p className="small muted" style={{ margin: 0 }}>
                Upload a song (MP3, WAV, FLAC, M4A). It is stored read-only — BeatScribe never
                modifies your original file.
              </p>
            </div>
            <div className="panel">
              <div className="panel-title">Decode</div>
              <p className="small muted" style={{ margin: 0 }}>
                Demucs v4 separates the drum stem; ADTOF (Zehren et al., ISMIR 2021) and a DSP
                refinement pass identify the instruments and their timing.
              </p>
            </div>
            <div className="panel">
              <div className="panel-title">Read</div>
              <p className="small muted" style={{ margin: 0 }}>
                The score is engraved on screen with VexFlow and printed as a vector PDF through
                MuseScore — with a legend, measure numbers and honest confidence markers.
              </p>
            </div>
          </div>
          <p className="small muted" style={{ marginTop: '1rem', marginBottom: 0 }}>
            …and then <strong>play</strong>. Print the score, sit behind the kit, and make it
            yours.
          </p>
        </section>

        <div className="row">
          <a className="btn btn-primary" href={routeTo('new')}>
            Start new project
          </a>
          <a className="btn btn-secondary" href={routeTo('settings')}>
            See installed models & capabilities
          </a>
        </div>
      </div>
    </div>
  );
}
