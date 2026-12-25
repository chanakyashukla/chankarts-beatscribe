/**
 * Optional musical parameters (Stage 1).
 *
 * Philosophy: the user's value ALWAYS wins. When the AI disagrees it only
 * reports `discrepancy_warning` — the UI never silently overwrites.
 * Half-time / double-time tempo are surfaced as CHOICES, never guessed.
 */

import type {
  BpmCandidate,
  MeterCandidate,
  MusicalParameters,
  TimeSignature,
} from '../../types/contract';
import { Banner } from '../common/Feedback';
import { RadioCard, TextField } from '../common/Layout';

const PRESET_METERS: TimeSignature[] = [
  { numerator: 2, denominator: 4 },
  { numerator: 3, denominator: 4 },
  { numerator: 4, denominator: 4 },
  { numerator: 5, denominator: 4 },
  { numerator: 6, denominator: 8 },
  { numerator: 7, denominator: 8 },
];

function meterKey(ts: TimeSignature | null): string {
  return ts ? `${ts.numerator}/${ts.denominator}` : '';
}

export function BpmPanel({
  params,
  busy,
  onManualBpmChange,
  onUseDetected,
  onAcceptCandidate,
  onDetect,
}: {
  params: MusicalParameters;
  busy: boolean;
  onManualBpmChange: (bpm: number | null) => void;
  onUseDetected: () => void;
  onAcceptCandidate: (candidate: BpmCandidate) => void;
  onDetect: () => void;
}) {
  const manual = params.bpm_mode === 'manual';

  return (
    <div className="panel">
      <div className="panel-title">Tempo (BPM) — optional</div>

      <RadioCard
        id="bpm-manual"
        name="bpm-mode"
        title="I know the BPM"
        desc="Your value is used exactly as entered."
        selected={manual}
        onSelect={() => onManualBpmChange(params.bpm ?? 120)}
        disabled={busy}
      />

      {manual ? (
        <div style={{ margin: '0.75rem 0 1rem' }}>
          <TextField
            id="bpm-value"
            label="BPM"
            type="number"
            min={20}
            max={300}
            step={0.1}
            value={params.bpm !== null ? String(params.bpm) : ''}
            onChange={(value) =>
              onManualBpmChange(value === '' ? null : Number(value))
            }
            disabled={busy}
            hint="The tempo you hear the song in."
          />
        </div>
      ) : null}

      <RadioCard
        id="bpm-auto"
        name="bpm-mode"
        title="Detect BPM automatically"
        desc="Runs tempo + meter estimation. You choose which candidate fits the feel."
        selected={!manual}
        onSelect={() => {
          onUseDetected();
          onDetect();
        }}
        disabled={busy}
      />

      {!manual ? (
        <div style={{ marginTop: '0.85rem' }}>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={onDetect}
            disabled={busy}
          >
            {busy ? 'Estimating…' : 'Detect BPM automatically'}
          </button>

          {params.bpm_candidates.length > 0 ? (
            <div style={{ marginTop: '0.9rem' }}>
              <div className="panel-title">
                Detected {params.detected_bpm?.toFixed(1)} BPM — is that the feel you mean?
              </div>
              <div className="stack" style={{ gap: '0.55rem' }}>
                {params.bpm_candidates.map((candidate) => (
                  <button
                    key={`${candidate.bpm}-${candidate.interpretation}`}
                    type="button"
                    className="list-item"
                    style={{ textAlign: 'left', cursor: 'pointer', width: '100%' }}
                    disabled={busy}
                    onClick={() => onAcceptCandidate(candidate)}
                  >
                    <div className="main">
                      <div className="title">
                        {candidate.bpm.toFixed(1)} BPM{' '}
                        <span className="badge badge-accent">{candidate.interpretation}</span>
                      </div>
                      <div className="tiny muted">
                        Confidence {Math.round(candidate.confidence * 100)}% — an estimate, not
                        proof. Choose it if it matches what you hear.
                      </div>
                    </div>
                    <span className="btn btn-secondary btn-sm">Use this</span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <p className="tiny muted" style={{ marginTop: '0.75rem' }}>
              No estimate yet. Half-time and double-time alternatives are shown as choices after
              detection — the app never picks a feel for you.
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}

export function TimeSignaturePanel({
  params,
  busy,
  onManualChange,
  onUseDetected,
  onAcceptCandidate,
}: {
  params: MusicalParameters;
  busy: boolean;
  onManualChange: (ts: TimeSignature) => void;
  onUseDetected: () => void;
  onAcceptCandidate: (candidate: MeterCandidate) => void;
}) {
  const manual = params.time_signature_mode === 'manual';
  const currentKey = meterKey(params.time_signature);
  const presetValues = PRESET_METERS.map(meterKey);
  const isPreset = presetValues.includes(currentKey);
  const customSelected = manual && !isPreset;

  return (
    <div className="panel">
      <div className="panel-title">Time signature — optional</div>

      <RadioCard
        id="ts-manual"
        name="ts-mode"
        title="I know the time signature"
        desc="Pick a meter or enter a custom one."
        selected={manual}
        onSelect={() =>
          onManualChange(params.time_signature ?? { numerator: 4, denominator: 4 })
        }
        disabled={busy}
      />

      {manual ? (
        <div style={{ margin: '0.75rem 0 1rem' }}>
          <div className="row" role="group" aria-label="Time signature presets">
            {PRESET_METERS.map((ts) => (
              <button
                key={meterKey(ts)}
                type="button"
                className={`btn ${currentKey === meterKey(ts) ? 'btn-primary' : 'btn-secondary'} btn-sm`}
                disabled={busy}
                onClick={() => onManualChange(ts)}
              >
                {ts.numerator}/{ts.denominator}
              </button>
            ))}
            <button
              type="button"
              className={`btn ${customSelected ? 'btn-primary' : 'btn-secondary'} btn-sm`}
              disabled={busy}
              onClick={() =>
                onManualChange(params.time_signature ?? { numerator: 5, denominator: 4 })
              }
            >
              Other / Custom
            </button>
          </div>

          {customSelected ? (
            <div className="grid-2" style={{ marginTop: '0.85rem' }}>
              <TextField
                id="ts-numerator"
                label="Numerator (beats per bar)"
                type="number"
                min={1}
                max={32}
                step={1}
                value={String(params.time_signature?.numerator ?? 4)}
                onChange={(value) =>
                  onManualChange({
                    numerator: Number(value) || 4,
                    denominator: params.time_signature?.denominator ?? 4,
                  })
                }
                disabled={busy}
              />
              <TextField
                id="ts-denominator"
                label="Denominator (beat value)"
                type="number"
                min={2}
                max={16}
                step={2}
                value={String(params.time_signature?.denominator ?? 4)}
                onChange={(value) =>
                  onManualChange({
                    numerator: params.time_signature?.numerator ?? 4,
                    denominator: Number(value) || 4,
                  })
                }
                disabled={busy}
              />
            </div>
          ) : null}
        </div>
      ) : null}

      <RadioCard
        id="ts-auto"
        name="ts-mode"
        title="Let AI estimate"
        desc="Beat-grouping estimation. Reliable on 4/4 and 3/4; rough on 5/4 and 7/8."
        selected={!manual}
        onSelect={onUseDetected}
        disabled={busy}
      />

      {!manual && params.meter_candidates.length > 0 ? (
        <div style={{ marginTop: '0.85rem' }}>
          <div className="panel-title">Meter candidates — your call</div>
          <div className="stack" style={{ gap: '0.55rem' }}>
            {params.meter_candidates.map((candidate) => (
              <button
                key={meterKey(candidate.time_signature)}
                type="button"
                className="list-item"
                style={{ textAlign: 'left', cursor: 'pointer', width: '100%' }}
                disabled={busy}
                onClick={() => onAcceptCandidate(candidate)}
              >
                <div className="main">
                  <div className="title">
                    {candidate.time_signature.numerator}/{candidate.time_signature.denominator}
                  </div>
                  <div className="tiny muted">
                    Confidence {Math.round(candidate.confidence * 100)}% — estimation only.
                  </div>
                </div>
                <span className="btn btn-secondary btn-sm">Use this</span>
              </button>
            ))}
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            style={{ marginTop: '0.65rem' }}
            disabled={busy}
            onClick={onUseDetected}
          >
            Use the top estimate ({meterKey(params.detected_time_signature)})
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function DiscrepancyWarning({ warning }: { warning: string | null }) {
  if (!warning) return null;
  return (
    <Banner tone="warning" title="Heads up — the AI hears it differently">
      <p style={{ margin: 0 }}>{warning}</p>
    </Banner>
  );
}
