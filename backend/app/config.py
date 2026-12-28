"""BeatScribe — application configuration.

Limits are configurable as required by Blueprint §3 ("Make supported limits configurable").
"""
from __future__ import annotations

import os
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent
PROJECT_ROOT = BACKEND_DIR.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="CHANKARTS_", env_file=".env", extra="ignore")

    app_name: str = "BeatScribe"
    app_version: str = "1.0.0"

    storage_dir: Path = Path(os.environ.get("CHANKARTS_STORAGE_DIR", PROJECT_ROOT / "storage"))

    # --- API access -----------------------------------------------------------
    # Browser origins allowed to call the API. The ChankArts production origins are
    # included so a hosted backend works with https://chankarts.com/beatscribe/.
    cors_origins: list[str] = [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:4173",
        "http://127.0.0.1:4173",
        "https://chankarts.com",
        "https://www.chankarts.com",
    ]

    # Optional shared key. When set, every /api request (except /api/health) must
    # carry it in the `X-BeatScribe-Key` header. Left empty the API is open — which
    # is right for local use. A public deployment runs Demucs at real CPU cost, so
    # setting this avoids paying for strangers' transcriptions.
    api_key: str = ""

    # --- Upload limits (Blueprint §3) ---
    max_upload_mb: int = 250
    max_duration_minutes: int = 15
    supported_formats: list[str] = ["mp3", "wav", "flac", "m4a"]

    # --- Processing ---
    separation_device: str = "auto"          # auto | cpu | mps
    separation_default_model: str = "htdemucs"
    transcription_device: str = "auto"       # auto | cpu | mps
    transcription_default_model: str = "adtof"
    job_workers: int = 1                      # separation is memory heavy: keep serial

    # --- Alignment / notation ---
    default_quantise_grid: str = "1/16"
    default_notation_profile: str = "chankarts-standard-v1"
    max_drum_note_value_quarters: float = 1.0   # drums: cap written value at a quarter note
    quantise_tolerance_ms: float = 30.0

    # --- PDF ---
    musescore_path: str | None = None         # explicit override; otherwise auto-detected

    @property
    def projects_dir(self) -> Path:
        return self.storage_dir / "projects"


settings = Settings()
