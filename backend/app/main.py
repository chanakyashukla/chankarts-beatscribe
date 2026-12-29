"""BeatScribe — FastAPI application entry point."""
from __future__ import annotations

from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse

from .api.routes import router
from .config import settings
from .core.rate_limit import RateLimiter, RateLimitExceeded, bucket_for, client_key

app = FastAPI(
    title="BeatScribe — Drum Transcription & Notation",
    description=(
        "Turn drum recordings into editable percussion scores. From audio to notation.\n\n"
        "A ChankArts product, developed by ChankArts Digital Labs. © 2026 Chanakya Shukla.\n\n"
        "AI assists the musician. The musician remains in control: drum separation must be "
        "approved by a human before transcription, and the generated score is reviewed and "
        "corrected before export."
    ),
    version=settings.app_version,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Range", "Accept-Ranges", "X-Error-Code", "Retry-After"],
)

rate_limiter = RateLimiter(settings.rate_limit_state_path, enabled=settings.rate_limit_enabled)

_LIMITS = {
    "general": (settings.rate_limit_general_per_minute, 60),
    "job": (settings.rate_limit_job_per_minute, 60),
    "upload": (settings.rate_limit_uploads_per_hour, 3600),
    "separation": (settings.rate_limit_separations_per_hour, 3600),
    "transcription": (settings.rate_limit_transcriptions_per_hour, 3600),
    "export": (settings.rate_limit_exports_per_hour, 3600),
}


@app.middleware("http")
async def protect_api(request: Request, call_next):
    """Public-deployment protection: optional shared key + server-side rate limits.

    Both are no-ops unless configured, so local development is unaffected.
    `/api/health` is always exempt so Render's health check keeps working.
    """
    path = request.url.path
    if not path.startswith("/api/") or path == "/api/health":
        return await call_next(request)

    if settings.api_key:
        provided = request.headers.get("x-beatscribe-key", "")
        if provided != settings.api_key:
            return JSONResponse(
                {"detail": "Invalid or missing API key.", "code": "UNAUTHORIZED"},
                status_code=401,
            )

    if rate_limiter.enabled:
        bucket = bucket_for(request.method, path)
        limit, window = _LIMITS.get(bucket, _LIMITS["general"])
        try:
            rate_limiter.hit(client_key(request), bucket, limit, window)
        except RateLimitExceeded as exc:
            return JSONResponse(
                {"detail": str(exc), "code": "RATE_LIMITED"},
                status_code=429,
                headers={"Retry-After": str(exc.retry_after)},
            )

    return await call_next(request)

app.include_router(router)


@app.get("/api/health")
def health() -> dict:
    return {"status": "ok", "app": settings.app_name, "version": settings.app_version}


FRONTEND_DIST = Path(__file__).resolve().parent.parent.parent / "frontend" / "dist"


@app.get("/{full_path:path}", include_in_schema=False)
def spa(full_path: str):
    """Serve the built frontend when present (production mode)."""
    if FRONTEND_DIST.exists():
        candidate = FRONTEND_DIST / full_path
        if full_path and candidate.is_file():
            return FileResponse(candidate)
        index = FRONTEND_DIST / "index.html"
        if index.exists():
            return FileResponse(index)
    return JSONResponse(
        {"detail": "Frontend build not found. Run `npm run build` in frontend/ or use the Vite dev server."},
        status_code=200,
    )
