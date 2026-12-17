import { useState } from 'react'
import type { Design, Health, Project, Settings } from '../api'
import DesignPanel from './DesignPanel'

interface Props {
  project: Project
  health: Health | null
  busy: boolean
  onGenerate: (opts: Settings & { lyrics: string; render: boolean }) => void
  onCancel: () => void
  onDesignChange: (d: Design) => void
}

// Optional choices. Defaults always work: the user can just press Generate.
// Keyed by project id in the parent, so state starts from the project's saved settings.
export default function GenerateOptions({ project, health, busy, onGenerate, onCancel, onDesignChange }: Props) {
  const [s, setS] = useState<Settings>(project.settings)
  const [lyrics, setLyrics] = useState(project.lyrics)
  const [showDesign, setShowDesign] = useState(true)
  const changeDesign = (d: Design) => {
    setS((p) => ({ ...p, design: d }))
    onDesignChange(d)
  }
  const [showLyrics, setShowLyrics] = useState(Boolean(project.lyrics) || project.settings.isolate_vocals)
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setS((p) => ({ ...p, [k]: v }))
  const styles = health?.styles ?? [{ key: 'auto', label: 'Auto' }]
  const status = project.job.status
  const planDone = project.job.stages.plan === 'done'
  const lyricLines = lyrics.split('\n').filter((l) => l.trim()).length

  return (
    <div className="options">
      <div className="opt-row">
        <span className="opt-label">Format</span>
        <div className="segmented">
          {(
            [
              ['16:9', 'Landscape 16:9', 'YouTube'],
              ['9:16', 'Vertical 9:16', 'Reels · Shorts'],
            ] as const
          ).map(([key, label, hint]) => (
            <button key={key} className={s.aspect === key ? 'on' : ''} disabled={busy} onClick={() => set('aspect', key)}>
              <span className={`ratio r${key.replace(':', '-')}`} />
              {label}
              <small>{hint}</small>
            </button>
          ))}
        </div>
      </div>

      <div className="opt-row">
        <span className="opt-label">Style</span>
        <div className="styles">
          {styles.map((st) => (
            <button key={st.key} className={s.style === st.key ? 'on' : ''} disabled={busy} onClick={() => set('style', st.key)}>
              <span
                className="swatch"
                style={{
                  background: st.swatch
                    ? `linear-gradient(135deg, ${st.swatch[0]}, ${st.swatch[1]} 60%, ${st.swatch[2]})`
                    : 'conic-gradient(#f08a4b, #b8336a, #3a0ca3, #1b6f78, #f08a4b)',
                }}
              />
              {st.label}
            </button>
          ))}
        </div>
      </div>

      <div className="opt-row">
        <span className="opt-label">Design</span>
        <button className="link" onClick={() => setShowDesign(!showDesign)}>
          {showDesign ? 'Hide design options' : 'Layout, font, cinematic look, motion'}
        </button>
      </div>
      {showDesign && <DesignPanel design={s.design} disabled={busy} onChange={changeDesign} />}

      <div className="opt-row">
        <span className="opt-label">Lyrics</span>
        <button className="link" onClick={() => setShowLyrics(!showLyrics)} disabled={busy}>
          {showLyrics ? 'Hide accuracy options' : 'Improve lyric accuracy (optional)'}
        </button>
        {!showLyrics && (lyrics.trim() || s.isolate_vocals) && (
          <span className="muted small">
            {[lyrics.trim() && `${lyricLines} pasted lines`, s.isolate_vocals && 'vocal isolation on'].filter(Boolean).join(' · ')}
          </span>
        )}
      </div>
      {showLyrics && (
        <div className="lyrics-box">
          <label className={`check ${health?.vocal_isolation ? '' : 'disabled'}`}>
            <input
              type="checkbox"
              checked={s.isolate_vocals}
              disabled={busy || !health?.vocal_isolation}
              onChange={(e) => set('isolate_vocals', e.target.checked)}
            />
            <span>
              <b>Isolate vocals before transcribing</b>
              <small className="muted">
                {health?.vocal_isolation
                  ? 'Removes the music so the AI hears only the singing. More accurate, but adds roughly 1–2× the song length on the CPU.'
                  : 'Not installed (needs the Demucs package). See README.'}
              </small>
            </span>
          </label>
          <textarea
            value={lyrics}
            disabled={busy}
            onChange={(e) => setLyrics(e.target.value)}
            placeholder={'Paste the official lyrics here (optional).\nThey are matched to the singing automatically, so every word is correct. No timing needed.'}
            rows={7}
          />
          <small className="muted">
            Leave empty to use what the AI hears. Section tags like [Chorus] are ignored; repeated parts you leave out are kept
            from the audio.
          </small>
        </div>
      )}

      <div className="generate-row">
        <select value={s.quality} onChange={(e) => set('quality', e.target.value as Settings['quality'])} disabled={busy}>
          <option value="720p">720p · 30 fps (recommended)</option>
          <option value="1080p">1080p · 30 fps (slower, heavier)</option>
        </select>
        {busy ? (
          <button className="btn" onClick={onCancel}>
            Cancel
          </button>
        ) : planDone ? (
          // Step 2: the plan exists. Re-plan if style/lyrics changed, or approve it and render the MP4.
          <>
            <button className="btn" onClick={() => onGenerate({ ...s, lyrics, render: false })}>
              Re-plan scenes
            </button>
            <button className="btn primary big" onClick={() => onGenerate({ ...s, lyrics, render: true })}>
              {status === 'failed' ? 'Retry Video' : status === 'done' ? 'Regenerate Video' : 'Generate Video'}
            </button>
          </>
        ) : (
          // Step 1: run inspect → transcribe → analyze → plan, then stop for review
          <button className="btn primary big" onClick={() => onGenerate({ ...s, lyrics, render: false })}>
            {status === 'failed' ? 'Retry' : 'Plan Scenes'}
          </button>
        )}
      </div>
    </div>
  )
}
