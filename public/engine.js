// Procedural lyric-video engine. Pure function of time: renderAtTime(t) always draws the same frame for the same t.
// Shared by the live preview (frontend) and the MP4 renderer (headless Chromium).

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const easeOut = (x) => 1 - Math.pow(1 - clamp(x), 3);
const easeInOut = (x) => { x = clamp(x); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
const easeBack = (x) => { x = clamp(x); const c = 1.9; return 1 + (c + 1) * Math.pow(x - 1, 3) + c * Math.pow(x - 1, 2); };
const bounceOut = (x) => {
  x = clamp(x); const n = 7.5625, d = 2.75;
  if (x < 1 / d) return n * x * x;
  if (x < 2 / d) return n * (x -= 1.5 / d) * x + 0.75;
  if (x < 2.5 / d) return n * (x -= 2.25 / d) * x + 0.9375;
  return n * (x -= 2.625 / d) * x + 0.984375;
};
const hash = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
function mulberry32(a) {
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function rgba(hex, a) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${clamp(a)})`;
}
const norm = (w) => w.toLowerCase().replace(/[^a-z']/g, '').replace(/^'+|'+$/g, '');
function lastIndexLE(arr, t, key) { // binary search: last index with arr[i](.key) <= t
  let lo = 0, hi = arr.length - 1, ans = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; const v = key ? arr[m][key] : arr[m]; if (v <= t) { ans = m; lo = m + 1; } else hi = m - 1; }
  return ans;
}

export function createEngine(canvas, plan) {
  const ctx = canvas.getContext('2d');
  const R = mulberry32(plan.seed || 1);
  const P = Array.from({ length: 180 }, () => ({ x: R(), y: R(), z: R(), s: R(), v: R(), p: R() * Math.PI * 2 }));
  const city = [0, 1, 2].map((layer) => {
    const out = []; let x = 0;
    while (x < 2.2) { const w = 0.03 + R() * 0.06; out.push({ x, w, h: (0.1 + R() * 0.3) * (0.7 + layer * 0.25), id: R() * 1000 }); x += w + 0.003; }
    return out;
  });
  const noise = document.createElement('canvas'); noise.width = noise.height = 192;
  { const nx = noise.getContext('2d'); const img = nx.createImageData(192, 192);
    for (let i = 0; i < img.data.length; i += 4) { const v = R() * 255; img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255; }
    nx.putImageData(img, 0, 0); }
  const grain = ctx.createPattern(noise, 'repeat');
  const sprites = new Map();
  const sprite = (color) => {
    if (sprites.has(color)) return sprites.get(color);
    const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d');
    const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, rgba(color, 1)); g.addColorStop(0.35, rgba(color, 0.45)); g.addColorStop(1, rgba(color, 0));
    x.fillStyle = g; x.fillRect(0, 0, 128, 128); sprites.set(color, c); return c;
  };

  const scenes = plan.scenes;
  const lines = [];
  scenes.forEach((sc, si) => sc.lines.forEach((l) => lines.push({ ...l, scene: sc, si, emph: new Set((l.emphasis || []).map(norm)) })));
  lines.sort((a, b) => a.show - b.show);
  const beats = plan.beats || [];
  const layouts = new Map();
  let W = canvas.width, H = canvas.height, S = Math.min(W, H) / 1080;
  const luminance = (hex) => { const n = parseInt(hex.replace('#', ''), 16);
    return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255; };
  const lightText = (sc) => luminance(sc.palette.text) > 0.5; // dark text (light palettes) needs a light scrim
  const D = { framework: 'auto', ...((plan.art_direction || {}).design || {}) };
  const FRAMEWORKS = ['cinematic', 'editorial', 'lowerThird', 'fullBleed', 'splitScreen', 'kineticField', 'cards'];
  const AUTO_FRAMEWORKS = { intro: ['cinematic', 'cards'], verse: ['editorial', 'lowerThird', 'kineticField'], chorus: ['fullBleed', 'kineticField', 'splitScreen'], bridge: ['splitScreen', 'cards'], outro: ['cinematic', 'lowerThird'], instrumental: ['fullBleed', 'cinematic'] };
  const frameworkForScene = (si, sc) => {
    if (FRAMEWORKS.includes(D.framework)) return D.framework;
    const pool = AUTO_FRAMEWORKS[sc.section] || ['cinematic', 'editorial', 'kineticField'];
    return pool[Math.floor(hash(si * 19.7 + (plan.seed || 1) * 0.013) * pool.length) % pool.length];
  };

  const curveAt = (curve, t) => {
    if (!curve || !curve.length) return 0.5;
    const x = t * plan.curve_hz; const i = Math.floor(x); const f = x - i;
    const a = curve[clamp(i, 0, curve.length - 1)], b = curve[clamp(i + 1, 0, curve.length - 1)];
    return a + (b - a) * f;
  };
  const beatAt = (t) => {
    const i = lastIndexLE(beats, t);
    if (i < 0) return { pulse: 0, strength: 0, index: -1 };
    const dt = t - beats[i];
    return { pulse: Math.exp(-dt * 7), strength: (plan.beat_strength || [])[i] ?? 0.5, index: i };
  };
  const sceneIndexAt = (t) => clamp(lastIndexLE(scenes, t, 'start'), 0, scenes.length - 1);

  // ---------------------------------------------------------------- backgrounds
  function base(sc) {
    const g = ctx.createLinearGradient(0, 0, W * 0.3, H);
    g.addColorStop(0, sc.palette.bg[0]); g.addColorStop(1, sc.palette.bg[1]);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }
  function glowBlob(x, y, r, color, a) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, rgba(color, a)); g.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = g; ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  const BG = {
    aurora(sc, t, e, pulse) {
      base(sc); ctx.globalCompositeOperation = 'lighter';
      const cols = [sc.palette.accent, sc.palette.glow, sc.palette.bg[1], sc.palette.accent];
      for (let i = 0; i < 4; i++) {
        glowBlob(W * (0.5 + 0.38 * Math.sin(t * 0.06 * (i + 1) + i * 2)), H * (0.45 + 0.32 * Math.cos(t * 0.045 * (i + 1) + i)),
          H * (0.55 + 0.15 * Math.sin(t * 0.1 + i)) * (1 + pulse * 0.06), cols[i], 0.16 + 0.22 * e);
      }
    },
    bokeh(sc, t, e, pulse) {
      base(sc); ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 70; i++) {
        const p = P[i]; const size = (18 + p.s * 80) * S * (1 + pulse * 0.18 * p.z);
        const x = p.x * W + Math.sin(t * 0.25 * (0.3 + p.v) + p.p) * 50 * S;
        const y = ((p.y * H - t * 14 * S * (0.3 + p.v)) % H + H) % H;
        ctx.globalAlpha = (0.12 + 0.35 * p.z) * (0.55 + e * 0.45);
        ctx.drawImage(sprite(i % 3 ? sc.palette.glow : sc.palette.accent), x - size, y - size, size * 2, size * 2);
      }
      ctx.globalAlpha = 1;
    },
    rain(sc, t, e, pulse, beat) {
      base(sc); glowBlob(W * 0.5, H * 1.05, H * 0.8, sc.palette.glow, 0.18 + 0.15 * e);
      ctx.strokeStyle = rgba(sc.palette.text, 0.42 + 0.2 * e); ctx.lineWidth = 2.2 * S; ctx.beginPath();
      for (let i = 0; i < 180; i++) {
        const p = P[i]; const speed = (900 + p.v * 900) * S; const len = (18 + p.s * 40) * S;
        const y = ((p.y * H * 1.3 + t * speed) % (H * 1.3)) - H * 0.15; const x = p.x * W * 1.1 - y * 0.08;
        ctx.moveTo(x, y); ctx.lineTo(x - len * 0.08, y + len);
      }
      ctx.stroke();
      if (sc.mood === 'tense' && beat.strength > 0.75) { ctx.fillStyle = `rgba(255,255,255,${0.22 * beat.pulse})`; ctx.fillRect(0, 0, W, H); }
    },
    embers(sc, t, e, pulse) {
      base(sc); glowBlob(W * 0.5, H * 1.15, H * 0.9, sc.palette.glow, 0.35 + 0.3 * e);
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 110; i++) {
        const p = P[i]; const y = H * 1.05 - ((p.y * H + t * (50 + p.v * 130) * S) % (H * 1.15));
        const x = p.x * W + Math.sin(t * (0.6 + p.v) + p.p) * 35 * S;
        const size = (4 + p.s * 14) * S * (1 + pulse * 0.4);
        ctx.globalAlpha = clamp(y / H) * (0.5 + 0.5 * e);
        ctx.drawImage(sprite(i % 2 ? sc.palette.accent : sc.palette.glow), x - size, y - size, size * 2, size * 2);
      }
      ctx.globalAlpha = 1;
    },
    geometric(sc, t, e, pulse) {
      base(sc); glowBlob(W / 2, H / 2, H * 0.7, sc.palette.glow, 0.12 + 0.12 * e);
      ctx.save(); ctx.translate(W / 2, H / 2); ctx.lineWidth = 2 * S;
      for (let k = 0; k < 7; k++) {
        const r = (0.1 + k * 0.13) * H * (1 + pulse * 0.06 * (k % 2 ? 1 : -1)); const sides = 3 + (k % 4);
        const rot = t * 0.12 * (k % 2 ? 1 : -1) + k; ctx.strokeStyle = rgba(k % 2 ? sc.palette.accent : sc.palette.glow, 0.1 + 0.2 * e);
        ctx.beginPath();
        for (let j = 0; j <= sides; j++) { const a = rot + (j / sides) * Math.PI * 2; j ? ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r) : ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r); }
        ctx.stroke();
      }
      ctx.restore();
    },
    waves(sc, t, e, pulse) {
      base(sc); const n = 72, bw = W / n;
      const g = ctx.createLinearGradient(0, H, 0, H * 0.4); g.addColorStop(0, rgba(sc.palette.accent, 0.55)); g.addColorStop(1, rgba(sc.palette.glow, 0.05));
      ctx.fillStyle = g;
      for (let i = 0; i < n; i++) {
        const v = (0.5 + 0.5 * Math.sin(i * 0.37 + t * 3.1) * Math.sin(i * 0.11 - t * 1.7)) * (0.6 + 0.4 * Math.sin(i * 0.9 + t * 6));
        const h = H * (0.03 + 0.32 * e * v + 0.1 * pulse * v);
        ctx.fillRect(i * bw + bw * 0.18, H - h, bw * 0.64, h); ctx.fillRect(i * bw + bw * 0.18, 0, bw * 0.64, h * 0.25);
      }
      ctx.lineWidth = 2.5 * S;
      for (let k = 0; k < 3; k++) {
        ctx.strokeStyle = rgba(k ? sc.palette.glow : sc.palette.accent, 0.25 + 0.15 * e); ctx.beginPath();
        for (let x = 0; x <= W; x += 12 * S) {
          const y = H * 0.5 + Math.sin(x / W * (5 + k * 2) * Math.PI + t * (1.2 + k * 0.6)) * H * (0.05 + 0.08 * e + 0.05 * pulse) * (1 - k * 0.25);
          x ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
        }
        ctx.stroke();
      }
    },
    rays(sc, t, e, pulse) {
      base(sc); const ox = W * 0.5, oy = -H * 0.15;
      glowBlob(ox, oy + H * 0.1, H * 0.9, sc.palette.glow, 0.35 + 0.2 * e);
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 16; i++) {
        const a = Math.PI * (0.12 + 0.76 * (i / 15)) + Math.sin(t * 0.12 + i) * 0.05; const wdt = 0.025 + 0.02 * hash(i);
        ctx.fillStyle = rgba(sc.palette.glow, 0.04 + 0.06 * e + 0.05 * pulse * hash(i + 3));
        ctx.beginPath(); ctx.moveTo(ox, oy);
        ctx.lineTo(ox + Math.cos(a - wdt) * H * 2, oy + Math.sin(a - wdt) * H * 2); ctx.lineTo(ox + Math.cos(a + wdt) * H * 2, oy + Math.sin(a + wdt) * H * 2);
        ctx.fill();
      }
      for (let i = 0; i < 40; i++) {
        const p = P[i]; const size = (3 + p.s * 6) * S; ctx.globalAlpha = 0.3 + 0.4 * p.z;
        ctx.drawImage(sprite(sc.palette.text), (p.x * W + t * 8 * S * p.v) % W - size, (p.y * H + Math.sin(t * 0.5 + p.p) * 20 * S) - size, size * 2, size * 2);
      }
      ctx.globalAlpha = 1;
    },
    city(sc, t, e, pulse) {
      base(sc); glowBlob(W * 0.75, H * 0.25, H * 0.35, sc.palette.glow, 0.25);
      ctx.fillStyle = rgba(sc.palette.text, 0.6);
      for (let i = 0; i < 60; i++) { const p = P[i]; ctx.globalAlpha = 0.3 + 0.7 * hash(i + Math.floor(t * 2 + p.p)); ctx.fillRect(p.x * W, p.y * H * 0.55, 2 * S, 2 * S); }
      ctx.globalAlpha = 1;
      city.forEach((layer, L) => {
        const off = (t * (6 + L * 16) * S) % (2.2 * W);
        ctx.fillStyle = L === 2 ? '#05050a' : rgba('#000000', 0.35 + L * 0.2);
        for (const b of layer) {
          let x = b.x * W - off; if (x + b.w * W < 0) x += 2.2 * W; if (x > W) continue;
          const h = b.h * H, y = H - h; ctx.fillRect(x, y, b.w * W, h);
          if (L === 2) {
            ctx.fillStyle = rgba(sc.palette.accent, 0.55 + 0.3 * pulse);
            const cols = Math.floor((b.w * W) / (16 * S)), rows = Math.floor(h / (24 * S));
            for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
              if (hash(b.id + r * 13.1 + c * 7.7) < 0.28 + 0.15 * e) ctx.fillRect(x + 6 * S + c * 16 * S, y + 8 * S + r * 24 * S, 7 * S, 10 * S);
            }
            ctx.fillStyle = '#05050a';
          }
        }
      });
      glowBlob(W * 0.5, H * 1.1, H * 0.5, sc.palette.accent, 0.25 + 0.2 * e);
    },
    ocean(sc, t, e, pulse) {
      base(sc); glowBlob(W * 0.7, H * 0.28, H * 0.4, sc.palette.glow, 0.35);
      for (let k = 0; k < 5; k++) {
        const yb = H * (0.55 + 0.09 * k), amp = (10 + k * 9) * S * (1 + e + pulse * 0.3);
        ctx.fillStyle = rgba(k % 2 ? sc.palette.bg[0] : sc.palette.bg[1], 0.45 + 0.1 * k); ctx.beginPath(); ctx.moveTo(0, H);
        for (let x = 0; x <= W + 20 * S; x += 20 * S) {
          ctx.lineTo(x, yb + Math.sin(x / W * (4 + k) * Math.PI + t * (0.4 + 0.25 * k) + k) * amp + Math.sin(x / W * 13 + t * 1.3 + k) * amp * 0.3);
        }
        ctx.lineTo(W, H); ctx.closePath(); ctx.fill();
        ctx.strokeStyle = rgba(sc.palette.glow, 0.12 + 0.05 * k); ctx.lineWidth = 1.5 * S; ctx.stroke();
      }
    },
    starfield(sc, t, e, pulse) {
      base(sc); ctx.globalCompositeOperation = 'lighter';
      glowBlob(W * (0.3 + 0.05 * Math.sin(t * 0.1)), H * 0.4, H * 0.8, sc.palette.accent, 0.2 + 0.15 * e);
      glowBlob(W * 0.75, H * (0.6 + 0.05 * Math.cos(t * 0.08)), H * 0.7, sc.palette.glow, 0.16 + 0.14 * e);
      ctx.fillStyle = sc.palette.text;
      for (let i = 0; i < 180; i++) {
        const p = P[i]; const z = ((p.z - t * 0.03 * (0.4 + e)) % 1 + 1) % 1 + 0.02;
        const x = W / 2 + ((p.x - 0.5) * W) / (z * 1.6), y = H / 2 + ((p.y - 0.5) * H) / (z * 1.6);
        if (x < 0 || x > W || y < 0 || y > H) continue;
        const s = (1.2 + (1 - z) * 5) * S * (1 + pulse * 0.6);
        ctx.globalAlpha = clamp(0.25 + (1 - z) * (0.75 + 0.25 * Math.sin(t * 3 + p.p))); ctx.fillRect(x - s / 2, y - s / 2, s, s);
      }
      ctx.globalAlpha = 1;
    },
    grid(sc, t, e, pulse) {
      base(sc); const hz = H * 0.6, cx = W / 2;
      const sr = H * 0.24 * (1 + pulse * 0.03);
      const g = ctx.createLinearGradient(0, hz - sr, 0, hz); g.addColorStop(0, sc.palette.accent); g.addColorStop(1, sc.palette.glow);
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, hz - sr * 0.15, sr, Math.PI, 0); ctx.fill();
      ctx.fillStyle = sc.palette.bg[1];
      for (let i = 0; i < 6; i++) ctx.fillRect(cx - sr, hz - sr * 0.15 - i * sr * 0.12, sr * 2, 3 * S + i * 1.5 * S);
      ctx.fillStyle = rgba('#000000', 0.6); ctx.fillRect(0, hz, W, H - hz);
      ctx.strokeStyle = rgba(sc.palette.glow, 0.45 + 0.3 * e); ctx.lineWidth = 2 * S; ctx.beginPath();
      for (let i = -22; i <= 22; i++) { ctx.moveTo(cx + i * W * 0.015, hz); ctx.lineTo(cx + i * W * 0.2, H); }
      const off = (t * (0.6 + e)) % 1;
      for (let k = 0; k < 16; k++) { const z = (k + off) / 16; const y = hz + (H - hz) * Math.pow(z, 2.4); ctx.moveTo(0, y); ctx.lineTo(W, y); }
      ctx.stroke();
    },
  };
  const drawBackground = (sc, t, e, pulse, beat) => {
    ctx.save(); (BG[sc.background] || BG.aurora)(sc, t - sc.start, e, pulse, beat); ctx.restore();
  };

  // ---------------------------------------------------------------- typography
  const fontWeight = (fam) => (/Light/.test(fam) ? 300 : 700);
  function layout(line, idx) {
    const key = `${idx}:${W}x${H}`; if (layouts.has(key)) return layouts.get(key);
    const fam = line.scene.font, wt = fontWeight(fam), anim = line.animation;
    const portrait = H > W, unit = Math.min(W, H);
    const framework = frameworkForScene(line.si ?? 0, line.scene);
    let size = unit * (anim === 'stack' ? 0.105 : 0.082) * (portrait ? 0.95 : 1);
    if (framework === 'fullBleed') size *= 1.28;
    const maxW = W * (framework === 'fullBleed' ? 0.94 : framework === 'editorial' || framework === 'lowerThird' ? 0.72 : portrait ? 0.86 : 0.8);
    const maxRows = (anim === 'stack' ? 4 : 3) + (portrait ? 3 : 0);
    let anchor = anim === 'karaoke' ? (portrait ? 0.66 : 0.72) : anim === 'typewriter' ? 0.6 : 0.5;
    if (framework === 'editorial') anchor = portrait ? 0.40 : 0.42;
    if (framework === 'lowerThird') anchor = portrait ? 0.72 : 0.76;
    if (framework === 'splitScreen') anchor = (idx % 2 ? 0.70 : 0.30);
    if (framework === 'kineticField') anchor = 0.28 + hash(idx * 4.7 + (plan.seed || 1)) * 0.44;
    if (framework === 'cards') anchor = 0.38 + hash(idx * 6.1 + (plan.seed || 1)) * 0.24;
    let rows, words;
    for (let attempt = 0; attempt < 8; attempt++) {
      words = line.words.map((w) => {
        const emph = line.emph.has(norm(w.w)); const sz = size * (emph ? 1.18 : 1);
        ctx.font = `${wt} ${sz}px ${fam}`; return { ...w, emph, size: sz, font: ctx.font, width: ctx.measureText(w.w).width };
      });
      const space = size * 0.3; rows = [[]]; let rw = 0;
      for (const w of words) {
        const forceBreak = anim === 'stack' && words.length <= 4 && rows[rows.length - 1].length;
        if (rows[rows.length - 1].length && (rw + space + w.width > maxW || forceBreak)) { rows.push([]); rw = 0; }
        rw += (rows[rows.length - 1].length ? space : 0) + w.width; rows[rows.length - 1].push(w);
      }
      if (rows.length <= maxRows && words.every((w) => w.width <= maxW)) break;
      size *= 0.88;
    }
    const space = size * 0.3, rowH = size * 1.25, total = rowH * rows.length;
    const top = H * anchor - total / 2 + rowH / 2;
    let maxRow = 0;
    rows.forEach((row, ri) => {
      const rw = row.reduce((s, w, i) => s + w.width + (i ? space : 0), 0); maxRow = Math.max(maxRow, rw);
      let x = framework === 'editorial' ? W * 0.15 - rw / 2 : W / 2 - rw / 2;
      row.forEach((w) => { w.cx = x + w.width / 2; w.cy = top + ri * rowH; w.row = ri; x += w.width + space; });
    });
    const L = { words, rows: rows.length, rowH, cy: H * anchor, width: maxRow, height: total, size, framework };
    layouts.set(key, L); return L;
  }

  function drawWord(w, x, y, alpha, scale, sc, opt = {}) {
    if (alpha <= 0.004) return;
    ctx.save(); ctx.globalAlpha = clamp(alpha); ctx.translate(x, y); if (scale !== 1) ctx.scale(scale, scale);
    ctx.font = w.font; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    if (opt.spacing) ctx.letterSpacing = `${opt.spacing}px`;
    if (opt.blur > 0.3) ctx.filter = `blur(${opt.blur}px)`;
    const color = w.emph ? sc.palette.accent : sc.palette.text;
    ctx.shadowColor = w.emph ? rgba(sc.palette.glow, 0.9) : lightText(sc) ? 'rgba(0,0,0,0.55)' : 'rgba(255,255,255,0.5)';
    ctx.shadowBlur = (w.emph ? 22 + 20 * (opt.pulse || 0) : 14) * S;
    if (opt.glitch > 0.02) {
      const g = opt.glitch * 10 * S; ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = 'rgba(255,0,80,0.8)'; ctx.fillText(w.w, -g, 0); ctx.fillStyle = 'rgba(0,220,255,0.8)'; ctx.fillText(w.w, g, g * 0.3);
      ctx.globalCompositeOperation = 'source-over';
    }
    if (opt.text !== undefined) { // typewriter: partial word, left aligned
      ctx.textAlign = 'left'; ctx.fillStyle = color; ctx.fillText(opt.text, -w.width / 2, 0);
    } else if (opt.fill !== undefined) { // karaoke: dim word + highlighted part
      ctx.fillStyle = rgba(sc.palette.text, 0.35); ctx.fillText(w.w, 0, 0);
      if (opt.fill > 0) { ctx.beginPath(); ctx.rect(-w.width / 2 - 4 * S, -w.size, (w.width + 8 * S) * opt.fill, w.size * 2); ctx.clip();
        ctx.fillStyle = w.emph ? sc.palette.accent : sc.palette.glow; ctx.fillText(w.w, 0, 0); }
    } else { ctx.fillStyle = color; ctx.fillText(w.w, 0, 0); }
    ctx.restore();
  }

  function drawLine(line, idx, t, pulse, beat) {
    const sc = line.scene, L = layout(line, idx), anim = line.animation;
    const exit = clamp((line.hide - t) / 0.35); const lineAlpha = exit; const lift = (1 - exit) * -24 * S;
    const intro = (d) => easeOut((t - line.show) / d);
    // readability scrim
    ctx.save(); ctx.globalAlpha = 0.45 * lineAlpha * clamp((t - line.show) / 0.3);
    const sg = ctx.createRadialGradient(W / 2, L.cy, 0, W / 2, L.cy, Math.max(L.width, L.height * 2) * 0.75);
    const sc0 = lightText(sc) ? '0,0,0' : '255,255,255';
    sg.addColorStop(0, `rgba(${sc0},0.75)`); sg.addColorStop(1, `rgba(${sc0},0)`); ctx.fillStyle = sg; ctx.fillRect(0, 0, W, H); ctx.restore();
    if (L.framework === 'cards') {
      ctx.save(); ctx.globalAlpha = 0.82 * lineAlpha; ctx.fillStyle = sc.palette.bg[0];
      const pad = 26 * S; ctx.fillRect(W / 2 - L.width / 2 - pad, L.cy - L.height / 2 - pad, L.width + pad * 2, L.height + pad * 2);
      ctx.strokeStyle = rgba(sc.palette.accent, 0.85); ctx.lineWidth = 2 * S; ctx.strokeRect(W / 2 - L.width / 2 - pad, L.cy - L.height / 2 - pad, L.width + pad * 2, L.height + pad * 2); ctx.restore();
    }

    ctx.save();
    let lineScale = 1 + pulse * 0.025 * sc.intensity, blurAll = 0;
    if (anim === 'perspective') { const a = intro(0.7); lineScale *= 1.45 - 0.45 * a; blurAll = (1 - a) * 8 * S; }
    lineScale = Math.min(lineScale, (W * 0.92) / Math.max(1, L.width)); // never push text off-screen
    ctx.translate(L.framework === 'editorial' ? W * 0.15 : W / 2, L.cy + lift); ctx.scale(lineScale, lineScale); ctx.translate(-(L.framework === 'editorial' ? W * 0.15 : W / 2), -L.cy);
    L.words.forEach((w, i) => {
      const lt = t - w.t; let a = 1, x = w.cx, y = w.cy, s = 1; const opt = { pulse };
      switch (anim) {
        case 'fadeUp': a = intro(0.5); y += (1 - a) * 40 * S; break;
        case 'wordPop': a = easeOut((lt + 0.1) / 0.15); s = 0.55 + 0.45 * easeBack((lt + 0.1) / 0.32); break;
        case 'typewriter': {
          const f = clamp((t - w.t) / Math.max(0.06, w.e - w.t)); if (t < w.t) a = 0;
          opt.text = w.w.slice(0, Math.max(1, Math.ceil(f * w.w.length))); break;
        }
        case 'maskReveal': {
          const p = easeOut((t - line.show - w.row * 0.12) / 0.55);
          ctx.save(); ctx.beginPath(); ctx.rect(0, w.cy - L.rowH / 2, W, L.rowH); ctx.clip();
          drawWord(w, x, y + (1 - p) * L.rowH, lineAlpha, 1, sc, opt); ctx.restore(); return;
        }
        case 'tracking': { const p = intro(1.0); a = p; opt.spacing = (1 - p) * w.size * 0.35; x = W / 2 + (w.cx - W / 2) * (1 + (1 - p) * 0.45); break; }
        case 'perspective': a = intro(0.5); opt.blur = blurAll; break;
        case 'blurIn': { const p = easeOut((lt + 0.15) / 0.5); a = p; opt.blur = (1 - p) * 16 * S; break; }
        case 'slideSplit': { const p = easeOut((lt + 0.12) / 0.38); a = p; x += (i % 2 ? 1 : -1) * (1 - p) * W * 0.15; break; }
        case 'glitch': a = lt >= -0.05 ? 1 : 0; opt.glitch = Math.max(0, 1 - (lt + 0.05) / 0.22) + (beat.strength > 0.7 ? beat.pulse * 0.6 : 0);
          if (opt.glitch > 0.3) x += (hash(Math.floor(t * 30) + i) - 0.5) * 14 * S * opt.glitch; break;
        case 'karaoke': a = intro(0.3); opt.fill = clamp((t - w.t) / Math.max(0.08, w.e - w.t)); break;
        case 'bounce': { const p = clamp((lt + 0.15) / 0.55); a = clamp(p * 4); y -= (1 - bounceOut(p)) * H * 0.22; break; }
        case 'stack': { const p = easeOut((lt + 0.1) / 0.32); a = p; x += (1 - p) * 90 * S; s = 1.12 - 0.12 * p; break; }
        default: a = intro(0.4);
      }
      drawWord(w, x, y, a * lineAlpha, s * (w.emph ? 1 + pulse * 0.06 : 1), sc, opt);
    });
    ctx.restore();
  }

  function drawTitle(text, sc, t, fadeIn, fadeOut) {
    const a = easeInOut((t - fadeIn) / 1.2) * clamp((fadeOut - t) / 0.6); if (a <= 0) return;
    let size = Math.min(W, H) * 0.085; ctx.save(); ctx.globalAlpha = a; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = `${fontWeight(sc.font)} ${size}px ${sc.font}`;
    const tw = ctx.measureText(text).width * 1.15;
    if (tw > W * 0.88) { size *= (W * 0.88) / tw; ctx.font = `${fontWeight(sc.font)} ${size}px ${sc.font}`; } ctx.letterSpacing = `${(1 - a) * size * 0.4 + size * 0.06}px`;
    ctx.shadowColor = rgba(sc.palette.glow, 0.8); ctx.shadowBlur = 30 * S; ctx.fillStyle = sc.palette.text;
    ctx.fillText(text, W / 2, H / 2);
    ctx.fillStyle = rgba(sc.palette.accent, 0.8); ctx.fillRect(W / 2 - 60 * S * a, H / 2 + size * 0.8, 120 * S * a, 3 * S);
    ctx.restore();
  }

  // ---------------------------------------------------------------- frame
  function renderAtTime(t) {
    W = canvas.width; H = canvas.height; S = Math.min(W, H) / 1080;
    t = clamp(t, 0, plan.duration);
    const si = sceneIndexAt(t), sc = scenes[si];
    const e = curveAt(plan.energy, t), beat = beatAt(t);
    const pulse = beat.pulse * sc.beat_response.pulse * (0.6 + 0.4 * beat.strength);
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; ctx.filter = 'none';
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);

    ctx.save();
    if (sc.beat_response.shake > 0 && beat.strength > 0.6) {
      const k = sc.beat_response.shake * beat.pulse * 7 * S;
      ctx.translate((hash(beat.index) - 0.5) * k, (hash(beat.index + 9) - 0.5) * k);
    }
    // background + scene transition
    const prev = scenes[si - 1], td = sc.transition_duration, p = td > 0 ? (t - sc.start) / td : 1;
    if (prev && p < 1) {
      const q = easeInOut(p);
      switch (sc.transition) {
        case 'wipe':
          drawBackground(prev, t, e, pulse, beat); ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W * q, H); ctx.clip();
          drawBackground(sc, t, e, pulse, beat); ctx.restore(); break;
        case 'zoom':
          ctx.save(); ctx.translate(W / 2, H / 2); ctx.scale(1 + q * 0.35, 1 + q * 0.35); ctx.translate(-W / 2, -H / 2);
          drawBackground(prev, t, e, pulse, beat); ctx.restore();
          ctx.save(); ctx.globalAlpha = q; ctx.translate(W / 2, H / 2); ctx.scale(1.2 - 0.2 * q, 1.2 - 0.2 * q); ctx.translate(-W / 2, -H / 2);
          drawBackground(sc, t, e, pulse, beat); ctx.restore(); break;
        case 'flash':
          drawBackground(sc, t, e, pulse, beat); ctx.fillStyle = `rgba(255,255,255,${Math.pow(1 - p, 2) * 0.85})`; ctx.fillRect(0, 0, W, H); break;
        case 'blackDip':
          drawBackground(p < 0.5 ? prev : sc, t, e, pulse, beat); ctx.fillStyle = `rgba(0,0,0,${1 - Math.abs(1 - 2 * p)})`; ctx.fillRect(0, 0, W, H); break;
        default:
          drawBackground(prev, t, e, pulse, beat); ctx.save(); ctx.globalAlpha = q; drawBackground(sc, t, e, pulse, beat); ctx.restore();
      }
    } else drawBackground(sc, t, e, pulse, beat);

    if (sc.beat_response.flash && beat.strength > 0.65) { ctx.fillStyle = rgba(sc.palette.glow, 0.12 * beat.pulse); ctx.fillRect(0, 0, W, H); }

    // vignette + grain
    const v = ctx.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, H * 1.05);
    v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,0.6)'); ctx.fillStyle = v; ctx.fillRect(0, 0, W, H);
    ctx.save(); ctx.globalAlpha = 0.045; const gi = Math.floor(t * 24);
    ctx.translate(-hash(gi) * 192, -hash(gi + 1) * 192); ctx.fillStyle = grain; ctx.fillRect(0, 0, W + 192, H + 192); ctx.restore();

    // lyrics: the most recent line whose window contains t (lines never overlap)
    const li = lastIndexLE(lines, t, 'show');
    const line = li >= 0 && t < lines[li].hide ? lines[li] : null;
    if (line) drawLine(line, li, t, pulse, beat);
    else if (scenes[0].title_card && (!lines.length || t < lines[0].show)) {
      drawTitle(scenes[0].title_card, scenes[0], t, 0.3, lines.length ? lines[0].show : Math.min(plan.duration, 8));
    }
    ctx.restore();
  }

  return { renderAtTime, sceneAt: (t) => scenes[sceneIndexAt(t)], duration: plan.duration };
}
