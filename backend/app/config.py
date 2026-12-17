"""Runtime configuration. Override any value with an environment variable of the same name."""
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def _env(name: str, default):
    raw = os.environ.get(name)
    if raw is None:
        return default
    return type(default)(raw)


STORAGE_DIR = Path(_env("STORAGE_DIR", str(ROOT / "storage")))
PROJECTS_DIR = STORAGE_DIR / "projects"
TEMP_DIR = STORAGE_DIR / "temp"
MODELS_DIR = Path(_env("MODELS_DIR", str(STORAGE_DIR / "models")))
PUBLIC_DIR = ROOT / "public"
ENGINE_JS = PUBLIC_DIR / "engine.js"

HOST = _env("HOST", "127.0.0.1")
PORT = _env("PORT", 8000)

MAX_UPLOAD_MB = _env("MAX_UPLOAD_MB", 200)
MAX_DURATION_SEC = _env("MAX_DURATION_SEC", 900.0)
ALLOWED_EXTENSIONS = {".mp3", ".wav", ".m4a", ".aac", ".flac", ".ogg"}

# faster-whisper: model size (tiny/base/small/medium), device (cpu/cuda/auto), compute type
WHISPER_MODEL = _env("WHISPER_MODEL", "small")
WHISPER_DEVICE = _env("WHISPER_DEVICE", "cpu")
WHISPER_COMPUTE = _env("WHISPER_COMPUTE", "int8")
# Safe defaults: use only half the CPU so Windows and other apps stay responsive
WHISPER_THREADS = _env("WHISPER_THREADS", max(1, (os.cpu_count() or 4) // 2))
WHISPER_LANGUAGE = _env("WHISPER_LANGUAGE", "")  # empty = auto-detect
WHISPER_BEAM = _env("WHISPER_BEAM", 5)  # 1 = about 25% faster, slightly less accurate

RENDER_FPS = _env("RENDER_FPS", 30)
QUALITY_PRESETS = {"1080p": (1920, 1080), "720p": (1280, 720)}
ASPECTS = ("16:9", "9:16")


def dimensions(quality: str, aspect: str) -> tuple:
    w, h = QUALITY_PRESETS.get(quality, QUALITY_PRESETS["720p"])
    return (h, w) if aspect == "9:16" else (w, h)
DEFAULT_QUALITY = _env("DEFAULT_QUALITY", "720p")
RENDER_BATCH = _env("RENDER_BATCH", 6)  # frames captured per browser round-trip
RENDER_WORKERS = _env("RENDER_WORKERS", 2)  # parallel browser pages
RENDER_GPU = _env("RENDER_GPU", 0)  # 1 = GPU canvas (about 2x faster, but heavy on laptop graphics drivers)
ENCODE_THREADS = _env("ENCODE_THREADS", 2)  # FFmpeg x264 threads
RENDER_ENGINE = _env("RENDER_ENGINE", "3d")  # "3d" (Three.js + GSAP, CPU WebGL) or "classic" (2D canvas, no GPU process)
LOW_PRIORITY = _env("LOW_PRIORITY", 1)  # run jobs below normal priority (child processes inherit it)

for d in (PROJECTS_DIR, TEMP_DIR, MODELS_DIR):
    d.mkdir(parents=True, exist_ok=True)
