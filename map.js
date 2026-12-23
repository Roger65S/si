// The 3D map: every folder is a cluster of its files, and folders inside it sit around it.
// Brighter means changed more recently. Claude sessions appear where they are working.
const V = `#version 300 es
in vec3 at; in float size; in float glow; uniform mat4 view; uniform float scale; uniform float pick; out float g; out float far;
void main() { vec4 p = view * vec4(at, 1.); gl_Position = p; g = glow; float s = size * scale / p.w; far = smoothstep(3., 9., s); gl_PointSize = clamp(s, 2.6, 120.); }`;
const F = `#version 300 es
precision mediump float; in float g; in float far; uniform vec3 dim; uniform vec3 lit; out vec4 c;
void main() { // a small glass bead, lit from the top left
  vec2 p = gl_PointCoord * 2. - 1.; float d = dot(p, p); if (d > 1.) discard; vec3 n = vec3(p.x, -p.y, sqrt(1. - d)); float l = max(0., dot(n, normalize(vec3(-.45, .65, .75))));
  vec3 base = mix(dim * .7, lit, g * g * .6 + g * .3); c = vec4(base * mix(1., .34 + .72 * l, far) + pow(l, 26.) * .5 * far, 1.); }`;
const LV = `#version 300 es
in vec3 at; in float glow; uniform mat4 view; out float g; void main() { gl_Position = view * vec4(at, 1.); g = glow; }`;
const LF = `#version 300 es
precision mediump float; in float g; uniform vec3 dim; out vec4 c; void main() { c = vec4(dim, 1.) * g; }`;

const TURN = Math.PI * (3 - Math.sqrt(5));
const sphere = (i, n, spin = 0) => { const y = 1 - 2 * (i + .5) / n, r = Math.sqrt(1 - y * y), a = i * TURN + spin; return [Math.cos(a) * r, y, Math.sin(a) * r]; };
const calm = matchMedia('(prefers-reduced-motion: reduce)');

// Turns a direction by an amount that differs per folder, so no way out is favoured.
const spin = ([x, y, z], i, k) => { const a = i * 1.7 + k * 2.1, b = i * .9 + k * 1.3, ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), y2 = y * ca - z * sa, z2 = y * sa + z * ca; return [x * cb - y2 * sb, x * sb + y2 * cb, z2]; };
// How far the middle would shift, so a cluster fills out evenly instead of growing one way.
const pull = (placed, u, d) => { const m = u.map((x) => x * d); let w = 1; for (const o of placed) { w += 1; for (let k = 0; k < 3; k++) m[k] += o.p[k]; } return m.map((x) => x / w); };
// Packs each folder's contents into a ball, from the inside out, so nothing overlaps.
function arrange(t) {
  const n = t.names.length, folders = Array.from({ length: n }, () => null), files = Array.from({ length: n }, () => null), r = new Float32Array(n), beads = new Float32Array(n), local = new Float32Array(n * 3), heart = new Float32Array(n * 3), at = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { const p = t.parents[i]; if (p >= 0) ((t.kinds[i] === 1 ? files : folders)[p] ??= []).push(i); }
  for (let i = n - 1; i >= 0; i--) { // children always come after their parent
    if (t.kinds[i] === 1) { r[i] = .5; continue; }
    const own = files[i] ?? [], bead = beads[i] = .6 + Math.min(1.1, Math.cbrt(own.length + (folders[i]?.length ?? 0)) * .13), rf = bead + (own.length ? .5 + .62 * Math.cbrt(own.length) : 0), balls = [{ me: true, r: rf }, ...(folders[i] ?? []).map((c) => ({ c, r: r[c] + .25 })).sort((a, b) => b.r - a.r)], placed = [];
    const tries = balls.length > 160 ? 6 : balls.length > 50 ? 12 : 28; let R = 0;
    for (const [k, b] of balls.entries()) {
      let best = null;
      for (let j = 0; k && j < tries; j++) {
        const u = spin(sphere(j, tries), i, k); let d = 0;
        for (const o of placed) { const along = u[0] * o.p[0] + u[1] * o.p[1] + u[2] * o.p[2], gap = b.r + o.r, off = o.p[0] ** 2 + o.p[1] ** 2 + o.p[2] ** 2 - along * along; if (gap * gap > off) d = Math.max(d, along + Math.sqrt(gap * gap - off)); }
        const cost = d + (placed.length > 2 ? .35 * Math.hypot(...pull(placed, u, d)) : 0); if (!best || cost < best.cost) best = { d, u, cost };
      }
      b.p = best ? best.u.map((x) => x * best.d) : [0, 0, 0]; placed.push(b);
    }
    // The middle of the ball is the middle of what is in it.
    const mid = [0, 0, 0]; for (let s = 0, step = .5; s < 60; s++, step *= .94) { let worst = null, most = -1; for (const b of placed) { const d = Math.hypot(b.p[0] - mid[0], b.p[1] - mid[1], b.p[2] - mid[2]) + b.r; if (d > most) { most = d; worst = b; } } for (let k = 0; k < 3; k++) mid[k] += (worst.p[k] - mid[k]) * step * .3; }
    for (const b of placed) { for (let k = 0; k < 3; k++) b.p[k] -= mid[k]; R = Math.max(R, Math.hypot(...b.p) + b.r); if (b.me) heart.set(b.p, i * 3); else local.set(b.p, b.c * 3); }
    r[i] = R;
    own.forEach((f, k) => { const u = spin(sphere(k, own.length), i, 0), d = bead + .45 + (rf - bead - .45) * Math.cbrt((k + .6) / own.length); local.set([heart[i * 3] + u[0] * d, heart[i * 3 + 1] + u[1] * d, heart[i * 3 + 2] + u[2] * d], f * 3); });
  }
  const tops = []; for (let i = 0; i < n; i++) if (t.parents[i] < 0) tops.push(i);
  let x = 0; for (const i of tops) { local[i * 3] = x; x += r[i] * 2.3; }
  const center = new Float32Array(n * 3); // of each folder's ball
  for (let i = 0; i < n; i++) { const p = t.parents[i]; for (let k = 0; k < 3; k++) { center[i * 3 + k] = local[i * 3 + k] + (p >= 0 ? center[p * 3 + k] : 0); at[i * 3 + k] = center[i * 3 + k] + (t.kinds[i] === 1 ? 0 : heart[i * 3 + k]); } }
  return { at, r, beads, center, folders, files, top: tops[0] ?? 0 };
}

export class FileMap {
  constructor(canvas, over, { pick, hover }) {
    this.canvas = canvas; this.over = over; this.ink = over.getContext('2d'); this.onPick = pick; this.onHover = hover;
    const gl = this.gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: true, depth: true, powerPreference: 'low-power' });
    this.cam = { yaw: .7, pitch: .35, dist: 300, x: 0, y: 0, z: 0 }; this.to = { ...this.cam }; this.workers = []; this.rings = []; this.chosen = -1; this.near = -1; this.side = [0, 0]; this.colors = { dim: [.3, .7, .75], lit: [1, 1, 1] }; this.idle = performance.now(); this.t = null;
    if (!gl) return;
    const make = (v, f) => { const p = gl.createProgram(); for (const [k, s] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) { const x = gl.createShader(k); gl.shaderSource(x, s); gl.compileShader(x); gl.attachShader(p, x); } gl.linkProgram(p); return p; };
    this.dots = make(V, F); this.lines = make(LV, LF); this.#hands();
    new ResizeObserver(() => this.wake()).observe(canvas);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.wake(); });
  }
  get ready() { return !!this.t; }

  show(t) {
    const gl = this.gl; Object.assign(this, arrange(t)); const first = !this.t; this.t = t; if (!gl) return;
    const n = t.names.length, now = Date.now() / 1000, size = new Float32Array(n), glow = this.glow = new Float32Array(n), fresh = new Float64Array(n);
    for (let i = n - 1; i >= 0; i--) { fresh[i] = Math.max(fresh[i], t.times[i]); const p = t.parents[i]; if (p >= 0) fresh[p] = Math.max(fresh[p], fresh[i]); }
    for (let i = 0; i < n; i++) { const days = (now - fresh[i]) / 86400, folder = t.kinds[i] !== 1; glow[i] = !fresh[i] ? .16 : days < 1 ? 1 : days < 7 ? .74 : days < 30 ? .5 : days < 180 ? .3 : .17; size[i] = folder ? this.beads[i] * 2 : .62 + Math.min(.6, Math.cbrt(t.sizes[i] / 1e6) * .14); }
    this.fresh = fresh;
    const pairs = [], shine = []; for (let i = 0; i < n; i++) { const p = t.parents[i]; if (p < 0 || t.kinds[i] === 1) continue; for (const j of [p, i]) pairs.push(this.at[j * 3], this.at[j * 3 + 1], this.at[j * 3 + 2]); const a = .1 + .26 * Math.min(glow[i], 1); shine.push(a, a); }
    const put = (program, name, data, width, b) => { gl.bindBuffer(gl.ARRAY_BUFFER, b ?? gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); const l = gl.getAttribLocation(program, name); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, width, gl.FLOAT, false, 0, 0); return b; };
    if (this.va) { gl.deleteVertexArray(this.va); gl.deleteVertexArray(this.vl); }
    this.va = gl.createVertexArray(); gl.bindVertexArray(this.va); put(this.dots, 'at', this.at, 3); put(this.dots, 'size', size, 1); this.glowBuffer = gl.createBuffer(); put(this.dots, 'glow', glow, 1, this.glowBuffer);
    this.vl = gl.createVertexArray(); gl.bindVertexArray(this.vl); put(this.lines, 'at', new Float32Array(pairs), 3); put(this.lines, 'glow', new Float32Array(shine), 1); this.pairs = pairs.length / 3;
    this.paths = null; if (first) { this.home(true); if (!calm.matches) { this.cam.dist = this.to.dist * 1.9; this.cam.yaw -= .9; } } this.wake();
  }
  // ---- Finding things
  path(i) { const p = []; for (; i >= 0; i = this.t.parents[i]) p.unshift(i); const root = this.t.roots[this.#rootOf(p[0])]; return [root, ...p.slice(1).map((x) => this.t.names[x])].join('\\'); }
  #rootOf(top) { let k = 0; for (let i = 0; i < top; i++) if (this.t.parents[i] < 0) k++; return k; }
  find(path) { // the point for a path, or the nearest folder above it
    if (!this.t) return -1; const want = String(path).replaceAll('/', '\\').toLowerCase(); let at = -1, k = 0, rest = '';
    for (let i = 0; i < this.t.names.length && k < this.t.roots.length; i++) if (this.t.parents[i] < 0) { const r = this.t.roots[k++].toLowerCase(); if (want === r || want.startsWith(r + '\\')) { at = i; rest = want.slice(r.length + 1); break; } }
    if (at < 0) return -1;
    for (const part of rest.split('\\').filter(Boolean)) { const next = [...(this.folders[at] ?? []), ...(this.files[at] ?? [])].find((c) => this.t.names[c].toLowerCase() === part); if (next === undefined) break; at = next; }
    return at;
  }
  search(words, most = 40) {
    const w = words.toLowerCase().split(/\s+/).filter(Boolean), found = []; if (!w.length || !this.t) return found;
    for (let i = 0; i < this.t.names.length; i++) { const n = this.t.names[i].toLowerCase(); if (w.every((x) => n.includes(x))) found.push(i); }
    return found.sort((a, b) => (this.t.kinds[a] === 1) - (this.t.kinds[b] === 1) || this.fresh[b] - this.fresh[a]).slice(0, most);
  }
  // ---- Moving
  home(now) { if (!this.t) return; const c = this.center, i = this.top; Object.assign(this.to, { x: c[i * 3], y: c[i * 3 + 1], z: c[i * 3 + 2], dist: this.r[i] * 1.95 }); if (now) Object.assign(this.cam, this.to); this.far = this.r[i] * 6; this.wake(); }
  fly(i, close) { if (i < 0 || !this.t) return; const file = this.t.kinds[i] === 1, p = file ? this.at : this.center; Object.assign(this.to, { x: p[i * 3], y: p[i * 3 + 1], z: p[i * 3 + 2], dist: Math.max(8, close ?? (file ? this.r[this.t.parents[i]] * 1.3 : this.r[i] * 2.7)) }); this.wake(); }
  choose(i) { this.chosen = i; this.wake(); }
  setWorkers(list) { this.workers = list.map((w) => { const spots = [...new Set(w.files.map((f) => this.find(f)).filter((i) => i >= 0 && this.t.parents[i] >= 0))], old = this.workers.find((x) => x.id === w.id); return { ...w, spots, p: old?.p }; }).filter((w) => w.spots.length); this.wake(); }
  touch(paths) { for (const p of paths) { const i = this.find(p); if (i < 0) continue; this.rings.push({ i, t: performance.now() }); if (this.glow && this.gl) { this.glow[i] = 1; this.fresh[i] = Date.now() / 1000; this.lit = true; } } this.rings = this.rings.slice(-60); this.wake(); }
  tint(dim, lit) { this.colors = { dim, lit }; this.wake(); }
  aside(left, right) { this.side = [left, right]; this.wake(); }

  #hands() {
    const c = this.canvas, down = new Map(); let moved = 0, last = null;
    c.addEventListener('pointerdown', (e) => { c.setPointerCapture(e.pointerId); down.set(e.pointerId, 1); moved = 0; last = [e.clientX, e.clientY]; c.classList.add('held'); this.idle = performance.now(); });
    c.addEventListener('pointermove', (e) => {
      if (!down.size) { const i = this.at2d(e.clientX, e.clientY); if (i !== this.near) { this.near = i; c.classList.toggle('over', i >= 0); this.onHover?.(i); this.wake(); } return; }
      const dx = e.clientX - last[0], dy = e.clientY - last[1]; last = [e.clientX, e.clientY]; moved += Math.abs(dx) + Math.abs(dy);
      if (e.shiftKey || e.buttons & 2) this.#slide(dx, dy); else { this.to.yaw -= dx * .006; this.to.pitch = Math.max(-1.45, Math.min(1.45, this.to.pitch + dy * .006)); this.cam.yaw = this.to.yaw; this.cam.pitch = this.to.pitch; }
      this.idle = performance.now(); this.wake();
    });
    const up = (e) => { down.delete(e.pointerId); c.classList.remove('held'); if (e.type === 'pointerup' && moved < 5 && e.button === 0) this.onPick?.(this.at2d(e.clientX, e.clientY)); };
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up); c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('pointerleave', () => { if (this.near >= 0) { this.near = -1; this.onHover?.(-1); this.wake(); } });
    c.addEventListener('wheel', (e) => { e.preventDefault(); this.zoom(Math.exp(Math.max(-120, Math.min(120, e.deltaY)) * .0016)); }, { passive: false });
    c.addEventListener('keydown', (e) => { const k = { ArrowLeft: [.15, 0], ArrowRight: [-.15, 0], ArrowUp: [0, .12], ArrowDown: [0, -.12] }[e.key]; if (k) { this.to.yaw += k[0]; this.to.pitch = Math.max(-1.45, Math.min(1.45, this.to.pitch + k[1])); } else if (e.key === '+' || e.key === '=') this.zoom(.8); else if (e.key === '-') this.zoom(1.25); else if (e.key === 'Home') this.home(); else return; e.preventDefault(); this.idle = performance.now(); this.wake(); });
  }
  zoom(by) { this.to.dist = Math.max(4, Math.min(this.far ?? 2000, this.to.dist * by)); this.idle = performance.now(); this.wake(); }
  #slide(dx, dy) { const { yaw, pitch, dist } = this.cam, k = dist * .0016, r = [Math.cos(yaw), 0, -Math.sin(yaw)], u = [-Math.sin(yaw) * Math.sin(pitch), Math.cos(pitch), -Math.cos(yaw) * Math.sin(pitch)]; for (const [n, a] of ['x', 'y', 'z'].entries()) { this.to[a] += (-r[n] * dx + u[n] * dy) * k; this.cam[a] = this.to[a]; } }

  // ---- Drawing
  #matrix(w, h) {
    const { yaw, pitch, dist, x, y, z } = this.cam, cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), f = 1 / Math.tan(.42), aspect = w / h, near = Math.max(.5, dist * .02), far = Math.max(1200, dist * 6);
    const R = [cy, 0, -sy, -sy * sp, cp, -cy * sp, sy * cp, sp, cy * cp], T = [0, 1, 2].map((i) => -(R[i * 3] * x + R[i * 3 + 1] * y + R[i * 3 + 2] * z)); T[2] -= dist;
    const ox = (this.side[0] - this.side[1]) / w, a = (far + near) / (near - far), b = 2 * far * near / (near - far), m = new Float32Array(16), room = Math.min(1, (w - this.side[0] - this.side[1]) / h), F1 = f * Math.max(.55, room);
    for (let c = 0; c < 3; c++) { m[c * 4] = F1 / aspect * R[c] - ox * R[6 + c]; m[c * 4 + 1] = F1 * R[3 + c]; m[c * 4 + 2] = a * R[6 + c]; m[c * 4 + 3] = -R[6 + c]; }
    m[12] = F1 / aspect * T[0] - ox * T[2]; m[13] = F1 * T[1]; m[14] = a * T[2] + b; m[15] = -T[2]; this.zoomed = F1; return m;
  }
  #spot(i, p = this.at) { const m = this.m, x = p[i * 3], y = p[i * 3 + 1], z = p[i * 3 + 2], w = m[3] * x + m[7] * y + m[11] * z + m[15]; if (w < .6) return null; return [((m[0] * x + m[4] * y + m[8] * z + m[12]) / w * .5 + .5) * this.w, (.5 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / w * .5) * this.h, w]; }
  at2d(cx, cy) {
    if (!this.m || !this.t) return -1; const b = this.canvas.getBoundingClientRect(), x = cx - b.left, y = cy - b.top; let best = -1, score = 15;
    for (const l of this.labels ?? []) if (x > l[0] && x < l[2] && y > l[1] && y < l[3]) return l[4];
    for (let i = 0; i < this.t.names.length; i++) { const p = this.#spot(i); if (!p) continue; const d = Math.hypot(p[0] - x, p[1] - y); if (d > 15) continue; const s = d - (this.t.kinds[i] === 1 ? 0 : 5) + p[2] / this.cam.dist * 2; if (s < score) { score = s; best = i; } }
    return best;
  }
  wake() { if (!this.running && this.gl) { this.running = true; this.before = performance.now(); requestAnimationFrame((t) => this.#draw(t)); } }
  #draw(now) {
    this.running = false; if (document.hidden || !this.t) return;
    const gl = this.gl, c = this.canvas, dpr = Math.min(2, devicePixelRatio || 1), w = this.w = c.clientWidth, h = this.h = c.clientHeight, dt = Math.min(.05, (now - this.before) / 1000); this.before = now; if (!w || !h) return;
    for (const x of [c, this.over]) if (x.width !== Math.round(w * dpr) || x.height !== Math.round(h * dpr)) { x.width = Math.round(w * dpr); x.height = Math.round(h * dpr); }
    let moving = false; const k = calm.matches ? 1 : 1 - Math.exp(-dt * 5.5);
    for (const a in this.to) { const d = this.to[a] - this.cam[a]; if (Math.abs(d) > (a === 'yaw' || a === 'pitch' ? .0004 : this.cam.dist * .0004)) { this.cam[a] += d * k; moving = true; } else this.cam[a] = this.to[a]; }
    // It turns slowly for a minute after you touch it, then rests to save power.
    const quiet = now - this.idle, turn = !calm.matches && this.near < 0 && this.chosen < 0 && quiet > 2500 && quiet < 60_000; const easing = moving; if (turn) { this.to.yaw += dt * .035; this.cam.yaw += dt * .035; moving = true; }
    const m = this.m = this.#matrix(w, h); gl.viewport(0, 0, c.width, c.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST);
    if (this.lit) { gl.bindBuffer(gl.ARRAY_BUFFER, this.glowBuffer); gl.bufferData(gl.ARRAY_BUFFER, this.glow, gl.STATIC_DRAW); this.lit = false; }
    const set = (p) => { gl.useProgram(p); gl.uniformMatrix4fv(gl.getUniformLocation(p, 'view'), false, m); gl.uniform3fv(gl.getUniformLocation(p, 'dim'), this.colors.dim); };
    set(this.dots); gl.uniform1f(gl.getUniformLocation(this.dots, 'scale'), h * dpr * this.zoomed * .5); gl.uniform3fv(gl.getUniformLocation(this.dots, 'lit'), this.colors.lit); gl.bindVertexArray(this.va); gl.disable(gl.BLEND); gl.drawArrays(gl.POINTS, 0, this.t.names.length);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.depthMask(false); set(this.lines); gl.bindVertexArray(this.vl); gl.drawArrays(gl.LINES, 0, this.pairs); gl.depthMask(true);
    const live = this.#write(now, dpr, dt);
    if (moving || live) { // full speed only while you move it; slower for turning, and slowest for a beating light
      this.running = true; const rest = easing || this.canvas.classList.contains('held') ? 0 : turn || live === 'fast' ? 26 : 90; if (rest) setTimeout(() => requestAnimationFrame((t) => this.#draw(t)), rest); else requestAnimationFrame((t) => this.#draw(t)); }
  }
  #write(now, dpr, dt) { // names, sessions and changes, on the layer above the points
    const g = this.ink, { w, h, t } = this; g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h); let live = false; const boxes = [], inside = (b) => b[0] > this.side[0] - 30 && b[2] < w - this.side[1] + 30 && b[1] > 62 && b[3] < h - 6, free = (b) => boxes.every((o) => b[2] < o[0] || b[0] > o[2] || b[3] < o[1] || b[1] > o[3]); this.labels = [];
    this.rings = this.rings.filter((r) => now - r.t < 2200);
    for (const r of this.rings) { const p = this.#spot(r.i), a = (now - r.t) / 2200; if (!p) continue; live = 'fast'; g.strokeStyle = `rgb(255 255 255 / ${(1 - a) * .9})`; g.lineWidth = 1.5; g.beginPath(); g.arc(p[0], p[1], 4 + (calm.matches ? 8 : 26 * (1 - (1 - a) ** 3)), 0, 7); g.stroke(); }
    const name = (text, x, y, font, color, i, always) => { g.font = font; const wide = g.measureText(text).width, b = [x - wide / 2 - 5, y - 10, x + wide / 2 + 5, y + 10]; if (!inside(b) || (!always && !free(b))) return false; boxes.push(b); this.labels.push([...b, i]); g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineWidth = 4; g.lineJoin = 'round'; g.strokeStyle = 'rgb(3 12 15 / .75)'; g.strokeText(text, x, y); g.fillStyle = color; g.fillText(text, x, y); return true; };
    const F1 = '600 14px Bahnschrift, "Segoe UI"', F2 = '400 12.5px "Segoe UI Variable Text", "Segoe UI"', short = (s, n = 30) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
    const signs = []; for (const x of this.workers) {
      const s = this.#spot(x.spots[0]); if (!s) continue; const goal = [s[0], s[1] - 54]; g.font = F1; const half = g.measureText(short(x.name)).width / 2 + 8; for (let n = 0; n < 8; n++) { const hit = signs.find((o) => Math.abs(o[0] - goal[0]) < o[2] + half && Math.abs(o[1] - goal[1]) < 44); if (!hit) break; goal[1] = hit[1] - 45; } signs.push([...goal, half]); if (!x.p || calm.matches) x.p = goal; else { const e = 1 - Math.exp(-dt * 6); x.p = [x.p[0] + (goal[0] - x.p[0]) * e, x.p[1] + (goal[1] - x.p[1]) * e]; if (Math.hypot(goal[0] - x.p[0], goal[1] - x.p[1]) > 1) live = 'fast'; }
      const [px, py] = x.p; g.strokeStyle = x.color; g.lineCap = 'round';
      x.spots.slice(0, 6).forEach((i, k) => { const p = this.#spot(i); if (!p) return; g.globalAlpha = (x.working ? .85 : .4) * (1 - k * .15); g.lineWidth = k ? 1 : 2; g.beginPath(); g.moveTo(px, py); g.quadraticCurveTo(px, (py + p[1]) / 2, p[0], p[1]); g.stroke(); g.fillStyle = x.color; g.beginPath(); g.arc(p[0], p[1], k ? 2.5 : 4, 0, 7); g.fill(); }); g.globalAlpha = 1;
      const beat = x.working && !calm.matches ? .5 + .5 * Math.sin(now / 420) : 0; if (x.working) { live ||= !calm.matches; g.globalAlpha = .22 + .16 * beat; g.fillStyle = x.color; g.beginPath(); g.arc(px, py, 13 + 4 * beat, 0, 7); g.fill(); g.globalAlpha = 1; }
      g.fillStyle = x.color; g.beginPath(); g.arc(px, py, 7, 0, 7); g.fill(); boxes.push([px - 14, py - 14, px + 14, py + 14]);
      name(short(x.name), px, py - 24, F1, '#fff', x.spots[0], true);
    }
    for (const i of [this.chosen, this.near]) if (i >= 0) { const p = this.#spot(i); if (!p) continue; g.strokeStyle = '#fff'; g.lineWidth = 2; g.beginPath(); g.arc(p[0], p[1], Math.max(8, Math.min(26, 1.6 * h * this.zoomed / p[2])), 0, 7); g.stroke(); name(short(t.names[i], 46), p[0], p[1] + 26, F1, '#fff', i, true); }
    // Folder names: the ones that take up the most room on screen come first.
    const seen = []; for (let i = 0; i < t.names.length; i++) { if (t.kinds[i] === 1 || t.parents[i] < 0 || i === this.chosen || i === this.near) continue; const p = this.#spot(i, this.center); if (!p) continue; const big = this.r[i] * h * this.zoomed * .5 / p[2]; if (big > 24 && big < h * .9) seen.push([big, i, p]); }
    let left = 26; for (const [big, i, p] of seen.sort((a, b) => b[0] - a[0]).slice(0, 90)) { if (!left) break; if (name(short(t.names[i]), p[0], p[1], big > 70 ? F1 : F2, `rgb(245 250 250 / ${big > 70 ? .96 : .8})`, i)) left--; }
    return live;
  }
}
