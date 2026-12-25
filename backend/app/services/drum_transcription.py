"""Stage 3 — drum transcription (Blueprint §7).

Two interchangeable adapters:

  * `ADTOFTranscriber` — the trained CRNN from Zehren, Alunno & Bientinesi (ISMIR 2021) through the
    `adtof_pytorch` port (weights bundled, MIT). This is a real neural model with published
    benchmark numbers (F ≈ 0.887 on MDBDrums++ for the 5 base classes).
  * `DSPBaselineTranscriber` — onset detection + spectral heuristics. No model download, clearly
    labelled `dsp_baseline`, and deliberately confidence-capped: it is a fallback, not an equal.

Neither adapter invents events. Anything uncertain is emitted with a low confidence and flagged for
manual review (Blueprint §7.A, §16).
"""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Protocol

import numpy as np

from ..config import settings
from ..core.models import ADTOF_BASE_PITCHES, DrumEvent, EventSource, Instrument, ReviewStatus

ProgressFn = Callable[[float, str], None]


@dataclass
class TranscriptionResult:
    events: list[DrumEvent]
    transcriber_id: str
    transcriber_version: str
    parameters: dict
    accuracy_notes: str


class DrumTranscriber(Protocol):
    id: str
    label: str
    version: str
    classes: int

    def transcribe(self, audio_path: Path, params: dict | None = None,
                   progress: ProgressFn | None = None) -> TranscriptionResult: ...


# --------------------------------------------------------------------------------------
# ADTOF neural adapter
# --------------------------------------------------------------------------------------

class ADTOFTranscriber:
    id = "adtof"
    label = "ADTOF neural (Zehren et al., ISMIR 2021)"
    version = "adtof-pytorch 0.1.0"
    classes = 5

    def __init__(self) -> None:
        self._model = None
        self._device: str | None = None

    def _load(self, device: str):
        import torch
        from adtof_pytorch import (
            calculate_n_bins,
            create_frame_rnn_model,
            get_default_weights_path,
            load_pytorch_weights,
        )

        if self._model is not None and self._device == device:
            return self._model

        model = create_frame_rnn_model(calculate_n_bins())
        model.eval()
        weights = get_default_weights_path()
        if weights:
            model = load_pytorch_weights(model, str(weights), strict=False)
        model.to(device)
        self._model, self._device = model, device
        return model

    def transcribe(self, audio_path: Path, params: dict | None = None,
                   progress: ProgressFn | None = None) -> TranscriptionResult:
        import torch
        from adtof_pytorch import FRAME_RNN_THRESHOLDS, LABELS_5, PeakPicker, load_audio_for_model

        params = params or {}
        fps = int(params.get("fps", 100))
        thresholds = params.get("thresholds") or FRAME_RNN_THRESHOLDS

        if progress:
            progress(0.05, "Loading transcription model…")

        # MPS is tried first for speed; the GRU cell is CPU-safe and portable.
        want = params.get("device") or settings.transcription_device
        device = "mps" if (want == "auto" and torch.backends.mps.is_available()) else (
            want if want in ("cpu", "mps") else "cpu"
        )
        try:
            model = self._load(device)
        except Exception:
            device = "cpu"
            model = self._load(device)

        if progress:
            progress(0.15, "Extracting audio features…")

        x = load_audio_for_model(str(audio_path)).to(device)
        with torch.no_grad():
            pred = model(x).cpu().numpy()[0]      # (T, 5)

        if progress:
            progress(0.6, "Detecting drum hits…")

        picker = PeakPicker(thresholds=thresholds, fps=fps)
        peaks = picker.pick(pred, labels=LABELS_5)[0]

        events: list[DrumEvent] = []
        n_frames = pred.shape[0]
        for pitch, times in peaks.items():
            base = ADTOF_BASE_PITCHES.get(int(pitch), Instrument.UNKNOWN)
            idx = LABELS_5.index(int(pitch))
            for t in times:
                frame = int(round(t * fps))
                frame = min(max(frame, 0), n_frames - 1)
                activation = float(pred[frame, idx])
                # Confidence: how strongly the model fired, blended with the class margin.
                others = float(np.max(np.delete(pred[frame], idx))) if pred.shape[1] > 1 else 0.0
                margin = max(0.0, activation - others)
                confidence = float(np.clip(0.55 * activation + 0.45 * (activation - 0.5 * others), 0.0, 1.0))
                events.append(DrumEvent(
                    timestamp_seconds=float(t),
                    instrument_type=base,
                    confidence=round(confidence, 3),
                    velocity_estimate=int(np.clip(30 + 100 * activation, 1, 127)),
                    review_status=ReviewStatus.AUTO,
                    source=EventSource.AI,
                ))
                _ = margin

        events.sort(key=lambda e: e.timestamp_seconds)
        if progress:
            progress(0.95, f"Detected {len(events)} hits")

        return TranscriptionResult(
            events=events,
            transcriber_id=self.id,
            transcriber_version=self.version,
            parameters={"device": device, "fps": fps, "thresholds": [float(t) for t in thresholds]},
            accuracy_notes=(
                "ADTOF resolves 5 base instrument classes (kick, snare, hi-hat, toms, cymbals) with "
                "published F ≈ 0.887 on MDBDrums++. Sub-classes such as open/closed hi-hat, ride bell "
                "and tom pitch are derived heuristically and are flagged accordingly."
            ),
        )


# --------------------------------------------------------------------------------------
# DSP baseline adapter (no model)
# --------------------------------------------------------------------------------------

class DSPBaselineTranscriber:
    id = "dsp_baseline"
    label = "DSP baseline (no model, lower accuracy)"
    version = "1.0"
    classes = 5

    def transcribe(self, audio_path: Path, params: dict | None = None,
                   progress: ProgressFn | None = None) -> TranscriptionResult:
        import librosa

        from .audio_ingestion import load_mono

        params = params or {}
        if progress:
            progress(0.1, "Detecting onsets…")

        y, sr = load_mono(audio_path, sr=22050)
        onset_times = librosa.onset.onset_detect(y=y, sr=sr, units="time", backtrack=False,
                                                 delta=float(params.get("delta", 0.07)))
        S = np.abs(librosa.stft(y=y, n_fft=2048, hop_length=512))
        freqs = librosa.fft_frequencies(sr=sr, n_fft=2048)

        def band(mask: np.ndarray, frame: int) -> float:
            return float(S[mask, frame].mean()) if 0 <= frame < S.shape[1] else 0.0

        low = freqs < 120
        mid = (freqs >= 150) & (freqs < 2500)
        high = freqs >= 4000

        events: list[DrumEvent] = []
        for t in np.atleast_1d(onset_times):
            frame = int(round(t * sr / 512))
            e_low, e_mid, e_high = band(low, frame), band(mid, frame), band(high, frame)
            total = e_low + e_mid + e_high + 1e-9
            if e_low / total > 0.55:
                inst = Instrument.KICK
            elif e_high / total > 0.45:
                inst = Instrument.HIHAT_CLOSED
            elif e_mid / total > 0.5:
                inst = Instrument.SNARE
            else:
                inst = Instrument.UNKNOWN
            strength = float(np.clip((e_low + e_mid + e_high) / (np.abs(S).mean() * 8 + 1e-9), 0, 1))
            events.append(DrumEvent(
                timestamp_seconds=float(t),
                instrument_type=inst,
                confidence=round(min(0.6, 0.25 + 0.35 * strength), 3),
                velocity_estimate=int(np.clip(40 + 80 * strength, 1, 127)),
                review_status=ReviewStatus.NEEDS_REVIEW,
                source=EventSource.AI,
            ))

        events.sort(key=lambda e: e.timestamp_seconds)
        if progress:
            progress(0.95, f"Detected {len(events)} hits")

        return TranscriptionResult(
            events=events,
            transcriber_id=self.id,
            transcriber_version=self.version,
            parameters={"delta": float(params.get("delta", 0.07))},
            accuracy_notes=(
                "DSP baseline: rule-based onset classification without a trained model. "
                "All events are marked for review because this adapter is not accurate enough to "
                "trust silently."
            ),
        )


REGISTRY: dict[str, DrumTranscriber] = {
    "adtof": ADTOFTranscriber(),
    "dsp_baseline": DSPBaselineTranscriber(),
}


def get_transcriber(transcriber_id: str | None = None) -> DrumTranscriber:
    tid = transcriber_id or settings.transcription_default_model
    if tid not in REGISTRY:
        raise ValueError(f"Unknown transcriber '{tid}'. Available: {', '.join(REGISTRY)}")
    return REGISTRY[tid]
