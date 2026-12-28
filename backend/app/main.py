"""BeatScribe — FastAPI application entry point."""
from __future__ import annotations

from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse

from .api.routes import router
from .config import settings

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
    expose_headers=["Content-Range", "Accept-Ranges", "X-Error-Code"],
)


@app.middleware("http")
async def require_api_key(request: Request, call_next):
    """Optional shared-key protection for a public deployment (see Settings.api_key).

    Disabled unless `CHANKARTS_API_KEY` is set, so local use is unaffected.
    """
    if settings.api_key and request.url.path.startswith("/api/"):
        if request.url.path != "/api/health":
            provided = request.headers.get("x-beatscribe-key", "")
            if provided != settings.api_key:
                return JSONResponse(
                    {"detail": "Invalid or missing API key.", "code": "UNAUTHORIZED"},
                    status_code=401,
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
