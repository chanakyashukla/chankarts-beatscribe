# Deploying the BeatScribe backend

https://chankarts.com/beatscribe/ ships as a static interface. Separation and transcription run in the Python backend, which static hosting cannot execute. This document deploys that backend so the product works online end to end.

Render is the recommended host (render.yaml is ready at the repository root).

---

## What gets deployed

| Piece | Detail |
|---|---|
| Service | beatscribe-api — FastAPI (app.main:app) |
| Models | Demucs v4 (htdemucs) for separation, ADTOF CRNN for transcription |
| Instance | 2c-4g — 2 CPUs / 4 GB RAM, $85/month |
| Region | Singapore — closer to users in India |
| Disk | 5 GB persistent volume at /opt/render/project/storage ($1.25/month) |
| Health check | GET /api/health |

**Why this instance size.** A real Demucs run peaks at **1.77 GB RSS** (measured with /usr/bin/time -l on a separation run). A 2 GB service leaves too little room for the Python runtime, audio buffers, model inference and API overhead. The 4 GB 2c-4g web-service plan provides safer headroom.

**Current estimated fixed cost:** $86.25/month ($85 web service + $1.25 5 GB disk), before applicable taxes or any account-specific charges. Render's current Web Service compute plans do not include the flex Workflow plan; flex is a Workflow compute plan, not a Web Service plan. Do not use plan: flex for this service.

**Expect CPU-bound separations.** Render instances have no GPU. Demucs runs on CPU; actual processing time depends on the recording, model and CPU load. Jobs are asynchronous with progress reporting, so the UI stays responsive.

---

## Deploy steps

### 1. Create the service

1. Open https://dashboard.render.com → New → Blueprint.
2. Connect chanakyashukla/chankarts-beatscribe.
3. Render reads render.yaml and provisions the service + disk.
4. Confirm service plan 2c-4g, region Singapore, and disk size 5 GB.
5. Review the estimated charge, then apply the Blueprint.
6. Wait for the first build (PyTorch is a large install; the initial model download can also take time).

### 2. Wait for the service to be live

```bash
curl https://beatscribe-api.onrender.com/api/health
# {"status":"ok","app":"BeatScribe","version":"1.0.0"}
```

Use the exact service URL Render assigns; do not assume the default hostname if Render displays a different one.

### 3. Point the frontend at it

Only after the health check returns the expected JSON and the remote acceptance run passes, build the frontend with the actual backend URL:

```bash
cd frontend
VITE_API_BASE_URL=https://beatscribe-api.onrender.com/api npm run build
node ../scripts/publish-to-chankarts-site.mjs --skip-backend-tests
cd ../../chankarts-site && git add beatscribe && git commit -m "Point BeatScribe at the live backend" && git push
```

Cloudflare Pages deploys https://chankarts.com/beatscribe/ automatically.

VITE_API_BASE_URL must include the /api suffix. With it set, the interface treats the backend as configured. This must only be done after the backend is live and verified.

### 4. Verify end to end

```bash
BEATSCRIBE_API_BASE=https://beatscribe-api.onrender.com .venv/bin/python backend/scripts/acceptance_run.py
```

It exercises upload → real Demucs separation → the human approval gate (must return 403 before approval) → real ADTOF transcription → score → human edit → PDF export.

---

## Public API safety — implemented server-side

The service runs a real CPU-bound model. An unrestricted public endpoint can be
driven by anyone who discovers its URL. These controls are implemented in
`backend/app/core/rate_limit.py` and enforced by the API middleware; they are on
by default in production.

**Rate limits (per client, per action class, all env-configurable):**

| Action | Default | Env var |
|---|---:|---|
| General API requests | 180 / minute | `CHANKARTS_RATE_LIMIT_GENERAL_PER_MINUTE` |
| Job progress polling | 600 / minute | `CHANKARTS_RATE_LIMIT_JOB_PER_MINUTE` |
| Audio uploads | 12 / hour | `CHANKARTS_RATE_LIMIT_UPLOADS_PER_HOUR` |
| Drum separations (Demucs) | 6 / hour | `CHANKARTS_RATE_LIMIT_SEPARATIONS_PER_HOUR` |
| Transcriptions (ADTOF) | 30 / hour | `CHANKARTS_RATE_LIMIT_TRANSCRIPTIONS_PER_HOUR` |
| PDF exports | 30 / hour | `CHANKARTS_RATE_LIMIT_EXPORTS_PER_HOUR` |

Requests over the allowance receive **HTTP 429** with a `Retry-After` header and
`{"detail": ..., "code": "RATE_LIMITED"}`.

- **Counters are persisted** to `<storage_dir>/rate_limits.json`, so a process
  restart cannot reset a client's quota. Verified by restarting the server and
  confirming a limited client is still limited.
- **Job polling has its own bucket** because the UI polls every second during a
  separation; a shared bucket would have produced 429s mid-job.
- **`/api/health` is never limited**, so Render's health check always works.
- **Upload limits are enforced**: max size `CHANKARTS_MAX_UPLOAD_MB` (250) returns
  **413 `AUDIO_TOO_LARGE`**; max duration `CHANKARTS_MAX_DURATION_MINUTES` (15)
  returns **400 `INVALID_AUDIO`**; unsupported formats return 400. The original
  upload is preserved read-only and never modified.
- **Single-worker execution is unchanged** (`CHANKARTS_JOB_WORKERS=1`), so at most
  one heavy separation runs at a time.
- **IP identification is best-effort** (`X-Real-IP`, then `X-Forwarded-For` as set
  by the platform). It deters casual abuse; it is not a substitute for accounts.

**Important — what these controls are not:**

- CORS limits which browser origins can *read* responses. It is not
  authentication and does not block direct HTTP clients.
- `CHANKARTS_API_KEY` / `VITE_API_KEY` is an optional extra layer only. A key
  embedded in a public browser bundle can be extracted, so it is not a secret and
  must not be treated as reliable protection.
- There is no user-account model yet (release 1 is anonymous by design), so this
  remains a controlled public beta rather than a fully authenticated service.

Because Render bills a Web Service a **fixed monthly amount regardless of usage**,
the practical abuse risk is availability and bandwidth overage rather than a
runaway compute bill — which is what the limits above protect.

Uploads live on the persistent disk. Deleting a project deletes its assets.

---

## Costs (verified against Render's published pricing, Dec 2026)

| Item | Cost |
|---|---:|
| `2c-4g` Web Service (2 CPU, 4 GB) | $85/month |
| 5 GB persistent disk ($0.25/GB) | $1.25/month |
| **Estimated fixed total** | **$86.25/month** |
| Model weights download | No separate storage fee beyond the disk, once cached |

Verified on render.com/pricing and render.com/docs/compute-plans: the Web Service
compute table lists **2 CPU / 4 GB = $85/month, plan ID `2c-4g`**, and persistent
disks are **$0.25 per GB per month**.

**⚠ Possible additional charge — workspace tier.** Render also bills a workspace
subscription: **Hobby $0/month + compute**, **Pro $25/month + compute**. This
estimate assumes a **Hobby** workspace. If the Render workspace used for this
service is on **Pro**, the real recurring total is **$86.25 + $25 = $111.25/month**.
Confirm which tier the workspace is on in the Render Dashboard before applying the
Blueprint, and treat that as the figure needing approval if it differs from $86.25.

Prices may change; confirm in the Render Dashboard before applying.

---

## Local run (unchanged)

```bash
.venv/bin/uvicorn app.main:app --app-dir backend --port 8000
cd frontend && npm run build:standalone     # talks to /api on the same origin
```

The local workflow, tests and approval gate are unaffected by deployment config.
