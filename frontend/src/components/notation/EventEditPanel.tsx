/**
 * EventEditPanel — Human Gate 2 correction surface.
 * Clicking a note in the score opens this panel. Every change is an explicit
 * human decision sent to the API; the AI original is always kept and can be
 * restored. Confidence is displayed as an aid, never as proof.
 */

import type {
  DrumEvent,
  DrumEventEdit,
  Instrument,
  NotationItem,
} from '../../types/contract';
import { INSTRUMENTS, INSTRUMENT_LABELS } from '../../types/contract';
import {
  CONFIDENCE_COPY,
  confidenceLevel,
  gridSlots,
} from './notationMapping';

export interface EventEditPanelProps {
  event: DrumEvent;
  item: NotationItem;
  measureNumber: number;
  measureLengthQuarters: number;
  beatLengthQuarters: number;
  quantiseGrid: string;
  busy: boolean;
  onChange: (edit: DrumEventEdit) => void;
  onDelete: () => void;
  onRevert: () => void;
  onSetReviewStatus: (status: 'confirmed' | 'needs_review') => void;
  onClose: () => void;
}

function formatSeconds(value: number): string {
  return `${value.toFixed(3)} s`;
}

export function EventEditPanel({
  event,
  item,
  measureNumber,
  measureLengthQuarters,
  beatLengthQuarters,
  quantiseGrid,
  busy,
  onChange,
  onDelete,
  onRevert,
  onSetReviewStatus,
  onClose,
}: EventEditPanelProps) {
  const level = confidenceLevel(item.confidence);
  const slots = gridSlots(quantiseGrid, measureLengthQuarters, beatLengthQuarters);
  const currentSlot = slots.reduce((best, slot) => {
    return Math.abs(slot.position - item.start_quarters) < Math.abs(best.position - item.start_quarters)
      ? slot
      : best;
  }, slots[0]);

  const levelBadge =
    level === 'normal' ? 'badge-success' : level === 'subtle' ? 'badge-warning' : 'badge-danger';
  const levelText =
    level === 'normal'
      ? 'high confidence'
      : level === 'subtle'
        ? 'medium confidence — check it'
        : 'low confidence — please verify';

  return (
    <aside className="edit-panel" aria-label="Selected hit editor">
      <div className="panel-head">
        <h3 style={{ margin: 0 }}>Edit hit</h3>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close edit panel">
          ✕
        </button>
      </div>

      <div className="row">
        <span className={`badge ${levelBadge}`}>{levelText}</span>
        <span className={`badge ${item.source === 'human' ? 'badge-violet' : 'badge-accent'}`}>
          {item.source === 'human' ? 'Human edited' : 'AI output'}
        </span>
        <span className="badge">{(item.review_status ?? 'auto').replace('_', ' ')}</span>
      </div>

      <p className="tiny muted" style={{ margin: 0 }}>
        {CONFIDENCE_COPY}
      </p>

      <dl className="kv">
        <dt>Event</dt>
        <dd className="mono tiny">{event.event_id}</dd>
        <dt>Measure</dt>
        <dd>
          {measureNumber} · at {formatSeconds(event.timestamp_seconds)} in the recording
        </dd>
        <dt>Timing</dt>
        <dd>
          {event.timing_deviation_ms >= 0 ? '+' : ''}
          {event.timing_deviation_ms.toFixed(1)} ms vs. the notated position
          {event.beat_position !== null ? ` · beat ${event.beat_position}` : ''}
          {event.subdivision ? ` · grid ${event.subdivision}` : ''}
        </dd>
        <dt>Confidence</dt>
        <dd>{Math.round(item.confidence * 100)}%</dd>
        <dt>Velocity</dt>
        <dd>{item.velocity} / 127</dd>
      </dl>

      <div className="field">
        <label htmlFor="edit-instrument">Instrument</label>
        <select
          id="edit-instrument"
          className="select"
          value={item.instrument}
          disabled={busy}
          onChange={(e) => onChange({ instrument_type: e.target.value as Instrument })}
        >
          {INSTRUMENTS.map((instrument) => (
            <option key={instrument} value={instrument}>
              {INSTRUMENT_LABELS[instrument]}
            </option>
          ))}
        </select>
      </div>

      <div className="field">
        <span className="field-label" id="edit-position-label">
          Rhythmic position in the measure ({quantiseGrid} grid)
        </span>
        <div className="grid-select" role="group" aria-labelledby="edit-position-label">
          {slots.map((slot) => (
            <button
              key={slot.position}
              type="button"
              className={currentSlot && currentSlot.position === slot.position ? 'active' : undefined}
              aria-pressed={currentSlot ? currentSlot.position === slot.position : undefined}
              disabled={busy}
              title={`${slot.position} quarter-note units from the start of the measure`}
              onClick={() => onChange({ notation_position: slot.position })}
            >
              {slot.label}
            </button>
          ))}
        </div>
        <span className="hint">
          The displayed value is the backend's notated position (
          {item.start_quarters.toFixed(2)} quarter notes into the bar). The original audio
          timestamp is preserved when you move a hit.
        </span>
      </div>

      <label className="checkbox-row" htmlFor="edit-accent">
        <input
          id="edit-accent"
          type="checkbox"
          checked={item.accent}
          disabled={busy}
          onChange={(e) => onChange({ accent: e.target.checked })}
        />
        <span className="label-text">Accent</span>
      </label>

      <div className="row">
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={busy || item.review_status === 'confirmed'}
          onClick={() => onSetReviewStatus('confirmed')}
        >
          Mark as reviewed
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={busy || item.review_status === 'needs_review'}
          onClick={() => onSetReviewStatus('needs_review')}
        >
          Flag for review
        </button>
      </div>

      <div className="row">
        <button type="button" className="btn btn-danger btn-sm" disabled={busy} onClick={onDelete}>
          Delete this hit
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={busy || !event.ai_original}
          onClick={onRevert}
          title={
            event.ai_original
              ? 'Restore the values the AI originally produced'
              : 'No AI original stored — this hit has not been edited'
          }
        >
          Revert to AI original
        </button>
      </div>

      {event.ai_original ? (
        <div className="panel" style={{ fontSize: '0.84rem' }}>
          <div className="panel-title">AI original (immutable)</div>
          <dl className="kv">
            <dt>Instrument</dt>
            <dd>{INSTRUMENT_LABELS[event.ai_original.instrument_type]}</dd>
            <dt>Position</dt>
            <dd>{Number(event.ai_original.notation_position ?? 0).toFixed(2)} quarter notes</dd>
            <dt>Accent</dt>
            <dd>{event.ai_original.accent ? 'yes' : 'no'}</dd>
            <dt>Status</dt>
            <dd>{String(event.ai_original.review_status ?? 'auto').replace('_', ' ')}</dd>
          </dl>
        </div>
      ) : null}
    </aside>
  );
}
