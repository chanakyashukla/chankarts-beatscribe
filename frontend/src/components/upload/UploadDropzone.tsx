/**
 * Upload dropzone + file summary (Stage 1).
 * Client-side validation mirrors the server limits; server errors are always
 * shown verbatim.
 */

import { useRef, useState } from 'react';

import { formatBytes, formatDuration } from '../../services/api';
import type { AudioMeta } from '../../types/contract';
import { WaveformCanvas } from '../audio/WaveformCanvas';
import { Banner } from '../common/Feedback';

export function UploadDropzone({
  onFile,
  disabled,
  supportedFormats,
  maxSizeMb,
}: {
  onFile: (file: File) => void;
  disabled?: boolean;
  supportedFormats: string[];
  maxSizeMb: number;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const accept = supportedFormats.map((format) => `.${format}`).join(',');

  const handleFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    const ext = file.name.includes('.')
      ? file.name.split('.').pop()?.toLowerCase() ?? ''
      : '';
    if (!supportedFormats.includes(ext)) {
      setLocalError(
        `“${file.name}” is not a supported audio file. Please use ${supportedFormats
          .map((format) => format.toUpperCase())
          .join(', ')}.`,
      );
      return;
    }
    const maxBytes = maxSizeMb * 1024 * 1024;
    if (file.size > maxBytes) {
      setLocalError(
        `“${file.name}” is ${formatBytes(file.size)} — the limit is ${maxSizeMb} MB. Please use a smaller file.`,
      );
      return;
    }
    setLocalError(null);
    onFile(file);
  };

  return (
    <div className="stack">
      <div
        className={`dropzone${dragOver ? ' dragover' : ''}`}
        role="button"
        tabIndex={0}
        aria-label="Upload an audio file"
        onClick={() => inputRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          if (!disabled) handleFiles(e.dataTransfer.files);
        }}
      >
        <div className="drop-icon" aria-hidden="true">
          ♫
        </div>
        <div className="drop-title">Drag a song here, or browse</div>
        <div className="small muted">
          {supportedFormats.map((format) => format.toUpperCase()).join(' · ')} — up to {maxSizeMb} MB.
          The original file is stored read-only and never modified.
        </div>
        <input
          ref={inputRef}
          type="file"
          accept={accept}
          disabled={disabled}
          style={{ display: 'none' }}
          aria-label="Choose an audio file"
          onChange={(e) => {
            handleFiles(e.target.files);
            e.target.value = '';
          }}
        />
      </div>

      {localError ? (
        <Banner tone="error" title="That file cannot be used">
          <p style={{ margin: 0 }}>{localError}</p>
        </Banner>
      ) : null}
    </div>
  );
}

export function FileSummary({
  meta,
  peaks,
  progress,
  playbackProgress,
  onSeek,
  onReplace,
  onRemove,
  busy,
}: {
  meta: AudioMeta;
  peaks: { peaks: [number, number][]; duration: number; channels: number } | null;
  progress: number | null;
  playbackProgress: number;
  onSeek: (fraction: number) => void;
  onReplace: () => void;
  onRemove: () => void;
  busy: boolean;
}) {
  return (
    <div className="stack">
      <div className="panel">
        <div className="row-between">
          <div>
            <div className="panel-title">Uploaded audio</div>
            <strong>{meta.filename}</strong>
          </div>
          <div className="row">
            <button type="button" className="btn btn-secondary btn-sm" onClick={onReplace} disabled={busy}>
              Replace file
            </button>
            <button type="button" className="btn btn-danger btn-sm" onClick={onRemove} disabled={busy}>
              Remove
            </button>
          </div>
        </div>

        <dl className="kv" style={{ marginTop: '0.85rem' }}>
          <dt>Format</dt>
          <dd>{meta.format.toUpperCase()}</dd>
          <dt>Duration</dt>
          <dd>{formatDuration(meta.duration_seconds)}</dd>
          <dt>Size</dt>
          <dd>{formatBytes(meta.size_bytes)}</dd>
          <dt>Sample rate</dt>
          <dd>{meta.sample_rate} Hz</dd>
          <dt>Channels</dt>
          <dd>{meta.channels}</dd>
          <dt>Uploaded</dt>
          <dd>{new Date(meta.uploaded_at).toLocaleString()}</dd>
        </dl>
      </div>

      <div className="panel">
        <div className="panel-title">Waveform preview</div>
        <WaveformCanvas
          peaks={peaks}
          progress={playbackProgress}
          onSeek={onSeek}
          label="Waveform preview of the uploaded song"
        />
        {progress !== null ? (
          <div className="tiny muted" style={{ marginTop: '0.45rem' }}>
            Reading peaks… {Math.round(progress * 100)}%
          </div>
        ) : null}
      </div>
    </div>
  );
}
