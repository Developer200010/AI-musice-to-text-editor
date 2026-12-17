import type { Design } from '../api'

const FRAMEWORKS = [
  { key: 'auto', label: 'Auto', hint: 'Verse vs chorus contrast', icon: '✦' },
  { key: 'cinematic', label: 'Cinematic', hint: 'Centered atmosphere', icon: '◉' },
  { key: 'editorial', label: 'Editorial', hint: 'Magazine layout', icon: '▤' },
  { key: 'lowerThird', label: 'Lower third', hint: 'Caption-led', icon: '▂' },
  { key: 'fullBleed', label: 'Full bleed', hint: 'Type fills frame', icon: '▣' },
  { key: 'splitScreen', label: 'Split screen', hint: 'Two text zones', icon: '▥' },
  { key: 'kineticField', label: 'Kinetic field', hint: 'Words roam', icon: '✣' },
  { key: 'cards', label: 'Lyric cards', hint: 'Poster / card blocks', icon: '▧' },
]

// Bars drawn in a 40x26 box: [x, y, width]; tiny diagrams of each text layout.
const LAYOUTS: { key: string; label: string; bars?: number[][]; extra?: 'frame' | 'arc' }[] = [
  { key: 'auto', label: 'Auto' },
  { key: 'center', label: 'Center', bars: [[8, 9, 24], [12, 16, 16]] },
  { key: 'zigzag', label: 'Zig-zag', bars: [[3, 13, 8], [12, 8, 8], [21, 14, 8], [30, 9, 7]] },
  { key: 'diagonal', label: 'Diagonal', bars: [[3, 6, 17], [11, 12, 17], [19, 18, 17]] },
  { key: 'stagger', label: 'Stagger', bars: [[3, 8, 22], [15, 15, 22]] },
  { key: 'split', label: 'Split', bars: [[3, 7, 21], [16, 17, 21]] },
  { key: 'editorial', label: 'Editorial', bars: [[3, 6, 24], [3, 12, 16], [3, 18, 20]] },
  { key: 'cascade', label: 'Cascade', bars: [[3, 5, 15], [12, 11, 15], [21, 17, 15]] },
  { key: 'topBottom', label: 'Top & bottom', bars: [[9, 4, 22], [9, 20, 22]] },
  { key: 'frame', label: 'Framed', bars: [[11, 12, 18]], extra: 'frame' },
  { key: 'arc', label: 'Arc', extra: 'arc' },
  { key: 'stack', label: 'Stack', bars: [[11, 3, 18], [8, 9, 24], [12, 15, 16], [9, 21, 22]] },
]
// One type system per song (main face + accent face for key words); fonts are bundled in public/fonts.
const FONTS = [
  { key: 'auto', label: 'Auto', sample: 'Aa', css: "'Inter Tight', sans-serif", hint: 'Chosen from the mood' },
  { key: 'display', label: 'Bold', sample: 'AA', css: "'Syne', sans-serif", hint: 'Syne / Anton' },
  { key: 'condensed', label: 'Condensed', sample: 'AA', css: "'Bebas Neue', sans-serif", hint: 'Bebas Neue / Anton' },
  { key: 'serif', label: 'Elegant', sample: 'Aa', css: "'Fraunces', serif", hint: 'Fraunces / Playfair' },
  { key: 'script', label: 'Handwritten', sample: 'Aa', css: "'Caveat', cursive", hint: 'Caveat' },
  { key: 'clean', label: 'Clean', sample: 'Aa', css: "'Inter Tight', sans-serif", hint: 'Inter Tight / Space Grotesk' },
]
const LOOKS = [
  { key: 'auto', label: 'Auto', bg: 'conic-gradient(#f08a4b, #b8336a, #3a0ca3, #1b6f78, #f08a4b)' },
  { key: 'clean', label: 'Clean', bg: 'linear-gradient(135deg, #ffffff, #9aa4b2)' },
  { key: 'film', label: 'Film', bg: 'linear-gradient(135deg, #f3d9a4, #7a4b2a 70%, #2b1a10)' },
  { key: 'retro', label: 'Retro VHS', bg: 'repeating-linear-gradient(0deg, #ff2bd6 0 3px, #00f0ff 3px 6px)' },
  { key: 'glow', label: 'Dreamy glow', bg: 'radial-gradient(circle, #fff 0, #ff8fab 35%, #5b4b8a 75%)' },
  { key: 'noir', label: 'Noir', bg: 'linear-gradient(135deg, #f2f2f2, #111 75%)' },
]
const MOTION = [
  ['calm', 'Calm'],
  ['auto', 'Auto'],
  ['dynamic', 'Dynamic'],
]
const DECOR = [
  ['none', 'None'],
  ['auto', 'Auto'],
  ['rich', 'Rich'],
]

function LayoutIcon({ bars, extra }: { bars?: number[][]; extra?: string }) {
  return (
    <svg viewBox="0 0 40 26" className="layout-icon" aria-hidden>
      {extra === 'frame' && <rect x="6" y="6" width="28" height="14" fill="none" stroke="currentColor" strokeWidth="1.2" opacity=".7" />}
      {extra === 'arc' && <path d="M5 18 Q20 2 35 18" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />}
      {bars?.map(([x, y, w], i) => <rect key={i} x={x} y={y} width={w} height="3" rx="1.5" fill="currentColor" />)}
      {!bars && !extra && <text x="20" y="18" textAnchor="middle" fontSize="14" fill="currentColor">✦</text>}
    </svg>
  )
}

export default function DesignPanel({ design, disabled, onChange }: { design: Design; disabled: boolean; onChange: (d: Design) => void }) {
  const set = (k: keyof Design, v: string) => onChange({ ...design, [k]: v })
  return (
    <div className="design">
      <div className="design-group framework-group">
        <span className="design-title">Composition framework</span>
        <div className="frameworks">
          {FRAMEWORKS.map((f) => (
            <button key={f.key} className={`framework ${design.framework === f.key ? 'on' : ''}`} disabled={disabled} onClick={() => set('framework', f.key)}>
              <span className="framework-icon">{f.icon}</span>
              <span><b>{f.label}</b><small>{f.hint}</small></span>
            </button>
          ))}
        </div>
        <p className="muted small">Framework changes the spatial structure of the video, not just its font or color.</p>
      </div>
      <div className="design-group">
        <span className="design-title">Text layout</span>
        <div className="tiles">
          {LAYOUTS.map((l) => (
            <button key={l.key} className={`tile ${design.layout === l.key ? 'on' : ''}`} disabled={disabled} onClick={() => set('layout', l.key)} title={l.label}>
              <LayoutIcon bars={l.bars} extra={l.extra} />
              <span>{l.label}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="design-group">
        <span className="design-title">Font</span>
        <div className="tiles">
          {FONTS.map((f) => (
            <button key={f.key} className={`tile ${design.font === f.key ? 'on' : ''}`} disabled={disabled} onClick={() => set('font', f.key)} title={f.hint}>
              <span className="font-sample" style={{ fontFamily: f.css }}>
                {f.sample}
              </span>
              <span>{f.label}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="design-group">
        <span className="design-title">Cinematic look</span>
        <div className="tiles">
          {LOOKS.map((l) => (
            <button key={l.key} className={`tile ${design.look === l.key ? 'on' : ''}`} disabled={disabled} onClick={() => set('look', l.key)}>
              <span className="look-swatch" style={{ background: l.bg }} />
              <span>{l.label}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="design-row">
        <div className="design-group">
          <span className="design-title">Motion</span>
          <div className="pills">
            {MOTION.map(([k, label]) => (
              <button key={k} className={design.motion === k ? 'on' : ''} disabled={disabled} onClick={() => set('motion', k)}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="design-group">
          <span className="design-title">Design elements</span>
          <div className="pills">
            {DECOR.map(([k, label]) => (
              <button key={k} className={design.decor === k ? 'on' : ''} disabled={disabled} onClick={() => set('decor', k)}>
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>
      <p className="muted small">Changes show instantly in the Live preview. Press Generate to apply them to the MP4.</p>
    </div>
  )
}
