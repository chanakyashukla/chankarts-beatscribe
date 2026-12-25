import { useCallback, useEffect, useRef } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';

import type { AudioPeaks } from '../../types/contract';

/**
 * Waveform preview drawn from GET /api/projects/{pid}/audio/peaks.
 * The canvas only draws the peaks the backend measured — it never
 * analyses audio itself.
 */
export function WaveformCanvas({
  peaks,
  progress = 0,
  onSeek,
  height = 96,
  paper = false,
  label = 'Audio waveform',
}: {
  peaks: AudioPeaks | null;
  /** 0..1 playback position */
  progress?: number;
  onSeek?: (fraction: number) => void;
  height?: number;
  paper?: boolean;
  label?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;

    const cssWidth = Math.max(240, wrap.clientWidth);
    const cssHeight = height;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.floor(cssWidth * dpr);
    canvas.height = Math.floor(cssHeight * dpr);
    canvas.style.width = `${cssWidth}px`;
    canvas.style.height = `${cssHeight}px`;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const styles = getComputedStyle(document.documentElement);
    const surface = styles.getPropertyValue('--surface-3').trim() || '#1d2c4b';
    const accent = styles.getPropertyValue('--accent').trim() || '#22d3ee';
    const accent2 = styles.getPropertyValue('--accent-2').trim() || '#8b5cf6';
    const muted = styles.getPropertyValue('--text-faint').trim() || '#6d82a3';
    const paperBg = styles.getPropertyValue('--paper').trim() || '#fbf9f3';
    const paperInk = styles.getPropertyValue('--paper-muted').trim() || '#5c6470';

    ctx.clearRect(0, 0, cssWidth, cssHeight);
    ctx.fillStyle = paper ? paperBg : surface;
    ctx.fillRect(0, 0, cssWidth, cssHeight);

    const mid = cssHeight / 2;

    if (!peaks || peaks.peaks.length === 0) {
      ctx.strokeStyle = paper ? paperInk : muted;
      ctx.globalAlpha = 0.5;
      ctx.beginPath();
      ctx.moveTo(0, mid);
      ctx.lineTo(cssWidth, mid);
      ctx.stroke();
      ctx.globalAlpha = 1;
      return;
    }

    const data = peaks.peaks;
    const step = cssWidth / data.length;
    const gradient = ctx.createLinearGradient(0, 0, cssWidth, 0);
    gradient.addColorStop(0, accent);
    gradient.addColorStop(1, paper ? accent2 : accent2);

    ctx.fillStyle = paper ? paperInk : gradient;
    for (let i = 0; i < data.length; i += 1) {
      const [min, max] = data[i];
      const x = i * step;
      const top = mid - Math.abs(max) * (mid - 4);
      const bottom = mid + Math.abs(min) * (mid - 4);
      const barWidth = Math.max(1, step * 0.82);
      if (!paper && gradient) {
        const frac = i / data.length;
        ctx.fillStyle = frac <= progress ? accent : muted;
        ctx.globalAlpha = frac <= progress ? 0.95 : 0.55;
      }
      ctx.fillRect(x, top, barWidth, Math.max(1, bottom - top));
    }
    ctx.globalAlpha = 1;

    // playback head
    const headX = Math.min(cssWidth - 1, Math.max(0, progress * cssWidth));
    ctx.strokeStyle = paper ? '#b8860b' : accent;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(headX, 2);
    ctx.lineTo(headX, cssHeight - 2);
    ctx.stroke();
    ctx.lineWidth = 1;
  }, [peaks, progress, height, paper]);

  useEffect(() => {
    draw();
  }, [draw]);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => draw());
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [draw]);

  const handleClick = (e: ReactMouseEvent<HTMLCanvasElement>) => {
    if (!onSeek) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const fraction = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    onSeek(fraction);
  };

  return (
    <div ref={wrapRef} style={{ width: '100%' }}>
      <canvas
        ref={canvasRef}
        className={`waveform-canvas${paper ? ' paper' : ''}`}
        role={onSeek ? 'slider' : 'img'}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(progress * 100)}
        onClick={handleClick}
        style={onSeek ? { cursor: 'pointer' } : undefined}
      />
    </div>
  );
}
