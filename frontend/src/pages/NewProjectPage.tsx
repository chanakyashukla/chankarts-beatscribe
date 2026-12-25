import { useEffect, useMemo, useState } from 'react';

import { TransportPanel } from '../components/audio/TransportPanel';
import { ApiErrorBanner, Banner, LoadingBlock } from '../components/common/Feedback';
import { PageHeader, TextField } from '../components/common/Layout';
import {
  BpmPanel,
  DiscrepancyWarning,
  TimeSignaturePanel,
} from '../components/parameters/ParametersPanel';
import { FileSummary, UploadDropzone } from '../components/upload/UploadDropzone';
import { useAsync } from '../hooks/useAsync';
import { useTransport } from '../hooks/useTransport';
import { navigate, routeTo } from '../router';
import { ApiError, api } from '../services/api';
import type {
  AudioMeta,
  AudioPeaks,
  BpmCandidate,
  MeterCandidate,
  MusicalParameters,
  MusicalParametersUpdate,
  TimeSignature,
} from '../types/contract';

function baseName(filename: string): string {
  return filename.replace(/\.[^.]+$/, '');
}

const DEFAULT_PARAMS: MusicalParameters = {
  bpm_mode: 'manual',
  bpm: null,
  time_signature_mode: 'manual',
  time_signature: { numerator: 4, denominator: 4 },
  detected_bpm: null,
  bpm_candidates: [],
  detected_time_signature: null,
  meter_candidates: [],
  discrepancy_warning: null,
};

export function NewProjectPage() {
  const capabilities = useAsync(() => api.system.capabilities(), []);
  const limits = capabilities.data?.limits;
  const supportedFormats = limits?.supported_formats ?? ['mp3', 'wav', 'flac', 'm4a'];
  const maxUploadMb = limits?.max_upload_mb ?? 250;

  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [projectId, setProjectId] = useState<string | null>(null);
  const [audioMeta, setAudioMeta] = useState<AudioMeta | null>(null);
  const [peaks, setPeaks] = useState<AudioPeaks | null>(null);
  const [params, setParams] = useState<MusicalParameters>(DEFAULT_PARAMS);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [paramsBusy, setParamsBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [detailsSaved, setDetailsSaved] = useState(false);

  /* ---- reload dependent resources whenever the project/audio changes ---- */
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (!projectId) return;
    let cancelled = false;
    void (async () => {
      try {
        const meta = await api.audio.meta(projectId);
        if (cancelled) return;
        setAudioMeta(meta);
        const [peakData, paramData] = await Promise.all([
          api.audio.peaks(projectId),
          api.parameters.get(projectId),
        ]);
        if (cancelled) return;
        setPeaks(peakData);
        setParams(paramData);
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 404) {
          setAudioMeta(null);
          setPeaks(null);
        } else if (err instanceof ApiError) {
          setError(err);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [projectId, reloadKey]);

  const transportSources = useMemo(
    () =>
      projectId && audioMeta
        ? [{ id: 'original', url: api.audio.streamUrl(projectId), label: 'Original song' }]
        : [],
    [projectId, audioMeta],
  );
  const transport = useTransport(transportSources);

  const hasProject = projectId !== null;
  const playbackProgress =
    transport.duration > 0 ? transport.position / transport.duration : 0;

  /* ------------------------------------------------------- upload handlers */

  const handleFile = async (file: File) => {
    setBusy(true);
    setError(null);
    try {
      let pid = projectId;
      if (!pid) {
        const project = await api.projects.create({
          title: title.trim() || baseName(file.name),
          artist: artist.trim(),
        });
        pid = project.project_id;
        setProjectId(pid);
        if (!title.trim()) setTitle(project.title);
      } else if (audioMeta) {
        await api.audio.remove(pid);
        setAudioMeta(null);
        setPeaks(null);
      }
      setUploadProgress(0);
      const meta = await api.audio.upload(pid, file, setUploadProgress);
      setAudioMeta(meta);
      setUploadProgress(null);
      setReloadKey((key) => key + 1);
    } catch (err) {
      setError(
        err instanceof ApiError ? err : new ApiError(500, String(err), 'CLIENT_ERROR'),
      );
    } finally {
      setBusy(false);
      setUploadProgress(null);
    }
  };

  const handleRemoveAudio = async () => {
    if (!projectId) return;
    setBusy(true);
    try {
      await api.audio.remove(projectId);
      setAudioMeta(null);
      setPeaks(null);
    } catch (err) {
      setError(
        err instanceof ApiError ? err : new ApiError(500, String(err), 'CLIENT_ERROR'),
      );
    } finally {
      setBusy(false);
    }
  };

  const triggerReplace = () => {
    const input = document.getElementById('replace-file-input') as HTMLInputElement | null;
    input?.click();
  };

  const handleSaveDetails = async () => {
    if (!projectId) return;
    setParamsBusy(true);
    setDetailsSaved(false);
    try {
      await api.projects.update(projectId, { title: title.trim(), artist: artist.trim() });
      setDetailsSaved(true);
    } catch (err) {
      setError(
        err instanceof ApiError ? err : new ApiError(500, String(err), 'CLIENT_ERROR'),
      );
    } finally {
      setParamsBusy(false);
    }
  };

  /* -------------------------------------------------- parameter handlers */

  const saveParameters = async (next: MusicalParametersUpdate) => {
    if (!projectId) return;
    setParamsBusy(true);
    setError(null);
    try {
      const saved = await api.parameters.put(projectId, next);
      setParams(saved);
    } catch (err) {
      setError(
        err instanceof ApiError ? err : new ApiError(500, String(err), 'CLIENT_ERROR'),
      );
    } finally {
      setParamsBusy(false);
    }
  };

  const runEstimate = async () => {
    if (!projectId) return;
    setParamsBusy(true);
    setError(null);
    try {
      const result = await api.parameters.estimate(projectId);
      setParams(result);
    } catch (err) {
      setError(
        err instanceof ApiError ? err : new ApiError(500, String(err), 'CLIENT_ERROR'),
      );
    } finally {
      setParamsBusy(false);
    }
  };

  const handleManualBpmChange = (bpm: number | null) => {
    void saveParameters({
      bpm_mode: 'manual',
      bpm,
      time_signature_mode: params.time_signature_mode,
      time_signature: params.time_signature,
    });
  };

  const handleUseDetectedBpm = () => {
    void saveParameters({
      bpm_mode: 'auto',
      bpm: null,
      time_signature_mode: params.time_signature_mode,
      time_signature: params.time_signature,
    });
  };

  const handleAcceptBpmCandidate = (candidate: BpmCandidate) => {
    void saveParameters({
      bpm_mode: 'manual',
      bpm: candidate.bpm,
      time_signature_mode: params.time_signature_mode,
      time_signature: params.time_signature,
    });
  };

  const handleManualTimeSignature = (ts: TimeSignature) => {
    void saveParameters({
      bpm_mode: params.bpm_mode,
      bpm: params.bpm,
      time_signature_mode: 'manual',
      time_signature: ts,
    });
  };

  const handleUseDetectedTimeSignature = () => {
    void runEstimate();
    void saveParameters({
      bpm_mode: params.bpm_mode,
      bpm: params.bpm,
      time_signature_mode: 'auto',
      time_signature: params.detected_time_signature,
    });
  };

  const handleAcceptMeterCandidate = (candidate: MeterCandidate) => {
    void saveParameters({
      bpm_mode: params.bpm_mode,
      bpm: params.bpm,
      time_signature_mode: 'manual',
      time_signature: candidate.time_signature,
    });
  };

  return (
    <div>
      <PageHeader
        eyebrow="Stage 1 of 6"
        title="New project"
        subtitle="Name the piece, upload the song, and optionally tell BeatScribe how it should be read musically."
      />

      <div className="stack">
        <ApiErrorBanner
          error={error}
          onRetry={() => {
            setError(null);
            setReloadKey((key) => key + 1);
          }}
        />

        {capabilities.error ? (
          <ApiErrorBanner error={capabilities.error} onRetry={capabilities.reload} />
        ) : null}

        <section className="card">
          <div className="card-title">
            <h3>Project details</h3>
          </div>
          <div className="grid-2">
            <TextField
              id="project-title"
              label="Song / project title"
              value={title}
              onChange={(value) => {
                setTitle(value);
                setDetailsSaved(false);
              }}
              placeholder="e.g. Take Five"
              hint={hasProject ? undefined : 'Used when the project is created.'}
            />
            <TextField
              id="project-artist"
              label="Artist (optional)"
              value={artist}
              onChange={(value) => {
                setArtist(value);
                setDetailsSaved(false);
              }}
              placeholder="e.g. The Dave Brubeck Quartet"
            />
          </div>
          {hasProject ? (
            <div className="row">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleSaveDetails}
                disabled={paramsBusy}
              >
                Save details
              </button>
              {detailsSaved ? (
                <span className="tiny" style={{ color: 'var(--success)' }}>
                  Saved.
                </span>
              ) : null}
            </div>
          ) : null}
        </section>

        <section className="card">
          <div className="card-title">
            <h3>Stage 1 — your song</h3>
            <span className="step-badge">read-only original</span>
          </div>

          {!audioMeta ? (
            <>
              {uploadProgress !== null ? (
                <div className="panel">
                  <div className="panel-title">Uploading…</div>
                  <div className="progress">
                    <div className="bar" style={{ width: `${Math.round(uploadProgress * 100)}%` }} />
                  </div>
                  <p className="tiny muted" style={{ marginTop: '0.55rem', marginBottom: 0 }}>
                    {Math.round(uploadProgress * 100)}% — the file is validated and stored
                    read-only on the server.
                  </p>
                </div>
              ) : (
                <UploadDropzone
                  onFile={(file) => void handleFile(file)}
                  disabled={busy}
                  supportedFormats={supportedFormats}
                  maxSizeMb={maxUploadMb}
                />
              )}
            </>
          ) : (
            <>
              <FileSummary
                meta={audioMeta}
                peaks={peaks}
                progress={uploadProgress}
                playbackProgress={playbackProgress}
                onSeek={(fraction) => {
                  if (transport.duration > 0) transport.seek(fraction * transport.duration);
                }}
                onReplace={triggerReplace}
                onRemove={() => void handleRemoveAudio()}
                busy={busy}
              />
              <input
                id="replace-file-input"
                type="file"
                style={{ display: 'none' }}
                accept={supportedFormats.map((format) => `.${format}`).join(',')}
                aria-label="Choose a replacement audio file"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void handleFile(file);
                }}
              />

              <div style={{ marginTop: '1.15rem' }}>
                <div className="panel-title">Playback preview</div>
                <TransportPanel transport={transport} showSources={false} showLoop={false} />
              </div>

              {busy ? <LoadingBlock label="Working…" /> : null}
            </>
          )}
        </section>

        <section className="card">
          <div className="card-title">
            <h3>Optional musical parameters</h3>
            <span className="step-badge">your values always win</span>
          </div>

          {!hasProject ? (
            <Banner tone="info">
              <p style={{ margin: 0 }}>
                Upload a song first — then you can tell BeatScribe the BPM and time signature, or let
                it estimate them for you.
              </p>
            </Banner>
          ) : (
            <>
              <DiscrepancyWarning warning={params.discrepancy_warning} />

              <div className="grid-2" style={{ marginTop: '1.1rem' }}>
                <BpmPanel
                  params={params}
                  busy={paramsBusy}
                  onManualBpmChange={handleManualBpmChange}
                  onUseDetected={handleUseDetectedBpm}
                  onAcceptCandidate={handleAcceptBpmCandidate}
                  onDetect={() => void runEstimate()}
                />
                <TimeSignaturePanel
                  params={params}
                  busy={paramsBusy}
                  onManualChange={handleManualTimeSignature}
                  onUseDetected={handleUseDetectedTimeSignature}
                  onAcceptCandidate={handleAcceptMeterCandidate}
                />
              </div>

              <p className="tiny muted" style={{ marginTop: '1rem', marginBottom: 0 }}>
                If the AI disagrees with a value you entered, it only reports the discrepancy —
                your value is kept. Tempo and meter estimation is genuinely uncertain on live or
                rubato recordings, so half-time and double-time options are always shown as
                choices.
              </p>
            </>
          )}
        </section>

        <div className="row-between">
          <span className="small muted">
            {audioMeta
              ? 'Next: let the AI separate the drums — you decide whether the stem is good enough.'
              : 'Add an audio file to continue.'}
          </span>
          <div className="row">
            <a className="btn btn-ghost" href={routeTo('projects')}>
              Cancel
            </a>
            <button
              type="button"
              className="btn btn-primary btn-lg"
              disabled={!hasProject || !audioMeta}
              onClick={() => projectId && navigate(routeTo('separation', projectId))}
            >
              Continue to separation
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
