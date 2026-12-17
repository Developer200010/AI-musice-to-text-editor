"""Single-worker job queue running the generation stages in order, resumable per stage."""
import queue
import threading
import time
import traceback

from . import config, storage
from .config import PROJECTS_DIR
from .services import transcription, rendering, separation
from .services.media import MediaError, inspect_audio, verify_video

_queue: "queue.Queue[str]" = queue.Queue()
_cancel = {}  # pid -> threading.Event
_lock = threading.Lock()


class Cancelled(Exception):
    pass


def enqueue(pid: str, quality: str, render: bool = False) -> dict:
    """Queue a job. With render=False the pipeline stops after planning so the user can review the plan."""
    with _lock:
        job = storage.get_job(pid)
        if job["status"] in ("queued", "running"):
            return job
        job.update(status="queued", error=None, message="Waiting to start", quality=quality, progress=0.0,
                   render=bool(render))
        for s in storage.STAGES:  # stages whose output already exists will be skipped
            out = storage.STAGE_OUTPUT.get(s)
            job["stages"][s] = "done" if out and (PROJECTS_DIR / pid / out).exists() else "pending"
        storage.save_job(pid, job)
        _cancel[pid] = threading.Event()
        _queue.put(pid)
        return job


def cancel(pid: str) -> dict:
    job = storage.get_job(pid)
    ev = _cancel.get(pid)
    if ev and job["status"] in ("queued", "running"):
        ev.set()
        if job["status"] == "queued":
            job.update(status="cancelled", message="Cancelled")
            storage.save_job(pid, job)
    return storage.get_job(pid)


def _run(pid: str) -> None:
    d = PROJECTS_DIR / pid
    ev = _cancel.setdefault(pid, threading.Event())
    job = storage.get_job(pid)
    if job["status"] != "queued" or not (d / "project.json").exists():
        return
    project = storage.read_json(d / "project.json")
    audio = d / project["stored_file"]
    started = time.time()
    job.update(status="running", started=started, elapsed=None)
    storage.save_job(pid, job)
    weights = {"inspect": 0.02, "transcribe": 0.33, "analyze": 0.08, "plan": 0.02, "render": 0.55}
    want_render = bool(job.get("render"))
    if not want_render:  # plan-only run: the four planning stages fill the whole bar
        weights.pop("render")
        total = sum(weights.values())
        weights = {k: v / total for k, v in weights.items()}

    stage_start = [time.time()]

    def progress(stage, frac, msg):
        if ev.is_set():
            raise Cancelled()
        done = sum(w for s, w in weights.items() if job["stages"][s] in ("done", "skipped"))
        if job.get("stage") != stage or frac == 0:
            stage_start[0] = time.time()
        spent = time.time() - stage_start[0]
        # ETA from the current stage's own speed (stages run at very different rates)
        eta = round(spent / frac * (1 - frac)) if 0.03 < frac < 1 and spent > 5 else None
        job.update(stage=stage, message=msg, progress=round(min(0.999, done + weights[stage] * frac), 4), eta=eta)
        try:
            storage.save_job(pid, job)
        except OSError:
            pass  # a progress update is not critical; the next one will be saved

    try:
        for stage in storage.STAGES:
            if ev.is_set():
                raise Cancelled()
            if job["stages"][stage] == "done":
                continue
            if stage == "render" and not want_render:
                break  # wait for the user to approve the plan
            job["stages"][stage] = "running"
            progress(stage, 0, storage.STAGE_LABELS[stage])
            cb = lambda f, m, s=stage: progress(s, f, m)
            if stage == "inspect":
                project["media"] = inspect_audio(audio)
                storage.write_json(d / "project.json", project)
            elif stage == "transcribe":
                settings = project.get("settings", {})
                src, dur = audio, project["media"]["duration"]
                isolate = bool(settings.get("isolate_vocals")) and separation.available()
                if isolate:
                    vocals = d / "vocals.wav"  # cached: retries and re-plans reuse it
                    if not vocals.exists():
                        separation.isolate_vocals(audio, vocals, lambda f, m: cb(f * 0.5, m), ev)
                    src = vocals
                tr = transcription.transcribe(src, dur, (lambda f, m: cb(0.5 + f * 0.5, m)) if isolate else cb, ev)
                tr["vocals_isolated"] = isolate
                storage.write_json(d / "transcript.json", tr)
            elif stage == "analyze":
                from .services.audio_analysis import analyze
                storage.write_json(d / "audio-analysis.json", analyze(audio, project["media"]["duration"]))
            elif stage == "plan":
                from .services.scene_planning import build_plan
                lyrics = (d / "lyrics.txt").read_text(encoding="utf-8") if (d / "lyrics.txt").exists() else ""
                plan = build_plan(project, storage.read_json(d / "transcript.json"),
                                  storage.read_json(d / "audio-analysis.json"),
                                  style=project.get("settings", {}).get("style", "auto"), lyrics_text=lyrics,
                                  design=project.get("settings", {}).get("design"))
                storage.write_json(d / "scene-plan.json", plan)
            elif stage == "render":
                dur = storage.read_json(d / "scene-plan.json")["duration"]
                out = d / "output" / "final.mp4"
                st = project.get("settings", {})
                w, h = config.dimensions(st.get("quality", job.get("quality") or "720p"), st.get("aspect", "16:9"))
                info = rendering.render_video(pid, audio, dur, out, w, h, cb, ev)
                info["aspect"] = st.get("aspect", "16:9")
                info.update(verify_video(out, dur, info["width"], info["height"], info["fps"]))
                project["output"] = info
                storage.write_json(d / "project.json", project)
            job["stages"][stage] = "done"
        if job["stages"]["render"] == "done":
            job.update(status="done", stage=None, progress=1.0, message="Your video is ready", eta=None,
                       elapsed=round(time.time() - started, 1))
        else:
            job.update(status="planned", stage=None, progress=1.0, eta=None, elapsed=round(time.time() - started, 1),
                       message="Scene plan ready. Check the live preview, then click Generate Video.")
    except (Cancelled, transcription.Cancelled, rendering.Cancelled, separation.Cancelled):
        job["stages"] = {s: ("pending" if v == "running" else v) for s, v in job["stages"].items()}
        job.update(status="cancelled", message="Cancelled. Click Generate to resume.")
    except MediaError as e:
        _fail(job, str(e))
    except MemoryError:
        _fail(job, "Ran out of memory. Close other applications or choose 720p, then Retry.")
    except Exception as e:  # unexpected: keep the details for diagnostics
        traceback.print_exc()
        label = storage.STAGE_LABELS.get(job.get("stage"), "Processing")
        _fail(job, f"{label} failed ({type(e).__name__}: {e}). Click Retry; finished steps are kept.")
    finally:
        if (d / "project.json").exists():
            storage.save_job(pid, job)
        _cancel.pop(pid, None)


def _fail(job: dict, msg: str) -> None:
    job["stages"] = {s: ("failed" if v == "running" else v) for s, v in job["stages"].items()}
    job.update(status="failed", error=msg, message=msg)


def _worker() -> None:
    while True:
        pid = _queue.get()
        try:
            _run(pid)
        except Exception:
            traceback.print_exc()


def start_worker() -> None:
    threading.Thread(target=_worker, daemon=True, name="pipeline").start()
