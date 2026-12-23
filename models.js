// The Models page: the models on this PC, how each one answers, and new ones from Hugging Face.
import { $, make, post, size, plural, mark, iconButton, menu, sure, si } from './bits.js';

const get = async (url) => { const r = await fetch(url), d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error ?? 'That didn’t work. Try again.'); return d; };
const button = (text, press, cls = '') => { const b = make('button', cls, text); b.onclick = press; return b; }, quiet = (t) => make('p', 'quiet', t);
const FIT = { card: ['check', 'Fits your graphics card'], some: ['scheduled', 'Runs, but slower'], big: ['close', 'Too big for this PC'] };
const fits = (f) => (f ? make('span', 'fit ' + f.state, mark(FIT[f.state][0]), FIT[f.state][1]) : '');
const root = make('div', 'models'), note = make('p', 'note bad'), need = make('div', 'need'), have = make('ul', 'rows'), coming = make('ul', 'rows coming'), rows = new Map(), state = new Map();
const trouble = (e) => { note.textContent = e.message ?? ''; note.hidden = !note.textContent; }, doing = (p) => Promise.resolve(p).then(() => trouble({}), trouble);

// ---- What is here
function row(id) {
  const name = make('b'), about = make('small'), how = make('span', 'how'), tune = make('div', 'tune'), chat = button('Chat', () => si.chatWith(id)), li = make('li'); let m = null;
  const set = iconButton('edit', 'Settings', () => { tune.hidden = !tune.hidden; set.setAttribute('aria-expanded', !tune.hidden); if (!tune.hidden) settings(m, tune); }), more = iconButton('more', 'More', () => menu(more, [
    m.source === 'file' && !m.loaded && { name: 'Load it now', icon: 'run', press: () => doing(post('/local/load', { id })) }, m.source === 'file' && m.loaded && { name: 'Give its memory back', icon: 'close', press: () => doing(post('/local/unload', { id })) },
    m.file && { name: 'Show in Explorer', icon: 'projects', press: () => doing(post('/show', { path: m.file })) },
    m.mine && { name: 'Delete from this PC', icon: 'close', press: async () => { if (await sure(`Delete ${m.name}?`, `This frees ${size(m.size)}. You can download it again later.`, 'Delete')) doing(post('/local/delete', { id })); } }]));
  tune.hidden = true; set.setAttribute('aria-expanded', 'false'); li.append(make('div', 'top', make('div', 'what', name, about, how), chat, set, more), tune);
  return { li, tune, show(x) {
    m = x; const s = state.get(id); name.textContent = m.name; for (const [b, t] of [[set, 'Settings for'], [more, 'More for']]) { b.title = `${t} ${m.name}`; b.setAttribute('aria-label', b.title); }
    about.textContent = [m.params, m.size ? size(m.size) : '', m.vision ? 'sees pictures' : '', m.where === 'This PC' ? '' : `from ${m.where}`].filter(Boolean).join(', ');
    const loading = s?.state === 'loading', key = [m.loaded, loading, s?.why, m.fit?.state].join(); if (how.dataset.key === key) return; how.dataset.key = key;
    how.replaceChildren(loading ? make('span', 'fit going', 'Loading…') : m.loaded && m.source === 'file' ? make('span', 'fit on', make('i'), 'Loaded and ready') : s?.state === 'failed' ? make('span', 'fit big', mark('close'), s.why) : fits(m.fit)); more.hidden = !m.file && m.source !== 'file';
  } };
}
export function show() { // draws what changed and leaves open settings alone
  const d = si.local; if (!d) return; const ids = new Set(d.models.map((m) => m.id)); for (const [id, r] of rows) if (!ids.has(id)) { r.li.remove(); rows.delete(id); }
  d.models.forEach((m, i) => { if (!rows.has(m.id)) rows.set(m.id, row(m.id)); const r = rows.get(m.id); r.show(m); if (have.children[i] !== r.li) have.insertBefore(r.li, have.children[i] ?? null); });
  const why = !d.program && !d.models.some((m) => m.source !== 'file') ? 'program' : !d.models.length ? 'none' : ''; if (need.dataset.why !== why) { need.dataset.why = why; need.hidden = !why; need.replaceChildren(...(why === 'program' ? [make('p', '', 'SI runs models with llama.cpp, a free program that isn’t on this PC yet. Put it in C:\\llama.cpp, then press Look again. Models in Ollama and LM Studio work without it.'), button('Get llama.cpp', () => si.web('https://github.com/ggml-org/llama.cpp/releases', 'llama.cpp'), 'main')] : why ? [make('p', '', 'There are no models on this PC yet. Pick one below to get started.')] : [])); }
  if (!coming.childElementCount) for (const j of d.downloads) download(j); places();
}
export function heard(x) { state.set(x.id, x); const m = si.local?.models.find((y) => y.id === x.id); if (m) { m.loaded = x.state === 'ready'; rows.get(x.id)?.show(m); } }

// ---- How one model answers
const K = (n) => `${Math.round(n / 1024)}K`, memory = (n) => `${+(n / 2 ** 30).toFixed(n < 2 ** 30 * 9.95 ? 1 : 0)} GB`, pages = (n) => { const p = n / 1024 * 1.5; return `about ${p < 20 ? Math.round(p) : Math.round(p / 25) * 25 || 25} pages`; };
async function settings(m, box) {
  if (!box.childElementCount) box.append(quiet('Reading its settings…')); let d; try { d = await get('/local/settings?id=' + encodeURIComponent(m.id)); } catch (e) { return box.replaceChildren(quiet(e.message)); }
  const s = d.settings, own = m.source === 'file', said = make('span', 'quiet'); said.setAttribute('role', 'status'); let n = 0;
  const save = async (changes, usual) => { try { const r = await post('/local/set', { id: m.id, changes, usual }); Object.assign(s, r.settings); said.textContent = r.again ? 'Saved. It loads again with your next message.' : 'Saved'; trouble({}); return true; } catch (e) { trouble(e); } };
  const field = (name, input, help) => { input.id ||= `tune-${m.id.replace(/\W/g, '')}-${n++}`; const l = make('label', '', name); l.htmlFor = input.id; return make('div', 'field', l, input, ...(help ? [help] : [])); };
  const pick = (key, list, then) => { const i = make('select'); for (const [v, t] of list) { const o = make('option', '', t); o.value = v; i.append(o); } const now = String(s[key]); if (!list.some(([v]) => String(v) === now)) { const o = make('option', '', now); o.value = now; i.append(o); } i.value = now; i.onchange = () => { const v = i.value; save({ [key]: v !== '' && !Number.isNaN(Number(v)) ? Number(v) : v }).then(then); }; return i; };
  const slide = (key, lo, hi, step, a, b) => { const i = make('input'), out = make('output', '', String(s[key])); i.type = 'range'; Object.assign(i, { min: lo, max: hi, step }); i.value = s[key]; i.oninput = () => { out.textContent = i.value; }; i.onchange = () => save({ [key]: Number(i.value) }); return [i, make('div', 'ends', make('span', '', a), out, make('span', '', b))]; };
  const room = make('div', 'room'), lengths = () => { // what the chosen length takes on the graphics card
    const { card, lengths: l, usual } = d.room, at = s.context || usual, x = l.toSorted((a, b) => Math.abs(a.context - at) - Math.abs(b.context - at))[0]; room.hidden = !own || !card.total || !x; if (room.hidden) return; const mine = Math.min(x.need, card.total), others = Math.max(0, Math.min(card.total - mine, card.total - card.free - (m.loaded ? mine : 0))), bar = make('div', 'gauge'); for (const [cls, v] of [['mine', mine], ['others', others]]) { const i = make('i', cls); i.style.width = `${v / card.total * 100}%`; bar.append(i); } bar.setAttribute('aria-hidden', 'true');
    room.replaceChildren(bar, make('small', '', x.state === 'card' ? `Takes about ${memory(x.need)} of your graphics card’s ${memory(card.total)}. Other apps use ${memory(others)} now.` : x.state === 'some' ? `Needs about ${memory(x.need)}, and your graphics card has ${memory(card.total)}. The rest runs on the processor, which is slower.` : `Needs about ${memory(x.need)}, more than this PC has.`)); };
  const [steady, ends] = slide('temperature', 0, 2, .05, 'Steady', 'Inventive'), more = make('details', 'extra', make('summary', '', 'More settings', mark('down'))), extra = make('div', 'fields');
  if (own || m.source === 'ollama') extra.append(field('Longest answer', pick('answer', [[0, 'Automatic'], [1024, 'Short, 1K'], [4096, 'Medium, 4K'], [8192, 'Long, 8K'], [16384, 'Very long, 16K']])));
  if (own) extra.append(field('Runs on', pick('layers', [['auto', 'Automatic'], ['all', 'Graphics card only'], [0, 'Processor only']])));
  for (const [name, key, lo, hi, step, a, b] of [['Word choice', 'topP', .05, 1, .05, 'Safe', 'Varied'], ['Repeating itself', 'repeat', 1, 1.5, .01, 'Allowed', 'Avoided']]) { const [i, e] = slide(key, lo, hi, step, a, b); extra.append(field(name, i, e)); }
  if (m.vision && own) { const i = make('input', 'switch'); i.type = 'checkbox'; i.setAttribute('role', 'switch'); i.checked = s.eyes; i.onchange = () => save({ eyes: i.checked }).then(lengths); extra.append(field('Sees pictures', i)); }
  more.append(extra); more.open = box.querySelector('details')?.open ?? false;
  box.replaceChildren(make('div', 'fields', ...(own || m.source === 'ollama' ? [field('How much it keeps in mind', pick('context', [[0, own ? `Automatic, ${pages(d.room.usual)} now` : 'Automatic'], ...d.room.lengths.map((l) => [l.context, `${pages(l.context).replace(/^a/, 'A')}, ${K(l.context)}${own && l.state !== 'card' ? ', slower' : ''}`])], lengths), room)] : []), field('Style', steady, ends),
    ...(m.thinks ? [field('Thinks before it answers', pick('think', [['auto', 'When it helps'], ['on', 'Always'], ['off', 'Never, which is faster']]))] : []), ...(own ? [field('Stays loaded', pick('keep', [[2, '2 minutes after a chat'], [10, '10 minutes after a chat'], [60, 'An hour after a chat'], [-1, 'Until SI closes']]))] : [])), more,
    make('div', 'row', button('Usual settings', async () => { if (await save({}, true)) { await settings(m, box); box.querySelector('.row button').focus(); } }), said)); lengths();
}

// ---- Downloads
const jobs = new Map(), plain = (n) => n.replace(/ (?:UD-)?(?:I?Q\d\S*|BF16|F16|F32)$/i, ''), left = (s) => (s < 50 ? 'less than a minute left' : s < 90 ? 'about a minute left' : s < 5400 ? `about ${Math.round(s / 60)} minutes left` : `about ${(s / 3600).toFixed(1)} hours left`);
export function download(j) {
  let r = jobs.get(j.id); if (['done', 'gone', 'cancelled'].includes(j.state)) { r?.li.remove(); jobs.delete(j.id); coming.hidden = !jobs.size; if (r && !/mmproj/i.test(j.file)) { if (j.state === 'done') said.textContent = `${plain(j.name)} is ready to use.`; draw(); } return; }
  if (!r) { const words = make('small'), i = make('i'), stop = iconButton('close', `Cancel ${j.name}`, async () => { if (await sure(`Cancel ${j.name}?`, 'What has arrived so far is deleted.', 'Cancel download', 'Keep it')) doing(post('/hub/cancel', { id: j.id })); }), hold = button('Pause', () => doing(post(hold.dataset.do, { id: j.id }))); r = { words, i, hold, li: make('li', '', make('div', 'top', make('div', 'what', make('b', '', plain(j.name)), words, make('div', 'gauge', i)), hold, stop)) }; Object.assign(r, { repo: j.repo, file: j.file }); jobs.set(j.id, r); coming.append(r.li); }
  r.i.className = 'mine'; r.i.style.width = `${j.total ? j.done / j.total * 100 : 0}%`; const going = j.state === 'going' || j.state === 'checking'; r.hold.dataset.do = going ? '/hub/pause' : '/hub/resume'; r.hold.textContent = going ? 'Pause' : j.state === 'failed' ? 'Try again' : 'Resume';
  r.words.textContent = [j.words, j.state === 'going' && j.speed ? `${size(Math.round(j.speed))} a second` : '', j.left ? left(j.left) : ''].filter(Boolean).join(', '); coming.hidden = false;
}

// ---- Hugging Face
const words = make('input', 'find'), found = make('ul', 'rows hub'), said = make('p', 'quiet'), license = (l) => ({ 'apache-2.0': 'Apache 2.0', mit: 'MIT', other: 'its own', 'Not stated': 'not stated' })[l] ?? l, count = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} million` : n >= 1000 ? `${Math.round(n / 1000)} thousand` : String(n));
const GRADE = (q) => (/^(BF|F)\d/i.test(q) ? 'The original, very large' : { 1: 'Tiny, makes many mistakes', 2: 'Very small, makes more mistakes', 3: 'Small, less exact', 4: 'A good balance', 5: 'A little better, larger', 6: 'A little better, larger', 8: 'Close to the original' }[/\d/.exec(q)?.[0]] ?? 'One version');
let asked = 0, soon = null, list = null, openId = null;
function draw() { found.replaceChildren(...(list ?? []).map((m) => entry(m))); }
function entry(m) {
  const b = make('button', 'plain', make('span', 'what', make('b', '', m.name), make('small', '', [m.by, m.params ? (m.params < 1 ? `${Math.round(m.params * 1000)}M` : `${+m.params.toFixed(1)}B`) : '', m.size ? `about ${size(m.size)}` : '', m.sees ? 'sees pictures' : ''].filter(Boolean).join(', '))), fits(m.fit)), more = make('div', 'files'), li = make('li', '', b, more), on = openId === m.id;
  more.hidden = !on; b.setAttribute('aria-expanded', on); if (on) files(m, more); b.onclick = () => { const to = more.hidden; openId = to ? m.id : null; for (const x of found.querySelectorAll('.files')) { x.hidden = true; x.previousSibling.setAttribute('aria-expanded', 'false'); } more.hidden = !to; b.setAttribute('aria-expanded', to); if (to && !more.childElementCount) files(m, more); }; return li;
}
async function files(m, box) {
  box.replaceChildren(quiet('Asking Hugging Face…')); let d; try { d = await get('/hub/model?id=' + encodeURIComponent(m.id)); } catch (e) { return box.replaceChildren(quiet(e.message)); }
  const page = button('Its page', () => si.web(d.link, d.name)), about = quiet(`License: ${license(d.license)}. Downloaded ${count(d.downloads)} times.`), main = d.files.filter((f) => !f.eyes && f.kind === 'gguf'), eyes = d.files.find((f) => f.eyes && f.best), best = main.find((f) => f.best);
  if (d.gated) return box.replaceChildren(make('div', 'row', about, page), quiet(d.words)); if (!main.length) return box.replaceChildren(make('div', 'row', about, page), quiet('This model has no files SI can run.'));
  const one = (f) => { const total = f.size + (eyes && !eyes.here ? eyes.size : 0), go = button(f.here ? 'On this PC' : `Download ${size(total)}`, async () => { go.disabled = true; go.textContent = 'Starting…'; try { const r = await post('/hub/get', { id: d.id, file: f.file, eyes: eyes && !eyes.here ? eyes.file : null }); r.downloads.forEach(download); go.textContent = 'Downloading'; trouble({}); root.scrollIntoView({ block: 'start' }); } catch (e) { go.disabled = false; go.textContent = `Download ${size(total)}`; trouble(e); } }, f === best && !f.here ? 'main' : ''); go.disabled = f.here; if ([...jobs.values()].some((r) => r.repo === d.id && r.file === f.file)) { go.disabled = true; go.textContent = 'Downloading'; } return make('li', '', make('div', 'what', make('b', '', f === best ? 'Best for this PC' : GRADE(f.quant)), make('small', '', [f.quant, size(f.size), f === best ? GRADE(f.quant).toLowerCase() : ''].filter(Boolean).join(', ')), fits(f.fit)), go); };
  const rest = main.filter((f) => f !== best), all = make('details', 'extra', make('summary', '', best ? `${plural(rest.length, 'other version')}` : 'All versions', mark('down')), make('ul', '', ...rest.map(one))); all.open = !best; box.replaceChildren(...(best ? [make('ul', '', one(best))] : []), ...(rest.length ? [all] : []), make('div', 'row', about, page));
}
async function search() {
  const w = words.value.trim(), me = ++asked; said.textContent = 'Asking Hugging Face…'; let l; try { l = await get('/hub?q=' + encodeURIComponent(w)); } catch (e) { if (me === asked) { said.textContent = e.message; list = []; draw(); } return; } if (me !== asked) return;
  if (!w) { const had = new Set(); l = l.filter((m) => { const k = m.name.toLowerCase(); if (had.has(k) || !m.chats || !m.fit || m.fit.state === 'big' || /uncensored|abliterat|heretic|nsfw|erotic|derestrict|\b(asr|tts|ocr|embed\w*|rerank\w*|whisper|audio|draft)\b/i.test(m.id.replace(/[-_.]/g, ' '))) return false; had.add(k); return true; }).sort((a, b) => (b.fit.state === 'card') - (a.fit.state === 'card')).slice(0, 10); }
  list = l; said.textContent = l.length ? (w ? '' : 'Popular ones that run on this PC') : 'Nothing on Hugging Face matches that.'; draw();
}
Object.assign(words, { type: 'search', placeholder: 'Find a model on Hugging Face', autocomplete: 'off', spellcheck: false }); words.setAttribute('aria-label', words.placeholder); words.oninput = () => { clearTimeout(soon); soon = setTimeout(search, 450); }; words.onkeydown = (e) => { if (e.key === 'Enter') { clearTimeout(soon); search(); } }; said.setAttribute('role', 'status');

// ---- More places to look
const folders = make('ul'), folder = make('input', 'find'), server = make('input', 'find'), key = make('input', 'find'); let shownPlaces = '';
function places() { const d = si.local, k = JSON.stringify([d.folders, d.servers]); if (k === shownPlaces) return; shownPlaces = k; folders.replaceChildren(...[...d.folders.map((p) => ['/local/folder', { path: p }, p]), ...d.servers.map((s) => ['/local/server', { url: s.url }, s.name === s.url ? s.url : `${s.name}, ${s.url}`])].map(([to, what, text]) => make('li', 'top', make('span', 'what', text), iconButton('close', `Stop using ${text}`, () => doing(post(to, { ...what, off: true })))))); }
const add = (name, inputs, send) => { const f = make('form', 'adds', ...inputs, make('button', '', 'Add')); f.lastChild.type = 'submit'; f.onsubmit = (e) => { e.preventDefault(); doing(send().then(() => inputs.forEach((i) => { i.value = ''; }))); }; return make('div', '', make('h4', '', name), f); };
for (const [i, text] of [[folder, 'C:\\models'], [server, 'http://192.168.1.20:8080'], [key, 'Key, if it needs one']]) { i.placeholder = text; i.setAttribute('aria-label', { [text]: text, 'C:\\models': 'Folder with models', 'http://192.168.1.20:8080': 'Address of the server' }[text]); i.autocomplete = 'off'; i.spellcheck = false; } key.type = 'password';
const elsewhere = make('details', 'extra', make('summary', '', 'More places to look', mark('down')), quiet('SI already finds models in the usual folders, and in Ollama and LM Studio while they’re open.'), folders, add('A folder on this PC', [folder], () => post('/local/folder', { path: folder.value })), add('A server you run', [server, key], () => post('/local/server', { url: server.value, key: key.value })), quiet('SI forgets the key when it closes.'));

note.hidden = coming.hidden = need.hidden = true; note.setAttribute('role', 'alert'); root.append(note, coming, need, have, elsewhere, make('h3', '', 'Get more'), words, said, found);
export function page(head, box) {
  const again = button('Look again', async () => { again.disabled = true; try { si.local = await get('/local?new'); show(); } catch (e) { trouble(e); } again.disabled = false; }); head('Models', again); box.replaceChildren(root); trouble({}); if (!si.local) have.replaceChildren(make('li', 'quiet', 'Looking for models on this PC…')); else show(); if (!list) search();
}
