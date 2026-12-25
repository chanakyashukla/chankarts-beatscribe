/**
 * BeatScribe — contract types.
 *
 * These interfaces mirror docs/API_CONTRACT.md (v1) character for character.
 * They are the single source of truth for everything crossing the HTTP boundary.
 * The frontend renders these values and NEVER computes musical positions,
 * note types or beaming itself.
 */

/* ------------------------------------------------------------------ *
 * 1.1 Instrument
 * ------------------------------------------------------------------ */

export type Instrument =
  | 'kick'
  | 'snare'
  | 'hihat_closed'
  | 'hihat_open'
  | 'hihat_pedal'
  | 'tom_high'
  | 'tom_mid'
  | 'tom_floor'
  | 'crash'
  | 'ride'
  | 'ride_bell'
  | 'splash'
  | 'china'
  | 'rimshot'
  | 'cross_stick'
  | 'unknown';

export const INSTRUMENTS: Instrument[] = [
  'kick',
  'snare',
  'hihat_closed',
  'hihat_open',
  'hihat_pedal',
  'tom_high',
  'tom_mid',
  'tom_floor',
  'crash',
  'ride',
  'ride_bell',
  'splash',
  'china',
  'rimshot',
  'cross_stick',
  'unknown',
];

export const INSTRUMENT_LABELS: Record<Instrument, string> = {
  kick: 'Bass Drum (Kick)',
  snare: 'Snare Drum',
  hihat_closed: 'Closed Hi-Hat',
  hihat_open: 'Open Hi-Hat',
  hihat_pedal: 'Pedal Hi-Hat',
  tom_high: 'High Tom',
  tom_mid: 'Mid Tom',
  tom_floor: 'Floor Tom',
  crash: 'Crash Cymbal',
  ride: 'Ride Cymbal',
  ride_bell: 'Ride Bell',
  splash: 'Splash Cymbal',
  china: 'China Cymbal',
  rimshot: 'Rimshot',
  cross_stick: 'Cross Stick',
  unknown: 'Unknown',
};

/* ------------------------------------------------------------------ *
 * 1.2 DrumEvent
 * ------------------------------------------------------------------ */

export type ReviewStatus = 'auto' | 'confirmed' | 'edited' | 'needs_review';
export type EventSource = 'ai' | 'human';
export type Subdivision =
  | '1/1'
  | '1/2'
  | '1/4'
  | '1/8'
  | '1/16'
  | '1/32'
  | '1/8T'
  | '1/16T';

/** Snapshot of the AI's original values, present after human edits. */
export interface AiOriginal {
  instrument_type: Instrument;
  timestamp_seconds: number;
  notation_position: number;
  accent: boolean;
  review_status: ReviewStatus;
}

export interface DrumEvent {
  event_id: string;
  /** ORIGINAL audio timing. Never quantised. */
  timestamp_seconds: number;
  instrument_type: Instrument;
  /** 0..1 */
  confidence: number;
  /** 1..127 */
  velocity_estimate: number;
  /** beats from the start of the piece. null if unaligned */
  beat_position: number | null;
  subdivision: Subdivision | null;
  /** 1-based, null until aligned */
  measure_number: number | null;
  /** quarter-note units from the start of the measure */
  notation_position: number;
  accent: boolean;
  review_status: ReviewStatus;
  source: EventSource;
  /** timestamp vs. its notated position. Preserved, displayed. */
  timing_deviation_ms: number;
  ai_original?: AiOriginal | null;
}

/** PATCH /api/projects/{pid}/events/{eid} body — all fields optional. */
export interface DrumEventEdit {
  instrument_type?: Instrument;
  timestamp_seconds?: number;
  notation_position?: number;
  accent?: boolean;
  review_status?: ReviewStatus;
}

/** POST /api/projects/{pid}/events body (add a hit). */
export interface DrumEventCreate {
  instrument_type: Instrument;
  timestamp_seconds: number;
}

/** POST /api/projects/{pid}/events/review body (bulk). */
export interface BulkReviewRequest {
  event_ids: string[];
  review_status: ReviewStatus;
}

export interface BulkReviewResponse {
  updated: number;
}

/* ------------------------------------------------------------------ *
 * 1.3 Musical parameters
 * ------------------------------------------------------------------ */

export interface TimeSignature {
  numerator: number;
  denominator: number;
}

export type BpmMode = 'manual' | 'auto';
export type TimeSignatureMode = 'manual' | 'auto';
export type BpmInterpretation = 'as-notated' | 'half-time' | 'double-time';

export interface BpmCandidate {
  bpm: number;
  /** 0..1 */
  confidence: number;
  interpretation: BpmInterpretation;
}

export interface MeterCandidate {
  time_signature: TimeSignature;
  /** 0..1 */
  confidence: number;
}

export interface MusicalParameters {
  bpm_mode: BpmMode;
  /** user value when manual */
  bpm: number | null;
  time_signature_mode: TimeSignatureMode;
  time_signature: TimeSignature | null;
  detected_bpm: number | null;
  bpm_candidates: BpmCandidate[];
  detected_time_signature: TimeSignature | null;
  meter_candidates: MeterCandidate[];
  /** Advisory text only. The user's value always wins. */
  discrepancy_warning: string | null;
}

/** PUT /api/projects/{pid}/parameters body. */
export interface MusicalParametersUpdate {
  bpm_mode: BpmMode;
  bpm: number | null;
  time_signature_mode: TimeSignatureMode;
  time_signature: TimeSignature | null;
}

/* ------------------------------------------------------------------ *
 * 1.4 Separation attempt
 * ------------------------------------------------------------------ */

export type SeparationStatus =
  | 'queued'
  | 'running'
  | 'awaiting_approval'
  | 'approved'
  | 'rejected'
  | 'failed';

export type ApprovalStatus = 'pending' | 'approved' | 'rejected';

/** The six review questions of Human Gate 1. */
export interface SeparationChecklist {
  isolated: boolean;
  no_leakage: boolean;
  nothing_missing: boolean;
  kick_snare_clear: boolean;
  cymbals_clear: boolean;
  suitable: boolean;
}

export const CHECKLIST_KEYS: (keyof SeparationChecklist)[] = [
  'isolated',
  'no_leakage',
  'nothing_missing',
  'kick_snare_clear',
  'cymbals_clear',
  'suitable',
];

export const CHECKLIST_LABELS: Record<keyof SeparationChecklist, string> = {
  isolated: 'The drum track sounds isolated from the rest of the mix.',
  no_leakage:
    'No vocals, guitars or other instruments are leaking into the drum stem.',
  nothing_missing: 'Nothing is missing from the drum performance.',
  kick_snare_clear: 'Kick and snare are clear and distinguishable.',
  cymbals_clear: 'Cymbals and hi-hats are clear and distinguishable.',
  suitable: 'This drum stem is suitable for transcription.',
};

export interface SeparationApproval {
  status: ApprovalStatus;
  approved_at: string | null;
  checklist: SeparationChecklist;
  notes: string;
  reviewer: string;
}

export interface SeparationParams {
  shifts?: number;
  overlap?: number;
  segment?: number | null;
  device?: string;
  [key: string]: unknown;
}

export interface SeparationAttempt {
  attempt_id: string;
  model_name: string;
  model_version: string;
  parameters: SeparationParams;
  status: SeparationStatus;
  created_at: string;
  processing_seconds: number | null;
  stem_duration_seconds: number | null;
  stem_url: string | null;
  approval: SeparationApproval;
  error: string | null;
}

/** POST /api/projects/{pid}/separations body. */
export interface SeparationStartRequest {
  separator_id: string;
  params: SeparationParams;
}

/** POST /api/projects/{pid}/separations response: an attempt + job id. */
export interface SeparationStartResponse extends SeparationAttempt {
  job_id: string;
}

/** POST /api/projects/{pid}/separations/{sid}/approve body. */
export interface ApprovalDecision {
  approved: boolean;
  checklist: SeparationChecklist;
  notes: string;
}

/* ------------------------------------------------------------------ *
 * 1.5 / 1.6 Score document + notation items
 * ------------------------------------------------------------------ */

export type NotationKind = 'note' | 'rest' | 'tied_note';
export type Notehead = 'normal' | 'x' | 'circle_x' | 'diamond' | 'triangle';
export type StemDirection = 'up' | 'down';
export type NotationType =
  | 'whole'
  | 'half'
  | 'quarter'
  | 'eighth'
  | '16th'
  | '32nd';
export type BeamMark = 'begin' | 'continue' | 'end';

export interface BeamSpec {
  level1: BeamMark | null;
  level2: BeamMark | null;
}

export interface NotationItem {
  kind: NotationKind;
  /** null for rests */
  event_id: string | null;
  instrument: Instrument;
  /** "D4".."A5" per the notation profile */
  staff_position: string;
  notehead: Notehead;
  stem: StemDirection;
  /** position within the measure, quarter-note units */
  start_quarters: number;
  /** rendered duration (dots already applied) */
  duration_quarters: number;
  type: NotationType;
  dots: number;
  beam: BeamSpec | null;
  /** ties to a note of the same instrument in the next measure */
  tie_forward: boolean;
  accent: boolean;
  /** 0..1 */
  confidence: number;
  review_status: ReviewStatus;
  source: EventSource;
  timestamp_seconds: number;
  velocity: number;
}

export interface LegendItem {
  instrument: Instrument;
  label: string;
  notehead: Notehead;
  staff_position: string;
  stem: StemDirection;
  confidence_policy: string;
}

export interface ScoreMeasure {
  number: number;
  start_seconds: number;
  is_pickup: boolean;
  /** contains at least one needs_review event */
  uncertain: boolean;
  voices: {
    up: NotationItem[];
    down: NotationItem[];
  };
}

export interface ScoreStatistics {
  total_events: number;
  needs_review: number;
  human_edited: number;
}

export interface ScoreDocument {
  title: string;
  tempo_bpm: number;
  time_signature: TimeSignature;
  notation_profile_id: string;
  quantise_grid: string;
  legend: LegendItem[];
  measures: ScoreMeasure[];
  statistics: ScoreStatistics;
}

/** PUT /api/projects/{pid}/score/settings body. */
export interface ScoreSettingsUpdate {
  quantise_grid: string;
  notation_profile_id: string;
  show_confidence: boolean;
}

export interface ScoreRevision {
  revision_id: string;
  name: string;
  created_at: string;
  event_count?: number;
}

/* ------------------------------------------------------------------ *
 * Transcription (Stage 3)
 * ------------------------------------------------------------------ */

export interface Transcription {
  transcription_id: string;
  separation_attempt_id: string;
  transcriber_id: string;
  status: string;
  created_at: string;
  event_count: number;
  needs_review_count: number;
  parameters_used: Record<string, unknown>;
  accuracy_notes: string | null;
}

/** POST /api/projects/{pid}/transcriptions body. */
export interface TranscriptionStartRequest {
  separation_attempt_id: string;
  transcriber_id: string;
}

/** POST /api/projects/{pid}/transcriptions response: transcription + job id. */
export interface TranscriptionStartResponse extends Transcription {
  job_id: string;
}

/* ------------------------------------------------------------------ *
 * Audio
 * ------------------------------------------------------------------ */

export interface AudioMeta {
  filename: string;
  format: string;
  size_bytes: number;
  duration_seconds: number;
  sample_rate: number;
  channels: number;
  uploaded_at: string;
}

export interface AudioPeaks {
  /** [min, max] pairs, normalised to -1..1 */
  peaks: [number, number][];
  duration: number;
  channels: number;
}

/* ------------------------------------------------------------------ *
 * Export (Stage 6)
 * ------------------------------------------------------------------ */

export interface ExportRecord {
  export_id: string;
  format: string;
  created_at: string;
  status: string;
}

/** POST /api/projects/{pid}/exports response. */
export interface ExportJob extends ExportRecord {
  job_id: string;
  title?: string;
  artist?: string;
  include_legend?: boolean;
  include_header?: boolean;
  error?: string | null;
}

/** POST /api/projects/{pid}/exports body. */
export interface ExportRequest {
  format: string;
  title: string;
  artist: string;
  include_legend: boolean;
  include_header: boolean;
}

/* ------------------------------------------------------------------ *
 * Jobs
 * ------------------------------------------------------------------ */

export type JobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';

export type PipelineStage =
  | 'uploading'
  | 'preparing_audio'
  | 'separating'
  | 'awaiting_separation_approval'
  | 'analysing'
  | 'generating_notation'
  | 'ready_for_review'
  | 'exporting'
  | 'completed'
  | 'failed';

export interface Job {
  job_id: string;
  stage: PipelineStage;
  status: JobStatus;
  /** 0..1 */
  progress: number;
  message: string | null;
  error: string | null;
  result_ref: string | null;
}

/* ------------------------------------------------------------------ *
 * Project
 * ------------------------------------------------------------------ */

export interface ExportSummary {
  export_id: string;
  format: string;
  created_at: string;
  status: string;
}

export interface Project {
  project_id: string;
  title: string;
  artist: string;
  created_at: string;
  updated_at: string;
  stage: PipelineStage;
  audio: AudioMeta | null;
  parameters: MusicalParameters;
  separation_attempts: SeparationAttempt[];
  approved_separation_id: string | null;
  transcriptions: Transcription[];
  active_transcription_id: string | null;
  score: ScoreDocument | null;
  exports: ExportSummary[];
  revision_count: number;
}

export interface ProjectSummary {
  project_id: string;
  title: string;
  artist: string;
  created_at: string;
  updated_at: string;
  stage: string;
}

/** POST /api/projects body. */
export interface ProjectCreate {
  title: string;
  artist: string;
}

/** PATCH /api/projects/{pid} body. */
export interface ProjectUpdate {
  title?: string;
  artist?: string;
}

/* ------------------------------------------------------------------ *
 * System capabilities
 * ------------------------------------------------------------------ */

export interface Capabilities {
  app_version: string;
  separators: { id: string; label: string; installed: boolean }[];
  transcribers: {
    id: string;
    label: string;
    installed: boolean;
    classes: number;
  }[];
  notation_profiles: { id: string; label: string }[];
  pdf_engine: { id: string; available: boolean; fallback: string };
  limits: {
    max_upload_mb: number;
    max_duration_minutes: number;
    supported_formats: string[];
  };
}

/** Error body shared by every endpoint. */
export interface ApiErrorBody {
  detail: string;
  code: string;
}
