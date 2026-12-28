/**
 * BeatScribe — typed API client.
 *
 * One place for every HTTP call in docs/API_CONTRACT.md. Endpoint paths,
 * request field names and enum strings match the frozen contract exactly.
 * Errors always surface the server's `detail` text verbatim.
 */

import type {
  ApprovalDecision,
  AudioMeta,
  AudioPeaks,
  BulkReviewRequest,
  BulkReviewResponse,
  Capabilities,
  DrumEvent,
  DrumEventCreate,
  DrumEventEdit,
  ExportJob,
  ExportRequest,
  Job,
  MusicalParameters,
  MusicalParametersUpdate,
  Project,
  ProjectCreate,
  ProjectSummary,
  ProjectUpdate,
  ScoreDocument,
  ScoreRevision,
  ScoreSettingsUpdate,
  SeparationAttempt,
  SeparationStartRequest,
  SeparationStartResponse,
  Transcription,
  TranscriptionStartRequest,
  TranscriptionStartResponse,
} from '../types/contract';

/**
 * API base URL.
 *
 * - Local development: the Vite dev server proxies `/api` to the FastAPI backend on
 *   localhost:8000 (see vite.config.ts), so the dev default `/api` is correct.
 * - Production: set `VITE_API_BASE_URL` to the deployed backend address, including its
 *   `/api` prefix (for example `/api` when the FastAPI app serves this build, or
 *   `https://api.example.com/api` for a remote deployment).
 *
 * Static hosting (GitHub Pages / Cloudflare Pages) cannot execute the Python backend, so
 * a production build with no `VITE_API_BASE_URL` is treated as **not connected to a
 * backend**. The application then reports that honestly instead of pretending to process
 * audio (see `isBackendConfigured` and `BACKEND_UNREACHABLE_DETAIL`).
 */
const RAW_BASE = (import.meta.env.VITE_API_BASE_URL ?? '').trim();
const BASE = RAW_BASE ? RAW_BASE.replace(/\/+$/, '') : '/api';

/** Optional shared key sent with every request when the backend requires one. */
const API_KEY = (import.meta.env.VITE_API_KEY ?? '').trim();

const JSON_HEADERS = (): Record<string, string> => ({
  Accept: 'application/json',
  ...(API_KEY ? { 'X-BeatScribe-Key': API_KEY } : {}),
});

export type BackendMode = 'configured' | 'dev-proxy' | 'unconfigured';

export const BACKEND_MODE: BackendMode = RAW_BASE
  ? 'configured'
  : import.meta.env.DEV
    ? 'dev-proxy'
    : 'unconfigured';

/** False only for a production build that has no processing backend behind it. */
export const isBackendConfigured = BACKEND_MODE !== 'unconfigured';

/** HTTP error carrying the server's `detail` + `code` (contract §Errors). */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, detail: string, code: string) {
    super(detail);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }

  /** True when the backend itself could not be reached. */
  get isBackendUnreachable(): boolean {
    return this.status === 0;
  }
}

export const BACKEND_UNREACHABLE_DETAIL =
  BACKEND_MODE === 'unconfigured'
    ? 'This BeatScribe build is not connected to a processing backend. Audio separation and ' +
      'transcription run in the Python backend (FastAPI, Demucs v4, ADTOF) which static hosting ' +
      'cannot execute. Deploy the backend and set VITE_API_BASE_URL, or run BeatScribe locally.'
    : BACKEND_MODE === 'dev-proxy'
      ? 'Cannot reach the BeatScribe backend. Start the backend server on http://localhost:8000 and try again.'
      : 'Cannot reach the BeatScribe processing service. Please try again shortly.';

/**
 * The Vite dev proxy (and any gateway in front of the backend) answers 502/504
 * when the backend process is not running. Treat those exactly like an
 * unreachable backend so the UI shows its "backend not running" state.
 */
function isGatewayFailure(status: number): boolean {
  return status === 502 || status === 504;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      ...init,
      headers: {
        ...JSON_HEADERS(),
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...(init?.headers ?? {}),
      },
    });
  } catch {
    throw new ApiError(0, BACKEND_UNREACHABLE_DETAIL, 'BACKEND_UNREACHABLE');
  }

  if (isGatewayFailure(res.status)) {
    throw new ApiError(0, BACKEND_UNREACHABLE_DETAIL, 'BACKEND_UNREACHABLE');
  }

  if (res.status === 204) return undefined as T;

  // Anything that is not JSON did not come from the BeatScribe API. A static host
  // answers unknown paths with its own HTML page (SPA fallback) and often returns
  // HTTP 200, so `res.ok` is true and parsing would throw a raw JSON syntax error
  // at the user. Treat it as "no backend reachable" instead — this runs before the
  // status handling so an HTML error page is reported the same way.
  const contentType = res.headers.get('content-type') ?? '';
  if (!/json/i.test(contentType)) {
    throw new ApiError(0, BACKEND_UNREACHABLE_DETAIL, 'BACKEND_UNREACHABLE');
  }

  if (!res.ok) {
    let detail = `The request failed (HTTP ${res.status}).`;
    let code = 'UNKNOWN_ERROR';
    try {
      const body = (await res.json()) as Partial<{ detail: string; code: string }>;
      if (typeof body.detail === 'string' && body.detail.length > 0) detail = body.detail;
      if (typeof body.code === 'string' && body.code.length > 0) code = body.code;
    } catch {
      /* non-JSON error body: keep the generic message */
    }
    throw new ApiError(res.status, detail, code);
  }

  const text = await res.text();
  if (!text) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ApiError(0, BACKEND_UNREACHABLE_DETAIL, 'BACKEND_UNREACHABLE');
  }
}

function jsonInit(method: string, body: unknown): RequestInit {
  return { method, body: JSON.stringify(body) };
}

/** Multipart upload with progress (XHR: fetch has no upload progress). */
export function uploadAudio(
  projectId: string,
  file: File,
  onProgress?: (fraction: number) => void,
): Promise<AudioMeta> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${BASE}/projects/${projectId}/audio`);
    xhr.setRequestHeader('Accept', 'application/json');
    if (API_KEY) xhr.setRequestHeader('X-BeatScribe-Key', API_KEY);
    xhr.upload.onprogress = (e) => {
      if (onProgress && e.lengthComputable) onProgress(e.loaded / e.total);
    };
    xhr.onload = () => {
      if (isGatewayFailure(xhr.status)) {
        reject(new ApiError(0, BACKEND_UNREACHABLE_DETAIL, 'BACKEND_UNREACHABLE'));
        return;
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        const responseType = xhr.getResponseHeader('content-type') ?? '';
        if (!/json/i.test(responseType)) {
          reject(new ApiError(0, BACKEND_UNREACHABLE_DETAIL, 'BACKEND_UNREACHABLE'));
          return;
        }
        try {
          resolve(JSON.parse(xhr.responseText) as AudioMeta);
        } catch {
          reject(new ApiError(xhr.status, 'The server returned an unreadable response.', 'BAD_RESPONSE'));
        }
      } else {
        let detail = `The upload failed (HTTP ${xhr.status}).`;
        let code = 'UNKNOWN_ERROR';
        try {
          const body = JSON.parse(xhr.responseText) as Partial<{ detail: string; code: string }>;
          if (typeof body.detail === 'string' && body.detail.length > 0) detail = body.detail;
          if (typeof body.code === 'string' && body.code.length > 0) code = body.code;
        } catch {
          /* keep generic */
        }
        reject(new ApiError(xhr.status, detail, code));
      }
    };
    xhr.onerror = () =>
      reject(new ApiError(0, BACKEND_UNREACHABLE_DETAIL, 'BACKEND_UNREACHABLE'));
    const form = new FormData();
    form.append('file', file, file.name);
    xhr.send(form);
  });
}

export const api = {
  /* ------------------------------------------------ System */
  system: {
    capabilities: () => request<Capabilities>('/system/capabilities'),
  },

  /* ------------------------------------------------ Projects */
  projects: {
    list: () => request<ProjectSummary[]>('/projects'),
    create: (body: ProjectCreate) =>
      request<Project>('/projects', jsonInit('POST', body)),
    get: (pid: string) => request<Project>(`/projects/${pid}`),
    update: (pid: string, body: ProjectUpdate) =>
      request<Project>(`/projects/${pid}`, jsonInit('PATCH', body)),
    remove: (pid: string) => request<void>(`/projects/${pid}`, { method: 'DELETE' }),
  },

  /* ------------------------------------------------ Audio */
  audio: {
    meta: (pid: string) => request<AudioMeta>(`/projects/${pid}/audio`),
    upload: uploadAudio,
    peaks: (pid: string, resolution = 1200) =>
      request<AudioPeaks>(`/projects/${pid}/audio/peaks?resolution=${resolution}`),
    streamUrl: (pid: string) => `${BASE}/projects/${pid}/audio/stream`,
    remove: (pid: string) =>
      request<void>(`/projects/${pid}/audio`, { method: 'DELETE' }),
  },

  /* ------------------------------------------------ Musical parameters */
  parameters: {
    get: (pid: string) => request<MusicalParameters>(`/projects/${pid}/parameters`),
    put: (pid: string, body: MusicalParametersUpdate) =>
      request<MusicalParameters>(`/projects/${pid}/parameters`, jsonInit('PUT', body)),
    estimate: (pid: string) =>
      request<MusicalParameters>(`/projects/${pid}/parameters/estimate`, {
        method: 'POST',
      }),
  },

  /* ------------------------------------------------ Separation (Stage 2) */
  separations: {
    create: (pid: string, body: SeparationStartRequest) =>
      request<SeparationStartResponse>(
        `/projects/${pid}/separations`,
        jsonInit('POST', body),
      ),
    list: (pid: string) =>
      request<SeparationAttempt[]>(`/projects/${pid}/separations`),
    get: (pid: string, sid: string) =>
      request<SeparationAttempt>(`/projects/${pid}/separations/${sid}`),
    audioUrl: (pid: string, sid: string) =>
      `${BASE}/projects/${pid}/separations/${sid}/audio`,
    approve: (pid: string, sid: string, body: ApprovalDecision) =>
      request<SeparationAttempt>(
        `/projects/${pid}/separations/${sid}/approve`,
        jsonInit('POST', body),
      ),
  },

  /* ------------------------------------------------ Transcription (Stage 3) */
  transcriptions: {
    create: (pid: string, body: TranscriptionStartRequest) =>
      request<TranscriptionStartResponse>(
        `/projects/${pid}/transcriptions`,
        jsonInit('POST', body),
      ),
    list: (pid: string) =>
      request<Transcription[]>(`/projects/${pid}/transcriptions`),
    get: (pid: string, tid: string) =>
      request<Transcription>(`/projects/${pid}/transcriptions/${tid}`),
  },

  /* ------------------------------------------------ Events (editing) */
  events: {
    list: (pid: string) => request<DrumEvent[]>(`/projects/${pid}/events`),
    patch: (pid: string, eid: string, body: DrumEventEdit) =>
      request<DrumEvent>(`/projects/${pid}/events/${eid}`, jsonInit('PATCH', body)),
    add: (pid: string, body: DrumEventCreate) =>
      request<DrumEvent>(`/projects/${pid}/events`, jsonInit('POST', body)),
    remove: (pid: string, eid: string) =>
      request<void>(`/projects/${pid}/events/${eid}`, { method: 'DELETE' }),
    revert: (pid: string, eid: string) =>
      request<DrumEvent>(`/projects/${pid}/events/${eid}/revert`, { method: 'POST' }),
    review: (pid: string, body: BulkReviewRequest) =>
      request<BulkReviewResponse>(
        `/projects/${pid}/events/review`,
        jsonInit('POST', body),
      ),
  },

  /* ------------------------------------------------ Score */
  score: {
    get: (pid: string) => request<ScoreDocument>(`/projects/${pid}/score`),
    updateSettings: (pid: string, body: ScoreSettingsUpdate) =>
      request<ScoreDocument>(
        `/projects/${pid}/score/settings`,
        jsonInit('PUT', body),
      ),
    revisions: (pid: string) =>
      request<ScoreRevision[]>(`/projects/${pid}/score/revisions`),
    createRevision: (pid: string, body: { name: string }) =>
      request<ScoreRevision>(
        `/projects/${pid}/score/revisions`,
        jsonInit('POST', body),
      ),
    musicXmlUrl: (pid: string) => `${BASE}/projects/${pid}/score/musicxml`,
  },

  /* ------------------------------------------------ Export (Stage 6) */
  exports: {
    create: (pid: string, body: ExportRequest) =>
      request<ExportJob>(`/projects/${pid}/exports`, jsonInit('POST', body)),
    list: (pid: string) => request<ExportJob[]>(`/projects/${pid}/exports`),
    downloadUrl: (pid: string, xid: string) =>
      `${BASE}/projects/${pid}/exports/${xid}/download`,
  },

  /* ------------------------------------------------ Jobs */
  jobs: {
    get: (jid: string) => request<Job>(`/jobs/${jid}`),
  },
};

/** Human-readable format helpers (display only). */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '—';
  const total = Math.round(seconds);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString();
}
