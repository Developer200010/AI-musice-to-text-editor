"""Deterministic, rule-based storyboard: transcript + audio analysis -> validated scene plan."""
import random
import re
from collections import Counter

from pydantic import ValidationError

from ..schemas import ScenePlan
from . import lyric_analysis as la

MOODS = ["hopeful", "sad", "romantic", "tense", "energetic", "calm"]

PALETTES = {
    "hopeful": [(["#1b1035", "#f08a4b"], "#fff8ec", "#ffd166", "#ffb347"),
                (["#0e2a47", "#f6c177"], "#ffffff", "#ffe29a", "#ffcf70")],
    "sad": [(["#05070f", "#1d3557"], "#e8eef7", "#8ecae6", "#5fa8d3"),
            (["#0b0c10", "#3a4a5c"], "#e6e6e6", "#a8c5da", "#7f9cb5")],
    "romantic": [(["#14001f", "#b8336a"], "#fff0f6", "#ff8fab", "#ff5d8f"),
                 (["#1a0b1e", "#7b2d5b"], "#ffeef4", "#f7a8c4", "#e75480")],
    "tense": [(["#050505", "#5c0a0a"], "#f5f5f5", "#ff3b3b", "#ff1e1e"),
              (["#0a0a0a", "#2b2d42"], "#edf2f4", "#ef233c", "#d90429")],
    "energetic": [(["#07001a", "#3a0ca3"], "#ffffff", "#4cc9f0", "#f72585"),
                  (["#001219", "#005f73"], "#ffffff", "#ee9b00", "#94d2bd")],
    "calm": [(["#031a26", "#1b6f78"], "#eafaf8", "#9be7d8", "#64d2c4"),
             (["#0d1b2a", "#415a77"], "#f0f4f8", "#c4d7f2", "#a3bce0")],
}
MOOD_BACKGROUNDS = {
    "hopeful": ["rays", "aurora", "bokeh"], "sad": ["rain", "aurora", "starfield"],
    "romantic": ["bokeh", "aurora", "starfield"], "tense": ["geometric", "embers", "grid"],
    "energetic": ["waves", "grid", "geometric"], "calm": ["ocean", "aurora", "starfield"],
}
IMAGERY_BACKGROUND = {"rain": "rain", "fire": "embers", "night": "starfield", "city": "city", "ocean": "ocean",
                      "sun": "rays", "journey": "grid", "heart": "bokeh", "memory": "aurora"}
MOOD_ANIMATIONS = {
    "energetic": ["wordPop", "glitch", "bounce", "stack", "slideSplit", "perspective"],
    "tense": ["glitch", "maskReveal", "slideSplit", "stack", "tracking"],
    "sad": ["blurIn", "fadeUp", "tracking", "karaoke", "typewriter"],
    "romantic": ["blurIn", "karaoke", "fadeUp", "tracking", "perspective"],
    "hopeful": ["perspective", "fadeUp", "wordPop", "maskReveal", "karaoke"],
    "calm": ["blurIn", "fadeUp", "typewriter", "tracking", "karaoke"],
}
FONTS = {  # (display, body) - Windows system fonts with generic fallbacks
    "energetic": ("Impact, 'Arial Black', sans-serif", "Bahnschrift, 'Segoe UI', sans-serif"),
    "tense": ("'Arial Black', Impact, sans-serif", "Bahnschrift, 'Segoe UI', sans-serif"),
    "sad": ("Georgia, 'Times New Roman', serif", "'Segoe UI Light', 'Segoe UI', sans-serif"),
    "romantic": ("'Palatino Linotype', Georgia, serif", "Georgia, serif"),
    "hopeful": ("'Segoe UI Black', 'Segoe UI', sans-serif", "'Segoe UI Semibold', 'Segoe UI', sans-serif"),
    "calm": ("'Segoe UI Light', 'Segoe UI', sans-serif", "Georgia, serif"),
}


# User-selectable looks. "auto" = derive everything from lyric meaning + energy (the default behaviour).
STYLES = {
    "dreamy": {
        "label": "Dreamy", "backgrounds": ["aurora", "bokeh", "starfield", "ocean"],
        "animations": ["blurIn", "fadeUp", "karaoke", "tracking", "perspective"],
        "fonts": ("'Palatino Linotype', Georgia, serif", "Georgia, serif"),
        "palettes": [(["#140f2e", "#5b4b8a"], "#f6f0ff", "#f7c6ff", "#c3a6ff"),
                     (["#0f1c2e", "#4a6fa5"], "#f0f6ff", "#ffd6e8", "#a7c7ff"),
                     (["#1d1030", "#8a5a9e"], "#fff4fb", "#ffe29a", "#f5b5e3")],
    },
    "energetic": {
        "label": "Energetic", "backgrounds": ["waves", "grid", "geometric", "embers", "rays"],
        "animations": ["wordPop", "bounce", "stack", "slideSplit", "glitch", "perspective"],
        "fonts": ("Impact, 'Arial Black', sans-serif", "'Arial Black', Bahnschrift, sans-serif"),
        "palettes": [(["#07001a", "#3a0ca3"], "#ffffff", "#4cc9f0", "#f72585"),
                     (["#1a0500", "#d00000"], "#ffffff", "#ffba08", "#ff6d00"),
                     (["#001219", "#005f73"], "#ffffff", "#ee9b00", "#94d2bd")],
    },
    "dark": {
        "label": "Dark", "backgrounds": ["rain", "embers", "geometric", "starfield", "city"],
        "animations": ["maskReveal", "glitch", "tracking", "blurIn", "typewriter"],
        "fonts": ("'Arial Black', Impact, sans-serif", "Bahnschrift, 'Segoe UI', sans-serif"),
        "palettes": [(["#030303", "#2b0a0a"], "#ededed", "#ff3b3b", "#b00000"),
                     (["#020408", "#1b263b"], "#e0e1dd", "#9fb3c8", "#415a77"),
                     (["#050505", "#1f1f1f"], "#f5f5f5", "#c9c9c9", "#7a7a7a")],
    },
    "retro": {
        "label": "Retro", "backgrounds": ["grid", "city", "waves"],
        "animations": ["typewriter", "glitch", "stack", "slideSplit", "wordPop"],
        "fonts": ("Bahnschrift, 'Arial Black', sans-serif", "Consolas, 'Courier New', monospace"),
        "palettes": [(["#12002b", "#7b1fa2"], "#fff5ff", "#00f0ff", "#ff2bd6"),
                     (["#1a0933", "#ff6b35"], "#fff8e7", "#ffe66d", "#ff3cac"),
                     (["#000814", "#003566"], "#ffffff", "#ffd60a", "#00f5d4")],
    },
    "minimal": {
        "label": "Minimal", "backgrounds": ["aurora", "geometric"],
        "animations": ["fadeUp", "maskReveal", "tracking", "karaoke"],
        "fonts": ("'Segoe UI Semibold', 'Segoe UI', sans-serif", "'Segoe UI Light', 'Segoe UI', sans-serif"),
        "palettes": [(["#0b0b0b", "#1c1c1c"], "#f2f2f2", "#ffffff", "#8a8a8a"),
                     (["#f2efe9", "#d9d4cc"], "#1a1a1a", "#c0392b", "#7f8c8d"),
                     (["#0d1b2a", "#1b263b"], "#f0f4f8", "#9ad1d4", "#5c7c8a")],
    },
}


def _clean_title(name: str) -> str:
    stem = re.sub(r"\.[a-z0-9]+$", "", name, flags=re.I)
    stem = re.sub(r"[_]+", " ", stem)
    stem = re.sub(r"\s*[\(\[].*?(official|audio|lyrics?|video|hd|mp3).*?[\)\]]", "", stem, flags=re.I)
    return stem.strip()[:60] or "Untitled"


def _section_mood(emo: Counter, song_emo: Counter, energy: float, label: str, rng) -> tuple:
    scores = {m: emo.get(m, 0) * 1.0 + song_emo.get(m, 0) * 0.25 for m in MOODS}
    scores["energetic"] += max(0, energy - 0.55) * 4 + (0.8 if label == "chorus" and energy > 0.6 else 0)
    scores["calm"] += max(0, 0.4 - energy) * 3
    scores["tense"] += 0.3 if energy > 0.75 and emo.get("sad", 0) == 0 else 0
    best = max(scores.values())
    if best <= 0.2:  # no lyric signal: decide from energy alone
        mood = "energetic" if energy > 0.6 else "calm" if energy < 0.35 else rng.choice(["hopeful", "romantic", "sad"])
        return mood, f"no strong lyric emotion; energy {energy:.2f} -> {mood}"
    mood = max(scores, key=scores.get)
    top = ", ".join(f"{k}={v:.1f}" for k, v in sorted(scores.items(), key=lambda x: -x[1])[:3])
    return mood, f"mood scores ({top})"


def _palette(mood, idx):
    bg, text, accent, glow = PALETTES[mood][idx % len(PALETTES[mood])]
    return {"bg": bg, "text": text, "accent": accent, "glow": glow}


def build_plan(project: dict, transcript: dict, analysis: dict, style: str = "auto", lyrics_text: str = "",
               design: dict | None = None) -> dict:
    from .alignment import align

    seed = int(project["id"][:8], 16)
    rng = random.Random(seed)
    duration = analysis["duration"]
    st = STYLES.get(style)
    segments, align_stats = align(transcript, lyrics_text) if lyrics_text.strip() else (transcript.get("segments", []), {"used": False})
    phrases = la.build_phrases(segments)
    keywords = set(la.song_keywords(phrases))
    song_info = la.analyze_text(" ".join(p["text"] for p in phrases))
    song_emo = Counter(song_info["emotions"])
    song_mood = song_emo.most_common(1)[0][0] if song_emo else (
        "energetic" if analysis["mean_energy"] > 0.55 else "calm" if analysis["mean_energy"] < 0.3 else "hopeful")
    palette_variant = rng.randrange(2)
    display_font, body_font = st["fonts"] if st else FONTS[song_mood]
    bg_pool = lambda m: st["backgrounds"] if st else MOOD_BACKGROUNDS[m]
    anim_pool = lambda m: st["animations"] if st else MOOD_ANIMATIONS[m]

    def palette_for(m, idx):
        if not st:
            return _palette(m, idx)
        bg, text, accent, glow = st["palettes"][(MOODS.index(m) + idx) % len(st["palettes"])]
        return {"bg": bg, "text": text, "accent": accent, "glow": glow}

    # Display window of each lyric line (never overlapping the next line)
    for i, p in enumerate(phrases):
        nxt = phrases[i + 1]["start"] if i + 1 < len(phrases) else duration
        p["show"] = max(0.0, p["start"] - 0.25)
        p["hide"] = max(p["end"], min(p["end"] + 2.0, nxt - 0.1, duration))
        p["start"] = max(p["start"], p["show"])

    chorus_identity = None
    used_bg = Counter()
    scenes, prev = [], None
    sections = analysis["sections"]
    for i, sec in enumerate(sections):
        start = 0.0 if i == 0 else prev["end"]
        end = duration if i == len(sections) - 1 else sec["end"]
        lines = [p for p in phrases if start <= (p["start"] + p["end"]) / 2 < end or
                 (i == len(sections) - 1 and (p["start"] + p["end"]) / 2 >= end)]
        text = " ".join(l["text"] for l in lines)
        info = la.analyze_text(text)
        label = sec["label"]
        if label in ("intro", "outro") and len(lines) > 2:
            label = "verse"  # a section full of vocals is not an intro/outro
        if not lines and label not in ("intro", "outro"):
            label = "instrumental"
        mood, why = _section_mood(Counter(info["emotions"]), song_emo, sec["energy"], label, rng)
        imagery = Counter(info["imagery"]) or Counter(song_info["imagery"])

        if label == "chorus" and chorus_identity:
            background, palette, primary = chorus_identity
            reason = f"repeat chorus: reuses chorus identity ({background}) with varied line animations"
        else:
            # Prefer lyric imagery, but avoid repeating the previous scene's look or overusing one concept
            fresh = [c for c, _ in imagery.most_common()
                     if IMAGERY_BACKGROUND[c] != (prev or {}).get("background") and used_bg[IMAGERY_BACKGROUND[c]] < 2
                     and IMAGERY_BACKGROUND[c] in bg_pool(mood)]
            if fresh and rng.random() < 0.85:
                concept = fresh[0]
                background = IMAGERY_BACKGROUND[concept]
                why += f"; imagery '{concept}' in lyrics -> {background}"
            else:
                options = sorted((b for b in bg_pool(mood) if not prev or b != prev["background"]),
                                 key=lambda b: (used_bg[b], rng.random()))[:2]
                background = rng.choice(options or bg_pool(mood))
                why += f"; {'style' if st else 'mood'} background -> {background}"
            palette = palette_for(mood, palette_variant + (1 if label == "bridge" else 0))
            pool = anim_pool(mood)
            primary = rng.choice([a for a in pool if not prev or a != prev["animation"]] or pool)
            reason = f"{label}: {why}"
            if label == "chorus":
                chorus_identity = (background, palette, primary)

        concept = (imagery.most_common(1)[0][0] if imagery else mood)
        intensity = round(min(1.0, 0.25 + sec["energy"] * 0.9), 3)
        if prev is None:
            transition = "crossfade"
        elif label == "chorus" or sec["energy"] - prev["intensity"] > 0.25:
            transition = rng.choice(["flash", "zoom"])
        elif sec["energy"] < prev["intensity"] - 0.3 or label in ("bridge", "outro"):
            transition = "blackDip"
        else:
            transition = rng.choice(["crossfade", "wipe", "crossfade"])

        pool = anim_pool(mood)
        scene_lines = []
        for li, p in enumerate(lines):
            anim = primary if rng.random() < 0.6 or len(pool) < 2 else rng.choice([a for a in pool if a != primary])
            scene_lines.append({**{k: p[k] for k in ("start", "end", "show", "hide", "text", "words", "low_confidence")},
                                "emphasis": la.emphasis_words(p["text"], keywords), "animation": anim})
        hi_energy = mood in ("energetic", "tense") and sec["energy"] > 0.55
        scene = {
            "id": f"scene-{i + 1:02d}", "start": round(start, 3), "end": round(end, 3),
            "section": label, "mood": mood, "concept": concept, "background": background,
            "font": display_font if label in ("chorus", "hook", "intro") or hi_energy else body_font,
            "animation": primary, "transition": transition,
            "transition_duration": 0.0 if prev is None else (0.35 if transition == "flash" else 0.8),
            "beat_response": {"pulse": round(min(1, 0.25 + sec["energy"] * 0.75), 3),
                              "shake": 0.6 if hi_energy else 0.0, "flash": label == "chorus" and sec["energy"] > 0.6},
            "palette": palette, "intensity": intensity,
            "emphasis": sorted({w for l in scene_lines for w in l["emphasis"]})[:8],
            "lyrics": text,
            "title_card": project["title"] if i == 0 and (not phrases or phrases[0]["start"] > 3.5) else None,
            "lines": scene_lines, "reason": reason,
        }
        scenes.append(scene)
        used_bg[background] += 1
        prev = scene

    plan = {
        "schema_version": 1, "seed": seed, "title": project["title"], "duration": duration,
        "tempo": analysis["tempo"], "beats": analysis["beats"], "beat_strength": analysis["beat_strength"],
        "curve_hz": analysis["curve_hz"], "energy": analysis["energy"], "brightness": analysis["brightness"],
        "art_direction": {"mood": song_mood, "style": style if st else "auto", "display_font": display_font,
                          "body_font": body_font, "keywords": sorted(keywords), "lyrics_alignment": align_stats,
                          "design": design or {}},
        "scenes": scenes, "source_word_count": sum(len(p["words"]) for p in phrases),
    }
    try:
        return ScenePlan.model_validate(plan).model_dump()
    except ValidationError as e:
        return _safe_plan(plan, phrases, str(e).splitlines()[0])


def _safe_plan(plan: dict, phrases: list, error: str) -> dict:
    """Fallback: a single calm scene that shows every lyric line."""
    mood = "calm"
    lines = [{**{k: p[k] for k in ("start", "end", "show", "hide", "text", "words", "low_confidence")},
              "emphasis": [], "animation": "fadeUp"} for p in phrases]
    plan["scenes"] = [{
        "id": "scene-01", "start": 0.0, "end": plan["duration"], "section": "song", "mood": mood,
        "concept": mood, "background": "aurora", "font": plan["art_direction"]["body_font"], "animation": "fadeUp",
        "transition": "crossfade", "transition_duration": 0.0,
        "beat_response": {"pulse": 0.4, "shake": 0.0, "flash": False}, "palette": _palette(mood, 0),
        "intensity": 0.5, "emphasis": [], "lyrics": " ".join(p["text"] for p in phrases),
        "title_card": None, "lines": lines, "reason": f"safe default plan (generated plan rejected: {error})",
    }]
    return ScenePlan.model_validate(plan).model_dump()
