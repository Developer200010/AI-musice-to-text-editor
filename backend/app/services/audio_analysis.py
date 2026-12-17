"""Music analysis with librosa: tempo, beats, energy, brightness and approximate sections."""
import gc
from pathlib import Path

import numpy as np

SR = 22050
HOP = 512
CURVE_HZ = 10  # resolution of exported curves


def _resample_curve(values: np.ndarray, times: np.ndarray, duration: float) -> list:
    grid = np.arange(0, duration, 1 / CURVE_HZ)
    out = np.interp(grid, times, values) if len(values) else np.zeros_like(grid)
    return [round(float(v), 4) for v in out]


def _norm(x: np.ndarray) -> np.ndarray:
    lo, hi = np.percentile(x, 5), np.percentile(x, 98)
    return np.clip((x - lo) / (hi - lo + 1e-9), 0, 1)


def analyze(audio_path: Path, duration: float) -> dict:
    import librosa

    warnings = []
    from .media import decode_mono
    y, sr = decode_mono(audio_path, SR), SR
    duration = len(y) / sr

    onset_env = librosa.onset.onset_strength(y=y, sr=sr, hop_length=HOP)
    frame_t = librosa.frames_to_time(np.arange(len(onset_env)), sr=sr, hop_length=HOP)

    try:
        tempo, beat_frames = librosa.beat.beat_track(onset_envelope=onset_env, sr=sr, hop_length=HOP)
        tempo = float(np.atleast_1d(tempo)[0])
        beats = librosa.frames_to_time(beat_frames, sr=sr, hop_length=HOP)
    except Exception:
        tempo, beats = 0.0, np.array([])
    if tempo <= 0 or len(beats) < 4:
        warnings.append("Beat detection unreliable; using a steady 100 BPM grid.")
        tempo = 100.0
        beats = np.arange(0, duration, 60 / tempo)

    rms = librosa.feature.rms(y=y, hop_length=HOP)[0]
    centroid = librosa.feature.spectral_centroid(y=y, sr=sr, hop_length=HOP)[0]
    rms_t = librosa.frames_to_time(np.arange(len(rms)), sr=sr, hop_length=HOP)
    energy = _norm(np.convolve(rms, np.ones(9) / 9, mode="same"))
    brightness = _norm(centroid)
    onset_n = _norm(onset_env)

    # Beat strength = normalised onset strength at each beat (for accent selection)
    beat_strength = np.interp(beats, frame_t, onset_n) if len(beats) else np.array([])

    sections = _sections(y, sr, duration, energy, rms_t, beats, warnings)
    del y
    gc.collect()

    return {
        "schema_version": 1,
        "duration": round(duration, 3),
        "sample_rate": SR,
        "tempo": round(tempo, 2),
        "beats": [round(float(b), 3) for b in beats],
        "beat_strength": [round(float(s), 3) for s in beat_strength],
        "curve_hz": CURVE_HZ,
        "energy": _resample_curve(energy, rms_t, duration),
        "brightness": _resample_curve(brightness, rms_t, duration),
        "onset": _resample_curve(onset_n, frame_t, duration),
        "mean_energy": round(float(energy.mean()), 3),
        "sections": sections,
        "warnings": warnings,
    }


def _sections(y, sr, duration, energy, rms_t, beats, warnings) -> list:
    import librosa

    k = int(np.clip(round(duration / 22), 3, 10))
    bounds = []
    try:
        chroma = librosa.feature.chroma_stft(y=y, sr=sr, hop_length=HOP * 4, n_fft=4096)
        mfcc = librosa.feature.mfcc(y=y, sr=sr, n_mfcc=13, hop_length=HOP * 4)
        feats = np.vstack([librosa.util.normalize(chroma, axis=1), librosa.util.normalize(mfcc, axis=1)])
        feats = librosa.decompose.nn_filter(feats, aggregate=np.median, metric="cosine")
        idx = librosa.segment.agglomerative(feats, k)
        bounds = list(librosa.frames_to_time(idx, sr=sr, hop_length=HOP * 4))
        chroma_t = librosa.frames_to_time(np.arange(chroma.shape[1]), sr=sr, hop_length=HOP * 4)
    except Exception:
        chroma = None
        warnings.append("Structure detection failed; using evenly spaced sections.")
    if len(bounds) < 2:
        bounds = list(np.linspace(0, duration, k + 1)[:-1])

    # Snap boundaries to nearest beat and drop sections shorter than 6 s
    snapped = [0.0]
    for b in sorted(bounds[1:]):
        if len(beats):
            b = float(beats[np.argmin(np.abs(beats - b))])
        if b - snapped[-1] >= 6 and duration - b >= 6:
            snapped.append(b)
    edges = snapped + [duration]

    secs = []
    for i in range(len(edges) - 1):
        s, e = edges[i], edges[i + 1]
        m = (rms_t >= s) & (rms_t < e)
        en = float(energy[m].mean()) if m.any() else 0.0
        vec = None
        if chroma is not None:
            cm = (chroma_t >= s) & (chroma_t < e)
            if cm.any():
                vec = chroma[:, cm].mean(axis=1)
        secs.append({"start": round(s, 3), "end": round(e, 3), "energy": round(en, 3), "_vec": vec})

    # Repetition: sections whose harmonic content resembles another section
    for a in secs:
        sims = []
        for b in secs:
            if a is b or a["_vec"] is None or b["_vec"] is None:
                continue
            sims.append(float(np.dot(a["_vec"], b["_vec"]) /
                              (np.linalg.norm(a["_vec"]) * np.linalg.norm(b["_vec"]) + 1e-9)))
        a["repetition"] = round(max(sims), 3) if sims else 0.0

    energies = np.array([s["energy"] for s in secs])
    hi = np.percentile(energies, 65) if len(secs) > 2 else energies.max()
    n = len(secs)
    for i, s in enumerate(secs):
        if i == 0 and n > 2 and s["energy"] < hi and s["end"] - s["start"] < 40:
            label = "intro"
        elif i == n - 1 and n > 2 and s["energy"] < hi:
            label = "outro"
        elif s["energy"] >= hi and s["repetition"] >= 0.9:
            label = "chorus"
        elif s["energy"] >= hi:
            label = "chorus" if s["repetition"] >= 0.8 else "hook"
        elif i >= n * 0.55 and s["repetition"] < 0.85 and n > 4:
            label = "bridge"
        else:
            label = "verse"
        s["label"] = label
        s.pop("_vec")
    return secs
