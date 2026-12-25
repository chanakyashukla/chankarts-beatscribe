"""Drum-set notation profiles.

Drum notation conventions vary between publishers and teaching methods (Blueprint §8), therefore
the instrument -> staff position / notehead / stem mapping is *data*, not code. The active profile
is rendered as the legend that accompanies every score.

Staff positions use ordinary treble-clef naming because MusicXML interprets percussion-clef
display steps like treble clef (verified against the MusicXML 4.x percussion tutorial).
"""
from __future__ import annotations

from pydantic import BaseModel

from .models import Instrument


class InstrumentPlacement(BaseModel):
    instrument: Instrument
    label: str
    staff_position: str     # "F4".."A5"
    notehead: str           # "normal" | "x" | "circle_x" | "diamond" | "triangle" | "square"
    stem: str               # "up" | "down"
    confidence_policy: str  # "model" | "heuristic" -> shown in the legend and used for flagging


class NotationProfile(BaseModel):
    id: str
    label: str
    description: str
    placements: list[InstrumentPlacement]

    def placement(self, instrument: Instrument) -> InstrumentPlacement:
        for p in self.placements:
            if p.instrument == instrument:
                return p
        # Unknown / future instruments fall back to a marked position rather than being dropped.
        for p in self.placements:
            if p.instrument == Instrument.UNKNOWN:
                return p
        raise KeyError(instrument)

    def as_dict(self) -> dict[Instrument, InstrumentPlacement]:
        return {p.instrument: p for p in self.placements}


# --------------------------------------------------------------------------------------
# ChankArts Standard v1
#
#   Pedal Hi-Hat   D4 (below staff)      x            stem down
#   Bass Drum      F4 (1st space)        normal       stem down
#   Floor Tom      A4 (2nd space)        normal       stem down
#   Snare Drum     C5 (3rd space)        normal       stem up
#   Mid Tom        B4 (3rd line)         normal       stem up
#   High Tom       E5 (4th space)        normal       stem up
#   Ride Cymbal    F5 (5th line)         x            stem up
#   Ride Bell      F5 (5th line)         diamond      stem up
#   Closed Hi-Hat  G5 (above 5th line)   x            stem up
#   Open Hi-Hat    G5 (above 5th line)   circle_x     stem up
#   Crash Cymbal   A5 (above 5th line)   x            stem up
# --------------------------------------------------------------------------------------

_STANDARD = NotationProfile(
    id="chankarts-standard-v1",
    label="ChankArts Standard v1",
    description=(
        "Single five-line percussion staff. Cymbals and hi-hats above the staff with x-shaped "
        "noteheads, drums with normal noteheads. Kick and pedal hi-hat stems down, everything else "
        "stems up."
    ),
    placements=[
        InstrumentPlacement(instrument=Instrument.HIHAT_PEDAL, label="Pedal Hi-Hat",
                            staff_position="D4", notehead="x", stem="down", confidence_policy="heuristic"),
        InstrumentPlacement(instrument=Instrument.KICK, label="Bass Drum",
                            staff_position="F4", notehead="normal", stem="down", confidence_policy="model"),
        InstrumentPlacement(instrument=Instrument.TOM_FLOOR, label="Floor Tom",
                            staff_position="A4", notehead="normal", stem="down", confidence_policy="model"),
        InstrumentPlacement(instrument=Instrument.SNARE, label="Snare Drum",
                            staff_position="C5", notehead="normal", stem="up", confidence_policy="model"),
        InstrumentPlacement(instrument=Instrument.TOM_MID, label="Mid Tom",
                            staff_position="B4", notehead="normal", stem="up", confidence_policy="heuristic"),
        InstrumentPlacement(instrument=Instrument.TOM_HIGH, label="High Tom",
                            staff_position="E5", notehead="normal", stem="up", confidence_policy="heuristic"),
        InstrumentPlacement(instrument=Instrument.RIDE, label="Ride Cymbal",
                            staff_position="F5", notehead="x", stem="up", confidence_policy="heuristic"),
        InstrumentPlacement(instrument=Instrument.RIDE_BELL, label="Ride Bell",
                            staff_position="F5", notehead="diamond", stem="up", confidence_policy="heuristic"),
        InstrumentPlacement(instrument=Instrument.HIHAT_CLOSED, label="Closed Hi-Hat",
                            staff_position="G5", notehead="x", stem="up", confidence_policy="heuristic"),
        InstrumentPlacement(instrument=Instrument.HIHAT_OPEN, label="Open Hi-Hat",
                            staff_position="G5", notehead="circle_x", stem="up", confidence_policy="heuristic"),
        InstrumentPlacement(instrument=Instrument.CRASH, label="Crash Cymbal",
                            staff_position="A5", notehead="x", stem="up", confidence_policy="model"),
        InstrumentPlacement(instrument=Instrument.SPLASH, label="Splash Cymbal",
                            staff_position="A5", notehead="x", stem="up", confidence_policy="heuristic"),
        InstrumentPlacement(instrument=Instrument.CHINA, label="China Cymbal",
                            staff_position="A5", notehead="circle_x", stem="up", confidence_policy="heuristic"),
        InstrumentPlacement(instrument=Instrument.RIMSHOT, label="Rimshot",
                            staff_position="C5", notehead="triangle", stem="up", confidence_policy="heuristic"),
        InstrumentPlacement(instrument=Instrument.CROSS_STICK, label="Cross-stick",
                            staff_position="C5", notehead="triangle", stem="up", confidence_policy="heuristic"),
        InstrumentPlacement(instrument=Instrument.UNKNOWN, label="Unclassified Hit",
                            staff_position="C5", notehead="square", stem="up", confidence_policy="heuristic"),
    ],
)

PROFILES: dict[str, NotationProfile] = {
    _STANDARD.id: _STANDARD,
}


def get_profile(profile_id: str | None = None) -> NotationProfile:
    from ..config import settings

    pid = profile_id or settings.default_notation_profile
    return PROFILES.get(pid, _STANDARD)
