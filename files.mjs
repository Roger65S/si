// Reads the names, sizes and dates of the files under each root for the map, and says
// which ones change. It never opens a file.
import fs from 'node:fs/promises';
import { watch } from 'node:fs';
import path from 'node:path';

const SKIP = /^(node_modules|\.git|\.venv|venv|__pycache__|dist|build|\.next|\.cache|\.vite|\.turbo|coverage|test-results|playwright-report)$/i;
const CLOSED = /^_?(backups?|archives?)$|^graphify-out$/i; // shown as one point: old copies would bury everything else
const DATABASE = /\.(db|sqlite3?|mdb|accdb|duckdb)$/i;
const LIMIT = 24000;
const hidden = (rel) => rel.split(/[\\/]/).some((p) => SKIP.test(p) || CLOSED.test(p));

export async function scan(roots) {
  const names = [], parents = [], kinds = [], sizes = [], times = [], databases = []; let full = false;
  const add = (name, parent, kind, size, time) => { names.push(name); parents.push(parent); kinds.push(kind); sizes.push(size); times.push(Math.round(time / 1000)); return names.length - 1; };
  for (const root of roots) {
    const top = add(path.basename(root), -1, 0, 0, 0); let layer = [[root, top]];
    while (layer.length) {
      const next = [];
      for (let i = 0; i < layer.length; i += 24) await Promise.all(layer.slice(i, i + 24).map(async ([dir, at]) => {
        let list; try { list = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
        for (const x of list) {
          if (names.length > LIMIT) { full = true; return; }
          if (x.isDirectory()) { if (SKIP.test(x.name)) continue; const me = add(x.name, at, CLOSED.test(x.name) ? 2 : 0, 0, 0); if (!CLOSED.test(x.name)) next.push([path.join(dir, x.name), me]); }
          else if (x.isFile()) { let st; try { st = await fs.stat(path.join(dir, x.name)); } catch { continue; } const me = add(x.name, at, 1, st.size, st.mtimeMs); if (DATABASE.test(x.name)) databases.push({ node: me, name: x.name, path: path.join(dir, x.name), size: st.size, at: st.mtimeMs }); }
        }
      }));
      layer = next;
    }
  }
  return { roots, names, parents, kinds, sizes, times, databases, full, at: Date.now() };
}

// Tells `say` which files changed, at most once a second.
// Gives back a way to stop.
export function follow(roots, say) {
  const changed = new Set(), open = []; let timer = null;
  for (const root of roots) {
    try {
      const w = watch(root, { recursive: true }, (_, rel) => {
        if (!rel || hidden(rel) || changed.size > 200) return;
        changed.add(path.join(root, rel));
        timer ??= setTimeout(() => { timer = null; const list = [...changed].slice(0, 40); changed.clear(); say(list); }, 1000);
      });
      w.on('error', () => { }); open.push(w);
    } catch { /* this folder can't be watched */ }
  }
  return () => { clearTimeout(timer); for (const w of open) w.close(); };
}

// A path the page may ask to show: inside a root, and really there.
export async function allowed(roots, file) {
  const real = await fs.realpath(path.resolve(String(file))).catch(() => null); if (!real) return null;
  for (const r of roots) { const rel = path.relative(await fs.realpath(r).catch(() => r), real); if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) return real; }
  return null;
}
