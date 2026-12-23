// The Create page: say what a picture should show, and this PC draws it. Nothing is sent anywhere.
import { make, keep, post, mark, iconButton, menu, sure, si } from './bits.js';
import { view, pictureOf } from './viewer.js';
import { added } from './backdrop.js';

const root = make('div', 'create'), form = make('form'), words = make('textarea', 'find'), shapes = make('div', 'shapes'), go = make('button', 'main', 'Make it'), stop = make('button', '', 'Stop'), note = make('p', 'note bad'), wall = make('ul', 'wall'), extra = make('details', 'extra', make('summary', '', 'More settings', mark('down'))), steps = make('input'), seed = make('input', 'find'), which = make('select'), avoid = make('input', 'find');
const SHAPES = { square: ['Square', 1], wide: ['Wide', 1344 / 768], tall: ['Tall', 768 / 1344] }, SAY = { starting: 'Getting ready. The first one takes longest.', loading: 'Loading the picture model', drawing: 'Drawing' }; let d = null, shape = SHAPES[keep.get('shape')] ? keep.get('shape') : 'wide', job = null;
const say = (t = '') => { note.textContent = t; note.hidden = !t; }, get = async () => { d = await (await fetch('/made')).json(); };

function size(li, s) { li.style.setProperty('--w', SHAPES[s]?.[1] ?? 1); return li; }
function tile(p) {
  const i = make('img'); i.src = pictureOf(p.path); i.alt = ''; i.loading = 'lazy'; i.decoding = 'async'; const b = make('button', 'shot', i, make('span', '', p.words)); b.setAttribute('aria-label', `Show ${p.words}`); b.onclick = () => view(pictureOf(p.path), p.words, d.pictures.map((x) => ({ u: pictureOf(x.path), name: x.words, path: x.path })));
  const more = iconButton('more', `More for ${p.words}`, () => menu(more, [
    { name: 'Use these words again', icon: 'again', press: () => { words.value = p.words; seed.value = p.seed; steps.value = p.steps; steps.oninput(); pick(p.shape); words.focus(); } }, { name: 'Make it the background', icon: 'create', press: () => post('/make/background', { id: p.id }).then(added).catch((e) => say(e.message)) },
    { name: 'Ask about it in the chat', icon: 'chat', press: () => si.attach(p.path) }, { name: 'Show in Explorer', icon: 'projects', press: () => post('/show', { path: p.path }).catch((e) => say(e.message)) },
    { name: 'Delete', icon: 'close', press: async () => { if (await sure('Delete this picture?', 'It’s removed from this PC for good.', 'Delete')) post('/make/delete', { id: p.id }).then(get).then(draw).catch((e) => say(e.message)); } }])); const li = size(make('li', '', b, more), p.shape); li.dataset.id = p.id; return li;
}
let making = null; // the picture being made takes its place on the wall at once
function progress() {
  if (!job) { making?.li.remove(); making = null; return; } if (!making) { const text = make('b'), i = make('i', 'mine'), what = make('small', '', job.words); making = { text, i, li: size(make('li', 'making', make('div', '', text, make('div', 'gauge', i), what)), job.shape ?? shape) }; text.setAttribute('role', 'status'); wall.prepend(making.li); }
  making.text.textContent = SAY[job.state] ?? 'Finishing'; making.i.style.width = `${job.state === 'drawing' ? 12 + job.part * 88 : job.state === 'loading' ? 8 : 3}%`;
}
function ready() { const can = !!d?.models.length; form.hidden = !can; go.disabled = !!job || !words.value.trim(); stop.hidden = !job; go.hidden = !!job; }
function draw() {
  const had = new Map([...wall.children].filter((x) => x.dataset.id).map((x) => [x.dataset.id, x])), l = d.pictures.map((p) => had.get(p.id) ?? tile(p)); wall.replaceChildren(...(making ? [making.li] : []), ...l); progress(); ready(); empty.replaceChildren(); empty.hidden = true;
  if (!d.models.length) { empty.hidden = false; const b = make('button', 'main', d.found ? 'How to add one' : 'Get ComfyUI'); b.onclick = () => si.web(d.found ? 'https://docs.comfy.org' : 'https://www.comfy.org/download', 'ComfyUI'); empty.append(make('p', '', d.found ? 'ComfyUI is here, but it has no picture model yet. SI can use FLUX.2 klein or any all-in-one model.' : 'SI makes pictures with ComfyUI, a free program that isn’t on this PC yet.'), b); }
  else if (!l.length && !job) { empty.hidden = false; empty.append(make('p', 'quiet', 'Pictures you make show here. They’re drawn on this PC and stay on it.')); }
  if (which.childElementCount !== d.models.length) { which.replaceChildren(...d.models.map((m) => { const o = make('option', '', m.name); o.value = m.id; return o; })); which.value = d.models.some((m) => m.id === keep.get('maker')) ? keep.get('maker') : d.models[0]?.id; which.onchange(); }
}
export function heard(x) { // what the server says while a picture is made
  const over = ['done', 'failed', 'stopped'].includes(x.state); job = over ? null : { shape: job?.shape, ...x }; if (!over) { progress(); return ready(); } if (x.state === 'failed') say(x.why); if (!root.isConnected) { making = null; d = null; return; } get().then(() => { progress(); draw(); if (x.state === 'done') words.select(); }).catch(() => { });
}

const pick = (s) => { shape = s; keep.set('shape', s); for (const b of shapes.children) b.setAttribute('aria-pressed', b.dataset.shape === s); }, field = (name, i, ...rest) => { i.id ||= 'make-' + name.replace(/\W/g, ''); const l = make('label', '', name); l.htmlFor = i.id; return make('div', 'field', l, i, ...rest); }, much = make('output');
for (const [k, [name]] of Object.entries(SHAPES)) { const b = make('button', '', make('i', k), name); b.dataset.shape = k; b.onclick = () => pick(k); shapes.append(b); } shapes.setAttribute('role', 'group'); shapes.setAttribute('aria-label', 'Shape'); pick(shape);
Object.assign(words, { rows: 3, maxLength: 2000, placeholder: 'A quiet harbor at dawn, warm lights on the water…' }); words.setAttribute('aria-label', 'What the picture should show'); words.oninput = ready; words.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } };
Object.assign(steps, { type: 'range', min: 1, max: 8, step: 1, value: 4 }); steps.oninput = () => { much.textContent = steps.value; }; which.onchange = () => { const m = d.models.find((x) => x.id === which.value); if (!m) return; keep.set('maker', m.id); steps.max = m.most; steps.value = m.steps; steps.oninput(); which.parentElement.hidden = d.models.length < 2; avoid.parentElement.hidden = m.id === 'klein'; };
Object.assign(seed, { inputMode: 'numeric', placeholder: 'New each time', autocomplete: 'off' }); avoid.autocomplete = 'off'; extra.append(make('div', 'fields', field('Picture model', which), field('Steps', steps, make('div', 'ends', make('span', '', 'Faster'), much, make('span', '', 'More careful'))), field('Seed', seed, make('small', '', 'The same seed and words give the same picture.')), field('Leave out', avoid)));
form.onsubmit = async (e) => { e.preventDefault(); if (!d || job || !words.value.trim()) return; say(); const n = seed.value.trim(); job = { shape, words: words.value.trim(), state: 'starting', part: 0 }; draw(); try { await post('/make', { words: words.value, shape, steps: Number(steps.value), seed: /^\d+$/.test(n) ? Number(n) : undefined, model: which.value, avoid: avoid.value }); } catch (x) { job = null; say(x.message); draw(); } };
stop.onclick = () => post('/make/stop').catch((e) => say(e.message)); go.type = 'submit'; note.hidden = form.hidden = true; note.setAttribute('role', 'alert'); const empty = make('div', 'need'); form.append(words, make('div', 'row', shapes, stop, go), extra); root.append(form, note, empty, wall);
export async function page(head, box) { head('Create'); box.replaceChildren(root); try { await get(); job = d.job ? { shape: job?.shape, ...d.job } : null; draw(); words.focus({ preventScroll: true }); } catch { say('SI stopped. Try again in a moment.'); } }
