"""Time-signature (meter) estimation.

Blueprint §4.B: time-signature detection is an *estimation* task, not a guaranteed result.
We return ranked candidates with confidence and never overwrite a user-supplied value.
"""
from __future__ import annotations

import numpy as np

from ..core.models import MeterCandidate, TimeSignature

HOP = 512

CANDIDATES: list[TimeSignature] = [
    TimeSignature(numerator=2, denominator=4),
    TimeSignature(numerator=3, denominator=4),
    TimeSignature(numerator=4, denominator=4),
    TimeSignature(numerator=5, denominator=4),
    TimeSignature(numerator=6, denominator=8),
    TimeSignature(numerator=7, denominator=8),
]

# Common-metre prior.
#
# Meter is genuinely ambiguous in audio: a 4/4 rock beat and pairs of 2/4 bars are acoustically
# near-identical. Rather than pretend to decide, we (a) apply a transparent preference for the
# more common interpretations and (b) always return every candidate with its confidence so the
# human can choose (Blueprint §4.B: "an estimation task, not a guaranteed result").
METER_PRIOR: dict[str, float] = {
    "4/4": 1.00,
    "3/4": 0.85,
    "2/4": 0.72,
    "6/8": 0.70,
    "5/4": 0.55,
    "7/8": 0.55,
}


def estimate_meter(y: np.ndarray, sr: int, bpm: float) -> list[MeterCandidate]:
    import librosa

    if bpm <= 0:
        return [MeterCandidate(time_signature=ts, confidence=0.1) for ts in CANDIDATES]

    oenv = np.asarray(librosa.onset.onset_strength(y=y, sr=sr, hop_length=HOP), dtype=np.float64)
    if oenv.size < 16:
        return [MeterCandidate(time_signature=ts, confidence=0.1) for ts in CANDIDATES]

    fps = sr / HOP
    beat_seconds = 60.0 / bpm                      # quarter-note beat
    z = (oenv - oenv.mean()) / (oenv.std() + 1e-9)

    scores: dict[str, float] = {}
    for ts in CANDIDATES:
        bar_seconds = ts.bar_length_quarters * beat_seconds
        bar_lag = bar_seconds * fps

        # 1) How strongly does this bar length recur? (bar-length periodicity)
        period_score = _periodicity(z, bar_lag)

        # 2) Are bar lines acoustically accented? (downbeat salience)
        salience = _downbeat_salience(z, bar_lag)

        scores[str(ts)] = (0.55 * period_score + 0.45 * salience) * METER_PRIOR.get(str(ts), 0.5)

    total = sum(max(0.0, v) for v in scores.values()) or 1.0
    out = [
        MeterCandidate(time_signature=ts,
                       confidence=round(max(0.0, scores[str(ts)]) / total, 3))
        for ts in CANDIDATES
    ]
    out.sort(key=lambda c: c.confidence, reverse=True)
    return out


def _periodicity(z: np.ndarray, lag: float) -> float:
    """Autocorrelation of the onset envelope at the hypothesised bar length."""
    if lag < 2 or lag >= z.size - 1:
        return 0.0
    lo = int(np.floor(lag))
    hi = int(np.ceil(lag))
    if lo == hi:
        peak = float(z[:-lo].dot(z[lo:]) / max(1, z.size - lo))
    else:
        a = float(z[:-lo].dot(z[lo:]) / max(1, z.size - lo))
        b = float(z[:-hi].dot(z[hi:]) / max(1, z.size - hi))
        frac = lag - lo
        peak = a * (1 - frac) + b * frac
    return float(np.clip(peak, 0.0, 1.0))


def _downbeat_salience(z: np.ndarray, bar_lag: float) -> float:
    """Compare onset energy on hypothesised downbeats against the rest of the bar."""
    if bar_lag < 2:
        return 0.0
    step = bar_lag
    best = -1.0
    # Phase is unknown: try every sub-position of the bar.
    phase = 0.0
    while phase < bar_lag:
        idx = np.arange(int(round(phase)), z.size, step).astype(int)
        if idx.size >= 2:
            on = float(z[idx].mean())
            off_mask = np.ones(z.size, dtype=bool)
            off_mask[idx] = False
            off = float(z[off_mask].mean()) if off_mask.any() else 0.0
            best = max(best, on - off)
        phase += max(1.0, bar_lag / 8.0)
    return float(np.clip(best, 0.0, 1.0))
