# Progress

| Phase | Status | Notes |
|---|---|---|
| 1 Foundation | Implemented | React+Vite (existing TS template), FastAPI, `/api/health`, Vite proxy, dark UI shell |
| 2 Upload & projects | Implemented | streamed upload, extension/size/duration/ffprobe validation, UUID folders, delete, cleanup on startup |
| 3 Transcription | Implemented | faster-whisper `small` CPU INT8, word timestamps, confidence, hallucination filter, background job |
| 4 Music analysis | Implemented | tempo, beats, onset, RMS energy, centroid, agglomerative sections, fallbacks |
| 5 Scene planning | Implemented | phrase grouping, emotion/imagery lexicons, seeded planner, chorus identity, Pydantic validation and safe fallback, debug reasons |
| 6 Visual engine | Implemented | `public/engine.js`: 12 text animations, 11 backgrounds, grain, vignette, glow |
| 7 Sync | Implemented | `renderAtTime(t)` is a pure function of time; live preview follows `audio.currentTime` |
| 8 Export | Implemented | Playwright frames → FFmpeg pipe (libx264/AAC), ffprobe verification, temp cleanup |
| 9 End-to-end UX | Implemented | one-click pipeline, stage progress, cancel, resumable retry, persisted state, optional lyric review |
| 10 Release | Partially done | README documents setup, configuration and limitations; performance not yet measured |

## Verification performed
- Python compile check, TypeScript typecheck, ESLint and a production build passed.
- End-to-end run on a 45-second clip: upload → transcription (83% confidence, accurate lyrics) → analysis → planning → 720p H.264/AAC MP4. ffprobe confirmed the streams, a 45.0 s duration and 1280×720 at 30 fps.
- Frame check of all 11 backgrounds and 12 animations rendered through the real engine.
- Error cases passed: corrupt MP3, .txt file, empty file, invalid or missing project ID, M4A/FLAC upload, project deletion.
- Fixed during testing: PyAV 19 incompatibility (FFmpeg now decodes the audio), a NumPy JSON serialization error, lyric lines merging across segments, text overflowing the edges in the perspective animation, letter overlap in the tracking animation, and faint rain and starfield backgrounds.
- Speed measured on the 45 s clip: transcription about 75 s, analysis 22 s → 7 s, rendering 142 s → 36 s (with GPU and 3 workers).
- Not done: a full-song test. The test PC crashed twice with bugcheck 0x9F (driver power-state failure; it had also crashed on 12 Dec, before this project). Since then the defaults are CPU-only rendering, 2 workers, half the CPU threads, low priority and 720p. Speed with these safe defaults has not been measured.
