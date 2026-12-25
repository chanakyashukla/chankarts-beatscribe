"""Unit tests: rhythm spelling, alignment, notation, MusicXML.

These are the musically load-bearing parts of the product: if these are wrong, the score is wrong
even when the AI is right.
"""
from __future__ import annotations

import xml.etree.ElementTree as ET

import pytest

from app.core.models import DrumEvent, Instrument, TimeSignature
from app.services.beat_alignment import align_events, estimate_grid_phase
from app.services.musicxml_export import build_musicxml
from app.services.notation_generation import build_score, rest_sequence, spell_value


# --- rhythm spelling ---------------------------------------------------------------

def test_spell_value_prefers_simple_values():
    # A hit on the beat with 2 beats of space is written as a quarter (drums cap at a quarter).
    value, dots = spell_value(0.0, 2.0, 0.25, max_value=1.0)
    assert (value, dots) == (1.0, 0)


def test_spell_value_respects_grid_alignment():
    # A hit on an offbeat 8th cannot be a quarter: it must be an eighth.
    value, dots = spell_value(0.5, 1.0, 0.25, max_value=1.0)
    assert (value, dots) == (0.5, 0)


def test_spell_value_uses_dots_only_when_necessary():
    # 0.375 gap on the 1/16 grid: the leftover would be finer than the grid -> dotted 16th.
    value, dots = spell_value(0.0, 0.375, 0.25, max_value=1.0)
    assert (value, dots) == (0.375, 1)
    # A clean half-beat gap stays undotted for readability.
    value, dots = spell_value(0.0, 0.75, 0.25, max_value=1.0)
    assert (value, dots) == (0.5, 0)


def test_rest_sequence_fills_exactly():
    seq = rest_sequence(1.0, 2.0, 0.25)
    assert sum(v for _, v, _ in seq) == pytest.approx(2.0)
    assert seq[0][0] == pytest.approx(1.0)


# --- alignment ---------------------------------------------------------------------

def test_align_events_places_hits_in_the_right_bar():
    # 120 BPM -> one beat = 0.5 s, one bar of 4/4 = 2.0 s.
    ts = TimeSignature(numerator=4, denominator=4)
    events = [DrumEvent(timestamp_seconds=t, instrument_type=Instrument.KICK)
              for t in (0.0, 1.0, 2.0, 2.75)]
    align_events(events, bpm=120.0, ts=ts, phase_offset_seconds=0.0, grid="1/16")

    assert [e.measure_number for e in events] == [1, 1, 2, 2]
    assert events[0].notation_position == pytest.approx(0.0)
    assert events[1].notation_position == pytest.approx(2.0)   # 1.0 s = beat 3 = 2 quarters in
    assert events[3].notation_position == pytest.approx(1.5)   # 2.75 s -> bar 2, 1.5 quarters


def test_alignment_preserves_raw_timing():
    ts = TimeSignature(numerator=4, denominator=4)
    events = [DrumEvent(timestamp_seconds=0.03, instrument_type=Instrument.SNARE)]
    align_events(events, bpm=120.0, ts=ts, phase_offset_seconds=0.0, grid="1/16")
    assert events[0].timestamp_seconds == pytest.approx(0.03)        # untouched
    assert events[0].timing_deviation_ms == pytest.approx(30.0, abs=1.0)  # 30 ms early
    assert events[0].notation_position == pytest.approx(0.0)


def test_grid_phase_detection():
    # 120 BPM, bar = 2 s. Downbeat accents at 0.25 s, plus offbeat events elsewhere.
    accents = [0.25 + 2.0 * k for k in range(4)]
    others = [0.75 + 0.5 * k for k in range(10)]
    times = sorted(set(accents + others))
    weights = [3.0 if t in accents else 1.0 for t in times]
    phase = estimate_grid_phase(times, bpm=120.0, bar_quarters=4.0, weights=weights)
    assert phase == pytest.approx(0.25, abs=0.06)


# --- notation ----------------------------------------------------------------------

def _events_for_pattern() -> list[DrumEvent]:
    """Rock beat: kick 1 & 3, snare 2 & 4, eighth hats — 2 bars at 120 BPM (1 bar = 2.0 s)."""
    ts = TimeSignature(numerator=4, denominator=4)
    beat = 0.5  # seconds per beat at 120 BPM
    evs: list[DrumEvent] = []
    for bar in range(2):
        base = bar * 2.0
        for i in range(8):
            evs.append(DrumEvent(timestamp_seconds=base + i * beat / 2,
                                 instrument_type=Instrument.HIHAT_CLOSED, confidence=0.9))
        for b, inst in ((0, Instrument.KICK), (1, Instrument.SNARE),
                        (2, Instrument.KICK), (3, Instrument.SNARE)):
            evs.append(DrumEvent(timestamp_seconds=base + b * beat,
                                 instrument_type=inst, confidence=0.9))
    align_events(evs, bpm=120.0, ts=ts, phase_offset_seconds=0.0, grid="1/16")
    return evs


def test_score_contains_every_event_exactly_once():
    evs = _events_for_pattern()
    score = build_score(evs, bpm=120.0, ts=TimeSignature(numerator=4, denominator=4),
                        phase_offset_seconds=0.0, title="Test", artist="Tester")
    rendered = [it for m in score.measures for v in m.voices.values() for it in v
                if it.kind == "note"]
    assert len(rendered) == len(evs)
    assert {it.event_id for it in rendered} == {e.event_id for e in evs}


def test_score_uses_the_configured_noteheads():
    evs = _events_for_pattern()
    score = build_score(evs, bpm=120.0, ts=TimeSignature(numerator=4, denominator=4),
                        phase_offset_seconds=0.0)
    by_inst = {}
    for m in score.measures:
        for v in m.voices.values():
            for it in v:
                if it.kind == "note" and it.instrument:
                    by_inst.setdefault(it.instrument, it)
    assert by_inst[Instrument.HIHAT_CLOSED].notehead == "x"
    assert by_inst[Instrument.HIHAT_CLOSED].staff_position == "G5"
    assert by_inst[Instrument.KICK].notehead == "normal"
    assert by_inst[Instrument.KICK].staff_position == "F4"
    assert by_inst[Instrument.KICK].stem == "down"
    assert by_inst[Instrument.SNARE].staff_position == "C5"


def _voice_coverage(items) -> float:
    """Total notated time of a voice, counting chord members once (they share a time slot)."""
    seen: dict[float, float] = {}
    for it in items:
        key = round(it.start_quarters, 6)
        seen[key] = max(seen.get(key, 0.0), it.duration_quarters)
    return sum(seen.values())


def test_measures_are_correctly_bounded():
    evs = _events_for_pattern()
    score = build_score(evs, bpm=120.0, ts=TimeSignature(numerator=4, denominator=4),
                        phase_offset_seconds=0.0)
    assert len(score.measures) == 2
    for m in score.measures:
        for voice_items in m.voices.values():
            assert _voice_coverage(voice_items) == pytest.approx(4.0), \
                "each measure must be filled exactly"


def test_hihat_beams_are_assigned():
    evs = _events_for_pattern()
    score = build_score(evs, bpm=120.0, ts=TimeSignature(numerator=4, denominator=4),
                        phase_offset_seconds=0.0)
    up = score.measures[0].voices["up"]
    beamed = [it for it in up if it.kind == "note" and it.beam.level1]
    assert beamed, "eighth-note hi-hats should be beamed"
    assert beamed[0].beam.level1 == "begin"


# --- MusicXML ----------------------------------------------------------------------

def test_musicxml_is_valid_and_maps_instruments():
    evs = _events_for_pattern()
    score = build_score(evs, bpm=120.0, ts=TimeSignature(numerator=4, denominator=4),
                        phase_offset_seconds=0.0, title="Test Song", artist="Tester")
    xml = build_musicxml(score)

    root = ET.fromstring(xml.split("?>", 1)[-1])
    assert root.tag == "score-partwise"
    noteheads = {n.text for n in root.iter("notehead")}
    assert "x" in noteheads and "normal" in noteheads

    steps = {(u.find("display-step").text, u.find("display-octave").text)
             for u in root.iter("unpitched")}
    assert ("G", "5") in steps      # hi-hat above the staff
    assert ("F", "4") in steps      # kick, bottom space
    assert ("C", "5") in steps      # snare, third space

    clef = root.find(".//clef")
    assert clef.find("sign").text == "percussion"

    metronome = root.find(".//metronome/per-minute")
    assert metronome is not None and float(metronome.text) == 120.0


def test_musicxml_rests_fill_the_bar():
    evs = [DrumEvent(timestamp_seconds=0.0, instrument_type=Instrument.KICK, confidence=0.9)]
    ts = TimeSignature(numerator=4, denominator=4)
    align_events(evs, bpm=120.0, ts=ts, phase_offset_seconds=0.0, grid="1/16")
    score = build_score(evs, bpm=120.0, ts=ts, phase_offset_seconds=0.0)
    xml = build_musicxml(score)
    root = ET.fromstring(xml.split("?>", 1)[-1])

    # Each voice must fill the bar exactly (chord members share a time slot and are skipped).
    for voice in ("1", "2"):
        total = 0
        for note in root.iter("note"):
            if note.find("voice") is None or note.find("voice").text != voice:
                continue
            if note.find("chord") is not None:
                continue
            total += int(note.find("duration").text)
        assert total == 32, f"voice {voice} must sum to 4 quarters at divisions=8"
