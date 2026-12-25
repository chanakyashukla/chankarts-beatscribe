"""Project storage.

Release 1 is local-first: one JSON document per project plus an asset directory.
Originals are written once and never modified (Blueprint §3).

The store is intentionally boring: atomic writes (tmp file + os.replace) so a crash mid-save can
never corrupt a student's work, and every processing artefact is addressable by path so expensive
AI results are preserved and never recomputed needlessly (Blueprint §13).
"""
from __future__ import annotations

import json
import os
import shutil
import threading
from pathlib import Path

from ..config import settings
from .models import Project


class ProjectStore:
    def __init__(self, root: Path | None = None) -> None:
        self.root = Path(root or settings.projects_dir)
        self.root.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()

    # --- paths -------------------------------------------------------------------
    def project_dir(self, project_id: str) -> Path:
        return self.root / project_id

    def doc_path(self, project_id: str) -> Path:
        return self.project_dir(project_id) / "project.json"

    def original_dir(self, project_id: str) -> Path:
        return self.project_dir(project_id) / "original"

    def stems_dir(self, project_id: str) -> Path:
        return self.project_dir(project_id) / "stems"

    def exports_dir(self, project_id: str) -> Path:
        return self.project_dir(project_id) / "exports"

    def work_dir(self, project_id: str) -> Path:
        return self.project_dir(project_id) / "work"

    def ensure_dirs(self, project_id: str) -> None:
        for d in (self.project_dir(project_id), self.original_dir(project_id),
                  self.stems_dir(project_id), self.exports_dir(project_id), self.work_dir(project_id)):
            d.mkdir(parents=True, exist_ok=True)

    # --- documents ----------------------------------------------------------------
    def create(self, project: Project) -> Project:
        with self._lock:
            self.ensure_dirs(project.project_id)
            self.save(project)
            return project

    def save(self, project: Project) -> None:
        with self._lock:
            project.touch()
            path = self.doc_path(project.project_id)
            path.parent.mkdir(parents=True, exist_ok=True)
            payload = project.model_dump(mode="json")
            tmp = path.with_suffix(".json.tmp")
            tmp.write_text(json.dumps(payload, indent=2), encoding="utf-8")
            os.replace(tmp, path)

    def load(self, project_id: str) -> Project:
        with self._lock:
            path = self.doc_path(project_id)
            if not path.exists():
                raise KeyError(f"project {project_id} not found")
            data = json.loads(path.read_text(encoding="utf-8"))
            return Project.model_validate(data)

    def exists(self, project_id: str) -> bool:
        return self.doc_path(project_id).exists()

    def list_projects(self) -> list[Project]:
        out: list[Project] = []
        if not self.root.exists():
            return out
        for d in sorted(self.root.iterdir(), key=lambda p: p.stat().st_mtime, reverse=True):
            if (d / "project.json").exists():
                try:
                    out.append(self.load(d.name))
                except Exception:
                    continue
        return out

    def delete(self, project_id: str) -> bool:
        with self._lock:
            d = self.project_dir(project_id)
            if not d.exists():
                return False
            shutil.rmtree(d)
            return True


# Process-wide singleton used by the API and the workers.
store = ProjectStore()
