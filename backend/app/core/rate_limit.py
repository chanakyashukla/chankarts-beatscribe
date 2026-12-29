"""Server-side abuse controls for a public BeatScribe deployment.

Why this exists: BeatScribe runs Demucs, a CPU-heavy model, on request. An
unrestricted public endpoint can be driven by anyone who finds the URL and will
cost real money. CORS is not authentication and a key embedded in a browser
bundle is not a secret, so limits are enforced here, server-side.

Design constraints (see docs/DEPLOYMENT.md):

  * per client, per action class (uploads / separations / transcriptions / exports)
  * counters are persisted to disk, so a process restart cannot reset a client's
    quota — the deployment has a persistent disk and a single instance, which
    makes a JSON state file the right mechanism
  * requests over the limit get HTTP 429 with Retry-After and a clear message
  * /api/health is never limited, so Render's health check keeps working
  * the single-worker execution model is unchanged; limits sit in front of it

IP identification is best-effort (X-Real-IP / X-Forwarded-For as set by the
hosting platform). It deters casual abuse; it is not a substitute for accounts.
"""
from __future__ import annotations

import json
import os
import threading
import time
from pathlib import Path

from fastapi import Request


class RateLimitExceeded(Exception):
    """Raised when a client has exceeded a bucket's allowance."""

    def __init__(self, retry_after: int, scope: str, limit: int, window_seconds: int) -> None:
        self.retry_after = max(1, int(retry_after))
        self.scope = scope
        self.limit = limit
        self.window_seconds = window_seconds
        super().__init__(
            f"Rate limit exceeded for {scope} ({limit} per {window_seconds}s). "
            f"Try again in {self.retry_after} seconds."
        )


class RateLimiter:
    """Fixed-window-per-client counters, persisted to a JSON file."""

    def __init__(self, path: Path, enabled: bool = True) -> None:
        self.path = Path(path)
        self.enabled = enabled
        self._lock = threading.RLock()
        self._state: dict[str, dict[str, list[float]]] = {}
        self._load()

    # -- persistence ---------------------------------------------------------

    def _load(self) -> None:
        try:
            if self.path.exists():
                raw = json.loads(self.path.read_text(encoding="utf-8"))
                buckets = raw.get("buckets", {})
                if isinstance(buckets, dict):
                    self._state = {
                        str(bucket): {
                            str(client): [float(t) for t in stamps]
                            for client, stamps in clients.items()
                            if isinstance(stamps, list)
                        }
                        for bucket, clients in buckets.items()
                        if isinstance(clients, dict)
                    }
        except Exception:
            # A corrupt state file must never take the API down.
            self._state = {}

    def _save(self) -> None:
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            payload = {"buckets": self._state, "saved_at": time.time()}
            tmp = self.path.with_suffix(".json.tmp")
            tmp.write_text(json.dumps(payload), encoding="utf-8")
            os.replace(tmp, self.path)
        except Exception:
            # Losing a counter is survivable; failing the request is not.
            pass

    def _prune(self, now: float, horizon: float = 3600.0) -> None:
        """Drop timestamps older than the longest window we use, and empty clients."""
        cutoff = now - horizon
        for bucket in list(self._state.keys()):
            clients = self._state[bucket]
            for client in list(clients.keys()):
                kept = [t for t in clients[client] if t > cutoff]
                if kept:
                    clients[client] = kept
                else:
                    del clients[client]
            if not clients:
                del self._state[bucket]

    # -- public API ----------------------------------------------------------

    def hit(self, client: str, bucket: str, limit: int, window_seconds: int) -> None:
        """Count one request. Raises RateLimitExceeded when over the allowance."""
        if not self.enabled or limit <= 0:
            return

        now = time.time()
        cutoff = now - window_seconds
        with self._lock:
            self._prune(now)
            clients = self._state.setdefault(bucket, {})
            stamps = [t for t in clients.get(client, []) if t > cutoff]
            if len(stamps) >= limit:
                retry_after = int(window_seconds - (now - stamps[0])) + 1
                raise RateLimitExceeded(retry_after, bucket, limit, window_seconds)
            stamps.append(now)
            clients[client] = stamps
            self._save()

    def snapshot(self) -> dict:
        """Current counters (for diagnostics/tests)."""
        with self._lock:
            return json.loads(json.dumps(self._state))


def client_key(request: Request) -> str:
    """Identify the caller. Prefer the platform-set client IP, then X-Forwarded-For."""
    real_ip = (request.headers.get("x-real-ip") or "").strip()
    if real_ip:
        return real_ip
    forwarded = (request.headers.get("x-forwarded-for") or "").strip()
    if forwarded:
        # Leftmost entry is the original client when the proxy chain is trusted.
        return forwarded.split(",")[0].strip() or "unknown"
    return request.client.host if request.client else "unknown"


def bucket_for(method: str, path: str) -> str:
    """Map an API route to its cost bucket."""
    if method == "GET" and "/api/jobs/" in path:
        # Job progress polling is a cheap read the UI does every second; it must
        # never trip a limit mid-separation, so it has its own generous bucket.
        return "job"
    if method == "POST":
        if path.endswith("/audio"):
            return "upload"
        if path.endswith("/separations"):
            return "separation"
        if path.endswith("/transcriptions"):
            return "transcription"
        if path.endswith("/exports"):
            return "export"
    return "general"
