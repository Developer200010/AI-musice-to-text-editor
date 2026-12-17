export type StageState = 'pending' | 'running' | 'done' | 'failed' | 'skipped'

export interface Job {
  status: 'idle' | 'queued' | 'running' | 'planned' | 'done' | 'failed' | 'cancelled'
  stage: string | null
  stages: Record<string, StageState>
  progress: number
  message: string
  error: string | null
  quality: string | null
  render?: boolean
  elapsed?: number | null
  started?: number
  eta?: number | null
}

export interface Design {
  framework: string
  layout: string
  font: string
  look: string
  motion: string
  decor: string
}

export interface Settings {
  quality: '720p' | '1080p'
  aspect: '16:9' | '9:16'
  style: string
  isolate_vocals: boolean
  design: Design
}

export interface StyleOption {
  key: string
  label: string
  swatch?: string[]
}

export interface Health {
  status: string
  ffmpeg: boolean
  max_upload_mb: number
  whisper_model: string
  vocal_isolation: boolean
  styles: StyleOption[]
}

export interface Project {
  settings: Settings
  lyrics: string
  id: string
  title: string
  original_filename: string
  file_size: number
  created: number
  media: { duration: number; sample_rate: number; channels: number; codec: string }
  output?: { width: number; height: number; fps: number; duration: number; size_bytes: number; encoder: string; aspect?: string }
  job: Job
  has_video: boolean
  transcript_summary: null | {
    overall_confidence: number
    low_confidence: boolean
    no_vocals: boolean
    segments: number
    edited: boolean
  }
}

export interface ProjectListItem {
  id: string
  title: string
  original_filename: string
  created: number
  status: Job['status']
  disk_bytes: number
}

export interface TranscriptSegment {
  start: number
  end: number
  text: string
  confidence: number
  low_confidence: boolean
}

export interface ScenePlan {
  seed?: number
  duration: number
  tempo: number
  beats: number[]
  energy: number[]
  curve_hz: number
  art_direction: { mood: string; keywords: string[]; style?: string; design?: Design }
  scenes: {
    id: string
    start: number
    end: number
    section: string
    mood: string
    background: string
    animation: string
    transition: string
    reason: string
    lines: { text: string }[]
  }[]
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(url, init)
  } catch {
    throw new Error('Cannot reach the local backend. Is it running on 127.0.0.1:8000?')
  }
  if (!res.ok) {
    let detail = res.statusText
    try {
      const body = await res.json()
      detail = typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail)
    } catch {
      /* non-JSON error */
    }
    throw new Error(detail || `Request failed (${res.status})`)
  }
  return (res.status === 204 ? undefined : await res.json()) as T
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

export const api = {
  health: () => request<Health>('/api/health'),
  list: () => request<ProjectListItem[]>('/api/projects'),
  get: (id: string) => request<Project>(`/api/projects/${id}`),
  remove: (id: string) => request<void>(`/api/projects/${id}`, { method: 'DELETE' }),
  generate: (id: string, opts: Partial<Settings> & { lyrics?: string; render?: boolean }) =>
    request<Job>(`/api/projects/${id}/generate`, json('POST', opts)),
  status: (id: string) => request<Job>(`/api/projects/${id}/status`),
  cancel: (id: string) => request<Job>(`/api/projects/${id}/cancel`, { method: 'POST' }),
  transcript: (id: string) => request<{ segments: TranscriptSegment[] }>(`/api/projects/${id}/transcript`),
  saveTranscript: (id: string, segments: string[]) =>
    request<Job>(`/api/projects/${id}/transcript`, json('PUT', { segments })),
  plan: (id: string) => request<ScenePlan>(`/api/projects/${id}/scene-plan`),
  upload: (file: File, onProgress: (f: number) => void) =>
    new Promise<Project>((resolve, reject) => {
      const xhr = new XMLHttpRequest()
      const form = new FormData()
      form.append('file', file)
      xhr.open('POST', '/api/projects')
      xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total)
      xhr.onload = () => {
        let body: { detail?: string } & Project
        try {
          body = JSON.parse(xhr.responseText)
        } catch {
          return reject(new Error(`Upload failed (${xhr.status})`))
        }
        if (xhr.status >= 200 && xhr.status < 300) resolve(body)
        else reject(new Error(body.detail || `Upload failed (${xhr.status})`))
      }
      xhr.onerror = () => reject(new Error('Cannot reach the local backend. Is it running on 127.0.0.1:8000?'))
      xhr.send(form)
    }),
}

export const fmtTime = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
export const fmtBytes = (b: number) =>
  b > 1e9 ? `${(b / 1e9).toFixed(2)} GB` : b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.round(b / 1e3)} KB`
