"""Render a sample drum score to PDF + PNG.

Useful for checking notation output without running the whole app:

    .venv/bin/python backend/scripts/render_sample.py
"""
from __future__ import annotations

import subprocess
import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND))

from app.core.models import DrumEvent, Instrument, ReviewStatus, TimeSignature  # noqa: E402
from app.services.beat_alignment import align_events  # noqa: E402
from app.services.musicxml_export import build_musicxml  # noqa: E402
from app.services.notation_generation import build_score  # noqa: E402
from app.services.pdf_export import export_pdf, find_musescore  # noqa: E402

DOCS = BACKEND.parent / "docs"


def sample_events() -> list[DrumEvent]:
    """4 bars of a rock beat with a tom fill — deliberately includes every notehead type."""
    beat = 0.5  # seconds per beat at 120 BPM
    evs: list[DrumEvent] = []
    for bar in range(4):
        base = bar * 2.0
        for i in range(8):
            inst = Instrument.RIDE if bar == 2 else Instrument.HIHAT_CLOSED
            evs.append(DrumEvent(timestamp_seconds=base + i * beat / 2,
                                 instrument_type=inst, confidence=0.92))
        for b, inst in ((0, Instrument.KICK), (1, Instrument.SNARE),
                        (2, Instrument.KICK), (2.5, Instrument.KICK), (3, Instrument.SNARE)):
            evs.append(DrumEvent(timestamp_seconds=base + b * beat,
                                 instrument_type=inst, confidence=0.9))
    evs.append(DrumEvent(timestamp_seconds=0.0, instrument_type=Instrument.CRASH, confidence=0.88))
    evs.append(DrumEvent(timestamp_seconds=3.0, instrument_type=Instrument.HIHAT_OPEN,
                         confidence=0.62, review_status=ReviewStatus.NEEDS_REVIEW))
    for t, inst in ((6.0, Instrument.TOM_FLOOR), (6.25, Instrument.TOM_MID),
                    (6.5, Instrument.TOM_HIGH), (6.75, Instrument.TOM_HIGH)):
        evs.append(DrumEvent(timestamp_seconds=t, instrument_type=inst, confidence=0.7))
    return evs


def main() -> None:
    ts = TimeSignature(numerator=4, denominator=4)
    evs = sample_events()
    align_events(evs, bpm=120.0, ts=ts, phase_offset_seconds=0.0, grid="1/16")
    score = build_score(evs, bpm=120.0, ts=ts, phase_offset_seconds=0.0,
                        title="Rock Beat Study", artist="ChankArts Music Academy")

    DOCS.mkdir(exist_ok=True)
    xml_path = DOCS / "sample_score.musicxml"
    xml_path.write_text(build_musicxml(score), encoding="utf-8")

    pdf_path, engine = export_pdf(score, DOCS / "sample_score.pdf")
    print(f"PDF  : {pdf_path}  (engine: {engine}, {pdf_path.stat().st_size} bytes)")
    print(f"XML  : {xml_path}")
    print(f"Score: {len(score.measures)} measures, {score.statistics}")

    ms = find_musescore()
    if ms:
        subprocess.run([ms, "-o", str(DOCS / "sample_score.png"), "-r", "150", str(xml_path)],
                       capture_output=True, timeout=180)
        pages = sorted(DOCS.glob("sample_score*.png"))
        if pages:
            print(f"PNG  : {pages[0]}")


if __name__ == "__main__":
    main()
