# Cadence: local AI lyric video generator

Upload a song and click **Plan Scenes**. Cadence stops once the scene plan is ready so you can check it in the Live preview. If you like it, click **Generate Video** to render the MP4 and download it (or **Re-plan scenes** after changing the style or lyrics). Cadence transcribes the vocals, analyzes the beat, energy and structure, plans the scenes from the lyrics' meaning and mood, and renders animated typography over procedural visuals with the original audio. Everything runs on your computer. It needs no subscription, cloud service or telemetry.

## Requirements (Windows 11)

| Tool | Version used | Notes |
|---|---|---|
| Python | 3.12 | backend |
| Node.js / npm | 22 / 10 | frontend |
| FFmpeg + FFprobe | 8.1 (gyan.dev full build) | must be on `PATH`; `libx264` is used for H.264 |

## One-time setup

```powershell
# frontend
npm install

# backend
cd backend
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
.venv\Scripts\python -m playwright install chromium
cd ..
```

On first generation, the Whisper model (`small`, about 460 MB) downloads into `storage/models/`. This needs internet once. After that, everything works offline.

## Run (two terminals)

```powershell
npm run backend     # FastAPI on http://127.0.0.1:8000 (do not use --reload: it kills running jobs)
npm run dev         # UI on http://127.0.0.1:5173
```

Open http://127.0.0.1:5173.

## Options (all optional; the defaults work)

- **Format:** Landscape 16:9 (YouTube) or Vertical 9:16 (Instagram Reels, YouTube Shorts).
- **Style:** Auto (chosen from the lyrics and the music), Dreamy, Energetic, Dark, Retro or Minimal.
- **Design:** the live preview updates instantly as you change these.
  - *Composition framework:* Auto, Cinematic, Editorial, Lower third, Full bleed, Split screen, Kinetic field or Lyric cards. This is the structural choice: it changes where lyrics live, how the camera moves, how the background relates to the words and which transition/decor language is used.
  - *Text layout:* Auto, Center, Zig-zag, Diagonal, Stagger, Split, Editorial, Cascade, Top & bottom, Framed, Arc, Stack.
  - *Font:* Auto, Bold (Syne / Anton), Condensed (Bebas Neue / Anton), Elegant (Fraunces / Playfair Display / Instrument Serif), Handwritten (Caveat), Clean (Inter Tight / Space Grotesk). Each song uses one type pair throughout: a main face, plus an accent face (usually an italic serif) for key words. The fonts are bundled in `public/fonts/` (SIL OFL), so everything works offline.
  - *Cinematic look:* Clean, Film (warm grade, dust and scratches), Retro VHS (scanlines, colour fringing, lens warp), Dreamy glow (bloom and lens flares), Noir (black and white). All looks include beat-reactive chromatic aberration, grain and vignette.
  - *Motion:* Calm, Auto or Dynamic (camera speed, shake, entrance energy).
  - *Design elements:* None, Auto or Rich (ghost key word, underline bars, drawn frames, corner brackets).
- **Improve lyric accuracy:**
  - *Paste the official lyrics:* they're matched to the singing automatically, so every word is correct and nothing needs manual timing. Section tags like `[Chorus]` are ignored, and repeated parts you leave out are kept from the audio.
  - *Isolate vocals:* Demucs removes the music before transcription. It's more accurate, but adds roughly 1–2× the song length on the CPU. The model (about 80 MB) downloads on first use. To install:
    ```powershell
    backend\.venv\Scripts\python -m pip install torch torchaudio --index-url https://download.pytorch.org/whl/cpu
    backend\.venv\Scripts\python -m pip install demucs
    ```

Changing a setting only redoes the steps it affects. Format or quality changes only re-render, style or lyric changes re-plan, and turning vocal isolation on or off re-transcribes.

### Choosing a composition framework

The framework is the main visual structure of the video. Use **Auto** when you want Cadence to choose one structure for the verses (cinematic, editorial or lower third) and a contrasting one for the choruses (full bleed, kinetic field or cinematic), plus one for the bridge (cards, split screen or cinematic). Each choice is kept for the whole song. Choose one of the named frameworks when you want a consistent structure for the whole song. The existing text-layout, font, look, motion and design-element controls remain as secondary styling controls inside that structure.

## Configuration (environment variables, optional)

| Variable | Default | Meaning |
|---|---|---|
| `WHISPER_MODEL` | `small` | `tiny`, `base`, `small` or `medium` (`base` is faster and less accurate) |
| `WHISPER_DEVICE` | `cpu` | `cuda`/`auto` tries the GPU, then falls back to the CPU automatically |
| `WHISPER_COMPUTE` | `int8` | CPU compute type |
| `WHISPER_LANGUAGE` | auto | for example `en` or `hi` |
| `MAX_UPLOAD_MB` / `MAX_DURATION_SEC` | 200 / 900 | upload limits |
| `WHISPER_BEAM` | 5 | `1` is about 25% faster with slightly less accurate lyrics |
| `WHISPER_THREADS` | half your CPU threads | CPU threads used for transcription |
| `DEFAULT_QUALITY` | `720p` | `1080p` takes about twice as long to render |
| `RENDER_FPS` | 30 | export frame rate |
| `RENDER_WORKERS` | 2 | browser pages rendering in parallel |
| `RENDER_GPU` | 0 | `1` draws on the graphics chip, about 2× faster, but see Troubleshooting |
| `ENCODE_THREADS` | 2 | FFmpeg encoder threads |
| `RENDER_ENGINE` | `3d` | `3d`: Three.js worlds and GSAP 3D typography, drawn with CPU WebGL (SwiftShader). `classic`: 2D canvas engine that never starts Chromium's GPU process (safest if crashes return) |
| `LOW_PRIORITY` | 1 | runs jobs below normal priority so the PC stays responsive |
| `PORT` | 8000 | backend port; the renderer uses it too |
| `STORAGE_DIR` | `./storage` | projects, models and temp files |

GPU note: the GTX 1650 can run faster-whisper only if the CUDA 12 cuBLAS and cuDNN 9 libraries are installed. They are not installed by default, so the CPU INT8 path is the supported one.

## How it works

`Upload → inspect (ffprobe) → transcribe (faster-whisper, word timestamps) → analyze (librosa: BPM, beats, energy, brightness, sections) → plan (rule-based mood/imagery → scene-plan.json, validated with Pydantic) → render (headless Chromium draws each frame with renderAtTime(t) → JPEG pipe → FFmpeg libx264 + AAC with the original audio) → verify (ffprobe)`

- `public/engine3d.js` is the cinematic 3D engine: Three.js worlds (space, synthwave city, floating shapes, wave terrain, aurora, rain, embers), GSAP-choreographed 3D kinetic typography (words enter from every direction and leave with fly-throughs or scatters), camera moves (dolly, orbit, crane, push, dutch roll), beat zoom punches, flash, whip and dip cuts, and letterbox bars. Three.js and GSAP are copied into `public/vendor/` by `npm install`.
- Art direction is decided once per song, not per line. One type system, one palette and one background world are chosen per section role (verse, chorus, bridge). Verses use a calm motion vocabulary of two moves that alternate, and choruses use a contrasting, more energetic pair. The first line of each chorus is a larger "hero" line. Hindi falls back to Nirmala UI.
- Effects budget: verses stay quiet, with less sway, no beat flashes, no lens kicks and no decorations. Beat flashes, lens kicks, word punches and the song's one design element are reserved for choruses. Big transitions and light leaks happen only when the section changes. Cuts inside a section are a soft dip.
- `public/engine.js` is the classic 2D engine and the fallback. The same file drives the in-browser **Live preview** and the MP4 export, so they match. It includes 12 typography animations, 11 background families, 5 transitions, beat pulses, energy intensity, emphasis on keywords and a readability scrim.
- Each project's files live in `storage/projects/<id>/` (`project.json`, `transcript.json`, `audio-analysis.json`, `scene-plan.json`, `job-state.json`, `output/final.mp4`).
- **Retry** skips stages whose output already exists. Job state survives page refreshes. If the server restarts during a job, the job is marked failed and can be resumed.

## API

```
GET    /api/health
GET    /api/projects                     list projects and disk usage
POST   /api/projects                     multipart "file": upload, validate and create
GET    /api/projects/{id}
DELETE /api/projects/{id}
GET    /api/projects/{id}/audio
POST   /api/projects/{id}/generate       {"quality": "1080p" | "720p", "render": false | true}
                                         render=false (default) stops after planning (status "planned");
                                         render=true also renders and exports the MP4
GET    /api/projects/{id}/status
POST   /api/projects/{id}/cancel
GET    /api/projects/{id}/transcript
PUT    /api/projects/{id}/transcript     {"segments": [text, ...]}: optional correction, then re-render
GET    /api/projects/{id}/analysis
GET    /api/projects/{id}/scene-plan
GET    /api/projects/{id}/preview        inline MP4
GET    /api/projects/{id}/download       MP4 attachment
```

## Troubleshooting

- **PC crashes or restarts with "DRIVER_POWER_STATE_FAILURE (0x9F)" or a watchdog error.** This is a graphics or power driver fault, not an app error. By default the app avoids the graphics drivers: rendering is CPU-only and jobs run at low priority. Update the Intel UHD graphics driver (the version from 2020 is a common cause), the NVIDIA driver and the laptop BIOS. Keep `RENDER_GPU=0` until the crashes stop.
- **The first Generate sits on "Loading speech model".** It's downloading the model, about 480 MB, once.

## Limitations

- Whisper is not a singing model. Heavy mixes, effects or backing vocals reduce lyric accuracy. Low-confidence segments are flagged and likely hallucinations are dropped, so no lyrics are invented. Reviewing the lyrics is optional.
- Section labels (intro, verse, chorus, bridge, outro) are heuristic estimates.
- Rendering is CPU-bound. Expect roughly 1–3× the song length at 720p and more at 1080p (not yet measured on the target PC).
- Mood and imagery detection uses English keyword lexicons. Other languages fall back to energy-driven visuals.

## Licenses

FastAPI (MIT), faster-whisper (MIT), CTranslate2 (MIT), Whisper weights (MIT), librosa (ISC), NumPy/SciPy (BSD), Playwright (Apache-2.0), React/Vite (MIT), FFmpeg (LGPL/GPL, used as an external binary). The visuals are procedural and use Windows system fonts. No third-party media is bundled.
