// The pictures behind SI: your own, the photos Windows Spotlight has already put on this PC,
// Windows' wallpapers, and your desktop picture. Only wide ones big enough to fill a screen.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

const W = process.env.WINDIR ?? 'C:\\Windows', L = process.env.LOCALAPPDATA ?? '', A = process.env.APPDATA ?? '';
const PLACES = process.env.SI_PICTURES ? [[process.env.SI_PICTURES, 'Windows']] : [
  [path.join(A, 'Microsoft', 'Windows', 'Themes', 'TranscodedWallpaper'), 'Your desktop'],
  [path.join(L, 'Packages', 'MicrosoftWindows.Client.CBS_cw5n1h2txyewy', 'LocalCache', 'Microsoft', 'IrisService'), 'Windows Spotlight'],
  ...['ThemeA', 'ThemeB', 'ThemeC', 'ThemeD', 'Windows'].map((t) => [path.join(W, 'Web', 'Wallpaper', t), 'Windows']),
];
const files = async (p, deep = 0) => { const st = await fs.stat(p).catch(() => null); if (!st) return []; if (st.isFile()) return [{ file: p, at: st.mtimeMs, bytes: st.size }]; if (deep > 3) return []; return (await Promise.all((await fs.readdir(p).catch(() => [])).map((n) => files(path.join(p, n), deep + 1)))).flat(); };

// Width and height from the start of a JPEG, PNG or WebP. Null for anything else.
export function measure(b) {
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { type: 'image/png', w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') { const k = b.toString('latin1', 12, 16); return k === 'VP8X' ? { type: 'image/webp', w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) } : k === 'VP8 ' ? { type: 'image/webp', w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff } : { type: 'image/webp', w: 1 + (b.readUInt32LE(21) & 0x3fff), h: 1 + ((b.readUInt32LE(21) >> 14) & 0x3fff) }; }
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  for (let i = 2; i + 9 < b.length;) { if (b[i] !== 0xff) return null; const m = b[i + 1]; if (m === 0xff) { i++; continue; } if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { type: 'image/jpeg', w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) }; i += 2 + b.readUInt16BE(i + 2); }
  return null;
}
const known = new Map(); // file -> what was measured, until the file changes
async function look(f) {
  const k = f.file + f.at; if (known.has(k)) return known.get(k); let m = null, h;
  try { h = await fs.open(f.file, 'r'); const b = Buffer.alloc(Math.min(f.bytes, 262144)); await h.read(b, 0, b.length, 0); m = measure(b); } catch { } finally { await h?.close(); }
  known.set(k, m); return m;
}

export class Pictures {
  constructor(data) { this.own = path.join(data, 'pictures'); this.all = new Map(); }
  async list() {
    const found = [...(await files(this.own)).map((f) => ({ ...f, from: 'Yours' })), ...(await Promise.all(PLACES.map(async ([p, from]) => (await files(p)).filter((f) => f.bytes > 60_000).map((f) => ({ ...f, from }))))).flat()], out = [], same = new Set();
    for (const f of found) { const m = await look(f); if (!m || (f.from !== 'Yours' && (m.w < 1600 || m.w / m.h < 1.3))) continue; const twin = `${f.bytes} ${m.w} ${m.h}`; if (same.has(twin)) continue; same.add(twin); const id = f.from === 'Your desktop' ? 'desktop' : createHash('sha1').update(f.file.toLowerCase()).digest('hex').slice(0, 12); out.push({ id, from: f.from, at: Math.round(f.at) }); this.all.set(id, { file: f.file, type: m.type, own: f.from === 'Yours' }); }
    return out;
  }
  async get(id) { if (!this.all.has(id)) await this.list(); const p = this.all.get(id); return p ? { type: p.type, data: await fs.readFile(p.file) } : null; }
  async add(data) { const m = measure(data); if (!m) throw new Error('SI can use JPEG, PNG and WebP pictures.'); await fs.mkdir(this.own, { recursive: true }); await fs.writeFile(path.join(this.own, `${createHash('sha1').update(data).digest('hex').slice(0, 16)}.${m.type.split('/')[1]}`), data); }
  async remove(id) { const p = this.all.get(id); if (!p?.own) throw new Error('Only pictures you added can be removed.'); await fs.rm(p.file); this.all.delete(id); } // SI's copy; the original stays where it was
}
