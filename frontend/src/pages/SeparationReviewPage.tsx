import { useEffect, useMemo, useState } from 'react';

import { TransportPanel } from '../components/audio/TransportPanel';
import {
  ApiErrorBanner,
  Banner,
  EmptyState,
  LoadingBlock,
} from '../components/common/Feedback';
import { PageHeader } from '../components/common/Layout';
import {
  ApprovalChecklist,
  AttemptCard,
} from '../components/separation/ApprovalChecklist';
import { JobProgressPanel } from '../components/separation/JobProgressPanel';
import { RetryDialog } from '../components/separation/RetryDialog';
import { useAsync } from '../hooks/useAsync';
import { useJob } from '../hooks/useJob';
import { useTransport } from '../hooks/useTransport';
import { navigate, routeTo } from '../router';
import { ApiError, api, formatDuration, formatTimestamp } from '../services/api';
import type {
  ApprovalDecision,
  SeparationChecklist,
  SeparationParams,
} from '../types/contract';

const EMPTY_CHECKLIST: SeparationChecklist = {
  isolated: false,
  no_leakage: false,
  nothing_missing: false,
  kick_snare_clear: false,
  cymbals_clear: false,
  suitable: false,
};

export function SeparationReviewPage({ projectId }: { projectId: string }) {
  const project = useAsync(() => api.projects.get(projectId), [projectId]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [checklist, setChecklist] = useState<SeparationChecklist>(EMPTY_CHECKLIST);
  const [notes, setNotes] = useState('');
  const [jobId, setJobId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<ApiError | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [retryOpen, setRetryOpen] = useState(false);

  const jobState = useJob(jobId);

  const attempts = project.data?.separation_attempts ?? [];
  const selectedAttempt = useMemo(() => {
    if (selectedId) return attempts.find((a) => a.attempt_id === selectedId) ?? null;
    return attempts[0] ?? null;
  }, [attempts, selectedId]);

  /* keep local review state in sync with the selected attempt */
  useEffect(() => {
    if (!selectedAttempt) return;
    setChecklist({
      isolated: selectedAttempt.approval.checklist.isolated,
      no_leakage: selectedAttempt.approval.checklist.no_leakage,
      nothing_missing: selectedAttempt.approval.checklist.nothing_missing,
      kick_snare_clear: selectedAttempt.approval.checklist.kick_snare_clear,
      cymbals_clear: selectedAttempt.approval.checklist.cymbals_clear,
      suitable: selectedAttempt.approval.checklist.suitable,
    });
    setNotes(selectedAttempt.approval.notes ?? '');
  }, [selectedAttempt]);

  /* refresh the project when a job finishes */
  useEffect(() => {
    const status = jobState.job?.status;
    if (status === 'succeeded' || status === 'failed' || status === 'cancelled') {
      project.reload();
    }
  }, [jobState.job?.status, project.reload]);

  const sources = useMemo(() => {
    const list = [];
    if (project.data?.audio) {
      list.push({ id: 'original', url: api.audio.streamUrl(projectId), label: 'Original song' });
    }
    if (selectedAttempt && selectedAttempt.stem_url) {
      list.push({
        id: 'stem',
        url: api.separations.audioUrl(projectId, selectedAttempt.attempt_id),
        label: 'AI-separated drum track',
      });
    }
    return list;
  }, [project.data?.audio, selectedAttempt, projectId]);

  const transport = useTransport(sources);

  /* ------------------------------------------------------------ actions */

  const startSeparation = async (separatorId: string, params: SeparationParams) => {
    setActionBusy(true);
    setActionError(null);
    try {
      const response = await api.separations.create(projectId, {
        separator_id: separatorId,
        params,
      });
      setJobId(response.job_id);
      setRetryOpen(false);
      setSelectedId(response.attempt_id);
      project.reload();
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err : new ApiError(500, String(err), 'CLIENT_ERROR'),
      );
    } finally {
      setActionBusy(false);
    }
  };

  const submitDecision = async (approved: boolean) => {
    if (!selectedAttempt) return;
    setActionBusy(true);
    setActionError(null);
    try {
      const body: ApprovalDecision = { approved, checklist, notes };
      await api.separations.approve(projectId, selectedAttempt.attempt_id, body);
      project.reload();
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err : new ApiError(500, String(err), 'CLIENT_ERROR'),
      );
    } finally {
      setActionBusy(false);
    }
  };

  const handleRetryConfirm = (separatorId: string, params: SeparationParams) => {
    void (async () => {
      if (selectedAttempt && selectedAttempt.status === 'awaiting_approval') {
        await submitDecision(false);
      }
      await startSeparation(separatorId, params);
    })();
  };

  const allChecked = Object.values(checklist).every(Boolean);
  const approvedAttempt =
    attempts.find((a) => a.status === 'approved') ??
    (project.data?.approved_separation_id
      ? attempts.find((a) => a.attempt_id === project.data?.approved_separation_id) ?? null
      : null);

  return (
    <div>
      <PageHeader
        eyebrow="Stage 2 of 6 · Human checkpoint 1"
        title="Separation review"
        subtitle="You are the gate. Listen to the AI-separated drum track against the original and decide whether it is good enough to transcribe. Nothing proceeds without your approval."
      />

      <div className="stack">
        <ApiErrorBanner error={project.error} onRetry={project.reload} />
        {actionError ? <ApiErrorBanner error={actionError} /> : null}

        {project.loading ? <LoadingBlock label="Loading project…" /> : null}

        {!project.loading && !project.data?.audio ? (
          <EmptyState
            icon="♫"
            title="No audio uploaded yet"
            action={
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => navigate(routeTo('new'))}
              >
                Go to upload
              </button>
            }
          >
            This project has no song yet. Upload one first, then come back here.
          </EmptyState>
        ) : null}

        {project.data ? (
          <>
            {/* ---- job progress ---- */}
            {jobId ? (
              <JobProgressPanel
                job={jobState.job}
                error={jobState.error}
                following={jobState.following}
                onStopFollowing={jobState.stopFollowing}
                onResumeFollowing={jobState.resumeFollowing}
                title="Drum separation"
              />
            ) : null}

            {/* ---- start area ---- */}
            {attempts.length === 0 && !jobId ? (
              <section className="card">
                <div className="card-title">
                  <h3>Separate the drums</h3>
                  <span className="step-badge">Demucs v4</span>
                </div>
                <p className="muted">
                  BeatScribe runs a real Demucs v4 model over the whole song and keeps only the
                  drums stem. This takes roughly the length of the song on this machine — progress
                  is shown live, and the attempt (model + parameters) is recorded so it can be
                  retried later.
                </p>
                <div className="row">
                  <button
                    type="button"
                    className="btn btn-primary btn-lg"
                    onClick={() => void startSeparation('htdemucs', { shifts: 1, overlap: 0.25 })}
                    disabled={actionBusy}
                  >
                    {actionBusy ? 'Starting…' : 'Start drum separation'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setRetryOpen(true)}
                    disabled={actionBusy}
                  >
                    Choose model & parameters…
                  </button>
                </div>
              </section>
            ) : null}

            {/* ---- attempt history ---- */}
            {attempts.length > 0 ? (
              <section className="card">
                <div className="card-title">
                  <h3>Separation attempts</h3>
                  <span className="step-badge">retry history preserved</span>
                </div>
                <div className="list">
                  {attempts.map((attempt) => (
                    <AttemptCard
                      key={attempt.attempt_id}
                      attempt={attempt}
                      selected={selectedAttempt?.attempt_id === attempt.attempt_id}
                      onSelect={() => setSelectedId(attempt.attempt_id)}
                    />
                  ))}
                </div>
                <div className="row" style={{ marginTop: '0.85rem' }}>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setRetryOpen(true)}
                    disabled={actionBusy || jobState.job?.status === 'running'}
                  >
                    Retry with another model…
                  </button>
                </div>
              </section>
            ) : null}

            {/* ---- selected attempt detail ---- */}
            {selectedAttempt ? (
              <>
                <section className="card">
                  <div className="card-title">
                    <h3>Listen & compare</h3>
                    <span className="step-badge">one shared clock</span>
                  </div>
                  <p className="muted small">
                    The original and the drum stem share one transport — switching between them
                    keeps the exact playback position, so what you hear stays synchronised. Use the
                    A–B loop to audition problem sections (choruses, cymbal tails).
                  </p>
                  <TransportPanel transport={transport} />
                </section>

                <section className="card">
                  <div className="card-title">
                    <h3>Attempt metadata</h3>
                    <span className="step-badge">auditable</span>
                  </div>
                  <dl className="kv">
                    <dt>Model</dt>
                    <dd>
                      {selectedAttempt.model_name} · version {selectedAttempt.model_version}
                    </dd>
                    <dt>Parameters</dt>
                    <dd className="mono tiny">
                      {Object.entries(selectedAttempt.parameters ?? {})
                        .map(([key, value]) => `${key}=${value === null ? 'null' : String(value)}`)
                        .join('  ') || '—'}
                    </dd>
                    <dt>Started</dt>
                    <dd>{formatTimestamp(selectedAttempt.created_at)}</dd>
                    <dt>Processing time</dt>
                    <dd>
                      {selectedAttempt.processing_seconds !== null
                        ? formatDuration(selectedAttempt.processing_seconds)
                        : '—'}
                    </dd>
                    <dt>Stem length</dt>
                    <dd>
                      {selectedAttempt.stem_duration_seconds !== null
                        ? formatDuration(selectedAttempt.stem_duration_seconds)
                        : '—'}
                    </dd>
                    <dt>Status</dt>
                    <dd>
                      <span
                        className={`badge ${
                          selectedAttempt.status === 'approved'
                            ? 'badge-success'
                            : selectedAttempt.status === 'awaiting_approval'
                              ? 'badge-warning'
                              : selectedAttempt.status === 'failed'
                                ? 'badge-danger'
                                : ''
                        }`}
                      >
                        {selectedAttempt.status.replace('_', ' ')}
                      </span>
                    </dd>
                    {selectedAttempt.error ? (
                      <>
                        <dt>Error</dt>
                        <dd style={{ color: 'var(--danger)' }}>{selectedAttempt.error}</dd>
                      </>
                    ) : null}
                  </dl>
                </section>

                <section className="card">
                  <div className="card-title">
                    <h3>Human checkpoint 1 — your decision</h3>
                    <span className="step-badge">required</span>
                  </div>
                  <ApprovalChecklist
                    value={checklist}
                    notes={notes}
                    disabled={actionBusy || selectedAttempt.status === 'approved'}
                    onChange={setChecklist}
                    onNotesChange={setNotes}
                  />

                  {selectedAttempt.status === 'approved' ? (
                    <Banner tone="success" title="Approved by you">
                      <p style={{ margin: 0 }}>
                        This stem is approved — transcription is unlocked. If you change your
                        mind, run a new separation attempt; the decision is recorded on this
                        attempt.
                      </p>
                    </Banner>
                  ) : (
                    <div className="row" style={{ marginTop: '1.1rem' }}>
                      <button
                        type="button"
                        className="btn btn-primary btn-lg"
                        disabled={actionBusy || !allChecked}
                        onClick={() => void submitDecision(true)}
                      >
                        APPROVE DRUM SEPARATION
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger btn-lg"
                        disabled={actionBusy}
                        onClick={() => {
                          void submitDecision(false).then(() => setRetryOpen(true));
                        }}
                      >
                        RETRY SEPARATION
                      </button>
                    </div>
                  )}

                  {!allChecked && selectedAttempt.status !== 'approved' ? (
                    <p className="tiny muted" style={{ marginTop: '0.65rem', marginBottom: 0 }}>
                      Tick all six review questions to enable approval — these are the failure
                      modes that make a score look wrong later.
                    </p>
                  ) : null}
                </section>
              </>
            ) : null}

            {/* ---- gate status + continue ---- */}
            <div className="row-between">
              <span className="small muted">
                {approvedAttempt
                  ? 'A human-approved drum stem is ready for transcription.'
                  : 'Transcription stays locked until a separation attempt is approved by you.'}
              </span>
              <button
                type="button"
                className="btn btn-primary btn-lg"
                disabled={!approvedAttempt}
                title={
                  approvedAttempt
                    ? 'Continue to transcription'
                    : 'Approve a drum separation first — the server enforces this gate.'
                }
                onClick={() => navigate(routeTo('transcription', projectId))}
              >
                Continue to transcription
              </button>
            </div>
          </>
        ) : null}
      </div>

      {retryOpen ? (
        <RetryDialog
          currentModelName={selectedAttempt?.model_name ?? null}
          busy={actionBusy}
          onConfirm={handleRetryConfirm}
          onClose={() => setRetryOpen(false)}
        />
      ) : null}
    </div>
  );
}
