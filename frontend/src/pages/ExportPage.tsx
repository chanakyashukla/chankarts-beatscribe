import { useEffect, useMemo, useState } from 'react';

import {
  ApiErrorBanner,
  Banner,
  EmptyState,
  LoadingBlock,
} from '../components/common/Feedback';
import { PageHeader } from '../components/common/Layout';
import {
  ExportHistory,
  ExportOptionsForm,
  type ExportOptions,
} from '../components/export/ExportPanel';
import { JobProgressPanel } from '../components/separation/JobProgressPanel';
import { useAsync } from '../hooks/useAsync';
import { useJob } from '../hooks/useJob';
import { navigate, routeTo } from '../router';
import { ApiError, api } from '../services/api';
import type { ExportJob } from '../types/contract';

export function ExportPage({ projectId }: { projectId: string }) {
  const project = useAsync(() => api.projects.get(projectId), [projectId]);
  const capabilities = useAsync(() => api.system.capabilities(), []);

  const scoreTitle = project.data?.score?.title ?? project.data?.title ?? '';
  const scoreArtist = project.data?.artist ?? '';

  const [options, setOptions] = useState<ExportOptions>({
    title: '',
    artist: '',
    include_legend: true,
    include_header: true,
  });
  const [exportJob, setExportJob] = useState<ExportJob | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  const jobState = useJob(jobId);

  /* prefill title/artist once the project is known */
  const [prefilled, setPrefilled] = useState(false);
  useEffect(() => {
    if (!prefilled && project.data) {
      setOptions((prev) => ({
        ...prev,
        title: prev.title || scoreTitle,
        artist: prev.artist || scoreArtist,
      }));
      setPrefilled(true);
    }
  }, [project.data, prefilled, scoreTitle, scoreArtist]);

  const downloadUrl = useMemo(
    () => (exportJob ? api.exports.downloadUrl(projectId, exportJob.export_id) : null),
    [exportJob, projectId],
  );

  useEffect(() => {
    const status = jobState.job?.status;
    if (status === 'failed' && jobState.job?.error) {
      setError(new ApiError(500, jobState.job.error, 'EXPORT_FAILED'));
    }
  }, [jobState.job?.status, jobState.job?.error]);

  const handleExport = async () => {
    setBusy(true);
    setError(null);
    try {
      const response = await api.exports.create(projectId, {
        format: 'pdf',
        title: options.title,
        artist: options.artist,
        include_legend: options.include_legend,
        include_header: options.include_header,
      });
      setExportJob(response);
      setJobId(response.job_id);
      project.reload();
    } catch (err) {
      setError(
        err instanceof ApiError ? err : new ApiError(500, String(err), 'CLIENT_ERROR'),
      );
    } finally {
      setBusy(false);
    }
  };

  const exportSucceeded = jobState.job?.status === 'succeeded' || exportJob?.status === 'succeeded';
  const pdfAvailable = capabilities.data?.pdf_engine.available ?? true;

  return (
    <div>
      <PageHeader
        eyebrow="Stage 6 of 6"
        title="Export"
        subtitle="The printable PDF is the primary deliverable of BeatScribe. Everything before this step existed to make this page correct."
      />

      <div className="stack">
        <ApiErrorBanner error={project.error} onRetry={project.reload} />
        {capabilities.error ? (
          <ApiErrorBanner error={capabilities.error} onRetry={capabilities.reload} />
        ) : null}
        {error ? <ApiErrorBanner error={error} onRetry={() => setError(null)} /> : null}

        {project.loading ? <LoadingBlock label="Loading project…" /> : null}

        {!project.loading && !project.data?.score ? (
          <EmptyState
            icon="📄"
            title="Nothing to export yet"
            action={
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => navigate(routeTo('score', projectId))}
              >
                Go to score review
              </button>
            }
          >
            A score must be reviewed before it can be exported — the printable PDF is the last
            step, never the first.
          </EmptyState>
        ) : null}

        {project.data?.score ? (
          <>
            <Banner tone="warning" title="The print export is the primary deliverable">
              <p style={{ margin: 0 }}>
                Check the score review once more before exporting: every flagged hit you leave
                uncorrected is printed as-is. Screen and print are generated from the same score
                model, so what you reviewed is what you print.
              </p>
            </Banner>

            {!pdfAvailable ? (
              <Banner tone="info" title="No MuseScore PDF engine on this machine">
                <p style={{ margin: 0 }}>
                  BeatScribe will use the <code>{capabilities.data?.pdf_engine.fallback}</code> path
                  instead: the engraving is app-rendered. Use “Print this page” in the score review
                  for a clean printable layout.
                </p>
              </Banner>
            ) : null}

            <div className="grid-2">
              <ExportOptionsForm
                options={options}
                onChange={setOptions}
                disabled={busy || jobState.job?.status === 'running'}
              />

              <div className="card">
                <div className="card-title">
                  <h3>Produce the PDF</h3>
                </div>
                <p className="muted small">
                  The export job runs in the background: MusicXML is generated from the reviewed
                  score model and engraved to a vector PDF with legend, measure numbers and page
                  numbers.
                </p>
                <button
                  type="button"
                  className="btn btn-primary btn-lg"
                  disabled={busy || jobState.job?.status === 'running'}
                  onClick={() => void handleExport()}
                >
                  {busy || jobState.job?.status === 'running' ? 'Exporting…' : 'EXPORT PRINTABLE PDF'}
                </button>

                {jobId ? (
                  <div style={{ marginTop: '1.15rem' }}>
                    <JobProgressPanel
                      job={jobState.job}
                      error={jobState.error}
                      following={jobState.following}
                      onStopFollowing={jobState.stopFollowing}
                      onResumeFollowing={jobState.resumeFollowing}
                      title="PDF export"
                    />
                  </div>
                ) : null}

                {exportSucceeded && downloadUrl ? (
                  <div className="row" style={{ marginTop: '1.15rem' }}>
                    <a
                      className="btn btn-primary"
                      href={downloadUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Download the printable PDF
                    </a>
                    <span className="tiny muted">
                      The export is also listed in the history below.
                    </span>
                  </div>
                ) : null}
              </div>
            </div>

            <ExportHistory
              exports={project.data.exports ?? []}
              downloadUrlFor={(exportId) => api.exports.downloadUrl(projectId, exportId)}
            />
          </>
        ) : null}
      </div>
    </div>
  );
}
