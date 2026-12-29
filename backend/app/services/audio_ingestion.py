"""Stage 1 — audio ingestion and validation (Blueprint §3).

The original recording is preserved untouched. We decode to float32 for processing only.
"""
from __future__ import annotations

import json
import subprocess
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from ..config import settings


class AudioValidationError(Exception):
    """Raised when an upload cannot be accepted. The message is shown to the user verbatim."""

    def __init__(self, message: str, code: str = "INVALID_AUDIO", status_code: int = 400) -> None:
        self.code = code
        self.status_code = status_code
        super().__init__(message)


@dataclass
class AudioBuffer:
    samples: np.ndarray          # float32, shape (channels, n) or (n,) for mono analysis
    sample_rate: int
    duration_seconds: float
    channels: int


# --- validation -----------------------------------------------------------------------

def probe(path: Path) -> dict:
    """Read container metadata with ffprobe (robust for mp3/m4a/flac/wav)."""
    cmd = [
        "ffprobe", "-v", "error", "-print_format", "json",
        "-show_format", "-show_streams", str(path),
    ]
    try:
        out = subprocess.run(cmd, capture_output=True, text=True, timeout=60, check=True).stdout
    except FileNotFoundError as exc:  # pragma: no cover
        raise AudioValidationError("ffprobe is required but was not found on this system.") from exc
    except subprocess.CalledProcessError as exc:
        raise AudioValidationError(
            "This file could not be read as audio. Please upload an MP3, WAV, FLAC or M4A recording."
        ) from exc
    return json.loads(out)


def validate_upload(path: Path, original_name: str) -> dict:
    ext = Path(original_name).suffix.lower().lstrip(".")
    if ext not in settings.supported_formats:
        raise AudioValidationError(
            f"Unsupported file format '.{ext}'. Supported formats: "
            + ", ".join(f.upper() for f in settings.supported_formats) + "."
        )

    size_bytes = path.stat().st_size
    if size_bytes > settings.max_upload_mb * 1024 * 1024:
        raise AudioValidationError(
            f"File is {size_bytes / 1024 / 1024:.1f} MB which exceeds the "
            f"{settings.max_upload_mb} MB limit.",
            code="AUDIO_TOO_LARGE",
            status_code=413,
        )

    info = probe(path)
    streams = [s for s in info.get("streams", []) if s.get("codec_type") == "audio"]
    if not streams:
        raise AudioValidationError("No audio stream was found in this file.")
    stream = streams[0]

    duration = float(info.get("format", {}).get("duration", 0.0) or stream.get("duration", 0.0))
    if duration <= 0:
        raise AudioValidationError("The audio duration could not be determined from this file.")
    if duration > settings.max_duration_minutes * 60:
        raise AudioValidationError(
            f"The recording is {duration / 60:.1f} minutes long, which exceeds the "
            f"{settings.max_duration_minutes} minute limit."
        )

    return {
        "duration_seconds": duration,
        "sample_rate": int(stream.get("sample_rate", 44100)),
        "channels": int(stream.get("channels", 1)),
        "size_bytes": size_bytes,
        "format": ext,
    }


# --- decoding -------------------------------------------------------------------------

def load_audio(path: Path, sr: int | None = None, mono: bool = True) -> AudioBuffer:
    import librosa

    y, out_sr = librosa.load(str(path), sr=sr, mono=mono)
    y = np.asarray(y, dtype=np.float32)
    if y.ndim == 1:
        channels = 1
        n = y.shape[0]
    else:
        channels = y.shape[0]
        n = y.shape[-1]
    return AudioBuffer(samples=y, sample_rate=out_sr, duration_seconds=n / float(out_sr), channels=channels)


def load_mono(path: Path, sr: int | None = 22050) -> tuple[np.ndarray, int]:
    buf = load_audio(path, sr=sr, mono=True)
    return buf.samples, buf.sample_rate


# --- waveform peaks -------------------------------------------------------------------

def compute_peaks(path: Path, resolution: int = 1200) -> list[list[float]]:
    """Min/max pairs per bucket for waveform drawing."""
    buf = load_audio(path, sr=None, mono=True)
    y = buf.samples
    n = y.shape[0]
    if n == 0:
        return []
    resolution = max(1, min(resolution, n))
    bucket = n // resolution
    peaks: list[list[float]] = []
    for i in range(resolution):
        seg = y[i * bucket: (i + 1) * bucket if i < resolution - 1 else n]
        if seg.size == 0:
            peaks.append([0.0, 0.0])
        else:
            peaks.append([float(seg.min()), float(seg.max())])
    return peaks


# --- write helper ---------------------------------------------------------------------

def decode_to_wav(src: Path, dst: Path, sample_rate: int | None = None) -> Path:
    """Normalise any input to 16-bit PCM WAV for the processing stages."""
    import soundfile as sf

    buf = load_audio(src, sr=sample_rate, mono=False)
    dst.parent.mkdir(parents=True, exist_ok=True)
    data = buf.samples.T if buf.samples.ndim > 1 else buf.samples
    sf.write(str(dst), data, buf.sample_rate, subtype="PCM_16")
    return dst
