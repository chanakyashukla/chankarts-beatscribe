"""Abuse-control tests (Blueprint / deployment Phase 6).

The public deployment runs Demucs at real CPU cost, so the server-side limits are a
security control, not a nicety. These tests prove:

  * allowances are enforced per client and per action class
  * exceeding them yields a clear HTTP 429 with Retry-After
  * /api/health is never limited (Render's health check must keep working)
  * counters survive a process restart (the deployment has a persistent disk)
"""
from __future__ import annotations

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.core.rate_limit import RateLimiter, RateLimitExceeded, bucket_for, client_key


# --- unit ---------------------------------------------------------------------

def test_allowance_is_enforced_per_client(tmp_path):
    limiter = RateLimiter(tmp_path / "rl.json", enabled=True)
    for _ in range(3):
        limiter.hit("1.2.3.4", "separation", 3, 3600)  # allowed
    with pytest.raises(RateLimitExceeded) as exc:
        limiter.hit("1.2.3.4", "separation", 3, 3600)
    assert exc.value.retry_after >= 1
    assert exc.value.scope == "separation"


def test_other_clients_are_not_affected(tmp_path):
    limiter = RateLimiter(tmp_path / "rl.json", enabled=True)
    limiter.hit("1.2.3.4", "separation", 1, 3600)
    with pytest.raises(RateLimitExceeded):
        limiter.hit("1.2.3.4", "separation", 1, 3600)
    limiter.hit("5.6.7.8", "separation", 1, 3600)  # different client: fine


def test_buckets_are_independent(tmp_path):
    limiter = RateLimiter(tmp_path / "rl.json", enabled=True)
    limiter.hit("1.2.3.4", "separation", 1, 3600)
    limiter.hit("1.2.3.4", "upload", 1, 3600)  # different bucket: fine


def test_counters_survive_a_restart(tmp_path):
    """A restart must not silently reset a client's quota."""
    state = tmp_path / "rl.json"
    first = RateLimiter(state, enabled=True)
    first.hit("9.9.9.9", "upload", 2, 3600)
    first.hit("9.9.9.9", "upload", 2, 3600)

    # simulate a fresh process reading the same persistent file
    second = RateLimiter(state, enabled=True)
    with pytest.raises(RateLimitExceeded):
        second.hit("9.9.9.9", "upload", 2, 3600)


def test_state_file_is_valid_json(tmp_path):
    state = tmp_path / "rl.json"
    RateLimiter(state, enabled=True).hit("1.1.1.1", "upload", 5, 3600)
    assert "buckets" in json.loads(state.read_text())


def test_disabled_limiter_never_raises(tmp_path):
    limiter = RateLimiter(tmp_path / "rl.json", enabled=False)
    for _ in range(50):
        limiter.hit("1.1.1.1", "separation", 1, 3600)


def test_corrupt_state_file_does_not_break_the_api(tmp_path):
    state = tmp_path / "rl.json"
    state.write_text("{not valid json", encoding="utf-8")
    limiter = RateLimiter(state, enabled=True)
    limiter.hit("1.1.1.1", "upload", 1, 3600)  # starts fresh instead of crashing


def test_bucket_mapping():
    assert bucket_for("POST", "/api/projects/p1/audio") == "upload"
    assert bucket_for("POST", "/api/projects/p1/separations") == "separation"
    assert bucket_for("POST", "/api/projects/p1/transcriptions") == "transcription"
    assert bucket_for("POST", "/api/projects/p1/exports") == "export"
    assert bucket_for("GET", "/api/projects") == "general"


def test_job_polling_has_its_own_bucket():
    """The UI polls job status every second; that must never trip a limit."""
    assert bucket_for("GET", "/api/jobs/job_abc123") == "job"
    assert bucket_for("GET", "/api/jobs/job_abc123/") == "job"


def test_client_key_prefers_platform_ip_headers():
    class Req:
        def __init__(self, headers, host):
            self.headers = headers
            self.client = type("c", (), {"host": host})()

    assert client_key(Req({"x-real-ip": "1.2.3.4"}, "127.0.0.1")) == "1.2.3.4"
    assert client_key(Req({"x-forwarded-for": "5.6.7.8, 10.0.0.1"}, "127.0.0.1")) == "5.6.7.8"
    assert client_key(Req({}, "10.0.0.9")) == "10.0.0.9"


# --- HTTP behaviour -----------------------------------------------------------

def test_429_response_and_health_exemption(tmp_path, monkeypatch):
    from app import main

    monkeypatch.setattr(main, "rate_limiter", RateLimiter(tmp_path / "rl.json", enabled=True))
    monkeypatch.setattr(main, "_LIMITS", {**main._LIMITS, "separation": (1, 3600)})

    client = TestClient(main.app)
    payload = {"separator_id": "htdemucs"}

    first = client.post("/api/projects/nonexistent/separations", json=payload)
    assert first.status_code == 404  # counted, but allowed

    second = client.post("/api/projects/nonexistent/separations", json=payload)
    assert second.status_code == 429
    assert second.headers.get("Retry-After") is not None
    body = second.json()
    assert body["code"] == "RATE_LIMITED"
    assert "Try again" in body["detail"]

    # The health check must never be rate limited — Render depends on it.
    for _ in range(5):
        assert client.get("/api/health").status_code == 200


def test_rate_limiting_is_off_in_the_rest_of_the_suite(client):
    """Guards the conftest setting: workflow tests must not trip the limiter."""
    for _ in range(8):
        assert client.get("/api/system/capabilities").status_code == 200
