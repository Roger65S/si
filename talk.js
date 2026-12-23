// The messages of a chat: drawn with as much detail as you choose, older ones fetched as you
// scroll up, the pictures Claude looked at, and the checklist of what it is working on.
import { $, put, make, keep, post, plural, clock, si } from './bits.js';
import { write } from './text.js';
import { view as big, pictureOf } from './viewer.js';

const LEVELS = ['simple', 'normal', 'detailed'];
let level = LEVELS.includes(keep.get('detail')) ? keep.get('detail') : 'normal';
const nodes = new Map(), talk = $('talk'), now = () => si.current(); // place in the chat -> its element
export const atEnd = () => talk.scrollHeight - talk.scrollTop - talk.clientHeight < 90, toEnd = () => { talk.scrollTop = talk.scrollHeight; };

// ---- Pictures
const thumb = (p) => { const i = make('img'); i.loading = 'lazy'; i.decoding = 'async'; i.alt = ''; i.src = p.u; const b = make('button', 'pic', i); b.title = p.name || 'Picture'; b.setAttribute('aria-label', `Show ${p.name || 'picture'}`); b.onclick = () => view(p.u, p.name); i.onerror = () => { const s = b.parentElement; b.remove(); if (s && !s.childElementCount) s.remove(); }; return b; };
function strip(pics, most = 6) {
  if (!pics.length) return ''; const s = make('div', 'pics'), shown = pics.length > most ? pics.slice(1 - most) : pics;
  if (shown.length < pics.length) { const n = pics.length - shown.length, b = make('button', 'pic rest', `+${n}`); b.setAttribute('aria-label', `Show ${plural(n, 'more picture')}`); b.onclick = () => view(pics[n - 1].u, pics[n - 1].name); s.append(b); } s.append(...shown.map(thumb)); return s;
}
const pictures = (list) => list.flatMap((x) => (x.pics ?? []).map((p) => ({ u: p.u, name: p.name || (x.file ? x.file.split(/[\\/]/).pop() : x.k === 'step' ? x.text : '') })));
const every = () => [...now().pages.flatMap((p) => pictures(p.items)), ...pictures(now().items)], view = (u, name) => big(u, name, every());

// ---- What was done, in a few words
const DID = [['change', (n) => `changed ${plural(n, 'file')}`], ['read', (n) => `read ${plural(n, 'file')}`], ['see', (n) => `looked at ${plural(n, 'picture')}`], ['page', () => 'checked a page'], ['run', (n) => `ran ${plural(n, 'command')}`], ['find', (n) => (n === 1 ? 'searched once' : `searched ${n} times`)], ['web', (n) => `looked up ${plural(n, 'thing')} online`], ['help', (n) => `asked ${plural(n, 'helper')}`], ['talk', () => 'messaged a session']];
const cap = (s) => s[0].toUpperCase() + s.slice(1);
function did(list) { const l = list.filter((x) => x.k === 'step'), parts = DID.flatMap(([k, say]) => { const x = l.filter((s) => s.kind === k), n = ['change', 'read', 'see'].includes(k) ? new Set(x.map((s) => s.file || s.id)).size : x.length; return n ? [say(n)] : []; }); return parts.length ? parts : l.length ? [`took ${plural(l.length, 'small step')}`] : []; }
const summed = (list) => { const d = did(list); return d.length ? cap(d.join(', ')) : plural(list.filter((x) => x.k === 'si').length, 'short update'); };

// ---- Drawing
const going = (x) => x.state === 'running' || (x.state === 'open' && si.busy() && x.n >= now().items.findLastIndex((i) => i.k !== 'step'));
const dot = (x) => (going(x) ? 'on' : x.state === 'failed' ? 'bad' : ''), failed = (x) => (x.state === 'failed' ? ' (didn’t work)' : '');
function askCard(i) {
  const waiting = i.state === 'waiting', box = make('div', 'ask' + (waiting ? '' : ' over')), send = async (d) => { for (const b of box.querySelectorAll('button')) b.disabled = true; try { await post('/answer', { id: now().id, key: i.key, ...d }); } catch (e) { si.say(e.message); } };
  if (i.questions) {
    const picks = i.questions.map(() => new Set()), ready = make('button', 'main', 'Send'); ready.disabled = true; const words = () => Object.fromEntries(i.questions.map((q, k) => [q.question, [...picks[k]].join(', ')]));
    i.questions.forEach((q, k) => { box.append(make('h3', '', q.question)); if (!waiting) return void box.append(make('p', '', i.answers?.[q.question] ?? 'Not answered'));
      const c = make('div', 'choices', ...q.options.map((o) => { const b = make('button', '', o.label, o.description ? make('small', '', o.description) : ''); b.setAttribute('aria-pressed', 'false'); b.onclick = () => { if (!q.multiSelect) picks[k].clear(); picks[k].has(o.label) ? picks[k].delete(o.label) : picks[k].add(o.label); if (!q.multiSelect && i.questions.length === 1) return send({ answers: words() }); for (const [n, x] of [...c.children].entries()) x.setAttribute('aria-pressed', picks[k].has(q.options[n].label)); ready.disabled = picks.some((p) => !p.size); }; return b; })); box.append(c); });
    if (waiting) { const no = make('button', '', 'Skip'); no.onclick = () => send({ yes: false }); box.append(make('div', 'row', ...(i.questions.length > 1 || i.questions.some((q) => q.multiSelect) ? [ready] : []), no)); ready.onclick = () => send({ answers: words() }); } return box;
  }
  box.append(make('h3', '', i.plan ? 'Here’s the plan' : waiting ? 'Is this all right?' : i.state === 'yes' ? 'You allowed this' : i.state === 'no' ? 'You said no' : 'Not answered')); if (!i.plan) box.append(make('p', '', i.text + (i.where ? ` in ${i.where.split(/[\\/]/).slice(0, -1).slice(-2).join(' › ')}` : '')));
  if (waiting && i.why) box.append(make('p', '', i.why)); if (waiting || i.plan) { if (i.plan) box.append(make('div', 'si', write(i.full))); else if (i.full) box.append(make('pre', '', i.full)); }
  if (waiting) { const yes = make('button', 'main', i.plan ? 'Go ahead' : 'Allow'), no = make('button', '', i.plan ? 'Keep planning' : 'Don’t allow'); yes.onclick = () => send({ yes: true }); no.onclick = () => send({ yes: false }); box.append(make('div', 'row', yes, no)); } return box;
}
function steps(list) { // several steps in a row share one line that opens
  const last = list.at(-1), on = going(last), one = list.length === 1, s = make('summary', dot(last), on || one ? last.text + failed(last) : summed(list)); if (one) s.className += ' one';
  const d = make('details', 'steps', s); if (!one) d.append(make('ul', '', ...list.map((x) => make('li', dot(x), x.text + failed(x))))); else d.onclick = (e) => e.preventDefault(); const p = strip(pictures(list)); return p ? make('div', 'work', d, p) : d;
}
const each = (x) => make('div', 'steps each', make('p', dot(x), x.text + failed(x), ...(x.end - x.at > 1500 ? [make('small', '', lasted(x.end - x.at))] : [])), x.what && x.what !== x.text ? make('pre', '', x.what) : '', x.out ? make('pre', 'out', x.out) : '', strip(pictures([x]), 12)); // the detailed view
const many = (n) => (n < 1000 ? n : n < 999_500 ? `${Math.round(n / 1000)}K` : `${(n / 1e6).toFixed(1)} million`), lasted = (ms) => (ms < 90_000 ? plural(Math.max(1, Math.round(ms / 1000)), 'second') : ms < 5_400_000 ? plural(Math.round(ms / 60000), 'minute') : `${(ms / 3_600_000).toFixed(1)} hours`);
const by = (x, first, sum) => make('p', 'by', make('b', '', x.k === 'me' ? 'You' : x.who ?? 'Claude'), ...(x.at ? [` ${clock(x.at)}`] : []), ...(sum ? [`. ${sum}`] : x.state && x.k === 'me' ? [`. ${x.state}`] : []));
// The last answer to each request says how long it all took and how many tokens it used.
function sums(list, runs) {
  const out = new Map(); let start = null, last = null, used = 0; const close = () => { if (start && last && last.at - start.at > 2000) out.set(last, `Took ${lasted(last.at - start.at)}${(last.spent ?? used) > 499 ? `, ${many(last.spent ?? used)} tokens` : ''}`); };
  for (const x of list) { if (x.k === 'me') { close(); start = x; last = null; used = 0; } used += x.tokens ?? 0; if (x.k === 'si' && x.text) last = x; } if (!runs && !(list === now().items && si.busy())) close(); return out;
}
function drawOne(i, sum) {
  if (i.k === 'me') { const text = i.text ? make('div', 'me' + (i.text.length > 700 ? ' long' : ''), i.text) : null, p = strip(pictures([i])); return make('div', 'mine', by(i), p || '', text ?? ''); } if (i.k === 'ask') return askCard(i); if (i.k !== 'si') return make('p', 'note' + (i.bad ? ' bad' : ''), i.text);
  const e = make('div', 'si'); e.append(write(i.text)); if (!i.live) { const l = [...e.querySelectorAll('.file')].map((f) => ({ u: pictureOf(si.full(f.dataset.file)), name: f.dataset.file.split(/[\\/]/).pop() })).filter((p, n, a) => p.u && a.findIndex((x) => x.u === p.u) === n), p = strip(l, 5); if (p) e.append(p); } return make('div', 'theirs', by(i, true, sum), e);
}
// Everything between what you said and the answer, folded into one line.
function fold(list) { const d = make('details', 'steps'), last = list.findLast((x) => x.k === 'step'); d.append(make('summary', last && going(last) ? 'on' : '', summed(list))); d.ontoggle = () => { if (d.open && d.children.length === 1) d.append(make('div', 'within', ...lay(list, 0, 'normal').map((x) => x[1]))); }; const p = strip(pictures(list).slice(-24), 4); return p ? make('div', 'work', d, p) : d; }

// `runs` says the next page carries on with the same piece of work.
function lay(list, from, how = level, runs = false) {
  const out = [], sum = sums(list, runs), draw = (x) => drawOne(x, sum.get(x));
  if (how !== 'simple') { for (let i = from; i < list.length; i++) { const x = list[i], n = i; if (x.k === 'step' && how === 'detailed') out.push([n, each(x)]); else if (x.k === 'step') { const l = [x]; while (list[i + 1]?.k === 'step') l.push(list[++i]); out.push([n, steps(l)]); } else if (x.text || x.pics || x.k === 'ask') out.push([n, draw(x)]); } return out; }
  for (let i = from; i < list.length;) {
    if (list[i].k === 'me') { out.push([i, draw(list[i])]); i++; } const first = i; while (i < list.length && list[i].k !== 'me') i++;
    const body = list.slice(first, i), end = runs && i === list.length ? -1 : body.findLastIndex((x) => x.k === 'si' && x.text), stays = (x, k) => k === end || (x.k === 'ask' && x.state === 'waiting') || (x.k === 'note' && x.bad), rest = body.filter((x, k) => !stays(x, k) && (x.k === 'step' || (x.k === 'si' && x.text)));
    if (rest.length) out.push([first - .5, fold(rest)]); body.forEach((x, k) => { if (stays(x, k)) out.push([first + k, draw(x)]); });
  } return out;
}
const stamp = (e, x) => { if (x?.at) e.dataset.at = x.at; return e; };
export function showItems(from = 0) { // draws again from one message on, keeping everything above it
  const c = now(), list = c.items, stay = atEnd(), box = $('items'); let i = Math.max(0, Math.min(from, list.length));
  if (level === 'simple') while (i > 0 && list[i]?.k !== 'me') i--; else if (level === 'normal') while (i > 0 && list[i]?.k === 'step' && list[i - 1].k === 'step') i--;
  const opened = (e) => (e.matches('details') ? e : e.querySelector(':scope > details')), open = new Set(); for (const [n, e] of nodes) if (n >= i - .5) { if (opened(e)?.open) open.add(n); e.remove(); nodes.delete(n); } $('thinking')?.remove();
  for (const [n, e] of lay(list, i)) { if (open.has(n)) { const d = opened(e); if (d) d.open = true; } nodes.set(n, stamp(e, list[Math.ceil(n)])); box.append(e); }
  box.querySelectorAll('.way').forEach((e) => e.remove()); const way = si.onTheWay?.() ?? []; for (const x of way) { const e = drawOne(x); e.classList.add('way'); box.append(e); }
  const l = list.at(-1); if (!way.length && si.busy() && !(l?.k === 'step' && going(l)) && !(l?.k === 'ask' && l.state === 'waiting') && !(l?.k === 'si' && l.live && l.text)) { const t = make('p', 'thinking', c.doing || 'Thinking'); t.id = 'thinking'; box.append(t); } $('hello').hidden = !!list.length || !!c.id; if (stay) toEnd();
}
const section = (p) => make('div', 'older', ...lay(p.items, 0, level, p.runs).map(([n, e]) => stamp(e, p.items[Math.ceil(n)])));
export function clear() { nodes.clear(); $('items').replaceChildren(); $('older').replaceChildren(); showItems(); edge(); }

$('detail').value = level; $('detail').onchange = () => { // the same moment stays in view
  level = $('detail').value; keep.set('detail', level); const stay = atEnd(), top = talk.getBoundingClientRect().top, kids = () => [...talk.querySelectorAll('[data-at]')], seen = kids().find((e) => e.getBoundingClientRect().bottom > top + 10), when = Number(seen?.dataset.at), off = seen ? seen.getBoundingClientRect().top - top : 0;
  nodes.clear(); $('items').replaceChildren(); $('older').replaceChildren(...now().pages.map(section)); showItems(); showPlan(); if (stay) return toEnd(); const e = kids().findLast((x) => Number(x.dataset.at) <= when) ?? kids()[0]; if (e) talk.scrollTop += e.getBoundingClientRect().top - top - Math.max(0, off);
};

// ---- Older messages come by themselves as you scroll up
let fetching = false;
const settle = (list, loose) => { let first = Infinity; for (const x of list) if (x.k === 'step' && loose?.[x.id]) { Object.assign(x, loose[x.id]); first = Math.min(first, x.n ?? 0); } return first; };
async function older() {
  const c = now(); if (fetching || !c.id || !c.before) return; fetching = true; const b = $('earlier'); b.hidden = false; b.disabled = true; put('earlier', 'Getting earlier messages…');
  try {
    const p = await (await fetch(`/chat?id=${c.id}&before=${c.before}`)).json(); if (p.error) throw new Error(p.error); if (now() !== c) return; settle(p.items, c.loose); c.loose = p.loose; p.runs = !c.whole; c.whole = p.whole; c.before = p.before; c.pages.unshift(p);
    const h = talk.scrollHeight, y = talk.scrollTop; $('older').prepend(section(p)); b.hidden = true; $('start').hidden = !!c.before; talk.scrollTop = y + talk.scrollHeight - h;
  } catch { if (now() === c) { b.disabled = false; put('earlier', 'Earlier messages didn’t load. Try again'); } return; } finally { fetching = false; }
  edge();
}
export function edge() { const c = now(); $('start').hidden = !c.id || !!c.before || !c.items.length; if (!c.before) $('earlier').hidden = true; else if (talk.scrollTop < 1400) older(); }
talk.addEventListener('scroll', () => { if (talk.scrollTop < 1400) older(); }, { passive: true }); $('earlier').onclick = older;

// ---- What a session open in Claude added since
let asking = false, again = false;
export async function fresh() {
  if (asking) { again = true; return; } asking = true;
  try { do { again = false; const c = now(); if (!c.id || c.own || !c.to) return; const d = await (await fetch(`/chat?id=${c.id}&after=${c.to}`)).json(); if (now() !== c) continue; if (d.again || d.error) return si.reopen(); c.to = d.to; let first = Math.min(c.items.length, settle(c.items, d.loose)); const came = d.items.map((x, i) => ({ ...x, n: c.items.length + i })); c.items.push(...came); si.arrived(came); showItems(first); showPlan(); } while (again); } catch { } finally { asking = false; }
}

// ---- The checklist: the session's own task list, or what it has done so far
let drawn = '';
export function progress() {
  const c = now(), s = si.session(), busy = si.busy(), tasks = s?.plan ?? [], own = tasks.length && !(busy && tasks.every((x) => x.state === 'completed')) ? tasks : null, live = !!c.id && (busy || tasks.some((x) => x.state === 'in_progress'));
  const start = c.items.findLastIndex((x) => x.k === 'me'), since = c.items.slice(start + 1), last = since.findLast((x) => x.k === 'step'), before = since.filter((x) => x !== last || !going(x)), doing = !busy ? '' : last && going(last) ? last.text : s?.now && s.now !== last?.text ? s.now : 'Thinking', done = own?.filter((x) => x.state === 'completed').length, m = start < 0 ? 0 : Math.round((Date.now() - c.items[start].at) / 60000), on = own?.find((x) => x.state === 'in_progress');
  const rows = !c.id ? [] : own ? own.map((x) => [x.state, x.text, x === on && level !== 'simple' ? doing : '']) : busy ? [...did(before).map((t) => ['completed', cap(t), '']), ['in_progress', doing, '']] : [], head = own ? done === own.length ? `All ${done} done` : `${done} of ${own.length} done` : !busy ? 'Nothing going on' : m ? `Working for ${plural(m, 'minute')}` : 'Working now'; return { live, own, busy, doing, head, rows, done, total: own?.length ?? 0, now: own ? on?.text ?? '' : doing };
}
export function list(ul, rows) { ul.replaceChildren(...rows.map(([state, text, small]) => { const l = make('li', state, make('span', '', text, small && small !== text ? make('small', '', small) : '')); l.setAttribute('aria-label', `${text}, ${state === 'completed' ? 'done' : state === 'in_progress' ? 'working on it' : 'to do'}`); return l; })); }
export function showPlan() {
  const p = progress(), box = $('plan'); si.look?.(); if (!p.live || si.beside?.()) { box.hidden = true; drawn = ''; return; } const { head, rows, busy, own, done } = p, key = JSON.stringify([head, rows, busy]); box.hidden = false; if (key === drawn) return; drawn = key;
  put('plan-head', head); put('plan-now', p.now); $('plan').style.setProperty('--done', own ? done / own.length : 0); $('plan').classList.toggle('open-ended', !own); $('plan').classList.toggle('busy', busy);
  list($('plan-list'), rows); if ($('plan').open) $('plan-list').querySelector('.in_progress')?.scrollIntoView({ block: 'nearest' });
}
$('plan').open = keep.get('plan') !== 'shut'; $('plan').ontoggle = () => { keep.set('plan', $('plan').open ? 'open' : 'shut'); };
setInterval(() => { if (!$('plan').hidden) showPlan(); }, 20_000);
