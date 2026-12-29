"""HTTP API — implements docs/API_CONTRACT.md exactly."""
from __future__ import annotations

import shutil
from pathlib import Path
from typing import Any

from fastapi import APIRouter, File, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, PlainTextResponse, Response

from ..config import settings
from ..core.jobs import jobs
from ..core.models import (
    ApprovalStatus,
    DrumEvent,
    EventSource,
    ExportRecord,
    Instrument,
    JobStatus,
    MusicalParameters,
    Project,
    ReviewStatus,
    ScoreRevision,
    SeparationAttempt,
    SeparationStatus,
    Stage,
    TimeSignature,
)
from ..core.notation_profile import PROFILES, get_profile
from ..core.storage import store
from ..services import pipeline
from ..services.audio_ingestion import AudioValidationError, compute_peaks, validate_upload
from ..services.drum_transcription import REGISTRY as TRANSCRIBERS
from ..services.pdf_export import available_engines
from ..services.source_separation import REGISTRY as SEPARATORS

router = APIRouter(prefix="/api")


# --------------------------------------------------------------------------------------
# helpers
# --------------------------------------------------------------------------------------

def _project(pid: str) -> Project:
    try:
        return store.load(pid)
    except KeyError:
        raise HTTPException(status_code=404, detail=f"Project '{pid}' was not found.",
                            headers={}) from None


def _err(status: int, detail: str, code: str) -> HTTPException:
    return HTTPException(status_code=status, detail=detail, headers={"X-Error-Code": code})


def _dump(model: Any) -> Any:
    return model.model_dump(mode="json") if hasattr(model, "model_dump") else model


def _stream_file(path: Path, request: Request, media_type: str = "audio/wav") -> Response:
    """Range-capable file streaming so players can seek."""
    file_size = path.stat().st_size
    range_header = request.headers.get("range")
    if not range_header:
        return FileResponse(path, media_type=media_type,
                           headers={"Accept-Ranges": "bytes",
                                    "Content-Length": str(file_size)})
    try:
        units, rng = range_header.split("=")
        start_s, end_s = rng.split("-")
        start = int(start_s) if start_s else 0
        end = int(end_s) if end_s else file_size - 1
    except ValueError:
        start, end = 0, file_size - 1
    end = min(end, file_size - 1)
    if start > end or start >= file_size:
        raise HTTPException(status_code=416, detail="Requested range is not satisfiable")
    with path.open("rb") as fh:
        fh.seek(start)
        data = fh.read(end - start + 1)
    return Response(content=data, status_code=206, media_type=media_type,
                    headers={"Content-Range": f"bytes {start}-{end}/{file_size}",
                             "Accept-Ranges": "bytes",
                             "Content-Length": str(len(data))})


# --------------------------------------------------------------------------------------
# System
# --------------------------------------------------------------------------------------

@router.get("/system/capabilities")
def capabilities() -> dict:
    engines = available_engines()
    return {
        "app_version": settings.app_version,
        "separators": [
            {"id": sid, "label": sep.label, "installed": True}
            for sid, sep in SEPARATORS.items()
        ],
        "transcribers": [
            {"id": tid, "label": t.label, "installed": True, "classes": t.classes}
            for tid, t in TRANSCRIBERS.items()
        ],
        "notation_profiles": [{"id": p.id, "label": p.label} for p in PROFILES.values()],
        "pdf_engine": engines,
        "limits": {
            "max_upload_mb": settings.max_upload_mb,
            "max_duration_minutes": settings.max_duration_minutes,
            "supported_formats": settings.supported_formats,
        },
    }


# --------------------------------------------------------------------------------------
# Projects
# --------------------------------------------------------------------------------------

@router.post("/projects", status_code=201)
def create_project(body: dict) -> dict:
    project = Project(title=body.get("title") or "Untitled", artist=body.get("artist") or "")
    store.create(project)
    return _dump(project)


@router.get("/projects")
def list_projects() -> list[dict]:
    out = []
    for p in store.list_projects():
        out.append({
            "project_id": p.project_id, "title": p.title, "artist": p.artist,
            "created_at": p.created_at, "updated_at": p.updated_at, "stage": p.stage.value,
            "has_audio": p.audio is not None,
            "has_score": bool(p.events),
            "event_count": len(p.events),
        })
    return out


@router.get("/projects/{pid}")
def get_project(pid: str) -> dict:
    p = _project(pid)
    data = _dump(p)
    data.pop("events", None)          # events live behind /events
    data["score"] = _dump(pipeline.current_score(p)) if p.events else None
    data["revision_count"] = len(p.revisions)
    data["approved_separation_id"] = p.approved_separation_id
    return data


@router.patch("/projects/{pid}")
def update_project(pid: str, body: dict) -> dict:
    p = _project(pid)
    if "title" in body:
        p.title = body["title"] or p.title
    if "artist" in body:
        p.artist = body["artist"] or ""
    store.save(p)
    return _dump(p)


@router.delete("/projects/{pid}")
def delete_project(pid: str) -> dict:
    if not store.delete(pid):
        raise HTTPException(status_code=404, detail=f"Project '{pid}' was not found.")
    return {"deleted": True, "project_id": pid}


# --------------------------------------------------------------------------------------
# Audio
# --------------------------------------------------------------------------------------

@router.post("/projects/{pid}/audio", status_code=201)
async def upload_audio(pid: str, file: UploadFile = File(...)) -> dict:
    p = _project(pid)
    store.ensure_dirs(pid)
    dest_dir = store.original_dir(pid)
    safe_name = Path(file.filename or "audio").name
    dest = dest_dir / safe_name

    with dest.open("wb") as out:
        shutil.copyfileobj(file.file, out)

    try:
        meta = validate_upload(dest, safe_name)
    except AudioValidationError as exc:
        dest.unlink(missing_ok=True)
        raise _err(exc.status_code, str(exc), exc.code) from exc

    audio = {
        "filename": safe_name,
        "format": meta["format"],
        "size_bytes": meta["size_bytes"],
        "duration_seconds": round(meta["duration_seconds"], 3),
        "sample_rate": meta["sample_rate"],
        "channels": meta["channels"],
        "storage_name": safe_name,
    }
    from ..core.models import AudioMeta
    p.audio = AudioMeta(**audio)
    p.stage = Stage.PREPARING_AUDIO
    store.save(p)
    return audio


@router.get("/projects/{pid}/audio")
def get_audio_meta(pid: str) -> dict:
    p = _project(pid)
    if p.audio is None:
        raise HTTPException(status_code=404, detail="No audio has been uploaded to this project.")
    return _dump(p.audio)


@router.get("/projects/{pid}/audio/stream")
def stream_audio(pid: str, request: Request) -> Response:
    p = _project(pid)
    if p.audio is None:
        raise HTTPException(status_code=404, detail="No audio has been uploaded to this project.")
    path = store.original_dir(pid) / (p.audio.storage_name or p.audio.filename)
    if not path.exists():
        raise HTTPException(status_code=404, detail="The audio file is missing from storage.")
    return _stream_file(path, request, media_type="audio/mpeg")


@router.get("/projects/{pid}/audio/peaks")
def audio_peaks(pid: str, resolution: int = 1200) -> dict:
    p = _project(pid)
    if p.audio is None:
        raise HTTPException(status_code=404, detail="No audio has been uploaded to this project.")
    cache = store.work_dir(pid) / "peaks.json"
    import json
    if cache.exists():
        try:
            cached = json.loads(cache.read_text())
            if cached.get("resolution") == resolution:
                return cached
        except Exception:
            pass
    path = store.original_dir(pid) / (p.audio.storage_name or p.audio.filename)
    peaks = compute_peaks(path, resolution=resolution)
    payload = {"peaks": peaks, "duration": p.audio.duration_seconds,
               "channels": p.audio.channels, "resolution": resolution}
    store.ensure_dirs(pid)
    cache.write_text(json.dumps(payload), encoding="utf-8")
    return payload


@router.delete("/projects/{pid}/audio")
def delete_audio(pid: str) -> dict:
    p = _project(pid)
    if p.audio:
        path = store.original_dir(pid) / (p.audio.storage_name or p.audio.filename)
        path.unlink(missing_ok=True)
        p.audio = None
        store.save(p)
    return {"deleted": True}


# --------------------------------------------------------------------------------------
# Musical parameters
# --------------------------------------------------------------------------------------

@router.get("/projects/{pid}/parameters")
def get_parameters(pid: str) -> dict:
    return _dump(_project(pid).parameters)


@router.put("/projects/{pid}/parameters")
def put_parameters(pid: str, body: dict) -> dict:
    p = _project(pid)
    params = MusicalParameters.model_validate({**p.parameters.model_dump(), **body})
    params = pipeline.annotate_discrepancy(params)
    p.parameters = params
    store.save(p)
    return _dump(p.parameters)


@router.post("/projects/{pid}/parameters/estimate")
def estimate(pid: str) -> dict:
    p = _project(pid)
    if p.audio is None:
        raise HTTPException(status_code=404, detail="Upload audio before estimating musical parameters.")
    path = store.original_dir(pid) / (p.audio.storage_name or p.audio.filename)
    p = pipeline.estimate_parameters(p, path)
    store.save(p)
    return _dump(p.parameters)


# --------------------------------------------------------------------------------------
# Separation
# --------------------------------------------------------------------------------------

@router.post("/projects/{pid}/separations", status_code=201)
def start_separation(pid: str, body: dict) -> dict:
    p = _project(pid)
    if p.audio is None:
        raise _err(409, "Upload a recording before starting drum separation.", "NO_AUDIO")

    model = body.get("separator_id") or settings.separation_default_model
    if model not in SEPARATORS:
        raise _err(400, f"Unknown separation model '{model}'.", "UNKNOWN_MODEL")

    attempt = SeparationAttempt(model_name=model,
                                model_version=SEPARATORS[model].version,
                                parameters=body.get("params") or {},
                                status=SeparationStatus.QUEUED,
                                stem_url=f"/api/projects/{pid}/separations/{{id}}/audio")
    p.separation_attempts.insert(0, attempt)
    p.stage = Stage.SEPARATING
    store.save(p)

    handle = jobs.create(pid, kind="separation", stage=Stage.SEPARATING)
    jobs.submit(handle, lambda h: pipeline.run_separation(pid, attempt.attempt_id,
                                                          body.get("params") or {}, h))
    data = _dump(attempt)
    data["job_id"] = handle.job_id
    return data


@router.get("/projects/{pid}/separations")
def list_separations(pid: str) -> list[dict]:
    p = _project(pid)
    return [_dump(a) for a in p.separation_attempts]


@router.get("/projects/{pid}/separations/{sid}")
def get_separation(pid: str, sid: str) -> dict:
    p = _project(pid)
    attempt = p.separation(sid)
    if attempt is None:
        raise HTTPException(status_code=404, detail=f"Separation attempt '{sid}' was not found.")
    return _dump(attempt)


@router.get("/projects/{pid}/separations/{sid}/audio")
def stream_stem(pid: str, sid: str, request: Request) -> Response:
    p = _project(pid)
    attempt = p.separation(sid)
    if attempt is None:
        raise HTTPException(status_code=404, detail=f"Separation attempt '{sid}' was not found.")
    path = store.stems_dir(pid) / (attempt.stem_filename or f"{sid}.wav")
    if not path.exists():
        raise HTTPException(status_code=404, detail="The separated drum stem is not available yet.")
    return _stream_file(path, request, media_type="audio/wav")


@router.post("/projects/{pid}/separations/{sid}/approve")
def approve_separation(pid: str, sid: str, body: dict) -> dict:
    p = _project(pid)
    if p.separation(sid) is None:
        raise HTTPException(status_code=404, detail=f"Separation attempt '{sid}' was not found.")
    approved = bool(body.get("approved"))
    p = pipeline.approve_separation(pid, sid, approved, body.get("checklist") or {},
                                    body.get("notes") or "")
    return _dump(p.separation(sid))


# --------------------------------------------------------------------------------------
# Transcription (gated)
# --------------------------------------------------------------------------------------

@router.post("/projects/{pid}/transcriptions", status_code=201)
def start_transcription(pid: str, body: dict) -> dict:
    p = _project(pid)
    sid = body.get("separation_attempt_id")
    attempt = p.separation(sid) if sid else None
    if attempt is None:
        raise _err(404, "The referenced drum separation does not exist.", "SEPARATION_NOT_FOUND")

    # ---- GATE: enforced at request time AND in the service layer -----------------
    if attempt.approval.status != ApprovalStatus.APPROVED or p.approved_separation_id != sid:
        raise _err(403,
                   "This drum separation has not been approved by a human reviewer yet.",
                   "SEPARATION_NOT_APPROVED")
    # -----------------------------------------------------------------------------

    transcriber_id = body.get("transcriber_id") or settings.transcription_default_model
    if transcriber_id not in TRANSCRIBERS:
        raise _err(400, f"Unknown transcriber '{transcriber_id}'.", "UNKNOWN_MODEL")

    handle = jobs.create(pid, kind="transcription", stage=Stage.ANALYSING)
    jobs.submit(handle, lambda h: pipeline.run_transcription(pid, sid, transcriber_id, h))
    return {"job_id": handle.job_id, "separation_attempt_id": sid,
            "transcriber_id": transcriber_id, "status": "queued"}


@router.get("/projects/{pid}/transcriptions")
def list_transcriptions(pid: str) -> list[dict]:
    return [_dump(t) for t in _project(pid).transcriptions]


@router.get("/projects/{pid}/transcriptions/{tid}")
def get_transcription(pid: str, tid: str) -> dict:
    t = next((x for x in _project(pid).transcriptions if x.transcription_id == tid), None)
    if t is None:
        raise HTTPException(status_code=404, detail=f"Transcription '{tid}' was not found.")
    return _dump(t)


# --------------------------------------------------------------------------------------
# Events
# --------------------------------------------------------------------------------------

def _alignment(p: Project) -> tuple[float, TimeSignature, float]:
    align = p.score_settings.get("alignment", {})
    bpm = float(align.get("bpm") or p.parameters.effective_bpm or 120.0)
    tsd = align.get("time_signature") or {}
    ts = TimeSignature(numerator=int(tsd.get("numerator", 4)),
                       denominator=int(tsd.get("denominator", 4)))
    phase = float(align.get("phase_offset_seconds", 0.0))
    return bpm, ts, phase


def _realign(p: Project, ev: DrumEvent) -> None:
    bpm, ts, phase = _alignment(p)
    from ..services import beat_alignment
    beat_alignment.align_events([ev], bpm, ts, phase,
                                grid=p.score_settings.get("quantise_grid", "1/16"))


@router.get("/projects/{pid}/events")
def list_events(pid: str) -> list[dict]:
    return [_dump(e) for e in _project(pid).events]


@router.patch("/projects/{pid}/events/{eid}")
def patch_event(pid: str, eid: str, body: dict) -> dict:
    p = _project(pid)
    ev = next((e for e in p.events if e.event_id == eid), None)
    if ev is None:
        raise HTTPException(status_code=404, detail=f"Event '{eid}' was not found.")

    ev.snapshot_original()
    if "instrument_type" in body:
        try:
            ev.instrument_type = Instrument(body["instrument_type"])
        except ValueError:
            raise _err(400, f"Unknown instrument '{body['instrument_type']}'.", "INVALID_INSTRUMENT")
    if "accent" in body:
        ev.accent = bool(body["accent"])
    if "timestamp_seconds" in body and body["timestamp_seconds"] is not None:
        ev.timestamp_seconds = float(body["timestamp_seconds"])
        _realign(p, ev)
    if "notation_position" in body and body["notation_position"] is not None:
        bpm, ts, phase = _alignment(p)
        ev.notation_position = float(body["notation_position"])
        bar_len = ts.bar_length_quarters
        measure = ev.measure_number or 1
        ev.timestamp_seconds = phase + ((measure - 1) * bar_len + ev.notation_position) * 60.0 / bpm
    if "review_status" in body:
        ev.review_status = ReviewStatus(body["review_status"])
    ev.source = EventSource.HUMAN
    if "review_status" not in body:
        ev.review_status = ReviewStatus.EDITED

    p.revisions.insert(0, ScoreRevision(kind="human_edit", label="Human correction",
                                        note=f"Edited {eid}"))
    store.save(p)
    return _dump(ev)


@router.post("/projects/{pid}/events", status_code=201)
def add_event(pid: str, body: dict) -> dict:
    p = _project(pid)
    if "timestamp_seconds" not in body and "notation_position" not in body:
        raise _err(400, "Provide timestamp_seconds or notation_position.", "INVALID_EVENT")
    try:
        instrument = Instrument(body.get("instrument_type", "unknown"))
    except ValueError:
        raise _err(400, "Unknown instrument.", "INVALID_INSTRUMENT")

    ev = DrumEvent(timestamp_seconds=float(body.get("timestamp_seconds", 0.0)),
                   instrument_type=instrument,
                   confidence=1.0,
                   velocity_estimate=int(body.get("velocity_estimate", 100)),
                   accent=bool(body.get("accent", False)),
                   review_status=ReviewStatus.EDITED,
                   source=EventSource.HUMAN)
    if body.get("notation_position") is not None:
        bpm, ts, phase = _alignment(p)
        measure = int(body.get("measure_number") or 1)
        ev.measure_number = measure
        ev.notation_position = float(body["notation_position"])
        ev.timestamp_seconds = phase + ((measure - 1) * ts.bar_length_quarters +
                                        ev.notation_position) * 60.0 / bpm
    _realign(p, ev)
    p.events.append(ev)
    p.events.sort(key=lambda e: e.timestamp_seconds)
    p.revisions.insert(0, ScoreRevision(kind="human_edit", label="Added a hit", note=ev.event_id))
    store.save(p)
    return _dump(ev)


@router.delete("/projects/{pid}/events/{eid}")
def delete_event(pid: str, eid: str) -> dict:
    p = _project(pid)
    before = len(p.events)
    p.events = [e for e in p.events if e.event_id != eid]
    if len(p.events) == before:
        raise HTTPException(status_code=404, detail=f"Event '{eid}' was not found.")
    p.revisions.insert(0, ScoreRevision(kind="human_edit", label="Removed a hit", note=eid))
    store.save(p)
    return {"deleted": True, "event_id": eid}


@router.post("/projects/{pid}/events/{eid}/revert")
def revert_event(pid: str, eid: str) -> dict:
    p = _project(pid)
    ev = next((e for e in p.events if e.event_id == eid), None)
    if ev is None:
        raise HTTPException(status_code=404, detail=f"Event '{eid}' was not found.")
    if not ev.ai_original:
        raise _err(409, "This event has no recorded AI original to revert to.", "NO_AI_ORIGINAL")
    orig = ev.ai_original
    ev.timestamp_seconds = float(orig["timestamp_seconds"])
    ev.instrument_type = Instrument(orig["instrument_type"])
    ev.confidence = float(orig["confidence"])
    ev.velocity_estimate = int(orig["velocity_estimate"])
    ev.accent = bool(orig["accent"])
    ev.source = EventSource.AI
    ev.review_status = ReviewStatus.NEEDS_REVIEW
    ev.ai_original = None
    _realign(p, ev)
    store.save(p)
    return _dump(ev)


@router.post("/projects/{pid}/events/review")
def bulk_review(pid: str, body: dict) -> dict:
    p = _project(pid)
    ids = set(body.get("event_ids") or [])
    status = ReviewStatus(body.get("review_status", "confirmed"))
    changed = 0
    for ev in p.events:
        if ev.event_id in ids:
            ev.review_status = status
            if status == ReviewStatus.CONFIRMED and ev.source == EventSource.AI:
                ev.source = EventSource.AI
            changed += 1
    store.save(p)
    return {"updated": changed, "review_status": status.value}


# --------------------------------------------------------------------------------------
# Score
# --------------------------------------------------------------------------------------

@router.get("/projects/{pid}/score")
def get_score(pid: str) -> dict:
    p = _project(pid)
    if not p.events:
        raise _err(404, "There is no transcription to display yet.", "NO_TRANSCRIPTION")
    return _dump(pipeline.current_score(p))


@router.put("/projects/{pid}/score/settings")
def put_score_settings(pid: str, body: dict) -> dict:
    p = _project(pid)
    settings_dict = dict(p.score_settings)
    for key in ("quantise_grid", "notation_profile_id", "show_confidence"):
        if key in body:
            settings_dict[key] = body[key]
    p.score_settings = settings_dict
    # Realignment uses the (possibly new) grid.
    if p.events:
        bpm, ts, phase = _alignment(p)
        from ..services import beat_alignment
        beat_alignment.align_events(p.events, bpm, ts, phase,
                                    grid=settings_dict.get("quantise_grid", "1/16"))
    store.save(p)
    return settings_dict


@router.get("/projects/{pid}/score/revisions")
def list_revisions(pid: str) -> list[dict]:
    return [_dump(r) for r in _project(pid).revisions]


@router.post("/projects/{pid}/score/revisions", status_code=201)
def snapshot_revision(pid: str, body: dict) -> dict:
    p = _project(pid)
    rev = ScoreRevision(kind="snapshot", label=body.get("label") or "Snapshot",
                        event_count=len(p.events), note=body.get("note") or "")
    p.revisions.insert(0, rev)
    store.save(p)
    return _dump(rev)


@router.get("/projects/{pid}/score/musicxml")
def get_musicxml(pid: str) -> PlainTextResponse:
    p = _project(pid)
    if not p.events:
        raise _err(404, "There is no transcription to export yet.", "NO_TRANSCRIPTION")
    return PlainTextResponse(pipeline.score_musicxml(p), media_type="application/vnd.recordare.musicxml+xml")


# --------------------------------------------------------------------------------------
# Export
# --------------------------------------------------------------------------------------

@router.post("/projects/{pid}/exports", status_code=201)
def start_export(pid: str, body: dict) -> dict:
    p = _project(pid)
    if not p.events:
        raise _err(409, "Review the transcription before exporting a PDF.", "NO_TRANSCRIPTION")

    record = ExportRecord(format="pdf", status=JobStatus.QUEUED,
                          title=body.get("title") or p.title,
                          artist=body.get("artist") or p.artist)
    p.exports.insert(0, record)
    store.save(p)

    handle = jobs.create(pid, kind="export", stage=Stage.EXPORTING)
    jobs.submit(handle, lambda h: pipeline.run_export(
        pid, record.export_id, h,
        include_legend=bool(body.get("include_legend", True)),
        include_header=bool(body.get("include_header", True))))
    data = _dump(record)
    data["job_id"] = handle.job_id
    return data


@router.get("/projects/{pid}/exports")
def list_exports(pid: str) -> list[dict]:
    return [_dump(x) for x in _project(pid).exports]


@router.get("/projects/{pid}/exports/{xid}/download")
def download_export(pid: str, xid: str) -> FileResponse:
    p = _project(pid)
    record = next((x for x in p.exports if x.export_id == xid), None)
    if record is None:
        raise HTTPException(status_code=404, detail=f"Export '{xid}' was not found.")
    path = store.exports_dir(pid) / (record.filename or f"{xid}.pdf")
    if not path.exists():
        raise _err(409, "This export is not ready yet.", "EXPORT_NOT_READY")
    filename = f"{(record.title or 'chankarts-drums').replace(' ', '_')}.pdf"
    return FileResponse(path, media_type="application/pdf",
                        headers={"Content-Disposition": f'attachment; filename="{filename}"'})


# --------------------------------------------------------------------------------------
# Jobs
# --------------------------------------------------------------------------------------

@router.get("/jobs/{jid}")
def get_job(jid: str) -> dict:
    job = jobs.get(jid)
    if job is None:
        raise HTTPException(status_code=404, detail=f"Job '{jid}' was not found.")
    return _dump(job)


@router.post("/jobs/{jid}/cancel")
def cancel_job(jid: str) -> dict:
    return {"cancelled": jobs.cancel(jid)}
