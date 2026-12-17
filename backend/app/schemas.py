"""Pydantic schemas for the scene plan (validated before rendering)."""
from typing import List, Optional

from pydantic import BaseModel, Field, model_validator

BACKGROUNDS = {"aurora", "bokeh", "rain", "embers", "geometric", "waves", "rays", "city", "ocean", "starfield", "grid"}
ANIMATIONS = {"fadeUp", "wordPop", "typewriter", "maskReveal", "tracking", "perspective", "blurIn", "slideSplit",
              "glitch", "karaoke", "bounce", "stack"}
TRANSITIONS = {"crossfade", "flash", "wipe", "zoom", "blackDip"}


class Word(BaseModel):
    t: float
    e: float
    w: str


class Line(BaseModel):
    start: float
    end: float
    show: float
    hide: float
    text: str
    words: List[Word]
    emphasis: List[str] = []
    animation: str
    low_confidence: bool = False

    @model_validator(mode="after")
    def check(self):
        if self.animation not in ANIMATIONS:
            raise ValueError(f"unknown animation {self.animation}")
        if not (self.show <= self.start <= self.end <= self.hide):
            raise ValueError("line timing out of order")
        return self


class Palette(BaseModel):
    bg: List[str] = Field(min_length=2)
    text: str
    accent: str
    glow: str


class BeatResponse(BaseModel):
    pulse: float = Field(ge=0, le=1)
    shake: float = Field(ge=0, le=1)
    flash: bool


class Scene(BaseModel):
    id: str
    start: float
    end: float
    section: str
    mood: str
    concept: str
    background: str
    font: str
    animation: str
    transition: str
    transition_duration: float = Field(ge=0, le=3)
    beat_response: BeatResponse
    palette: Palette
    intensity: float = Field(ge=0, le=1)
    emphasis: List[str] = []
    lyrics: str = ""
    title_card: Optional[str] = None
    lines: List[Line] = []
    reason: str = ""

    @model_validator(mode="after")
    def check(self):
        if self.background not in BACKGROUNDS or self.animation not in ANIMATIONS or self.transition not in TRANSITIONS:
            raise ValueError("unknown visual preset")
        if self.end <= self.start:
            raise ValueError("scene has no duration")
        return self


class ScenePlan(BaseModel):
    schema_version: int = 1
    seed: int
    title: str
    duration: float
    tempo: float
    beats: List[float]
    beat_strength: List[float]
    curve_hz: int
    energy: List[float]
    brightness: List[float]
    art_direction: dict
    scenes: List[Scene] = Field(min_length=1)
    source_word_count: int = 0

    @model_validator(mode="after")
    def check(self):
        sc = self.scenes
        if abs(sc[0].start) > 1e-3 or abs(sc[-1].end - self.duration) > 1e-2:
            raise ValueError("scenes do not cover the whole song")
        for a, b in zip(sc, sc[1:]):
            if abs(a.end - b.start) > 1e-3:
                raise ValueError(f"gap/overlap between {a.id} and {b.id}")
        shown = sum(len(l.words) for s in sc for l in s.lines)
        if shown != self.source_word_count:
            raise ValueError(f"{self.source_word_count - shown} lyric words would be omitted")
        return self
