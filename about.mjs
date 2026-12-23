// What the side panel says about one chat: what it made, what is running, how many tokens it
// used, a rough time left, and the instructions, memories and connectors that go with it.
// A chat is read from start to end once; after that only what was added.
import fs from 'node:fs/promises';
import path from 'node:path';
import { where, plan, part, helpers, open, HOME, LAB } from './sessions.mjs';
import { LISTS, typed, cut, step } from './words.mjs';

const MB = 1048576, known = new Map(), small = new Map();
const WORK = /[\\/](AppData[\\/]Local[\\/]Temp|\.claude[\\/]projects)[\\/]/i, MADE = /\.(docx?|pdf|pptx?|xlsx?|csv|html?|md|txt|png|jpe?g|webp|gif|svg|mp4|mov|mp3|wav|zip)$/i;
const middle = (l) => l.toSorted((a, b) => a - b)[l.length >> 1];

function spend(s, m) { // several lines can belong to one answer; the last one has its full count
  const u = m.usage; if (!u) return; if (s.answer !== m.id) { s.answer = m.id; s.counted = 0; const f = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0); s.read += f; s.again += u.cache_read_input_tokens ?? 0; s.now.read += f; }
  const more = (u.output_tokens ?? 0) - s.counted; if (more > 0) { s.wrote += more; s.now.wrote += more; s.counted = u.output_tokens; }
}
const file = (s, f, at, made) => { if (typeof f !== 'string' || !/^[a-z]:[\\/]/i.test(f)) return; f = f.replaceAll('/', '\\'); const k = f.toLowerCase(), old = s.files.get(k); s.files.delete(k); s.files.set(k, { path: f, at, made: made || !!old?.made }); };
function take(s, o, raw) {
  if (o.isSidechain) return; const at = Date.parse(o.timestamp) || s.last || 0;
  if (o.cwd) s.cwd = o.cwd;
  if (raw.includes('task-notification')) for (const m of JSON.stringify(o).matchAll(/<task-id>([\w-]+)<\/task-id>/g)) s.tasks.delete(m[1]);
  if (o.type === 'user' && !o.isMeta && !o.isCompactSummary) {
    for (const c of Array.isArray(o.message?.content) ? o.message.content : []) if (c.type === 'tool_result' && s.sent.has(c.tool_use_id)) { const id = /with ID: ([\w-]+)|task[ _]?id:? ?([\w-]+)/i.exec(JSON.stringify(c.content) ?? ''); if (id) s.tasks.set(id[1] ?? id[2], s.sent.get(c.tool_use_id)); s.sent.delete(c.tool_use_id); }
    const t = typed(o.message?.content); if (t && !/^(<|\[Request interrupted)/.test(t)) { if (s.start && s.last > s.start) s.turns = [...s.turns, s.last - s.start].slice(-30); s.start = at; s.now = { wrote: 0, read: 0 }; }
  }
  if (o.type !== 'assistant' || !o.message) return; s.last = at; spend(s, o.message);
  for (const c of Array.isArray(o.message.content) ? o.message.content : []) {
    if (c.type === 'text') for (const m of c.text.matchAll(/\]\(([^)\s]+)\)/g)) { let f = m[1]; try { f = decodeURI(f); } catch { } if (MADE.test(f) && !/^[a-z]+:\/\//i.test(f)) file(s, path.win32.resolve(o.cwd ?? s.cwd ?? 'C:\\', f), at, false); }
    if (c.type !== 'tool_use') continue; const i = c.input ?? {};
    if (LISTS.test(c.name)) { const old = s.plan ?? []; s.plan = plan(s.plan, i, c.name)?.map((x) => { const b = old.find((y) => y.text === x.text) ?? {}, from = b.from ?? (x.state === 'pending' ? undefined : x.state === 'in_progress' ? at : undefined); return { ...x, from, to: x.state === 'completed' ? b.to ?? at : undefined }; }); for (const x of s.plan ?? []) if (x.to === at && x.from && at - x.from > 3000) s.paces = [...s.paces, at - x.from].slice(-20); continue; }
    const mcp = /^mcp__(.+?)__/.exec(c.name)?.[1]; if (mcp) s.used.set(mcp, (s.used.get(mcp) ?? 0) + 1);
    if (/^(Write|Edit|MultiEdit|NotebookEdit)$/.test(c.name)) file(s, i.file_path ?? i.notebook_path, at, c.name === 'Write');
    for (const f of c.name === 'SendUserFile' && Array.isArray(i.files) ? i.files : []) file(s, path.win32.resolve(o.cwd ?? s.cwd ?? 'C:\\', f), at, true);
    if (i.run_in_background && /^(Bash|PowerShell|Monitor)$/.test(c.name)) s.sent.set(c.id, { text: step(c.name, i), at }); if (/^(TaskStop|KillShell)$/.test(c.name)) s.tasks.delete(i.task_id ?? i.shell_id);
  }
}
async function read(f) {
  let s = known.get(f.id); if (!s || f.size < s.pos) { s = { pos: 0, wrote: 0, read: 0, again: 0, now: { wrote: 0, read: 0 }, turns: [], paces: [], files: new Map(), used: new Map(), sent: new Map(), tasks: new Map(), plan: null }; known.set(f.id, s); }
  if (s.busy) { await s.busy; return s; }
  s.busy = (async () => {
    while (f.size > s.pos) {
      const b = await part(f.file, s.pos, Math.min(f.size, s.pos + 16 * MB)), end = b.lastIndexOf(10); if (end < 0) { if (b.length < 16 * MB) break; s.pos += b.length; continue; }
      for (let at = 0, e; at <= end && (e = b.indexOf(10, at)) >= 0; at = e + 1) {
        const l = b.subarray(at, e); if (l.length > 300_000 && !l.includes('"type":"assistant"')) continue; // a line this long is a picture
        const raw = l.toString('utf8'); if (!/"type":"(assistant|user)"|task-notification/.test(raw)) continue; try { take(s, JSON.parse(raw), raw); } catch { }
      }
      s.pos += end + 1; await new Promise((r) => setImmediate(r));
    }
  })().finally(() => { s.busy = null; }); await s.busy; return s;
}
// Tokens a chat's helpers used. Their files are only counted again when they grow.
async function team(f) {
  const dir = path.join(f.folder, f.id, 'subagents'); let n = 0, names = []; try { names = (await fs.readdir(dir)).filter((x) => x.endsWith('.jsonl')); } catch { return 0; }
  for (const x of names) {
    const p = path.join(dir, x), st = await fs.stat(p).catch(() => null); if (!st) continue; let s = small.get(p); if (!s) small.set(p, s = { pos: 0, wrote: 0, read: 0, again: 0, now: {} });
    while (st.size > s.pos) { const b = await part(p, s.pos, Math.min(st.size, s.pos + 16 * MB)), end = b.lastIndexOf(10); if (end < 0) { if (b.length < 16 * MB) break; s.pos += b.length; continue; } for (let at = 0, e; at <= end && (e = b.indexOf(10, at)) >= 0; at = e + 1) { const l = b.subarray(at, e); if (l.includes('"usage"') && l.includes('"type":"assistant"')) try { spend(s, JSON.parse(l.toString('utf8')).message); } catch { } } s.pos += end + 1; await new Promise((r) => setImmediate(r)); }
    n += s.wrote + s.read;
  }
  return n;
}
// A rough time left: how long the finished tasks on the list took, for the ones still to do.
function left(s) {
  const l = s.plan ?? [], mine = l.filter((x) => x.from && x.to > x.from + 3000).map((x) => x.to - x.from), took = mine.length > 1 ? mine : s.paces, open = l.filter((x) => x.state !== 'completed'); if (took.length < 2 || !open.length) return null;
  const one = middle(took), doing = open.find((x) => x.state === 'in_progress'), t = open.filter((x) => x !== doing).length * one + (doing ? Math.max(one * .3, one - (Date.now() - (doing.from ?? Date.now()))) : 0); return [t * .6, t * 1.7];
}

const text = async (f) => { try { return await fs.readFile(f, 'utf8'); } catch { return null; } }, files = async (d) => { try { return (await fs.readdir(d, { withFileTypes: true, recursive: true })).filter((x) => x.isFile() && /\.md$/i.test(x.name)).map((x) => path.join(x.parentPath, x.name)); } catch { return []; } };
const ups = (folder) => { const l = []; for (let d = folder; d && !l.includes(d); d = path.dirname(d)) l.push(d); return l; };
async function instructions(folder) {
  const out = new Map(), add = async (f, who) => { if (out.has(f.toLowerCase())) return; const t = await text(f); if (t?.trim()) out.set(f.toLowerCase(), { path: f, name: path.basename(f), who, words: t.trim().split(/\s+/).length }); };
  for (const f of [path.join(HOME, 'CLAUDE.md'), ...await files(path.join(HOME, 'rules'))]) await add(f, 'Every project');
  for (const d of ups(folder).reverse()) for (const f of [path.join(d, 'CLAUDE.md'), path.join(d, 'CLAUDE.local.md'), path.join(d, '.claude', 'CLAUDE.md'), ...await files(path.join(d, '.claude', 'rules'))]) await add(f, path.basename(d) || d);
  return [...out.values()];
}
// A model on this PC reads the instructions of the project it works in, and keeps notes of its own.
async function guides(folder) { const out = [], up = ups(folder), end = (await Promise.all(up.map((d) => fs.stat(path.join(d, '.git')).catch(() => null)))).findIndex(Boolean); for (const d of up.slice(0, end < 0 ? 1 : end + 1).reverse()) for (const n of ['AGENTS.md', 'CLAUDE.md']) { const f = path.join(d, n), t = await text(f); if (t?.trim()) out.push({ path: f, name: n, who: path.basename(d) || d, words: t.trim().split(/\s+/).length }); } return out; }
async function memories(folder, kept) {
  const code = (d) => path.join(kept, 'projects', d.replace(/[^A-Za-z0-9]/g, '-'), 'memory'), up = ups(folder), out = []; let top = null; for (const d of up) if (await fs.stat(path.join(d, '.git')).catch(() => null)) { top = d; break; }
  for (const d of [top, folder].filter(Boolean)) { const l = (await files(code(d))).filter((f) => !/[\\/]MEMORY\.md$/i.test(f)); if (!l.length) continue; for (const f of l) { const t = await text(f), one = (k) => new RegExp(`^${k}:\\s*(.+)$`, 'm').exec(t ?? '')?.[1].replace(/^["']|["']$/g, '').trim(); out.push({ path: f, name: cut((one('name') ?? path.basename(f, '.md')).replace(/[-_]+/g, ' ').replace(/^./, (c) => c.toUpperCase()), 60), text: cut(one('description') ?? '', 160), at: (await fs.stat(f).catch(() => null))?.mtimeMs ?? 0 }); } break; }
  return out.sort((a, b) => b.at - a.at);
}
const OWN = /^(ccd_|mcp-registry$|visualize$|terminal$|scheduled-tasks$|claude-code-remote$)/, NAMES = { Claude_Browser: 'Claude’s browser', 'claude-in-chrome': 'Chrome', 'claude-artifacts': 'Artifacts' }, title = (n) => /^[0-9a-f]{8}-[0-9a-f-]{27}$/.test(n) ? 'Another connector' : NAMES[n] ?? n.replace(/^claude_ai_|^plugin_[^_]+_/, '').replace(/[-_]+/g, ' ').replace(/^./, (c) => c.toUpperCase());

export async function about(id, { folder, known: app, own, local = false } = {}) {
  const f = id ? await where(id) : null, here = f ? f.folder.startsWith(LAB) : local, s = f && await read(f), o = f && !own ? (await open()).get(id) : null, home = folder || s?.cwd, crew = f ? (await helpers(f.folder, f.id)).filter((h) => h.working && (o || own)) : [];
  const servers = app?.servers ?? [], used = s?.used ?? new Map(), list = [...servers.map((x) => ({ name: x.name, used: (used.get(x.uuid) ?? 0) + (used.get('claude_ai_' + x.name.replace(/\W/g, '_')) ?? 0) })), ...[...used].filter(([k]) => !OWN.test(k) && !servers.some((x) => x.uuid === k || 'claude_ai_' + x.name.replace(/\W/g, '_') === k)).map(([k, n]) => ({ name: title(k), used: n }))];
  const made = [...(s?.files.values() ?? [])].reverse(), good = made.filter((x) => !WORK.test(x.path)), pick = (good.length ? good : made).slice(0, 60), there = (await Promise.all(pick.map(async (x) => { const st = await fs.stat(x.path).catch(() => null); return st?.isFile() && { ...x, name: path.basename(x.path), size: st.size }; }))).filter(Boolean);
  const began = Date.parse(o?.startedAt) || Number(o?.startedAt) || 0, live = o || own; return {
    id, tokens: s && { wrote: s.wrote, read: s.read, again: s.again, now: s.now, team: await Promise.race([team(f), new Promise((r) => setTimeout(r, 350, null))]) }, left: live && s ? left(s) : null, usual: s?.turns.length > 2 ? middle(s.turns) : 0, start: s?.start ?? 0,
    files: there, artifacts: (app?.artifacts ?? []).filter((a) => /^https:\/\//.test(a.url ?? '')).sort((a, b) => b.at - a.at), running: live ? [...crew.map((h) => ({ who: h.who, text: h.job || 'Helping', now: h.now || 'Thinking' })), ...[...(s?.tasks.values() ?? [])].filter((t) => t.at > began)] : [],
    connectors: list.sort((a, b) => b.used - a.used || a.name.localeCompare(b.name)), instructions: home ? await (here ? guides : instructions)(home) : [], memories: home ? await memories(home, here ? LAB : HOME) : [], mode: app?.mode ?? '', folder: home ?? '',
  };
}
