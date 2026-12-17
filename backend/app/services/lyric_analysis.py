"""Lightweight lyric understanding: phrase grouping, emotion, imagery and keyword extraction (no LLM)."""
import re
from collections import Counter

STOP = set("""a an the and or but if so of to in on at by for with from up down out over into onto is am are was were be
been being i me my mine you your yours he him his she her it its we us our they them their this that these those
do does did doing have has had not no yes oh ooh ah yeah hey na la da just like get got go gonna wanna im i'm you're
it's don't can't won't i'll i've i'd you'll we're they're there here what when where who why how all can will would
could should than then too very only own same some such more most other again ever every each as about let ll ve re
s t d m""".split())

EMOTIONS = {
    "hopeful": "hope rise light free fly believe tomorrow new dream wings shine faith morning start begin bright sunrise better",
    "sad": "cry tears alone lonely gone lost miss broken goodbye sorrow pain hurt empty cold grey gray rain falling fade sad die",
    "romantic": "love kiss heart baby hold darling touch yours forever together tonight beautiful eyes lips sweet honey arms",
    "tense": "fight war fear dark run blood scream fire burn rage enemy danger lie lies devil demon chains break kill shadow",
    "energetic": "dance party jump loud wild move bounce crazy alive power high fast run shake turn hands up go club",
    "calm": "slow breathe quiet calm peace soft gentle easy float sleep still silence river ocean breeze home",
}
IMAGERY = {
    "rain": "rain storm thunder cloud clouds wet drops pouring umbrella",
    "fire": "fire flame flames burn burning heat ash smoke spark sparks",
    "night": "night moon stars star midnight dark sky galaxy space cosmic",
    "city": "city street streets lights neon car cars downtown traffic building town",
    "ocean": "ocean sea wave waves water river beach shore tide blue deep",
    "sun": "sun sunshine summer sunrise sunset golden morning day daylight gold",
    "journey": "road roads miles drive highway journey travel away home far run train",
    "heart": "heart hearts love soul beat beating chest",
    "memory": "remember memory memories yesterday past time old photograph dream dreams",
}
_EMO = {w: k for k, v in EMOTIONS.items() for w in v.split()}
_IMG = {w: k for k, v in IMAGERY.items() for w in v.split()}
WORD_RE = re.compile(r"[a-zA-Z']+")


def tokens(text: str) -> list:
    return [w.lower().strip("'") for w in WORD_RE.findall(text)]


def build_phrases(segments: list, max_words: int = 8, max_chars: int = 44, max_dur: float = 5.5) -> list:
    """Group word timestamps into readable phrases using pauses, punctuation and length limits."""
    words = []
    for si, seg in enumerate(segments):
        if seg.get("words"):
            words += [dict(w, low=seg.get("low_confidence", False), seg=si) for w in seg["words"]]
        else:  # no word timing (e.g. edited transcript): spread words evenly across the segment
            toks = seg["text"].split()
            step = (seg["end"] - seg["start"]) / max(len(toks), 1)
            words += [{"start": seg["start"] + i * step, "end": seg["start"] + (i + 1) * step, "word": t,
                       "probability": seg.get("confidence", 0.5), "low": seg.get("low_confidence", False), "seg": si}
                      for i, t in enumerate(toks)]
    phrases, cur = [], []

    def flush():
        if cur:
            phrases.append({
                "start": cur[0]["start"], "end": cur[-1]["end"],
                "text": " ".join(w["word"] for w in cur),
                "words": [{"t": round(w["start"], 3), "e": round(w["end"], 3), "w": w["word"]} for w in cur],
                "low_confidence": sum(w["low"] for w in cur) > len(cur) / 2,
            })
            cur.clear()

    for w in words:
        if cur:
            gap = w["start"] - cur[-1]["end"]
            text_len = sum(len(x["word"]) + 1 for x in cur) + len(w["word"])
            if (gap > 0.55 or w["seg"] != cur[-1]["seg"] or len(cur) >= max_words or text_len > max_chars
                    or w["end"] - cur[0]["start"] > max_dur
                    or (cur[-1]["word"][-1:] in ",.!?;:" and len(cur) >= 3)):
                flush()
        cur.append(w)
    flush()
    return phrases


def analyze_text(text: str) -> dict:
    toks = tokens(text)
    emo, img = Counter(), Counter()
    for t in toks:
        if t in _EMO:
            emo[_EMO[t]] += 1
        if t in _IMG:
            img[_IMG[t]] += 1
    return {"emotions": dict(emo), "imagery": dict(img)}


def song_keywords(phrases: list, top: int = 12) -> list:
    counts = Counter(t for p in phrases for t in tokens(p["text"]) if t not in STOP and len(t) > 2)
    weighted = Counter({w: c + (2 if w in _EMO or w in _IMG else 0) for w, c in counts.items()})
    return [w for w, _ in weighted.most_common(top)]


def emphasis_words(text: str, keywords: set) -> list:
    out = []
    for t in tokens(text):
        if t in STOP or len(t) < 3:
            continue
        if t in keywords or t in _EMO or t in _IMG:
            out.append(t)
    if not out:  # fall back to longest content word
        content = [t for t in tokens(text) if t not in STOP and len(t) > 3]
        if content:
            out.append(max(content, key=len))
    return list(dict.fromkeys(out))[:2]
