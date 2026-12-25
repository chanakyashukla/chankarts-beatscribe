"""Beat / bar alignment (Blueprint §7.D).

Detected hits are placed on a musical grid derived from BPM + time signature, but:

  * the original `timestamp_seconds` is never modified;
  * the deviation between performed and notated time is preserved (`timing_deviation_ms`);
  * events are never *moved* — the notation position is a derived view.

The grid resolution is configurable (1/8 or 1/16 for release 1); triplet events are recognised and
labelled but not forced.
"""
from __future__ import annotations

import numpy as np

from ..core.models import DrumEvent, TimeSignature

GRID_QUARTERS = {
    "1/1": 4.0,
    "1/2": 2.0,
    "1/4": 1.0,
    "1/8": 0.5,
    "1/8T": 1.0 / 3.0,
    "1/16": 0.25,
    "1/16T": 1.0 / 6.0,
    "1/32": 0.125,
}


def subdivision_label(step_quarters: float) -> str:
    best = min(GRID_QUARTERS.items(), key=lambda kv: abs(kv[1] - step_quarters))
    return best[0]


def estimate_grid_phase(event_times: list[float], bpm: float, bar_quarters: float,
                        weights: list[float] | None = None) -> float:
    """Find the bar phase (in seconds) that best explains the observed hits.

    Two signals are combined:

      1. *grid fit* — strong onsets cluster on the metrical grid, so the offset that minimises the
         distance from each hit to its nearest grid line is preferred;
      2. *downbeat salience* — a grid alone cannot tell where bar 1 starts (every 1/16 offset fits
         equally well), so accents that land on a bar line are used to locate the downbeat.

    This also absorbs a short pickup and preserves real performance timing.
    """
    if not event_times or bpm <= 0:
        return 0.0
    sec_per_quarter = 60.0 / bpm
    grid = 0.25 * sec_per_quarter          # 1/16 grid
    bar_seconds = bar_quarters * sec_per_quarter
    downbeat_tol = 0.12 * sec_per_quarter

    times = np.asarray(sorted(event_times), dtype=np.float64)
    w = np.ones_like(times) if weights is None else np.asarray(weights, dtype=np.float64)
    w = np.maximum(w, 1e-3)

    best_offset, best_score = 0.0, float("inf")
    steps = max(16, int(round(bar_seconds / (grid / 2))))
    for i in range(steps):
        offset = (i / steps) * bar_seconds
        sub = np.mod(times - offset, grid)
        dist = np.minimum(sub, grid - sub)
        grid_cost = float((w * dist).sum())

        bar_pos = np.mod(times - offset, bar_seconds)
        near_downbeat = np.minimum(bar_pos, bar_seconds - bar_pos) < downbeat_tol
        salience = float(w[near_downbeat].sum()) / float(w.sum())

        score = grid_cost - 0.35 * bar_seconds * salience
        if score < best_score - 1e-9:
            best_score, best_offset = score, offset
    return float(best_offset)


def align_events(events: list[DrumEvent], bpm: float, ts: TimeSignature,
                 phase_offset_seconds: float = 0.0, grid: str = "1/16") -> list[DrumEvent]:
    """Fill beat_position / measure_number / notation_position / subdivision / deviation."""
    if bpm <= 0:
        return events

    sec_per_quarter = 60.0 / bpm
    bar_quarters = ts.bar_length_quarters
    bar_seconds = bar_quarters * sec_per_quarter
    grid_q = GRID_QUARTERS.get(grid, 0.25)

    for ev in events:
        rel = ev.timestamp_seconds - phase_offset_seconds
        beat_pos = rel / sec_per_quarter                     # quarter-note units from bar 1
        measure_index = int(np.floor(beat_pos / bar_quarters + 1e-9))
        if measure_index < 0:
            measure_index = 0
        pos_in_bar = beat_pos - measure_index * bar_quarters

        # Snap to the nearest grid *only for display*; the raw timing is untouched.
        snapped = round(pos_in_bar / grid_q) * grid_q
        snapped = float(np.clip(snapped, 0.0, bar_quarters - 1e-6))
        deviation_ms = (pos_in_bar - snapped) * sec_per_quarter * 1000.0

        # Triplet detection: a 1/8 triplet grid fits better than the straight grid.
        step_label = subdivision_label(grid_q)
        third_q = 1.0 / 3.0
        if abs(pos_in_bar - round(pos_in_bar / third_q) * third_q) + 1e-9 < abs(pos_in_bar - snapped):
            if abs(grid_q - 0.5) < 1e-9 or abs(grid_q - 0.25) < 1e-9:
                step_label = "1/8T" if abs(grid_q - 0.5) < 1e-9 else "1/16T"

        ev.beat_position = float(beat_pos)
        ev.measure_number = measure_index + 1
        ev.notation_position = snapped
        ev.subdivision = step_label
        ev.timing_deviation_ms = float(deviation_ms)

    events.sort(key=lambda e: (e.timestamp_seconds, e.instrument_type.value))
    return events


def measure_start_seconds(measure_number: int, bpm: float, ts: TimeSignature,
                          phase_offset_seconds: float) -> float:
    return phase_offset_seconds + (measure_number - 1) * ts.bar_length_quarters * (60.0 / bpm)
