# BeatScribe

### Drum Transcription & Notation

> **From audio to notation.**

Turn drum recordings into editable percussion scores.

**A ChankArts product** · Developed by ChankArts Digital Labs · © 2026 Chanakya Shukla

---

BeatScribe analyzes an existing drum recording, isolates the drum performance and turns the
detected rhythm into traditional acoustic drum-set notation that a student can read from a music
stand. It is deliberately **not** a black-box converter: two human checkpoints are mandatory —
approving the separated drum stem, and reviewing/correcting the generated score.

```
Upload Audio → Set Musical Parameters → Separate Drums → HUMAN APPROVAL
→ Analyse Drum Performance → Generate Sheet Music → HUMAN REVIEW → Export PDF
```

> **AI assists the musician. The musician remains in control.**

**Brand hierarchy** — ChankArts is the parent brand. ChankArts Digital Labs is the subsidiary that
develops the software. BeatScribe is an independent product in the ChankArts ecosystem.

**Production:** <https://chankarts.com/beatscribe/>

---

## 1. What is real (and what is not)

Every processing stage runs a genuine integration. Nothing is mocked or faked.

| Stage | Implementation | Status |
|---|---|---|
| Source separation | Meta **Demucs v4** (`htdemucs`, `htdemucs_ft`) | real model inference |
| Tempo | Multi-hypothesis autocorrelation + tempo prior, half/double-time candidates | real DSP |
| Meter | Bar-periodicity + downbeat salience + transparent common-metre prior | real estimation |
| Drum transcription | **ADTOF** CRNN (Zehren et al., ISMIR 2021) via `adtof-pytorch` | real neural model |
| Instrument refinement | DSP heuristics (decay, centroid, band energy) → 11 kit instruments | heuristic, always confidence-capped |
| Notation | Own score model → MusicXML (unpitched percussion) → MuseScore | real engraving |
| PDF export | MuseScore Studio CLI (vector), built-in engine fallback | real PDF |

**Measured accuracy** on the reference-labelled synthetic fixture (`backend/tests/fixtures/`,
50 ms onset window) — see `docs/PHASE_0_FEASIBILITY.md` §10 for the full report and its caveats:

| Measurement | Result |
|---|---|
| Demucs stem vs. true drums (correlation) | 0.985 |
| Demucs stem vs. accompaniment (correlation) | 0.128 |
| ADTOF overall F (5 base classes) | **0.917** (precision 1.00, recall 0.847) |
| — kick | F 0.957 |
| — snare | F 1.000 |
| — hi-hat | F 0.913 |
| — cymbals | F 0.889 |
| — toms | F 0.667 |

### Accuracy transparency

- These are **synthetic-fixture numbers**, not a guarantee for commercial recordings. Accuracy on
  real recordings will be lower — that is precisely why the two human gates exist.
- **Recall is lower than precision**: the model misses about one hit in six on the fixture.
- **Toms** detect markedly worse than kick and snare.
- **Open/closed hi-hat, ride bell and pedal hi-hat** classifications contain heuristic elements and
  are always confidence-capped and flagged for review.
- **Triplet recognition is not yet claimed to be reliable.**
- Generated scores **may require human correction**. The product never claims 100% accuracy.

---

## 2. Running it

### Backend (Python 3.12)

```bash
git clone https://github.com/chanakyashukla/chankarts-beatscribe.git
cd chankarts-beatscribe
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/uvicorn app.main:app --app-dir backend --port 8000
```

Optional but recommended for publication-quality PDF: **MuseScore Studio 4**
(`brew install --cask musescore`). Without it a built-in PDF engraver is used automatically.

### Frontend

```bash
cd frontend
npm install
npm run dev              # http://localhost:5173 (proxies /api to :8000)
npm run build            # static production build (see below)
npm run build:standalone # build that talks to /api — for the FastAPI-served app
```

**API configuration.** The API base URL comes from `VITE_API_BASE_URL`
(see `frontend/src/services/api.ts`):

| Build | Value | Behaviour |
|---|---|---|
| `npm run dev` | (unset) | `/api`, proxied to `localhost:8000` |
| `npm run build` | (unset) | **Honest "no processing backend connected" state** — static hosting cannot run the Python pipeline |
| `npm run build:standalone` | `/api` | Served by the FastAPI app, which also serves `frontend/dist` at `/` |
| custom | any URL | A deployed backend, e.g. `https://api.example.com/api` |

Static hosting (GitHub Pages / Cloudflare Pages) cannot execute the FastAPI backend or Demucs. The
production build at <https://chankarts.com/beatscribe/> is therefore an interface preview and says
so plainly; it never claims to process audio.

### Tests

```bash
cd backend
../.venv/bin/python -m pytest -q                   # unit + workflow (fast)
../.venv/bin/python -m pytest -q -m integration    # real models + accuracy report
```

### Sample score

```bash
.venv/bin/python backend/scripts/render_sample.py  # docs/sample_score.pdf + .png
```

### Publishing to the ChankArts website

```bash
cd frontend
node scripts/publish-to-chankarts-site.mjs         # test + build + publish + validate
```

---

## 3. Repository layout

```
chankarts-beatscribe/
├── docs/
│   ├── PHASE_0_FEASIBILITY.md   # architecture, model evaluation, risks, measured results
│   ├── API_CONTRACT.md          # binding frontend/backend contract
│   ├── sample_score.pdf         # example output (MuseScore engine)
│   ├── sample_builtin.pdf       # example output (built-in fallback engine)
│   └── long_score.pdf           # multi-system example
├── backend/
│   ├── app/
│   │   ├── api/routes.py        # HTTP API (the approval gate is enforced here AND in services)
│   │   ├── core/                # data model, notation profile, storage, jobs
│   │   └── services/            # one module per processing stage (independently testable)
│   ├── scripts/render_sample.py
│   ├── scripts/acceptance_run.py
│   └── tests/                   # unit, workflow, and real-model integration tests
│       └── fixtures/            # synthetic reference-labelled drum audio + ground truth
├── frontend/                    # React + TypeScript + Vite, VexFlow score rendering
│   ├── public/                  # BeatScribe mark, promo tile, manifest
│   └── scripts/publish-to-chankarts-site.mjs
└── requirements.txt
```

---

## 4. The two human gates

**Gate 1 — separation approval.** `POST /api/projects/{id}/transcriptions` returns
`403 SEPARATION_NOT_APPROVED` unless the referenced separation attempt was approved by a human.
This is enforced in the API layer *and* in the service layer, and covered by tests
(`test_transcription_is_refused_without_human_approval`). A disabled button is not the control.

**Gate 2 — score review.** The score is editable before export: change an instrument, add/remove a
hit, correct timing, flag or confirm events, and revert any edit to the AI original. The original
AI output is preserved and never destroyed.

Uncertain AI output is **flagged, never hidden**. Confidence is presented as an aid, not as proof.

---

## 5. Design notes

- `timestamp_seconds` (the performance) and `notation_position` (the engraving) are separate fields
  on every event. Quantisation is a view over the data, never a mutation.
- Notation placement is data (`chankarts-standard-v1` profile), so other publisher conventions can
  be added without touching renderers.
- Processing stages are adapters: `SourceSeparator` and `DrumTranscriber` are registries, so models
  can be swapped without rebuilding the application.
- Projects are local-first and self-contained; expensive AI results are stored, never recomputed.

---

**BeatScribe** — Drum Transcription & Notation
From audio to notation.
A ChankArts product · Developed by ChankArts Digital Labs · © 2026 Chanakya Shukla
