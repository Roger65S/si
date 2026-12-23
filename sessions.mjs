// Reads the Claude sessions saved on this PC (~/.claude): which are open, what each is
// doing, its helpers, and its messages. Only reads; it never changes them.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { step, touched, role, model, typed, cut, work, outcome, LISTS, PICTURE, RELAY, LOCAL, localName } from './words.mjs';

const MB = 1048576, SHOWN = 150;
const encoded = (folder) => folder.replace(/[^A-Za-z0-9]/g, '-'); // how Claude names a project's folder
const seen = new Map(); // id -> what has been read so far
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const json = async (file) => { try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch { return null; } };

export async function part(file, from, to) {
  const h = await fs.open(file, 'r');
  try { const b = Buffer.alloc(Math.max(0, to - from)); const { bytesRead } = await h.read(b, 0, b.length, from); return b.subarray(0, bytesRead); } finally { await h.close(); }
}
// Without the marks Claude writes for lists, tables and links.
const plain = (s) => (s ?? '').replace(/^\s*\|.*$/gm, '').replace(/^\s*(#+|[-*]|\d+\.)\s+/gm, '').replace(/\*\*|`/g, '').replace(/\[([^\]]+)\]\([^)]*\)?/g, '$1');
const lines = function* (text) { for (const l of text.split('\n')) { if (l.length < 3) continue; try { yield JSON.parse(l); } catch { /* cut off */ } } };

// The task list a session keeps. Claude Code has had three ways of writing one.
const STATE = (s) => (['completed', 'in_progress'].includes(s) ? s : 'pending');
export function plan(old, input, tool) {
  if (tool === 'TodoWrite') return Array.isArray(input.todos) ? input.todos.map((x) => ({ text: cut(x.content, 90), state: STATE(x.status) })) : old;
  if (tool === 'TaskCreate') { const l = (old ?? []).some((x) => x.id && x.state !== 'completed') ? old : [], last = Math.max(0, ...(old ?? []).map((x) => x.id ?? 0)); return [...l, { id: last + 1, text: cut(input.subject ?? input.description, 90), state: 'pending' }]; }
  if (tool === 'TaskUpdate') return (old ?? []).filter((x) => String(x.id) !== String(input.taskId) || input.status !== 'deleted').map((x) => (String(x.id) === String(input.taskId) ? { ...x, state: input.status ? STATE(input.status) : x.state, text: input.subject ? cut(input.subject, 90) : x.text } : x));
  if (Array.isArray(input.items)) return input.items.map((x) => ({ text: cut(x.content, 90), state: x.status }));
  if (!old) return old;
  const next = old.map((x) => ({ ...x }));
  for (const n of input.done ?? []) if (next[n - 1]) next[n - 1].state = 'completed';
  if (input.start && next[input.start - 1]) next[input.start - 1].state = 'in_progress';
  if (input.advance) { const at = next.findIndex((x) => x.state === 'in_progress'); if (at >= 0) next[at].state = 'completed'; const to = next.findIndex((x) => x.state === 'pending'); if (to >= 0) next[to].state = 'in_progress'; }
  return next;
}

// Your words, however they came in: sent on their own, or typed while Claude was still working.
const spoken = (o) => (o.type === 'user' && !o.isMeta ? o.message?.content : o.type === 'attachment' && o.attachment?.type === 'queued_command' && !o.attachment.isMeta && (o.attachment.origin?.kind ?? (o.attachment.commandMode === 'prompt' ? 'human' : '')) === 'human' ? o.attachment.prompt : null);
// A message another session passed on.
const passedOn = (o) => { const c = o.origin?.kind === 'peer' ? o.message?.content : o.attachment?.type === 'queued_command' && o.attachment.origin?.kind === 'peer' ? o.attachment.prompt : null, t = c && (typeof c === 'string' ? c : c.map((x) => x.text ?? '').join('\n')), m = t && /<cross-session-message\b([^>]*)>\n?([\s\S]*?)\n?<\/cross-session-message>/.exec(t); return m && { who: /from-name="([^"]*)"/.exec(m[1])?.[1] ?? 'Another session', text: typed(m[2]) }; };

function take(s, o) {
  if (o.type === 'custom-title') s.title = o.customTitle || s.title;
  else if (o.type === 'ai-title' && !s.title) s.title = o.aiTitle;
  if (o.isSidechain) return;
  if (o.cwd && (!s.folder || encoded(o.cwd) === path.basename(path.dirname(s.file)))) s.folder = o.cwd; // where it was started
  const at = Date.parse(o.timestamp);
  const mine = !o.isCompactSummary && spoken(o);
  if (mine) {
    const t = typed(mine);
    if (t && !/^(<|\[Request interrupted)/.test(t)) { s.relay = typeof mine === 'string' && RELAY.test(mine); s.asked = cut(t, 160); s.first ??= cut(t, 70); s.ended = false; if (at) s.at = at; }
  }
  if (o.type !== 'assistant' || !o.message) return;
  if (at) s.at = at;
  const m = o.message;
  if (/^claude-/.test(m.model ?? '')) s.model = model(m.model); else if (LOCAL.test(m.model ?? '')) { s.model = localName(m.model); s.runs = m.model; }
  if (m.usage) { const u = m.usage, n = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0); if (n) s.context = n; }
  for (const c of Array.isArray(m.content) ? m.content : []) {
    if (c.type === 'text' && c.text.trim()) { s.said = cut(plain(c.text), 200); s.now = ''; }
    if (c.type !== 'tool_use') continue;
    if (/update_plan$|^TodoWrite$|^Task(Create|Update)$/.test(c.name)) { s.plan = plan(s.plan, c.input ?? {}, c.name); continue; }
    if (LISTS.test(c.name)) { if (c.input?.recap) s.said = cut(c.input.recap, 200); continue; }
    s.now = step(c.name, c.input);
    for (const f of touched(c.name, c.input)) { s.files = [f, ...s.files.filter((x) => x !== f)].slice(0, 12); s.touch = at || s.touch; }
  }
  s.ended = m.stop_reason === 'end_turn';
}

async function read(id, file, size) {
  let s = seen.get(id);
  if (!s || size < s.pos) {
    s = { id, file, pos: 0, title: '', files: [], plan: null };
    // Long sessions are hundreds of megabytes: the newest part says what is going on.
    if (size > 3 * MB) for (const o of lines((await part(file, 0, MB / 4)).toString('utf8'))) if (o.type === 'user' && !s.first) take(s, o);
    s.pos = Math.max(0, size - 3 * MB); s.skipped = s.pos > 0;
    seen.set(id, s);
  }
  while (size > s.pos) {
    const b = await part(file, s.pos, Math.min(size, s.pos + 8 * MB)), end = b.lastIndexOf(10);
    if (end < 0) { if (b.length < 8 * MB) break; s.pos += b.length; continue; } // a line longer than 8 MB
    s.pos += end + 1;
    for (const o of lines(b.toString('utf8', 0, end))) take(s, o);
  }
  return s;
}
// The newest part of a long session may only tick off steps: this goes back to where the list was written.
async function earlier(file, to) {
  let all = []; const first = Math.max(0, to - 96 * MB);
  while (to > first) {
    const from = Math.max(0, to - 8 * MB), b = await part(file, from, to), cutAt = from ? b.indexOf(10) + 1 : 0, l = [];
    for (const t of b.toString('utf8', cutAt).split('\n')) { if (!/"name":"(\w*update_plan|TodoWrite|Task(Create|Update))"/.test(t)) continue; for (const o of lines(t)) if (!o.isSidechain && Array.isArray(o.message?.content)) for (const c of o.message.content) if (c.type === 'tool_use' && /update_plan$|^TodoWrite$|^Task(Create|Update)$/.test(c.name)) l.push(c); }
    all = [...l, ...all]; if (l.some((c) => Array.isArray(c.input?.items) || c.name === 'TodoWrite')) break; to = from + cutAt === to ? from : from + cutAt;
  }
  return all.reduce((old, c) => plan(old, c.input ?? {}, c.name), null);
}

export async function helpers(folder, id) {
  const dir = path.join(folder, id, 'subagents'); let names; try { names = await fs.readdir(dir); } catch { return []; }
  const list = [];
  for (const n of names.filter((x) => x.endsWith('.meta.json'))) {
    const file = path.join(dir, n.replace('.meta.json', '.jsonl')); let st; try { st = await fs.stat(file); } catch { continue; }
    if (Date.now() - st.mtimeMs < 12 * 3600_000) list.push({ n, file, at: st.mtimeMs, size: st.size });
  }
  return (await Promise.all(list.sort((a, b) => b.at - a.at).slice(0, 8).map(async (x) => {
    const m = await json(path.join(dir, x.n)); if (!m) return null;
    const working = !m.finished && Date.now() - x.at < 10 * 60_000; let now = '';
    if (working) for (const o of lines((await part(x.file, Math.max(0, x.size - MB / 2), x.size)).toString('utf8'))) for (const c of o.type === 'assistant' && Array.isArray(o.message?.content) ? o.message.content : []) if (c.type === 'tool_use') now = step(c.name, c.input);
    return { id: x.n.slice(0, -10), who: role(m.agentType), job: cut(m.description, 90), model: model(m.model), working, now, at: x.at };
  }))).filter(Boolean);
}

export const HOME = process.env.SI_CLAUDE_HOME || path.join(os.homedir(), '.claude');
// Chats with models on this PC are kept apart from Claude's, in the same form.
export let LAB = path.join(os.homedir(), '.si', 'local'); export const keepIn = (folder) => { LAB = folder; };

export async function open() { // sessions open in Claude right now, by id
  const map = new Map(); let names = []; try { names = await fs.readdir(path.join(HOME, 'sessions')); } catch { }
  await Promise.all(names.filter((n) => /^\d+\.json$/.test(n)).map(async (n) => { const o = await json(path.join(HOME, 'sessions', n)); if (o?.sessionId && alive(o.pid)) map.set(o.sessionId, o); }));
  return map;
}

async function all() {
  const found = [], dirs = (await Promise.all([HOME, LAB].map(async (h) => { const root = path.join(h, 'projects'); try { return (await fs.readdir(root)).map((d) => path.join(root, d)); } catch { return []; } }))).flat();
  await Promise.all(dirs.map(async (folder) => {
    let names; try { names = await fs.readdir(folder); } catch { return; }
    await Promise.all(names.filter((n) => /^[0-9a-f-]{36}\.jsonl$/.test(n)).map(async (n) => { try { const st = await fs.stat(path.join(folder, n)); found.push({ id: n.slice(0, -6), folder, file: path.join(folder, n), size: st.size, at: st.mtimeMs }); } catch { } }));
  }));
  return found.sort((a, b) => b.at - a.at);
}

// The newest sessions, with what each one is doing.
export async function list(mine = new Map(), app = new Map()) {
  const [files, live] = await Promise.all([all(), open()]), out = [];
  const pick = files.filter((f, i) => i < SHOWN || live.has(f.id));
  for (let i = 0; i < pick.length; i += 6) await Promise.all(pick.slice(i, i + 6).map(async (f) => {
    const s = await read(f.id, f.file, f.size).catch(() => null), o = live.get(f.id), own = mine.get(f.id), known = app.get(f.id);
    if (!s || !(s.asked || s.said || own) || s.relay) return; // a chat that only passed a message on is not worth a place
    if (o && s.skipped && !s.plan) { s.skipped = false; s.plan = await earlier(f.file, s.pos).catch(() => null); }
    const working = own ? own.working : o?.status === 'busy';
    const team = o || own || Date.now() - f.at < 3600_000 ? await helpers(f.folder, f.id) : [];
    out.push({
      id: f.id, title: cut(known?.title || own?.title || o?.name || s.title || s.first || (s.folder ? `Session in ${path.win32.basename(s.folder)}` : 'Session'), 90), folder: s.folder ?? '', at: Math.max(s.at ?? 0, own?.at ?? 0) || f.at,
      state: own?.asking ? 'asking' : working ? 'working' : o || own ? 'open' : 'closed', group: known?.group ?? null, local: known?.local ?? null, archived: !!known?.archived, mine: !!own, elsewhere: !!o && !own,
      now: working ? s.now || (s.plan?.find((x) => x.state === 'in_progress')?.text ?? 'Thinking') : '', said: s.said ?? '', asked: s.asked ?? '',
      plan: s.plan, model: s.model ?? '', runs: s.runs ?? '', context: s.context ?? 0, files: s.files, touch: s.touch ?? 0, helpers: team,
    });
  }));
  return out.sort((a, b) => (b.state === 'asking') - (a.state === 'asking') || (b.state === 'working') - (a.state === 'working') || b.at - a.at);
}

// Where a session's file is, and how long it is now.
const homes = new Map();
export async function where(id) {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  if (!homes.has(id)) for (const f of await all()) homes.set(f.id, f.file);
  const file = homes.get(id), st = file && await fs.stat(file).catch(() => null); if (!st) { homes.delete(id); return null; } return { id, file, folder: path.dirname(file), size: st.size };
}
const inside = (o) => { const c = spoken(o) ?? o.message?.content; return Array.isArray(c) ? c : []; };
const images = (o) => inside(o).flatMap((c) => (c.type === 'image' ? [{ tool: null, source: c.source }] : c.type === 'tool_result' && Array.isArray(c.content) ? c.content.filter((x) => x.type === 'image').map((x) => ({ tool: c.tool_use_id, source: x.source })) : []));

// The messages written between two places in the file. Each one keeps its place, so older
// ones can be asked for later. `loose` holds results of steps that are further up.
async function stretch(f, from, to) {
  const base = Math.max(0, from - 1), b = await part(f.file, base, to), items = [], steps = new Map(), loose = {}, seen = new Map(); let owed = 0, runs = ''; let at = from ? b.indexOf(10) + 1 : 0, folder = '';
  if (from && !at) return { items, loose, folder, runs, to: from };
  for (let end; (end = b.indexOf(10, at)) >= 0; at = end + 1) {
    let o; try { o = JSON.parse(b.toString('utf8', at, end)); } catch { continue; } const pos = base + at; if (o.isSidechain) continue;
    if (o.cwd && (!folder || encoded(o.cwd) === path.basename(f.folder))) folder = o.cwd;
    const time = Date.parse(o.timestamp) || 0, put = (x) => { items.push({ ...x, at: time, pos }); return items.at(-1); };
    if (o.isCompactSummary) { put({ k: 'note', text: `${f.folder.startsWith(LAB) ? 'The model' : 'Claude'} summed up everything before this to keep going.` }); continue; }
    const from = passedOn(o); if (from) { put({ k: 'peer', ...from }); continue; }
    const words = spoken(o); if (words != null) {
      const seen = images(o).map((x, n) => ({ tool: x.tool, u: `/seen?id=${f.id}&at=${pos}&i=${n}` })), pics = (tool, name) => seen.filter((x) => x.tool === tool).map((x) => ({ u: x.u, name }));
      for (const c of inside(o)) if (c.type === 'tool_result') { const { state, out, pictures } = outcome(c), s = steps.get(c.tool_use_id), r = { state, out, end: time, ...(pictures ? { pics: pics(c.tool_use_id, '') } : {}) }; if (s) Object.assign(s, r); else loose[c.tool_use_id] = r; }
      const text = typed(words), mine = pics(null, 'Your picture'); if ((text || mine.length) && !/^(<|\[Request interrupted)/.test(text)) put({ k: 'me', text, ...(mine.length ? { pics: mine } : {}) });
    }
    if (o.type === 'assistant') {
      const here = LOCAL.test(o.message?.model ?? '') ? localName(runs = o.message.model) : null, u = o.message?.usage; if (u) { const id = o.message.id, n = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.output_tokens ?? 0), old = seen.get(id) ?? 0; if (n > old) { owed += n - old; seen.set(id, n); } }
      for (const c of Array.isArray(o.message?.content) ? o.message.content : []) {
        if (c.type === 'text' && c.text.trim() && c.text !== 'No response requested.') { put({ k: 'si', text: c.text.trim(), tokens: owed, ...(here ? { who: here } : {}) }); owed = 0; }
        if (c.type === 'tool_use' && !LISTS.test(c.name)) { steps.set(c.id, put({ ...work(c, o.cwd), state: 'open', tokens: owed })); owed = 0; }
      }
    }
  }
  return { items, loose, folder, runs, to: base + at };
}

// The newest messages of a session, the ones `before` a place, or what was added `after` one.
export async function messages(id, { before, after } = {}) {
  const f = await where(id); if (!f) return null;
  if (after != null) { if (f.size < after) return { id, again: true }; const r = await stretch(f, after, f.size); return { id, items: r.items, loose: r.loose, to: r.to }; }
  const end = Math.min(before ?? f.size, f.size); let r, from, size = 4 * MB;
  do { from = Math.max(0, end - size); r = await stretch(f, from, end); size *= 2; } while (from && r.items.length < 40 && size <= 64 * MB); // pictures make some stretches very long
  let cut = from ? r.items.findIndex((x, n) => x.k === 'me' && r.items.length - n >= 40) : 0; // start a page at something you said, if one is near
  if (cut < 0) cut = 0; if (r.items.length - cut > 300) { cut = r.items.length - 300; while (cut < r.items.length - 1 && r.items[cut].pos === r.items[cut - 1].pos) cut++; }
  const items = r.items.slice(cut); return { id, folder: r.folder, model: r.runs, items, loose: r.loose, before: from || cut ? items[0]?.pos ?? from : 0, to: r.to, whole: items[0]?.k === 'me' || !(from || cut) };
}

const TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
// A picture out of a session: from the line at a place, or the newest result of one step.
export async function picture(id, { at, tool, i = 0 }) {
  const f = await where(id); if (!f) return null; let line = null;
  if (at != null) for (let n = MB; at < f.size && !line && n <= 64 * MB; n *= 4) { const b = await part(f.file, at, Math.min(f.size, at + n)), e = b.indexOf(10); if (e >= 0) line = b.toString('utf8', 0, e); else if (at + n >= f.size) break; }
  if (/^[\w-]{6,80}$/.test(tool ?? '')) {
    const key = Buffer.from(`"tool_use_id":"${tool}"`);
    for (let to = f.size; to > 0 && !line; to -= 7 * MB) { const from = Math.max(0, to - 8 * MB), b = await part(f.file, from, to), hit = b.lastIndexOf(key); if (hit < 0) continue; const start = from + b.lastIndexOf(10, hit) + 1, rest = await part(f.file, start, Math.min(f.size, start + 16 * MB)), e = rest.indexOf(10); if (e >= 0) line = rest.toString('utf8', 0, e); }
  }
  let o; try { o = JSON.parse(line); } catch { return null; } const s = images(o).filter((x) => !tool || x.tool === tool)[i]?.source;
  return s?.type === 'base64' && TYPES.includes(s.media_type) ? { type: s.media_type, data: Buffer.from(s.data, 'base64') } : null;
}
// A picture file on this PC. Network addresses are never opened, whatever a chat says.
export async function image(file) {
  if (!/^[a-z]:[\\/]/i.test(file) || !PICTURE.test(file)) return null; const st = await fs.stat(file).catch(() => null); if (!st?.isFile() || st.size > 40 * MB) return null;
  const data = await fs.readFile(file), h = data.toString('latin1', 0, 12), type = h.startsWith('\x89PNG') ? TYPES[0] : h.startsWith('\xff\xd8') ? TYPES[1] : h.startsWith('RIFF') && h.endsWith('WEBP') ? TYPES[2] : h.startsWith('GIF8') ? TYPES[3] : null; return type && { type, data };
}
