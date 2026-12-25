# BeatScribe — Frontend

AI-assisted drum transcription & learning tool for ChankArts Digital Labs.
**"AI assists the musician. The musician remains in control."**

## Run it

```bash
npm install        # vexflow@5.12.0 is already vendored in node_modules
npm run dev        # http://localhost:5173 — /api is proxied to http://localhost:8000
npm run build      # type-checks (tsc --noEmit) + production build → dist/
npm run preview    # serve the production build
```

The backend must be running on `http://localhost:8000` (see `../docs/API_CONTRACT.md`).
If it is not, every screen shows a clear "Backend not running" state instead of failing silently.

## Structure

```
src/
  types/contract.ts        Every type from docs/API_CONTRACT.md, field-for-field
  services/api.ts          Single typed fetch client (all endpoints, verbatim error details)
  router.ts                Tiny hash router (no router library)
  hooks/                   useAsync, useJob (job polling), useTransport (shared audio clock), useTheme
  components/
    common/                Layout shell, form fields, banners, progress, modal
    audio/                 WaveformCanvas (draws /audio/peaks), TransportPanel (shared transport)
    upload/                Drag-and-drop upload + file summary
    parameters/            BPM + time-signature panels (user values always win)
    separation/            Job progress, Human Gate 1 checklist, retry dialog
    notation/              VexFlow score renderer, legend, event edit panel
    export/                Export options + history
    themes/                Theme switcher (CSS custom properties only)
  pages/                   Home, New Project, Separation Review, Transcription,
                           Score Review, Export, Projects, Settings, About
  styles/                  tokens.css (2 themes), base, components, print
```

## Rules the code follows

- **Never computes music.** `ScoreDocument` (`type`, `dots`, `beam`, `start_quarters`,
  `duration_quarters`) is the only source of musical truth; VexFlow draws it as-is.
- **Two human gates**: separation approval (server-enforced 403) and score review before export.
- **Confidence is an aid, not proof**: ≥ 0.85 normal, 0.60–0.85 subtle marker, < 0.60 prominent
  marker — flagged, never hidden.
- **AI vs human edits** are visually distinct; the AI original stays immutable and restorable.
- Errors always surface the server's `detail` text verbatim.
