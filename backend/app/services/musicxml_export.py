"""MusicXML generation (Blueprint §8, §11).

The score model is exported as MusicXML 3.1 `score-partwise` with an *unpitched* percussion part:

  * `<unpitched><display-step>/<display-octave>` positions each hit on the staff. In percussion
    clef these are interpreted like treble clef (verified against the MusicXML 4.x tutorial).
  * `<notehead>` distinguishes instruments that share a staff position (x, circle x, diamond,
    triangle, square) — exactly what drum notation needs.

MusicXML is currently an internal artefact feeding the print pipeline; the product export button
delivers PDF (Blueprint §11). MusicXML/MIDI export stays a future option.
"""
from __future__ import annotations

import xml.etree.ElementTree as ET
from xml.dom import minidom

from ..core.models import Instrument, NotationItem, ScoreDocument, TimeSignature
from ..core.notation_profile import get_profile

DIVISIONS = 8  # eighth = 4, quarter = 8 -> 32nd notes fit exactly

MIDI_PITCH = {
    Instrument.KICK: 36,
    Instrument.SNARE: 38,
    Instrument.HIHAT_CLOSED: 42,
    Instrument.HIHAT_OPEN: 46,
    Instrument.HIHAT_PEDAL: 44,
    Instrument.TOM_HIGH: 50,
    Instrument.TOM_MID: 47,
    Instrument.TOM_FLOOR: 41,
    Instrument.CRASH: 49,
    Instrument.RIDE: 51,
    Instrument.RIDE_BELL: 53,
    Instrument.SPLASH: 55,
    Instrument.CHINA: 52,
    Instrument.RIMSHOT: 37,
    Instrument.CROSS_STICK: 37,
    Instrument.UNKNOWN: 38,
}

NOTEHEAD_XML = {
    "normal": "normal",
    "x": "x",
    "circle_x": "circle x",
    "diamond": "diamond",
    "triangle": "triangle",
    "square": "square",
}

TYPE_XML = {"whole": "whole", "half": "half", "quarter": "quarter",
            "eighth": "eighth", "16th": "16th", "32nd": "32nd"}


def _wrap_legend(entries: list[str], width: int = 96) -> list[str]:
    """Split legend entries across short lines so nothing runs off the page."""
    lines: list[str] = []
    current = ""
    for entry in entries:
        candidate = f"{current}   ·   {entry}" if current else entry
        if len(candidate) > width and current:
            lines.append(current)
            current = entry
        else:
            current = candidate
    if current:
        lines.append(current)
    return lines


def _split_position(pos: str) -> tuple[str, int]:
    return pos[0].upper(), int(pos[-1])


def _duration_quarters(item: NotationItem) -> float:
    return item.duration_quarters


def build_musicxml(score: ScoreDocument, include_header: bool = True,
                   include_legend: bool = True, include_footer: bool = True) -> str:
    root = ET.Element("score-partwise", version="3.1")

    work = ET.SubElement(root, "work")
    ET.SubElement(work, "work-title").text = score.title or "Untitled"
    ET.SubElement(root, "movement-title").text = score.title or "Untitled"

    ident = ET.SubElement(root, "identification")
    if score.artist:
        creator = ET.SubElement(ident, "creator", type="composer")
        creator.text = score.artist
    encoding = ET.SubElement(ident, "encoding")
    ET.SubElement(encoding, "software").text = "BeatScribe — Drum Transcription & Notation (ChankArts Digital Labs)"
    ET.SubElement(encoding, "supports", element="notehead", type="yes")

    if include_header:
        # NOTE (validated by rendering, see docs/PHASE_0_FEASIBILITY.md §6.5):
        # MuseScore (a) stacks multiple <credit> elements on top of each other and (b) suppresses
        # its automatic title block entirely as soon as any <credit> is present. The reliable
        # mechanisms are work-title/movement-title (score title), identification/creator
        # (composer) and <words> directions (controlled positions). So: no credits at all.
        pass

    legend_lines: list[str] = []
    if include_legend:
        profile = get_profile(score.notation_profile_id)
        entries = [f"{p.label} {p.staff_position} ({p.notehead})" for p in profile.placements
                   if p.instrument != Instrument.UNKNOWN]
        legend_lines = _wrap_legend(entries, width=96)

    part_list = ET.SubElement(root, "part-list")
    score_part = ET.SubElement(part_list, "score-part", id="P1")
    ET.SubElement(score_part, "part-name").text = "Drum Set"
    profile = get_profile(score.notation_profile_id)
    for placement in profile.placements:
        if placement.instrument == Instrument.UNKNOWN:
            continue
        sid = f"P1-{placement.instrument.value}"
        si = ET.SubElement(score_part, "score-instrument", id=sid)
        ET.SubElement(si, "instrument-name").text = placement.label
        mi = ET.SubElement(score_part, "midi-instrument", id=sid)
        ET.SubElement(mi, "midi-channel").text = "10"
        ET.SubElement(mi, "midi-program").text = "1"
        ET.SubElement(mi, "midi-unpitched").text = str(
            MIDI_PITCH.get(placement.instrument, 38))

    part = ET.SubElement(root, "part", id="P1")

    for idx, measure in enumerate(score.measures):
        m = ET.SubElement(part, "measure", number=str(measure.number))
        if idx == 0:
            attrs = ET.SubElement(m, "attributes")
            ET.SubElement(attrs, "divisions").text = str(DIVISIONS)
            key = ET.SubElement(attrs, "key")
            ET.SubElement(key, "fifths").text = "0"
            time = ET.SubElement(attrs, "time")
            ET.SubElement(time, "beats").text = str(score.time_signature.numerator)
            ET.SubElement(time, "beat-type").text = str(score.time_signature.denominator)
            clef = ET.SubElement(attrs, "clef")
            ET.SubElement(clef, "sign").text = "percussion"
            ET.SubElement(clef, "line").text = "2"

            # Subtitle sits above the tempo mark; directions are stacked in insertion order.
            if include_header:
                sub = ET.SubElement(m, "direction", placement="above")
                sdt = ET.SubElement(sub, "direction-type")
                swords = ET.SubElement(sdt, "words", font_size="10")
                swords.text = (f"BeatScribe  ·  Drum Transcription & Notation  ·  "
                               f"{score.tempo_bpm:g} BPM  ·  {score.time_signature}")

            direction = ET.SubElement(m, "direction", placement="above")
            dt = ET.SubElement(direction, "direction-type")
            metronome = ET.SubElement(dt, "metronome", parentheses="no")
            ET.SubElement(metronome, "beat-unit").text = "quarter"
            ET.SubElement(metronome, "per-minute").text = f"{score.tempo_bpm:g}"
            ET.SubElement(direction, "sound", tempo=f"{score.tempo_bpm:g}")

            if legend_lines:
                for i, line in enumerate(legend_lines):
                    legend_dir = ET.SubElement(m, "direction", placement="below")
                    ldt = ET.SubElement(legend_dir, "direction-type")
                    words = ET.SubElement(ldt, "words", font_size="8")
                    words.text = ("Instrument legend:  " if i == 0 else "") + line

            if include_header:
                # Brand block, kept to short lines so nothing runs off the page.
                for line in ("From audio to notation.",
                             "A ChankArts product  ·  Developed by ChankArts Digital Labs",
                             "© 2026 Chanakya Shukla"):
                    brand = ET.SubElement(m, "direction", placement="below")
                    bdt = ET.SubElement(brand, "direction-type")
                    bwords = ET.SubElement(bdt, "words", font_size="8", font_style="italic")
                    bwords.text = line

        _write_voice(m, measure.voices.get("up", []), "1", score.time_signature)
        backup = None
        down_items = measure.voices.get("down", [])
        if down_items:
            backup = ET.SubElement(m, "backup")
            ET.SubElement(backup, "duration").text = str(
                int(round(score.time_signature.bar_length_quarters * DIVISIONS)))
            _write_voice(m, down_items, "2", score.time_signature)

    xml_bytes = ET.tostring(root, encoding="unicode")
    pretty = minidom.parseString(xml_bytes).toprettyxml(indent="  ")
    return '<?xml version="1.0" encoding="UTF-8"?>\n' + \
        pretty.replace('<?xml version="1.0" ?>', "").lstrip()


def _write_voice(measure_el: ET.Element, items: list[NotationItem], voice: str,
                 ts: TimeSignature) -> None:
    # Chord notes share the first note's <chord/> marker.
    seen_starts: set[float] = set()
    for item in sorted(items, key=lambda it: (it.start_quarters, it.kind == "rest")):
        note = ET.SubElement(measure_el, "note")
        if item.kind != "rest" and item.start_quarters in seen_starts:
            ET.SubElement(note, "chord")
        if item.kind == "rest":
            ET.SubElement(note, "rest")
        else:
            seen_starts.add(item.start_quarters)
            step, octave = _split_position(item.staff_position)
            unp = ET.SubElement(note, "unpitched")
            ET.SubElement(unp, "display-step").text = step
            ET.SubElement(unp, "display-octave").text = str(octave)
            inst_id = f"P1-{(item.instrument or Instrument.UNKNOWN).value}"
            ET.SubElement(note, "instrument", id=inst_id)

        dur = int(round(item.duration_quarters * DIVISIONS))
        ET.SubElement(note, "duration").text = str(max(1, dur))
        if item.tie_forward:
            ET.SubElement(note, "tie", type="start")
        ET.SubElement(note, "voice").text = voice
        ET.SubElement(note, "type").text = TYPE_XML.get(item.type, "quarter")
        for _ in range(item.dots):
            ET.SubElement(note, "dot")
        if item.kind != "rest":
            ET.SubElement(note, "stem").text = item.stem
            ET.SubElement(note, "notehead",
                          filled="yes" if item.type not in ("whole", "half") else "no").text = \
                NOTEHEAD_XML.get(item.notehead, "normal")

        if item.beam.level1:
            b1 = ET.SubElement(note, "beam", number="1")
            b1.text = item.beam.level1
        if item.beam.level2:
            b2 = ET.SubElement(note, "beam", number="2")
            b2.text = item.beam.level2

        if item.accent:
            notations = ET.SubElement(note, "notations")
            ET.SubElement(notations, "articulations")
            artic = notations.find("articulations")
            ET.SubElement(artic, "accent")
        if item.tie_forward:
            notations = note.find("notations")
            if notations is None:
                notations = ET.SubElement(note, "notations")
            ET.SubElement(notations, "tied", type="start")
