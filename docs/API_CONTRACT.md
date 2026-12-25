# BeatScribe — API & Data Contract (v1)

This is the **binding contract** between `backend/` and `frontend/`. The frontend renders state and
sends user intent; it never computes music. All musical values come from the backend.

Base URL in dev: `http://localhost:8000`

Errors are always: `{"detail": "<human readable message>", "code": "MACHINE_CODE"}` with proper HTTP
status (400 validation, 403 gate violation, 404 missing, 409 conflict/state, 413 too large,
415 unsupported media, 500 internal, 503 model unavailable).

---

## 1. Core types

### 1.1 Instrument

```
"kick" | "snare" | "hihat_closed" | "hihat_open" | "hihat_pedal"
| "tom_high" | "tom_mid" | "tom_floor"
| "crash" | "ride" | "ride_bell"
| "splash" | "china" | "rimshot" | "cross_stick" | "unknown"
```

### 1.2 DrumEvent — the central record (Blueprint §15)

```jsonc
{
  "event_id": "ev_01H...",
  "timestamp_seconds": 12.4832,      // ORIGINAL audio timing. Never quantised. Never edited by quantisation.
  "instrument_type": "snare",
  "confidence": 0.83,                 // 0..1
  "velocity_estimate": 96,            // 1..127
  "beat_position": 3.5,               // beats from the start of the piece (float). null if unaligned
  "subdivision": "1/8",               // "1/1"|"1/2"|"1/4"|"1/8"|"1/16"|"1/32"|"1/8T"|"1/16T"|null
  "measure_number": 12,               // 1-based, null until aligned
  "notation_position": 1.5,          // quarter-note units from the start of the measure
  "accent": false,
  "review_status": "needs_review",    // "auto" | "confirmed" | "edited" | "needs_review"
  "source": "ai",                     // "ai" | "human"
  "timing_deviation_ms": -14.2,       // timestamp vs. its notated position. Preserved, displayed.
  "ai_original": { ... }              // snapshot of the AI's original values, present after edits
}
```

**Rule:** `timestamp_seconds` is authoritative for audio playback; `notation_position` is
authoritative for engraving. Both are always present after alignment.

### 1.3 Musical parameters

```jsonc
{
  "bpm_mode": "manual",               // "manual" | "auto"
  "bpm": 120.0,                       // user value when manual
  "time_signature_mode": "manual",    // "manual" | "auto"
  "time_signature": { "numerator": 4, "denominator": 4 },   // may be null
  "detected_bpm": 119.8,
  "bpm_candidates": [
    { "bpm": 119.8, "confidence": 0.72, "interpretation": "as-notated" },
    { "bpm": 59.9,  "confidence": 0.18, "interpretation": "half-time" },
    { "bpm": 239.6, "confidence": 0.10, "interpretation": "double-time" }
  ],
  "detected_time_signature": { "numerator": 4, "denominator": 4 },
  "meter_candidates": [
    { "time_signature": {"numerator": 4, "denominator": 4}, "confidence": 0.62 }
  ],
  "discrepancy_warning": "AI estimates 128 BPM but you entered 120 BPM. Your value will be used."
}
```

The user's value **always wins**. `discrepancy_warning` is advisory text only (Blueprint §4.C).

### 1.4 Separation attempt

```jsonc
{
  "attempt_id": "sep_01H...",
  "model_name": "htdemucs",
  "model_version": "4.1.0",
  "parameters": { "shifts": 1, "overlap": 0.25, "segment": null, "device": "mps" },
  "status": "awaiting_approval",   // "queued"|"running"|"awaiting_approval"|"approved"|"rejected"|"failed"
  "created_at": "2026-12-18T12:00:00Z",
  "processing_seconds": 214.3,
  "stem_duration_seconds": 241.0,
  "stem_url": "/api/projects/p_1/separations/sep_1/audio",
  "approval": {
    "status": "approved",          // "pending" | "approved" | "rejected"
    "approved_at": "2026-12-18T12:10:00Z",
    "checklist": { "isolated": true, "no_leakage": true, "nothing_missing": true,
                   "kick_snare_clear": true, "cymbals_clear": true, "suitable": true },
    "notes": "minor vocal bleed in chorus 2",
    "reviewer": "human"
  },
  "error": null
}
```

### 1.5 Score document (for the renderer)

```jsonc
{
  "title": "Song Title",
  "tempo_bpm": 120,
  "time_signature": { "numerator": 4, "denominator": 4 },
  "notation_profile_id": "chankarts-standard-v1",
  "quantise_grid": "1/16",
  "legend": [
    { "instrument": "kick", "label": "Bass Drum", "notehead": "normal",
      "staff_position": "F4", "stem": "down", "confidence_policy": "model" }
  ],
  "measures": [
    {
      "number": 1,
      "start_seconds": 0.0,
      "is_pickup": false,
      "uncertain": true,             // contains at least one needs_review event
      "voices": {
        "up":   [ /* NotationItem[] */ ],
        "down": [ /* NotationItem[] */ ]
      }
    }
  ],
  "statistics": { "total_events": 512, "needs_review": 37, "human_edited": 4 }
}
```

### 1.6 NotationItem

```jsonc
{
  "kind": "note",                    // "note" | "rest" | "tied_note"
  "event_id": "ev_...",              // null for rests
  "instrument": "hihat_closed",
  "staff_position": "G5",            // "D4".."A5" per the notation profile
  "notehead": "x",                   // "normal" | "x" | "circle_x" | "diamond" | "triangle"
  "stem": "up",                      // "up" | "down"
  "start_quarters": 0.0,             // position within the measure, quarter-note units
  "duration_quarters": 0.5,          // rendered duration (dots already applied)
  "type": "eighth",                  // "whole"|"half"|"quarter"|"eighth"|"16th"|"32nd"
  "dots": 0,
  "beam": { "level1": "begin", "level2": null },   // "begin"|"continue"|"end"|null
  "tie_forward": false,              // ties to a note of the same instrument in the next measure
  "accent": false,
  "confidence": 0.83,
  "review_status": "needs_review",
  "source": "ai",
  "timestamp_seconds": 12.4832,
  "velocity": 96
}
```

`voices.up` = hi-hats, cymbals, snare, toms (stem up).
`voices.down` = kick, pedal hi-hat (stem down).
Rests are emitted explicitly so rhythm reads correctly. Every event appears **exactly once**.

---

## 2. Endpoints

### System
| Method | Path | Purpose |
|---|---|---|
| GET | `/api/system/capabilities` | Adapters available, MuseScore availability, notation profiles, limits |

```jsonc
{
  "app_version": "1.0.0",
  "separators": [ {"id": "htdemucs", "label": "Demucs v4 (HTDemucs)", "installed": true},
                  {"id": "htdemucs_ft", "label": "Demucs v4 fine-tuned", "installed": true} ],
  "transcribers": [ {"id": "adtof", "label": "ADTOF neural (Zehren et al.)", "installed": true, "classes": 5},
                    {"id": "dsp_baseline", "label": "DSP baseline (no model)", "installed": true, "classes": 5} ],
  "notation_profiles": [ {"id": "chankarts-standard-v1", "label": "ChankArts Standard v1"} ],
  "pdf_engine": {"id": "musescore", "available": true, "fallback": "browser-print"},
  "limits": {"max_upload_mb": 250, "max_duration_minutes": 15, "supported_formats": ["mp3","wav","flac","m4a"]}
}
```

### Projects
| Method | Path | Purpose |
|---|---|---|
| POST | `/api/projects` | `{"title": "...", "artist": "..."}` → `Project` |
| GET | `/api/projects` | list summaries |
| GET | `/api/projects/{pid}` | full `Project` |
| PATCH | `/api/projects/{pid}` | `{"title": "..."}` |
| DELETE | `/api/projects/{pid}` | deletes project **and** all audio assets |

### Audio
| Method | Path | Purpose |
|---|---|---|
| POST | `/api/projects/{pid}/audio` | multipart `file` → `AudioMeta` |
| GET | `/api/projects/{pid}/audio` | `AudioMeta` |
| GET | `/api/projects/{pid}/audio/stream` | audio bytes (Range-capable) for playback |
| GET | `/api/projects/{pid}/audio/peaks?resolution=1200` | `{"peaks": [[min,max], ...], "duration": 241.0, "channels": 2}` |
| DELETE | `/api/projects/{pid}/audio` | remove audio (keeps project) |

`AudioMeta`: `{filename, format, size_bytes, duration_seconds, sample_rate, channels, uploaded_at}`.
The original file is stored read-only and never modified (Blueprint §3).

### Musical parameters
| Method | Path | Purpose |
|---|---|---|
| GET | `/api/projects/{pid}/parameters` | current `MusicalParameters` |
| PUT | `/api/projects/{pid}/parameters` | set modes/values |
| POST | `/api/projects/{pid}/parameters/estimate` | run tempo+meter estimation → `MusicalParameters` with candidates |

### Separation (Stage 2)
| Method | Path | Purpose |
|---|---|---|
| POST | `/api/projects/{pid}/separations` | `{"separator_id": "htdemucs", "params": {...}}` → `SeparationAttempt` + `job_id` |
| GET | `/api/projects/{pid}/separations` | list attempts (retry history preserved) |
| GET | `/api/projects/{pid}/separations/{sid}` | one attempt |
| GET | `/api/projects/{pid}/separations/{sid}/audio` | drum stem bytes (Range-capable) |
| POST | `/api/projects/{pid}/separations/{sid}/approve` | body `{"approved": true, "checklist": {...}, "notes": "..."}` |

Rejecting = `{"approved": false, ...}` → status `rejected`; the project may then start another
attempt. There is no "force transcribe" path.

### Transcription (Stage 3) — **gated**
| Method | Path | Purpose |
|---|---|---|
| POST | `/api/projects/{pid}/transcriptions` | `{"separation_attempt_id": "sep_...", "transcriber_id": "adtof"}` → `Transcription` + `job_id` |
| GET | `/api/projects/{pid}/transcriptions` | list (revisions preserved) |
| GET | `/api/projects/{pid}/transcriptions/{tid}` | one transcription |

**Gate rule (HTTP 403):** if the referenced separation attempt is not `approved`,
`POST /transcriptions` returns

```json
{ "detail": "This drum separation has not been approved by a human reviewer yet.", "code": "SEPARATION_NOT_APPROVED" }
```

This is enforced in the service layer and covered by API tests (Blueprint §6).

`Transcription`: `{transcription_id, separation_attempt_id, transcriber_id, status, created_at,
event_count, needs_review_count, parameters_used, accuracy_notes}`

### Events (editing)
| Method | Path | Purpose |
|---|---|---|
| GET | `/api/projects/{pid}/events` | all events of the current transcription |
| PATCH | `/api/projects/{pid}/events/{eid}` | edit `{"instrument_type", "timestamp_seconds", "notation_position", "accent", "review_status"}` |
| POST | `/api/projects/{pid}/events` | add a hit `{"instrument_type", "timestamp_seconds"}` |
| DELETE | `/api/projects/{pid}/events/{eid}` | remove a hit |
| POST | `/api/projects/{pid}/events/{eid}/revert` | restore the AI original |
| POST | `/api/projects/{pid}/events/review` | bulk `{"event_ids": [...], "review_status": "confirmed"}` |

Every mutation writes a **revision** entry; the original AI output is immutable.

### Score
| Method | Path | Purpose |
|---|---|---|
| GET | `/api/projects/{pid}/score` | `ScoreDocument` (§1.5) |
| PUT | `/api/projects/{pid}/score/settings` | `{"quantise_grid": "1/16", "notation_profile_id": "...", "show_confidence": true}` |
| GET | `/api/projects/{pid}/score/revisions` | revision history |
| POST | `/api/projects/{pid}/score/revisions` | snapshot current as a named revision |
| GET | `/api/projects/{pid}/score/musicxml` | raw MusicXML (debug / future export) |

### Export (Stage 6)
| Method | Path | Purpose |
|---|---|---|
| POST | `/api/projects/{pid}/exports` | `{"format": "pdf", "title": "...", "artist": "...", "include_legend": true, "include_header": true}` → `ExportJob` |
| GET | `/api/projects/{pid}/exports` | list |
| GET | `/api/projects/{pid}/exports/{xid}/download` | the PDF |

### Jobs
| Method | Path | Purpose |
|---|---|---|
| GET | `/api/jobs/{jid}` | `{job_id, stage, status, progress: 0..1, message, error, result_ref}` |

Job `status`: `"queued" | "running" | "succeeded" | "failed" | "cancelled"`.
Stages (Blueprint §14): `uploading, preparing_audio, separating, awaiting_separation_approval,
analysing, generating_notation, ready_for_review, exporting, completed, failed`.

---

## 3. Processing state of a project

`GET /api/projects/{pid}` returns the aggregate:

```jsonc
{
  "project_id": "p_01H...",
  "title": "Song Title",
  "artist": "Artist",
  "created_at": "...", "updated_at": "...",
  "stage": "awaiting_separation_approval",
  "audio": { /* AudioMeta | null */ },
  "parameters": { /* MusicalParameters */ },
  "separation_attempts": [ /* SeparationAttempt[] newest first */ ],
  "approved_separation_id": "sep_..." | null,
  "transcriptions": [ /* Transcription[] newest first */ ],
  "active_transcription_id": "tr_..." | null,
  "score": { /* ScoreDocument | null */ },
  "exports": [ {"export_id": "...", "format": "pdf", "created_at": "...", "status": "succeeded"} ],
  "revision_count": 3
}
```

---

## 4. Frontend implementation requirements

1. **Never** derive a musical position locally. Positions come from `ScoreDocument`.
2. Playback of "the same moment" in original vs. drum stem must stay in sync: use one shared
   transport (single clock, two `HTMLAudioElement`s) and seek both (Blueprint §6).
3. The transcription action must be **visibly disabled with a reason** while also being safe: expect
   and handle HTTP 403 gracefully.
4. Confidence display: `>= 0.85` normal, `0.60–0.85` subtle marker, `< 0.60` prominent marker.
   Text must say confidence is an aid, not proof (Blueprint §9).
5. Every AI-generated vs human-edited difference must be visually distinguishable.
6. Long jobs show progress + stage + a cancel affordance; never a frozen screen.
7. Themes (`standard`, `gold_on_black`) must be applied via CSS custom properties only.
8. Print styles must exist for the score page.
