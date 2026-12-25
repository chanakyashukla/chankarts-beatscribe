"""Real-model integration tests with measured accuracy (Blueprint §17 A–C).

These run the actual AI integrations — Meta Demucs for separation, the ADTOF CRNN for
transcription — against the reference-labelled fixture, and report real numbers.

They are marked `integration` and are slower: `pytest -m integration` to run them alone.
"""
from __future__ import annotations

import json

import numpy as np
import pytest

pytestmark = pytest.mark.integration

TOLERANCE = 0.05  # 50 ms onset matching window


def _base_class(instrument: str) -> str:
    if instrument == "kick":
        return "kick"
    if instrument == "snare":
        return "snare"
    if instrument.startswith("hihat"):
        return "hihat"
    if instrument.startswith("tom"):
        return "tom"
    return "cymbal"


def _match(detected: list[tuple[float, str]], truth: list[tuple[float, str]]) -> dict:
    """Greedy onset matching within TOLERANCE, scored per base class."""
    det = sorted(detected)
    used = set()
    tp: dict[str, int] = {}
    matched_truth = set()

    for t, cls in truth:
        best = None
        for i, (dt, dc) in enumerate(det):
            if i in used or dc != cls:
                continue
            if abs(dt - t) <= TOLERANCE and (best is None or abs(dt - t) < abs(det[best][0] - t)):
                best = i
        if best is not None:
            used.add(best)
            matched_truth.add((t, cls))
            tp[cls] = tp.get(cls, 0) + 1

    per_class = {}
    for cls in sorted({c for _, c in truth} | {c for _, c in det}):
        gt_n = sum(1 for _, c in truth if c == cls)
        det_n = sum(1 for _, c in det if c == cls)
        tpc = tp.get(cls, 0)
        prec = tpc / det_n if det_n else 0.0
        rec = tpc / gt_n if gt_n else 0.0
        f1 = 2 * prec * rec / (prec + rec) if (prec + rec) else 0.0
        per_class[cls] = {"precision": round(prec, 3), "recall": round(rec, 3), "f1": round(f1, 3),
                          "detected": det_n, "expected": gt_n}

    total_tp = sum(tp.values())
    total_det = len(det)
    total_gt = len(truth)
    precision = total_tp / total_det if total_det else 0.0
    recall = total_tp / total_gt if total_gt else 0.0
    f1 = 2 * precision * recall / (precision + recall) if (precision + recall) else 0.0
    return {"precision": round(precision, 3), "recall": round(recall, 3), "f1": round(f1, 3),
            "per_class": per_class}


# --------------------------------------------------------------------------------------
# Source separation (real Demucs)
# --------------------------------------------------------------------------------------

def test_demucs_separation_removes_accompaniment(mix_wav, drum_wav, fixture_dir, tmp_path):
    import sys

    from app.services.source_separation import get_separator

    sys.path.insert(0, str(fixture_dir))
    import generate_fixtures

    truth = json.loads((fixture_dir / "ground_truth.json").read_text())
    true_drums = generate_fixtures._render(truth["events"])
    accompaniment = []
    for bar in range(4):
        for b in range(4):
            accompaniment.append({"time": bar * generate_fixtures.BAR + b * generate_fixtures.BEAT,
                                  "instrument": "bass"})
        for b in (0.5, 1.5, 2.5, 3.5):
            accompaniment.append({"time": bar * generate_fixtures.BAR + b * generate_fixtures.BEAT,
                                  "instrument": "melody"})
    true_acc = generate_fixtures._render(accompaniment, gains={"bass": 1.15, "melody": 1.0})

    out = tmp_path / "drums.wav"
    result = get_separator("htdemucs").separate(mix_wav, out, {"shifts": 0})
    assert out.exists() and out.stat().st_size > 1000
    assert result.model_name == "htdemucs"

    import soundfile as sf

    stem, sr = sf.read(str(out))
    stem_mono = stem.mean(axis=1) if stem.ndim > 1 else stem

    n = min(stem_mono.size, true_drums.size, true_acc.size)
    s = stem_mono[:n] - stem_mono[:n].mean()
    d = true_drums[:n] - true_drums[:n].mean()
    a = true_acc[:n] - true_acc[:n].mean()

    def corr(x, y):
        denom = (np.linalg.norm(x) * np.linalg.norm(y)) + 1e-12
        return float(np.dot(x, y) / denom)

    r_drums = corr(s, d)
    r_acc = corr(s, a)
    report = {
        "corr_with_true_drums": round(r_drums, 3),
        "corr_with_accompaniment": round(r_acc, 3),
    }
    print("\nDEMCUS SEPARATION REPORT:", json.dumps(report, indent=2))

    assert r_drums > 0.5, f"separated stem should resemble the real drums: {report}"
    assert r_drums > r_acc, f"the stem must contain more drums than accompaniment: {report}"


# --------------------------------------------------------------------------------------
# Drum transcription (real ADTOF)
# --------------------------------------------------------------------------------------

def test_adtof_transcription_accuracy(drum_wav, ground_truth):
    from app.services.drum_transcription import get_transcriber

    result = get_transcriber("adtof").transcribe(drum_wav, params={})
    assert result.events, "the transcriber must detect hits"

    detected = [(e.timestamp_seconds, _base_class(e.instrument_type.value)) for e in result.events]
    truth = [(ev["time"], _base_class(ev["instrument"])) for ev in ground_truth["events"]]

    report = _match(detected, truth)
    print("\nADTOF TRANSCRIPTION REPORT (base classes, 50 ms window):")
    print(json.dumps(report, indent=2))

    # Documented expectations, kept deliberately modest and honest:
    # kick and snare must be found reliably; hi-hats are the hardest class after separation.
    assert report["per_class"]["kick"]["f1"] >= 0.70, report
    assert report["per_class"]["snare"]["f1"] >= 0.70, report
    assert report["f1"] >= 0.55, report


def test_refinement_flags_uncertain_events(drum_wav, ground_truth):
    """The 11-class refinement must flag heuristic decisions instead of asserting them."""
    from app.services.drum_transcription import get_transcriber
    from app.services.event_classification import refine_events

    from app.services.audio_ingestion import load_mono

    result = get_transcriber("adtof").transcribe(drum_wav, params={})
    y, sr = load_mono(drum_wav, sr=22050)
    events = refine_events(result.events, y, sr)

    instruments = {e.instrument_type.value for e in events}
    print("\nREFINED INSTRUMENTS:", sorted(instruments))

    # Anything derived heuristically must not claim high confidence.
    for e in events:
        if e.instrument_type.value in ("hihat_open", "hihat_pedal", "ride_bell", "cross_stick"):
            assert e.confidence <= 0.7, f"{e.instrument_type} must not claim high confidence"


def test_full_pipeline_score_is_musically_consistent(drum_wav):
    """End to end on the drum stem: transcription -> alignment -> notation."""
    from app.core.models import TimeSignature
    from app.services.beat_alignment import align_events, estimate_grid_phase
    from app.services.drum_transcription import get_transcriber
    from app.services.notation_generation import build_score

    result = get_transcriber("adtof").transcribe(drum_wav, params={})
    events = result.events
    ts = TimeSignature(numerator=4, denominator=4)
    phase = estimate_grid_phase([e.timestamp_seconds for e in events], bpm=120.0,
                                bar_quarters=4.0,
                                weights=[max(0.05, e.velocity_estimate / 127.0) for e in events])
    align_events(events, bpm=120.0, ts=ts, phase_offset_seconds=phase, grid="1/16")
    score = build_score(events, bpm=120.0, ts=ts, phase_offset_seconds=phase,
                        title="Fixture", artist="ChankArts QA")

    rendered = [it for m in score.measures for v in m.voices.values() for it in v if it.kind == "note"]
    assert len(rendered) == len(events), "no event may be dropped during notation"

    # The bar grid must line up with the 2 s bars of the fixture (within a beat).
    starts = [m.start_seconds for m in score.measures]
    diffs = np.diff(starts) if len(starts) > 1 else []
    if len(diffs):
        assert abs(float(np.median(diffs)) - 2.0) < 0.6, starts[:5]

    print(f"\nSCORE: {len(score.measures)} measures, {len(rendered)} notes, "
          f"{score.statistics['needs_review']} flagged for review")
