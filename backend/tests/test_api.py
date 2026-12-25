"""API workflow tests.

Covers the complete user journey (Blueprint §17.E) and — most importantly — the **mandatory human
approval gate**: transcription must be refused for an unapproved separation, with HTTP 403, not
merely a disabled button.

Separation is stubbed here (the workflow test is about the *contract*). Real model integration is
covered by tests/test_integration.py.
"""
from __future__ import annotations

import shutil
import time

import pytest

from app.services.source_separation import SeparationResult


class StubSeparator:
    id = "htdemucs"
    label = "Stub separator"
    version = "0.0-test"

    def separate(self, audio_path, out_path, params=None, progress=None):
        if progress:
            progress(0.5, "stub")
        out_path.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(audio_path, out_path)
        return SeparationResult(stem_path=out_path, model_name="htdemucs", model_version="0.0-test",
                                parameters={"stub": True}, duration_seconds=8.0,
                                processing_seconds=0.01)


@pytest.fixture()
def stubbed_pipeline(monkeypatch):
    from app.services import pipeline

    monkeypatch.setattr(pipeline, "get_separator", lambda _sid=None: StubSeparator())


def wait_job(client, job_id: str, timeout: float = 180.0) -> dict:
    deadline = time.time() + timeout
    while time.time() < deadline:
        job = client.get(f"/api/jobs/{job_id}").json()
        if job["status"] in ("succeeded", "failed", "cancelled"):
            return job
        time.sleep(0.25)
    raise TimeoutError(f"job {job_id} did not finish")


def make_project_with_audio(client, drum_wav):
    pid = client.post("/api/projects", json={"title": "Test Song", "artist": "Tester"}).json()["project_id"]
    with open(drum_wav, "rb") as fh:
        resp = client.post(f"/api/projects/{pid}/audio",
                           files={"file": ("drum_loop.wav", fh, "audio/wav")})
    assert resp.status_code == 201, resp.text
    return pid


def test_capabilities(client):
    caps = client.get("/api/system/capabilities").json()
    assert caps["limits"]["supported_formats"] == ["mp3", "wav", "flac", "m4a"]
    assert any(s["id"] == "htdemucs" for s in caps["separators"])
    assert any(t["id"] == "adtof" for t in caps["transcribers"])
    assert caps["notation_profiles"][0]["id"] == "chankarts-standard-v1"


def test_upload_validation_rejects_bad_files(client, drum_wav, tmp_path):
    pid = client.post("/api/projects", json={"title": "Bad"}).json()["project_id"]
    bad = tmp_path / "notes.txt"
    bad.write_text("not audio")
    with open(bad, "rb") as fh:
        resp = client.post(f"/api/projects/{pid}/audio",
                           files={"file": ("notes.txt", fh, "text/plain")})
    assert resp.status_code == 400
    assert "Supported formats" in resp.json()["detail"]


def test_upload_and_metadata(client, drum_wav):
    pid = make_project_with_audio(client, drum_wav)
    meta = client.get(f"/api/projects/{pid}/audio").json()
    assert meta["filename"] == "drum_loop.wav"
    assert meta["duration_seconds"] == pytest.approx(10.2, abs=0.3)
    assert meta["channels"] == 2

    peaks = client.get(f"/api/projects/{pid}/audio/peaks?resolution=200").json()
    assert len(peaks["peaks"]) == 200

    stream = client.get(f"/api/projects/{pid}/audio/stream")
    assert stream.status_code == 200 and len(stream.content) > 1000

    ranged = client.get(f"/api/projects/{pid}/audio/stream", headers={"Range": "bytes=0-99"})
    assert ranged.status_code == 206 and len(ranged.content) == 100


def test_parameter_estimation_and_manual_override(client, drum_wav):
    pid = make_project_with_audio(client, drum_wav)

    est = client.post(f"/api/projects/{pid}/parameters/estimate").json()
    assert est["detected_bpm"] == pytest.approx(120.0, rel=0.08)
    assert est["bpm_candidates"], "half/double-time candidates must be offered"
    assert {c["interpretation"] for c in est["bpm_candidates"]} >= {"as-notated", "half-time", "double-time"}
    assert est["meter_candidates"][0]["time_signature"]["numerator"] == 4
    # The ambiguity is surfaced, not hidden: alternatives are reported with confidence.
    assert len(est["meter_candidates"]) >= 5

    # A user-supplied value must win and a discrepancy must be reported, not silently applied.
    put = client.put(f"/api/projects/{pid}/parameters",
                     json={"bpm_mode": "manual", "bpm": 96,
                           "time_signature_mode": "manual",
                           "time_signature": {"numerator": 3, "denominator": 4}}).json()
    assert put["bpm"] == 96
    assert put["discrepancy_warning"] and "96 BPM" in put["discrepancy_warning"]
    assert client.get(f"/api/projects/{pid}/parameters").json()["bpm"] == 96


def test_separation_attempt_is_recorded(client, drum_wav, stubbed_pipeline):
    pid = make_project_with_audio(client, drum_wav)
    resp = client.post(f"/api/projects/{pid}/separations",
                       json={"separator_id": "htdemucs", "params": {"shifts": 1}})
    assert resp.status_code == 201
    attempt = resp.json()
    job = wait_job(client, attempt["job_id"])
    assert job["status"] == "succeeded", job

    got = client.get(f"/api/projects/{pid}/separations/{attempt['attempt_id']}").json()
    assert got["status"] == "awaiting_approval"
    assert got["model_name"] == "htdemucs"
    assert got["approval"]["status"] == "pending"

    stem = client.get(f"/api/projects/{pid}/separations/{attempt['attempt_id']}/audio")
    assert stem.status_code == 200 and len(stem.content) > 1000


def test_transcription_is_refused_without_human_approval(client, drum_wav, stubbed_pipeline):
    """Blueprint §6: the gate must be enforced by the backend, not by a disabled button."""
    pid = make_project_with_audio(client, drum_wav)
    attempt = client.post(f"/api/projects/{pid}/separations", json={}).json()
    wait_job(client, attempt["job_id"])

    resp = client.post(f"/api/projects/{pid}/transcriptions",
                       json={"separation_attempt_id": attempt["attempt_id"]})
    assert resp.status_code == 403
    assert resp.json()["detail"].startswith("This drum separation has not been approved")

    # Rejecting must also leave the gate closed.
    client.post(f"/api/projects/{pid}/separations/{attempt['attempt_id']}/approve",
                json={"approved": False, "checklist": {"isolated": False}, "notes": "too much bleed"})
    resp = client.post(f"/api/projects/{pid}/transcriptions",
                       json={"separation_attempt_id": attempt["attempt_id"]})
    assert resp.status_code == 403

    # Approval by a *different* attempt must not open the gate either.
    attempt2 = client.post(f"/api/projects/{pid}/separations", json={}).json()
    wait_job(client, attempt2["job_id"])
    client.post(f"/api/projects/{pid}/separations/{attempt['attempt_id']}/approve",
                json={"approved": True, "checklist": {"isolated": True}})
    resp = client.post(f"/api/projects/{pid}/transcriptions",
                       json={"separation_attempt_id": attempt2["attempt_id"]})
    assert resp.status_code == 403, "only the approved attempt may be transcribed"


def test_full_workflow_to_pdf(client, drum_wav, stubbed_pipeline):
    pid = make_project_with_audio(client, drum_wav)

    client.put(f"/api/projects/{pid}/parameters",
               json={"bpm_mode": "manual", "bpm": 120, "time_signature_mode": "manual",
                     "time_signature": {"numerator": 4, "denominator": 4}})

    attempt = client.post(f"/api/projects/{pid}/separations", json={}).json()
    wait_job(client, attempt["job_id"])
    sid = attempt["attempt_id"]

    client.post(f"/api/projects/{pid}/separations/{sid}/approve",
               json={"approved": True,
                     "checklist": {"isolated": True, "no_leakage": True, "nothing_missing": True,
                                   "kick_snare_clear": True, "cymbals_clear": True, "suitable": True},
                     "notes": "sounds clean"})

    tr = client.post(f"/api/projects/{pid}/transcriptions",
                     json={"separation_attempt_id": sid, "transcriber_id": "adtof"})
    assert tr.status_code == 201, tr.text
    job = wait_job(client, tr.json()["job_id"])
    assert job["status"] == "succeeded", job

    events = client.get(f"/api/projects/{pid}/events").json()
    assert len(events) > 0
    assert all("timestamp_seconds" in e and "measure_number" in e for e in events)

    score = client.get(f"/api/projects/{pid}/score").json()
    assert score["tempo_bpm"] == 120
    assert score["time_signature"] == {"numerator": 4, "denominator": 4}
    assert score["measures"], "the score must contain measures"
    assert score["legend"], "the score must carry an instrument legend"
    rendered = [it for m in score["measures"] for v in m["voices"].values() for it in v
                if it["kind"] == "note"]
    assert len(rendered) == len(events), "every event must appear exactly once in the score"

    # --- human correction (Blueprint §9) ---
    target = events[0]
    resp = client.patch(f"/api/projects/{pid}/events/{target['event_id']}",
                        json={"instrument_type": "crash", "review_status": "confirmed"})
    assert resp.status_code == 200
    edited = resp.json()
    assert edited["source"] == "human"
    assert edited["ai_original"] is not None, "the AI original must be preserved"
    # Regression: the score editor renders the AI original's status. A snapshot missing it
    # crashes the UI when a human-edited hit is selected.
    assert "review_status" in edited["ai_original"], edited["ai_original"]
    assert "source" in edited["ai_original"], edited["ai_original"]

    reverted = client.post(f"/api/projects/{pid}/events/{target['event_id']}/revert").json()
    assert reverted["source"] == "ai"

    added = client.post(f"/api/projects/{pid}/events",
                        json={"instrument_type": "snare", "timestamp_seconds": 1.875})
    assert added.status_code == 201

    deleted = client.delete(f"/api/projects/{pid}/events/{added.json()['event_id']}")
    assert deleted.status_code == 200

    revs = client.post(f"/api/projects/{pid}/score/revisions", json={"label": "v1"}).json()
    assert revs["kind"] == "snapshot"
    assert len(client.get(f"/api/projects/{pid}/score/revisions").json()) >= 2

    xml = client.get(f"/api/projects/{pid}/score/musicxml")
    assert xml.status_code == 200 and "<score-partwise" in xml.text

    # --- export (Blueprint §11) ---
    exp = client.post(f"/api/projects/{pid}/exports",
                      json={"format": "pdf", "title": "Test Song", "include_legend": True})
    assert exp.status_code == 201
    job = wait_job(client, exp.json()["job_id"])
    assert job["status"] == "succeeded", job

    download = client.get(f"/api/projects/{pid}/exports/{exp.json()['export_id']}/download")
    assert download.status_code == 200
    assert download.content[:5] == b"%PDF-", "the export must be a real PDF"

    # --- project management (Blueprint §13) ---
    listing = client.get("/api/projects").json()
    assert any(p["project_id"] == pid for p in listing)
    assert client.delete(f"/api/projects/{pid}").status_code == 200
    assert client.get(f"/api/projects/{pid}").status_code == 404


def test_export_refused_before_transcription(client, drum_wav, stubbed_pipeline):
    pid = make_project_with_audio(client, drum_wav)
    resp = client.post(f"/api/projects/{pid}/exports", json={"format": "pdf"})
    assert resp.status_code == 409
