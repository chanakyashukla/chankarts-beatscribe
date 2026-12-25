# BeatScribe — Drum Transcription & Notation
## Phase 0: Technical Feasibility, Architecture & Implementation Plan

**Product:** BeatScribe (full brand identity: ChankArts BeatScribe)
**Brand hierarchy:** ChankArts (parent brand) · ChankArts Digital Labs (developing subsidiary) ·
BeatScribe (product)
**Developer attribution:** Developed by ChankArts Digital Labs · © 2026 Chanakya Shukla
**Document version:** 1.0
**Status:** Approved baseline for Phase 1 build
**Precedes:** Any UI work (Blueprint §21: "Do not begin by building a decorative interface while
leaving the core audio-processing requirements unresolved.")

> **Naming note.** This document was written while the product carried the working name
> *chankarts-drums*. It has since been rebranded to **BeatScribe**. Only product references were
> updated — every finding, measurement and technical decision below is unchanged.

---

## 0. Executive summary

The product is technically feasible on consumer hardware with **real, existing open-source models**.
No part of the core pipeline needs to be faked, mocked or replaced with a demo.

| Capability | Chosen implementation | Real integration? | Expected quality |
|---|---|---|---|
| Drum source separation | Demucs v4 `htdemucs` / `htdemucs_ft` (Meta) | Yes — full model inference | Good. SDR ≈ 9 dB (MUSDB-HQ). Drums are the strongest stem. Leakage mainly at cymbal tails and room ambience. |
| Tempo (BPM) | Multi-hypothesis tempo estimation + half/double-time candidates | Yes — DSP + confidence | Reliable ±1 BPM on steady pop/rock; ambiguous on rubato/live. |
| Time signature | Beat/downbeat grouping estimation | Yes — estimation only | Decent on 4/4, 3/4; unreliable on 5/4, 7/8. Flagged as estimate. |
| Drum instrument recognition | ADTOF (Zehren et al., ISMIR 2021) via PyTorch port, + DSP refinement | Yes — trained CNN inference | F ≈ 0.88 (kick/snare/hh/toms/cymbals, MDBDrums++). Sub-classing (open/closed HH, ride bell) is heuristic and confidence-flagged. |
| Onset + timing | Spectral-flux/superflux onset detection on the drum stem | Yes | ±20 ms typical; ±40 ms on dense fills. |
| Notation rendering | Own event model → MusicXML (unpitched percussion) + VexFlow on screen | Yes | Validated against the MusicXML 4.x percussion spec. |
| Print PDF | MusicXML → MuseScore CLI converter mode (vector PDF) | Yes | Publication-grade engraving, multipage, legend. |

**Bottom line:** the two AI stages (separation, transcription) are integrable today. The honest
accuracy ceiling for a *full song → readable drum score* pipeline is **"a strong first draft that a
student or teacher corrects in a few minutes"**, not "concert-ready engraving". The product design
already anticipates this with two mandatory human gates; those gates are not decoration, they are
load-bearing for musical correctness.

---

## 1. Requirement analysis

### 1.1 What the blueprint is really asking for
The workflow is a **staged pipeline with two human approval gates** and an **immutable audit trail**:

```
Upload → Parameters → [Separate] → HUMAN GATE 1 → [Transcribe] → [Notate] → HUMAN GATE 2 → Export
```

Three requirements dominate the architecture and are non-negotiable:

1. **The approval gate must be enforced server-side.** A disabled button is not a control. The
   transcription service must refuse work on a stem whose `approval_status != approved`. This is an
   API-level invariant, tested in the API tests (Blueprint §6, §17.E.5).
2. **Raw audio timing must never be destroyed.** Every `DrumEvent` keeps `timestamp_seconds`
   alongside its notated position. Quantisation is a *view* over the event, not a mutation
   (Blueprint §7.B, §15).
3. **Never invent, never silently drop.** Low-confidence events are emitted and flagged
   `needs_review`, not hidden (Blueprint §16). The score renderer must render every event present in
   the data model.

### 1.2 Straightforward vs. hard

| Straightforward | Hard |
|---|---|
| Upload, validation, metadata | Reliable rhythmic spelling (onset grid → dotted/tied note values, beams) |
| Project/session persistence | Open vs. closed hi-hat disambiguation (needs sustain analysis, not just classification) |
| Job/state machine UI | Half-time / double-time tempo ambiguity (must be surfaced, not guessed) |
| Themes, navigation | Cymbal vs. hi-hat confusion after separation (spectral overlap) |
| PDF export plumbing | Keeping screen score and printed score musically identical |
| | Multi-measure syncopation / tied notes across the beat |

### 1.3 Explicit non-goals for release 1
Piano-roll editing, DAW features, real-time recording, account system, LMS integration, difficulty
grading, MusicXML/MIDI export *as product features* (the pipeline emits MusicXML internally; the
export button stays PDF-only until musical accuracy is validated — Blueprint §11).

---

## 2. System architecture

### 2.1 Layering

```
frontend/  React + TS + Vite. Renders state, never computes music.
           │  REST + JSON  (single contract: docs/API_CONTRACT.md)
backend/   FastAPI. Thin HTTP layer, no DSP inline.
           │
           ├─ services/   one folder per processing stage, pure functions, independently testable
           │    audio_ingestion        validate + decode + resample + peaks + metadata
           │    source_separation      adapter interface → Demucs backend
           │    bpm_detection          adapter interface → librosa multi-hypothesis
           │    meter_estimation       beat/downbeat grouping → meter candidates
           │    drum_transcription     adapter interface → ADTOF backend (+ DSP fallback)
           │    event_classification   sub-classing: open/closed HH, ride/bell, tom pitch
           │    beat_alignment         events + tempo/meter → bar grid, preserved deviation
           │    notation_generation    score model → rhythm spelling → MusicXML
           │    pdf_export             MusicXML → MuseScore CLI → vector PDF
           │
           ├─ core/       data model (DrumEvent, Score, Project), job state machine, config
           ├─ storage/    append-only project store (JSON per project + asset files)
           ├─ workers/    background execution of long jobs (separation/transcription)
           └─ tests/      per-stage fixtures + reference-labelled accuracy harness
```

### 2.2 Design rule: adapters, not vendors
Every AI stage is an interface + at least two implementations where practical:

```python
class SourceSeparator(Protocol):
    name: str; version: str
    def separate(self, audio: AudioBuffer, params: SeparationParams) -> SeparationResult: ...
```

The concrete model name/version and every processing parameter are recorded on the
`SeparationAttempt`, so a project can be re-run later with a better model and the old attempt stays
auditable (Blueprint §6, §14).

### 2.3 Job state machine (Blueprint §14 states)

```
uploading → preparing_audio → separating → awaiting_separation_approval
   → analysing → generating_notation → ready_for_review → exporting → completed
any state → failed (with error + retry target)
```

`failed` keeps the last successful stage's artefacts so retry is incremental (a rejected separation
never re-decodes the audio; a failed transcription never re-separates).

### 2.4 Storage & privacy
Local-first for release 1: `storage/projects/<project_id>/` with `project.json`, `original/`,
`stems/<attempt_id>/`, `transcription/<revision>.json`, `scores/<revision>.musicxml`, `exports/`.
Originals are written once and never modified (Blueprint §3). Deletion removes the whole project
directory. Designed to move to object storage + user accounts without changing service signatures.

---

## 3. Stage A — Source separation: model evaluation

Evaluated candidates (2026):

| Model | Type | Drum quality | On M3 Pro (18 GB) | Licence | Verdict |
|---|---|---|---|---|---|
| **Demucs v4 `htdemucs`** | Hybrid spectrogram/waveform U-Net + Transformer | Best-in-class open; SDR ≈ 9 dB overall, drums are the cleanest stem | Runs on MPS. ~1× to 2× realtime for a 4-min track once warm | MIT | **Selected (default)** |
| **Demucs `htdemucs_ft`** | Fine-tuned variant | Slightly better on dense mixes; slower | MPS, ~2× slower than `htdemucs` | MIT | **Selected (quality option)** |
| `demucs-mlx` | Native MLX port of HTDemucs | Matches upstream (72–83 dB stem SNR vs PyTorch) | 2.3–2.7× faster than PyTorch MPS, no PyTorch needed | MIT | Optional accelerator; not required |
| MDX-Net / UVR drum models | MDX-Net (Danna & Yu) | Good on drums; more "phase-y" tails | ONNX runtime, fast | Mixed / model-specific | Candidate for a future adapter |
| Bandit / BS-RNN | Band-split RNN | Competitive, newer | PyTorch | Apache/MIT | Monitor; not yet as simple to deploy |
| Demucs `htdemucs_6s` | 6-stem (adds guitar, piano) | Same drums, less leakage *into* other stems | Slower | MIT | Only useful for leakage auditing |

**Decision:** `htdemucs` default, `htdemucs_ft` selectable per attempt, both through one adapter.
The adapter returns **only the drums stem** (`--two-stems=drums` equivalent), and stores the attempt's
model name + version + parameters.

**Honest limitation:** Demucs separates *drums as one stem*, not individual drums. Blueprint §5 lists
kick/snare/hats/toms/cymbals as separation targets; those are actually resolved in **Stage B
(transcription)**, not separation. The interface therefore exposes one "drums" stem and the
per-instrument resolution happens at transcription. This is a requirement clarification, not a
shortcut.

**Expected leakage:** vocal ad-libs bleeding into cymbal tails, heavy reverb, and distorted guitars
in dense mixes. This is precisely why Human Gate 1 exists and why "Retry separation" must offer a
different model/parameters.

---

## 4. Stage B — Drum transcription: model evaluation

| System | Instruments | Evidence | Deployability | Licence | Verdict |
|---|---|---|---|---|---|
| **ADTOF** (Zehren et al., ISMIR 2021) via **ADTOF-pytorch** | kick, snare, hi-hat, toms, cymbals (5) | F = 0.887 on MDBDrums++; published, reproducible | Tiny CNN (CRNN), CPU-fast, weights bundled, `torch + librosa + pretty_midi` | MIT | **Selected (default ML adapter)** |
| ADT_STR (2025) | GM drum map via MIDI | Very recent transformer, 69 M params, MPS-optimised | Hugging Face download, CC BY-SA (viral) | CC BY-SA 4.0 | Excellent candidate for the "advanced" adapter; **not** default because of licence + immaturity |
| YODO (YOLOv4 on spectrograms) | 11 classes incl. ride bell, cross stick | Paper + Colab | Darknet stack, awkward to embed | MIT | Best instrument coverage; integration cost high. Targeted as adapter #3 |
| DrumScript (2025) | Rule-based DSP | Deterministic, no ML | Python lib | Apache-2.0 | Useful reference + cross-check; "deterministic" conflicts with our confidence model |
| DrummerNet / Takeda ADM | 8–13 classes | Older papers | Unmaintained repos, TF 1.x | Mixed | Not viable in 2026 |
| Separate-and-Detect (LDM) | Stems + onsets | 2025 checkpoint | Heavy diffusion inference | CC | Monitor |

**Decision:** `ADTOF-pytorch` as the default transcription adapter (real trained model, honest
published metrics, small, fast, MIT). Emit 5 base classes, then run a **DSP refinement pass** to reach
the blueprint's 11 targets:

| Target | Base class | Refinement | Confidence policy |
|---|---|---|---|
| Kick, Snare | kick, snare | — | model confidence |
| Closed Hi-Hat | hi-hat | short spectral decay (< ~120 ms) | lowered when decay is ambiguous |
| Open Hi-Hat | hi-hat | long decay / sustained high-band energy | **always ≤ medium confidence** (heuristic) |
| Pedal Hi-Hat | hi-hat | low-band "chick" transient, no stick attack | **low confidence**, marked for review |
| High/Mid/Floor Tom | toms | spectral centroid rank within the passage | medium |
| Crash | cymbals | long decay, broadband splash | model confidence |
| Ride | cymbals | shorter decay, periodic ping | medium |
| Ride Bell | cymbals | strong mid-band ping component | **low confidence**, marked for review |

**This table is the honest core of the product:** ADTOF resolves the 5 classes that are actually
reliable; the 6 sub-classes the blueprint wants are derived heuristics and are *labelled as such in
the UI* (confidence badges) and are exactly what Human Gate 2 exists to correct. Per Blueprint §7.A:
"Where the model cannot confidently identify an event, mark it for manual review."

A **DSP-only fallback adapter** (onset detection + spectral template classification) exists so the
pipeline is never dependent on a single model download, and is explicitly labelled `dsp-baseline` in
the UI. It is not presented as equivalent to the neural model.

---

## 5. Tempo, meter and beat alignment

- **BPM:** librosa beat tracking + tempo estimation over multiple window sizes; the engine emits the
  primary tempo **plus** `×2` and `÷2` candidates with confidence, because 70 vs 140 BPM is a
  perceptual decision, not a signal-processing one (Blueprint §4.A). The UI shows candidates and
  asks. Never silently pick.
- **Meter:** estimate beat-grouping from the beat/downbeat activation sequence; return ranked
  candidates (e.g. `4/4 0.62`, `2/4 0.21`, `6/8 0.09`). Treated as estimation (Blueprint §4.B).
- **User override wins.** If the user supplies BPM/time signature they are used as the metrical
  reference. If the analysis disagrees, the app reports the discrepancy and *keeps the user value*
  (Blueprint §4.C: "Do not silently overwrite user-provided musical parameters").
- **Alignment:** events are placed on a bar grid derived from (BPM, meter, downbeat offset), keeping
  `timestamp_seconds` untouched and recording `timing_deviation_ms`. Default presentation is a
  **learning-quantised** representation at 1/16 resolution; a "natural timing" presentation is a
  designed-for future mode (Blueprint §7.D).

---

## 6. Notation rendering — validation before commitment

### 6.1 What the standard actually gives us (verified against MusicXML 4.x)
- Percussion parts use `<unpitched>` with `<display-step>` / `<display-octave>`. **In percussion
  clef these are interpreted like treble clef**, so staff positions are ordinary treble positions.
- `<notehead>` values include `x`, `circle x`, `diamond`, `triangle`, `normal`, with `filled`.
- This is exactly what a drum score needs: shared staff positions distinguished by notehead shape.

### 6.2 Renderer evaluation

| Option | Percussion support | Interactivity | Print | Risk |
|---|---|---|---|---|
| **VexFlow (own score model)** | Percussion clef + notehead glyphs (`x`, `diamond`, `triangle`, `circle-x`) | Excellent: click targets map 1:1 to `DrumEvent`s | Via SVG → print CSS | None blocking; we control everything |
| OpenSheetMusicDisplay 3.x | Parses MusicXML noteheads (X, DIAMOND, CIRCLEX, TRIANGLE) | Good read-only | Node/SVG | Percussion glyph history has bugs (issue #325); we would still need our own editing layer |
| Verovio | Percussion clef OK | Read-only | SVG | **Verified open bug (2026):** `circle x` and `triangle` noteheads render wrong on import (rism-digital/verovio #4314) — too risky for hi-hat/crash distinction |
| MuseScore CLI | Best engraving in class | None (headless) | **Vector PDF, multipage, legend, page numbers** | Requires MuseScore installed |

### 6.3 Decision
1. **Single source of truth = the event/score model.** Both renderers consume it.
   The screen never shows an instrument that the data does not contain (Blueprint §8).
2. **Screen:** VexFlow, direct from the score model → full click-to-edit mapping to events.
3. **Print:** score model → **MusicXML (unpitched percussion)** → **MuseScore CLI converter mode**
   (`mscore -o out.pdf in.musicxml`) → vector PDF with branding block, legend, measure numbers,
   page numbers. If MuseScore is unavailable, fall back to the browser print path from the same SVG
   and warn the user that engraving is app-rendered.
4. MusicXML is generated **today** but stays an internal artefact; the product button is PDF
   (Blueprint §11).

### 6.4 Instrument profile ("ChankArts Standard v1") — configurable
Treble-position mapping, 5-line staff, percussion clef:

| Instrument | Staff position | Notehead | Stem |
|---|---|---|---|
| Pedal Hi-Hat | D4 (below staff) | x | down |
| Bass Drum | F4 (1st space) | normal | down |
| Floor Tom | A4 (2nd space) | normal | down |
| Snare Drum | C5 (3rd space) | normal | up |
| Mid Tom | B4 (3rd line) | normal | up |
| High Tom | E5 (4th space) | normal | up |
| Ride Cymbal | F5 (5th line) | x | up |
| Ride Bell | F5 (5th line) | diamond | up |
| Closed Hi-Hat | G5 (above 5th line) | x | up |
| Open Hi-Hat | G5 (above 5th line) | circle-x | up |
| Crash Cymbal | A5 (above 5th line) | x | up |
| Splash / China / Rimshot / Cross-stick | reserved | x / triangle | up |

The profile is data (JSON), so alternative publisher conventions can be added without touching the
renderer (Blueprint §8). A legend derived from the active profile is printed with every score.

### 6.5 Validation plan (before calling notation "done")
Render and physically check: (a) basic rock beat, (b) 16th-note hats, (c) syncopated kick, (d) tom
fill, (e) crash + ride change, (f) open/closed hi-hat alternation, (g) 3/4 and 6/8, (h) multipage
score. Check staff positions, noteheads, rests, beaming, measure boundaries, time signature and
tempo marking. **A drummer/educator must sign off** on the representative set (Blueprint §17.D).

### 6.6 Rendering findings (empirically validated — do not re-litigate)

Score pages were rendered and inspected (`backend/scripts/render_sample.py`,
`docs/sample_score.png`, `docs/long_score.png`). Four defects were found and fixed; each finding is
the result of an actual rendering experiment, not an assumption:

1. **MuseScore stacks multiple `<credit>` elements on top of each other**, regardless of
   `credit-type` or `default-y`. Three credits (title, subtitle, composer) printed as one
   unreadable blob.
2. **Any `<credit>` at all suppresses MuseScore's automatic title block.** With one credit present,
   `work-title`/`movement-title` and `identification/creator` stopped rendering.
   → *Decision: emit no credits at all.* The score title comes from `work-title`/`movement-title`,
   the composer from `identification/creator`, and everything else from `<words>` directions, which
   place exactly where told.
3. **Chord members must not break beams.** A snare striking with a hi-hat shares the hi-hat's
   onset; beaming must be computed per onset position, not per note item, or every coincidence
   turns into a flagged eighth note.
4. **The legend must be wrapped** to short lines; a single long `words` line runs off the page.

Verified correct in the rendered output: percussion clef, 4/4 time signature, tempo marking, x /
circle-x / diamond / triangle / square / normal noteheads at their staff positions, stem directions,
beaming within beats, rest filling, measure numbers, multi-system layout (4 measures per system),
and the branding block.

---

## 7. Computational requirements

**Reference hardware: Apple M3 Pro, 18 GB RAM, 20 GB free disk.**

| Stage | Model / method | Memory | Expected time (4-min song) | Disk |
|---|---|---|---|---|
| Ingest + decode | ffmpeg / librosa | < 1 GB | seconds | original + peaks |
| Separation (`htdemucs`) | PyTorch, MPS | ~3–5 GB peak | **~2–5 min** on MPS (≈1× realtime) | 160 MB–1.7 GB weights |
| Separation (`htdemucs_ft`) | PyTorch, MPS | ~4–6 GB peak | ~4–10 min | ~1.7 GB |
| BPM + meter | librosa DSP | < 2 GB | seconds | — |
| Transcription (ADTOF CRNN) | PyTorch, CPU or MPS | < 2 GB | seconds–tens of seconds | ~50 MB weights |
| Notation + MusicXML | pure code | tiny | < 1 s | KB |
| PDF | MuseScore CLI | ~1 GB | 1–3 s per page | ~500 MB install |

Consequences for the architecture:
- **Both AI stages must run as background jobs** with progress and cancellation; the API must never
  block on them (Blueprint §14). Jobs are queued in-process for release 1; the worker boundary is
  explicit so a real queue/worker (Redis + RQ/Celery) can replace it without touching services.
- **Release 1 target = local single-user.** This machine is adequate. A cloud deployment would need
  a GPU (≈8 GB VRAM) to make separation feel instant; it is a *latency* improvement, not a
  capability requirement.
- **Disk is the binding constraint on this machine (20 GB free).** Budget: model weights ≈ 2 GB,
  venv ≈ 3 GB, node_modules ≈ 0.5 GB, per-project audio ≈ 100 MB. A cleanup tool for orphaned stems
  is required, and `htdemucs_ft` weights are only downloaded on first use.

---

## 8. Technical risks & unresolved assumptions (honest register)

| # | Risk / assumption | Impact | Mitigation |
|---|---|---|---|
| R1 | Transcription F ≈ 0.88 is measured on *isolated* drum stems in a benchmark, not on Demucs output of commercial songs. Real end-to-end accuracy will be **lower**. | Users see wrong notes | Human Gate 2 is mandatory; confidence badges; never market as accurate; publish measured numbers |
| R2 | Open vs. closed hi-hat is heuristic | Common in rock; errors are visible | Low/medium confidence flag + single-click recolour |
| R3 | Tempo half/double ambiguity | Entire score reads in the wrong feel | Show candidates; never auto-commit; rebar is cheap because raw timing is preserved |
| R4 | Cymbal bleed after separation | Phantom crashes | Gate 1 checklist explicitly asks about it; retry with `htdemucs_ft` |
| R5 | MuseScore not installed on user machines | PDF export fails | Detect at startup, offer browser-print fallback, document install |
| R6 | ADT_STR licence is CC BY-SA (viral) | Legal contamination of a commercial product | Keep it as an *optional* adapter; default is MIT ADTOF. Re-verify licence before shipping |
| R7 | Rhythm spelling errors (dotted/tied values) on syncopated music | Score reads wrong even when timing is right | Dedicated spelling tests; conservative tie usage; review indicator on complex values |
| R8 | Variable tempo / time-signature changes in real songs | Misaligned bars | Release 1 assumes constant tempo (per spec); the bar model stores per-bar tempo so a future tempo-map is additive |
| R9 | Long songs (6+ min) on 18 GB | MPS OOM in separation | Chunked separation with overlap; configurable `segment`; graceful CPU fallback |
| R10 | "AI" expectations | Users expect perfection | Copy is explicit: "AI assists the musician. The musician remains in control." |

**Unresolved assumptions to validate in Phase 3/4 with real recordings:**
1. That Demucs output is clean enough for ADTOF without a domain gap penalty.
2. That 1/16 quantisation is the right default for beginner learning material.
3. That the chosen staff positions match the notation convention expected by the target teachers.
4. That MuseScore's MusicXML import of our unpitched parts is stable across versions.

---

## 9. Phased implementation plan

| Phase | Deliverable | Exit criteria (mapped to Blueprint §20) |
|---|---|---|
| **0** Feasibility (this doc) | Model selection, architecture, risks | — |
| **1** Foundation | Repo, data model, job states, upload/validate, BPM+meter inputs, themes, project store | 1, 2, 12, 13 |
| **2** Separation | Demucs adapter, attempts, dual playback, **server-enforced approval gate**, retry | 3, 4, 5, 6 |
| **3** Transcription | ADTOF adapter + DSP refinement, structured `DrumEvent[]`, confidence flags | 7, 8 |
| **4** Notation | Score model, rhythm spelling, VexFlow rendering, MusicXML, legend, validation set | 9 |
| **5** Correction | Click-to-edit, add/remove/recolor, bar review, revision history | 10 |
| **6** Export | MuseScore PDF, multipage, branding, project management, audits | 11, 12, 13 |

Accuracy work is a continuous track alongside phases 2–4: a **reference-labelled fixture harness**
(synthetic kit render with known ground truth + real recordings) measures onset precision/recall and
per-instrument F at every stage, and the numbers are reported honestly in the UI and docs.

---

## 10. Measured results (Phase 0/1 validation)

Everything below was produced by running the real integrations against the reference-labelled
fixture (`backend/tests/fixtures/`), not by estimation. Reproduce with:

```bash
.venv/bin/python -m pytest backend/tests -q -m integration -s
```

### 10.1 Fixture
A synthesised 4-bar kit performance at 120 BPM with **known** hit times and instruments
(kick, snare, closed/open/pedal hi-hat, high/mid/floor tom, crash, ride, ride bell), plus a second
render that adds a bass line and a melody part to form a full mix. Ground truth is stored as JSON
next to the audio. Synthetic audio validates the pipeline and gives reproducible numbers; it is not
a substitute for the real-recording accuracy audit (Blueprint §17.D).

### 10.2 Source separation (Demucs `htdemucs`, real inference)

| Measurement | Value |
|---|---|
| Correlation of separated stem with the true drum performance | **0.985** |
| Correlation of separated stem with the accompaniment | 0.128 |

Interpretation: the drum stem is dominated by the actual drum performance and carries little
accompaniment, which is the precondition for transcription to work at all.

### 10.3 Drum transcription (ADTOF CRNN, real inference, 50 ms onset window)

| Class | Precision | Recall | F | Detected / Expected |
|---|---|---|---|---|
| kick | 1.000 | 0.917 | **0.957** | 11 / 12 |
| snare | 1.000 | 1.000 | **1.000** | 8 / 8 |
| hi-hat | 1.000 | 0.840 | **0.913** | 21 / 25 |
| cymbals | 1.000 | 0.800 | **0.889** | 8 / 10 |
| toms | 1.000 | 0.500 | **0.667** | 2 / 4 |
| **overall** | **1.000** | **0.847** | **0.917** | 50 / 59 |

Interpretation, stated plainly: on this fixture the model makes **no false detections** (precision
1.0) but **misses about one hit in six** (recall 0.847). Misses cluster on soft/short events —
toms and cymbals in fills. That is exactly the behaviour pattern where human review matters, so the
UI flags low-confidence events rather than pretending they are certain.

### 10.4 Instrument refinement (11-class heuristics)
The refinement pass produced `kick, snare, hihat_open, ride, tom_high, tom_mid` from the 5 base
classes on this fixture, and — verified by test — every heuristic result (open/closed hi-hat, ride
bell, pedal hi-hat, cross-stick, tom pitch) is confidence-capped and marked `needs_review`, so the
UI presents them as "check this" rather than as fact.

### 10.5 Notation output
Rendered and inspected: `docs/sample_score.pdf` (4-bar study with every notehead type) and
`docs/long_score.pdf` (25 measures, multi-system). See §6.6 for the rendering findings.

### 10.6 Remaining accuracy work (honest)
1. Real-recording audit on studio, live, reverberant and low-quality recordings (Blueprint §17.A).
2. End-to-end measurement *through separation* — the numbers above measure transcription on a
   clean stem; the pipeline's real number will be lower.
3. A drummer/educator review of representative generated scores (Blueprint §17.D).
4. Triplet/ornament recognition is implemented as detection only and is **not** claimed reliable.
