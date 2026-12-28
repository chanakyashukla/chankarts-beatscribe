"""Acceptance run against a LIVE server.

Drives the complete Blueprint §20 acceptance journey over HTTP with real audio and real models:

    upload -> parameters -> separate (real Demucs) -> HUMAN APPROVAL -> transcribe (real ADTOF)
    -> score -> human edit -> export PDF

Usage:
    .venv/bin/uvicorn app.main:app --app-dir backend --port 8000     # in another terminal
    .venv/bin/python backend/scripts/acceptance_run.py
"""
from __future__ import annotations

import os
import sys
import time
from pathlib import Path

import httpx

BASE = os.environ.get("BEATSCRIBE_API_BASE", "http://127.0.0.1:8000")
API_KEY = os.environ.get("BEATSCRIBE_API_KEY", "")
ROOT = Path(__file__).resolve().parent.parent.parent
FIXTURE = ROOT / "backend" / "tests" / "fixtures" / "audio"


def wait_job(client: httpx.Client, job_id: str, timeout: float = 900.0) -> dict:
    deadline = time.time() + timeout
    last = ""
    while time.time() < deadline:
        job = client.get(f"/api/jobs/{job_id}").json()
        message = f"{job['stage']} {job['progress']:.0%} {job['message']}"
        if message != last:
            print(f"    [{job['status']:9}] {message}")
            last = message
        if job["status"] in ("succeeded", "failed", "cancelled"):
            return job
        time.sleep(1.0)
    raise TimeoutError(job_id)


def main() -> int:
    audio = FIXTURE / "full_mix.wav"
    if not audio.exists():
        print("Fixtures missing — run: .venv/bin/python -m backend.tests.fixtures.generate_fixtures")
        return 1

    with httpx.Client(base_url=BASE, timeout=120.0,
                      headers={"X-BeatScribe-Key": API_KEY} if API_KEY else {}) as client:
        print("1. Create project")
        pid = client.post("/api/projects",
                          json={"title": "Acceptance Song", "artist": "ChankArts QA"}).json()["project_id"]
        print(f"   -> {pid}")

        print("2. Upload audio (full mix with drums + bass + melody)")
        with audio.open("rb") as fh:
            meta = client.post(f"/api/projects/{pid}/audio",
                               files={"file": (audio.name, fh, "audio/wav")})
        assert meta.status_code == 201, meta.text
        print(f"   -> {meta.json()['duration_seconds']:.1f}s, {meta.json()['channels']} ch")

        print("3. Optional parameters: manual 120 BPM, 4/4")
        params = client.put(f"/api/projects/{pid}/parameters",
                            json={"bpm_mode": "manual", "bpm": 120,
                                  "time_signature_mode": "manual",
                                  "time_signature": {"numerator": 4, "denominator": 4}}).json()
        print(f"   -> effective {params['bpm']} BPM")

        print("4. Separate drums (REAL Demucs — this takes a few minutes)")
        started = time.time()
        attempt = client.post(f"/api/projects/{pid}/separations",
                              json={"separator_id": "htdemucs", "params": {"shifts": 0}}).json()
        job = wait_job(client, attempt["job_id"])
        assert job["status"] == "succeeded", job
        sep = client.get(f"/api/projects/{pid}/separations/{attempt['attempt_id']}").json()
        print(f"   -> {sep['status']} in {time.time() - started:.0f}s "
              f"(model {sep['model_name']} {sep['model_version']})")

        print("5. Gate check: transcription must be REFUSED before human approval")
        refused = client.post(f"/api/projects/{pid}/transcriptions",
                              json={"separation_attempt_id": attempt["attempt_id"]})
        assert refused.status_code == 403, f"gate failed: {refused.status_code}"
        print(f"   -> refused as required: {refused.status_code} {refused.json()['detail'][:60]}...")

        print("6. Human approves the drum separation")
        client.post(f"/api/projects/{pid}/separations/{attempt['attempt_id']}/approve",
                    json={"approved": True,
                          "checklist": {"isolated": True, "no_leakage": True, "nothing_missing": True,
                                        "kick_snare_clear": True, "cymbals_clear": True,
                                        "suitable": True},
                          "notes": "clean enough for transcription"})

        print("7. Transcribe (REAL ADTOF)")
        tr = client.post(f"/api/projects/{pid}/transcriptions",
                         json={"separation_attempt_id": attempt["attempt_id"],
                               "transcriber_id": "adtof"}).json()
        job = wait_job(client, tr["job_id"])
        assert job["status"] == "succeeded", job
        events = client.get(f"/api/projects/{pid}/events").json()
        score = client.get(f"/api/projects/{pid}/score").json()
        print(f"   -> {len(events)} hits, {len(score['measures'])} measures, "
              f"{score['statistics']['needs_review']} flagged for review")

        print("8. Human correction")
        ev = events[0]
        edit = client.patch(f"/api/projects/{pid}/events/{ev['event_id']}",
                            json={"review_status": "confirmed"}).json()
        assert edit["source"] == "human" and edit["ai_original"], "AI original must be preserved"
        print(f"   -> edited {edit['event_id'][:12]}…, AI original kept: {bool(edit['ai_original'])}")

        print("9. Export printable PDF")
        exp = client.post(f"/api/projects/{pid}/exports",
                          json={"format": "pdf", "title": "Acceptance Song",
                                "include_legend": True}).json()
        job = wait_job(client, exp["job_id"])
        assert job["status"] == "succeeded", job
        pdf = client.get(f"/api/projects/{pid}/exports/{exp['export_id']}/download")
        out = ROOT / "docs" / "acceptance_run.pdf"
        out.write_bytes(pdf.content)
        assert pdf.content[:5] == b"%PDF-"
        print(f"   -> {out} ({len(pdf.content)} bytes)")

        print("\nACCEPTANCE: all steps passed (Blueprint §20 items 1-11 exercised end to end)")
        return 0


if __name__ == "__main__":
    sys.exit(main())
