import { useEffect, useState } from 'react'
import { api, fmtTime, type TranscriptSegment } from '../api'

// Optional recovery path for low-confidence transcriptions. Never required for generation.
export default function TranscriptReview({ projectId, onSaved }: { projectId: string; onSaved: () => void }) {
  const [segments, setSegments] = useState<TranscriptSegment[] | null>(null)
  const [texts, setTexts] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    api
      .transcript(projectId)
      .then((t) => {
        setSegments(t.segments)
        setTexts(t.segments.map((s) => s.text))
      })
      .catch((e) => setError(e.message))
  }, [projectId])

  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      await api.saveTranscript(projectId, texts)
      onSaved()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  if (!segments) return <p className="muted">{error ?? 'Loading lyrics…'}</p>
  return (
    <div className="review">
      <p className="muted">
        Fix any misheard words below (timing is kept). Clear a line to remove it. Saving re-plans and re-renders the
        video automatically.
      </p>
      <div className="review-list">
        {segments.map((s, i) => (
          <label key={i} className={s.low_confidence ? 'low' : ''}>
            <span>
              {fmtTime(s.start)} · {Math.round(s.confidence * 100)}%
            </span>
            <input value={texts[i]} onChange={(e) => setTexts(texts.map((t, j) => (j === i ? e.target.value : t)))} />
          </label>
        ))}
      </div>
      {error && <p className="error">{error}</p>}
      <button className="btn primary" disabled={busy} onClick={save}>
        {busy ? 'Saving…' : 'Save lyrics & regenerate'}
      </button>
    </div>
  )
}
