import { useEffect, useRef } from 'react'
import { fmtTime, type ScenePlan } from '../api'

// Hidden-by-default debug view: energy curve, beats, sections and why each scene was chosen.
export default function Diagnostics({ plan }: { plan: ScenePlan }) {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const c = ref.current!
    const ctx = c.getContext('2d')!
    const { width: W, height: H } = c
    const x = (t: number) => (t / plan.duration) * W
    ctx.clearRect(0, 0, W, H)
    plan.scenes.forEach((s, i) => {
      ctx.fillStyle = i % 2 ? 'rgba(255,255,255,0.04)' : 'rgba(255,255,255,0.08)'
      ctx.fillRect(x(s.start), 0, x(s.end) - x(s.start), H)
      ctx.fillStyle = '#aaa'
      ctx.font = '11px system-ui'
      ctx.fillText(s.section, x(s.start) + 4, 12)
    })
    ctx.strokeStyle = 'rgba(255,200,80,0.35)'
    ctx.beginPath()
    plan.beats.forEach((b) => {
      ctx.moveTo(x(b), H - 6)
      ctx.lineTo(x(b), H)
    })
    ctx.stroke()
    ctx.strokeStyle = '#7c5cff'
    ctx.lineWidth = 1.5
    ctx.beginPath()
    plan.energy.forEach((v, i) => {
      const px = x(i / plan.curve_hz)
      const py = H - 8 - v * (H - 26)
      if (i) ctx.lineTo(px, py)
      else ctx.moveTo(px, py)
    })
    ctx.stroke()
  }, [plan])

  return (
    <div className="diagnostics">
      <p className="muted">
        Tempo {plan.tempo.toFixed(1)} BPM · {plan.beats.length} beats · song mood <b>{plan.art_direction.mood}</b> ·
        keywords: {plan.art_direction.keywords.join(', ') || '—'}
      </p>
      <canvas ref={ref} width={900} height={110} className="energy" />
      <table>
        <thead>
          <tr>
            <th>Time</th>
            <th>Section</th>
            <th>Mood</th>
            <th>Background</th>
            <th>Animation</th>
            <th>Transition</th>
            <th>Lines</th>
            <th>Why</th>
          </tr>
        </thead>
        <tbody>
          {plan.scenes.map((s) => (
            <tr key={s.id}>
              <td>
                {fmtTime(s.start)}–{fmtTime(s.end)}
              </td>
              <td>{s.section}</td>
              <td>{s.mood}</td>
              <td>{s.background}</td>
              <td>{s.animation}</td>
              <td>{s.transition}</td>
              <td>{s.lines.length}</td>
              <td className="why">{s.reason}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
