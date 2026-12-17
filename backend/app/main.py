"""FastAPI entry point. Run: uvicorn app.main:app --host 127.0.0.1 --port 8000"""
import shutil
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import Body, FastAPI, File, HTTPException, UploadFile
from fastapi.responses import FileResponse, HTMLResponse

from . import config, pipeline, storage
from .services import separation
from .services.media import MediaError, ffmpeg_available, inspect_audio, video_encoder
from .services.scene_planning import STYLES

STYLE_KEYS = ("auto", *STYLES)
DESIGN_OPTIONS = {
    "framework": ("auto", "cinematic", "editorial", "lowerThird", "fullBleed", "splitScreen", "kineticField", "cards"),
    "layout": ("auto", "center", "stagger", "zigzag", "diagonal", "split", "editorial", "cascade", "topBottom", "frame", "arc", "stack"),
    "font": ("auto", "display", "condensed", "serif", "script", "clean"),
    "look": ("auto", "clean", "film", "retro", "glow", "noir"),
    "motion": ("auto", "calm", "dynamic"),
    "decor": ("auto", "none", "rich"),
}
DEFAULT_DESIGN = {k: "auto" for k in DESIGN_OPTIONS}
DEFAULT_SETTINGS = {"quality": config.DEFAULT_QUALITY, "aspect": "16:9", "style": "auto", "isolate_vocals": False,
                    "design": DEFAULT_DESIGN}


@asynccontextmanager
async def lifespan(_app):
    if config.LOW_PRIORITY and hasattr(__import__("ctypes"), "windll"):
        import ctypes  # BELOW_NORMAL_PRIORITY_CLASS; inherited by FFmpeg and Chromium child processes
        ctypes.windll.kernel32.SetPriorityClass(ctypes.windll.kernel32.GetCurrentProcess(), 0x4000)
    storage.startup_cleanup()
    pipeline.start_worker()
    yield


app = FastAPI(title="Local AI Music Video Generator", lifespan=lifespan)


def _project_payload(pid: str) -> dict:
    d = storage.project_dir(pid)
    p = storage.read_json(d / "project.json")
    tr = storage.read_json(d / "transcript.json")
    p["job"] = storage.get_job(pid)
    p["settings"] = {**DEFAULT_SETTINGS, **p.get("settings", {})}
    p["settings"]["design"] = {**DEFAULT_DESIGN, **p["settings"].get("design", {})}
    p["lyrics"] = (d / "lyrics.txt").read_text(encoding="utf-8") if (d / "lyrics.txt").exists() else ""
    p["has_video"] = (d / "output" / "final.mp4").exists()
    p["transcript_summary"] = None if not tr else {
        "overall_confidence": tr["overall_confidence"], "low_confidence": tr["low_confidence"],
        "no_vocals": tr["no_vocals"], "segments": len(tr["segments"]), "edited": tr.get("edited", False),
    }
    return p


@app.get("/api/health")
def health():
    return {"status": "ok", "ffmpeg": ffmpeg_available(),
            "video_encoder": video_encoder() if ffmpeg_available() else None,
            "whisper_model": config.WHISPER_MODEL, "whisper_device": config.WHISPER_DEVICE,
            "qualities": list(config.QUALITY_PRESETS), "max_upload_mb": config.MAX_UPLOAD_MB,
            "vocal_isolation": separation.available(),
            "styles": [{"key": "auto", "label": "Auto"}] + [{"key": k, "label": v["label"],
                       "swatch": [v["palettes"][0][0][1], v["palettes"][0][2], v["palettes"][0][3]]} for k, v in STYLES.items()],
            "max_duration_sec": config.MAX_DURATION_SEC}


@app.get("/api/projects")
def list_projects():
    out = []
    for d in sorted(config.PROJECTS_DIR.iterdir(), key=lambda x: x.stat().st_mtime, reverse=True):
        p = storage.read_json(d / "project.json")
        if p:
            size = sum(f.stat().st_size for f in d.rglob("*") if f.is_file())
            out.append({"id": p["id"], "title": p["title"], "original_filename": p["original_filename"],
                        "created": p["created"], "status": storage.get_job(p["id"])["status"], "disk_bytes": size})
    return out


@app.post("/api/projects", status_code=201)
def create_project(file: UploadFile = File(...)):
    name = Path(file.filename or "").name
    ext = Path(name).suffix.lower()
    if ext not in config.ALLOWED_EXTENSIONS:
        raise HTTPException(415, f"Unsupported file type '{ext or 'unknown'}'. Use MP3, WAV, M4A, AAC, FLAC or OGG.")
    pid = uuid.uuid4().hex
    d = storage.project_dir(pid, must_exist=False)
    d.mkdir(parents=True)
    dest = d / f"audio{ext}"
    limit = config.MAX_UPLOAD_MB * 1024 * 1024
    written = 0
    try:
        with dest.open("wb") as fh:
            while chunk := file.file.read(1024 * 1024):
                written += len(chunk)
                if written > limit:
                    raise HTTPException(413, f"File is larger than {config.MAX_UPLOAD_MB} MB.")
                fh.write(chunk)
        if written == 0:
            raise HTTPException(400, "The uploaded file is empty.")
        try:
            media = inspect_audio(dest)
        except MediaError as e:
            raise HTTPException(422, str(e))
        if media["duration"] > config.MAX_DURATION_SEC:
            raise HTTPException(422, f"Audio is {media['duration'] / 60:.1f} min; the limit is "
                                     f"{config.MAX_DURATION_SEC / 60:.0f} min.")
    except Exception:
        shutil.rmtree(d, ignore_errors=True)
        raise
    from .services.scene_planning import _clean_title
    project = {"id": pid, "title": _clean_title(name), "original_filename": name, "stored_file": dest.name,
               "file_size": written, "created": time.time(), "media": media}
    storage.write_json(d / "project.json", project)
    storage.save_job(pid, storage.new_job_state())
    return _project_payload(pid)


@app.get("/api/projects/{pid}")
def get_project(pid: str):
    return _project_payload(pid)


@app.delete("/api/projects/{pid}", status_code=204)
def delete_project(pid: str):
    storage.project_dir(pid)
    pipeline.cancel(pid)
    storage.delete_project(pid)


@app.get("/api/projects/{pid}/audio")
def get_audio(pid: str):
    d = storage.project_dir(pid)
    return FileResponse(d / storage.read_json(d / "project.json")["stored_file"])


@app.post("/api/projects/{pid}/generate")
def generate(pid: str, body: dict = Body(default={})):
    storage.project_dir(pid)
    if not ffmpeg_available():
        raise HTTPException(503, "FFmpeg is not installed or not on PATH.")
    d = storage.project_dir(pid)
    job = storage.get_job(pid)
    if job["status"] in ("queued", "running"):
        return job
    project = storage.read_json(d / "project.json")
    old = {**DEFAULT_SETTINGS, **project.get("settings", {})}
    new = dict(old)
    if body.get("quality") in config.QUALITY_PRESETS:
        new["quality"] = body["quality"]
    if body.get("aspect") in config.ASPECTS:
        new["aspect"] = body["aspect"]
    if body.get("style") in STYLE_KEYS:
        new["style"] = body["style"]
    if isinstance(body.get("design"), dict):
        new["design"] = {k: (body["design"].get(k) if body["design"].get(k) in opts else old["design"].get(k, "auto"))
                         for k, opts in DESIGN_OPTIONS.items()}
    if "isolate_vocals" in body:
        new["isolate_vocals"] = bool(body["isolate_vocals"]) and separation.available()
    render = bool(body.get("render"))  # False: stop after the scene plan for review
    lyrics_changed = False
    if isinstance(body.get("lyrics"), str):
        text, lp = body["lyrics"].strip()[:20000], d / "lyrics.txt"
        if text != (lp.read_text(encoding="utf-8") if lp.exists() else ""):
            lyrics_changed = True
            lp.write_text(text, encoding="utf-8") if text else lp.unlink(missing_ok=True)

    # Invalidate only what the changed settings affect; everything else is reused
    stale = set()
    if new["isolate_vocals"] != old["isolate_vocals"]:
        stale |= {"transcript.json", "scene-plan.json", "output/final.mp4"}
    if new["style"] != old["style"] or lyrics_changed or new["design"] != {**DEFAULT_DESIGN, **old.get("design", {})}:
        stale |= {"scene-plan.json", "output/final.mp4"}
    if new["quality"] != old["quality"] or new["aspect"] != old["aspect"] or (render and job["status"] == "done"):
        stale.add("output/final.mp4")
    for f in stale:
        (d / f).unlink(missing_ok=True)
    project["settings"] = new
    storage.write_json(d / "project.json", project)
    return pipeline.enqueue(pid, new["quality"], render)


@app.get("/api/projects/{pid}/status")
def status(pid: str):
    storage.project_dir(pid)
    return storage.get_job(pid)


@app.post("/api/projects/{pid}/cancel")
def cancel(pid: str):
    storage.project_dir(pid)
    return pipeline.cancel(pid)


def _json_file(pid: str, name: str):
    data = storage.read_json(storage.project_dir(pid) / name)
    if data is None:
        raise HTTPException(404, f"{name} has not been generated yet")
    return data


@app.get("/api/projects/{pid}/transcript")
def get_transcript(pid: str):
    return _json_file(pid, "transcript.json")


@app.put("/api/projects/{pid}/transcript")
def update_transcript(pid: str, body: dict = Body(...)):
    """Optional low-confidence recovery: replace segment texts, then re-plan (render waits for approval)."""
    d = storage.project_dir(pid)
    if storage.get_job(pid)["status"] in ("queued", "running"):
        raise HTTPException(409, "Wait for the current job to finish or cancel it first.")
    tr = _json_file(pid, "transcript.json")
    texts = body.get("segments")
    if not isinstance(texts, list) or len(texts) != len(tr["segments"]):
        raise HTTPException(400, "Expected one text entry per transcript segment.")
    for seg, text in zip(tr["segments"], texts):
        text = str(text).strip()
        if text != seg["text"]:
            seg["text"], seg["words"], seg["low_confidence"] = text, [], False
    tr["segments"] = [s for s in tr["segments"] if s["text"]]
    tr["edited"] = True
    storage.write_json(d / "transcript.json", tr)
    for f in ("scene-plan.json", "output/final.mp4"):
        (d / f).unlink(missing_ok=True)
    return pipeline.enqueue(pid, storage.get_job(pid).get("quality") or config.DEFAULT_QUALITY)


@app.get("/api/projects/{pid}/analysis")
def get_analysis(pid: str):
    return _json_file(pid, "audio-analysis.json")


@app.get("/api/projects/{pid}/scene-plan")
def get_scene_plan(pid: str):
    return _json_file(pid, "scene-plan.json")


def _video(pid: str) -> Path:
    f = storage.project_dir(pid) / "output" / "final.mp4"
    if not f.exists():
        raise HTTPException(404, "Video has not been rendered yet")
    return f


@app.get("/api/projects/{pid}/preview")
def preview(pid: str):
    return FileResponse(_video(pid), media_type="video/mp4")


@app.get("/api/projects/{pid}/download")
def download(pid: str):
    p = storage.read_json(storage.project_dir(pid) / "project.json")
    return FileResponse(_video(pid), media_type="video/mp4", filename=f"{p['title']} - lyric video.mp4")


@app.get("/engine.js")
def engine_js():
    return FileResponse(config.ENGINE_JS, media_type="text/javascript")


@app.get("/engine3d.js")
def engine3d_js():
    return FileResponse(config.PUBLIC_DIR / "engine3d.js", media_type="text/javascript")


@app.get("/vendor/{lib}/{name}")
def vendor_file(lib: str, name: str):
    f = (config.PUBLIC_DIR / "vendor" / lib / name).resolve()
    if f.parent.parent != (config.PUBLIC_DIR / "vendor").resolve() or not f.is_file():
        raise HTTPException(404, "Not found")
    return FileResponse(f, media_type="text/javascript")


@app.get("/fonts/{name}")
def font_file(name: str):
    f = (config.PUBLIC_DIR / "fonts" / name).resolve()
    if f.parent != (config.PUBLIC_DIR / "fonts").resolve() or f.suffix != ".ttf" or not f.is_file():
        raise HTTPException(404, "Not found")
    return FileResponse(f, media_type="font/ttf")


RENDER_PAGE = """<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;background:#000;overflow:hidden}canvas{display:block}</style></head><body>
<canvas id="c"></canvas><script type="module">
const q = new URLSearchParams(location.search);
const c = document.getElementById('c');
c.width = +q.get('w'); c.height = +q.get('h');
try {
  const { createEngine } = await import(q.get('engine') === 'classic' ? '/engine.js' : '/engine3d.js');
  const plan = await (await fetch('/api/projects/__PID__/scene-plan')).json();
  await document.fonts.ready;
  const engine = await createEngine(c, plan);
  window.__engine = engine.engine || 'classic';
  window.__renderFrames = (start, n, fps) => {
    const out = [];
    for (let i = 0; i < n; i++) { engine.renderAtTime((start + i) / fps); out.push(c.toDataURL('image/jpeg', 0.92)); }
    return out;
  };
  window.__ready = true;
} catch (e) { window.__error = String(e && e.stack || e); }
</script></body></html>"""


@app.get("/render/{pid}", response_class=HTMLResponse)
def render_page(pid: str):
    storage.project_dir(pid)
    return RENDER_PAGE.replace("__PID__", pid)
