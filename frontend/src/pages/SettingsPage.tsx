import { ApiErrorBanner, LoadingBlock } from '../components/common/Feedback';
import { PageHeader } from '../components/common/Layout';
import { ThemeSwitcher } from '../components/themes/ThemeSwitcher';
import { useAsync } from '../hooks/useAsync';
import { api } from '../services/api';

function plainYesNo(installed: boolean): string {
  return installed ? 'Installed and available' : 'Not installed on this machine';
}

export function SettingsPage() {
  const capabilities = useAsync(() => api.system.capabilities(), []);

  return (
    <div>
      <PageHeader
        eyebrow="Preferences"
        title="Settings"
        subtitle="Appearance and a plain-language view of what this machine can actually do."
      />

      <div className="stack">
        <section className="card">
          <div className="card-title">
            <h3>Theme</h3>
            <span className="step-badge">CSS custom properties</span>
          </div>
          <ThemeSwitcher />
          <p className="small muted" style={{ marginTop: '0.85rem', marginBottom: 0 }}>
            In both themes the score area is rendered on a light paper panel — engraved notation
            stays black on paper so it remains readable and printable.
          </p>
        </section>

        <section className="card">
          <div className="card-title">
            <h3>System capabilities</h3>
            <span className="step-badge">from /api/system/capabilities</span>
          </div>

          {capabilities.loading ? <LoadingBlock label="Checking the backend…" /> : null}
          {capabilities.error ? (
            <ApiErrorBanner error={capabilities.error} onRetry={capabilities.reload} />
          ) : null}

          {capabilities.data ? (
            <div className="stack">
              <div className="grid-3">
                <div className="stat">
                  <span className="value">{capabilities.data.app_version}</span>
                  <span className="label">BeatScribe backend version</span>
                </div>
                <div className="stat">
                  <span className="value">{capabilities.data.limits.max_upload_mb} MB</span>
                  <span className="label">Maximum upload size</span>
                </div>
                <div className="stat">
                  <span className="value">{capabilities.data.limits.max_duration_minutes} min</span>
                  <span className="label">Maximum song length</span>
                </div>
              </div>

              <div className="panel">
                <div className="panel-title">Drum separation models</div>
                {capabilities.data.separators.map((model) => (
                  <div className="row-between" key={model.id} style={{ marginBottom: '0.45rem' }}>
                    <span>
                      <strong>{model.label}</strong>{' '}
                      <span className="mono tiny faint">({model.id})</span>
                    </span>
                    <span className={`badge ${model.installed ? 'badge-success' : 'badge-warning'}`}>
                      {plainYesNo(model.installed)}
                    </span>
                  </div>
                ))}
              </div>

              <div className="panel">
                <div className="panel-title">Drum transcription models</div>
                {capabilities.data.transcribers.map((model) => (
                  <div className="row-between" key={model.id} style={{ marginBottom: '0.45rem' }}>
                    <span>
                      <strong>{model.label}</strong>{' '}
                      <span className="mono tiny faint">
                        ({model.id}, {model.classes} instrument classes)
                      </span>
                    </span>
                    <span className={`badge ${model.installed ? 'badge-success' : 'badge-warning'}`}>
                      {plainYesNo(model.installed)}
                    </span>
                  </div>
                ))}
                <p className="tiny muted" style={{ margin: '0.65rem 0 0' }}>
                  Sub-classes such as open vs. closed hi-hat are derived heuristically and are
                  confidence-flagged — exactly what the score review step is for.
                </p>
              </div>

              <div className="panel">
                <div className="panel-title">PDF engine</div>
                <p className="small" style={{ margin: 0 }}>
                  {capabilities.data.pdf_engine.available
                    ? `Printable PDFs are engraved by “${capabilities.data.pdf_engine.id}” — vector output with multipage layout, legend and page numbers.`
                    : `No “${capabilities.data.pdf_engine.id}” installation was found. BeatScribe will fall back to the ${capabilities.data.pdf_engine.fallback} path and warn you that the engraving is app-rendered.`}
                </p>
              </div>

              <div className="panel">
                <div className="panel-title">Notation profiles</div>
                <p className="small" style={{ margin: 0 }}>
                  {capabilities.data.notation_profiles
                    .map((profile) => `${profile.label} (${profile.id})`)
                    .join(' · ') || 'No profiles reported.'}
                </p>
              </div>

              <div className="panel">
                <div className="panel-title">Supported audio formats</div>
                <p className="small" style={{ margin: 0 }}>
                  {capabilities.data.limits.supported_formats
                    .map((format) => format.toUpperCase())
                    .join(' · ')}
                </p>
              </div>
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
}
