/**
 * Retry separation — choosing a different model/parameters is the honest
 * answer to a leaky stem. Every attempt is kept in the retry history.
 */

import { useState } from 'react';

import type { SeparationParams } from '../../types/contract';
import { Modal } from '../common/Feedback';
import { RadioCard, TextField } from '../common/Layout';

const MODELS = [
  {
    id: 'htdemucs',
    title: 'Demucs v4 (HTDemucs)',
    desc: 'Default. Best-in-class open separation; ~1–2× realtime on this machine.',
  },
  {
    id: 'htdemucs_ft',
    title: 'Demucs v4 fine-tuned (HTDemucs_ft)',
    desc: 'Quality option for dense mixes. Slightly cleaner, roughly twice as slow.',
  },
];

export function RetryDialog({
  currentModelName,
  busy,
  onConfirm,
  onClose,
}: {
  currentModelName: string | null;
  busy: boolean;
  onConfirm: (separatorId: string, params: SeparationParams) => void;
  onClose: () => void;
}) {
  const [separatorId, setSeparatorId] = useState<string>(
    currentModelName === 'htdemucs_ft' ? 'htdemucs' : 'htdemucs_ft',
  );
  const [shifts, setShifts] = useState('1');
  const [overlap, setOverlap] = useState('0.25');
  const [segmentError, setSegmentError] = useState<string | null>(null);

  const handleConfirm = () => {
    const shiftsNum = Number(shifts);
    const overlapNum = Number(overlap);
    if (!Number.isFinite(overlapNum) || overlapNum < 0 || overlapNum > 0.5) {
      setSegmentError('Overlap must be a number between 0 and 0.5.');
      return;
    }
    setSegmentError(null);
    onConfirm(separatorId, {
      shifts: Number.isFinite(shiftsNum) ? shiftsNum : 1,
      overlap: overlapNum,
    });
  };

  return (
    <Modal title="Retry drum separation" onClose={onClose}>
      <p className="muted small">
        The current attempt stays in the history. Choose a model and parameters for the new
        attempt — a different model often resolves leakage differently.
      </p>

      <fieldset style={{ border: 'none', padding: 0, margin: '0 0 1rem' }}>
        <legend className="field-label" style={{ marginBottom: '0.5rem' }}>
          Separation model
        </legend>
        <div className="stack" style={{ gap: '0.55rem' }}>
          {MODELS.map((model) => (
            <RadioCard
              key={model.id}
              id={`retry-model-${model.id}`}
              name="retry-model"
              title={model.title}
              desc={model.desc}
              selected={separatorId === model.id}
              onSelect={() => setSeparatorId(model.id)}
              disabled={busy}
            />
          ))}
        </div>
      </fieldset>

      <div className="grid-2">
        <TextField
          id="retry-shifts"
          label="Shifts (randomised passes)"
          value={shifts}
          onChange={setShifts}
          type="number"
          min={0}
          max={5}
          step={1}
          hint="More shifts = more stable output, slower processing."
          disabled={busy}
        />
        <TextField
          id="retry-overlap"
          label="Overlap (0 – 0.5)"
          value={overlap}
          onChange={setOverlap}
          type="number"
          min={0}
          max={0.5}
          step={0.05}
          hint="Chunk overlap; reduces seams in long songs."
          disabled={busy}
        />
      </div>

      {segmentError ? (
        <p className="tiny" style={{ color: 'var(--danger)' }}>
          {segmentError}
        </p>
      ) : null}

      <div className="row" style={{ marginTop: '1rem' }}>
        <button type="button" className="btn btn-primary" onClick={handleConfirm} disabled={busy}>
          {busy ? 'Starting…' : 'Start new separation attempt'}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
          Cancel
        </button>
      </div>
    </Modal>
  );
}
