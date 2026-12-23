import { FileMap } from './map.js';
import { $, put, make, keep, post, size, plural, ago, doing, menu, LOCAL, localName, si } from './bits.js';
import * as side from './side.js';
import * as voice from './call.js';
import { showItems, showPlan, clear, fresh, atEnd, toEnd } from './talk.js';
import { view, peek, pictureOf } from './viewer.js';
import * as panel from './panel.js';
import * as web from './web.js';
import * as backdrop from './backdrop.js';
import * as modelsPage from './models.js';
import * as create from './create.js';

// ---- The map
const map = new FileMap($('map'), $('names'), { pick: (i) => select(i, false), hover: () => { } });
const COLORS = ['#D07F1A', '#3E9BE0', '#D65F9E', '#5FA544', '#9A7BE8'], colorOf = new Map(); // a session keeps its colour
const color = (id) => { if (!colorOf.has(id)) { const used = sessions.filter((s) => s.state !== 'closed' && colorOf.has(s.id)).map((s) => colorOf.get(s.id)); colorOf.set(id, COLORS.find((c) => !used.includes(c)) ?? COLORS[colorOf.size % COLORS.length]); } return colorOf.get(id); };
let sessions = [], roots = [], place = -1, chosen = -1; const search = (w) => (map.ready ? map.search(w) : []);
const room = () => { const s = getComputedStyle(document.documentElement), n = (v) => parseFloat(s.getPropertyValue(v)); const wide = document.documentElement.classList.contains('wide'), narrow = side.shown() && $('page').classList.contains('narrow') && innerWidth > 1240; map.aside(n('--left') + n('--edge') + (narrow ? n('--page') + n('--edge') : 0), wide ? 0 : n('--right') + n('--edge') + n('--extra')); };
async function loadFiles(fresh) {
  try {
    const t = await (await fetch('/files' + (fresh ? '?new' : ''))).json(); const was = place >= 0 && map.ready ? map.path(place) : null; map.show(t);
    put('map-note', !map.gl ? 'This PC can’t draw the map. The Files page lists the same folders.' : t.names.length <= t.roots.length ? 'There are no files to show yet.' : ''); place = was ? map.find(was) : map.top; showFolder(); workers(); showDatabases();
  } catch { put('map-note', 'The map couldn’t be read. Close SI and open it again.'); }
}
function workers() { if (map.ready) map.setWorkers(sessions.filter((s) => s.state !== 'closed' && s.files.length).slice(0, 8).map((s) => ({ id: s.id, name: s.title, color: color(s.id), working: s.state === 'working', files: s.files }))); }
function select(i, fly = true) {
  chosen = i; map.choose(i); $('card').hidden = i < 0; if (i < 0) { showFolder(); return; }
  const t = map.t, kind = t.kinds[i], when = map.fresh[i] ? `, changed ${ago(map.fresh[i] * 1000)}` : '';
  put('card-name', t.names[i]); put('card-about', kind === 2 ? 'Old copies, not opened on the map' : kind === 1 ? size(t.sizes[i]) + when : `${plural(count(i), 'file')}${when}`); const pic = kind === 1 && pictureOf(map.path(i)); $('card-pic').hidden = !pic; if (pic) { $('card-img').src = pic; $('card-pic').onclick = () => peek(map.path(i)); } $('card-open').hidden = kind !== 1;
  if (fly) map.fly(i); if (kind !== 1) place = i; else place = t.parents[i]; if (kind !== 1 && !fly) map.fly(i); $('find').value = ''; showFolder();
}
const count = (i) => (map.files[i]?.length ?? 0) + (map.folders[i] ?? []).reduce((n, c) => n + count(c), 0);
const ICON = { folder: 'M1 3.5V12h13V4.5H7.5L6 2.5H1z', file: 'M3 .8h6L12 4v8.2H3z' };
const icon = (d) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 15 13'); s.setAttribute('aria-hidden', 'true'); const p = document.createElementNS(s.namespaceURI, 'path'); p.setAttribute('d', d); s.append(p); return s; };
function showFolder() {
  if (!map.ready) return; const t = map.t, words = $('find').value.trim(), hits = words ? map.search(words) : null, trail = []; for (let i = place; i >= 0; i = t.parents[i]) trail.unshift(i);
  $('trail').hidden = !!hits; $('trail').replaceChildren(...trail.map((i) => { const b = make('button', '', t.names[i]); b.onclick = () => (t.parents[i] < 0 ? (place = i, select(-1), map.home()) : select(i)); return b; }));
  const all = hits ?? [...(map.folders[place] ?? []).toSorted((a, b) => map.fresh[b] - map.fresh[a]), ...(map.files[place] ?? []).toSorted((a, b) => t.times[b] - t.times[a])], list = all.slice(0, 150).map((i) => { const folder = t.kinds[i] !== 1, name = make('span', '', t.names[i]); name.title = map.path(i); const b = make('button', folder ? 'folder' : '', icon(folder ? ICON.folder : ICON.file), name, make('small', '', map.fresh[i] ? ago(map.fresh[i] * 1000) : '')); if (i === chosen) b.setAttribute('aria-current', 'true'); b.onclick = () => select(i); return make('li', '', b); });
  if (!all.length) list.push(make('li', 'quiet', hits ? 'Nothing has that name.' : 'This folder is empty.')); if (all.length > 150) list.push(make('li', 'quiet', `And ${plural(all.length - 150, 'more file', 'more files')}. Search to find one.`)); $('inside').replaceChildren(...list);
}
$('find').oninput = showFolder; $('find').onkeydown = (e) => { if (e.key === 'Enter') $('inside').querySelector('button')?.click(); };
$('card-close').onclick = () => select(-1); $('card-show').onclick = () => show(map.path(chosen)); $('card-open').onclick = () => peek(map.path(chosen)); $('card-ask').onclick = () => { attach(map.path(chosen)); $('text').focus(); };
const show = (path) => post('/show', { path }).catch((e) => say(e.message));
async function showDatabases() {
  const known = await (await fetch('/databases')).json().catch(() => []), t = map.t;
  const row = (name, lines, node) => { const b = make('div', 'base', make('b', '', name), ...lines.map((l) => make('p', '', l))); if (node != null) { const go = make('button', '', 'Show on the map'); go.onclick = () => select(node); b.append(go); } return b; };
  $('databases').replaceChildren(...(known.length ? [make('h2', '', 'Online'), ...known.map((d) => row(d.name, [`${d.where}. ${d.kind}.`, d.holds])), make('h2', '', 'On this PC')] : []), ...(t?.databases.length ? t.databases.map((d) => row(d.name, [`${map.path(t.parents[d.node]).split('\\').slice(-2).join(' › ')}`, `${size(d.size)}, changed ${ago(d.at)}`], d.node)) : [make('p', 'quiet', 'No database files were found in your folders.')]));
}

// ---- Chat
let current = { id: null, items: [], pages: [], working: false }, about = null, models = null, signed = true, sending = false, wanted = null;
const inProject = () => (current.id ? null : current.project);
Object.assign(si, {
  color, select: (i) => select(i), room: () => room(), say: (t, bad = true) => say(t, bad), head: () => showHead(), current: () => current, newChat: (p) => newChat(p), send: (t, call) => send(t, call),
  openSession: (s) => { if (voice.calling()) voice.hangUp(); openChat(s.id); if (s.state !== 'closed') si.showWork(s); },
  showWork: (s) => { const spot = s.files.map((f) => map.find(f)).find((i) => i >= 0 && map.t.parents[i] >= 0); if (spot != null) map.fly(map.t.kinds[spot] === 1 ? map.t.parents[spot] : spot, 90); },
  findFiles: (w) => search(w).map((at) => ({ at, name: map.t.names[at], where: map.path(map.t.parents[at]).split('\\').slice(-3).join(' › ') })),
  folders: () => { const seen = new Set(), out = [], add = (path) => { if (path && !seen.has(path.toLowerCase())) { seen.add(path.toLowerCase()); out.push({ path, name: path.split('\\').slice(-2).join(' › ') }); } }; if (chosen >= 0 && map.t.kinds[chosen] === 0) add(map.path(chosen)); roots.forEach(add); sessions.forEach((s) => add(s.folder)); for (const i of map.ready ? map.folders[map.top] ?? [] : []) add(map.path(i)); return out; },
  type: (t) => { $('text').value = t; grow(); $('text').focus(); }, ask: async (t) => { newChat(); const e = await send(t); if (e) say(e); },
});
const session = () => sessions.find((s) => s.id === current.id), elsewhere = () => !!session()?.elsewhere;
const full = (f) => { const file = f.replace(/:\d+(-\d+)?$/, '').replaceAll('/', '\\'); return /^[a-z]:\\/i.test(file) ? file : `${current.folder || roots[0]}\\${file}`; }; // a file named in a chat
const spot = (file) => { const i = map.ready ? map.find(file) : -1; return i >= 0 && map.t.names[i].toLowerCase() === file.split('\\').pop().toLowerCase() ? i : -1; };
Object.assign(si, { attach: (p) => { side.uncover(); attach(p); $('text').focus(); }, onMap: (p) => spot(p) >= 0, showOnMap: (p) => { if (side.shown() && !$('page').classList.contains('narrow')) side.close(); if (document.documentElement.classList.contains('wide')) wide(false); select(spot(p)); }, web: (url, title) => (web.can ? side.web(url, title) : window.open(url, '_blank', 'noopener')), look: () => panel.look(), beside: () => panel.shown() && !document.documentElement.classList.contains('paged'), plan: () => showPlan(), home: 'https://claude.ai/' });
Object.assign(si, { session, full, busy: () => !!current.working || (elsewhere() && session().state === 'working'), reopen: () => openChat(current.id) });
const say = (text, bad = true) => { $('write-note').hidden = !text; $('write-note').className = bad ? 'bad' : ''; put('write-note', text ?? ''); };
function showHead() {
  const s = session(), live = elsewhere(), busy = current.working && !live; put('chat-title', current.id ? s?.title || current.title || 'Chat' : 'New chat'); const project = inProject(); const folder = (current.folder || s?.folder || '').split('\\').pop();
  put('chat-about', !current.id ? (project ? `In ${project.name}` : roots[0] ? `Starts in ${roots[0].split('\\').pop()}` : '') : live ? (s.state === 'working' ? doing(s) : 'Open in Claude') : folder ? `Works in ${folder}` : ''); $('stop').hidden = !busy; $('signin').hidden = signed || here(); voice.callState(); $('text').placeholder = live ? 'Message Claude' : 'Message SI'; $('mode').hidden = $('model').hidden = $('add').hidden = live; picks();
  if (voice.dictating()) return; if (!live && !here() && (s?.context ?? 0) > 150_000 && !current.items.some((i) => i.fresh)) say('This is a long chat, so each message uses more of your Claude plan.', false); else if (!$('write-note').classList.contains('bad')) say('');
}
const here = (v = chosenFor.model) => LOCAL.test(v); // answered by a model on this PC, not by Claude
si.onPC = () => here() && !elsewhere(); si.who = () => (si.onPC() ? named(chosenFor.model)?.name ?? localName(chosenFor.model) : 'Claude');
si.chatWith = (id) => { keep.set('model', id); chosenFor.model = id; newChat(inProject() ?? null); side.uncover(); };
async function openChat(id) {
  say(''); wanted = id; let c; try { c = await (await fetch('/chat?id=' + id)).json(); if (c.error) throw new Error(c.error); } catch (e) { say(e.message); return; }
  if (wanted !== id) return; use(c); side.showSessions(); toEnd(); requestAnimationFrame(toEnd);
}
function use(c) { wanted = c.id; current = { ...c, pages: [], items: c.items.map((x, n) => ({ ...x, n })) }; if (c.mode) chosenFor.mode = c.mode; else chosenFor.mode = kept('mode'); chosenFor.model = c.model ?? (c.id && here(kept('model')) ? '' : kept('model')); showHead(); clear(); showPlan(); panel.look(true); }
function newChat(project = null) { if (voice.calling()) voice.hangUp(); attach(null); say(''); use({ id: null, items: [], working: false, project }); side.showSessions(); $('text').focus(); }
function attach(path) { about = path; $('about').hidden = !path; if (path) put('about-name', path.split('\\').pop()); } $('about-off').onclick = () => attach(null);
const grow = () => { const t = $('text'); t.style.height = 'auto'; t.style.height = Math.min(220, t.scrollHeight) + 'px'; $('send').disabled = !(t.value.trim() || pics.length) || sending; };
$('text').oninput = grow; $('text').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('write').requestSubmit(); } };
$('write').onsubmit = async (e) => {
  e.preventDefault(); if (voice.dictating()) await voice.stopDictating(); const typed = $('text').value.trim(); if (!(typed || pics.length) || sending) return;
  say(''); const trouble = await send(about ? `${typed}\n\nThis is about: ${about}` : typed); if (trouble) say(trouble); else { $('text').value = ''; attach(null); pics = []; showPics(); } grow();
};
// Sends one message. Gives back what went wrong, or nothing.
async function send(text, call = false) {
  if (!signed && !si.onPC()) return 'Sign in to Claude first, or pick a model on this PC.'; const options = { mode: chosenFor.mode, model: chosenFor.model, project: inProject()?.id, call, ...(call ? {} : { pics: pics.map(({ type, data }) => ({ type, data })) }) }, id = current.id;
  if (elsewhere()) return passOn(id, text, options);
  sending = true; grow(); try { const r = await post('/send', { id, text, ...options }); if (r.id !== current.id || !current.own) { use(await (await fetch('/chat?id=' + r.id)).json()); if (call) for (const x of current.items) if (x.k === 'si') { voice.newAnswer(x.n); voice.spoken(x.n, x.text, !x.live); } side.showSessions(); } toEnd(); return ''; } catch (x) { return x.message; } finally { sending = false; grow(); }
}
// A chat that is open in Claude too: your words show here at once, and Claude gets them there.
const onTheWay = new Map(); si.onTheWay = () => onTheWay.get(current.id) ?? [];
function passOn(id, text, options) {
  if (options.pics?.length) return 'Pictures can’t go to a chat that’s open in Claude. Paste them there, or start a new chat here.';
  const item = { k: 'me', text, at: Date.now(), state: 'Sending' }, off = () => onTheWay.set(id, (onTheWay.get(id) ?? []).filter((x) => x !== item)), draw = () => { if (current.id === id) showItems(current.items.length); };
  onTheWay.set(id, [...(onTheWay.get(id) ?? []), item]); draw(); toEnd();
  post('/send', { id, text, ...options }).then((r) => { if (!r.passed) { off(); if (current.id === id) openChat(id); return; } item.state = 'Sent'; draw(); fresh(); }, (e) => { off(); draw(); if (current.id === id) { if (!$('text').value.trim()) { $('text').value = text; grow(); } say(e.message); } if (options.call) voice.tell(e.message); }); return '';
}
// Its words came back in the chat itself, so the copy on the way can go. On a call, answers are read aloud.
si.arrived = (list) => { for (const x of list) { if (x.k === 'me') { const l = onTheWay.get(current.id) ?? [], i = l.findIndex((o) => o.text.replace(/\s+/g, ' ').trim() === x.text.replace(/\s+/g, ' ').trim()); if (i >= 0) onTheWay.set(current.id, l.filter((_, n) => n !== i)); } if (x.k === 'si' && voice.calling()) { voice.newAnswer(x.n); voice.spoken(x.n, x.text, true); } } };
$('stop').onclick = () => post('/stop', { id: current.id }).catch((e) => say(e.message));

// What Claude may do without asking, and which model answers. Both can change in the middle of a chat.
const MODES = { manual: ['Asks before changes', 'It looks around freely, and asks before it changes or runs anything.'], acceptEdits: ['Changes files freely', 'It changes files without asking, and still asks before it runs commands.'], auto: ['Works on its own', 'It gets on with it, and asks only when something looks risky.'], plan: ['Plans first', 'It only reads, then shows you a plan to approve.'] };
const kept = (k) => { const v = keep.get(k) ?? ''; return k === 'mode' ? (MODES[v] ? v : 'manual') : v; }, chosenFor = { mode: kept('mode'), model: kept('model') }, named = (v) => (LOCAL.test(v) ? si.local?.models.find((m) => m.id === v) : null) ?? (models ?? []).find((m) => m.value === v) ?? (v ? (models ?? []).find((m) => m.id === v) : null);
function picks() { put('mode-name', MODES[chosenFor.mode][0]); put('model-name', named(chosenFor.model)?.name ?? (here() ? localName(chosenFor.model) : 'Usual model')); const call = `Call ${si.who()}`; $('phone').title = call; $('phone').setAttribute('aria-label', call); const l = STARTS[here() ? 1 : 0]; [...$('hello').querySelectorAll('button')].forEach((b, i) => { if (b.textContent !== l[i]) b.textContent = l[i]; }); }
const STARTS = [['What are my sessions working on?', 'What changed in my files today?', 'How busy is my PC right now?'], ['What’s in this folder?', 'Which files here changed last?', 'Make a to-do list and save it as a file']];
function choose(k, v) {
  if (k === 'model' && current.id && here(v) !== here()) { const s = session(), typed = $('text').value; keep.set('model', v); newChat(si.projects.find((p) => p.id === s?.project) ?? null); $('text').value = typed; grow(); return say(`This is a new chat, with ${si.who()}. A chat stays either with Claude or with models on your PC.`, false); }
  chosenFor[k] = v; keep.set(k, v); picks(); if (current.own) post('/set', { id: current.id, [k]: v }).catch((e) => say(e.message)); say(k === 'model' ? `${named(v)?.name ?? 'The usual model'} answers from your next message.` : `From now on, ${si.who()} ${MODES[v][0][0].toLowerCase()}${MODES[v][0].slice(1)}.`, false); $('text').focus(); }
$('mode').onclick = () => menu($('mode'), Object.entries(MODES).map(([v, [name, about]]) => ({ name, about, on: v === chosenFor.mode, press: () => choose('mode', v) })));
const modelRow = (m) => ({ name: m.name + (m.value ? '' : ', the usual one'), about: m.about, on: !here() && (named(chosenFor.model)?.value ?? '') === m.value, press: () => choose('model', m.value) });
const localRow = (m) => ({ name: m.name, about: [m.size ? size(m.size) : m.where, m.vision ? 'sees pictures' : '', m.loaded && m.source === 'file' ? 'loaded and ready' : { some: 'slower', big: 'too big for this PC' }[m.fit?.state]].filter(Boolean).join(', '), on: chosenFor.model === m.id, press: () => choose('model', m.id) });
$('model').onclick = () => { const mine = si.local?.models ?? [], few = [...mine.filter((m) => m.loaded || m.id === chosenFor.model), ...mine.filter((m) => !m.loaded && m.id !== chosenFor.model)].slice(0, 6), local = ['On this PC', ...few.map(localRow), { name: mine.length > few.length ? `All ${mine.length} models` : mine.length ? 'Get more models' : 'Get a model', about: 'From Hugging Face, or your own', icon: 'models', press: () => side.open('models') }]; if (!models) return menu($('model'), local); const first = models[0], now = models.filter((m) => !m.old && (m === first || m.id !== first.id)), old = models.filter((m) => m.old); menu($('model'), ['Claude', ...now.map(modelRow), ...(old.length ? [{ name: 'Older models', about: `${old.length} more`, on: old.some((m) => m.value === chosenFor.model), press: () => setTimeout(() => menu($('model'), old.map(modelRow))) }] : []), ...local]); };

// Pictures you add to a message: pasted, dropped or picked. Large ones are made smaller first.
let pics = []; const showPics = () => { $('adding').hidden = !pics.length; $('adding').replaceChildren(...pics.map((p) => { const i = make('img'), b = make('button', 'pic', i); i.src = p.url; i.alt = ''; b.setAttribute('aria-label', 'Take this picture off'); b.title = 'Take it off'; b.onclick = () => { pics = pics.filter((x) => x !== p); showPics(); grow(); }; return b; })); };
async function addPics(files) {
  for (const f of files) { if (!f.type.startsWith('image/')) { say('Only pictures can be added this way. For another file, choose it on the Files page and press “Ask about it”.'); continue; } if (pics.length >= 8) { say('Eight pictures is the most for one message.'); break; }
    try { const b = await createImageBitmap(f), k = Math.min(1, 1800 / Math.max(b.width, b.height)), c = document.createElement('canvas'); c.width = Math.round(b.width * k); c.height = Math.round(b.height * k); c.getContext('2d').drawImage(b, 0, 0, c.width, c.height); let url = c.toDataURL('image/png'); if (url.length > 2_500_000) url = c.toDataURL('image/jpeg', .9); pics.push({ url, type: url.slice(5, url.indexOf(';')), data: url.slice(url.indexOf(',') + 1) }); } catch { say('That picture couldn’t be read.'); } } showPics(); grow(); $('text').focus();
}
$('add').onclick = () => $('add-file').click(); $('add-file').onchange = () => { addPics($('add-file').files).then(() => { $('add-file').value = ''; }); }; $('text').addEventListener('paste', (e) => { const l = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/')); if (l.length) { e.preventDefault(); addPics(l); } });
addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files') && !document.querySelector('dialog[open]')) e.preventDefault(); }); $('chat').addEventListener('drop', (e) => { e.preventDefault(); addPics(e.dataTransfer.files); });
for (const b of $('hello').querySelectorAll('button')) b.onclick = () => { $('text').value = b.textContent; $('write').requestSubmit(); };
$('signin-go').onclick = async () => { if (noClaude) return side.open('models'); $('signin-go').disabled = true; try { await post('/signin'); put('signin-text', 'Sign in in the Claude Code window. SI carries on by itself when you’re done.'); put('signin-go', 'Open it again'); } catch (e) { put('signin-text', e.message); } finally { $('signin-go').disabled = false; } };
$('talk').addEventListener('click', (e) => { const f = e.target.closest?.('.file'); if (f) peek(full(f.dataset.file)); });

// ---- What the server tells the page
const stream = new EventSource('/stream'), on = (n, f) => stream.addEventListener(n, (e) => f(JSON.parse(e.data))); let lost = false;
si.pickFolder = () => { $('folder-path').value = roots[0] ?? ''; put('folder-note', ''); $('folder').showModal(); $('folder-path').select(); }; $('folder-cancel').onclick = () => $('folder').close();
$('folder-form').onsubmit = async (e) => { e.preventDefault(); $('folder-save').disabled = true; try { roots = (await post('/folder', { path: $('folder-path').value })).roots; place = -1; await loadFiles(); showHead(); $('folder').close(); } catch (x) { put('folder-note', x.message); } finally { $('folder-save').disabled = false; } };

let made = 0; on('hello', (d) => { if (made && made !== d.made && !$('text').value) return location.reload(); made = d.made; roots = d.roots; if (d.web) si.home = d.web; if (d.models) showModels(d.models); if (lost) { lost = false; if (current.id) openChat(current.id); } showHead(); });
on('projects', (d) => { si.projects = d; side.showSessions(); });
on('sessions', (d) => { sessions = si.sessions = d; side.showSessions(); workers(); showHead(); const s = session(); showPlan(); if (s && !current.own && (s.at !== current.at || s.state !== current.was)) { const was = current.was; current.at = s.at; current.was = s.state; if (was !== undefined && was !== s.state) showItems(current.items.length - 1); fresh(); } });
on('local', (d) => { si.local = d; settle(); picks(); modelsPage.show(); }); on('model', (d) => modelsPage.heard(d)); on('download', (d) => modelsPage.download(d)); on('making', (d) => create.heard(d));
on('changed', (d) => map.touch(d)); on('models', showModels); on('signin', (d) => { signed = !d.needed; noClaude = d.found === false; if (noClaude) { put('signin-text', 'Claude isn’t on this PC yet. Install the Claude desktop app, or chat with a model that runs right here.'); put('signin-go', 'Pick a model'); } settle(); showHead(); });
// Without Claude, a new chat goes to a model on this PC if there is one.
let noClaude = false; const settle = () => { const m = si.local?.models.find((x) => x.loaded) ?? si.local?.models.find((x) => x.fit?.state !== 'big'); if (noClaude && m && !current.id && !here() && !kept('model')) { chosenFor.model = m.id; showHead(); } };
on('chat', (d) => { if (d.id !== current.id) return; const was = current.working, did = current.doing; Object.assign(current, d); if (here(d.model) && d.mode && d.mode !== chosenFor.mode) chosenFor.mode = d.mode; showHead(); if (was !== d.working || did !== d.doing) showItems(current.items.length - 1); showPlan(); });
on('item', ({ id, item }) => { if (id !== current.id || !current.own) return; const old = current.items[item.n], same = old && old.k === 'step' && old.state === item.state && old.text === item.text; current.items[item.n] = { ...item, fresh: true }; if (!same) showItems(item.n); if (item.k === 'step') showPlan(); if (item.k === 'si') { if (item.live !== false || !old) voice.newAnswer(item.n); voice.spoken(item.n, item.text, !item.live); } if (item.k === 'ask') voice.onAsk(current.items[item.n]); });
let soon = null; on('more', ({ id, n, text }) => { const i = id === current.id && current.own && current.items[n]; if (!i) return; i.text += text; voice.spoken(n, i.text, false); soon ??= requestAnimationFrame(() => { soon = null; showItems(n); }); });
stream.onerror = () => { lost = true; put('summary', 'SI stopped. Starting it again…'); host?.postMessage('lost'); };
function showModels(list) { models = list; if (chosenFor.model && !here() && !named(chosenFor.model)) chosenFor.model = ''; picks(); }

// ---- Glass, the background and the window
const glass = (v) => { document.documentElement.style.setProperty('--tint', (.9 - v / 100 * .66).toFixed(2)); document.documentElement.style.setProperty('--blur', `${Math.round(38 - v / 100 * 20)}px`); }; $('glass').value = keep.get('glass') ?? 55; glass($('glass').value); $('glass').oninput = (e) => { glass(e.target.value); keep.set('glass', e.target.value); };
backdrop.start((dim, lit) => map.tint(dim, lit)); $('background').onclick = backdrop.gallery;
const wide = (on) => { document.documentElement.classList.toggle('wide', on); $('wide').setAttribute('aria-pressed', on); keep.set('wide', on ? 1 : ''); if (on && side.shown()) side.close(); room(); }; $('wide').onclick = () => wide(!document.documentElement.classList.contains('wide'));
const host = window.chrome?.webview; if (host) { document.documentElement.classList.add('own'); $('window').hidden = false; for (const b of $('window').children) b.onclick = () => host.postMessage(b.dataset.window); document.querySelector('header').ondblclick = (e) => { if (!e.target.closest('button, label')) host.postMessage('maximize'); }; host.addEventListener('message', (e) => document.documentElement.classList.toggle('maximized', e.data === 'maximized')); host.postMessage('ready'); }
addEventListener('resize', room); if (keep.get('wide')) wide(true); panel.toggle((keep.get('panel') ?? (innerWidth > 1380 ? 'on' : 'off')) === 'on', false); room(); grow(); showHead(); loadFiles(); let read = Date.now(); addEventListener('focus', () => { if (Date.now() - read > 10 * 60_000) { read = Date.now(); loadFiles(true); } });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('dialog[open], :popover-open')) { if (chosen >= 0) select(-1); else if (side.shown() && !e.target.closest('#chat')) side.close(); } if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'f')) { e.preventDefault(); side.open('search'); } if ((e.ctrlKey || e.metaKey) && e.key === 'm') { e.preventDefault(); voice.dictate(); } if ((e.ctrlKey || e.metaKey) && e.key === 'n') { e.preventDefault(); newChat(); } });
