/**
 * Human Gate 1 — the separation review checklist.
 * Transcription is not allowed until a human explicitly approves the stem.
 */

import type {
  SeparationAttempt,
  SeparationChecklist,
} from '../../types/contract';
import { CHECKLIST_KEYS, CHECKLIST_LABELS } from '../../types/contract';
import { formatDuration, formatTimestamp } from '../../services/api';

export function ApprovalChecklist({
  value,
  notes,
  disabled,
  onChange,
  onNotesChange,
}: {
  value: SeparationChecklist;
  notes: string;
  disabled?: boolean;
  onChange: (next: SeparationChecklist) => void;
  onNotesChange: (notes: string) => void;
}) {
  return (
    <div className="panel">
      <div className="panel-title">Review checklist — listen before you decide</div>
      {CHECKLIST_KEYS.map((key) => (
        <label className="checkbox-row" key={key} htmlFor={`check-${key}`}>
          <input
            id={`check-${key}`}
            type="checkbox"
            checked={value[key]}
            disabled={disabled}
            onChange={(e) => onChange({ ...value, [key]: e.target.checked })}
          />
          <span className="label-text">{CHECKLIST_LABELS[key]}</span>
        </label>
      ))}
      <div className="field" style={{ marginTop: '0.85rem' }}>
        <label htmlFor="approval-notes">Notes for the record (optional)</label>
        <textarea
          id="approval-notes"
          className="textarea"
          value={notes}
          disabled={disabled}
          placeholder="e.g. minor vocal bleed in chorus 2"
          onChange={(e) => onNotesChange(e.target.value)}
        />
      </div>
    </div>
  );
}

export function AttemptCard({
  attempt,
  selected,
  onSelect,
}: {
  attempt: SeparationAttempt;
  selected: boolean;
  onSelect: () => void;
}) {
  const statusBadge =
    attempt.status === 'approved'
      ? 'badge-success'
      : attempt.status === 'awaiting_approval'
        ? 'badge-warning'
        : attempt.status === 'failed'
          ? 'badge-danger'
          : attempt.status === 'rejected'
            ? 'badge-danger'
            : '';

  return (
    <div className={`list-item${selected ? ' selected' : ''}`}>
      <div className="main">
        <div className="title">
          {attempt.model_name} <span className="muted tiny">v{attempt.model_version}</span>
        </div>
        <div className="tiny muted">
          {formatTimestamp(attempt.created_at)}
          {attempt.processing_seconds !== null
            ? ` · processed in ${formatDuration(attempt.processing_seconds)}`
            : ''}
          {attempt.stem_duration_seconds !== null
            ? ` · stem ${formatDuration(attempt.stem_duration_seconds)}`
            : ''}
        </div>
        <div className="tiny faint mono">
          {Object.entries(attempt.parameters ?? {})
            .map(([key, val]) => `${key}=${val === null ? 'null' : String(val)}`)
            .join('  ')}
        </div>
        {attempt.error ? (
          <div className="tiny" style={{ color: 'var(--danger)' }}>
            {attempt.error}
          </div>
        ) : null}
      </div>
      <span className={`badge ${statusBadge}`}>{attempt.status.replace('_', ' ')}</span>
      <button type="button" className="btn btn-secondary btn-sm" onClick={onSelect}>
        {selected ? 'Reviewing' : 'Review'}
      </button>
    </div>
  );
}
