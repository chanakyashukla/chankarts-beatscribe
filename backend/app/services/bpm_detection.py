"""Tempo (BPM) estimation — multi-hypothesis.

Blueprint §4.A is explicit: do not blindly assume the strongest detected pulse is the intended
musical tempo. We therefore always emit the primary estimate plus half-time and double-time
candidates, each with a confidence, and let the human decide.

Half-time/double-time ambiguity is a perceptual question, not a signal-processing one: a recording
at 70 BPM and one at 140 BPM can be acoustically indistinguishable.
"""
from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

from ..core.models import TempoCandidate

HOP = 512
MIN_BPM = 40.0
MAX_BPM = 240.0


@dataclass
class TempoEstimate:
    bpm: float
    confidence: float
    candidates: list[TempoCandidate] = field(default_factory=list)
    beat_times: list[float] = field(default_factory=list)


def _autocorr(x: np.ndarray, max_lag: int) -> np.ndarray:
    x = np.asarray(x, dtype=np.float64)
    x = x - x.mean()
    n = 1 << (int(x.size * 2 - 1)).bit_length()
    fx = np.fft.rfft(x, n)
    ac = np.fft.irfft(fx * np.conjugate(fx), n)[: max_lag + 1]
    if ac[0] > 0:
        ac = ac / ac[0]
    return ac


def _tempo_prior(bpm: float) -> float:
    """Log-normal tempo preference centred on 120 BPM (Ellis / librosa convention).

    Without this, the autocorrelation of an eighth-note hi-hat pattern is just as strong at the
    eighth-note lag as at the beat, and the engine reports double the musical tempo.
    """
    if bpm <= 0:
        return 0.0
    z = (np.log2(bpm) - np.log2(120.0)) / 1.0
    return float(np.exp(-0.5 * z * z))


def estimate_tempo(y: np.ndarray, sr: int) -> TempoEstimate:
    import librosa

    oenv = librosa.onset.onset_strength(y=y, sr=sr, hop_length=HOP)
    oenv = np.asarray(oenv, dtype=np.float64)
    if oenv.size < 8 or float(np.abs(oenv).sum()) <= 0:
        return TempoEstimate(bpm=120.0, confidence=0.0,
                             candidates=[TempoCandidate(bpm=120.0, confidence=0.0)])

    fps = sr / HOP
    max_lag = int(round(fps * 60.0 / MIN_BPM))
    min_lag = max(1, int(round(fps * 60.0 / MAX_BPM)))
    ac = _autocorr(oenv, max_lag)

    # Peak picking on the tempo autocorrelation.
    lags = np.arange(len(ac))
    mask = (lags >= min_lag) & (lags <= max_lag)
    if not mask.any():
        mask = lags >= min_lag
    ac_masked = np.where(mask, ac, -1.0)
    peaks = [i for i in range(1, len(ac) - 1)
             if ac_masked[i] >= ac_masked[i - 1] and ac_masked[i] >= ac_masked[i + 1]
             and ac_masked[i] > 0]
    peaks = [i for i in range(1, len(ac) - 1)
             if ac_masked[i] >= ac_masked[i - 1] and ac_masked[i] >= ac_masked[i + 1]
             and ac_masked[i] > 0]

    if not peaks:
        # Fall back to librosa's tracker before giving up.
        tempo, beats = librosa.beat.beat_track(y=y, sr=sr, hop_length=HOP, units="time")
        bpm = float(np.atleast_1d(tempo)[0]) or 120.0
        return TempoEstimate(bpm=bpm, confidence=0.2,
                             candidates=[TempoCandidate(bpm=bpm, confidence=0.2)],
                             beat_times=[float(t) for t in np.atleast_1d(beats)])

    # Score every harmonic candidate: periodicity strength x tempo preference.
    scored: list[tuple[float, float, float]] = []
    for lag in peaks:
        bpm_at_lag = 60.0 * fps / lag
        if not (MIN_BPM <= bpm_at_lag <= MAX_BPM):
            continue
        scored.append((float(ac[lag]) * _tempo_prior(bpm_at_lag), bpm_at_lag, float(ac[lag])))
    if not scored:
        scored = [(0.1, 120.0, 0.1)]
    scored.sort(key=lambda s: s[0], reverse=True)

    best_bpm = scored[0][1]
    best_lag = int(round(60.0 * fps / best_bpm))
    norm = float(ac[best_lag]) if 0 <= best_lag < len(ac) else scored[0][2]
    confidence = float(min(1.0, max(0.0, norm)))

    # Harmonic (half/double-time) ambiguity is reported, not resolved.
    candidates = [
        TempoCandidate(bpm=round(best_bpm, 2), confidence=round(confidence, 3),
                       interpretation="as-notated"),
        TempoCandidate(bpm=round(best_bpm / 2, 2), confidence=round(confidence * 0.55, 3),
                       interpretation="half-time"),
        TempoCandidate(bpm=round(best_bpm * 2, 2), confidence=round(confidence * 0.45, 3),
                       interpretation="double-time"),
    ]

    # Beat times: use librosa's tracker, snapped to our tempo when it disagrees wildly.
    beat_times: list[float] = []
    try:
        tempo2, beats = librosa.beat.beat_track(y=y, sr=sr, hop_length=HOP, units="time",
                                               bpm=best_bpm, trim=False)
        beat_times = [float(t) for t in np.atleast_1d(beats)]
        tempo_val = float(np.atleast_1d(tempo2)[0])
        if tempo_val > 0 and abs(tempo_val - best_bpm) / best_bpm < 0.06:
            best_bpm = float(tempo_val)
            candidates[0] = TempoCandidate(bpm=round(best_bpm, 2),
                                           confidence=round(min(1.0, confidence + 0.1), 3),
                                           interpretation="as-notated")
    except Exception:
        beat_times = []

    if not beat_times:
        beat_times = [float(t) for t in np.arange(0.0, len(y) / sr, 60.0 / best_bpm)]

    candidates.sort(key=lambda c: c.confidence, reverse=True)
    return TempoEstimate(bpm=round(best_bpm, 3), confidence=round(confidence, 3),
                         candidates=candidates, beat_times=beat_times)
