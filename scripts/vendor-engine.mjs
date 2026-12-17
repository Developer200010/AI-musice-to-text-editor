// Copies the browser ES modules used by public/engine3d.js into public/vendor/ so that both the
// live preview (Vite) and the MP4 renderer (FastAPI + headless Chromium) load identical files.
import { copyFileSync, mkdirSync } from 'node:fs'

const files = [
  ['node_modules/three/build/three.module.js', 'public/vendor/three/three.module.js'],
  ['node_modules/three/build/three.core.js', 'public/vendor/three/three.core.js'],
  ['node_modules/three/LICENSE', 'public/vendor/three/LICENSE'],
  ['node_modules/gsap/gsap-core.js', 'public/vendor/gsap/gsap-core.js'],
]
for (const [from, to] of files) {
  mkdirSync(to.slice(0, to.lastIndexOf('/')), { recursive: true })
  copyFileSync(from, to)
}
console.log('engine vendor files copied')
