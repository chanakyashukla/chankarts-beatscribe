import type { ReactNode } from 'react';

import { ApiError } from '../../services/api';

/* ---------------------------------------------------------------- banners */

export type BannerTone = 'info' | 'warning' | 'error' | 'success';

const BANNER_ICONS: Record<BannerTone, string> = {
  info: 'ℹ',
  warning: '⚠',
  error: '⛔',
  success: '✓',
};

export function Banner({
  tone = 'info',
  title,
  children,
  actions,
}: {
  tone?: BannerTone;
  title?: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className={`banner banner-${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      <span className="banner-icon" aria-hidden="true">
        {BANNER_ICONS[tone]}
      </span>
      <div style={{ flex: 1 }}>
        {title ? <strong>{title}</strong> : null}
        {children}
        {actions ? <div className="row" style={{ marginTop: '0.6rem' }}>{actions}</div> : null}
      </div>
    </div>
  );
}

/**
 * API errors always surface the server's `detail` text verbatim.
 * A missing backend gets its own clear "not running" state.
 */
export function ApiErrorBanner({
  error,
  onRetry,
}: {
  error: ApiError | null;
  onRetry?: () => void;
}) {
  if (!error) return null;
  const unreachable = error.isBackendUnreachable;
  return (
    <Banner
      tone={unreachable ? 'warning' : 'error'}
      title={unreachable ? 'Backend not running' : 'Something went wrong'}
      actions={
        onRetry ? (
          <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry}>
            Try again
          </button>
        ) : undefined
      }
    >
      <p style={{ margin: 0 }}>{error.message}</p>
      {!unreachable && error.code ? (
        <p className="tiny faint mono" style={{ margin: '0.35rem 0 0' }}>
          code: {error.code}
        </p>
      ) : null}
    </Banner>
  );
}

/* ---------------------------------------------------------------- loading */

export function LoadingBlock({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="loading-block" role="status" aria-live="polite">
      <span className="spinner" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

export function EmptyState({
  icon = '♪',
  title,
  children,
  action,
}: {
  icon?: string;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <div className="empty-icon" aria-hidden="true">
        {icon}
      </div>
      <h3 style={{ marginBottom: '0.4rem' }}>{title}</h3>
      <div className="small">{children}</div>
      {action ? <div className="row" style={{ justifyContent: 'center', marginTop: '1rem' }}>{action}</div> : null}
    </div>
  );
}

/* ---------------------------------------------------------------- progress */

const STAGE_LABELS: Record<string, string> = {
  uploading: 'Uploading',
  preparing_audio: 'Preparing audio',
  separating: 'Separating drums',
  awaiting_separation_approval: 'Waiting for your approval',
  analysing: 'Analysing the drum performance',
  generating_notation: 'Generating notation',
  ready_for_review: 'Ready for review',
  exporting: 'Exporting PDF',
  completed: 'Completed',
  failed: 'Failed',
};

export function stageLabel(stage: string): string {
  return STAGE_LABELS[stage] ?? stage;
}

export function ProgressBar({
  progress,
  indeterminate = false,
  label,
}: {
  /** 0..1 */
  progress: number;
  indeterminate?: boolean;
  label?: string;
}) {
  const pct = Math.round(Math.min(1, Math.max(0, progress)) * 100);
  return (
    <div>
      {label ? (
        <div className="row-between small" style={{ marginBottom: '0.35rem' }}>
          <span className="muted">{label}</span>
          <span className="mono">{indeterminate ? '…' : `${pct}%`}</span>
        </div>
      ) : null}
      <div
        className={`progress${indeterminate ? ' indeterminate' : ''}`}
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={indeterminate ? undefined : pct}
        aria-label={label ?? 'Progress'}
      >
        <div className="bar" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- stats */

export function Stat({ value, label }: { value: ReactNode; label: string }) {
  return (
    <div className="stat">
      <span className="value">{value}</span>
      <span className="label">{label}</span>
    </div>
  );
}

/* ---------------------------------------------------------------- modal */

export function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal">
        <div className="row-between" style={{ marginBottom: '0.85rem' }}>
          <h3 style={{ margin: 0 }}>{title}</h3>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close dialog">
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
