/**
 * JobProgressPanel — long jobs always show stage + progress + message,
 * with a "stop watching" affordance. The screen never freezes and never
 * pretends a job is doing something it is not.
 */

import type { ApiError } from '../../services/api';
import type { Job } from '../../types/contract';
import { ApiErrorBanner, ProgressBar, stageLabel } from '../common/Feedback';

export function JobProgressPanel({
  job,
  error,
  following,
  onStopFollowing,
  onResumeFollowing,
  title = 'Processing',
}: {
  job: Job | null;
  error: ApiError | null;
  following: boolean;
  onStopFollowing: () => void;
  onResumeFollowing: () => void;
  title?: string;
}) {
  return (
    <div className="stack">
      {error ? <ApiErrorBanner error={error} /> : null}

      <div className="job-strip">
        <span className="spinner" aria-hidden="true" />
        <div style={{ flex: 1 }}>
          <div className="row-between">
            <span className="stage-name">
              {title}: {job ? stageLabel(job.stage) : 'Starting…'}
            </span>
            <span className="row" style={{ gap: '0.5rem' }}>
              <span className={`badge ${job?.status === 'running' ? 'badge-accent' : ''}`}>
                {job ? job.status : 'queued'}
              </span>
              {following ? (
                <button type="button" className="btn btn-ghost btn-sm" onClick={onStopFollowing}>
                  Stop watching (keeps running)
                </button>
              ) : (
                <button type="button" className="btn btn-secondary btn-sm" onClick={onResumeFollowing}>
                  Follow again
                </button>
              )}
            </span>
          </div>

          <div style={{ margin: '0.55rem 0 0.35rem' }}>
            <ProgressBar
              progress={job?.progress ?? 0}
              indeterminate={!job || job.progress <= 0}
              label={job?.message ?? 'Waiting for the first progress report…'}
            />
          </div>

          {job?.error ? (
            <div className="tiny" style={{ color: 'var(--danger)' }}>
              {job.error}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
