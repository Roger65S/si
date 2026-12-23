// Looks through files for Glob and Grep. It runs beside the chat, so a search that never ends can be stopped.
import fs from 'node:fs';
import path from 'node:path';
import { parentPort, workerData, isMainThread, Worker } from 'node:worker_threads';

const SKIP = new Set(['node_modules', '.git', '.hg', '.svn', '__pycache__', '.venv', 'venv', '.next', '.cache', '.ssh', '.gnupg', '.aws', '.azure', '.kube']), MOST = 200_000, WIN = process.platform === 'win32';
const TYPES = { js: 'js,mjs,cjs,jsx', ts: 'ts,tsx,mts,cts', py: 'py,pyi', rust: 'rs', go: 'go', java: 'java', c: 'c,h', cpp: 'cpp,cc,cxx,hpp,hh,h', cs: 'cs', css: 'css,scss,less', html: 'html,htm', json: 'json', md: 'md,markdown', yaml: 'yaml,yml', sh: 'sh,bash', php: 'php', rb: 'rb', sql: 'sql', xml: 'xml' };
// **, *, ?, [abc] and {a,b}, as people write them.
export function globRe(glob) {
  let out = '', deep = 0; const g = String(glob).replaceAll('\\', '/').replace(/^\.\//, '');
  for (let i = 0; i < g.length; i++) { const c = g[i]; if (c === '*') { if (g[i + 1] === '*') { i++; if (g[i + 1] === '/') { i++; out += '(?:[^/]+/)*'; } else out += '.*'; } else out += '[^/]*'; } else if (c === '?') out += '[^/]'; else if (c === '[' && g.indexOf(']', i + 2) > 0) { const e = g.indexOf(']', i + 2); out += '[' + g.slice(i + 1, e).replace(/^!/, '^').replaceAll('\\', '') + ']'; i = e; } else if (c === '{' && g.indexOf('}', i) > 0) { out += '(?:'; deep++; } else if (c === '}' && deep) { out += ')'; deep--; } else if (c === ',' && deep) out += '|'; else out += c.replace(/[\\^$.|+()[\]{}*?]/g, '\\$&'); }
  return new RegExp(`^${out}$`, WIN ? 'i' : '');
}
const matcher = (glob) => { const all = String(glob).split(/\s+(?![^{]*\})/).filter(Boolean).map((g) => { const r = globRe(g), bare = !g.replaceAll('\\', '/').includes('/'); return (rel) => r.test(rel) || (bare && r.test(rel.split('/').pop())); }); return (rel) => all.some((f) => f(rel)); };
// Links are never followed, so nothing outside the folder is reached.
function* walk(root, all = false) {
  const st = fs.statSync(root); if (st.isFile()) { yield [root, path.basename(root)]; return; } const left = [['', root]]; let n = 0;
  while (left.length) { const [rel, dir] = left.pop(); let l; try { l = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; } for (const e of l.sort((a, b) => (a.name < b.name ? 1 : -1))) { if (++n > MOST) return; const r = rel ? `${rel}/${e.name}` : e.name, f = path.join(dir, e.name); if (e.isDirectory()) { if (all || !SKIP.has(e.name)) left.push([r, f]); } else if (e.isFile()) yield [f, r]; } }
}
function glob({ root, pattern, most }) {
  const ok = matcher(pattern), found = []; let n = 0; for (const [f, rel] of walk(root, /node_modules|\.git\b/.test(pattern))) if (ok(rel)) { n++; let at = 0; try { at = fs.statSync(f).mtimeMs; } catch { } found.push([at, f]); if (found.length > 20_000) break; }
  return { files: found.sort((a, b) => b[0] - a[0]).slice(0, most).map((x) => x[1]), total: n };
}
function grep({ root, pattern, glob: g, type, output_mode: mode = 'files_with_matches', '-i': i, '-A': after, '-B': before, '-C': around, multiline, most }) {
  let re, plain = false; const flags = (i ? 'i' : '') + (multiline ? 'gms' : ''); try { re = new RegExp(pattern, flags); } catch { re = new RegExp(pattern.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&'), flags); plain = true; }
  const ok = g ? matcher(g) : () => true, ends = TYPES[type]?.split(',') ?? (type ? [type] : null), lines = [], files = []; let total = 0, big = 0; const b = around ?? before ?? 0, a = around ?? after ?? 0, show = (s) => (s.length > 300 ? s.slice(0, 300) + '…' : s);
  for (const [f, rel] of walk(root)) {
    if (!ok(rel) || (ends && !ends.includes(path.extname(f).slice(1).toLowerCase()))) continue; let buf; try { if (fs.statSync(f).size > 20 * 1048576) { big++; continue; } buf = fs.readFileSync(f); } catch { continue; } let text = buf[0] === 0xff && buf[1] === 0xfe ? buf.toString('utf16le', 2) : buf.subarray(0, 8000).includes(0) ? null : buf.toString('utf8'); if (text === null) continue;
    let hits = []; const l = text.split(/\r?\n/); if (multiline) { for (const m of text.matchAll(re)) hits.push(text.slice(0, m.index).split('\n').length - 1); } else for (let k = 0; k < l.length; k++) if (re.test(l[k])) hits.push(k); if (!hits.length) continue; total += hits.length; files.push([f, hits.length]);
    if (mode === 'content' && lines.length < most * 3) { let last = -1; for (const h of hits) for (let k = Math.max(last + 1, h - b); k <= Math.min(l.length - 1, h + a); k++) { lines.push(`${f}:${k + 1}:${show(l[k])}`); last = k; } } if (mode !== 'content' && files.length > 5000) break;
  }
  return { mode, files, lines, total, plain, big };
}
if (!isMainThread && parentPort && workerData?.si) { try { parentPort.postMessage({ ok: workerData.job === 'glob' ? glob(workerData) : grep(workerData) }); } catch (e) { parentPort.postMessage({ no: e.message }); } }

export function search(job, signal, ms = 20_000) {
  return new Promise((done, fail) => {
    const w = new Worker(new URL(import.meta.url), { workerData: { ...job, si: true }, resourceLimits: { maxOldGenerationSizeMb: 512 } }), end = (f, x) => { clearTimeout(t); signal?.removeEventListener('abort', stop); w.terminate(); f(x); }, stop = () => end(fail, new Error('Stopped.')), t = setTimeout(() => end(fail, new Error('The search took too long. Use a simpler pattern or a smaller folder.')), ms);
    signal?.addEventListener('abort', stop, { once: true }); w.once('message', (m) => (m.ok ? end(done, m.ok) : end(fail, new Error(m.no)))); w.once('error', () => end(fail, new Error('The search was too big. Use a smaller folder.')));
  });
}
