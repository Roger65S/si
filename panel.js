// The panel beside a chat. Closed rows give the short version; opening one shows the rest.
import { $, put, make, keep, plural, ago, mark, iconButton, si } from './bits.js';
import { pictureOf, peek } from './viewer.js';
import { progress, list as taskList } from './talk.js';

const ROWS = { progress: ['Progress', 'check'], outputs: ['Outputs', 'file'], running: ['Running', 'run'], tokens: ['Tokens', 'tokens'], connectors: ['Connectors', 'plugins'], instructions: ['Instructions', 'note'], memories: ['Memories', 'memory'] };
let on = false, data = null, asked = 0, soon = null, all = false; const drawn = {}, rows = {}, opened = new Set((keep.get('panel-rows') ?? 'progress,outputs').split(','));
export const shown = () => on; const who = () => si.who();
const many = (n) => (n < 1000 ? String(n) : n < 999_500 ? `${Math.round(n / 1000)}K` : `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} million`);
const time = (ms) => { const m = ms / 60000; return m < 1.5 ? 'a minute' : m < 90 ? `${m < 8 ? Math.round(m) : Math.round(m / 5) * 5} minutes` : `${+(m / 60).toFixed(m < 300 ? 1 : 0)} hours`; };
function remaining(d, p) { // always a rough guess, and it says so
  if (!p.busy) return ''; if (d?.left) { const [a, b] = d.left.map(time); return a === b ? `Roughly ${a} left` : /minutes$/.test(a) && /minutes$/.test(b) ? `Roughly ${a.split(' ')[0]} to ${b} left` : `Roughly ${a} to ${b} left`; }
  if (d?.usual && d.start) return Date.now() - d.start > d.usual * 1.6 ? 'Taking longer than usual' : `A request here usually takes ${time(d.usual)}`; return p.own && p.rows.filter(([state]) => state === 'completed').length < 2 ? 'Time left shows once two tasks are done' : '';
}
const button = (cls, ...kids) => make('button', cls, ...kids), line = (a, b) => make('li', 'fact', make('span', '', a), make('b', '', b));
const VIEWS = {
  progress(d) {
    const p = progress(), left = remaining(d, p); if (!p.rows.length) return [p.busy ? 'Working' : 'Nothing going on', [make('p', 'quiet', 'When there’s work with a few steps, they show here.')]];
    const ul = make('ul', 'tasks' + (p.busy ? ' busy' : '')); taskList(ul, p.rows); return [p.busy && left && d.left ? `${p.head}, ${left.replace('Roughly ', 'about ')}` : p.head, [ul, ...(left ? [make('p', 'quiet', left + '.')] : [])]];
  },
  outputs(d) {
    const l = [...d.artifacts.map((a) => ({ a })), ...d.files.map((f) => ({ f }))]; if (!l.length) return ['Nothing yet', [make('p', 'quiet', 'Files and artifacts this chat makes show here.')]];
    const show = all ? l : l.slice(0, 6), more = l.length > show.length ? [button('all', `Show all ${l.length}`)] : all === true && l.length > 6 ? [button('all', 'Show fewer')] : []; if (more[0]) more[0].onclick = () => { all = all !== true; draw(); };
    return [[d.artifacts.length ? plural(d.artifacts.length, 'artifact') : '', d.files.length ? plural(d.files.length, 'file') : ''].filter(Boolean).join(', '), [make('ul', 'made', ...show.map(({ a, f }) => {
      const pic = f && pictureOf(f.path), i = pic ? make('img') : mark(a ? 'artifacts' : 'file'); if (pic) { i.src = pic; i.alt = ''; i.loading = 'lazy'; } const b = button('', make('span', 'thumb', i), make('span', '', make('b', '', a ? a.title : f.name), make('small', '', a ? `Artifact, ${ago(a.at)}` : `${f.made ? 'Made' : 'Changed'} ${ago(f.at)}`))); b.title = a ? a.title : f.path; b.onclick = () => (a ? si.web(a.url, a.title) : peek(f.path)); return make('li', '', b); })), ...more]];
  },
  running(d) {
    const p = progress(), l = [...(p.busy && p.doing ? [{ who: who(), text: p.doing }] : []), ...d.running]; if (!l.length) return ['Nothing', [make('p', 'quiet', 'Commands and helpers that are still going show here.')]];
    return [l.length === 1 ? l[0].text : `${l.length} things`, [make('ul', 'runs', ...l.map((r) => make('li', '', make('b', '', r.who ?? 'In the background'), make('small', '', [r.text, r.now].filter(Boolean).join('. ')), ...(r.at ? [make('small', '', `Started ${ago(r.at)}`)] : []))))]];
  },
  tokens(d) {
    const t = d.tokens; if (!t) return ['None yet', [make('p', 'quiet', 'Tokens are how a model measures reading and writing.')]]; const total = t.wrote + t.read + (t.team ?? 0), now = t.now.wrote + t.now.read, long = si.session()?.context || si.current().context || 0;
    return [`${many(total)} used`, [make('ul', '', ...(now && now !== total ? [line('Your latest request', many(now))] : []), line(si.onPC() ? 'Written' : 'Claude wrote', many(t.wrote)), line(si.onPC() ? 'Read' : 'Claude read', many(t.read)), ...(t.team === null ? [line('Its helpers', 'Counting…')] : t.team ? [line('Its helpers used', many(t.team))] : []), ...(long ? [line('This chat’s length now', many(long))] : [])), make('p', 'quiet', si.onPC() ? 'This runs on your PC, so none of it counts against a plan.' : `Claude also went back over ${many(t.again)} it had already read. Those count for far less.`)]];
  },
  connectors(d) { const l = d.connectors, u = l.filter((c) => c.used).length; return [l.length ? `${l.length} connected${u ? `, ${u} used` : ''}` : 'None', [l.length ? make('ul', '', ...l.map((c) => line(c.name, c.used ? `Used ${c.used === 1 ? 'once' : `${c.used} times`}` : 'Not used'))) : make('p', 'quiet', 'Connectors this chat uses show here.')]]; },
  instructions(d) { const l = d.instructions; return [l.length ? plural(l.length, 'file') : 'None', [make('p', 'quiet', l.length ? 'These are read before every chat here.' : 'There are no standing instructions for this folder.'), make('ul', 'reads', ...l.map((f) => { const b = button('', make('b', '', f.name), make('small', '', `${f.who}, ${plural(f.words, 'word')}`)); b.title = f.path; b.onclick = () => peek(f.path); return make('li', '', b); }))]]; },
  memories(d) { const l = d.memories, show = l.slice(0, all === 'memories' ? 400 : 8), more = l.length > show.length ? [button('all', `Show all ${l.length}`)] : all === 'memories' && l.length > 8 ? [button('all', 'Show fewer')] : []; if (more[0]) more[0].onclick = () => { all = all === 'memories' ? false : 'memories'; draw(); }; return [l.length ? plural(l.length, 'note') : 'None', [make('p', 'quiet', l.length ? 'What’s remembered for this folder, newest first.' : `${si.onPC() ? 'Models on this PC haven’t' : 'Claude hasn’t'} saved any notes for this folder.`), make('ul', 'reads', ...show.map((m) => { const b = button('', make('b', '', m.name), make('small', '', m.text)); b.onclick = () => peek(m.path); return make('li', '', b); })), ...more]]; },
};
function start() {
  $('about-rows').replaceChildren(...Object.entries(ROWS).map(([k, [name, icon]]) => { const s = make('span', 'short'), body = make('div', 'more'), d = make('details', '', make('summary', '', mark(icon), make('b', '', name), s, mark('down')), body); d.open = opened.has(k); d.dataset.row = k; d.ontoggle = () => { d.open ? opened.add(k) : opened.delete(k); keep.set('panel-rows', [...opened].join()); }; rows[k] = { d, s, body }; return d; }));
}
export function draw() {
  if (!on || !data) return; const c = si.current(), wait = (data.id ?? null) !== (c.id ?? null); for (const [k, view] of Object.entries(VIEWS)) { rows[k].d.hidden = !c.id && !['connectors', 'instructions', 'memories'].includes(k); const [short, body] = wait ? (k === 'progress' ? view({}) : ['Reading…', [make('p', 'quiet', 'SI is reading this chat.')]]) : view(data), key = short + body.map((e) => e.outerHTML).join(''); if (drawn[k] === key) continue; drawn[k] = key; rows[k].s.textContent = short; const held = rows[k].body.contains(document.activeElement); rows[k].body.replaceChildren(...body); if (held) rows[k].d.querySelector('summary').focus({ preventScroll: true }); }
}
// Asks again a moment after something changed, but not more than every few seconds.
export function look(now = false) {
  if (!on) return; const c = si.current(), id = c.id; if (now) { clearTimeout(soon); soon = null; if (data && data.id !== id) all = false; } else if (soon) return draw(); draw();
  soon = setTimeout(async () => { soon = null; asked = Date.now(); try { const d = await (await fetch(`/about?${id ? 'id=' + id : 'project=' + encodeURIComponent(c.project?.id ?? '')}${si.onPC() ? '&local' : ''}`)).json(); if (si.current().id !== id || d.error) return; data = d; draw(); if (d.tokens?.team === null) look(); } catch { } }, now ? 0 : Math.max(300, 4000 - (Date.now() - asked)));
}
export function toggle(to = !on, save = true) { on = to; document.documentElement.classList.toggle('about', on); $('about-pane').hidden = !on; $('about-open').setAttribute('aria-pressed', on); if (save) keep.set('panel', on ? 'on' : 'off'); si.room(); si.plan(); if (on) look(true); }
start(); $('about-open').onclick = () => toggle(); $('about-close').onclick = () => { toggle(false); $('about-open').focus(); };
