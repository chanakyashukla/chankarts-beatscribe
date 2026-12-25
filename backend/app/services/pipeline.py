"""Pipeline orchestration.

Runs the processing stages in order and enforces the workflow invariants:

    Upload -> Parameters -> Separate -> HUMAN GATE 1 -> Transcribe -> Notate -> HUMAN GATE 2 -> Export

The approval gate lives HERE (service layer), not in the UI: transcription refuses to run on a
separation attempt that a human has not approved (Blueprint §6: "A disabled button alone is not
sufficient security or workflow control").
"""
from __future__ import annotations

import time
from pathlib import Path

from ..config import settings
from ..core.jobs import JobHandle
from ..core.models import (
    ApprovalStatus,
    DrumEvent,
    EventSource,
    JobStatus,
    Project,
    ReviewStatus,
    ScoreRevision,
    SeparationAttempt,
    SeparationStatus,
    Stage,
    Transcription,
)
from ..core.storage import store
from . import audio_ingestion, beat_alignment, bpm_detection, event_classification, meter_estimation
from .drum_transcription import get_transcriber
from .musicxml_export import build_musicxml
from .notation_generation import build_score
from .pdf_export import export_pdf
from .source_separation import get_separator


class GateError(PermissionError):
    """The mandatory human approval gate refused the request."""

    code = "SEPARATION_NOT_APPROVED"


# --------------------------------------------------------------------------------------
# Stage: parameter estimation
# --------------------------------------------------------------------------------------

def annotate_discrepancy(p) -> "MusicalParameters":
    """Report (never silently apply) disagreement between AI estimates and user values.

    Blueprint §4.C: "Do not silently overwrite user-provided musical parameters." The user's value
    is used; this only tells them the two disagree.
    """
    warnings = []
    if p.bpm_mode == "manual" and p.bpm and p.detected_bpm:
        diff = abs(p.bpm - p.detected_bpm) / max(p.detected_bpm, 1e-6)
        if diff > 0.05:
            warnings.append(
                f"AI estimates {p.detected_bpm:.0f} BPM but you entered {p.bpm:.0f} BPM. "
                "Your value will be used."
            )
    if p.time_signature_mode == "manual" and p.time_signature and p.detected_time_signature:
        if (p.time_signature.numerator != p.detected_time_signature.numerator or
                p.time_signature.denominator != p.detected_time_signature.denominator):
            warnings.append(
                f"AI estimates {p.detected_time_signature} but you entered {p.time_signature}. "
                "Your value will be used."
            )
    p.discrepancy_warning = " ".join(warnings) if warnings else None
    return p


def estimate_parameters(project: Project, audio_path: Path) -> Project:
    y, sr = audio_ingestion.load_mono(audio_path, sr=22050)
    tempo = bpm_detection.estimate_tempo(y, sr)
    meters = meter_estimation.estimate_meter(y, sr, tempo.bpm)

    p = project.parameters
    p.detected_bpm = round(tempo.bpm, 2)
    p.bpm_candidates = tempo.candidates
    p.meter_candidates = meters
    p.detected_time_signature = meters[0].time_signature if meters else None

    annotate_discrepancy(p)
    return project


# --------------------------------------------------------------------------------------
# Stage: separation
# --------------------------------------------------------------------------------------

def run_separation(project_id: str, attempt_id: str, params: dict, handle: JobHandle) -> str:
    project = store.load(project_id)
    attempt = project.separation(attempt_id)
    if attempt is None:
        raise ValueError(f"Separation attempt {attempt_id} not found")
    if project.audio is None:
        raise ValueError("This project has no uploaded audio.")

    handle.progress(0.01, "Preparing audio…", Stage.PREPARING_AUDIO)
    project.stage = Stage.PREPARING_AUDIO
    store.save(project)

    original = store.original_dir(project_id) / (project.audio.storage_name or project.audio.filename)
    if not original.exists():
        raise FileNotFoundError("The original audio file is missing from storage.")

    work_wav = store.work_dir(project_id) / f"{attempt_id}_source.wav"
    audio_ingestion.decode_to_wav(original, work_wav)

    attempt.status = SeparationStatus.RUNNING
    project.stage = Stage.SEPARATING
    store.save(project)

    handle.progress(0.05, "Separating drums…", Stage.SEPARATING)
    started = time.time()
    separator = get_separator(attempt.model_name)

    def _progress(value: float, message: str) -> None:
        handle.progress(0.05 + 0.9 * value, message, Stage.SEPARATING)

    stem_path = store.stems_dir(project_id) / f"{attempt_id}.wav"
    try:
        result = separator.separate(work_wav, stem_path, params, progress=_progress)
    except Exception as exc:
        attempt.status = SeparationStatus.FAILED
        attempt.error = str(exc)
        project.stage = Stage.FAILED
        store.save(project)
        raise

    attempt.model_name = result.model_name
    attempt.model_version = result.model_version
    attempt.parameters = result.parameters
    attempt.processing_seconds = result.processing_seconds or round(time.time() - started, 2)
    attempt.stem_duration_seconds = result.duration_seconds
    attempt.stem_filename = stem_path.name
    attempt.stem_url = f"/api/projects/{project_id}/separations/{attempt_id}/audio"
    attempt.status = SeparationStatus.AWAITING_APPROVAL
    attempt.error = None

    # A new attempt invalidates any previous approval: the human must listen again.
    project.approved_separation_id = None
    project.stage = Stage.AWAITING_SEPARATION_APPROVAL
    store.save(project)

    handle.progress(1.0, "Drum separation ready for review", Stage.AWAITING_SEPARATION_APPROVAL)
    return attempt_id


def approve_separation(project_id: str, attempt_id: str, approved: bool,
                       checklist: dict | None, notes: str) -> Project:
    project = store.load(project_id)
    attempt = project.separation(attempt_id)
    if attempt is None:
        raise ValueError(f"Separation attempt {attempt_id} not found")

    attempt.approval.status = ApprovalStatus.APPROVED if approved else ApprovalStatus.REJECTED
    attempt.approval.approved_at = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    attempt.approval.checklist = checklist or {}
    attempt.approval.notes = notes or ""
    attempt.status = SeparationStatus.APPROVED if approved else SeparationStatus.REJECTED

    if approved:
        project.approved_separation_id = attempt_id
        project.stage = Stage.AWAITING_SEPARATION_APPROVAL
    else:
        if project.approved_separation_id == attempt_id:
            project.approved_separation_id = None
        project.stage = Stage.AWAITING_SEPARATION_APPROVAL
    store.save(project)
    return project


# --------------------------------------------------------------------------------------
# Stage: transcription  (HUMAN GATE 1 enforced here)
# --------------------------------------------------------------------------------------

def run_transcription(project_id: str, separation_attempt_id: str, transcriber_id: str,
                      handle: JobHandle) -> str:
    project = store.load(project_id)
    attempt = project.separation(separation_attempt_id)

    if attempt is None:
        raise ValueError(f"Separation attempt {separation_attempt_id} not found")

    # ---- THE GATE -------------------------------------------------------------
    if (attempt.approval.status != ApprovalStatus.APPROVED
            or project.approved_separation_id != separation_attempt_id):
        raise GateError(
            "This drum separation has not been approved by a human reviewer yet. "
            "Listen to the separated drum track and approve it before transcription."
        )
    # ---------------------------------------------------------------------------

    stem_path = store.stems_dir(project_id) / (attempt.stem_filename or f"{separation_attempt_id}.wav")
    if not stem_path.exists():
        raise FileNotFoundError("The separated drum stem is missing from storage.")

    handle.progress(0.05, "Analysing drum performance…", Stage.ANALYSING)
    project.stage = Stage.ANALYSING
    store.save(project)

    transcriber = get_transcriber(transcriber_id)
    try:
        result = transcriber.transcribe(stem_path, params={},
                                        progress=lambda v, m: handle.progress(0.05 + 0.6 * v, m,
                                                                             Stage.ANALYSING))
    except Exception as exc:
        rec = Transcription(separation_attempt_id=separation_attempt_id,
                            transcriber_id=transcriber_id, status=JobStatus.FAILED, error=str(exc))
        project.transcriptions.insert(0, rec)
        project.stage = Stage.FAILED
        store.save(project)
        raise

    handle.progress(0.7, "Refining instrument classification…", Stage.ANALYSING)
    y, sr = audio_ingestion.load_mono(stem_path, sr=22050)
    events = event_classification.refine_events(result.events, y, sr)

    # --- musical parameters ----------------------------------------------------
    if project.parameters.effective_bpm is None:
        estimate_parameters(project, stem_path)
        project = store.load(project_id)
    bpm = project.parameters.effective_bpm or 120.0
    ts = project.parameters.effective_time_signature
    if ts is None:
        from ..core.models import TimeSignature
        ts = TimeSignature(numerator=4, denominator=4)
        project.parameters.detected_time_signature = ts

    handle.progress(0.85, "Aligning hits to the musical grid…", Stage.GENERATING_NOTATION)
    phase = beat_alignment.estimate_grid_phase(
        [e.timestamp_seconds for e in events], bpm, ts.bar_length_quarters,
        weights=[max(0.05, e.velocity_estimate / 127.0) for e in events])
    # Never let a hit fall before bar 1: shift the phase back a bar at a time.
    if events:
        first = min(e.timestamp_seconds for e in events)
        while phase > first + 1e-6:
            phase -= ts.bar_length_quarters * 60.0 / bpm

    grid = project.score_settings.get("quantise_grid", settings.default_quantise_grid)
    events = beat_alignment.align_events(events, bpm, ts, phase, grid=grid)

    for ev in events:
        if ev.confidence < 0.6 and ev.review_status == ReviewStatus.AUTO:
            ev.review_status = ReviewStatus.NEEDS_REVIEW

    project.events = events
    rec = Transcription(
        separation_attempt_id=separation_attempt_id,
        transcriber_id=result.transcriber_id,
        transcriber_version=result.transcriber_version,
        status=JobStatus.SUCCEEDED,
        event_count=len(events),
        needs_review_count=sum(1 for e in events if e.review_status == ReviewStatus.NEEDS_REVIEW),
        parameters_used={**result.parameters, "bpm": bpm, "time_signature": str(ts),
                         "phase_offset_seconds": phase, "quantise_grid": grid},
        accuracy_notes=result.accuracy_notes,
    )
    project.transcriptions.insert(0, rec)
    project.active_transcription_id = rec.transcription_id
    project.score_settings["alignment"] = {
        "phase_offset_seconds": phase, "bpm": bpm,
        "time_signature": {"numerator": ts.numerator, "denominator": ts.denominator},
    }
    project.revisions.insert(0, ScoreRevision(kind="ai_original", event_count=len(events),
                                              label="AI transcription (original)",
                                              note="Immutable AI output"))
    project.stage = Stage.READY_FOR_REVIEW
    store.save(project)

    handle.progress(1.0, "Transcription ready for review", Stage.READY_FOR_REVIEW)
    return rec.transcription_id


# --------------------------------------------------------------------------------------
# Score building (derived, cheap)
# --------------------------------------------------------------------------------------

def current_score(project: Project):
    params = project.parameters
    bpm = params.effective_bpm or 120.0
    ts = params.effective_time_signature
    if ts is None:
        from ..core.models import TimeSignature
        ts = TimeSignature(numerator=4, denominator=4)
    alignment = project.score_settings.get("alignment", {})
    phase = float(alignment.get("phase_offset_seconds", 0.0))
    grid = project.score_settings.get("quantise_grid", "1/16")
    profile_id = project.score_settings.get("notation_profile_id")

    return build_score(project.events, bpm=bpm, ts=ts, phase_offset_seconds=phase,
                       title=project.title, artist=project.artist, grid=grid,
                       profile_id=profile_id)


def score_musicxml(project: Project) -> str:
    return build_musicxml(current_score(project))


# --------------------------------------------------------------------------------------
# Stage: export
# --------------------------------------------------------------------------------------

def run_export(project_id: str, export_id: str, handle: JobHandle,
               include_legend: bool = True, include_header: bool = True) -> str:
    project = store.load(project_id)
    record = next((x for x in project.exports if x.export_id == export_id), None)
    if record is None:
        raise ValueError(f"Export {export_id} not found")
    if not project.events:
        raise ValueError("There is no transcription to export yet.")

    handle.progress(0.1, "Generating score…", Stage.EXPORTING)
    project.stage = Stage.EXPORTING
    store.save(project)

    score = current_score(project)
    out_path = store.exports_dir(project_id) / f"{export_id}.pdf"
    try:
        path, engine = export_pdf(score, out_path, include_legend=include_legend,
                                  include_header=include_header)
    except Exception as exc:
        record.status = JobStatus.FAILED
        record.error = str(exc)
        project.stage = Stage.READY_FOR_REVIEW
        store.save(project)
        raise

    record.status = JobStatus.SUCCEEDED
    record.filename = path.name
    record.engine = engine
    record.title = score.title
    record.artist = score.artist
    project.stage = Stage.COMPLETED
    store.save(project)

    handle.progress(1.0, "PDF ready", Stage.COMPLETED)
    return export_id
