"""Align user-pasted official lyrics to Whisper's word timestamps (no extra model).

The pasted text supplies the correct words and line breaks; Whisper supplies the timing. Words are matched with a
sequence alignment on normalised tokens; unmatched lyric words get interpolated times. Sung passages the pasted
lyrics don't cover (e.g. a chorus pasted once but sung three times) keep Whisper's own words, so nothing is lost."""
import re
from difflib import SequenceMatcher

TAG_RE = re.compile(r"^\s*[\[(].*[\])]\s*$")  # [Chorus], (x2) ...


def _norm(w: str) -> str:
    return re.sub(r"[^\w']", "", w.lower()).strip("'")


def parse_lyrics(text: str) -> list:
    lines = []
    for raw in (text or "").splitlines():
        line = raw.strip()
        if line and not TAG_RE.match(line):
            lines.append(line)
    return lines


def align(transcript: dict, lyrics_text: str) -> tuple:
    """Return (segments, stats). Segments use the transcript schema, one per lyric line."""
    lines = parse_lyrics(lyrics_text)
    whisper = [w for s in transcript.get("segments", []) for w in s.get("words", [])]
    lyr = [(li, w) for li, line in enumerate(lines) for w in line.split()]
    if not lines or not whisper:
        return transcript.get("segments", []), {"used": False, "reason": "no lyrics or no detected vocals"}

    a = [_norm(w["word"]) for w in whisper]
    b = [_norm(w) for _, w in lyr]
    times = [None] * len(lyr)
    leftovers = []  # whisper word runs not covered by the pasted lyrics
    matched = 0
    for op, i1, i2, j1, j2 in SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
        if op == "equal":
            for k in range(i2 - i1):
                times[j1 + k] = (whisper[i1 + k]["start"], whisper[i1 + k]["end"])
            matched += i2 - i1
        elif op == "replace":  # spread the whisper span's timing over the lyric words
            t0, t1 = whisper[i1]["start"], whisper[i2 - 1]["end"]
            n = j2 - j1
            for k in range(n):
                times[j1 + k] = (t0 + (t1 - t0) * k / n, t0 + (t1 - t0) * (k + 1) / n)
        elif op == "delete" and i2 - i1 >= 4:
            leftovers.append(whisper[i1:i2])

    ratio = matched / max(len(b), 1)
    if ratio < 0.15:  # pasted lyrics don't match this audio; don't trust them
        return transcript.get("segments", []), {"used": False, "match_ratio": round(ratio, 3),
                                                "reason": "pasted lyrics did not match the vocals"}

    # Interpolate words that have no timing between their timed neighbours
    k = 0
    while k < len(times):
        if times[k] is not None:
            k += 1
            continue
        j = k
        while j < len(times) and times[j] is None:
            j += 1
        prev_end = times[k - 1][1] if k > 0 else max(0.0, (times[j][0] if j < len(times) else 0) - 0.4 * (j - k))
        next_start = times[j][0] if j < len(times) else prev_end + 0.4 * (j - k)
        span = max(next_start - prev_end, 0.05 * (j - k))
        for m in range(k, j):
            f0, f1 = (m - k) / (j - k), (m - k + 1) / (j - k)
            times[m] = (prev_end + span * f0, prev_end + span * f1)
        k = j

    # Enforce monotonic timing
    last = 0.0
    for idx, (t0, t1) in enumerate(times):
        t0 = max(t0, last)
        t1 = max(t1, t0 + 0.05)
        times[idx] = (t0, t1)
        last = t0

    segs = {}
    for (li, word), (t0, t1) in zip(lyr, times):
        seg = segs.setdefault(li, {"words": []})
        seg["words"].append({"start": round(t0, 3), "end": round(t1, 3), "word": word, "probability": 1.0})
    out = [{"start": s["words"][0]["start"], "end": s["words"][-1]["end"], "text": lines[li],
            "confidence": 1.0, "low_confidence": False, "words": s["words"]} for li, s in segs.items()]
    for run in leftovers:  # keep repeated sections the pasted lyrics didn't include
        out.append({"start": run[0]["start"], "end": run[-1]["end"], "text": " ".join(w["word"] for w in run),
                    "confidence": 0.7, "low_confidence": False, "words": run})
    out.sort(key=lambda s: s["start"])
    return out, {"used": True, "match_ratio": round(ratio, 3), "lines": len(lines), "kept_whisper_runs": len(leftovers)}
