"""Central data model (Blueprint §15).

The single source of truth for drum events, transcription results and the score.

Hard rules encoded here:
  * `timestamp_seconds` is the original audio timing and is never altered by quantisation.
  * `notation_position` is a separate, derived field used only for engraving.
  * The AI's original values are preserved on edit so nothing is ever destroyed.
"""
from __future__ import annotations

import time
import uuid
from datetime import datetime, timezone
from enum import Enum
from typing import Any, Literal

from pydantic import BaseModel, Field


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:12]}"


# --------------------------------------------------------------------------------------
# Enumerations
# --------------------------------------------------------------------------------------

class Instrument(str, Enum):
    KICK = "kick"
    SNARE = "snare"
    HIHAT_CLOSED = "hihat_closed"
    HIHAT_OPEN = "hihat_open"
    HIHAT_PEDAL = "hihat_pedal"
    TOM_HIGH = "tom_high"
    TOM_MID = "tom_mid"
    TOM_FLOOR = "tom_floor"
    CRASH = "crash"
    RIDE = "ride"
    RIDE_BELL = "ride_bell"
    SPLASH = "splash"
    CHINA = "china"
    RIMSHOT = "rimshot"
    CROSS_STICK = "cross_stick"
    UNKNOWN = "unknown"


# ADTOF base classes (Zehren et al.) mapped to MIDI pitches shipped with the model.
ADTOF_BASE_PITCHES: dict[int, Instrument] = {
    35: Instrument.KICK,
    38: Instrument.SNARE,
    47: Instrument.TOM_MID,     # "toms" family
    42: Instrument.HIHAT_CLOSED,  # "hi-hat" family
    49: Instrument.CRASH,       # "cymbals" family
}


class ReviewStatus(str, Enum):
    AUTO = "auto"
    CONFIRMED = "confirmed"
    EDITED = "edited"
    NEEDS_REVIEW = "needs_review"


class EventSource(str, Enum):
    AI = "ai"
    HUMAN = "human"


class ApprovalStatus(str, Enum):
    PENDING = "pending"
    APPROVED = "approved"
    REJECTED = "rejected"


class SeparationStatus(str, Enum):
    QUEUED = "queued"
    RUNNING = "running"
    AWAITING_APPROVAL = "awaiting_approval"
    APPROVED = "approved"
    REJECTED = "rejected"
    FAILED = "failed"


class JobStatus(str, Enum):
    QUEUED = "queued"
    RUNNING = "running"
    SUCCEEDED = "succeeded"
    FAILED = "failed"
    CANCELLED = "cancelled"


class Stage(str, Enum):
    UPLOADING = "uploading"
    PREPARING_AUDIO = "preparing_audio"
    SEPARATING = "separating"
    AWAITING_SEPARATION_APPROVAL = "awaiting_separation_approval"
    ANALYSING = "analysing"
    GENERATING_NOTATION = "generating_notation"
    READY_FOR_REVIEW = "ready_for_review"
    EXPORTING = "exporting"
    COMPLETED = "completed"
    FAILED = "failed"


class TimeSignature(BaseModel):
    numerator: int = 4
    denominator: int = 4

    @property
    def bar_length_quarters(self) -> float:
        return self.numerator * (4.0 / self.denominator)

    def __str__(self) -> str:  # pragma: no cover - convenience
        return f"{self.numerator}/{self.denominator}"


# --------------------------------------------------------------------------------------
# Drum events
# --------------------------------------------------------------------------------------

class DrumEvent(BaseModel):
    """One detected (or manually added) drum hit. Blueprint §15."""
    event_id: str = Field(default_factory=lambda: new_id("ev"))
    timestamp_seconds: float
    instrument_type: Instrument = Instrument.UNKNOWN
    confidence: float = 0.0
    velocity_estimate: int = 100
    beat_position: float | None = None
    subdivision: str | None = None
    measure_number: int | None = None
    notation_position: float | None = None
    accent: bool = False
    review_status: ReviewStatus = ReviewStatus.AUTO
    source: EventSource = EventSource.AI
    timing_deviation_ms: float | None = None
    ai_original: dict[str, Any] | None = None

    def snapshot_original(self) -> None:
        """Freeze the AI's output the first time a human edits this event."""
        if self.ai_original is None:
            self.ai_original = {
                "timestamp_seconds": self.timestamp_seconds,
                "instrument_type": self.instrument_type.value,
                "confidence": self.confidence,
                "velocity_estimate": self.velocity_estimate,
                "beat_position": self.beat_position,
                "subdivision": self.subdivision,
                "measure_number": self.measure_number,
                "notation_position": self.notation_position,
                "accent": self.accent,
                "review_status": self.review_status.value,
                "source": self.source.value,
            }

    @property
    def is_human(self) -> bool:
        return self.source == EventSource.HUMAN


# --------------------------------------------------------------------------------------
# Notation
# --------------------------------------------------------------------------------------

class BeamInfo(BaseModel):
    level1: Literal["begin", "continue", "end"] | None = None
    level2: Literal["begin", "continue", "end"] | None = None


class NotationItem(BaseModel):
    """A single engraved symbol. Produced by the notation engine, consumed by every renderer."""
    kind: Literal["note", "rest", "tied_note"] = "note"
    event_id: str | None = None
    instrument: Instrument | None = None
    staff_position: str
    notehead: str = "normal"
    stem: str = "up"
    start_quarters: float
    duration_quarters: float
    type: Literal["whole", "half", "quarter", "eighth", "16th", "32nd"]
    dots: int = 0
    beam: BeamInfo = Field(default_factory=BeamInfo)
    tie_forward: bool = False
    accent: bool = False
    confidence: float = 1.0
    review_status: ReviewStatus = ReviewStatus.AUTO
    source: EventSource = EventSource.AI
    timestamp_seconds: float | None = None
    velocity: int = 100


class ScoreMeasure(BaseModel):
    number: int
    start_seconds: float
    is_pickup: bool = False
    uncertain: bool = False
    voices: dict[str, list[NotationItem]] = Field(default_factory=lambda: {"up": [], "down": []})


class LegendEntry(BaseModel):
    instrument: Instrument
    label: str
    notehead: str
    staff_position: str
    stem: str
    confidence_policy: str


class ScoreDocument(BaseModel):
    title: str = ""
    artist: str = ""
    tempo_bpm: float
    time_signature: TimeSignature
    notation_profile_id: str
    quantise_grid: str = "1/16"
    legend: list[LegendEntry] = Field(default_factory=list)
    measures: list[ScoreMeasure] = Field(default_factory=list)
    statistics: dict[str, int] = Field(default_factory=dict)


# --------------------------------------------------------------------------------------
# Musical parameters
# --------------------------------------------------------------------------------------

class TempoCandidate(BaseModel):
    bpm: float
    confidence: float
    interpretation: Literal["as-notated", "half-time", "double-time"] = "as-notated"


class MeterCandidate(BaseModel):
    time_signature: TimeSignature
    confidence: float


class MusicalParameters(BaseModel):
    bpm_mode: Literal["manual", "auto"] = "auto"
    bpm: float | None = None
    time_signature_mode: Literal["manual", "auto"] = "auto"
    time_signature: TimeSignature | None = None
    detected_bpm: float | None = None
    bpm_candidates: list[TempoCandidate] = Field(default_factory=list)
    detected_time_signature: TimeSignature | None = None
    meter_candidates: list[MeterCandidate] = Field(default_factory=list)
    discrepancy_warning: str | None = None

    @property
    def effective_bpm(self) -> float | None:
        """The user's value always wins (Blueprint §4.C)."""
        return self.bpm if self.bpm_mode == "manual" and self.bpm else self.detected_bpm

    @property
    def effective_time_signature(self) -> TimeSignature | None:
        if self.time_signature_mode == "manual" and self.time_signature:
            return self.time_signature
        return self.detected_time_signature


# --------------------------------------------------------------------------------------
# Processing artefacts
# --------------------------------------------------------------------------------------

class Approval(BaseModel):
    status: ApprovalStatus = ApprovalStatus.PENDING
    approved_at: str | None = None
    checklist: dict[str, bool] = Field(default_factory=dict)
    notes: str = ""
    reviewer: str = "human"


class SeparationAttempt(BaseModel):
    attempt_id: str = Field(default_factory=lambda: new_id("sep"))
    model_name: str
    model_version: str
    parameters: dict[str, Any] = Field(default_factory=dict)
    status: SeparationStatus = SeparationStatus.QUEUED
    created_at: str = Field(default_factory=_now)
    processing_seconds: float | None = None
    stem_duration_seconds: float | None = None
    stem_filename: str | None = None
    stem_url: str | None = None
    approval: Approval = Field(default_factory=Approval)
    error: str | None = None


class Transcription(BaseModel):
    transcription_id: str = Field(default_factory=lambda: new_id("tr"))
    separation_attempt_id: str
    transcriber_id: str
    transcriber_version: str = ""
    status: JobStatus = JobStatus.QUEUED
    created_at: str = Field(default_factory=_now)
    event_count: int = 0
    needs_review_count: int = 0
    parameters_used: dict[str, Any] = Field(default_factory=dict)
    accuracy_notes: str = ""
    error: str | None = None


class ScoreRevision(BaseModel):
    revision_id: str = Field(default_factory=lambda: new_id("rev"))
    label: str = ""
    created_at: str = Field(default_factory=_now)
    kind: Literal["ai_original", "human_edit", "snapshot"] = "snapshot"
    event_count: int = 0
    note: str = ""


class ExportRecord(BaseModel):
    export_id: str = Field(default_factory=lambda: new_id("exp"))
    format: Literal["pdf"] = "pdf"
    created_at: str = Field(default_factory=_now)
    status: JobStatus = JobStatus.QUEUED
    filename: str | None = None
    engine: str = "musescore"
    title: str = ""
    artist: str = ""
    error: str | None = None


class AudioMeta(BaseModel):
    filename: str
    format: str
    size_bytes: int
    duration_seconds: float
    sample_rate: int
    channels: int
    uploaded_at: str = Field(default_factory=_now)
    storage_name: str | None = None


class Project(BaseModel):
    project_id: str = Field(default_factory=lambda: new_id("p"))
    title: str = "Untitled"
    artist: str = ""
    created_at: str = Field(default_factory=_now)
    updated_at: str = Field(default_factory=_now)
    stage: Stage = Stage.UPLOADING
    audio: AudioMeta | None = None
    parameters: MusicalParameters = Field(default_factory=MusicalParameters)
    separation_attempts: list[SeparationAttempt] = Field(default_factory=list)
    approved_separation_id: str | None = None
    transcriptions: list[Transcription] = Field(default_factory=list)
    active_transcription_id: str | None = None
    score_settings: dict[str, Any] = Field(
        default_factory=lambda: {"quantise_grid": "1/16", "notation_profile_id": "chankarts-standard-v1",
                                 "show_confidence": True}
    )
    revisions: list[ScoreRevision] = Field(default_factory=list)
    exports: list[ExportRecord] = Field(default_factory=list)

    # runtime-only, not persisted as part of the project document
    events: list[DrumEvent] = Field(default_factory=list)

    def touch(self) -> None:
        self.updated_at = _now()

    def separation(self, attempt_id: str) -> SeparationAttempt | None:
        return next((a for a in self.separation_attempts if a.attempt_id == attempt_id), None)

    @property
    def approved_separation(self) -> SeparationAttempt | None:
        return self.separation(self.approved_separation_id) if self.approved_separation_id else None

    @property
    def active_transcription(self) -> Transcription | None:
        return next((t for t in self.transcriptions if t.transcription_id == self.active_transcription_id), None)


class Job(BaseModel):
    job_id: str = Field(default_factory=lambda: new_id("job"))
    project_id: str
    kind: str
    stage: Stage = Stage.PREPARING_AUDIO
    status: JobStatus = JobStatus.QUEUED
    progress: float = 0.0
    message: str = ""
    error: str | None = None
    result_ref: str | None = None
    created_at: float = Field(default_factory=time.time)
    updated_at: float = Field(default_factory=time.time)
