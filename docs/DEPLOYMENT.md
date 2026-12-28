# Deploying the BeatScribe backend

`https://chankarts.com/beatscribe/` ships as a static interface. Separation and
transcription run in the Python backend, which static hosting cannot execute. This
document deploys that backend so the product works online end to end.

**Render is the recommended host** (`render.yaml` is ready at the repository root).

---

## What gets deployed

| Piece | Detail |
|---|---|
| Service | `beatscribe-api` — FastAPI (`app.main:app`) |
| Models | Demucs v4 (`htdemucs`) for separation, ADTOF CRNN for transcription |
| Instance | **flex** — up to 1 CPU / 4 GB, billed for active usage |
| Disk | 5 GB persistent volume at `/opt/render/project/storage` ($0.25/GB/mo) |
| Health check | `GET /api/health` |

**Why that instance size.** A real Demucs run peaks at **1.77 GB RSS** (measured with
`/usr/bin/time -l` on a separation run). The 512 MB tiers (Free, Starter) will not run
the model. `flex` gives up to 4 GB and only bills for active usage
($0.20/CPU-hour + $0.05/GB-hour).

**Expect slow separations.** Render instances have no GPU, so Demucs runs on CPU at
roughly real time to 1.5× real time — a 4-minute song takes several minutes. Jobs are
asynchronous with progress reporting, so the UI stays responsive.

---

## Deploy steps

### 1. Create the service

Either **(a) Blueprint**, no API key needed:

1. <https://dashboard.render.com> → **New** → **Blueprint**
2. Connect `chanakyashukla/chankarts-beatscribe`
3. Render reads `render.yaml` and provisions the service + disk
4. Wait for the first build (PyTorch is a large install — several minutes)

or **(b) API key**, scriptable:

```bash
export RENDER_API_KEY=rnd_...   # https://dashboard.render.com/account/api-keys
# Then create a Web Service pointing at the repo with the settings in render.yaml.
```

### 2. Wait for the service to be live

```bash
curl https://beatscribe-api.onrender.com/api/health
# {"status":"ok","app":"BeatScribe","version":"1.0.0"}
```

Note the exact service URL Render assigns.

### 3. Point the frontend at it

```bash
cd frontend
VITE_API_BASE_URL=https://beatscribe-api.onrender.com/api npm run build
node ../scripts/publish-to-chankarts-site.mjs --skip-backend-tests
cd ../../chankarts-site && git add beatscribe && git commit -m "Point BeatScribe at the live backend" && git push
```

Cloudflare Pages deploys `https://chankarts.com/beatscribe/` automatically.

> `VITE_API_BASE_URL` must include the `/api` suffix. With it set, the interface stops
> showing "Backend not running" and the full workflow becomes available.

### 4. Verify end to end

Run the acceptance journey against the deployed backend:

```bash
BEATSCRIBE_API_BASE=https://beatscribe-api.onrender.com .venv/bin/python backend/scripts/acceptance_run.py
```

It exercises upload → real Demucs separation → the human approval gate (must return
403 before approval) → real ADTOF transcription → score → human edit → PDF export.

---

## Hardening a public deployment

The service runs a real CPU-bound model. Without protection, anyone who finds the URL
can spend your compute budget.

1. **Shared API key** — set `CHANKARTS_API_KEY` in Render and rebuild the frontend with
   `VITE_API_KEY=<same value>`. Requests without the `X-BeatScribe-Key` header are
   rejected with `401`. `/api/health` stays open for the health check.
2. **CORS** — already limited to `chankarts.com`, `www.chankarts.com` and localhost
   dev servers (`CHANKARTS_CORS_ORIGINS` overrides).
3. **Storage** — uploads live on the persistent disk. Deleting a project deletes its
   assets. There is no auth model yet (release 1 is anonymous by design), so treat the
   deployment as semi-private until accounts exist.

---

## Costs (at time of writing)

| Item | Cost |
|---|---|
| `flex` instance | $0.20/CPU-hour + $0.05/GB-hour, active usage only |
| 5 GB persistent disk | $1.25/month |
| Model weights download | free, once, then cached on the disk |

---

## Local run (unchanged)

```bash
.venv/bin/uvicorn app.main:app --app-dir backend --port 8000
cd frontend && npm run build:standalone     # talks to /api on the same origin
```

The local workflow, tests and approval gate are unaffected by deployment config.
