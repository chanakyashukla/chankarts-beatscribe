"""Test setup: isolated storage + reference-labelled fixtures."""
from __future__ import annotations

import os
import sys
import tempfile
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND))

_TMP = Path(tempfile.mkdtemp(prefix="chankarts_test_storage_"))
os.environ["CHANKARTS_STORAGE_DIR"] = str(_TMP)
# Existing workflow tests make many requests; keep abuse controls off so they stay
# deterministic. tests/test_rate_limit.py turns them back on deliberately.
os.environ["CHANKARTS_RATE_LIMIT_ENABLED"] = "false"

import pytest  # noqa: E402

FIXTURES = BACKEND / "tests" / "fixtures"
sys.path.insert(0, str(FIXTURES))


@pytest.fixture(scope="session")
def fixture_dir() -> Path:
    import generate_fixtures

    out = FIXTURES / "audio"
    if not (out / "ground_truth.json").exists():
        generate_fixtures.build()
    return out


@pytest.fixture(scope="session")
def drum_wav(fixture_dir) -> Path:
    return fixture_dir / "drum_loop.wav"


@pytest.fixture(scope="session")
def mix_wav(fixture_dir) -> Path:
    return fixture_dir / "full_mix.wav"


@pytest.fixture(scope="session")
def ground_truth(fixture_dir) -> dict:
    import json

    return json.loads((fixture_dir / "ground_truth.json").read_text())


@pytest.fixture()
def client():
    from fastapi.testclient import TestClient

    from app.main import app

    return TestClient(app)
