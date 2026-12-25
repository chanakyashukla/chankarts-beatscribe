import { useEffect, useMemo, useState } from 'react';

import {
  ApiErrorBanner,
  Banner,
  EmptyState,
  LoadingBlock,
} from '../components/common/Feedback';
import { PageHeader, SelectField } from '../components/common/Layout';
import { JobProgressPanel } from '../components/separation/JobProgressPanel';
import { useAsync } from '../hooks/useAsync';
import { useJob } from '../hooks/useJob';
import { navigate, routeTo } from '../router';
import { ApiError, api, formatTimestamp } from '../services/api';

export function TranscriptionPage({ projectId }: { projectId: string }) {
  const project = useAsync(() => api.projects.get(projectId), [projectId]);
  const capabilities = useAsync(() => api.system.capabilities(), []);

  const [transcriberId, setTranscriberId] = useState('adtof');
  const [jobId, setJobId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<ApiError | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  const jobState = useJob(jobId);

  const approvedAttempt = useMemo(() => {
    const attempts = project.data?.separation_attempts ?? [];
    return (
      attempts.find((a) => a.attempt_id === project.data?.approved_separation_id) ??
      attempts.find((a) => a.status === 'approved') ??
      null
    );
  }, [project.data]);

  const gateOpen = Boolean(approvedAttempt);
  const transcriptionReady =
    (project.data?.transcriptions?.length ?? 0) > 0 &&
    (jobState.job?.status === 'succeeded' || !jobId);

  useEffect(() => {
    const status = jobState.job?.status;
    if (status === 'succeeded' || status === 'failed' || status === 'cancelled') {
      project.reload();
    }
  }, [jobState.job?.status, project.reload]);

  const handleStart = async () => {
    if (!approvedAttempt) return;
    setActionBusy(true);
    setActionError(null);
    try {
      const response = await api.transcriptions.create(projectId, {
        separation_attempt_id: approvedAttempt.attempt_id,
        transcriber_id: transcriberId,
      });
      setJobId(response.job_id);
      project.reload();
    } catch (err) {
      /* The 403 gate is handled gracefully — the server's message is shown. */
      setActionError(
        err instanceof ApiError ? err : new ApiError(500, String(err), 'CLIENT_ERROR'),
      );
    } finally {
      setActionBusy(false);
    }
  };

  const transcriberOptions = (capabilities.data?.transcribers ?? []).map((t) => ({
    value: t.id,
    label: `${t.label}${t.installed ? '' : ' (not installed)'}`,
    disabled: !t.installed,
  }));
  if (transcriberOptions.length === 0) {
    transcriberOptions.push({ value: 'adtof', label: 'ADTOF neural (Zehren et al.)', disabled: false });
    transcriberOptions.push({ value: 'dsp_baseline', label: 'DSP baseline (no model)', disabled: false });
  }

  return (
    <div>
      <PageHeader
        eyebrow="Stage 3 of 6"
        title="Transcription"
        subtitle="BeatScribe listens to the approved drum stem and writes down what it hears — every hit, its instrument, its timing and how confident the model is."
      />

      <div className="stack">
        <ApiErrorBanner error={project.error} onRetry={project.reload} />
        {actionError ? (
          <ApiErrorBanner error={actionError} onRetry={() => setActionError(null)} />
        ) : null}

        {project.loading ? <LoadingBlock label="Loading project…" /> : null}

        {project.data ? (
          <>
            <section className="card">
              <div className="card-title">
                <h3>What transcription does</h3>
              </div>
              <p className="muted">
                The approved drum stem is analysed for onsets and instrument classes (kick, snare,
                hi-hats, toms, cymbals), then aligned to the bar grid. The output is a list of drum
                events — each one keeps its <strong>original audio timestamp</strong> and its
                notated position, and each one carries a confidence value.
              </p>
              <p className="muted" style={{ marginBottom: 0 }}>
                Expect a <strong>strong first draft</strong>, not concert engraving. Sub-classes
                such as open vs. closed hi-hat, pedal hi-hat and ride bell are heuristic and are
                always confidence-flagged — that is what the score review step is for.
              </p>
            </section>

            <section className="card">
              <div className="card-title">
                <h3>Gate status</h3>
                <span className="step-badge">{gateOpen ? 'open' : 'locked'}</span>
              </div>

              {gateOpen ? (
                <Banner tone="success" title="Approved drum stem found">
                  <p style={{ margin: 0 }}>
                    Separation attempt <code>{approvedAttempt?.attempt_id}</code> (
                    {approvedAttempt?.model_name}) was approved by a human reviewer.
                  </p>
                </Banner>
              ) : (
                <Banner tone="warning" title="This drum separation has not been approved by a human reviewer yet.">
                  <p style={{ margin: 0 }}>
                    The transcription action is disabled, and the server enforces this too: if a
                    request does slip through it returns HTTP 403 with the same message. Go back to
                    the separation review and approve a stem.
                  </p>
                  <div className="row" style={{ marginTop: '0.6rem' }}>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => navigate(routeTo('separation', projectId))}
                    >
                      Back to separation review
                    </button>
                  </div>
                </Banner>
              )}
            </section>

            {jobId ? (
              <JobProgressPanel
                job={jobState.job}
                error={jobState.error}
                following={jobState.following}
                onStopFollowing={jobState.stopFollowing}
                onResumeFollowing={jobState.resumeFollowing}
                title="Transcription"
              />
            ) : null}

            <section className="card">
              <div className="card-title">
                <h3>Start transcription</h3>
              </div>

              <SelectField
                id="transcriber"
                label="Transcription engine"
                value={transcriberId}
                onChange={setTranscriberId}
                options={transcriberOptions}
                hint="The neural model is the accurate choice. The DSP baseline is deterministic but less accurate and is not presented as equivalent."
                disabled={actionBusy}
              />

              <button
                type="button"
                className="btn btn-primary btn-lg"
                disabled={!gateOpen || actionBusy || jobState.job?.status === 'running'}
                title={
                  gateOpen
                    ? 'Analyse the approved drum stem'
                    : 'This drum separation has not been approved by a human reviewer yet.'
                }
                onClick={() => void handleStart()}
              >
                {actionBusy || jobState.job?.status === 'running'
                  ? 'Transcribing…'
                  : 'Start transcription'}
              </button>

              {!gateOpen ? (
                <p className="tiny muted" style={{ marginTop: '0.65rem', marginBottom: 0 }}>
                  Disabled with reason: “This drum separation has not been approved by a human
                  reviewer yet.”
                </p>
              ) : null}
            </section>

            <section className="card">
              <div className="card-title">
                <h3>Transcription revisions</h3>
                <span className="step-badge">history preserved</span>
              </div>

              {(project.data.transcriptions?.length ?? 0) === 0 ? (
                <EmptyState icon="◍" title="No transcription yet">
                  Start the first transcription above. Every run is kept as a revision.
                </EmptyState>
              ) : (
                <div className="list">
                  {project.data.transcriptions.map((transcription) => (
                    <div className="list-item" key={transcription.transcription_id}>
                      <div className="main">
                        <div className="title">
                          {transcription.transcriber_id} ·{' '}
                          <span className="mono tiny">{transcription.transcription_id}</span>
                        </div>
                        <div className="tiny muted">
                          {formatTimestamp(transcription.created_at)} ·{' '}
                          {transcription.event_count} events ·{' '}
                          {transcription.needs_review_count} need review
                        </div>
                        {transcription.accuracy_notes ? (
                          <div className="tiny" style={{ color: 'var(--warning)' }}>
                            {transcription.accuracy_notes}
                          </div>
                        ) : null}
                      </div>
                      <span className="badge badge-accent">{transcription.status}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <div className="row-between">
              <span className="small muted">
                {transcriptionReady
                  ? 'The score is ready for your review — checkpoint 2.'
                  : 'Run a transcription to enable the score review.'}
              </span>
              <button
                type="button"
                className="btn btn-primary btn-lg"
                disabled={!transcriptionReady}
                onClick={() => navigate(routeTo('score', projectId))}
              >
                Open score review
              </button>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
