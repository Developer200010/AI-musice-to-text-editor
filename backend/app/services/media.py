"""FFmpeg / FFprobe helpers."""
import json
import shutil
import subprocess
from functools import lru_cache
from pathlib import Path

NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


class MediaError(Exception):
    pass


def ffmpeg_available() -> bool:
    return bool(shutil.which("ffmpeg") and shutil.which("ffprobe"))


@lru_cache(maxsize=1)
def video_encoder() -> str:
    """Prefer libx264 (H.264). Fall back to mpeg4 if this FFmpeg build lacks it."""
    try:
        out = subprocess.run(["ffmpeg", "-hide_banner", "-encoders"], capture_output=True,
                             text=True, timeout=20, creationflags=NO_WINDOW).stdout
    except Exception:
        return "libx264"
    return "libx264" if "libx264" in out else "mpeg4"


def probe(path: Path) -> dict:
    if not ffmpeg_available():
        raise MediaError("FFmpeg/FFprobe not found on PATH. Install FFmpeg and restart the backend.")
    try:
        res = subprocess.run(
            ["ffprobe", "-v", "error", "-print_format", "json", "-show_format", "-show_streams", str(path)],
            capture_output=True, text=True, timeout=60, creationflags=NO_WINDOW,
        )
    except subprocess.TimeoutExpired:
        raise MediaError("Timed out while reading the file.")
    if res.returncode != 0:
        raise MediaError("The file could not be decoded. It may be corrupted or not a real audio file.")
    return json.loads(res.stdout or "{}")


def inspect_audio(path: Path) -> dict:
    info = probe(path)
    audio = next((s for s in info.get("streams", []) if s.get("codec_type") == "audio"), None)
    if not audio:
        raise MediaError("No audio track was found in this file.")
    duration = float(info.get("format", {}).get("duration") or audio.get("duration") or 0)
    if duration <= 0.5:
        raise MediaError("The audio is empty or too short.")
    return {
        "duration": round(duration, 3),
        "sample_rate": int(audio.get("sample_rate") or 0),
        "channels": int(audio.get("channels") or 0),
        "codec": audio.get("codec_name"),
        "format": info.get("format", {}).get("format_name"),
    }


def decode_audio(path: Path, sr: int, channels: int = 1):
    """Decode any FFmpeg-readable audio to float32 NumPy at `sr` Hz (no PyAV/audioread needed).
    Returns shape (n,) for mono or (channels, n) otherwise."""
    import numpy as np

    res = subprocess.run(
        ["ffmpeg", "-nostdin", "-v", "error", "-i", str(path), "-vn", "-ac", str(channels), "-ar", str(sr),
         "-f", "f32le", "-"],
        capture_output=True, timeout=600, creationflags=NO_WINDOW,
    )
    if res.returncode != 0 or not res.stdout:
        raise MediaError("Could not decode the audio: " + res.stderr.decode(errors="ignore")[-300:])
    data = np.frombuffer(res.stdout, dtype=np.float32).copy()
    return data if channels == 1 else data.reshape(-1, channels).T.copy()


def decode_mono(path: Path, sr: int):
    return decode_audio(path, sr, 1)


def verify_video(path: Path, expect_duration: float, width: int, height: int, fps: int) -> dict:
    info = probe(path)
    streams = info.get("streams", [])
    v = next((s for s in streams if s.get("codec_type") == "video"), None)
    a = next((s for s in streams if s.get("codec_type") == "audio"), None)
    problems = []
    if not v:
        problems.append("no video stream")
    if not a:
        problems.append("no audio stream")
    duration = float(info.get("format", {}).get("duration") or 0)
    if abs(duration - expect_duration) > 1.0:
        problems.append(f"duration {duration:.2f}s differs from audio {expect_duration:.2f}s")
    if v and (int(v.get("width", 0)) != width or int(v.get("height", 0)) != height):
        problems.append(f"unexpected resolution {v.get('width')}x{v.get('height')}")
    if problems:
        raise MediaError("Exported video failed verification: " + ", ".join(problems))
    num, _, den = (v.get("r_frame_rate") or f"{fps}/1").partition("/")
    return {
        "duration": round(duration, 3), "width": width, "height": height,
        "fps": round(float(num) / float(den or 1), 3),
        "video_codec": v.get("codec_name"), "audio_codec": a.get("codec_name"),
        "size_bytes": path.stat().st_size,
    }
