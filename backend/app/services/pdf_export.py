"""Stage 6 — printable PDF export (Blueprint §11).

Two engines, both driven by the *same* score model:

  1. `musescore` — MusicXML -> MuseScore CLI converter mode -> vector PDF. Publication-grade
     engraving, multipage, measure numbers, page numbers.
  2. `builtin`   — a self-contained PDF engraver (reportlab) so the product still exports when
     MuseScore is not installed. Simpler engraving, same musical content.

Whichever engine runs, the PDF carries BeatScribe branding, title/artist, BPM, time signature,
the instrument legend, measure numbers and page numbers.
"""
from __future__ import annotations

import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from ..config import settings
from ..core.models import ScoreDocument
from .musicxml_export import build_musicxml


class ExportError(Exception):
    pass


# --------------------------------------------------------------------------------------
# Engine detection
# --------------------------------------------------------------------------------------

_MUSESCORE_CANDIDATES = [
    "/Applications/MuseScore 4.app/Contents/MacOS/mscore",
    "/Applications/MuseScore 3.app/Contents/MacOS/mscore",
    os.path.expanduser("~/Applications/MuseScore 4.app/Contents/MacOS/mscore"),
    os.path.expanduser("~/Applications/MuseScore 3.app/Contents/MacOS/mscore"),
]


def find_musescore() -> str | None:
    if settings.musescore_path and Path(settings.musescore_path).exists():
        return settings.musescore_path
    for cand in _MUSESCORE_CANDIDATES:
        if Path(cand).exists():
            return cand
    for name in ("mscore", "musescore4", "musescore3", "mscore4portable"):
        found = shutil.which(name)
        if found:
            return found
    return None


def available_engines() -> dict:
    ms = find_musescore()
    return {
        "id": "musescore" if ms else "builtin",
        "available": True,
        "musescore_path": ms,
        "fallback": "builtin",
        "description": ("MuseScore Studio CLI (vector PDF, publication engraving)" if ms
                        else "Built-in BeatScribe PDF engraver (MuseScore not detected)"),
    }


# --------------------------------------------------------------------------------------
# Public API
# --------------------------------------------------------------------------------------

def export_pdf(score: ScoreDocument, out_path: Path, *, include_legend: bool = True,
               include_header: bool = True) -> tuple[Path, str]:
    """Write a printable PDF. Returns (path, engine_id)."""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    ms = find_musescore()
    if ms:
        try:
            return _export_via_musescore(score, out_path, ms, include_legend, include_header), "musescore"
        except Exception as exc:  # noqa: BLE001
            # Fall through to the built-in engine rather than failing the user's export,
            # but never hide why the preferred engine was abandoned.
            print(f"[pdf_export] MuseScore engine failed, using built-in engine: {exc}", flush=True)
    return _export_builtin(score, out_path, include_legend, include_header), "builtin"


# --------------------------------------------------------------------------------------
# MuseScore engine
# --------------------------------------------------------------------------------------

def _export_via_musescore(score: ScoreDocument, out_path: Path, ms: str,
                          include_legend: bool, include_header: bool) -> Path:
    xml = build_musicxml(score, include_header=include_header, include_legend=include_legend)
    with tempfile.TemporaryDirectory(prefix="chankarts_pdf_") as tmp:
        xml_path = Path(tmp) / "score.musicxml"
        xml_path.write_text(xml, encoding="utf-8")
        env = dict(os.environ)
        # Qt's "offscreen" platform is needed for headless Linux, but it makes MuseScore fail to
        # start on macOS. Only force it where it is actually required.
        if sys.platform.startswith("linux"):
            env.setdefault("QT_QPA_PLATFORM", "offscreen")
        proc = subprocess.run(
            [ms, "-o", str(out_path), str(xml_path)],
            capture_output=True, text=True, timeout=180, env=env,
        )
        if not out_path.exists():
            raise ExportError(
                "MuseScore could not render the score: " + (proc.stderr or proc.stdout or "unknown error")
            )
    return out_path


# --------------------------------------------------------------------------------------
# Built-in engraving engine
# --------------------------------------------------------------------------------------

def _export_builtin(score: ScoreDocument, out_path: Path,
                    include_legend: bool, include_header: bool) -> Path:
    try:
        from reportlab.lib.pagesizes import A4
        from reportlab.lib.units import mm
        from reportlab.pdfgen import canvas as rl_canvas
    except ImportError as exc:  # pragma: no cover
        raise ExportError(
            "No PDF engine available: install MuseScore Studio, or `pip install reportlab`."
        ) from exc

    page_w, page_h = A4
    margin_x = 18 * mm
    # Top of the *music area*. 42 mm of headroom leaves room for the title block, which was
    # previously drawn above the page edge (off-page) in this engine.
    top_y = page_h - 42 * mm
    staff_spacing = 6.5 * mm        # distance between staff lines
    systems_per_page = 5
    measures_per_system = 4

    c = rl_canvas.Canvas(str(out_path), pagesize=A4)
    c.setTitle(score.title or "BeatScribe")
    if score.artist:
        c.setAuthor(score.artist)
    c.setCreator("BeatScribe — ChankArts Digital Labs")

    # Staff positions (treble-clef naming) -> line index from the bottom of a 5-line staff.
    POSITIONS = {"D4": -2, "E4": -1, "F4": 0, "G4": 1, "A4": 2, "B4": 3, "C5": 4,
                 "D5": 5, "E5": 6, "F5": 7, "G5": 8, "A5": 9, "B4R": 3}

    def y_for(pos: str, staff_top: float) -> float:
        idx = POSITIONS.get(pos, 3)
        return staff_top - (idx * staff_spacing / 2.0)

    def draw_notehead(x: float, y: float, shape: str, size: float) -> None:
        c.setLineWidth(1.1)
        if shape == "x":
            c.line(x - size, y - size, x + size, y + size)
            c.line(x - size, y + size, x + size, y - size)
        elif shape == "circle_x":
            c.circle(x, y, size * 1.25, stroke=1, fill=0)
            c.line(x - size * 0.7, y - size * 0.7, x + size * 0.7, y + size * 0.7)
            c.line(x - size * 0.7, y + size * 0.7, x + size * 0.7, y - size * 0.7)
        elif shape == "diamond":
            p = c.beginPath()
            p.moveTo(x, y + size * 1.3)
            p.lineTo(x + size, y)
            p.lineTo(x, y - size * 1.3)
            p.lineTo(x - size, y)
            p.close()
            c.drawPath(p, stroke=1, fill=1)
        elif shape == "triangle":
            p = c.beginPath()
            p.moveTo(x, y + size * 1.3)
            p.lineTo(x + size, y - size * 0.9)
            p.lineTo(x - size, y - size * 0.9)
            p.close()
            c.drawPath(p, stroke=1, fill=1)
        else:  # normal oval notehead
            c.saveState()
            c.translate(x, y)
            c.rotate(-20)
            c.ellipse(-size * 1.15, -size * 0.85, size * 1.15, size * 0.85, stroke=1, fill=1)
            c.restoreState()

    def draw_staff(y_top: float, width: float) -> None:
        c.setLineWidth(0.7)
        for i in range(5):
            y = y_top - i * staff_spacing
            c.line(margin_x, y, margin_x + width, y)

    def draw_clef(x: float, y_top: float) -> None:
        # Percussion clef: two thick vertical bars.
        c.setLineWidth(2.2)
        y0 = y_top - staff_spacing / 2
        y1 = y_top - staff_spacing * 3.5
        c.line(x, y0, x, y1)
        c.line(x + 3.2, y0, x + 3.2, y1)
        c.setLineWidth(0.7)

    def draw_system(sys_index: int, measures_slice: list, page: int, total_pages: int) -> None:
        nonlocal top_y
        staff_top = top_y - (sys_index % systems_per_page) * (staff_spacing * 6.2) - 22 * mm
        width = page_w - 2 * margin_x
        draw_staff(staff_top, width)
        draw_clef(margin_x + 4, staff_top)

        x0 = margin_x + 22
        usable = width - 34
        cell = usable / max(1, len(measures_slice))

        # time signature on the first system
        if sys_index % systems_per_page == 0 and measures_slice:
            c.setFont("Times-Bold", 18)
            c.drawString(margin_x + 12, staff_top - staff_spacing * 1.9,
                         str(score.time_signature.numerator))
            c.drawString(margin_x + 12, staff_top - staff_spacing * 3.1,
                         str(score.time_signature.denominator))
            c.setFont("Times-Roman", 9)

        for mi, measure in enumerate(measures_slice):
            left = x0 + mi * cell
            # bar line
            c.setLineWidth(0.7)
            c.line(left, staff_top, left, staff_top - staff_spacing * 4)
            c.setFont("Helvetica", 6)
            c.setFillColorRGB(0.35, 0.35, 0.35)
            c.drawString(left + 1, staff_top + 3, str(measure.number))
            c.setFillColorRGB(0, 0, 0)

            bar_len = score.time_signature.bar_length_quarters
            items = [it for v in measure.voices.values() for it in v]
            stems: dict[tuple, list] = {}
            for it in items:
                if it.kind == "rest":
                    continue
                key = (round(it.start_quarters, 4), it.stem)
                stems.setdefault(key, []).append(it)

            for (start, stem), group in stems.items():
                x = left + (start / bar_len) * cell
                y = y_for(group[0].staff_position, staff_top)
                draw_notehead(x, y, group[0].notehead, 2.1)
                stem_len = staff_spacing * 1.7
                c.setLineWidth(1.0)
                if stem == "up":
                    c.line(x + 2.0, y, x + 2.0, y + stem_len)
                else:
                    c.line(x - 2.0, y, x - 2.0, y - stem_len)

                # beams within a beat
                dur = group[0].duration_quarters
                if dur <= 0.5 + 1e-6 and group[0].beam.level1:
                    nxt = (start + dur, stem)
                    if nxt in stems:
                        x2 = left + (nxt[0] / bar_len) * cell
                        y2 = y_for(stems[nxt][0].staff_position, staff_top)
                        beam_y1 = y + stem_len if stem == "up" else y - stem_len
                        beam_y2 = y2 + stem_len if stem == "up" else y2 - stem_len
                        c.setLineWidth(3.0)
                        c.line(x + 2.0, beam_y1, x2 + 2.0, beam_y2)
                        if dur <= 0.25 + 1e-6:
                            off = 2.6
                            c.line(x + 2.0, beam_y1 - (off if stem == "up" else -off),
                                   x2 + 2.0, beam_y2 - (off if stem == "up" else -off))
                        c.setLineWidth(1.0)

            # rests
            for it in measure.voices.get("down", []) + measure.voices.get("up", []):
                if it.kind != "rest":
                    continue
                x = left + (it.start_quarters / bar_len) * cell
                y = staff_top - staff_spacing * 2
                c.setLineWidth(2.4)
                if it.type in ("whole", "half"):
                    c.rect(x - 3, y - staff_spacing * 0.35, 7, staff_spacing * 0.45, stroke=1, fill=1)
                else:
                    c.line(x - 2, y, x + 2, y - staff_spacing * 0.6)
                c.setLineWidth(0.7)

        # closing bar line
        end_x = x0 + len(measures_slice) * cell
        c.setLineWidth(0.7)
        c.line(end_x, staff_top, end_x, staff_top - staff_spacing * 4)

    # --- pagination -------------------------------------------------------------
    all_measures = score.measures
    chunks: list[list] = []
    for i in range(0, len(all_measures), measures_per_system):
        chunks.append(all_measures[i:i + measures_per_system])

    total_pages = max(1, (len(chunks) + systems_per_page - 1) // systems_per_page)
    page = 1
    for ci, chunk in enumerate(chunks):
        if ci > 0 and ci % systems_per_page == 0:
            _draw_footer(c, page, total_pages, page_w, mm)
            c.showPage()
            page += 1
        if ci % systems_per_page == 0:
            _draw_header(c, score, page, page_w, margin_x, top_y,
                         include_header, include_legend, staff_spacing, mm)
        draw_system(ci, chunk, page, total_pages)

    _draw_footer(c, page, total_pages, page_w, mm)
    c.save()
    return out_path


def _draw_header(c, score: ScoreDocument, page: int, page_w: float, margin_x: float,
                 top_y: float, include_header: bool, include_legend: bool,
                 staff_spacing: float, mm) -> None:
    if include_header:
        # Product identity line (BeatScribe), then the piece itself.
        c.setFont("Helvetica", 7.6)
        c.setFillColorRGB(0.38, 0.38, 0.38)
        c.drawCentredString(page_w / 2, top_y + 34 * mm,
                            "BEATSCRIBE   ·   DRUM TRANSCRIPTION & NOTATION")
        c.setFillColorRGB(0, 0, 0)
        c.setFont("Times-Bold", 15)
        c.drawCentredString(page_w / 2, top_y + 28 * mm, score.title or "Untitled")
        c.setFont("Times-Roman", 10)
        if score.artist:
            c.drawCentredString(page_w / 2, top_y + 23 * mm, score.artist)
        c.setFont("Helvetica", 8)
        c.drawString(margin_x, top_y + 18 * mm, f"{score.tempo_bpm:g} BPM")
        c.drawRightString(page_w - margin_x, top_y + 18 * mm, str(score.time_signature))
    if include_legend and score.legend:
        c.setFont("Helvetica", 6.4)
        text = "   ·   ".join(f"{e.label} ({e.staff_position}, {e.notehead})" for e in score.legend)
        c.drawString(margin_x, top_y + 11 * mm, text[:170])


def _draw_footer(c, page: int, total_pages: int, page_w: float, mm) -> None:
    c.setFont("Helvetica", 7.5)
    c.setFillColorRGB(0.35, 0.35, 0.35)
    c.drawCentredString(page_w / 2, 15 * mm,
                        "BeatScribe  ·  From audio to notation.  ·  A ChankArts product  ·  "
                        "Developed by ChankArts Digital Labs")
    c.drawCentredString(page_w / 2, 11.5 * mm,
                        f"© 2026 Chanakya Shukla   ·   Page {page} of {total_pages}")
    c.setFillColorRGB(0, 0, 0)
