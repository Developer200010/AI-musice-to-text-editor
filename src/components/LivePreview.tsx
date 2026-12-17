import { useEffect, useRef, useState } from 'react'
import type { ScenePlan } from '../api'

interface Engine {
  renderAtTime: (t: number) => void
  dispose?: () => void
}

// The same engine module the MP4 renderer uses, served from /public (not bundled) so both stay identical.
// Absolute URL: stops Vite from rewriting it to "/engine.js?import", which it refuses for /public files.
// 3D engine (Three.js + GSAP); it falls back to the classic 2D engine by itself if WebGL is unavailable.
const ENGINE_URL = new URL('/engine3d.js', window.location.origin).href

export default function LivePreview({ plan, audioUrl, aspect }: { plan: ScenePlan; audioUrl: string; aspect: string }) {
  const portrait = aspect === '9:16'
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const audioRef = useRef<HTMLAudioElement>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let raf = 0
    let engine: Engine | null = null
    let cancelled = false
    const audio = audioRef.current!
    const draw = () => engine?.renderAtTime(audio.currentTime)
    const loop = () => {
      draw()
      if (!audio.paused) raf = requestAnimationFrame(loop)
    }
    const onPlay = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(loop)
    }
    import(/* @vite-ignore */ ENGINE_URL)
      .then(async (mod: { createEngine: (c: HTMLCanvasElement, p: ScenePlan) => Engine | Promise<Engine> }) => {
        await document.fonts.ready
        if (cancelled) return
        engine = await mod.createEngine(canvasRef.current!, plan)
        if (cancelled) {
          engine.dispose?.()
          return
        }
        draw()
      })
      .catch((e) => setError(String(e)))
    audio.addEventListener('play', onPlay)
    audio.addEventListener('seeked', draw)
    audio.addEventListener('pause', draw)
    return () => {
      cancelled = true
      engine?.dispose?.()
      cancelAnimationFrame(raf)
      audio.removeEventListener('play', onPlay)
      audio.removeEventListener('seeked', draw)
      audio.removeEventListener('pause', draw)
    }
  }, [plan, portrait])

  return (
    <div className="live-preview">
      <canvas
        ref={canvasRef}
        width={portrait ? 720 : 1280}
        height={portrait ? 1280 : 720}
        className={`stage ${portrait ? 'portrait' : ''}`}
      />
      <audio ref={audioRef} src={audioUrl} controls preload="auto" />
      {error && <p className="error">Preview engine failed to load: {error}</p>}
    </div>
  )
}
