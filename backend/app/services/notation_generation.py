"""Stage 4 — notation generation (Blueprint §8).

Turns aligned `DrumEvent`s into a `ScoreDocument`: measures, two voices per measure, and a
rhythmic spelling that a student can actually read.

Rhythm spelling policy (documented, because it shapes the whole output):

  * A drum hit is written with the longest *simple* value that fits the space before the next hit
    in the same voice and that is aligned to its own value on the bar grid.
  * Drum note values are capped at a quarter note by default (configurable): the remainder of the
    bar is filled with rests rather than long sustained note values, which is how drum parts are
    normally notated and is far easier to read.
  * Dotted values are used only when the leftover gap would be finer than the grid and cannot be
    written as a rest.
  * Notes are beamed inside a beat; a rest breaks a beam.

Every event appears exactly once in the output. Nothing is dropped, nothing is invented.
"""
from __future__ import annotations

from typing import Iterable

from ..config import settings
from ..core.models import (
    BeamInfo,
    DrumEvent,
    Instrument,
    LegendEntry,
    NotationItem,
    ReviewStatus,
    ScoreDocument,
    ScoreMeasure,
    TimeSignature,
)
from ..core.notation_profile import NotationProfile, get_profile
from .beat_alignment import measure_start_seconds

EPS = 1e-6

VALUES = [4.0, 2.0, 1.0, 0.5, 0.25, 0.125]
TYPE_BY_VALUE = {4.0: "whole", 2.0: "half", 1.0: "quarter", 0.5: "eighth", 0.25: "16th", 0.125: "32nd"}
VALUE_BY_TYPE = {v: k for k, v in TYPE_BY_VALUE.items()}


def _aligned(pos: float, value: float) -> bool:
    return abs(pos / value - round(pos / value)) < EPS


def spell_value(start: float, gap: float, grid_q: float, max_value: float) -> tuple[float, int]:
    """Return (duration, dots) for a hit at `start` with `gap` free before the next one."""
    best: float | None = None
    for v in VALUES:
        if v > max_value + EPS:
            continue
        if v <= gap + EPS and _aligned(start, v):
            best = v
            break
    if best is None:
        best = min(0.125, max(gap, 0.125))

    remainder = gap - best
    dotted = best * 1.5
    if remainder < grid_q - EPS and dotted <= gap + EPS and dotted <= max_value * 1.5 + EPS and _aligned(start, best):
        return dotted, 1
    return best, 0


def rest_sequence(start: float, length: float, grid_q: float) -> list[tuple[float, float, int]]:
    """Fill `length` quarters with rests: [(offset, duration, dots), ...]."""
    out: list[tuple[float, float, int]] = []
    pos = start
    remaining = length
    guard = 0
    while remaining > EPS and guard < 32:
        guard += 1
        v, dots = spell_value(pos, remaining, grid_q, max_value=4.0)
        v = min(v, remaining)
        out.append((pos, v, dots))
        pos += v
        remaining -= v
    return out


def beat_unit_quarters(ts: TimeSignature) -> float:
    if ts.denominator == 8 and ts.numerator % 3 == 0:
        return 1.5
    return 4.0 / ts.denominator


def _assign_beams(items: list[NotationItem], beat_unit: float, bar_len: float) -> None:
    """Beam consecutive notes of value <= eighth inside the same beat.

    Chord members share an onset, so beaming is decided per *position*, not per item: otherwise a
    snare hitting with a hi-hat would break the hi-hat beam.
    """
    positions: list[tuple[float, list[NotationItem], bool, float]] = []
    by_start: dict[float, list[NotationItem]] = {}
    order: list[float] = []
    for it in items:
        key = round(it.start_quarters, 6)
        if key not in by_start:
            by_start[key] = []
            order.append(key)
        by_start[key].append(it)

    for key in order:
        group = by_start[key]
        notes = [it for it in group if it.kind in ("note", "tied_note")]
        is_note = bool(notes)
        value = max(VALUE_BY_TYPE.get(it.type, 1.0) * (1.5 if it.dots else 1.0) for it in group)
        positions.append((key, group, is_note, value))

    run: list[tuple[float, list[NotationItem], bool, float]] = []

    def flush() -> None:
        if len(run) >= 2:
            last = len(run) - 1
            for i, (_key, group, _is_note, _value) in enumerate(run):
                lvl1 = "begin" if i == 0 else ("end" if i == last else "continue")
                for it in group:
                    if it.kind == "rest":
                        continue
                    lvl2 = lvl1 if VALUE_BY_TYPE.get(it.type, 1.0) <= 0.25 + EPS else None
                    it.beam = BeamInfo(level1=lvl1, level2=lvl2)
        run.clear()

    prev_end: float | None = None
    for key, group, is_note, value in positions:
        can_beam = is_note and all(
            VALUE_BY_TYPE.get(it.type, 1.0) <= 0.5 + EPS for it in group if it.kind != "rest")
        contiguous = prev_end is None or abs(key - prev_end) < EPS
        same_beat = not run or int(key / beat_unit) == int(run[0][0] / beat_unit)

        if can_beam and contiguous and same_beat:
            run.append((key, group, is_note, value))
        else:
            flush()
            if can_beam:
                run.append((key, group, is_note, value))
        prev_end = key + value
    flush()


def build_measure(events: list[DrumEvent], number: int, start_seconds: float,
                  ts: TimeSignature, grid_q: float, profile: NotationProfile,
                  max_note_value: float) -> ScoreMeasure:
    bar_len = ts.bar_length_quarters
    voices: dict[str, list[NotationItem]] = {"up": [], "down": []}
    uncertain = False

    for voice_name, stem in (("up", "up"), ("down", "down")):
        placed: list[tuple[float, DrumEvent, object]] = []
        for ev in events:
            placement = profile.placement(ev.instrument_type)
            if placement.stem != stem:
                continue
            pos = ev.notation_position if ev.notation_position is not None else 0.0
            pos = min(max(pos, 0.0), bar_len - 1e-4)
            placed.append((pos, ev, placement))
            if ev.review_status == ReviewStatus.NEEDS_REVIEW:
                uncertain = True

        if not placed:
            placed = []   # an empty voice still gets a full-bar rest (standard drum engraving)

        # Merge simultaneous hits into chord groups; each event still yields its own NotationItem.
        placed.sort(key=lambda p: p[0])
        groups: list[tuple[float, list]] = []
        for pos, ev, placement in placed:
            if groups and abs(groups[-1][0] - pos) < 1e-4:
                groups[-1][1].append((ev, placement))
            else:
                groups.append((pos, [(ev, placement)]))

        items: list[NotationItem] = []
        cursor = 0.0
        for i, (pos, members) in enumerate(groups):
            if pos > cursor + EPS:
                for rpos, rdur, rdots in rest_sequence(cursor, pos - cursor, grid_q):
                    items.append(NotationItem(
                        kind="rest", staff_position="B4", notehead="normal", stem=stem,
                        start_quarters=round(rpos, 6), duration_quarters=round(rdur, 6),
                        type=TYPE_BY_VALUE.get(_canonical_value(rdur), "32nd"), dots=rdots,
                    ))
                cursor = pos

            next_pos = groups[i + 1][0] if i + 1 < len(groups) else bar_len
            gap = max(next_pos - pos, 0.125)
            value, dots = spell_value(pos, gap, grid_q, max_note_value)
            value = min(value, bar_len - pos)
            note_type = TYPE_BY_VALUE.get(_canonical_value(value), "32nd")

            for ev, placement in members:
                items.append(NotationItem(
                    kind="note",
                    event_id=ev.event_id,
                    instrument=ev.instrument_type,
                    staff_position=placement.staff_position,
                    notehead=placement.notehead,
                    stem=stem,
                    start_quarters=round(pos, 6),
                    duration_quarters=round(value, 6),
                    type=note_type,
                    dots=dots,
                    accent=ev.accent,
                    confidence=ev.confidence,
                    review_status=ev.review_status,
                    source=ev.source,
                    timestamp_seconds=ev.timestamp_seconds,
                    velocity=ev.velocity_estimate,
                ))
            cursor = pos + value

        if cursor < bar_len - EPS:
            for rpos, rdur, rdots in rest_sequence(cursor, bar_len - cursor, grid_q):
                items.append(NotationItem(
                    kind="rest", staff_position="B4", notehead="normal", stem=stem,
                    start_quarters=round(rpos, 6), duration_quarters=round(rdur, 6),
                    type=TYPE_BY_VALUE.get(_canonical_value(rdur), "32nd"), dots=rdots,
                ))

        items.sort(key=lambda it: (it.start_quarters, 0 if it.kind == "rest" else 1))
        _assign_beams(items, beat_unit_quarters(ts), bar_len)
        voices[voice_name] = items

    return ScoreMeasure(number=number, start_seconds=round(start_seconds, 4),
                        is_pickup=False, uncertain=uncertain, voices=voices)


def _canonical_value(v: float) -> float:
    """Snap a duration (possibly dotted) back to its base value for the `type` field."""
    for base in VALUES:
        if abs(v - base) < EPS or abs(v - base * 1.5) < EPS:
            return base
    return min(VALUES, key=lambda x: abs(x - v))


def build_score(events: Iterable[DrumEvent], bpm: float, ts: TimeSignature,
                phase_offset_seconds: float, title: str = "", artist: str = "",
                grid: str | None = None, profile_id: str | None = None) -> ScoreDocument:
    profile = get_profile(profile_id)
    grid_q = {"1/8": 0.5, "1/16": 0.25}.get(grid or settings.default_quantise_grid, 0.25)
    events = list(events)

    measures: list[ScoreMeasure] = []
    if events:
        max_measure = max((ev.measure_number or 1) for ev in events)
        for m in range(1, max_measure + 1):
            in_bar = [ev for ev in events if (ev.measure_number or 1) == m]
            measures.append(build_measure(
                in_bar, m,
                measure_start_seconds(m, bpm, ts, phase_offset_seconds),
                ts, grid_q, profile, settings.max_drum_note_value_quarters,
            ))

        # A first bar whose events all sit late is a pickup bar.
        if measures:
            first = measures[0]
            starts = [it.start_quarters for voice in first.voices.values() for it in voice
                      if it.kind == "note"]
            if starts and min(starts) >= ts.bar_length_quarters / 2 and len(starts) <= 3:
                first.is_pickup = True

    legend = [
        LegendEntry(instrument=p.instrument, label=p.label, notehead=p.notehead,
                    staff_position=p.staff_position, stem=p.stem,
                    confidence_policy=p.confidence_policy)
        for p in profile.placements
        if p.instrument != Instrument.UNKNOWN
    ]

    statistics = {
        "total_events": len(events),
        "needs_review": sum(1 for e in events if e.review_status == ReviewStatus.NEEDS_REVIEW),
        "human_edited": sum(1 for e in events if e.source.value == "human"),
        "measures": len(measures),
    }

    return ScoreDocument(
        title=title, artist=artist,
        tempo_bpm=bpm, time_signature=ts,
        notation_profile_id=profile.id,
        quantise_grid=grid or settings.default_quantise_grid,
        legend=legend, measures=measures, statistics=statistics,
    )
