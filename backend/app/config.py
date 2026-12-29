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

    # --- Abuse controls (public deployment) -----------------------------------
    # Server-side, per client, per action class. Counters are persisted under
    # storage_dir so a restart cannot reset a quota. Local development can turn
    # these off with CHANKARTS_RATE_LIMIT_ENABLED=false.
    #
    # Note on cost: Render bills a Web Service a fixed monthly amount regardless of
    # usage, so the real abuse risk is availability and bandwidth overage rather
    # than a runaway compute bill. These limits therefore protect responsiveness.
    # They are deliberately generous enough for real study/teaching use and are all
    # configurable by environment variable.
    rate_limit_enabled: bool = True
    rate_limit_general_per_minute: int = 180
    rate_limit_job_per_minute: int = 600
    rate_limit_uploads_per_hour: int = 12
    rate_limit_separations_per_hour: int = 6
    rate_limit_transcriptions_per_hour: int = 30
    rate_limit_exports_per_hour: int = 30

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

    @property
    def rate_limit_state_path(self) -> Path:
        return self.storage_dir / "rate_limits.json"


settings = Settings()
