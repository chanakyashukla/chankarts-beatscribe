/**
 * Export options + history (Stage 6).
 * The printable PDF is the primary deliverable of BeatScribe.
 */

import type { ExportJob, ExportRecord } from '../../types/contract';
import { formatTimestamp } from '../../services/api';
import { CheckboxRow, TextField } from '../common/Layout';

export interface ExportOptions {
  title: string;
  artist: string;
  include_legend: boolean;
  include_header: boolean;
}

export function ExportOptionsForm({
  options,
  onChange,
  disabled,
}: {
  options: ExportOptions;
  onChange: (next: ExportOptions) => void;
  disabled?: boolean;
}) {
  return (
    <div className="panel">
      <div className="panel-title">Export options</div>
      <TextField
        id="export-title"
        label="Title printed on the score"
        value={options.title}
        onChange={(value) => onChange({ ...options, title: value })}
        disabled={disabled}
      />
      <TextField
        id="export-artist"
        label="Artist printed on the score"
        value={options.artist}
        onChange={(value) => onChange({ ...options, artist: value })}
        disabled={disabled}
      />
      <CheckboxRow
        id="export-legend"
        label="Include the instrument legend"
        hint="The legend explains every notehead and staff position."
        checked={options.include_legend}
        onChange={(checked) => onChange({ ...options, include_legend: checked })}
        disabled={disabled}
      />
      <CheckboxRow
        id="export-header"
        label="Include the header block"
        hint="Title, artist, BeatScribe branding and measure numbers."
        checked={options.include_header}
        onChange={(checked) => onChange({ ...options, include_header: checked })}
        disabled={disabled}
      />
    </div>
  );
}

export function ExportHistory({
  exports,
  downloadUrlFor,
}: {
  exports: (ExportRecord | ExportJob)[];
  downloadUrlFor: (exportId: string) => string;
}) {
  return (
    <div className="panel">
      <div className="panel-title">Export history</div>
      {exports.length === 0 ? (
        <p className="small muted" style={{ margin: 0 }}>
          No PDF exports yet.
        </p>
      ) : (
        <div className="list">
          {exports.map((record) => (
            <div className="list-item" key={record.export_id}>
              <div className="main">
                <div className="title">{record.format.toUpperCase()}</div>
                <div className="tiny muted">{formatTimestamp(record.created_at)}</div>
              </div>
              <span
                className={`badge ${record.status === 'succeeded' ? 'badge-success' : record.status === 'failed' ? 'badge-danger' : 'badge-accent'}`}
              >
                {record.status}
              </span>
              {record.status === 'succeeded' ? (
                <a
                  className="btn btn-secondary btn-sm"
                  href={downloadUrlFor(record.export_id)}
                  target="_blank"
                  rel="noreferrer"
                >
                  Download PDF
                </a>
              ) : null}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
