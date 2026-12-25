"""Reference-labelled test fixtures.

Blueprint §17 requires testing against reference-labelled audio. We synthesise a drum kit with
*known* hit times and instruments, so every stage of the pipeline can be measured against ground
truth instead of merely "looking plausible".

These fixtures validate pipeline mechanics and give measurable onset/classification numbers. They
are synthetic and are NOT a substitute for the accuracy audit on real recordings (Blueprint §17.D:
have a drummer or qualified music educator review representative generated scores).
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
from scipy.signal import butter, lfilter

SR = 44100
BPM = 120.0
BEAT = 60.0 / BPM
BAR = 4 * BEAT

HERE = Path(__file__).resolve().parent
OUT = HERE / "audio"


def _env(n: int, decay: float, attack: float = 0.002) -> np.ndarray:
    t = np.arange(n) / SR
    return np.exp(-t / decay) * np.minimum(1.0, t / attack)


def _noise(n: int, seed: int) -> np.ndarray:
    rng = np.random.default_rng(seed)
    return rng.standard_normal(n).astype(np.float64)


def _bp(x: np.ndarray, lo: float, hi: float) -> np.ndarray:
    b, a = butter(2, [max(lo, 20) / (SR / 2), min(hi, SR / 2 - 100) / (SR / 2)], btype="band")
    return lfilter(b, a, x)


def _hp(x: np.ndarray, freq: float) -> np.ndarray:
    b, a = butter(2, freq / (SR / 2), btype="high")
    return lfilter(b, a, x)


def synth(instrument: str, seed: int = 0) -> np.ndarray:
    if instrument == "kick":
        n = int(0.40 * SR)
        t = np.arange(n) / SR
        freq = 55 + 110 * np.exp(-t / 0.028)
        phase = 2 * np.pi * np.cumsum(freq) / SR
        body = np.sin(phase) * _env(n, 0.11)
        click = _hp(_noise(n, seed + 1), 1500) * _env(n, 0.006) * 0.35
        return 0.95 * body + click
    if instrument == "snare":
        n = int(0.30 * SR)
        t = np.arange(n) / SR
        shell = np.sin(2 * np.pi * 195 * t) * _env(n, 0.055) * 0.5
        rattle = _bp(_noise(n, seed + 2), 900, 8000) * _env(n, 0.115)
        return 0.75 * (shell + 0.9 * rattle)
    if instrument in ("hihat_closed", "hihat_open", "hihat_pedal"):
        decay = {"hihat_closed": 0.042, "hihat_open": 0.34, "hihat_pedal": 0.075}[instrument]
        n = int(max(0.12, decay * 3.2) * SR)
        base = _hp(_noise(n, seed + 3), 6200)
        if instrument == "hihat_pedal":
            base = 0.45 * _hp(_noise(n, seed + 4), 6200) + 0.8 * _bp(_noise(n, seed + 5), 300, 1400)
        return 0.55 * base * _env(n, decay)
    if instrument in ("tom_high", "tom_mid", "tom_floor"):
        pitch = {"tom_high": 235.0, "tom_mid": 165.0, "tom_floor": 112.0}[instrument]
        n = int(0.45 * SR)
        t = np.arange(n) / SR
        freq = pitch * (1 + 0.30 * np.exp(-t / 0.022))
        phase = 2 * np.pi * np.cumsum(freq) / SR
        tone = np.sin(phase) * _env(n, 0.17)
        skin = _bp(_noise(n, seed + 6), 120, 2200) * _env(n, 0.03) * 0.30
        return 0.85 * tone + skin
    if instrument == "crash":
        n = int(1.9 * SR)
        shimmer = _hp(_noise(n, seed + 7), 2400) * _env(n, 0.78)
        ping = _bp(_noise(n, seed + 8), 3000, 9000) * _env(n, 0.32) * 0.7
        return 0.5 * (shimmer + ping)
    if instrument == "ride":
        n = int(0.85 * SR)
        t = np.arange(n) / SR
        ping = np.sin(2 * np.pi * 3150 * t) * _env(n, 0.16) * 0.55
        wash = _bp(_noise(n, seed + 9), 2500, 11000) * _env(n, 0.34)
        return 0.55 * (ping + wash)
    if instrument == "ride_bell":
        n = int(0.55 * SR)
        t = np.arange(n) / SR
        bell = (np.sin(2 * np.pi * 2450 * t) + 0.6 * np.sin(2 * np.pi * 3600 * t)) * _env(n, 0.20)
        return 0.5 * bell
    if instrument == "bass":
        n = int(0.48 * SR)
        t = np.arange(n) / SR
        return 0.45 * (np.sin(2 * np.pi * 65.4 * t) + 0.35 * np.sin(2 * np.pi * 130.8 * t)) * _env(n, 0.24, 0.01)
    if instrument == "melody":
        n = int(0.42 * SR)
        t = np.arange(n) / SR
        freq = 329.6 * (1 + 0.004 * np.sin(2 * np.pi * 5.5 * t))
        saw = 2 * (np.cumsum(freq) / SR % 1.0) - 1
        return 0.30 * saw * _env(n, 0.22, 0.02)
    raise ValueError(instrument)


# --- the composition ---------------------------------------------------------------
# 4 bars of 4/4 at 120 BPM. Times are absolute seconds.

def _composition() -> list[dict]:
    events: list[dict] = []
    beat = BEAT

    def add(bar: float, b: float, inst: str) -> None:
        events.append({"time": round(bar * BAR + b * beat, 4), "instrument": inst})

    for bar in range(4):
        # hi-hats: eighths throughout (bar 3 uses the ride instead)
        for i in range(8):
            inst = "ride" if bar == 2 else "hihat_closed"
            add(bar, i * 0.5, inst)
        add(bar, 0.0, "kick")
        add(bar, 2.0, "kick")
        add(bar, 2.5, "kick")
        add(bar, 1.0, "snare")
        add(bar, 3.0, "snare")

    # accent events
    add(0, 0.0, "crash")
    add(1, 3.5, "hihat_open")
    add(2, 2.5, "ride_bell")
    # tom fill in bar 4
    add(3, 3.0, "tom_floor")
    add(3, 3.25, "tom_mid")
    add(3, 3.5, "tom_high")
    add(3, 3.75, "tom_high")

    events.sort(key=lambda e: e["time"])
    return events


def _render(events: list[dict], instruments: set[str] | None = None,
            gains: dict[str, float] | None = None) -> np.ndarray:
    total = int((4 * BAR + 2.2) * SR)
    out = np.zeros(total, dtype=np.float64)
    gains = gains or {}
    for i, ev in enumerate(events):
        inst = ev["instrument"]
        if instruments is not None and inst not in instruments:
            continue
        sig = synth(inst, seed=i * 17)
        start = int(ev["time"] * SR)
        end = min(total, start + sig.size)
        out[start:end] += sig[: end - start] * gains.get(inst, 1.0)
    return out


def _write_wav(path: Path, y: np.ndarray) -> None:
    import soundfile as sf

    peak = np.abs(y).max() or 1.0
    y = np.clip(y / peak * 0.89, -1.0, 1.0)
    sf.write(str(path), np.stack([y, y], axis=1), SR, subtype="PCM_16")


def build() -> dict:
    OUT.mkdir(parents=True, exist_ok=True)
    events = _composition()

    drums = _render(events)
    _write_wav(OUT / "drum_loop.wav", drums)

    # A full mix: drums + bass line + melody — the realistic input for separation.
    accompaniment = []
    for bar in range(4):
        for b in range(4):
            accompaniment.append({"time": bar * BAR + b * BEAT, "instrument": "bass"})
        for b in (0.5, 1.5, 2.5, 3.5):
            accompaniment.append({"time": bar * BAR + b * BEAT, "instrument": "melody"})
    mix = _render(events) + _render(accompaniment, gains={"bass": 1.15, "melody": 1.0})
    _write_wav(OUT / "full_mix.wav", mix)

    ground_truth = {
        "bpm": BPM,
        "time_signature": [4, 4],
        "sample_rate": SR,
        "events": events,
    }
    (OUT / "ground_truth.json").write_text(json.dumps(ground_truth, indent=2), encoding="utf-8")
    return ground_truth


if __name__ == "__main__":
    gt = build()
    print(f"Wrote fixtures to {OUT} ({len(gt['events'])} labelled events)")
