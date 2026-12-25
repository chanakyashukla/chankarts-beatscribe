import { useCallback, useEffect, useRef, useState } from 'react';

import { ApiError, api } from '../services/api';
import type { Job } from '../types/contract';

const TERMINAL_STATUSES = new Set(['succeeded', 'failed', 'cancelled']);

export interface JobState {
  job: Job | null;
  error: ApiError | null;
  loading: boolean;
  /** True while the job is still running and we are following it. */
  following: boolean;
  /** Stop following the job (the job keeps running server-side). */
  stopFollowing: () => void;
  resumeFollowing: () => void;
}

/**
 * Poll GET /api/jobs/{jid} while the job is active.
 * Progress, stage and message are always surfaced — the screen never freezes.
 */
export function useJob(jobId: string | null, intervalMs = 1000): JobState {
  const [job, setJob] = useState<Job | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState<boolean>(jobId !== null);
  const [following, setFollowing] = useState(true);
  const timerRef = useRef<number | null>(null);

  const stopFollowing = useCallback(() => setFollowing(false), []);
  const resumeFollowing = useCallback(() => setFollowing(true), []);

  useEffect(() => {
    if (!jobId) {
      setJob(null);
      setLoading(false);
      return;
    }
    if (!following) return;

    let cancelled = false;
    setLoading(true);

    const tick = async () => {
      try {
        const next = await api.jobs.get(jobId);
        if (cancelled) return;
        setJob(next);
        setError(null);
        setLoading(false);
        if (TERMINAL_STATUSES.has(next.status)) {
          if (timerRef.current !== null) window.clearInterval(timerRef.current);
          timerRef.current = null;
          return;
        }
      } catch (err: unknown) {
        if (cancelled) return;
        setError(err instanceof ApiError ? err : new ApiError(500, String(err), 'CLIENT_ERROR'));
        setLoading(false);
      }
      if (!cancelled && timerRef.current === null) {
        timerRef.current = window.setInterval(() => {
          void tick();
        }, intervalMs);
      }
    };

    void tick();

    return () => {
      cancelled = true;
      if (timerRef.current !== null) window.clearInterval(timerRef.current);
      timerRef.current = null;
    };
  }, [jobId, following, intervalMs]);

  return { job, error, loading, following, stopFollowing, resumeFollowing };
}
