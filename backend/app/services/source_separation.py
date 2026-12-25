"""Stage 2 — AI drum source separation (Blueprint §5).

Modular by design: a `SourceSeparator` interface with a registry so models can be swapped without
touching the application (Blueprint §14: "Do not tightly couple the application to one AI provider").
Every attempt records model name, version and parameters.

Demucs separates the **drums stem**; per-instrument resolution happens in transcription. See
docs/PHASE_0_FEASIBILITY.md §3.
"""
from __future__ import annotations

import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable, Protocol

from ..config import settings

ProgressFn = Callable[[float, str], None]


@dataclass
class SeparationResult:
    stem_path: Path
    model_name: str
    model_version: str
    parameters: dict
    duration_seconds: float
    processing_seconds: float
    warnings: list[str] = field(default_factory=list)


class SourceSeparator(Protocol):
    id: str
    label: str
    version: str

    def separate(self, audio_path: Path, out_path: Path, params: dict,
                 progress: ProgressFn | None = None) -> SeparationResult: ...


def _pick_device(requested: str | None = None) -> str:
    import torch

    req = requested or settings.separation_device
    if req in ("cpu", "mps"):
        return req
    if torch.backends.mps.is_available():
        return "mps"
    return "cpu"


class DemucsSeparator:
    """Meta Demucs v4 (Hybrid Transformer Demucs). MIT licence."""

    def __init__(self, model: str = "htdemucs") -> None:
        self.id = model
        self.model = model
        self.label = "Demucs v4 (HTDemucs)" if model == "htdemucs" else f"Demucs v4 ({model})"
        self.version = "4.1.0"
        self._separator = None

    def _get_separator(self, device: str, shifts: int, overlap: float, segment: int | None,
                       progress: ProgressFn | None):
        from demucs.api import Separator

        def _cb(info: dict) -> None:
            if progress is None:
                return
            length = float(info.get("audio_length") or 0)
            offset = float(info.get("segment_offset") or 0)
            if length > 0:
                progress(min(0.99, offset / length), "Separating drums…")

        return Separator(
            model=self.model,
            device=device,
            shifts=shifts,
            overlap=overlap,
            split=True,
            segment=segment,
            progress=False,
            callback=_cb,
        )

    def separate(self, audio_path: Path, out_path: Path, params: dict | None = None,
                 progress: ProgressFn | None = None) -> SeparationResult:
        from demucs.audio import save_audio

        params = params or {}
        started = time.time()
        device = _pick_device(params.get("device"))
        shifts = int(params.get("shifts", 1))
        overlap = float(params.get("overlap", 0.25))
        segment = params.get("segment")

        if progress:
            progress(0.02, "Loading separation model…")

        warnings: list[str] = []
        try:
            sep = self._get_separator(device, shifts, overlap, segment, progress)
        except Exception as exc:  # model download / weights problem
            raise RuntimeError(
                f"The separation model '{self.model}' could not be loaded: {exc}. "
                "Check the network connection on first use, or select another model."
            ) from exc

        if progress:
            progress(0.05, "Separating drums from the mix…")

        _origin, stems = sep.separate_audio_file(audio_path)
        drums = stems.get("drums")
        if drums is None:
            raise RuntimeError("The separation model did not produce a drums stem.")

        out_path.parent.mkdir(parents=True, exist_ok=True)
        save_audio(drums, str(out_path), samplerate=sep.samplerate)

        duration = float(drums.shape[-1]) / float(sep.samplerate)
        return SeparationResult(
            stem_path=out_path,
            model_name=self.model,
            model_version=self.version,
            parameters={"device": device, "shifts": shifts, "overlap": overlap,
                       "segment": segment, "demucs_version": self.version},
            duration_seconds=duration,
            processing_seconds=round(time.time() - started, 2),
            warnings=warnings,
        )


REGISTRY: dict[str, SourceSeparator] = {
    "htdemucs": DemucsSeparator("htdemucs"),
    "htdemucs_ft": DemucsSeparator("htdemucs_ft"),
}


def get_separator(separator_id: str | None = None) -> SourceSeparator:
    sid = separator_id or settings.separation_default_model
    if sid not in REGISTRY:
        raise ValueError(f"Unknown separation model '{sid}'. Available: {', '.join(REGISTRY)}")
    return REGISTRY[sid]
