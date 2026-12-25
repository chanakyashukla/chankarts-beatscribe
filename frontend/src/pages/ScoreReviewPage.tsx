import { useEffect, useMemo, useState } from 'react';

import { TransportPanel } from '../components/audio/TransportPanel';
import {
  ApiErrorBanner,
  Banner,
  EmptyState,
  LoadingBlock,
  Stat,
} from '../components/common/Feedback';
import { PageHeader, SelectField } from '../components/common/Layout';
import { EventEditPanel } from '../components/notation/EventEditPanel';
import { InstrumentLegend } from '../components/notation/InstrumentLegend';
import { CONFIDENCE_COPY, confidenceLevel } from '../components/notation/notationMapping';
import type { AddHitInput } from '../components/notation/ScoreRenderer';
import { ScoreRenderer } from '../components/notation/ScoreRenderer';
import { useAsync } from '../hooks/useAsync';
import { useTransport } from '../hooks/useTransport';
import { navigate, routeTo } from '../router';
import { ApiError, api } from '../services/api';
import type {
  DrumEvent,
  DrumEventEdit,
  Instrument,
  NotationItem,
  ReviewStatus,
} from '../types/contract';
import { INSTRUMENTS, INSTRUMENT_LABELS } from '../types/contract';

export function ScoreReviewPage({ projectId }: { projectId: string }) {
  const [reloadKey, setReloadKey] = useState(0);
  const project = useAsync(() => api.projects.get(projectId), [projectId]);
  const score = useAsync(() => api.score.get(projectId), [projectId, reloadKey]);
  const events = useAsync(() => api.events.list(projectId), [projectId, reloadKey]);

  const scoreDoc = score.data;

  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [addMode, setAddMode] = useState(false);
  const [addInstrument, setAddInstrument] = useState<Instrument>('snare');
  const [measuresPerRow, setMeasuresPerRow] = useState(2);
  const [showConfidence, setShowConfidence] = useState(true);
  const [quantiseGrid, setQuantiseGrid] = useState('1/16');
  const [jumpValue, setJumpValue] = useState('');
  const [queueSelection, setQueueSelection] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<ApiError | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  useEffect(() => {
    if (scoreDoc) setQuantiseGrid(scoreDoc.quantise_grid);
  }, [scoreDoc?.quantise_grid, scoreDoc]);

  /* ------------------------------------------------------- audio transport */

  const sources = useMemo(() => {
    const list = [];
    const approved = project.data?.approved_separation_id;
    if (approved) {
      list.push({
        id: 'stem',
        url: api.separations.audioUrl(projectId, approved),
        label: 'AI drum stem',
      });
    }
    if (project.data?.audio) {
      list.push({ id: 'original', url: api.audio.streamUrl(projectId), label: 'Original song' });
    }
    return list;
  }, [project.data?.approved_separation_id, project.data?.audio, projectId]);

  const transport = useTransport(sources);

  /* ------------------------------------------------- derived score lookups */

  const eventsById = useMemo(() => {
    const map = new Map<string, DrumEvent>();
    for (const event of events.data ?? []) map.set(event.event_id, event);
    return map;
  }, [events.data]);

  const itemIndex = useMemo(() => {
    const map = new Map<string, { item: NotationItem; measure: number }>();
    for (const measure of scoreDoc?.measures ?? []) {
      for (const side of ['up', 'down'] as const) {
        for (const item of measure.voices[side]) {
          if (item.event_id) map.set(item.event_id, { item, measure: measure.number });
        }
      }
    }
    return map;
  }, [scoreDoc]);

  /* Score-synchronised playback: the current measure/event are found through
     each note's timestamp_seconds (raw audio timing preserved by the backend). */
  const eventMoments = useMemo(() => {
    const moments: { eventId: string; timestamp: number; measure: number }[] = [];
    for (const [eventId, entry] of itemIndex.entries()) {
      moments.push({
        eventId,
        timestamp: entry.item.timestamp_seconds,
        measure: entry.measure,
      });
    }
    moments.sort((a, b) => a.timestamp - b.timestamp);
    return moments;
  }, [itemIndex]);

  const currentMoment = useMemo(() => {
    const position = transport.position;
    let found: { eventId: string; timestamp: number; measure: number } | null = null;
    for (const moment of eventMoments) {
      if (moment.timestamp <= position + 0.05) found = moment;
      else break;
    }
    return found;
  }, [eventMoments, transport.position]);

  const currentMeasure = useMemo(() => {
    if (currentMoment) return currentMoment.measure;
    const measures = scoreDoc?.measures ?? [];
    let fallback: number | null = null;
    for (const measure of measures) {
      if (measure.start_seconds <= transport.position) fallback = measure.number;
      else break;
    }
    return fallback;
  }, [currentMoment, scoreDoc, transport.position]);

  /* ------------------------------------------------------------- actions */

  const refresh = () => setReloadKey((key) => key + 1);

  const runAction = async (action: () => Promise<void>) => {
    setBusy(true);
    setActionError(null);
    try {
      await action();
      refresh();
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err : new ApiError(500, String(err), 'CLIENT_ERROR'),
      );
    } finally {
      setBusy(false);
    }
  };

  const patchEvent = (eventId: string, edit: DrumEventEdit) =>
    runAction(async () => {
      await api.events.patch(projectId, eventId, edit);
    });

  const deleteEvent = (eventId: string) =>
    runAction(async () => {
      await api.events.remove(projectId, eventId);
      setSelectedEventId(null);
    });

  const revertEvent = (eventId: string) =>
    runAction(async () => {
      await api.events.revert(projectId, eventId);
    });

  const setReviewStatus = (eventId: string, status: ReviewStatus) =>
    patchEvent(eventId, { review_status: status });

  const bulkReview = () =>
    runAction(async () => {
      await api.events.review(projectId, {
        event_ids: Array.from(queueSelection),
        review_status: 'confirmed',
      });
      setQueueSelection(new Set());
      setStatusNote('Marked the selected hits as reviewed.');
    });

  const addHit = (input: AddHitInput) =>
    runAction(async () => {
      const created = await api.events.add(projectId, {
        instrument_type: input.instrument,
        timestamp_seconds: input.timestampSeconds,
      });
      setSelectedEventId(created.event_id);
      setStatusNote('Hit added — correct it in the edit panel if needed.');
    });

  const saveSettings = (next: { quantise_grid?: string; show_confidence?: boolean }) => {
    const mergedGrid = next.quantise_grid ?? quantiseGrid;
    const mergedConfidence = next.show_confidence ?? showConfidence;
    if (next.quantise_grid) setQuantiseGrid(next.quantise_grid);
    if (next.show_confidence !== undefined) setShowConfidence(next.show_confidence);
    void runAction(async () => {
      await api.score.updateSettings(projectId, {
        quantise_grid: mergedGrid,
        notation_profile_id: scoreDoc?.notation_profile_id ?? 'chankarts-standard-v1',
        show_confidence: mergedConfidence,
      });
    });
  };

  const snapshotRevision = () =>
    runAction(async () => {
      await api.score.createRevision(projectId, {
        name: `Review snapshot ${new Date().toLocaleString()}`,
      });
      setStatusNote('Revision snapshot saved.');
    });

  const jumpToMeasure = (raw: string) => {
    const number = Number(raw);
    const measure = scoreDoc?.measures.find((m) => m.number === number);
    if (!measure) return;
    transport.seek(measure.start_seconds);
    document
      .getElementById(`measure-${number}`)
      ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const loopCurrentBar = () => {
    if (!scoreDoc || currentMeasure === null) return;
    const index = scoreDoc.measures.findIndex((m) => m.number === currentMeasure);
    if (index < 0) return;
    const start = scoreDoc.measures[index].start_seconds;
    const end =
      scoreDoc.measures[index + 1]?.start_seconds ?? Math.max(start + 1, transport.duration);
    transport.setLoopRange(start, end);
    transport.seek(start);
    setStatusNote(`Looping measure ${currentMeasure}.`);
  };

  /* ------------------------------------------------------------ selection */

  const selectedEntry = selectedEventId ? itemIndex.get(selectedEventId) ?? null : null;
  const selectedEvent = selectedEventId ? eventsById.get(selectedEventId) ?? null : null;

  const reviewQueue = useMemo(
    () =>
      (events.data ?? []).filter(
        (event) => event.review_status === 'needs_review' || event.review_status === 'auto',
      ),
    [events.data],
  );

  const measureLengthQuarters =
    (4 * (scoreDoc?.time_signature.numerator ?? 4)) / (scoreDoc?.time_signature.denominator ?? 4);
  const beatLengthQuarters = 4 / (scoreDoc?.time_signature.denominator ?? 4);

  return (
    <div>
      <PageHeader
        eyebrow="Stage 4/5 of 6 · Human checkpoint 2"
        title="Score review"
        subtitle="This is the second checkpoint. Click any note to correct it. Confidence markers guide your attention — they are an aid, never proof."
        actions={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => window.print()}>
              Print this page
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => navigate(routeTo('export', projectId))}
            >
              Continue to export
            </button>
          </>
        }
      />

      <div className="stack">
        <ApiErrorBanner error={score.error} onRetry={score.reload} />
        <ApiErrorBanner error={events.error} onRetry={events.reload} />
        {actionError ? <ApiErrorBanner error={actionError} /> : null}

        {score.loading || events.loading ? <LoadingBlock label="Rendering the score…" /> : null}

        {!score.loading && !scoreDoc ? (
          <EmptyState
            icon="𝄞"
            title="No score yet"
            action={
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => navigate(routeTo('transcription', projectId))}
              >
                Go to transcription
              </button>
            }
          >
            A score is generated after transcription. Nothing is invented here — the page renders
            exactly what the backend engraved.
          </EmptyState>
        ) : null}

        {scoreDoc ? (
          <>
            {statusNote ? (
              <Banner tone="info" title={statusNote}>
                <p style={{ margin: 0 }}>
                  The score below reflects the backend's latest state.
                </p>
              </Banner>
            ) : null}

            {/* ------------------------------------------------ playback */}
            <section className="card no-print">
              <div className="card-title">
                <h3>Score-synchronised playback</h3>
                <span className="step-badge">
                  measure {currentMeasure ?? '—'}
                </span>
              </div>
              <TransportPanel transport={transport} showSpeed showLoop={false} />
              <div className="row" style={{ marginTop: '0.85rem' }}>
                <label className="row small muted" style={{ gap: '0.5rem' }}>
                  Jump to measure
                  <input
                    className="input"
                    type="number"
                    min={1}
                    style={{ width: '110px' }}
                    value={jumpValue}
                    onChange={(e) => setJumpValue(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') jumpToMeasure(jumpValue);
                    }}
                    aria-label="Jump to measure number"
                  />
                </label>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => jumpToMeasure(jumpValue)}
                  disabled={!jumpValue}
                >
                  Jump
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={loopCurrentBar}
                  disabled={currentMeasure === null}
                >
                  Loop this bar in audio
                </button>
                <span className="tiny muted">
                  Playback highlights the measure and hit currently sounding, using each note's
                  original <code>timestamp_seconds</code>.
                </span>
              </div>
            </section>

            {/* ------------------------------------------------ toolbar */}
            <section className="card no-print">
              <div className="card-title">
                <h3>Review tools</h3>
                <span className="step-badge">human in control</span>
              </div>

              <div className="grid-3">
                <SelectField
                  id="quantise-grid"
                  label="Quantise grid"
                  value={quantiseGrid}
                  onChange={(value) => saveSettings({ quantise_grid: value })}
                  options={[
                    { value: '1/8', label: '1/8 notes' },
                    { value: '1/16', label: '1/16 notes' },
                  ]}
                  hint="Applies to the rhythmic-position picker and the backend's notation settings."
                  disabled={busy}
                />
                <SelectField
                  id="measures-per-row"
                  label="Measures per row"
                  value={String(measuresPerRow)}
                  onChange={(value) => setMeasuresPerRow(Number(value))}
                  options={[
                    { value: '1', label: '1' },
                    { value: '2', label: '2' },
                    { value: '3', label: '3' },
                  ]}
                  disabled={busy}
                />
                <SelectField
                  id="add-instrument"
                  label="Instrument for added hits"
                  value={addInstrument}
                  onChange={(value) => setAddInstrument(value as Instrument)}
                  options={INSTRUMENTS.map((instrument) => ({
                    value: instrument,
                    label: INSTRUMENT_LABELS[instrument],
                  }))}
                  hint="Clicking a staff position uses the legend's instrument for that line."
                  disabled={busy}
                />
              </div>

              <div className="row">
                <label className="checkbox-row" htmlFor="show-confidence" style={{ padding: 0 }}>
                  <input
                    id="show-confidence"
                    type="checkbox"
                    checked={showConfidence}
                    onChange={(e) => saveSettings({ show_confidence: e.target.checked })}
                  />
                  <span className="label-text">Show confidence markers</span>
                </label>
                <button
                  type="button"
                  className={`btn ${addMode ? 'btn-primary' : 'btn-secondary'}`}
                  aria-pressed={addMode}
                  disabled={busy}
                  onClick={() => setAddMode((value) => !value)}
                >
                  {addMode ? 'Adding hits — click the score' : 'Add a hit'}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={busy}
                  onClick={snapshotRevision}
                >
                  Save a revision snapshot
                </button>
              </div>

              {addMode ? (
                <Banner tone="info" title="Add mode">
                  <p style={{ margin: 0 }}>
                    Click on a staff position inside a measure to add a hit there. The instrument
                    comes from the legend position you click (or the selector above), and the
                    rhythmic slot comes from the quantise grid. The backend owns the final
                    notation.
                  </p>
                </Banner>
              ) : null}

              <p className="tiny muted" style={{ marginTop: '0.85rem', marginBottom: 0 }}>
                {CONFIDENCE_COPY}
              </p>
            </section>

            {/* ------------------------------------------------ statistics */}
            <section className="grid-3">
              <Stat value={scoreDoc.statistics.total_events} label="Total events" />
              <Stat value={scoreDoc.statistics.needs_review} label="Need review" />
              <Stat value={scoreDoc.statistics.human_edited} label="Human edited" />
            </section>

            {/* ------------------------------------------------ the score */}
            <section className="score-paper">
              <div className="paper-head">
                <span className="score-title">{scoreDoc.title}</span>
                <span className="meta">
                  {scoreDoc.tempo_bpm} BPM · {scoreDoc.time_signature.numerator}/
                  {scoreDoc.time_signature.denominator}
                </span>
                <span className="meta">
                  notation profile {scoreDoc.notation_profile_id} · grid {scoreDoc.quantise_grid}
                </span>
              </div>

              <ScoreRenderer
                score={scoreDoc}
                selectedEventId={selectedEventId}
                onSelectEvent={setSelectedEventId}
                addMode={addMode}
                addInstrument={addInstrument}
                onAddHit={(input) => void addHit(input)}
                showConfidence={showConfidence}
                currentMeasure={currentMeasure}
                currentEventId={currentMoment?.eventId ?? null}
                measuresPerRow={measuresPerRow}
              />

              <div className="confidence-key">
                <span>
                  <span className="dot" style={{ background: 'transparent', border: '1px solid var(--paper-muted)' }} />
                  high confidence (≥ 85%) — no marker
                </span>
                <span>
                  <span className="dot subtle" /> medium (60–85%) — please check
                </span>
                <span>
                  <span className="dot prominent" /> low ({'<'}60%) — verify by ear
                </span>
                <span>
                  <span className="dot edited" /> human-edited hit
                </span>
              </div>

              <div style={{ marginTop: '1.35rem' }}>
                <InstrumentLegend legend={scoreDoc.legend} />
              </div>
            </section>

            {/* ------------------------------------------------ edit + queue */}
            <div className="grid-2">
              {selectedEntry && selectedEvent ? (
                <EventEditPanel
                  event={selectedEvent}
                  item={selectedEntry.item}
                  measureNumber={selectedEntry.measure}
                  measureLengthQuarters={measureLengthQuarters}
                  beatLengthQuarters={beatLengthQuarters}
                  quantiseGrid={quantiseGrid}
                  busy={busy}
                  onChange={(edit) => void patchEvent(selectedEvent.event_id, edit)}
                  onDelete={() => void deleteEvent(selectedEvent.event_id)}
                  onRevert={() => void revertEvent(selectedEvent.event_id)}
                  onSetReviewStatus={(status) =>
                    void setReviewStatus(selectedEvent.event_id, status)
                  }
                  onClose={() => setSelectedEventId(null)}
                />
              ) : (
                <div className="card">
                  <div className="card-title">
                    <h3>Nothing selected</h3>
                  </div>
                  <p className="muted small">
                    Click a notehead in the score to open its edit panel: instrument, rhythmic
                    position, accent, review status — plus delete and “revert to AI original”.
                  </p>
                  <p className="muted small" style={{ marginBottom: 0 }}>
                    Markers above notes show what needs your attention:{' '}
                    <strong style={{ color: 'var(--marker-subtle)' }}>medium confidence</strong>,{' '}
                    <strong style={{ color: 'var(--marker-prominent)' }}>low confidence</strong> and{' '}
                    <strong style={{ color: 'var(--marker-edited)' }}>human-edited</strong>.
                  </p>
                </div>
              )}

              <div className="card">
                <div className="card-title">
                  <h3>Review queue</h3>
                  <span className="step-badge">{reviewQueue.length} to check</span>
                </div>

                {reviewQueue.length === 0 ? (
                  <p className="small muted">
                    Everything here has been checked by a human. Flagged hits appear in this queue
                    as soon as the transcription marks any.
                  </p>
                ) : (
                  <>
                    <div className="review-queue">
                      {reviewQueue.map((event) => {
                        const entry = itemIndex.get(event.event_id);
                        const level = confidenceLevel(event.confidence);
                        return (
                          <div
                            className={`queue-item${selectedEventId === event.event_id ? ' selected' : ''}`}
                            key={event.event_id}
                          >
                            <input
                              type="checkbox"
                              checked={queueSelection.has(event.event_id)}
                              onChange={(e) => {
                                const next = new Set(queueSelection);
                                if (e.target.checked) next.add(event.event_id);
                                else next.delete(event.event_id);
                                setQueueSelection(next);
                              }}
                              aria-label={`Select hit ${event.event_id}`}
                            />
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              onClick={() => setSelectedEventId(event.event_id)}
                              style={{ flex: 1, justifyContent: 'flex-start', textAlign: 'left' }}
                            >
                              <span>
                                <strong>{INSTRUMENT_LABELS[event.instrument_type]}</strong>
                                {entry ? <span className="muted"> · m{entry.measure}</span> : null}
                                <span className="tiny muted">
                                  {' '}
                                  · {event.timestamp_seconds.toFixed(2)}s ·{' '}
                                  {Math.round(event.confidence * 100)}%{' '}
                                  {level === 'prominent' ? '(low)' : '(medium)'}
                                </span>
                              </span>
                            </button>
                          </div>
                        );
                      })}
                    </div>

                    <div className="row" style={{ marginTop: '0.85rem' }}>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={busy || queueSelection.size === 0}
                        onClick={() => void bulkReview()}
                      >
                        Mark selected as reviewed ({queueSelection.size})
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        disabled={queueSelection.size === 0}
                        onClick={() => setQueueSelection(new Set())}
                      >
                        Clear selection
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>

            <div className="row-between">
              <span className="small muted">
                Every edit writes a revision; the AI's original output stays immutable and
                restorable.
              </span>
              <button
                type="button"
                className="btn btn-primary btn-lg"
                onClick={() => navigate(routeTo('export', projectId))}
              >
                Continue to export
              </button>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
