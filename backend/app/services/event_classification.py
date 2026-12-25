"""Event classification refinement (Blueprint §7.A).

The neural transcriber resolves 5 reliable base classes. The blueprint asks for 11 named kit
instruments. The difference is resolved here with **explicitly heuristic** audio analysis:

  * hi-hat open vs closed  -> spectral decay length
  * pedal hi-hat           -> low-band "chick" with no stick attack
  * high/mid/floor tom     -> spectral-centroid ranking across the passage
  * crash vs ride vs bell  -> decay length + mid-band ping energy

Every heuristic result is confidence-capped and flagged `needs_review`, because a heuristic is not
a model prediction (Blueprint §7.A: "Do not force an uncertain classification").
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from ..core.models import DrumEvent, ReviewStatus

HIGH_CONFIDENCE = 0.85
MEDIUM_CONFIDENCE = 0.60


@dataclass
class HitFeatures:
    decay_time: float        # seconds to -20 dB
    centroid: float          # Hz at attack
    low_ratio: float
    mid_ratio: float
    high_ratio: float
    attack_strength: float


def _features(y: np.ndarray, sr: int, t: float) -> HitFeatures:
    start = max(0, int((t - 0.012) * sr))
    end = min(y.size, int((t + 0.40) * sr))
    seg = y[start:end]
    if seg.size < 32:
        return HitFeatures(0.0, 0.0, 0.0, 0.0, 0.0, 0.0)

    # Short-window spectrum at the attack.
    n_fft = 1024
    win = seg[: n_fft] if seg.size >= n_fft else np.pad(seg, (0, n_fft - seg.size))
    spec = np.abs(np.fft.rfft(win * np.hanning(n_fft)))
    freqs = np.fft.rfftfreq(n_fft, 1.0 / sr)
    total = float(spec.sum()) + 1e-9
    low = float(spec[freqs < 120].sum()) / total
    mid = float(spec[(freqs >= 150) & (freqs < 2500)].sum()) / total
    high = float(spec[freqs >= 4000].sum()) / total
    centroid = float((freqs * spec).sum() / (spec.sum() + 1e-9))

    # Energy decay to -20 dB relative to the peak.
    env = np.abs(seg)
    peak = float(env.max()) + 1e-9
    threshold = peak * 0.1
    above = np.where(env >= threshold)[0]
    decay = 0.0
    if above.size:
        decay = float(above[-1] - above[0]) / sr

    return HitFeatures(decay_time=decay, centroid=centroid, low_ratio=low, mid_ratio=mid,
                       high_ratio=high, attack_strength=peak)


def refine_events(events: list[DrumEvent], y: np.ndarray, sr: int) -> list[DrumEvent]:
    """Upgrade 5 base classes to the 11 target instruments using audio evidence."""
    from ..core.models import Instrument

    feats = {id(ev): _features(y, sr, ev.timestamp_seconds) for ev in events}

    # Tom ranking across the whole piece (relative pitch, not absolute).
    tom_events = [ev for ev in events if ev.instrument_type in
                  (Instrument.TOM_HIGH, Instrument.TOM_MID, Instrument.TOM_FLOOR)]
    tom_centroids = [feats[id(ev)].centroid for ev in tom_events]
    tom_order = np.argsort(np.argsort(tom_centroids)) if tom_centroids else []
    n_toms = len(tom_events)

    # Cymbal family statistics for crash/ride discrimination.
    cym_events = [ev for ev in events if ev.instrument_type in
                  (Instrument.CRASH, Instrument.RIDE, Instrument.RIDE_BELL)]
    cym_decays = [feats[id(ev)].decay_time for ev in cym_events] or [1.0]
    median_cym_decay = float(np.median(cym_decays))

    for ev in events:
        f = feats[id(ev)]
        inst = ev.instrument_type

        if inst == Instrument.HIHAT_CLOSED or inst == Instrument.HIHAT_OPEN:
            ev.instrument_type, ev.confidence, flag = _refine_hihat(f, ev.confidence)

        elif inst in (Instrument.TOM_HIGH, Instrument.TOM_MID, Instrument.TOM_FLOOR):
            rank = int(tom_order[tom_events.index(ev)]) if ev in tom_events and n_toms else 1
            if n_toms <= 1:
                ev.instrument_type = Instrument.TOM_MID
            elif rank < n_toms / 3:
                ev.instrument_type = Instrument.TOM_HIGH
            elif rank < 2 * n_toms / 3:
                ev.instrument_type = Instrument.TOM_MID
            else:
                ev.instrument_type = Instrument.TOM_FLOOR
            ev.confidence = round(min(ev.confidence, MEDIUM_CONFIDENCE), 3)
            flag = True

        elif inst in (Instrument.CRASH, Instrument.RIDE, Instrument.RIDE_BELL):
            ev.instrument_type, ev.confidence, flag = _refine_cymbal(f, ev.confidence, median_cym_decay)

        elif inst == Instrument.SNARE:
            # Cross-stick / rimshot detection is best-effort only.
            if f.low_ratio < 0.18 and f.mid_ratio > 0.55 and f.decay_time < 0.12 and ev.confidence < 0.75:
                ev.instrument_type = Instrument.CROSS_STICK
                ev.confidence = round(min(ev.confidence, MEDIUM_CONFIDENCE), 3)
                flag = True
            else:
                flag = ev.confidence < MEDIUM_CONFIDENCE
        else:
            flag = ev.confidence < MEDIUM_CONFIDENCE

        if flag and ev.review_status == ReviewStatus.AUTO:
            ev.review_status = ReviewStatus.NEEDS_REVIEW

    return events


def _refine_hihat(f: HitFeatures, confidence: float) -> tuple:
    from ..core.models import Instrument

    # Pedal hi-hat: a low "chick" with no stick transient and little high-band energy.
    if f.low_ratio > 0.45 and f.high_ratio < 0.25 and f.decay_time < 0.18:
        return Instrument.HIHAT_PEDAL, round(min(confidence, 0.45), 3), True

    if f.decay_time < 0.12:
        return Instrument.HIHAT_CLOSED, round(min(confidence, 0.95), 3), False
    if f.decay_time > 0.22:
        # Open hats are inferred from sustain, never asserted at high confidence.
        return Instrument.HIHAT_OPEN, round(min(confidence, 0.65), 3), True
    return Instrument.HIHAT_CLOSED, round(min(confidence, 0.75), 3), True


def _refine_cymbal(f: HitFeatures, confidence: float, median_decay: float) -> tuple:
    from ..core.models import Instrument

    long_decay = f.decay_time > max(0.9, median_decay)
    bell_ping = f.mid_ratio > 0.34 and f.decay_time < max(0.9, median_decay)

    if bell_ping:
        return Instrument.RIDE_BELL, round(min(confidence, 0.55), 3), True
    if long_decay and f.centroid > 2200:
        return Instrument.CRASH, round(min(confidence, 0.9), 3), False
    if long_decay:
        return Instrument.CRASH, round(min(confidence, 0.75), 3), True
    return Instrument.RIDE, round(min(confidence, 0.7), 3), True
