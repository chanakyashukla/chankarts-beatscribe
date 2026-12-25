"""Background job execution.

Separation and transcription are long-running (Blueprint §14). Everything runs through this
manager so the API never blocks and the UI always has a real stage/progress to show.

Release 1 runs jobs in-process on a thread pool. The interface (create / update / get / cancel) is
deliberately queue-shaped so Redis+workers can replace it later without touching the services.
"""
from __future__ import annotations

import threading
import time
import traceback
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Callable

from .models import Job, JobStatus, Stage


class JobCancelled(Exception):
    """Raised inside a job body when the user cancels."""


class JobHandle:
    def __init__(self, manager: "JobManager", job: Job) -> None:
        self._manager = manager
        self.job = job
        self._cancel = threading.Event()

    @property
    def job_id(self) -> str:
        return self.job.job_id

    def cancelled(self) -> bool:
        return self._cancel.is_set()

    def cancel(self) -> None:
        self._cancel.set()

    def check_cancelled(self) -> None:
        if self._cancel.is_set():
            raise JobCancelled()

    def progress(self, value: float, message: str | None = None, stage: Stage | None = None) -> None:
        self.check_cancelled()
        self._manager.update(self.job.job_id, progress=max(0.0, min(1.0, value)),
                            message=message, stage=stage)


class JobManager:
    def __init__(self, workers: int = 1) -> None:
        self._executor = ThreadPoolExecutor(max_workers=workers, thread_name_prefix="chankarts-job")
        self._jobs: dict[str, Job] = {}
        self._handles: dict[str, JobHandle] = {}
        self._lock = threading.RLock()

    def create(self, project_id: str, kind: str, stage: Stage = Stage.PREPARING_AUDIO) -> JobHandle:
        job = Job(project_id=project_id, kind=kind, stage=stage, status=JobStatus.QUEUED)
        handle = JobHandle(self, job)
        with self._lock:
            self._jobs[job.job_id] = job
            self._handles[job.job_id] = handle
        return handle

    def submit(self, handle: JobHandle, fn: Callable[[JobHandle], Any]) -> None:
        def _run() -> None:
            self.update(handle.job_id, status=JobStatus.RUNNING, progress=0.0, message="Starting")
            try:
                result = fn(handle)
                self.update(handle.job_id, status=JobStatus.SUCCEEDED, progress=1.0,
                            message="Done", result_ref=result if isinstance(result, str) else None)
            except JobCancelled:
                self.update(handle.job_id, status=JobStatus.CANCELLED, message="Cancelled by user")
            except Exception as exc:  # noqa: BLE001 - surfaced to the UI verbatim
                traceback.print_exc()
                self.update(handle.job_id, status=JobStatus.FAILED, error=str(exc))

        self._executor.submit(_run)

    def update(self, job_id: str, **fields: Any) -> None:
        with self._lock:
            job = self._jobs.get(job_id)
            if job is None:
                return
            for k, v in fields.items():
                if v is not None or k in ("error", "result_ref", "message"):
                    setattr(job, k, v)
            job.updated_at = time.time()

    def get(self, job_id: str) -> Job | None:
        with self._lock:
            job = self._jobs.get(job_id)
            return job.model_copy(deep=True) if job else None

    def cancel(self, job_id: str) -> bool:
        with self._lock:
            handle = self._handles.get(job_id)
        if handle:
            handle.cancel()
            return True
        return False


jobs = JobManager(workers=1)
