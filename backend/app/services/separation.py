"""Optional vocal isolation with Demucs (htdemucs) on the CPU. Improves lyric recognition on busy mixes."""
import gc
import importlib.util
import os
import wave
from pathlib import Path

import numpy as np

from .. import config
from .media import decode_audio


class Cancelled(Exception):
    pass


def available() -> bool:
    return importlib.util.find_spec("demucs") is not None and importlib.util.find_spec("torch") is not None


def isolate_vocals(audio_path: Path, out_path: Path, on_progress, cancel_event) -> Path:
    """Write the isolated vocals as 16 kHz mono 16-bit WAV (what Whisper needs) and return its path."""
    os.environ.setdefault("TORCH_HOME", str(config.MODELS_DIR / "torch"))
    import torch
    from demucs.apply import apply_model
    from demucs.pretrained import get_model

    torch.set_num_threads(config.WHISPER_THREADS)
    on_progress(0.0, "Isolating vocals: loading separation model (first run downloads about 80 MB)")
    model = get_model("htdemucs")
    model.eval()
    sr = model.samplerate
    mix = decode_audio(audio_path, sr, 2)
    total = mix.shape[1]
    chunk = sr * 30  # process 30 s at a time: bounded memory and cancellable
    vocals_idx = model.sources.index("vocals")
    parts = []
    try:
        with torch.no_grad():
            for start in range(0, total, chunk):
                if cancel_event.is_set():
                    raise Cancelled()
                seg = torch.from_numpy(mix[:, start:start + chunk])
                ref = seg.mean(0)
                mean, std = ref.mean(), ref.std() + 1e-8
                out = apply_model(model, ((seg - mean) / std)[None], split=True, overlap=0.1, progress=False)[0]
                parts.append((out[vocals_idx] * std + mean).mean(0).numpy())
                done = min(total, start + chunk)
                on_progress(done / total, f"Isolating vocals… {done // sr}s / {total // sr}s")
    finally:
        del model
        gc.collect()

    vocals = np.concatenate(parts)
    del parts, mix
    # Resample to 16 kHz mono via FFmpeg-free linear interpolation (adequate for speech recognition)
    n16 = int(len(vocals) * 16000 / sr)
    v16 = np.interp(np.linspace(0, len(vocals) - 1, n16), np.arange(len(vocals)), vocals)
    pcm = (np.clip(v16, -1, 1) * 32767).astype("<i2")
    tmp = out_path.with_suffix(".tmp.wav")
    with wave.open(str(tmp), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(16000)
        w.writeframes(pcm.tobytes())
    os.replace(tmp, out_path)
    return out_path
