"""Local lyric transcription with faster-whisper (CPU INT8 by default, optional CUDA with CPU fallback)."""
import gc
import math
import re
from pathlib import Path

from .. import config

# Phrases Whisper commonly hallucinates on music/silence. Dropped only when the segment is also low-confidence.
HALLUCINATIONS = re.compile(
    r"(thank(s| you) for watching|subscribe|subtitles by|amara\.org|copyright|www\.|\.com|transcribed by)",
    re.I,
)


class Cancelled(Exception):
    pass


def model_cached() -> bool:
    return any(config.MODELS_DIR.glob(f"**/*{config.WHISPER_MODEL}*/**/model.bin"))


def _load_model():
    from faster_whisper import WhisperModel

    kwargs = dict(download_root=str(config.MODELS_DIR), cpu_threads=config.WHISPER_THREADS)
    if config.WHISPER_DEVICE in ("cuda", "auto"):
        try:
            return WhisperModel(config.WHISPER_MODEL, device="cuda", compute_type="int8_float16", **kwargs), "cuda"
        except Exception:
            pass  # CUDA runtime/cuDNN missing or out of VRAM -> CPU fallback
    return WhisperModel(config.WHISPER_MODEL, device="cpu", compute_type=config.WHISPER_COMPUTE, **kwargs), "cpu"


def transcribe(audio_path: Path, duration: float, on_progress, cancel_event) -> dict:
    on_progress(0.0, "Loading speech model" + ("" if model_cached() else
                f" (first run: downloading '{config.WHISPER_MODEL}' model, needs internet once)"))
    model, device = _load_model()
    try:
        from .media import decode_mono
        audio = decode_mono(audio_path, 16000)  # bypasses faster-whisper's PyAV decoder (incompatible with av>=15)
        segments_iter, info = model.transcribe(
            audio,
            language=config.WHISPER_LANGUAGE or None,
            beam_size=config.WHISPER_BEAM,
            word_timestamps=True,
            condition_on_previous_text=False,  # reduces repetition loops on music
            vad_filter=False,  # VAD tends to cut sung vocals
            no_speech_threshold=0.6,
            temperature=[0.0, 0.2, 0.4],
        )
        on_progress(0.02, f"Transcribing on {device.upper()} (language: {info.language})")
        segments, dropped = [], 0
        for seg in segments_iter:
            if cancel_event.is_set():
                raise Cancelled()
            conf = math.exp(seg.avg_logprob) if seg.avg_logprob is not None else 0.0
            text = seg.text.strip()
            low = conf < 0.45 or seg.no_speech_prob > 0.6
            if not text or (low and (HALLUCINATIONS.search(text) or seg.compression_ratio > 2.6)):
                dropped += 1
                continue
            if seg.no_speech_prob > 0.85 and conf < 0.35:
                dropped += 1  # almost certainly not vocals; do not invent lyrics
                continue
            words = [
                {"start": round(w.start, 3), "end": round(w.end, 3), "word": w.word.strip(),
                 "probability": round(w.probability, 3)}
                for w in (seg.words or []) if w.word.strip()
            ]
            segments.append({
                "start": round(seg.start, 3), "end": round(seg.end, 3), "text": text,
                "confidence": round(conf, 3), "no_speech_prob": round(seg.no_speech_prob, 3),
                "low_confidence": low, "words": words,
            })
            on_progress(min(0.99, seg.end / max(duration, 1)), f"Transcribing… {int(seg.end)}s / {int(duration)}s")
    finally:
        audio = None
        del model
        gc.collect()

    total = sum(s["end"] - s["start"] for s in segments) or 1
    overall = sum(s["confidence"] * (s["end"] - s["start"]) for s in segments) / total if segments else 0.0
    return {
        "schema_version": 1,
        "model": config.WHISPER_MODEL,
        "device": device,
        "language": info.language,
        "language_probability": round(info.language_probability, 3),
        "overall_confidence": round(overall, 3),
        "low_confidence": (not segments) or overall < 0.5,
        "no_vocals": not segments,
        "dropped_segments": dropped,
        "edited": False,
        "segments": segments,
    }
