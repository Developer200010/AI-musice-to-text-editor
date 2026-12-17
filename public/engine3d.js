// Cinematic 3D lyric engine: Three.js worlds + GSAP-choreographed kinetic typography.
// Deterministic: renderAtTime(t) is a pure function of t. GSAP timelines are paused and *seeked*, never played,
// so preview (real GPU) and MP4 export (headless, CPU WebGL) produce the same frames.
// Falls back to the classic 2D engine when WebGL is unavailable.
import * as THREE from './vendor/three/three.module.js'
import { gsap } from './vendor/gsap/gsap-core.js'

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x))
const hash = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x) }
const smooth = (x) => { x = clamp(x); return x * x * (3 - 2 * x) }
function mulberry32(a) {
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
}
const norm = (w) => w.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '').replace(/^'+|'+$/g, '')
const luminance = (hex) => { const c = new THREE.Color(hex); return 0.299 * c.r + 0.587 * c.g + 0.114 * c.b }
function lastIndexLE(arr, t, key) {
  let lo = 0, hi = arr.length - 1, ans = -1
  while (lo <= hi) { const m = (lo + hi) >> 1; const v = key ? arr[m][key] : arr[m]; if (v <= t) { ans = m; lo = m + 1 } else hi = m - 1 }
  return ans
}

// ------------------------------------------------------------------ bundled fonts (OFL, see public/fonts/README.md)
// Loaded from next to this module, so the live preview (Vite) and the MP4 renderer (FastAPI) use identical files.
const FONT_FILES = [
  ['Bebas Neue', 'BebasNeue-Regular.ttf', '400', 'normal'], ['Anton', 'Anton-Regular.ttf', '400', 'normal'],
  ['Syne', 'Syne.ttf', '400 800', 'normal'], ['Space Grotesk', 'SpaceGrotesk.ttf', '300 700', 'normal'],
  ['Inter Tight', 'InterTight.ttf', '100 900', 'normal'], ['Inter Tight', 'InterTight-Italic.ttf', '100 900', 'italic'],
  ['Fraunces', 'Fraunces.ttf', '100 900', 'normal'], ['Fraunces', 'Fraunces-Italic.ttf', '100 900', 'italic'],
  ['Playfair Display', 'PlayfairDisplay.ttf', '400 900', 'normal'], ['Playfair Display', 'PlayfairDisplay-Italic.ttf', '400 900', 'italic'],
  ['Instrument Serif', 'InstrumentSerif-Regular.ttf', '400', 'normal'], ['Instrument Serif', 'InstrumentSerif-Italic.ttf', '400', 'italic'],
  ['Caveat', 'Caveat.ttf', '400 700', 'normal'],
]
let fontsLoaded = null
function loadFonts() {
  fontsLoaded ??= Promise.all(FONT_FILES.map(([family, file, weight, style]) =>
    new FontFace(family, `url(${new URL('./fonts/' + file, import.meta.url).href})`, { weight, style })
      .load().then((f) => document.fonts.add(f)).catch(() => {}))) // a missing font falls back to system faces
  return fontsLoaded
}

// Type systems: ONE pair per song (main face + accent face for key words). Chosen from the Font setting, the
// style, or the song's mood. Keys match the Design panel's font options.
const TYPE = {
  display: [{ main: { f: 'Syne', w: 800, upper: true, track: 0.01 }, accent: { f: 'Instrument Serif', w: 400, italic: true } },
    { main: { f: 'Anton', w: 400, upper: true, track: 0.02 }, accent: { f: 'Playfair Display', w: 600, italic: true } }],
  condensed: [{ main: { f: 'Bebas Neue', w: 400, upper: true, track: 0.05 }, accent: { f: 'Fraunces', w: 500, italic: true } },
    { main: { f: 'Anton', w: 400, upper: true, track: 0.03 }, accent: { f: 'Instrument Serif', w: 400, italic: true } }],
  serif: [{ main: { f: 'Fraunces', w: 350 }, accent: { f: 'Fraunces', w: 600, italic: true } },
    { main: { f: 'Playfair Display', w: 500 }, accent: { f: 'Playfair Display', w: 500, italic: true } },
    { main: { f: 'Instrument Serif', w: 400 }, accent: { f: 'Instrument Serif', w: 400, italic: true } }],
  script: [{ main: { f: 'Caveat', w: 600 }, accent: { f: 'Instrument Serif', w: 400, italic: true } }],
  clean: [{ main: { f: 'Inter Tight', w: 600, track: -0.015 }, accent: { f: 'Instrument Serif', w: 400, italic: true } },
    { main: { f: 'Space Grotesk', w: 500, track: -0.01 }, accent: { f: 'Fraunces', w: 400, italic: true } }],
}
const MOOD_TYPE = { energetic: ['condensed', 'display'], tense: ['condensed', 'display'], sad: ['serif', 'clean'],
  romantic: ['serif', 'script'], hopeful: ['clean', 'display'], calm: ['serif', 'clean'] }
const STYLE_TYPE = { retro: 'display', dark: 'condensed', dreamy: 'serif', minimal: 'clean', energetic: 'condensed' }
// Motion vocabularies: a section uses ONE pair of moves, alternating A/B, so the video has a recognisable rhythm.
const CALM_SETS = [['rise', 'drift'], ['unfold', 'rise'], ['depth', 'drift'], ['flip', 'rise'], ['rise', 'converge']]
const HYPE_SETS = [['stamp', 'slam'], ['sides', 'fromLeft'], ['pop', 'stamp'], ['scatter', 'converge'], ['zigzagIn', 'sides'], ['slam', 'depth']]
const TPX = 220 // text texture resolution (px per em): high enough to stay crisp when words scale up
const role = (sc) => (sc.section === 'chorus' || sc.section === 'hook' ? 'chorus' : sc.section === 'bridge' ? 'bridge' : 'verse')
// effects budget: verses stay quiet so choruses can hit
const LEVEL = { verse: 0.35, bridge: 0.6, chorus: 1 }

// plan background -> candidate 3D worlds (variant picked per scene, so the same family still looks different)
const WORLD = { starfield: ['space', 'hyperspace'], bokeh: ['lights', 'space'], grid: ['synth', 'tunnel'], city: ['synth'],
  geometric: ['shapes', 'crystals'], waves: ['terrain'], ocean: ['terrain', 'lights'], aurora: ['aurora'], rays: ['aurora', 'tunnel'],
  rain: ['rain'], embers: ['embers', 'lights'] }
const CAMERA_MOVES = ['dolly', 'orbit', 'crane', 'drift', 'dutch', 'push']
const TEXT_D = 10 // text plane distance in front of the camera
const BASE_FOV = 55

export async function createEngine(canvas, plan) {
  let renderer
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true, powerPreference: 'low-power' })
  } catch {
    const classic = await import('./engine.js') // no WebGL: classic 2D engine
    return classic.createEngine(canvas, plan)
  }
  renderer.setPixelRatio(1)
  renderer.autoClear = false
  await loadFonts()
  const seed = plan.seed || 1
  const scenes = plan.scenes.map((s) => ({ ...s })) // copies: the song-wide palette is applied below
  const maxAniso = renderer.capabilities.getMaxAnisotropy()
  const beats = plan.beats || []

  // ------------------------------------------------------------------ shared textures
  const texCache = new Map()
  const canvasTex = (key, w, h, draw) => {
    if (texCache.has(key)) return texCache.get(key)
    const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h)
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; texCache.set(key, t); return t
  }
  const dotTex = (color) => canvasTex('dot' + color, 64, 64, (x) => {
    const g = x.createRadialGradient(32, 32, 0, 32, 32, 32)
    g.addColorStop(0, color); g.addColorStop(0.25, color); g.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = g; x.fillRect(0, 0, 64, 64)
  })
  const glowTex = (color) => canvasTex('glow' + color, 256, 256, (x) => {
    const c = new THREE.Color(color), rgb = `${(c.r * 255) | 0},${(c.g * 255) | 0},${(c.b * 255) | 0}`
    const g = x.createRadialGradient(128, 128, 0, 128, 128, 128)
    g.addColorStop(0, `rgba(${rgb},1)`); g.addColorStop(0.4, `rgba(${rgb},0.35)`); g.addColorStop(1, `rgba(${rgb},0)`)
    x.fillStyle = g; x.fillRect(0, 0, 256, 256)
  })
  const skyTex = (a, b) => canvasTex('sky' + a + b, 4, 512, (x, w, h) => {
    const g = x.createLinearGradient(0, 0, 0, h); g.addColorStop(0, a); g.addColorStop(1, b); x.fillStyle = g; x.fillRect(0, 0, w, h)
  })
  const ribbonTex = (color) => canvasTex('ribbon' + color, 4, 256, (x, w, h) => {
    const c = new THREE.Color(color), rgb = `${(c.r * 255) | 0},${(c.g * 255) | 0},${(c.b * 255) | 0}`
    const g = x.createLinearGradient(0, 0, 0, h)
    g.addColorStop(0, `rgba(${rgb},0)`); g.addColorStop(0.55, `rgba(${rgb},0.55)`); g.addColorStop(0.8, `rgba(${rgb},0.9)`); g.addColorStop(1, `rgba(${rgb},0)`)
    x.fillStyle = g; x.fillRect(0, 0, w, h)
  })

  // ------------------------------------------------------------------ 3D worlds (one per scene, built lazily)
  const additive = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }
  function pointsCloud(n, fill, color2, size, R) {
    const pos = new Float32Array(n * 3), col = new Float32Array(n * 3)
    const c1 = new THREE.Color(color2[0]), c2 = new THREE.Color(color2[1]), c3 = new THREE.Color('#ffffff')
    for (let i = 0; i < n; i++) {
      fill(pos, i, R)
      const c = [c1, c2, c3][Math.floor(R() * 3)]; col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b
    }
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.BufferAttribute(col, 3))
    return new THREE.Points(geo, new THREE.PointsMaterial({ size, map: dotTex('#ffffff'), vertexColors: true, sizeAttenuation: true, ...additive }))
  }

  const BUILD = {
    space(sc, R) {
      const g = new THREE.Group(), field = new THREE.Group()
      for (let k = 0; k < 2; k++) {
        const p = pointsCloud(2200, (a, i) => { a[i * 3] = (R() - 0.5) * 140; a[i * 3 + 1] = (R() - 0.5) * 90; a[i * 3 + 2] = -R() * 300 },
          [sc.palette.accent, sc.palette.glow], 0.45, R)
        p.position.z = -300 * k; field.add(p)
      }
      g.add(field)
      for (let i = 0; i < 6; i++) {
        const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex(i % 2 ? sc.palette.accent : sc.palette.glow), opacity: 0.22, ...additive }))
        s.position.set((R() - 0.5) * 160, (R() - 0.5) * 70, -150 - R() * 120); s.scale.setScalar(90 + R() * 60); g.add(s)
      }
      return { group: g, fog: [40, 320], update(lt, e, pulse) {
        field.position.z = (lt * (10 + e * 30)) % 300
        field.children.forEach((p) => { p.material.size = 0.45 * (1 + pulse * 0.8) })
      } }
    },
    synth(sc, R) {
      const g = new THREE.Group()
      const grid = new THREE.GridHelper(600, 120, sc.palette.glow, sc.palette.glow)
      grid.material.transparent = true; grid.material.opacity = 0.55; grid.position.y = -5; g.add(grid)
      const sun = new THREE.Mesh(new THREE.PlaneGeometry(90, 90), new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, fog: false,
        map: canvasTex('sun' + sc.palette.accent + sc.palette.glow, 256, 256, (x) => {
          const gr = x.createLinearGradient(0, 0, 0, 256); gr.addColorStop(0, sc.palette.accent); gr.addColorStop(1, sc.palette.glow)
          x.fillStyle = gr; x.beginPath(); x.arc(128, 128, 120, 0, Math.PI * 2); x.fill()
          for (let i = 0; i < 7; i++) x.clearRect(0, 150 + i * 15, 256, 3 + i * 1.6)
        }) }))
      sun.position.set(0, 14, -260); g.add(sun)
      const city = new THREE.Group()
      const box = new THREE.BoxGeometry(1, 1, 1)
      const dark = new THREE.InstancedMesh(box, new THREE.MeshBasicMaterial({ color: new THREE.Color(sc.palette.bg[0]).multiplyScalar(0.6) }), 140)
      const neon = new THREE.InstancedMesh(box, new THREE.MeshBasicMaterial({ color: sc.palette.accent, wireframe: true, transparent: true, opacity: 0.7 }), 140)
      const m = new THREE.Matrix4()
      for (let i = 0; i < 140; i++) {
        const side = i % 2 ? 1 : -1, w = 3 + R() * 6, h = 6 + R() * 38
        m.compose(new THREE.Vector3(side * (13 + R() * 45), -5 + h / 2, -R() * 300), new THREE.Quaternion(), new THREE.Vector3(w, h, w))
        dark.setMatrixAt(i, m); neon.setMatrixAt(i, m)
      }
      for (let k = 0; k < 2; k++) { const c = new THREE.Group(); c.add(dark.clone(), neon.clone()); c.position.z = -300 * k; city.add(c) }
      g.add(city)
      return { group: g, fog: [30, 260], update(lt, e, pulse) {
        const sp = 14 + e * 26; grid.position.z = (lt * sp) % 5; city.position.z = (lt * sp) % 300
        sun.scale.setScalar(1 + pulse * 0.04); grid.material.opacity = 0.45 + 0.35 * pulse
      } }
    },
    shapes(sc, R) {
      const g = new THREE.Group(), items = []
      const geos = [new THREE.IcosahedronGeometry(1.6, 0), new THREE.OctahedronGeometry(1.7, 0), new THREE.TorusKnotGeometry(1.1, 0.32, 80, 10),
        new THREE.TorusGeometry(1.5, 0.38, 12, 36), new THREE.DodecahedronGeometry(1.5, 0)]
      for (let i = 0; i < 18; i++) {
        const geo = geos[i % geos.length], color = i % 2 ? sc.palette.accent : sc.palette.glow
        const o = new THREE.Group()
        o.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, wireframe: true, transparent: true, opacity: 0.85 })))
        o.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.1, depthWrite: false })))
        let x, y, z
        do { z = -14 - R() * 60; x = (R() - 0.5) * 1.8 * -z; y = (R() - 0.5) * 1.0 * -z }
        while (Math.abs(x / z) < 0.55 && Math.abs(y / z) < 0.28) // keep shapes out of the text area *on screen*
        o.position.set(x, y, z); o.userData = { sp: (R() - 0.5) * 1.2, ax: R() * 6, s: 0.8 + R() * 1.6, bob: R() * 6 }
        items.push(o); g.add(o)
      }
      return { group: g, fog: [15, 110], update(lt, e, pulse) {
        items.forEach((o, i) => {
          const u = o.userData; o.rotation.set(u.ax + lt * u.sp, u.ax * 0.5 + lt * u.sp * 0.7, 0)
          o.scale.setScalar(u.s * (1 + (i % 3 === 0 ? pulse * 0.35 : 0) + e * 0.15)); o.position.y += Math.sin(lt * 0.8 + u.bob) * 0.004
        })
        g.rotation.z = lt * 0.025
      } }
    },
    terrain(sc, R) {
      const g = new THREE.Group(), N = 90
      const geo = new THREE.PlaneGeometry(260, 260, N, N); geo.rotateX(-Math.PI / 2)
      const base = geo.attributes.position.array.slice()
      const wire = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: sc.palette.glow, wireframe: true, transparent: true, opacity: 0.55 }))
      const solid = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: new THREE.Color(sc.palette.bg[0]).multiplyScalar(0.7) }))
      solid.position.y = -0.08; g.add(solid, wire); g.position.y = -7
      const moon = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex(sc.palette.accent), opacity: 0.6, fog: false, ...additive }))
      moon.position.set(30, 30, -180); moon.scale.setScalar(70); g.add(moon)
      const ph = R() * 10
      return { group: g, fog: [20, 200], update(lt, e, pulse) {
        const p = geo.attributes.position.array, amp = 1.4 + e * 4 + pulse * 1.8, flow = lt * (2 + e * 3)
        for (let i = 0; i < p.length; i += 3) {
          const x = base[i], z = base[i + 2] - flow * 4
          p[i + 1] = Math.sin(x * 0.07 + ph) * Math.cos(z * 0.05) * amp + Math.sin(x * 0.19 + z * 0.13 + lt) * amp * 0.35
        }
        geo.attributes.position.needsUpdate = true
      } }
    },
    aurora(sc, R) {
      const g = new THREE.Group(), ribbons = []
      for (let k = 0; k < 5; k++) {
        const geo = new THREE.PlaneGeometry(220, 46, 110, 1)
        const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: ribbonTex(k % 2 ? sc.palette.accent : sc.palette.glow), side: THREE.DoubleSide, opacity: 0.55, fog: false, ...additive }))
        mesh.position.set(0, 34 + k * 6, -110 - k * 25); mesh.userData = { base: geo.attributes.position.array.slice(), k }
        ribbons.push(mesh); g.add(mesh)
      }
      g.add(pointsCloud(900, (a, i) => { a[i * 3] = (R() - 0.5) * 300; a[i * 3 + 1] = R() * 90 - 10; a[i * 3 + 2] = -60 - R() * 200 },
        [sc.palette.text, sc.palette.glow], 0.6, R))
      const rays = []
      for (let i = 0; i < 6; i++) {
        const cone = new THREE.Mesh(new THREE.ConeGeometry(9, 120, 24, 1, true), new THREE.MeshBasicMaterial({ color: sc.palette.glow, opacity: 0.05, side: THREE.DoubleSide, fog: false, ...additive }))
        cone.position.set((i - 2.5) * 22, 40, -110); cone.rotation.z = (i - 2.5) * 0.12; rays.push(cone); g.add(cone)
      }
      return { group: g, fog: [60, 400], update(lt, e, pulse) {
        ribbons.forEach((m) => {
          const p = m.geometry.attributes.position.array, b = m.userData.base, k = m.userData.k
          for (let i = 0; i < p.length; i += 3) {
            p[i + 2] = Math.sin(b[i] * 0.04 + lt * 0.45 + k) * 14 + Math.sin(b[i] * 0.11 - lt * 0.3) * 4
            p[i + 1] = b[i + 1] + Math.sin(b[i] * 0.05 + lt * 0.6 + k * 2) * 5
          }
          m.geometry.attributes.position.needsUpdate = true; m.material.opacity = 0.12 + 0.14 * e
        })
        rays.forEach((r, i) => { r.material.opacity = 0.015 + 0.03 * e + 0.03 * pulse * hash(i); r.rotation.z = (i - 2.5) * 0.12 + Math.sin(lt * 0.2 + i) * 0.05 })
      } }
    },
    rain(sc, R) {
      const g = new THREE.Group(), N = 1500
      const pos = new Float32Array(N * 6), seeds = []
      for (let i = 0; i < N; i++) seeds.push([(R() - 0.5) * 90, R() * 60, -4 - R() * 90, 0.6 + R()])
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
      g.add(new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: sc.palette.text, transparent: true, opacity: 0.45 })))
      for (let i = 0; i < 26; i++) {
        const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex(i % 2 ? sc.palette.accent : sc.palette.glow), opacity: 0.3, ...additive }))
        s.position.set((R() - 0.5) * 120, (R() - 0.5) * 30 - 6, -50 - R() * 80); s.scale.setScalar(4 + R() * 10); g.add(s)
      }
      return { group: g, fog: [10, 140], update(lt, e) {
        const speed = 28 + e * 20
        for (let i = 0; i < N; i++) {
          const [x, y0, z, v] = seeds[i], y = 30 - ((y0 + lt * speed * v) % 60), len = 1.1 * v
          pos.set([x, y, z, x - 0.15, y - len, z], i * 6)
        }
        geo.attributes.position.needsUpdate = true
      } }
    },
    embers(sc, R) {
      const g = new THREE.Group(), N = 1300, seeds = []
      const cloud = pointsCloud(N, (a, i) => { seeds.push([(R() - 0.5) * 80, R() * 40, -6 - R() * 70, 0.5 + R(), R() * 6]) },
        [sc.palette.accent, sc.palette.glow], 0.5, R)
      g.add(cloud)
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex(sc.palette.glow), opacity: 0.7, fog: false, ...additive }))
      glow.position.set(0, -26, -60); glow.scale.set(200, 60, 1); g.add(glow)
      return { group: g, fog: [20, 150], update(lt, e, pulse) {
        const p = cloud.geometry.attributes.position.array
        for (let i = 0; i < N; i++) {
          const [x, y0, z, v, ph] = seeds[i]
          p[i * 3] = x + Math.sin(lt * (0.6 + v) + ph) * 1.5; p[i * 3 + 1] = -14 + ((y0 + lt * (2.5 + v * 4) * (1 + e)) % 40); p[i * 3 + 2] = z
        }
        cloud.geometry.attributes.position.needsUpdate = true
        cloud.material.size = 0.5 * (1 + pulse * 0.7); glow.material.opacity = 0.45 + 0.4 * e
      } }
    },
  }

  Object.assign(BUILD, {
    hyperspace(sc, R) { // light-speed streaks rushing at the camera
      const g = new THREE.Group(), N = 900, seeds = [], pos = new Float32Array(N * 6), col = new Float32Array(N * 6)
      const cs = [new THREE.Color(sc.palette.accent), new THREE.Color(sc.palette.glow), new THREE.Color('#ffffff')]
      for (let i = 0; i < N; i++) {
        const a = R() * Math.PI * 2, r = 3 + R() * 40; seeds.push([Math.cos(a) * r, Math.sin(a) * r, R() * 300, 0.5 + R()])
        const c = cs[i % 3]; col.set([c.r, c.g, c.b, c.r * 0.2, c.g * 0.2, c.b * 0.2], i * 6)
      }
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.BufferAttribute(col, 3))
      g.add(new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ vertexColors: true, ...additive })))
      const core = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex(sc.palette.glow), opacity: 0.5, fog: false, ...additive }))
      core.position.set(0, 0, -250); core.scale.setScalar(120); g.add(core)
      return { group: g, fog: [60, 320], update(lt, e, pulse) {
        const sp = 40 + e * 90 + pulse * 60, len = 2 + e * 10 + pulse * 8
        for (let i = 0; i < N; i++) {
          const [x, y, z0, v] = seeds[i], z = -300 + ((z0 + lt * sp * v) % 300)
          pos.set([x, y, z, x, y, z - len * v], i * 6)
        }
        geo.attributes.position.needsUpdate = true; core.material.opacity = 0.3 + 0.4 * e
      } }
    },
    tunnel(sc, R) { // neon ring tunnel
      const g = new THREE.Group(), rings = [], N = 26, sides = [4, 6, 32][Math.floor(R() * 3)]
      for (let i = 0; i < N; i++) {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(9, 0.06, 4, sides), new THREE.MeshBasicMaterial({ color: i % 2 ? sc.palette.accent : sc.palette.glow, ...additive }))
        ring.userData.z0 = -i * 12; rings.push(ring); g.add(ring)
      }
      return { group: g, fog: [10, 300], update(lt, e, pulse) {
        const sp = 12 + e * 30
        rings.forEach((r, i) => {
          r.position.z = -N * 12 + ((r.userData.z0 + N * 12 + lt * sp) % (N * 12))
          r.rotation.z = lt * 0.3 + i * 0.12; r.scale.setScalar(1 + pulse * 0.12 * (i % 2)); r.position.x = Math.sin(r.position.z * 0.02 + lt * 0.5) * 3
        })
      } }
    },
    lights(sc, R) { // big soft out-of-focus lights drifting in depth (shallow depth-of-field look)
      const g = new THREE.Group(), items = []
      for (let i = 0; i < 70; i++) {
        const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex([sc.palette.accent, sc.palette.glow, sc.palette.text][i % 3]), opacity: 0.25, fog: false, ...additive }))
        s.userData = { x: (R() - 0.5) * 90, y: (R() - 0.5) * 50, z: -15 - R() * 90, s: 3 + R() * 12, ph: R() * 6, v: 0.3 + R() }
        items.push(s); g.add(s)
      }
      return { group: g, fog: [20, 200], update(lt, e, pulse) {
        items.forEach((s, i) => {
          const u = s.userData; s.position.set(u.x + Math.sin(lt * 0.2 * u.v + u.ph) * 6, u.y + Math.cos(lt * 0.17 * u.v + u.ph) * 4, u.z)
          s.scale.setScalar(u.s * (1 + (i % 4 === 0 ? pulse * 0.4 : 0))); s.material.opacity = (0.12 + 0.25 * e) * (0.6 + 0.4 * Math.sin(lt * u.v + u.ph))
        })
      } }
    },
    crystals(sc, R) { // floating crystal shards
      const g = new THREE.Group(), items = []
      const geos = [new THREE.ConeGeometry(0.8, 3.2, 4), new THREE.OctahedronGeometry(1.4, 0), new THREE.TetrahedronGeometry(1.6, 0)]
      for (let i = 0; i < 26; i++) {
        let x, y, z
        do { z = -12 - R() * 55; x = (R() - 0.5) * 1.8 * -z; y = (R() - 0.5) * 1.0 * -z } while (Math.abs(x / z) < 0.55 && Math.abs(y / z) < 0.28)
        const geo = geos[i % 3], c = i % 2 ? sc.palette.accent : sc.palette.glow, o = new THREE.Group()
        o.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.22, depthWrite: false, blending: THREE.AdditiveBlending })))
        o.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: c, transparent: true, opacity: 0.9 })))
        o.position.set(x, y, z); o.userData = { sp: (R() - 0.5) * 0.8, ax: R() * 6, s: 0.8 + R() * 1.8 }; items.push(o); g.add(o)
      }
      return { group: g, fog: [15, 100], update(lt, e, pulse) {
        items.forEach((o, i) => { const u = o.userData; o.rotation.set(u.ax + lt * u.sp, lt * u.sp * 1.3, u.ax); o.scale.setScalar(u.s * (1 + (i % 3 === 0 ? pulse * 0.3 : 0))) })
        g.rotation.y = Math.sin(lt * 0.1) * 0.2
      } }
    },
  })

  const scene3 = new THREE.Scene()
  const fog = new THREE.Fog('#000000', 10, 100); scene3.fog = fog
  const camera = new THREE.PerspectiveCamera(BASE_FOV, canvas.width / canvas.height, 0.1, 600)
  const textGroup = new THREE.Group(); textGroup.position.z = -TEXT_D; camera.add(textGroup); scene3.add(camera)
  // One world per section role (verse / chorus / bridge), taken from the first scene of that role. Consecutive scenes
  // of the same role share the world, so the video keeps a single visual identity instead of switching every scene.
  const roleWorld = {}
  scenes.forEach((s, i) => {
    const r = role(s)
    if (!roleWorld[r]) { const opts = WORLD[s.background] || ['space']; roleWorld[r] = opts[Math.floor(hash(i * 2.9 + seed) * opts.length)] }
  })
  const worlds = new Map()
  function worldFor(i) {
    const sc = scenes[i], r = role(sc)
    if (!worlds.has(r)) {
      const type = roleWorld[r] || roleWorld.verse || 'space'
      const w = (BUILD[type] || BUILD.space)(sc, mulberry32(seed + (r === 'verse' ? 1 : r === 'chorus' ? 2 : 3) * 7919))
      w.sky = skyTex(sc.palette.bg[0], sc.palette.bg[1]); w.fogColor = new THREE.Color(sc.palette.bg[1]).lerp(new THREE.Color(sc.palette.bg[0]), 0.4)
      worlds.set(r, w)
    }
    return worlds.get(r) // at most three worlds per song, so memory stays flat
  }
  function disposeTree(obj) {
    obj.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose() })
  }

  // ------------------------------------------------------------------ overlay (vignette, grain, flash, letterbox)
  const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const overlay = new THREE.Scene()
  let order = 0
  const quad = (mat) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat); m.renderOrder = ++order; overlay.add(m); return m }
  // ---- user design choices (from the Design panel; 'auto' = decided by the engine)
  const D = { framework: 'auto', layout: 'auto', font: 'auto', look: 'auto', motion: 'auto', decor: 'auto', ...((plan.art_direction || {}).design || {}) }
  const styleKey = (plan.art_direction || {}).style || 'auto', songMood = (plan.art_direction || {}).mood || 'hopeful'
  const autoLook = styleKey === 'retro' ? 'retro' : styleKey === 'dark' ? 'film' : styleKey === 'dreamy' ? 'glow' : styleKey === 'minimal' ? 'clean'
    : { romantic: 'glow', sad: 'film', calm: 'glow', tense: 'film', energetic: 'clean', hopeful: 'clean' }[songMood] || 'clean'
  const LOOK = D.look === 'auto' ? autoLook : D.look
  // cinematic grade presets: chromatic aberration, grain, vignette, saturation, contrast, tint, bloom, scanlines, lens warp
  const LOOKS = {
    clean: { ca: 0.0005, grain: 0.035, vig: 0.4, sat: 1.06, con: 1.06, tint: [1, 1, 1], tintAmt: 0, bloom: 0.35, scan: 0, warp: 0, dust: 0 },
    film: { ca: 0.0018, grain: 0.085, vig: 0.62, sat: 0.88, con: 1.14, tint: [1.08, 0.98, 0.86], tintAmt: 0.6, bloom: 0.3, scan: 0, warp: 0.02, dust: 1 },
    retro: { ca: 0.0055, grain: 0.09, vig: 0.5, sat: 1.25, con: 1.08, tint: [1.0, 0.92, 1.08], tintAmt: 0.4, bloom: 0.45, scan: 0.32, warp: 0.09, dust: 0 },
    glow: { ca: 0.0018, grain: 0.03, vig: 0.42, sat: 1.12, con: 0.96, tint: [1.04, 0.98, 1.06], tintAmt: 0.3, bloom: 1.0, scan: 0, warp: 0, dust: 0 },
    noir: { ca: 0.001, grain: 0.11, vig: 0.7, sat: 0.0, con: 1.3, tint: [1, 1, 1], tintAmt: 0, bloom: 0.35, scan: 0, warp: 0.02, dust: 1 },
  }
  const G = LOOKS[LOOK] || LOOKS.clean
  const MOTION = D.motion === 'calm' ? 0.55 : D.motion === 'dynamic' ? 1.45 : 1

  // Composition frameworks are intentionally structural: each one changes the text zone,
  // camera language and relationship between typography and the world behind it.
  const FRAMEWORKS = ['cinematic', 'editorial', 'lowerThird', 'fullBleed', 'splitScreen', 'kineticField', 'cards']

  // ------------------------------------------------------------------ song-level art direction
  // Every creative choice is made ONCE per song (per section role), never per line: one type system, one palette,
  // one motion vocabulary for verses and a contrasting one for the chorus. Repetition is what makes it feel designed.
  const DR = mulberry32(seed * 31 + 7)
  const choose = (list) => list[Math.floor(DR() * list.length) % list.length]
  const TS = choose(TYPE[TYPE[D.font] ? D.font : STYLE_TYPE[styleKey] || choose(MOOD_TYPE[songMood] || ['clean', 'serif'])])
  const portraitCanvas = canvas.height > canvas.width
  const DIR = {
    verse: { modes: choose(D.motion === 'dynamic' ? HYPE_SETS : CALM_SETS), exit: choose(['fade', 'fall', 'fade']),
      framework: choose(['cinematic', 'editorial', 'lowerThird']), layout: choose(['center', 'stagger', 'center', 'cascade']) },
    chorus: { modes: choose(D.motion === 'calm' ? CALM_SETS : HYPE_SETS), exit: choose(['forward', 'zoomPast', 'scatterOut']),
      framework: choose(['fullBleed', 'kineticField', 'cinematic']), layout: choose(['stack', 'center', 'stack']) },
    bridge: { modes: choose(CALM_SETS), exit: 'fade', framework: choose(['cards', 'splitScreen', 'cinematic']), layout: 'center' },
  }
  const kineticLayout = choose(['zigzag', 'diagonal', 'cascade', portraitCanvas ? 'cascade' : 'arc'])
  const songDecor = D.decor === 'none' ? null : D.decor === 'rich' ? choose(['ghost', 'bar', 'brackets']) : choose(['ghost', 'bar', null])
  const hierarchy = choose([true, false])
  // One palette for the whole song: the chorus palette (its identity), else the one covering the most time.
  {
    const weight = new Map()
    scenes.forEach((s) => { const k = JSON.stringify(s.palette); weight.set(k, (weight.get(k) || 0) + (s.end - s.start) * (role(s) === 'chorus' ? 3 : 1)) })
    const songPalette = JSON.parse([...weight].sort((a, b) => b[1] - a[1])[0][0])
    scenes.forEach((s) => { s.palette = songPalette })
  }
  const frameworkForScene = (si, sc) => {
    if (FRAMEWORKS.includes(D.framework)) return D.framework
    if (sc.section === 'intro' || sc.section === 'outro') return 'cinematic'
    return DIR[role(sc)].framework
  }

  // post-processing: scene -> render target -> one full-screen grading shader
  const rt = new THREE.WebGLRenderTarget(canvas.width, canvas.height, { samples: 4 })
  const postMat = new THREE.ShaderMaterial({
    uniforms: { tDiffuse: { value: rt.texture }, uRes: { value: new THREE.Vector2(canvas.width, canvas.height) }, uTime: { value: 0 },
      uCA: { value: 0 }, uGrain: { value: 0 }, uVig: { value: 0 }, uSat: { value: 1 }, uCon: { value: 1 }, uTint: { value: new THREE.Vector3(1, 1, 1) },
      uTintAmt: { value: 0 }, uBloom: { value: 0 }, uScan: { value: 0 }, uWarp: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `
      uniform sampler2D tDiffuse; uniform vec2 uRes; uniform float uTime, uCA, uGrain, uVig, uSat, uCon, uTintAmt, uBloom, uScan, uWarp; uniform vec3 uTint;
      varying vec2 vUv;
      void main() {
        vec2 c = vUv - 0.5; float r2 = dot(c, c);
        vec2 uv = 0.5 + c * (1.0 + uWarp * r2);                       // lens warp
        vec2 d = c * uCA * (1.0 + 2.0 * r2);
        vec3 col = vec3(texture2D(tDiffuse, uv + d).r, texture2D(tDiffuse, uv).g, texture2D(tDiffuse, uv - d).b); // chromatic aberration
        vec3 bl = vec3(0.0);                                            // bloom-lite: bright taps around the pixel
        for (int i = 0; i < 8; i++) { float a = float(i) * 0.785398; vec2 o = vec2(cos(a), sin(a)) * (6.0 / uRes) * (1.0 + float(i / 4));
          bl += max(texture2D(tDiffuse, uv + o).rgb - 0.55, 0.0); }
        col += bl * uBloom * 0.45;
        col = (col - 0.5) * uCon + 0.5;                                 // grade
        float l = dot(col, vec3(0.299, 0.587, 0.114)); col = mix(vec3(l), col, uSat); col = mix(col, col * uTint, uTintAmt);
        col *= 1.0 - uScan * (0.5 + 0.5 * sin(vUv.y * uRes.y * 1.5708));   // scanlines
        float n = fract(sin(dot(vUv * uRes + uTime * 61.0, vec2(12.9898, 78.233))) * 43758.5453); col += (n - 0.5) * uGrain; // grain
        col *= 1.0 - uVig * smoothstep(0.25, 0.9, length(c) * 1.35);   // vignette
        gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
        #include <colorspace_fragment>
      }`,
    depthTest: false, depthWrite: false,
  })
  const postScene = new THREE.Scene(); postScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), postMat))
  // film dust & scratches: a few pre-baked frames, one shown per film frame
  const dustTex = [0, 1, 2, 3].map((k) => canvasTex('dust' + k, 960, 540, (x, w, h) => {
    const R = mulberry32(seed + 900 + k)
    for (let i = 0; i < 26; i++) { x.fillStyle = `rgba(255,255,255,${0.25 + R() * 0.4})`; x.beginPath(); x.arc(R() * w, R() * h, 0.6 + R() * 2.2, 0, 6.3); x.fill() }
    for (let i = 0; i < 2; i++) { x.strokeStyle = `rgba(255,255,255,${0.12 + R() * 0.2})`; x.lineWidth = 0.8; const sx = R() * w; x.beginPath(); x.moveTo(sx, 0); x.lineTo(sx + (R() - 0.5) * 30, h); x.stroke() }
    for (let i = 0; i < 6; i++) { x.fillStyle = `rgba(0,0,0,${0.3 + R() * 0.3})`; x.beginPath(); x.arc(R() * w, R() * h, 1 + R() * 2.5, 0, 6.3); x.fill() }
  }))
  const dust = quad(new THREE.MeshBasicMaterial({ map: dustTex[0], transparent: true, opacity: 0, depthTest: false }))
  const leak = quad(new THREE.MeshBasicMaterial({ map: glowTex('#ffffff'), transparent: true, opacity: 0, depthTest: false, blending: THREE.AdditiveBlending }))
  leak.scale.set(1.3, 1.3, 1)
  const flash = quad(new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0, depthTest: false }))
  const barMat = new THREE.MeshBasicMaterial({ color: '#000000', depthTest: false, transparent: true })
  const barTop = new THREE.Mesh(new THREE.PlaneGeometry(2, 1), barMat), barBot = new THREE.Mesh(new THREE.PlaneGeometry(2, 1), barMat)
  barTop.renderOrder = barBot.renderOrder = 99; overlay.add(barTop, barBot)

  // ------------------------------------------------------------------ kinetic typography
  const lines = []
  scenes.forEach((sc, si) => sc.lines.forEach((l) => lines.push({ ...l, scene: sc, si, emph: new Set((l.emphasis || []).map(norm)) })))
  lines.sort((a, b) => a.show - b.show)
  lines.forEach((l, i) => { l.hero = role(l.scene) === 'chorus' && (i === 0 || role(lines[i - 1].scene) !== 'chorus') })
  const firstLine = lines[0]
  if (scenes[0].title_card && (!firstLine || firstLine.show > 2)) { // cinematic title card
    const show = 0.3, hide = firstLine ? firstLine.show - 0.15 : Math.min(plan.duration, 7)
    const words = scenes[0].title_card.split(/\s+/).map((w, i) => ({ w, t: show + 0.15 + i * 0.12, e: show + 0.5 + i * 0.12 }))
    lines.unshift({ show, hide, start: show, end: hide, text: scenes[0].title_card, words, animation: 'tracking', scene: scenes[0], si: 0,
      emph: new Set(), title: true })
  }
  const built = new Map()
  const visibleAt = () => { const h = 2 * TEXT_D * Math.tan((BASE_FOV * Math.PI) / 360); return { h, w: h * camera.aspect } }

  // ------------------------------------------------------------------ typography system
  // One type system per song (TS: main face + accent face for key words), one motion vocabulary per section role,
  // and a "hero" treatment for the first line of every chorus. Variety comes from structure, not from randomness.
  const FALLBACK = ", 'Nirmala UI', 'Segoe UI', sans-serif" // Nirmala UI covers Devanagari/Indic scripts
  const SMALL = new Set("a an the of in on to and or my your i im i'm you me we is it at be for with so but oh".split(' '))

  function lineStyle(line, idx) {
    const sc = line.scene, r = role(sc), dir = DIR[r]
    const framework = frameworkForScene(line.si ?? 0, sc)
    const chars = line.words.reduce((a, w) => a + w.w.length, 0), nw = line.words.length
    let mode = line.title ? (chars <= 22 ? 'letters' : 'converge') : line.hero ? dir.modes[0] : dir.modes[idx % 2]
    if (mode === 'letters' && (chars > 18 || nw > 3) && !line.title) mode = 'rise'
    let layout = line.title ? 'center' : dir.layout
    if (layout === 'stack' && nw > 5) layout = 'center'
    if (framework === 'editorial') layout = 'editorial'
    if (framework === 'lowerThird') layout = nw > 6 ? 'editorial' : 'stagger'
    if (framework === 'fullBleed') layout = nw <= 4 ? 'stack' : 'center'
    if (framework === 'splitScreen') layout = 'topBottom'
    if (framework === 'kineticField') layout = nw <= 6 ? kineticLayout : 'stagger'
    if (framework === 'cards') layout = 'center'
    if (D.layout !== 'auto' && !line.title) {
      layout = D.layout
      if (layout === 'arc' && (nw > 6 || canvas.height > canvas.width)) layout = 'center'
      if (layout === 'stack' && nw > 6) layout = 'center'
    }
    if (layout === 'arc' && nw > 6) layout = 'center'
    if (layout === 'topBottom' && nw < 2) layout = 'center'
    // design elements: one per song, only in choruses (or everywhere when the user asks for Rich)
    let decor = D.decor === 'rich' || (D.decor === 'auto' && r === 'chorus') ? songDecor : null
    if (layout === 'frame' || (framework === 'cards' && D.decor !== 'none')) decor = 'frame'
    if (line.title) decor = null
    return { mode, layout, framework, role: r, exit: line.title ? 'fade' : dir.exit, decor, flare: LOOK === 'glow' && r === 'chorus' }
  }

  function textTexture(text, o) {
    const f = o.face, px = TPX
    const c = document.createElement('canvas'), x = c.getContext('2d')
    const fontStr = `${f.italic ? 'italic ' : ''}${f.w} ${px}px '${f.f}'${FALLBACK}`
    x.font = fontStr; x.letterSpacing = `${(f.track || 0) * px}px`
    const tw = Math.ceil(x.measureText(text).width), pad = Math.ceil(px * 0.45)
    c.width = Math.min(4096, tw + pad * 2); c.height = Math.ceil(px * 1.7)
    x.font = fontStr; x.letterSpacing = `${(f.track || 0) * px}px`; x.textAlign = 'center'; x.textBaseline = 'middle'
    const cx = c.width / 2, cy = c.height / 2
    // a soft contact shadow only (no heavy drop shadow or neon glow): clean, premium type
    x.shadowColor = o.darkText ? 'rgba(255,255,255,0.22)' : 'rgba(0,0,0,0.38)'; x.shadowBlur = px * 0.1; x.shadowOffsetY = px * 0.02
    x.fillStyle = o.color; x.fillText(text, cx, cy)
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace
    t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = maxAniso // crisp when scaled down
    return { tex: t, adv: tw / px, aspect: c.width / c.height, hRatio: c.height / px, measure: x }
  }

  function buildLine(line, idx) {
    const sc = line.scene, portrait = canvas.height > canvas.width, vis = visibleAt(), unit = Math.min(vis.w, vis.h)
    const darkText = luminance(sc.palette.text) < 0.5
    const L = lineStyle(line, idx), mode = L.mode, layout = L.layout
    const group = new THREE.Group(); textGroup.add(group)
    let font = unit * (layout === 'stack' ? 0.115 : 0.085) * (line.title ? 1.15 : 1) * (line.hero ? 1.2 : 1)
    if (L.framework === 'fullBleed') font *= 1.28
    if (L.framework === 'cards') font *= 1.08
    let maxW = vis.w * (portrait ? 0.86 : 0.8)
    if (L.framework === 'fullBleed') maxW = vis.w * (portrait ? 0.94 : 0.92)
    if (L.framework === 'editorial' || L.framework === 'lowerThird') maxW = vis.w * (portrait ? 0.72 : 0.58)
    const maxRows = (layout === 'stack' ? 4 : 3) + (portrait ? 3 : 0)
    const R = mulberry32(seed + idx * 131)

    // words (or letters) -> textured planes
    const words = line.words.map((w, wi) => {
      const key = norm(w.w), emph = !line.title && line.emph.has(key)
      const small = hierarchy && !emph && line.words.length >= 4 && SMALL.has(key)
      // key words switch to the accent face (e.g. an italic serif inside a condensed caps line): one clear contrast
      const face = line.title ? { ...TS.main, upper: true, track: Math.max(TS.main.track || 0, 0.18) } : emph ? TS.accent : TS.main
      const text = face.upper ? w.w.toUpperCase() : w.w
      const o = { face, color: emph ? sc.palette.accent : sc.palette.text, emph, darkText }
      return { w, wi, emph, text, o, mult: emph ? 1.18 : small ? 0.72 : 1 }
    })
    const items = []
    for (const wd of words) {
      if (mode === 'letters') {
        const whole = textTexture(wd.text, wd.o); whole.tex.dispose()
        const chars = [...wd.text]; let prefix = ''
        wd.parts = chars.map((ch, ci) => {
          const before = whole.measure.measureText(prefix).width; prefix += ch
          const info = textTexture(ch, wd.o)
          return { info, offset: (before + info.adv * TPX / 2) / TPX - whole.adv / 2, ci }
        })
        wd.adv = whole.adv
      } else { wd.info = textTexture(wd.text, wd.o); wd.adv = wd.info.adv }
    }
    // wrap into rows; shrink until it fits; then balance rows (no lonely last word)
    let rows, balanced = false
    for (let k = 0; k < 14; k++) {
      rows = [[]]; let rw = 0
      for (const wd of words) {
        wd.size = font * wd.mult; wd.wdt = wd.adv * wd.size
        const row = rows[rows.length - 1]
        if (row.length && (rw + font * 0.3 + wd.wdt > maxW || layout === 'stack')) { rows.push([]); rw = 0 }
        rw += (rows[rows.length - 1].length ? font * 0.3 : 0) + wd.wdt; rows[rows.length - 1].push(wd)
      }
      if (rows.length <= maxRows && words.every((wd) => wd.wdt <= maxW)) {
        if (balanced || rows.length < 2 || layout === 'stack') break
        const total = words.reduce((a, wd) => a + wd.wdt, 0) + font * 0.3 * (words.length - 1)
        const target = Math.max(...words.map((wd) => wd.wdt), (total / rows.length) * 1.12)
        if (target >= maxW) break
        maxW = target; balanced = true; k--; continue
      }
      font *= 0.88
    }
    if (layout === 'topBottom' && rows.length === 1 && rows[0].length > 1) { const r = rows[0], h = Math.ceil(r.length / 2); rows = [r.slice(0, h), r.slice(h)] }
    const rowH = font * (layout === 'cascade' ? 1.45 : 1.32)
    let anchorY = mode === 'karaoke' ? -vis.h * (portrait ? 0.16 : 0.22) : 0
    if (L.framework === 'editorial') anchorY = vis.h * (portrait ? 0.12 : 0.08)
    if (L.framework === 'lowerThird') anchorY = -vis.h * (portrait ? 0.27 : 0.22)
    if (L.framework === 'splitScreen') anchorY = (idx % 2 ? -1 : 1) * vis.h * (portrait ? 0.2 : 0.16)
    if (L.framework === 'kineticField') anchorY = (hash(idx * 4.7 + seed) - 0.5) * vis.h * 0.55
    if (L.framework === 'cards') anchorY = (hash(idx * 6.1 + seed) - 0.5) * vis.h * 0.22
    const top = anchorY + (rowH * (rows.length - 1)) / 2
    let maxRow = 0
    rows.forEach((row, ri) => {
      const rw = row.reduce((s, wd, i) => s + wd.wdt + (i ? font * 0.3 : 0), 0); maxRow = Math.max(maxRow, rw)
      let x = layout === 'split' ? (ri % 2 ? maxW / 2 - rw : -maxW / 2) : -rw / 2
      if (layout === 'stagger') x += (ri % 2 ? 1 : -1) * vis.w * 0.07
      if (layout === 'editorial') x = -maxW / 2 // left-aligned block (moved to the left third by the fit step)
      if (layout === 'cascade') x = -rw / 2 + (ri - (rows.length - 1) / 2) * font * 1.3
      if (layout === 'diagonal') x += (ri - (rows.length - 1) / 2) * font * 1.8
      row.forEach((wd, i) => {
        wd.bx = x + wd.wdt / 2; wd.by = top - ri * rowH; wd.brz = 0
        if (layout === 'zigzag') { const z = (wd.wi % 2 ? -1 : 1); wd.by += z * font * 0.34; wd.brz = z * 0.06 }
        if (layout === 'diagonal') { wd.brz = 0.07; wd.by += (wd.bx) * -0.07 }
        x += wd.wdt + font * 0.3
      })
    })
    if (layout === 'topBottom') { // half the line high, half low: split-screen composition
      const half = Math.ceil(rows.length / 2)
      words.forEach((wd) => { const ri = rows.findIndex((r) => r.includes(wd)); wd.by += ri < half ? vis.h * 0.16 : -vis.h * 0.16 })
    }
    if (layout === 'arc' && rows.length === 1) { // words along a gentle curve
      const Rr = Math.max(maxRow * 0.95, vis.w * 0.4)
      words.forEach((wd) => { const a = wd.bx / Rr; wd.bx = Rr * Math.sin(a); wd.by = top + Rr * Math.cos(a) - Rr + font * 0.4; wd.brz = -a })
    }
    // fit: re-centre the block and shrink it until it sits inside the safe area (allowing for push-in + parallax)
    {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity
      for (const wd of words) {
        const hw = Math.abs(Math.cos(wd.brz)) * wd.wdt / 2 + wd.size * 0.15, hh = wd.size * 0.65 + Math.abs(Math.sin(wd.brz)) * wd.wdt / 2
        x0 = Math.min(x0, wd.bx - hw); x1 = Math.max(x1, wd.bx + hw); y0 = Math.min(y0, wd.by - hh); y1 = Math.max(y1, wd.by + hh)
      }
      const safeW = vis.w * (portrait ? 0.84 : 0.86) / 1.08, safeH = vis.h * 0.8 / 1.08
      const k = Math.min(1, safeW / (x1 - x0), safeH / (y1 - y0)), mx = (x0 + x1) / 2, my = (y0 + y1) / 2
      const bw = (x1 - x0) * k, tx = layout === 'editorial' ? Math.max(-(safeW - bw) / 2, -vis.w * 0.2) : 0
      for (const wd of words) { wd.bx = tx + (wd.bx - mx) * k; wd.by = anchorY + (wd.by - my) * k; wd.size *= k; wd.wdt *= k }
      line._box = { x0: tx - bw / 2, x1: tx + bw / 2, y0: anchorY - ((y1 - y0) * k) / 2, y1: anchorY + ((y1 - y0) * k) / 2 }
      font *= k; maxRow = Math.min(maxRow, x1 - x0) * k
    }
    // explode words into planes
    for (const wd of words) {
      const pieces = wd.parts ? wd.parts : [{ info: wd.info, offset: 0, ci: 0 }]
      for (const pc of pieces) {
        const mat = new THREE.MeshBasicMaterial({ map: pc.info.tex, transparent: true, depthWrite: false, depthTest: false, opacity: 0, fog: false })
        const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat); mesh.renderOrder = 10; group.add(mesh)
        mesh.scale.set(wd.size * pc.info.hRatio * pc.info.aspect, wd.size * pc.info.hRatio, 1)
        const cos = Math.cos(wd.brz), sin = Math.sin(wd.brz), off = pc.offset * wd.size
        items.push({ w: wd.w, wi: wd.wi, ci: pc.ci, emph: wd.emph, info: pc.info, mesh, baseScale: mesh.scale.clone(),
          bx: wd.bx + off * cos, by: wd.by + off * sin, brz: wd.brz, st: { dx: 0, dy: 0, dz: 0, rx: 0, ry: 0, rz: 0, s: 1, sy: 1, o: 0 } })
      }
    }
    // readability scrim
    const box = line._box, pad = font * 0.55
    const scrimMaterial = L.framework === 'cards'
      ? new THREE.MeshBasicMaterial({ color: sc.palette.bg[0], transparent: true, depthWrite: false, depthTest: false, opacity: 0, fog: false })
      : new THREE.MeshBasicMaterial({ map: glowTex(darkText ? '#ffffff' : '#000000'), transparent: true, depthWrite: false, depthTest: false, opacity: 0, fog: false })
    const scrim = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), scrimMaterial)
    scrim.scale.set(L.framework === 'cards' ? Math.max(maxRow + pad * 2.2, vis.w * 0.42) : Math.max(maxRow * 1.6, vis.w * 0.5),
      L.framework === 'cards' ? Math.max(rowH * rows.length + pad * 1.8, vis.h * 0.16) : Math.max(rowH * rows.length * 2.6, vis.h * 0.35), 1)
    scrim.position.set(0, anchorY, -0.5); scrim.renderOrder = 9; group.add(scrim)

    // ---- design elements (ghost word, underline bar, frame, corner brackets, anamorphic flares)
    const decor = []
    const thin = (color, op = 0.9) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color, transparent: true,
      depthTest: false, depthWrite: false, opacity: 0, fog: false })); m.renderOrder = 11; group.add(m); return { m, op } }
    const keyWord = words.find((wd) => wd.emph && !line.title) || words.reduce((a, b) => (b.w.w.length > a.w.w.length ? b : a), words[0])
    if (L.decor === 'ghost' && keyWord) {
      const info = textTexture(keyWord.w.w.toUpperCase(), { face: TS.main, color: sc.palette.accent, emph: false, darkText })
      const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: info.tex, transparent: true, depthTest: false, depthWrite: false, opacity: 0, fog: false }))
      const gw = Math.min(vis.w * 1.05, vis.h * 0.55 * info.aspect); m.scale.set(gw, gw / info.aspect, 1); m.position.z = -1; m.renderOrder = 8; group.add(m)
      decor.push({ kind: 'ghost', m, info, st: { p: 0 } })
    }
    if (L.decor === 'bar' && keyWord) decor.push({ kind: 'bar', ...thin(sc.palette.accent), wd: keyWord, st: { p: 0 } })
    if (L.decor === 'frame') for (let k = 0; k < 4; k++) decor.push({ kind: 'frame', side: k, ...thin(sc.palette.text, 0.75), st: { p: 0 } })
    if (L.decor === 'brackets') for (let k = 0; k < 8; k++) decor.push({ kind: 'bracket', side: k, ...thin(sc.palette.accent), st: { p: 0 } })
    if (L.flare) words.filter((wd) => wd.emph).slice(0, 2).forEach((wd) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: glowTex(sc.palette.glow), transparent: true, depthTest: false,
        depthWrite: false, opacity: 0, fog: false, blending: THREE.AdditiveBlending }))
      m.renderOrder = 12; group.add(m); decor.push({ kind: 'flare', m, wd, st: { p: 0 } })
    })

    // ---- GSAP choreography (paused; seeked every frame)
    const tl = gsap.timeline({ paused: true })
    const offX = vis.w * 0.75, offY = vis.h * 0.75
    const dirs = [{ dx: -offX, ry: 1.1 }, { dx: offX, ry: -1.1 }, { dy: offY, rx: 1.2 }, { dy: -offY, rx: -1.2 }, { dz: -45 }, { dz: 8, s: 1.6 }]
    const rest = { dx: 0, dy: 0, dz: 0, rx: 0, ry: 0, rz: 0, s: 1, sy: 1, o: 1 }
    const hidden = { ...rest, o: 0 }
    const spin = hash(idx * 43.1 + seed * 0.001) < 0.5 ? 1 : -1
    items.forEach((it, i) => {
      const at = Math.max(0, it.w.t - line.show) + it.ci * 0.035
      const lead = (d) => Math.max(0, at - d)
      const go = (from, dur, ease, start) => tl.fromTo(it.st, { ...hidden, ...from }, { ...rest, duration: dur, ease, immediateRender: false }, start)
      tl.set(it.st, hidden, 0)
      const alt = it.wi % 2 ? 1 : -1
      switch (mode) {
        case 'rise': go({ dy: -font * 1.2, rx: -1.2 }, 0.6, 'expo.out', lead(0.12)); break
        case 'pop': go({ s: 0.01, dz: 2 }, 0.5, 'back.out(2.6)', lead(0.1)); break
        case 'stamp': go({ s: 1.9, dz: 1.5 }, 0.26, 'power4.out', lead(0.04)); break
        case 'flip': go({ rx: -Math.PI / 2, dy: -font * 0.5 }, 0.6, 'power3.out', lead(0.15)); break
        case 'converge': go({ dx: it.bx * 1.6 + (R() - 0.5) * vis.w * 0.4, dy: (R() - 0.5) * vis.h * 0.5, dz: -6, s: 0.7, rz: (R() - 0.5) * 1.5 }, 1.0, 'expo.out', i * 0.035); break
        case 'depth': go({ dz: -40, ry: (R() - 0.5) * 1.4 }, 0.85, 'expo.out', lead(0.28)); break
        case 'drift': go({ dz: 7.5, s: 1.3 }, 0.7, 'power3.out', lead(0.22)); break
        case 'sides': go({ dx: alt * offX, ry: -alt * 1.2 }, 0.62, 'expo.out', lead(0.2)); break
        case 'fromLeft': go({ dx: -offX, ry: 0.7 }, 0.7, 'expo.out', lead(0.22)); break
        case 'fromRight': go({ dx: offX, ry: -0.7 }, 0.7, 'expo.out', lead(0.22)); break
        case 'fromTop': go({ dy: offY, rx: -0.6 }, 0.7, 'expo.out', lead(0.22)); break
        case 'fromBottom': go({ dy: -offY, rx: 0.6 }, 0.75, 'expo.out', lead(0.25)); break
        case 'zigzagIn': go({ dy: alt * offY * 0.7, rz: alt * 0.45 }, 0.6, 'back.out(1.5)', lead(0.18)); break
        case 'spiral': go({ rz: spin * Math.PI * 1.5, s: 0.05, dz: -6 }, 0.9, 'expo.out', lead(0.3)); break
        case 'swing': go({ ry: alt * Math.PI / 2, dz: -2 }, 0.7, 'back.out(1.3)', lead(0.2)); break
        case 'unfold': go({ sy: 0.01, rx: -0.9 }, 0.6, 'expo.out', lead(0.14)); break
        case 'blurZoom': go({ s: 2.6, dz: 3 }, 0.5, 'power3.out', lead(0.12)); break
        case 'letters': go({ dx: (R() - 0.5) * font * 4, dy: (R() - 0.5) * font * 4, rz: (R() - 0.5) * 2.4, s: 0.2, dz: (R() - 0.5) * 6 }, 0.55, 'back.out(2)', lead(0.12)); break
        case 'glitch': go({ s: 1.25 }, 0.08, 'none', lead(0.03)); it.glitchAt = lead(0.03); break
        case 'karaoke':
          tl.fromTo(it.st, hidden, { ...rest, o: 0.32, duration: 0.4, ease: 'power2.out', immediateRender: false }, 0)
          tl.to(it.st, { o: 1, dy: font * 0.1, s: 1.08, duration: 0.16, ease: 'power2.out' }, at)
          tl.to(it.st, { dy: 0, s: 1, duration: 0.4, ease: 'power2.inOut' }, at + 0.16); break
        case 'drop': go({ dy: offY, rz: (R() - 0.5) * 0.8 }, 0.85, 'bounce.out', lead(0.32)); break
        case 'slam': go({ s: 3.4, dz: 4.5 }, 0.32, 'power4.out', lead(0.06)); it.slamAt = lead(0.06) + 0.3; break
        case 'scatter': { const d = dirs[Math.floor(R() * dirs.length)]
          go({ ...d, rz: (R() - 0.5) * 1.4, rx: (d.rx || 0) + (R() - 0.5) * 0.8 }, 0.8, 'expo.out', lead(0.22)); break }
        default: go({}, 0.4, 'power2.out', lead(0.1))
      }
    })
    decor.forEach((d, k) => {
      const at = d.kind === 'bar' || d.kind === 'flare' ? Math.max(0, d.wd.w.t - line.show) : 0.1 + (d.kind === 'bracket' ? (k % 4) * 0.05 : 0)
      tl.fromTo(d.st, { p: 0 }, { p: 1, duration: d.kind === 'ghost' ? 1.4 : d.kind === 'flare' ? 0.35 : 0.7, ease: d.kind === 'flare' ? 'power2.out' : 'expo.out', immediateRender: false }, at)
    })
    // exit choreography
    const exitAt = Math.max(0.3, line.hide - line.show - 0.45)
    const outDir = mode === 'fromLeft' ? 1 : mode === 'fromRight' ? -1 : spin
    items.forEach((it, i) => {
      const to = L.exit === 'forward' ? { dz: 9, s: 1.2, o: 0 }
        : L.exit === 'scatterOut' ? { dx: (R() - 0.5) * vis.w, dy: (R() - 0.5) * vis.h, rz: (R() - 0.5) * 2, dz: -10, o: 0 }
          : L.exit === 'fall' ? { dy: -font * 3, rx: 1.2, o: 0 }
            : L.exit === 'sideOut' ? { dx: outDir * vis.w * 0.9, ry: -outDir * 0.8, o: 0 }
              : L.exit === 'spinOut' ? { rz: spin * 2.2, s: 0.1, o: 0 }
                : L.exit === 'zoomPast' ? { dz: 9.5, s: 1.6, o: 0 } : { s: 0.92, o: 0 }
      const stag = ['scatterOut', 'sideOut', 'spinOut'].includes(L.exit) ? Math.min(i * 0.025, 0.25) : 0
      tl.to(it.st, { ...to, duration: 0.42, ease: 'power2.in' }, exitAt + stag)
    })
    return { group, items, tl, scrim, mode, framework: L.framework, role: L.role, font, dur: line.hide - line.show, decor, box, pad, anchorY }
  }

  function disposeLine(b) {
    b.tl.kill(); textGroup.remove(b.group)
    b.items.forEach((it) => { it.mesh.geometry.dispose(); it.info.tex.dispose(); it.mesh.material.dispose() })
    b.scrim.geometry.dispose(); b.scrim.material.dispose()
    b.decor.forEach((d) => { d.m.geometry.dispose(); d.m.material.dispose(); if (d.info) d.info.tex.dispose() })
  }

  function drawLine(line, idx, t, pulse) {
    if (!built.has(idx)) built.set(idx, buildLine(line, idx))
    for (const [k, b] of built) if (k !== idx) { disposeLine(b); built.delete(k) }
    const b = built.get(idx), lt = t - line.show
    b.tl.time(lt, true)
    let lineAlpha = 0
    b.items.forEach((it, i) => {
      const s = it.st
      let jx = 0, js = 1
      if (it.glitchAt !== undefined) { const g = lt - it.glitchAt; if (g >= 0 && g < 0.28) { jx = (hash(Math.floor(t * 40) + i) - 0.5) * b.font * 0.5; js = 1 + (hash(Math.floor(t * 40) + i + 9) - 0.5) * 0.3 } }
      const punch = it.emph && b.role === 'chorus' ? 1 + pulse * 0.06 : 1 // beat punch only where the song is loud
      const float = Math.sin(t * 1.1 + it.wi * 0.9 + it.ci * 0.4) * b.font * 0.01 // a barely-there breath after landing
      it.mesh.position.set(it.bx + s.dx + jx, it.by + s.dy + float, s.dz)
      it.mesh.rotation.set(s.rx, s.ry, s.rz + it.brz)
      it.mesh.scale.set(it.baseScale.x * s.s * punch, it.baseScale.y * s.s * s.sy * punch * js, 1)
      it.mesh.material.opacity = clamp(s.o)
      lineAlpha = Math.max(lineAlpha, clamp(s.o))
    })
    b.scrim.material.opacity = (b.framework === 'cards' ? 0.82 : 0.38) * lineAlpha
    const th = b.font * 0.045, { x0, x1, y0, y1 } = b.box, P = b.pad
    b.decor.forEach((d) => {
      const p = clamp(d.st.p), m = d.m
      if (d.kind === 'ghost') { m.material.opacity = 0.06 * p * lineAlpha; m.position.set((1 - p) * b.font * 2 + lt * b.font * 0.12, b.anchorY, -1) }
      else if (d.kind === 'bar') { const w = d.wd.wdt * 1.04; m.scale.set(Math.max(w * p, 1e-4), th * 1.6, 1); m.position.set(d.wd.bx - w / 2 + (w * p) / 2, d.wd.by - d.wd.size * 0.62, 0.05); m.material.opacity = 0.95 * lineAlpha }
      else if (d.kind === 'flare') { m.scale.set(b.font * 9 * (0.4 + 0.6 * p) * (1 + pulse * 0.3), b.font * 0.28, 1); m.position.set(d.wd.bx, d.wd.by, 0.1); m.material.opacity = 0.45 * p * lineAlpha * (0.7 + 0.3 * Math.sin(t * 3)) }
      else if (d.kind === 'frame') {
        const W2 = x1 - x0 + P * 2, H2 = y1 - y0 + P * 2, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, sd = d.side
        if (sd < 2) { m.scale.set(Math.max(W2 * p, 1e-4), th, 1); m.position.set(sd === 0 ? x0 - P + (W2 * p) / 2 : x1 + P - (W2 * p) / 2, sd === 0 ? y1 + P : y0 - P, 0) }
        else { m.scale.set(th, Math.max(H2 * p, 1e-4), 1); m.position.set(sd === 2 ? x1 + P : x0 - P, sd === 2 ? y1 + P - (H2 * p) / 2 : y0 - P + (H2 * p) / 2, 0) }
        m.material.opacity = d.op * lineAlpha
      } else if (d.kind === 'bracket') {
        const corner = d.side % 4, horiz = d.side < 4, len = b.font * 0.9 * p
        const cx = corner % 2 ? x1 + P : x0 - P, cy = corner < 2 ? y1 + P : y0 - P, sx = corner % 2 ? -1 : 1, sy = corner < 2 ? -1 : 1
        if (horiz) { m.scale.set(Math.max(len, 1e-4), th * 1.3, 1); m.position.set(cx + (sx * len) / 2, cy, 0) }
        else { m.scale.set(th * 1.3, Math.max(len, 1e-4), 1); m.position.set(cx, cy + (sy * len) / 2, 0) }
        m.material.opacity = d.op * lineAlpha
      }
    })
    // Each framework gets its own spatial signature after the words land.
    const f = b.framework
    const progress = clamp(lt / Math.max(b.dur, 0.5))
    const lv = LEVEL[b.role] ?? 0.35 // calm sections barely sway; choruses move
    b.group.scale.setScalar(f === 'fullBleed' ? 1 + progress * 0.1 : 1 + progress * 0.04)
    b.group.rotation.set((f === 'kineticField' ? Math.sin(t * 0.65 + idx) * 0.09 : Math.sin(t * 0.37) * 0.04) * lv,
      (f === 'editorial' ? Math.sin(t * 0.19) * 0.02 : Math.sin(t * 0.29) * 0.06) * lv, 0)
    return b.items.reduce((m, it) => (it.slamAt !== undefined && lt >= it.slamAt && lt < it.slamAt + 0.25 ? Math.max(m, 1 - (lt - it.slamAt) / 0.25) : m), 0)
  }

  // ------------------------------------------------------------------ camera
  function placeCamera(si, sc, lt, e, pulse, shake, t) {
    const framework = frameworkForScene(si, sc)
    const preferred = { cinematic: ['dolly', 'drift'], editorial: ['crane', 'dutch'], lowerThird: ['drift', 'push'],
      fullBleed: ['push', 'dolly'], splitScreen: ['dutch', 'orbit'], kineticField: ['orbit', 'push'], cards: ['crane', 'dolly'] }[framework] || CAMERA_MOVES
    const r = role(sc), lv = LEVEL[r]
    const move = preferred[Math.floor(hash((r === 'verse' ? 1 : r === 'chorus' ? 2 : 3) * 5.3 + seed) * preferred.length) % preferred.length]
    const sp = (0.6 + e * 0.8 + (sc.section === 'chorus' ? 0.5 : 0)) * MOTION
    const look = new THREE.Vector3(0, 0, -30)
    camera.position.set(0, 0, 0); camera.up.set(0, 1, 0)
    switch (move) {
      case 'dolly': camera.position.z = -Math.min(lt * 0.9 * sp, 25); look.z = camera.position.z - 30; break
      case 'orbit': { const a = lt * 0.1 * sp; camera.position.set(Math.sin(a) * 9, Math.sin(a * 0.7) * 2, Math.cos(a) * 9 - 9); break }
      case 'crane': camera.position.y = -3 + Math.min(lt * 0.35 * sp, 9); look.y = camera.position.y * 0.4 - 2; break
      case 'drift': camera.position.set(Math.sin(lt * 0.21) * 3, Math.cos(lt * 0.17) * 1.5, 0); break
      case 'dutch': camera.position.x = Math.sin(lt * 0.15) * 2; break
      case 'push': camera.position.z = -Math.min(lt * 1.6 * sp, 35); look.x = Math.sin(lt * 0.2) * 4; look.z = camera.position.z - 30; break
    }
    // handheld micro-motion + slam shake
    const hx = (Math.sin(t * 1.7) * 0.04 + Math.sin(t * 3.1) * 0.02) * lv + (hash(Math.floor(t * 30)) - 0.5) * shake * 0.5 * MOTION
    const hy = Math.cos(t * 1.3) * 0.04 * lv + (hash(Math.floor(t * 30) + 3) - 0.5) * shake * 0.5
    camera.position.x += hx; camera.position.y += hy
    camera.lookAt(look)
    if (move === 'dutch') camera.rotateZ(Math.sin(lt * 0.4) * 0.12)
    else camera.rotateZ(Math.sin(t * 0.23) * 0.015)
    camera.fov = BASE_FOV - pulse * 3.5 * sc.intensity * (r === 'chorus' ? 1 : 0.2)
  }

  // ------------------------------------------------------------------ frame
  function renderAtTime(t) {
    const W = canvas.width, H = canvas.height
    const sz = renderer.getSize(new THREE.Vector2())
    if (sz.x !== W || sz.y !== H) { renderer.setSize(W, H, false); rt.setSize(W, H); postMat.uniforms.uRes.value.set(W, H); built.forEach(disposeLine); built.clear() }
    camera.aspect = W / H
    t = clamp(t, 0, plan.duration)
    const si = clamp(lastIndexLE(scenes, t, 'start'), 0, scenes.length - 1), sc = scenes[si], lt = t - sc.start
    const e = curveAt(plan.energy, t), bi = lastIndexLE(beats, t)
    const bStrength = bi >= 0 ? (plan.beat_strength || [])[bi] ?? 0.5 : 0
    const pulse = bi >= 0 ? Math.exp(-(t - beats[bi]) * 7) * sc.beat_response.pulse * (0.6 + 0.4 * bStrength) : 0

    // world
    const world = worldFor(si)
    scene3.children.filter((c) => c !== camera).forEach((c) => scene3.remove(c))
    scene3.add(world.group); scene3.background = world.sky
    fog.color.copy(world.fogColor); fog.near = world.fog[0]; fog.far = world.fog[1]
    world.update(t, e, pulse) // song time: a world shared by several scenes keeps moving without a jump

    // lyrics
    const li = lastIndexLE(lines, t, 'show')
    const line = li >= 0 && t < lines[li].hide ? lines[li] : null
    let shake = 0
    const r = role(sc)
    if (line) shake = r === 'chorus' ? drawLine(line, li, t, pulse) * (sc.beat_response.shake > 0 ? 1 : 0.5) : (drawLine(line, li, t, pulse), 0)
    else { built.forEach(disposeLine); built.clear() }

    // camera + transitions (cuts land on section boundaries, which are beat-aligned)
    placeCamera(si, sc, lt, e, pulse, shake, t)
    let flashA = 0, flashColor = '#ffffff', dip = 0
    const td = Math.max(0.3, sc.transition_duration || 0.6), p = lt / td, prev = scenes[si - 1], next = scenes[si + 1]
    // big transitions only where the song changes section role; cuts inside a role are a soft dip
    const transOf = (i) => (i > 0 && role(scenes[i - 1]) === role(scenes[i]) ? 'soft' : scenes[i].transition)
    const tIn = transOf(si), tOut = next ? transOf(si + 1) : null, roleChange = prev && role(prev) !== r
    if (prev && p < 1) {
      if (tIn === 'soft') dip = (1 - smooth(p * 1.6)) * 0.45
      else if (tIn === 'flash') flashA = Math.pow(1 - p, 2) * 0.9
      else if (tIn === 'zoom') { camera.fov = 20 + (BASE_FOV - 20) * smooth(p); flashA = Math.pow(1 - p, 3) * 0.5 }
      else if (tIn === 'wipe') camera.rotateY((1 - smooth(p * 2)) * 0.9) // whip pan in
      else dip = 1 - smooth(p * 1.6)
    }
    if (next) { // whip / dip out of the outgoing scene
      const q = (next.start - t) / 0.25
      if (q < 1 && tOut === 'wipe') camera.rotateY(-(1 - smooth(q)) * 0.9)
      if (q < 1 && (tOut === 'blackDip' || tOut === 'crossfade')) dip = Math.max(dip, 1 - smooth(q))
      if (q < 1 && tOut === 'soft') dip = Math.max(dip, (1 - smooth(q)) * 0.45)
    }
    if (r === 'chorus' && sc.beat_response.flash && bStrength > 0.65) { flashA = Math.max(flashA, 0.14 * pulse); flashColor = sc.palette.glow }
    camera.updateProjectionMatrix()

    // overlays
    flash.material.color.set(dip > flashA ? (tIn === 'blackDip' || tOut === 'blackDip' ? '#000000' : sc.palette.bg[0]) : flashColor)
    flash.material.opacity = Math.max(flashA, dip * 0.85)
    const ff = Math.floor(t * 24)
    if (G.dust) { dust.material.map = dustTex[ff % 4]; dust.material.opacity = 0.55; dust.position.set((hash(ff) - 0.5) * 0.1, (hash(ff + 1) - 0.5) * 0.1, 0) }
    // light leak: sweeps across on every cut, then breathes faintly
    leak.material.color.set(sc.palette.glow)
    const side = hash(si * 4.1 + seed) < 0.5 ? -1 : 1
    leak.position.set(side * (0.9 - smooth(lt / 1.6) * 0.5), 0.5 - smooth(lt / 1.6) * 0.3, 0)
    leak.material.opacity = (roleChange ? 0.45 * (1 - smooth(lt / 1.4)) : 0) + 0.025 + 0.015 * Math.sin(t * 0.7) // sweeps only into a new section
    const cinematic = W > H && ['intro', 'outro'].includes(sc.section)
    const bar = cinematic ? 0.12 * smooth(lt / 0.8) * smooth((sc.end - t) / 0.8) : 0
    barTop.scale.y = barBot.scale.y = Math.max(bar, 0.0001) * 2
    barTop.position.y = 1 - bar; barBot.position.y = -1 + bar

    // grade (beat-reactive aberration + lens kick on strong beats)
    const u = postMat.uniforms, kick = pulse * (r === 'chorus' ? 1 : 0.12) * MOTION // lens kicks belong to the chorus
    u.uTime.value = ff % 1000; u.uCA.value = G.ca + kick * 0.006; u.uGrain.value = G.grain; u.uVig.value = G.vig; u.uSat.value = G.sat
    u.uCon.value = G.con; u.uTint.value.set(...G.tint); u.uTintAmt.value = G.tintAmt; u.uBloom.value = G.bloom * (1 + pulse * 0.5)
    u.uScan.value = G.scan; u.uWarp.value = G.warp + kick * 0.05
    renderer.setRenderTarget(rt); renderer.clear(); renderer.render(scene3, camera)
    renderer.setRenderTarget(null); renderer.clear(); renderer.render(postScene, ortho)
    renderer.render(overlay, ortho)
  }

  function curveAt(curve, t) {
    if (!curve || !curve.length) return 0.5
    const x = t * plan.curve_hz, i = Math.floor(x), f = x - i
    const a = curve[clamp(i, 0, curve.length - 1)], b = curve[clamp(i + 1, 0, curve.length - 1)]
    return a + (b - a) * f
  }

  function dispose() {
    built.forEach(disposeLine); built.clear(); worlds.forEach((w) => disposeTree(w.group)); worlds.clear()
    texCache.forEach((t) => t.dispose()); texCache.clear(); rt.dispose(); postMat.dispose()
  }

  return { dispose, renderAtTime, sceneAt: (t) => scenes[clamp(lastIndexLE(scenes, t, 'start'), 0, scenes.length - 1)], duration: plan.duration, engine: '3d' }
}
