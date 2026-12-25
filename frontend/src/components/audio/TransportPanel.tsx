import type { ReactNode } from 'react';

import type { TransportApi } from '../../hooks/useTransport';

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00.0';
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(1)}`;
}

/**
 * Shared transport: one clock, N players.
 * Switching players (e.g. original song ↔ AI drum stem) keeps the exact
 * playback position so the comparison stays synchronised.
 */
export function TransportPanel({
  transport,
  showSources = true,
  showSpeed = false,
  showLoop = true,
  children,
}: {
  transport: TransportApi;
  showSources?: boolean;
  showSpeed?: boolean;
  showLoop?: boolean;
  children?: ReactNode;
}) {
  const {
    sources,
    currentId,
    select,
    playing,
    position,
    duration,
    volume,
    rate,
    toggle,
    seek,
    setVolume,
    setRate,
    loop,
    setLoopIn,
    setLoopOut,
    setLoopEnabled,
    clearLoop,
  } = transport;

  return (
    <div className="transport">
      {showSources && sources.length > 1 ? (
        <div className="source-tabs" role="tablist" aria-label="Audio source">
          {sources.map((source) => (
            <button
              key={source.id}
              type="button"
              role="tab"
              aria-selected={source.id === currentId}
              className={source.id === currentId ? 'active' : undefined}
              onClick={() => select(source.id)}
            >
              {source.label}
            </button>
          ))}
        </div>
      ) : null}

      <div className="transport-controls">
        <button
          type="button"
          className="btn btn-primary"
          onClick={toggle}
          aria-label={playing ? 'Pause' : 'Play'}
        >
          {playing ? '❚❚ Pause' : '▶ Play'}
        </button>

        <span className="transport-time" aria-live="off">
          {formatTime(position)} / {formatTime(duration)}
        </span>

        <input
          className="seek-slider"
          type="range"
          min={0}
          max={Math.max(0.1, duration)}
          step={0.01}
          value={Math.min(position, Math.max(0.1, duration))}
          onChange={(e) => seek(Number(e.target.value))}
          aria-label="Playback position"
        />

        <label className="row tiny muted" style={{ gap: '0.4rem' }}>
          Volume
          <input
            className="volume-slider"
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={volume}
            onChange={(e) => setVolume(Number(e.target.value))}
            aria-label="Volume"
          />
        </label>

        {showSpeed ? (
          <div className="speed-buttons" role="group" aria-label="Playback speed">
            {[0.5, 0.75, 1].map((speed) => (
              <button
                key={speed}
                type="button"
                className={rate === speed ? 'active' : undefined}
                aria-pressed={rate === speed}
                onClick={() => setRate(speed)}
              >
                {speed}×
              </button>
            ))}
          </div>
        ) : null}

        {showLoop ? (
          <div className="row" style={{ gap: '0.45rem' }}>
            <span className="tiny muted">A–B loop</span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={setLoopIn}>
              Set A (in)
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={setLoopOut}>
              Set B (out)
            </button>
            {loop ? (
              <>
                <label className="checkbox-row tiny" style={{ padding: 0 }}>
                  <input
                    type="checkbox"
                    checked={loop.enabled}
                    onChange={(e) => setLoopEnabled(e.target.checked)}
                  />
                  <span className="label-text">
                    Repeat {formatTime(loop.in)}–{formatTime(loop.out)}
                  </span>
                </label>
                <button type="button" className="btn btn-ghost btn-sm" onClick={clearLoop}>
                  Clear
                </button>
              </>
            ) : null}
          </div>
        ) : null}
      </div>

      {children}
    </div>
  );
}
