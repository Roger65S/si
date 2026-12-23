// Shows a file inside SI: pictures, PDFs, video, web pages, writing and code as they are, and the
// words of Word, PowerPoint and Excel files. Nothing is changed and nothing leaves this PC.
import fs from 'node:fs';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { randomUUID } from 'node:crypto';

const MB = 1048576, ext = (f) => path.extname(f).slice(1).toLowerCase(), local = (f) => /^[a-z]:[\\/]/i.test(f); // network addresses are never opened
const TYPES = { pdf: 'application/pdf', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', ogg: 'audio/ogg', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml', ico: 'image/x-icon', html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', json: 'application/json', woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf', txt: 'text/plain; charset=utf-8', csv: 'text/plain; charset=utf-8' };
const KIND = { png: 'picture', jpg: 'picture', jpeg: 'picture', webp: 'picture', gif: 'picture', pdf: 'pdf', mp4: 'video', webm: 'video', mov: 'video', mp3: 'sound', wav: 'sound', m4a: 'sound', ogg: 'sound', html: 'page', htm: 'page', svg: 'page', docx: 'office', pptx: 'office', xlsx: 'office', md: 'writing', csv: 'table' };
const RUNS = /^(docx?|xlsx?|pptx?|pdf|txt|md|csv|html?|png|jpe?g|webp|gif|svg|mp4|mov|webm|mp3|wav|m4a|json|rtf|odt|ods)$/; // files that open in a program; never programs themselves

function unzip(b, want) { // the few parts of an Office file that hold its words
  const end = b.lastIndexOf('PK\x05\x06', b.length, 'latin1'), out = new Map(); if (end < 0) return out; let at = b.readUInt32LE(end + 16);
  for (let n = b.readUInt16LE(end + 10); n-- && b.readUInt32LE(at) === 0x02014b50;) {
    const how = b.readUInt16LE(at + 10), size = b.readUInt32LE(at + 20), full = b.readUInt32LE(at + 24), l = b.readUInt16LE(at + 28), name = b.toString('utf8', at + 46, at + 46 + l), from = b.readUInt32LE(at + 42);
    if (want.test(name) && full < 60 * MB) { const s = from + 30 + b.readUInt16LE(from + 26) + b.readUInt16LE(from + 28), d = b.subarray(s, s + size); out.set(name, (how ? inflateRawSync(d, { maxOutputLength: 60 * MB }) : d).toString('utf8')); }
    at += 46 + l + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32);
  } return out;
}
const clean = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, '&'), number = (s) => Number(/(\d+)\.xml$/.exec(s)?.[1] ?? 0), row = (l) => `| ${l.map((c) => String(c ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ')).join(' | ')} |`, table = (l) => { const n = Math.max(1, ...l.map((r) => r.length)), pad = l.map((r) => Array.from({ length: n }, (_, i) => r[i] ?? '')); return [row(pad[0]), `|${'---|'.repeat(n)}`, ...pad.slice(1).map(row)].join('\n'); };
function words(kind, b) {
  if (kind === 'docx') {
    const x = unzip(b, /^word\/document\.xml$/).get('word/document.xml') ?? '', para = (p) => clean([...p.matchAll(/<w:t(?![a-zA-Z-])(?:\s[^>]*)?(?<!\/)>([^<]*)|<w:(tab|br)\b/g)].map((m) => (m[2] ? ' ' : m[1])).join('')).trim(), out = [];
    for (const m of x.matchAll(/<w:tbl>[\s\S]*?<\/w:tbl>|<w:p[ >][\s\S]*?<\/w:p>/g)) { if (m[0].startsWith('<w:tbl>')) { const l = [...m[0].matchAll(/<w:tr[ >][\s\S]*?<\/w:tr>/g)].map((r) => [...r[0].matchAll(/<w:tc>[\s\S]*?<\/w:tc>/g)].map((c) => [...c[0].matchAll(/<w:p[ >][\s\S]*?<\/w:p>/g)].map((p) => para(p[0])).join(' '))); if (l.length) out.push(table(l)); continue; } const t = para(m[0]); if (!t) continue; const h = /<w:pStyle w:val="(Heading|Title)(\d?)/.exec(m[0]); out.push(h ? `${h[2] > 1 ? '###' : '##'} ${t}` : /<w:numPr>/.test(m[0]) ? `- ${t}` : t); }
    return out.join('\n\n').replace(/\n\n- /g, '\n- ');
  }
  if (kind === 'pptx') return [...unzip(b, /^ppt\/slides\/slide\d+\.xml$/)].sort((a, b) => number(a[0]) - number(b[0])).map(([, x], i) => `## Slide ${i + 1}\n\n${[...x.matchAll(/<a:p>[\s\S]*?<\/a:p>/g)].map((p) => clean([...p[0].matchAll(/<a:t>([^<]*)/g)].map((m) => m[1]).join(''))).filter((t) => t.trim()).join('\n\n')}`).join('\n\n');
  const all = unzip(b, /^xl\/(sharedStrings|workbook|worksheets\/sheet\d+)\.xml$/), shared = [...(all.get('xl/sharedStrings.xml') ?? '').matchAll(/<si>[\s\S]*?<\/si>/g)].map((m) => clean([...m[0].matchAll(/<t(?:\s[^>]*)?>([^<]*)/g)].map((t) => t[1]).join(''))), names = [...(all.get('xl/workbook.xml') ?? '').matchAll(/<sheet [^>]*name="([^"]*)"/g)].map((m) => clean(m[1])), col = (r) => [...r.replace(/\d/g, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
  return [...all].filter(([k]) => k.startsWith('xl/worksheets/')).sort((a, b) => number(a[0]) - number(b[0])).slice(0, 8).map(([, x], i) => { const l = [...x.matchAll(/<row[ >][\s\S]*?<\/row>/g)].slice(0, 300).map((r) => { const c = []; for (const m of r[0].matchAll(/<c r="([A-Z]+\d+)"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) { const v = /<v>([^<]*)/.exec(m[3] ?? '')?.[1], at = col(m[1]); if (at < 40) c[at] = /t="s"/.test(m[2]) ? shared[v] : /t="inlineStr"/.test(m[2]) ? clean([...(m[3] ?? '').matchAll(/<t(?:\s[^>]*)?>([^<]*)/g)].map((t) => t[1]).join('')) : clean(v ?? ''); } return Array.from(c, (y) => y ?? ''); }); return `## ${names[i] ?? 'Sheet ' + (i + 1)}\n\n${l.length ? table(l) : 'Empty'}`; }).join('\n\n');
}
const cells = (t) => { const out = [[]]; let c = '', q = false; for (let i = 0; i < t.length && out.length < 400; i++) { const x = t[i]; if (q) { if (x === '"' && t[i + 1] === '"') { c += '"'; i++; } else if (x === '"') q = false; else c += x; } else if (x === '"') q = true; else if (x === ',') { out.at(-1).push(c); c = ''; } else if (x === '\n') { out.at(-1).push(c.replace(/\r$/, '')); c = ''; out.push([]); } else c += x; } if (c) out.at(-1).push(c); return out.filter((r) => r.length); };

const sites = new Map(); // a web page's folder, under a name nobody can guess
export async function preview(file) {
  if (!local(file)) return null; const f = path.win32.normalize(file), st = await fs.promises.stat(f).catch(() => null); if (!st) return null; const o = { path: f, name: path.basename(f), size: st.size, at: st.mtimeMs, opens: RUNS.test(ext(f)) }; if (!st.isFile()) return { ...o, kind: 'folder', opens: false };
  const kind = KIND[ext(f)], raw = '/raw?path=' + encodeURIComponent(f);
  if (kind === 'picture') return { ...o, kind, url: '/image?path=' + encodeURIComponent(f) }; if (['pdf', 'video', 'sound'].includes(kind)) return { ...o, kind, url: raw };
  if (kind === 'page') { const dir = path.dirname(f); let id = [...sites].find(([, d]) => d === dir)?.[0]; if (!id) { sites.set(id = randomUUID(), dir); if (sites.size > 30) sites.delete(sites.keys().next().value); } return { ...o, kind, url: `/site/${id}/${encodeURIComponent(o.name)}` }; }
  if (kind === 'office') { if (st.size > 80 * MB) return { ...o, kind: 'other' }; try { const text = words(ext(f), await fs.promises.readFile(f)); return { ...o, kind: 'words', text: text.slice(0, 400_000) }; } catch { return { ...o, kind: 'other' }; } }
  const h = await fs.promises.open(f), b = Buffer.alloc(Math.min(st.size, 500_000)); try { await h.read(b, 0, b.length, 0); } finally { await h.close(); } if (b.subarray(0, 8000).includes(0)) return { ...o, kind: 'other' };
  const text = b.toString('utf8'), part = st.size > b.length; return kind === 'table' ? { ...o, kind: 'words', text: table(cells(text)), csv: true, part } : { ...o, kind: kind ?? 'text', text, part };
}
export function site(url) { // a file beside a web page that is open in a preview
  const [, , id, ...rest] = url.split('/'), dir = sites.get(id); if (!dir) return null; let f; try { f = path.resolve(dir, ...rest.map(decodeURIComponent)); } catch { return null; } return f.startsWith(dir + path.sep) && !f.slice(dir.length).includes(':') ? f : null;
}
export function send(req, res, f, head = {}) { // whole, or the part a video player asks for
  const st = local(f) ? fs.statSync(f, { throwIfNoEntry: false }) : null, type = TYPES[ext(f)]; if (!st?.isFile() || !type) return res.writeHead(404).end();
  const r = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? ''), from = r ? (r[1] ? +r[1] : Math.max(0, st.size - +r[2])) : 0, to = r && r[1] && r[2] ? Math.min(+r[2], st.size - 1) : st.size - 1; if (from > to && st.size) return res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }).end();
  res.writeHead(r ? 206 : 200, { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Length': st.size ? to - from + 1 : 0, ...(r ? { 'Content-Range': `bytes ${from}-${to}/${st.size}` } : {}), ...head }); if (!st.size) return res.end(); const s = fs.createReadStream(f, { start: from, end: to }); s.on('error', () => res.destroy()); res.on('close', () => s.destroy()); s.pipe(res);
}
export const opens = (f) => local(f) && RUNS.test(ext(f)) && !!fs.statSync(f, { throwIfNoEntry: false })?.isFile();
export const there = (f) => local(f) && !f.includes('"') && fs.existsSync(f);
