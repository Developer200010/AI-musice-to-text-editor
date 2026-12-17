"""Project storage: one folder per project with JSON metadata files."""
import json
import os
import re
import shutil
import threading
import time
from pathlib import Path

from fastapi import HTTPException

from .config import PROJECTS_DIR, TEMP_DIR

ID_RE = re.compile(r"^[a-f0-9]{32}$")

STAGES = ["inspect", "transcribe", "analyze", "plan", "render"]
STAGE_LABELS = {
    "inspect": "Inspecting audio",
    "transcribe": "Listening to the vocals",
    "analyze": "Analyzing beats, energy and song structure",
    "plan": "Designing scenes from lyrics and mood",
    "render": "Rendering and encoding the video",
}
# Output file of each stage; a stage is skipped on retry if its file exists.
STAGE_OUTPUT = {
    "transcribe": "transcript.json",
    "analyze": "audio-analysis.json",
    "plan": "scene-plan.json",
    "render": "output/final.mp4",
}


def project_dir(pid: str, must_exist: bool = True) -> Path:
    if not ID_RE.match(pid or ""):
        raise HTTPException(400, "Invalid project id")
    d = PROJECTS_DIR / pid
    if must_exist and not (d / "project.json").exists():
        raise HTTPException(404, "Project not found")
    return d


def read_json(path: Path, default=None):
    for attempt in range(20):
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except (FileNotFoundError, json.JSONDecodeError):
            return default
        except PermissionError:  # file is being replaced right now; try again shortly
            if attempt == 19:
                raise
            time.sleep(0.05)


def _np_default(o):
    if hasattr(o, "item"):  # NumPy scalar (np.bool_, np.float32, ...)
        return o.item()
    if hasattr(o, "tolist"):
        return o.tolist()
    raise TypeError(f"{type(o).__name__} is not JSON serializable")


def write_json(path: Path, data) -> None:
    """Atomic write. On Windows the target can be briefly locked by a concurrent reader (status polling)
    or antivirus, so the final rename is retried for up to ~2 s before giving up."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f"{path.name}.{os.getpid()}.{threading.get_ident()}.tmp")  # unique per writer thread
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1, default=_np_default), encoding="utf-8")
    for attempt in range(40):
        try:
            os.replace(tmp, path)
            return
        except PermissionError:
            if attempt == 39:
                tmp.unlink(missing_ok=True)
                raise
            time.sleep(0.05)


def new_job_state() -> dict:
    return {
        "status": "idle",  # idle | queued | running | planned | done | failed | cancelled
        "stage": None,
        "stages": {s: "pending" for s in STAGES},
        "progress": 0.0,
        "message": "Ready to generate",
        "error": None,
        "quality": None,
        "updated": time.time(),
    }


def get_job(pid: str) -> dict:
    return read_json(PROJECTS_DIR / pid / "job-state.json") or new_job_state()


def save_job(pid: str, job: dict) -> None:
    if not (PROJECTS_DIR / pid / "project.json").exists():
        return  # project was deleted
    job["updated"] = time.time()
    write_json(PROJECTS_DIR / pid / "job-state.json", job)


def delete_project(pid: str) -> None:
    d = project_dir(pid)
    shutil.rmtree(d, ignore_errors=True)
    for f in TEMP_DIR.glob(f"{pid}*"):
        shutil.rmtree(f, ignore_errors=True) if f.is_dir() else f.unlink(missing_ok=True)


def startup_cleanup() -> None:
    """Remove stale temp files, half-created projects, and mark interrupted jobs as failed."""
    now = time.time()
    for f in TEMP_DIR.iterdir():
        if now - f.stat().st_mtime > 3600:
            shutil.rmtree(f, ignore_errors=True) if f.is_dir() else f.unlink(missing_ok=True)
    for d in PROJECTS_DIR.iterdir():
        if not d.is_dir():
            continue
        if not (d / "project.json").exists():
            if now - d.stat().st_mtime > 3600:
                shutil.rmtree(d, ignore_errors=True)
            continue
        for tmp in d.glob("*.tmp"):
            tmp.unlink(missing_ok=True)
        job = read_json(d / "job-state.json")
        if job and job.get("status") in ("running", "queued"):
            job["status"] = "failed"
            job["error"] = "Processing was interrupted (the server stopped). Click Retry to continue."
            job["message"] = job["error"]
            save_job(d.name, job)
