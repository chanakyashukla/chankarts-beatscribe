import { useState } from 'react';

import {
  ApiErrorBanner,
  Banner,
  EmptyState,
  LoadingBlock,
  Modal,
} from '../components/common/Feedback';
import { PageHeader } from '../components/common/Layout';
import { useAsync } from '../hooks/useAsync';
import { api, formatTimestamp } from '../services/api';
import { navigate, routeTo } from '../router';

function stageTarget(stage: string): string {
  switch (stage) {
    case 'uploading':
    case 'preparing_audio':
      return 'separation';
    case 'separating':
    case 'awaiting_separation_approval':
      return 'separation';
    case 'analysing':
    case 'generating_notation':
      return 'transcription';
    case 'ready_for_review':
      return 'score';
    case 'exporting':
    case 'completed':
      return 'export';
    default:
      return 'separation';
  }
}

export function ProjectsPage() {
  const projects = useAsync(() => api.projects.list(), []);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const handleDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.projects.remove(pendingDelete);
      setPendingDelete(null);
      projects.reload();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : String(err));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div>
      <PageHeader
        eyebrow="Library"
        title="Projects"
        subtitle="Every project keeps its audio, separation attempts, transcription revisions and exports."
        actions={
          <a className="btn btn-primary" href={routeTo('new')}>
            Start new project
          </a>
        }
      />

      <ApiErrorBanner error={projects.error} onRetry={projects.reload} />

      {projects.loading ? <LoadingBlock label="Loading projects…" /> : null}

      {!projects.loading && !projects.error && (projects.data?.length ?? 0) === 0 ? (
        <EmptyState
          icon="♫"
          title="No projects yet"
          action={
            <a className="btn btn-primary" href={routeTo('new')}>
              Start new project
            </a>
          }
        >
          Upload a song and BeatScribe will keep the whole journey — separation, transcription,
          edits and exports — in one project.
        </EmptyState>
      ) : null}

      <div className="list">
        {(projects.data ?? []).map((project) => (
          <div className="list-item" key={project.project_id}>
            <div className="main">
              <div className="title">
                {project.title}
                {project.artist ? <span className="muted"> — {project.artist}</span> : null}
              </div>
              <div className="tiny muted">
                Updated {formatTimestamp(project.updated_at)} · created{' '}
                {formatTimestamp(project.created_at)}
              </div>
            </div>
            <span className="badge badge-accent">{project.stage.replace(/_/g, ' ')}</span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() =>
                navigate(
                  routeTo(
                    stageTarget(project.stage) as
                      | 'separation'
                      | 'transcription'
                      | 'score'
                      | 'export',
                    project.project_id,
                  ),
                )
              }
            >
              Open
            </button>
            <button
              type="button"
              className="btn btn-danger btn-sm"
              onClick={() => setPendingDelete(project.project_id)}
            >
              Delete
            </button>
          </div>
        ))}
      </div>

      {pendingDelete ? (
        <Modal title="Delete this project?" onClose={() => setPendingDelete(null)}>
          <Banner tone="warning">
            <p style={{ margin: 0 }}>
              This deletes the project and <strong>all audio assets</strong> — original song,
              separated stems, transcriptions and exports. This cannot be undone.
            </p>
          </Banner>
          {deleteError ? <p style={{ color: 'var(--danger)' }}>{deleteError}</p> : null}
          <div className="row" style={{ marginTop: '1rem' }}>
            <button
              type="button"
              className="btn btn-danger"
              onClick={handleDelete}
              disabled={deleting}
            >
              {deleting ? 'Deleting…' : 'Yes, delete everything'}
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => setPendingDelete(null)}
              disabled={deleting}
            >
              Keep the project
            </button>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
