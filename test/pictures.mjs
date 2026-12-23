// Paints made-up landscapes, so tests and screenshots need nobody's photos.
import zlib from 'node:zlib';

const mix = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t), soft = (t) => t * t * (3 - 2 * t);
const chance = (seed) => (n) => { const x = Math.sin(n * 127.1 + seed * 311.7) * 43758.5453; return x - Math.floor(x); };
const SKIES = {
  dusk: { top: [22, 24, 52], low: [232, 138, 104], far: [146, 96, 122], near: [14, 16, 34], sun: [255, 214, 160], at: [.66, .36] },
  dawn: { top: [38, 62, 104], low: [246, 206, 170], far: [128, 142, 176], near: [18, 28, 48], sun: [255, 240, 214], at: [.3, .34] },
  night: { top: [8, 12, 30], low: [58, 76, 124], far: [44, 58, 100], near: [6, 9, 20], sun: [214, 226, 255], at: [.74, .18], stars: true },
};

export function png(w, h, pixel) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0, i = 0; y < h; y++) { i++; for (let x = 0; x < w; x++) { const c = pixel(x, y); raw[i++] = c[0]; raw[i++] = c[1]; raw[i++] = c[2]; } }
  const table = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  const part = (name, data) => { const b = Buffer.concat([Buffer.from(name), data]), out = Buffer.alloc(b.length + 8); out.writeUInt32BE(data.length, 0); b.copy(out, 4); let c = ~0; for (const v of b) c = table[(c ^ v) & 255] ^ (c >>> 8); out.writeUInt32BE(~c >>> 0, b.length + 4); return out; };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part('IHDR', head), part('IDAT', zlib.deflateSync(raw, { level: 6 })), part('IEND', Buffer.alloc(0))]);
}

// Five rows of mountains, a sun or moon, and a lake that mirrors them.
export function landscape(w, h, sky = 'dusk', seed = 1) {
  const s = SKIES[sky], r = chance(seed), shore = Math.round(h * .74), wide = w / h, rows = 5;
  const wave = (x, k) => { const i = Math.floor(x), t = soft(x - i); return r(i + k * 57) * (1 - t) + r(i + 1 + k * 57) * t; };
  const ridge = Array.from({ length: rows }, (_, k) => Float32Array.from({ length: w }, (_, x) => { const u = x / h; let v = 0, size = 1, all = 0; for (let o = 0; o < 6; o++) { v += (1 - Math.abs(wave(u * (1.5 + k * .5) * 2 ** o + k * 9, k * 7 + o) * 2 - 1)) * size; all += size; size *= .48; } return h * (.55 + k * .05) - (v / all) * h * (.26 - k * .034); }));
  const color = Array.from({ length: rows }, (_, k) => mix(s.far, s.near, k / (rows - 1)));
  const above = (x, y) => {
    for (let k = rows - 1; k >= 0; k--) if (y >= ridge[k][x]) return mix(color[k], s.low, Math.max(0, .34 - k * .07) * Math.min(1, (y - ridge[k][x]) / (h * .16)));
    const t = Math.min(1, y / (h * .5)), d = Math.hypot((x / w - s.at[0]) * wide, y / h - s.at[1]), base = mix(s.top, s.low, t ** 1.7), glow = Math.exp(-d * 5.5) * .75, disc = d < .031 ? 1 : d < .034 ? (.034 - d) / .003 : 0;
    const star = s.stars && t < .8 && r(x * 3.7 + y * 91.3) > .9994 ? .7 * (1 - t) : 0; return mix(mix(base, s.sun, Math.max(glow, disc)), [255, 255, 255], star);
  };
  return png(w, h, (x, y) => {
    const c = y < shore ? above(x, y) : (() => { const deep = (y - shore) / (h - shore), sway = Math.sin(y * .9 + Math.sin(x * .011 + y * .07) * 2.2) * (1 + deep * 9), at = Math.min(w - 1, Math.max(0, Math.round(x + sway))); return mix(above(at, Math.max(0, Math.round(shore - (y - shore) * 1.9))), s.near, .2 + deep * .45); })();
    const grain = (r(x * 1.3 + y * 7.7) - .5) * 3; return c.map((v) => Math.max(0, Math.min(255, Math.round(v + grain))));
  });
}
