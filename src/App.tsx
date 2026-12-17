import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, fmtBytes, fmtTime, type Design, type Health, type Project, type ProjectListItem, type ScenePlan } from './api'
import Diagnostics from './components/Diagnostics'
import GenerateOptions from './components/GenerateOptions'
import LivePreview from './components/LivePreview'
import TranscriptReview from './components/TranscriptReview'

const STAGES: [string, string][] = [
  ['inspect', 'Inspect audio'],
  ['transcribe', 'Transcribe lyrics'],
  ['analyze', 'Analyze music'],
  ['plan', 'Plan scenes'],
  ['render', 'Render & export MP4'],
]
const ACCEPT = '.mp3,.wav,.m4a,.aac,.flac,.ogg,audio/*'
const LS_KEY = 'cadence.projectId'

export default function App() {
  const [health, setHealth] = useState<{ ok: boolean; data?: Health; msg?: string } | null>(null)
  const [project, setProject] = useState<Project | null>(null)
  const [projects, setProjects] = useState<ProjectListItem[]>([])
  const [plan, setPlan] = useState<ScenePlan | null>(null)
  const [upload, setUpload] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [view, setView] = useState<'video' | 'live'>('video')
  const [review, setReview] = useState(false)
  const [drag, setDrag] = useState(false)
  // Design choices being tried in the UI (applied to the live preview immediately, saved on Generate)
  const [designDraft, setDesignDraft] = useState<{ pid: string; design: Design } | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  const refreshList = useCallback(() => api.list().then(setProjects).catch(() => {}), [])

  const openProject = useCallback(async (id: string) => {
    try {
      const p = await api.get(id)
      setProject(p)
      setPlan(null)
      setReview(false)
      localStorage.setItem(LS_KEY, id)
    } catch {
      localStorage.removeItem(LS_KEY)
    }
  }, [])

  useEffect(() => {
    api
      .health()
      .then((h) => setHealth({ ok: true, data: h }))
      .catch((e) => setHealth({ ok: false, msg: e.message }))
    refreshList()
    const saved = localStorage.getItem(LS_KEY)
    if (saved)
      api
        .get(saved)
        .then(setProject)
        .catch(() => localStorage.removeItem(LS_KEY))
  }, [refreshList])

  // Poll job status while work is in progress (state is persisted server-side, so refresh is safe)
  const status = project?.job.status
  const pid = project?.id
  useEffect(() => {
    if (!pid || (status !== 'queued' && status !== 'running')) return
    const timer = setInterval(async () => {
      try {
        const job = await api.status(pid)
        if (job.status === 'queued' || job.status === 'running') {
          setProject((p) => (p && p.id === pid ? { ...p, job } : p))
        } else {
          setProject(await api.get(pid))
          refreshList()
        }
      } catch {
        /* transient; keep polling */
      }
    }, 1000)
    return () => clearInterval(timer)
  }, [pid, status, refreshList])

  // Load scene plan once the planning stage has finished (enables live preview + diagnostics)
  const planReady = project?.job.stages.plan === 'done'
  useEffect(() => {
    if (pid && planReady && !plan) api.plan(pid).then(setPlan).catch(() => {})
  }, [pid, planReady, plan])

  const handleFile = async (file?: File) => {
    if (!file) return
    setError(null)
    setUpload(0)
    try {
      const p = await api.upload(file, setUpload)
      setProject(p)
      setPlan(null)
      localStorage.setItem(LS_KEY, p.id)
      refreshList()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setUpload(null)
    }
  }

  const run = async (fn: () => Promise<unknown>) => {
    setError(null)
    try {
      await fn()
      if (project) setProject(await api.get(project.id))
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const deleteProject = async (id: string) => {
    if (!confirm('Delete this project and all its files?')) return
    await run(() => api.remove(id))
    if (project?.id === id) {
      setProject(null)
      setPlan(null)
      localStorage.removeItem(LS_KEY)
    }
    refreshList()
  }

  const job = project?.job
  // keyed by value, so status polling (new project objects) doesn't rebuild the preview engine
  const designKey = JSON.stringify(designDraft?.pid === project?.id ? designDraft?.design : project?.settings.design ?? null)
  const previewPlan = useMemo(
    () => (plan ? { ...plan, art_direction: { ...plan.art_direction, design: JSON.parse(designKey) ?? undefined } } : null),
    [plan, designKey],
  )
  const busy = job?.status === 'queued' || job?.status === 'running'
  const ts = project?.transcript_summary

  // Live clock for elapsed time / ETA while a job runs
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!busy) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [busy])
  const elapsed = busy && job?.started ? Math.max(0, now / 1000 - job.started) : job?.elapsed ?? null
  const eta = busy && job?.eta ? job.eta : null

  // Show progress in the browser tab so the user can switch away
  useEffect(() => {
    const base = 'Cadence — Local AI Lyric Video Generator'
    document.title = busy && job ? `(${Math.round(job.progress * 100)}%) ${base}` : job?.status === 'done' ? `✓ Video ready — ${base}` : job?.status === 'planned' ? `✓ Plan ready — ${base}` : base
  }, [busy, job])

  return (
    <div className="app">
      <header className="header">
        <div className="brand">
          <span className="mark">◆</span> Cadence
          <small>Local AI lyric video generator</small>
        </div>
        <span className={`pill ${health?.ok ? (health.data?.ffmpeg ? 'ok' : 'warn') : 'bad'}`}>
          {!health ? 'Connecting…' : !health.ok ? 'Backend offline' : health.data?.ffmpeg ? 'Local engine ready' : 'FFmpeg missing'}
        </span>
      </header>

      <main className="main">
        {health && !health.ok && <div className="notice bad">{health.msg} See README for the start command.</div>}
        {error && <div className="notice bad">{error}</div>}

        {!project && (
          <>
            <section
              className={`dropzone ${drag ? 'drag' : ''}`}
              onDragOver={(e) => {
                e.preventDefault()
                setDrag(true)
              }}
              onDragLeave={() => setDrag(false)}
              onDrop={(e) => {
                e.preventDefault()
                setDrag(false)
                handleFile(e.dataTransfer.files[0])
              }}
              onClick={() => upload === null && fileInput.current?.click()}
            >
              <input ref={fileInput} type="file" accept={ACCEPT} hidden onChange={(e) => handleFile(e.target.files?.[0])} />
              <div className="drop-icon">♪</div>
              {upload === null ? (
                <>
                  <h2>Drop a song here</h2>
                  <p className="muted">or click to browse · MP3, WAV, M4A, AAC, FLAC, OGG</p>
                  <p className="muted small">Everything stays on this computer. No lyrics or editing needed.</p>
                </>
              ) : (
                <>
                  <h2>Uploading… {Math.round(upload * 100)}%</h2>
                  <div className="bar">
                    <div style={{ width: `${upload * 100}%` }} />
                  </div>
                </>
              )}
            </section>

            {projects.length > 0 && (
              <section className="card">
                <h3>Recent projects</h3>
                <ul className="projects">
                  {projects.map((p) => (
                    <li key={p.id}>
                      <button className="link" onClick={() => openProject(p.id)}>
                        {p.title}
                      </button>
                      <span className="muted small">
                        {p.status} · {fmtBytes(p.disk_bytes)}
                      </span>
                      <button className="btn ghost small" onClick={() => deleteProject(p.id)}>
                        Delete
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}

        {project && job && (
          <>
            <section className="card project">
              <div className="project-head">
                <div>
                  <h2>{project.title}</h2>
                  <p className="muted small">
                    {project.original_filename} · {fmtTime(project.media.duration)} · {project.media.sample_rate} Hz ·{' '}
                    {project.media.channels === 1 ? 'mono' : `${project.media.channels} ch`} · {fmtBytes(project.file_size)}
                  </p>
                </div>
                <div className="actions">
                  <button
                    className="btn ghost"
                    onClick={() => {
                      setProject(null)
                      setPlan(null)
                      localStorage.removeItem(LS_KEY)
                      refreshList()
                    }}
                  >
                    New song
                  </button>
                  <button className="btn ghost danger" onClick={() => deleteProject(project.id)} disabled={busy}>
                    Delete project
                  </button>
                </div>
              </div>
              {!plan && <audio src={`/api/projects/${project.id}/audio`} controls className="player" />}

              <GenerateOptions
                key={project.id}
                project={project}
                health={health?.data ?? null}
                busy={busy}
                onCancel={() => run(() => api.cancel(project.id))}
                onDesignChange={(d) => setDesignDraft({ pid: project.id, design: d })}
                onGenerate={(opts) => {
                  setPlan(null) // style or lyrics may change the scene plan; reload it when ready
                  run(() => api.generate(project.id, opts))
                }}
              />
            </section>

            {job.status !== 'idle' && (
              <section className="card">
                <div className="progress-head">
                  <b>{job.message}</b>
                  <span className="muted">{Math.round(job.progress * 100)}%</span>
                </div>
                <div className={`bar ${job.status} ${busy ? 'live' : ''}`}>
                  <div style={{ width: `${job.progress * 100}%` }} />
                </div>
                <ol className="stages">
                  {STAGES.map(([key, label]) => (
                    <li key={key} className={job.stages[key]}>
                      {label}
                    </li>
                  ))}
                </ol>
                {elapsed !== null && (
                  <p className="muted small timing">
                    {busy ? 'Elapsed' : job.status === 'done' ? 'Generated in' : job.status === 'planned' ? 'Planned in' : 'Ran for'} {fmtTime(elapsed)}
                    {eta !== null && ` · about ${fmtTime(eta)} left in this step`}
                  </p>
                )}
                {job.status === 'planned' && (
                  <p className="muted small">
                    Watch the <b>Live preview</b> below and adjust the design if you like. When you're happy, click{' '}
                    <b>Generate Video</b> above to render the MP4.
                  </p>
                )}
                {busy && (
                  <p className="muted small">
                    {job.stage === 'transcribe'
                      ? 'Listening to the vocals on your CPU. This is usually the longest step.'
                      : job.stage === 'render'
                        ? 'Live preview is available below while the MP4 renders.'
                        : 'Working locally. You can switch tabs; progress is saved.'}
                  </p>
                )}
              </section>
            )}

            {ts && (ts.low_confidence || ts.no_vocals) && !busy && (
              <div className="notice warn">
                {ts.no_vocals
                  ? 'No clear vocals were detected, so the video is instrumental (no lyrics were invented).'
                  : `Lyric recognition confidence is low (${Math.round(ts.overall_confidence * 100)}%). Some words may be wrong.`}{' '}
                {!ts.no_vocals && (
                  <button className="link" onClick={() => setReview(!review)}>
                    {review ? 'Hide' : 'Review lyrics (optional)'}
                  </button>
                )}
              </div>
            )}
            {review && (
              <section className="card">
                <TranscriptReview
                  projectId={project.id}
                  onSaved={() => {
                    setReview(false)
                    setPlan(null)
                    openProject(project.id)
                  }}
                />
              </section>
            )}

            {(project.has_video || plan) && (
              <section className="card">
                <div className="tabs">
                  <button className={view === 'video' ? 'on' : ''} onClick={() => setView('video')} disabled={!project.has_video}>
                    Final MP4
                  </button>
                  <button className={view === 'live' ? 'on' : ''} onClick={() => setView('live')} disabled={!plan}>
                    Live preview
                  </button>
                  {project.has_video && (
                    <a className="btn primary download" href={`/api/projects/${project.id}/download`}>
                      Download MP4
                    </a>
                  )}
                </div>
                {view === 'video' && project.has_video ? (
                  <>
                    <video
                      key={job.status}
                      className={`stage ${project.output?.aspect === '9:16' ? 'portrait' : ''}`}
                      src={`/api/projects/${project.id}/preview?v=${project.output?.size_bytes ?? 0}`}
                      controls
                    />
                    {project.output && (
                      <p className="muted small">
                        {project.output.width}×{project.output.height} · {project.output.fps} fps · {fmtTime(project.output.duration)} ·{' '}
                        {fmtBytes(project.output.size_bytes)} · {project.output.encoder}
                      </p>
                    )}
                  </>
                ) : plan ? (
                  <LivePreview plan={previewPlan ?? plan} audioUrl={`/api/projects/${project.id}/audio`} aspect={project.settings.aspect} />
                ) : (
                  <p className="muted">The live preview appears once scene planning finishes.</p>
                )}
              </section>
            )}

            {plan && (
              <details className="card">
                <summary>Advanced diagnostics</summary>
                <Diagnostics plan={plan} />
              </details>
            )}
          </>
        )}
      </main>

      <footer className="footer">
        <a href="https://digitalheroesco.com/" target="_blank" rel="noopener noreferrer" className="dh">
          <span>Made with ❤️ by</span>
          <img src="/brand/dh-logo-dark.webp" alt="Digital Heroes" width="96" height="36" />
          <span className="dh-name">Digital Heroes</span>
        </a>
      </footer>
    </div>
  )
}
