// The picture behind everything. It changes by itself, and SI's few colours follow it.
import { $, make, keep, put, post } from './bits.js';

let all = [], now = null, front = $('desk-a'), timer = null, wait = 0, tint = () => { };
let own = (() => { try { return { off: [], every: 10, ...JSON.parse(keep.get('pictures')) }; } catch { return { off: [], every: 10 }; } })();
const save = () => keep.set('pictures', JSON.stringify(own)), url = (p) => `/picture?id=${p.id}&at=${p.at}`, used = () => all.filter((p) => !own.off.includes(p.id));

// The main hue of a picture, how colourful it is and how bright.
function read(img) {
  const c = document.createElement('canvas'), W = c.width = 96, H = c.height = 60, g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0, W, H);
  const d = g.getImageData(0, 0, W, H).data, bins = new Float64Array(36); let light = 0, rich = 0;
  for (let i = 0; i < d.length; i += 4) { const [r, gr, b] = [d[i], d[i + 1], d[i + 2]], hi = Math.max(r, gr, b), lo = Math.min(r, gr, b), k = hi - lo; light += .2126 * r + .7152 * gr + .0722 * b; rich += k; if (k < 20) continue; const x = (hi === r ? ((gr - b) / k + 6) % 6 : hi === gr ? (b - r) / k + 2 : (r - gr) / k + 4) * 60; bins[Math.floor(x / 10) % 36] += k; }
  const n = d.length / 4, best = bins.indexOf(Math.max(...bins)), hue = ((best * 10 + 5) * .97 + 18) % 360, teal = hue > 150 && hue < 240; // sea and sky leave the buttons nearly white, never teal
  return { hue, rich: Math.min(1, rich / n / 70) * (teal ? .12 : 1), light: light / n / 255 };
}
function colour({ hue, rich, light }) {
  const s = document.documentElement.style; s.setProperty('--hue', hue.toFixed(0)); s.setProperty('--rich', rich.toFixed(2)); s.setProperty('--shade', Math.min(.74, Math.max(.3, 1 - .2 / Math.max(.05, light))).toFixed(2)); // bright pictures are dimmed more, so words stay readable
  const rgb = (l, c) => { const a = hue * Math.PI / 180, x = c * Math.cos(a), y = c * Math.sin(a), L = (l + .3963 * x + .2158 * y) ** 3, M = (l - .1056 * x - .0639 * y) ** 3, S = (l - .0895 * x - 1.2915 * y) ** 3; return [4.0767 * L - 3.3077 * M + .231 * S, -1.2685 * L + 2.6098 * M - .3413 * S, -.0042 * L - .7034 * M + 1.7076 * S].map((v) => Math.min(1, Math.max(0, v) ** (1 / 2.2))); }; tint(rgb(.8, .035 * rich), rgb(.98, .015 * rich));
}
async function show(p) {
  const img = new Image(); img.src = url(p); try { await img.decode(); } catch { own.off.push(p.id); return next(); } // a picture that can't be shown is left out
  now = p; const back = front === $('desk-a') ? $('desk-b') : $('desk-a'); back.style.backgroundImage = `url("${img.src}")`; back.classList.add('on'); front.classList.remove('on'); front = back; colour(read(img)); keep.set('picture', p.id); mark();
}
function next() { const l = used(), o = l.filter((p) => p !== now); if (o.length) return show(o[Math.floor(Math.random() * o.length)]); if (l.length && now !== l[0]) return show(l[0]); }
function plan() { clearInterval(timer); wait = Date.now(); if (own.every) timer = setInterval(() => { if (!document.hidden && Date.now() - wait >= own.every * 60_000) { wait = Date.now(); next(); } }, 5000); }
export async function start(paint) { tint = paint; colour({ hue: 250, rich: .2, light: .2 }); try { all = await (await fetch('/pictures')).json(); } catch { } plan(); const last = all.find((p) => p.id === keep.get('picture')); const l = used(); if (last && l.includes(last)) show(last); else next(); }

// ---- The gallery
const small = new Map(); let filling = 0;
async function thumb(p) { if (!small.has(p.id)) { const b = await createImageBitmap(await (await fetch(url(p))).blob(), { resizeWidth: 320, resizeQuality: 'medium' }), c = document.createElement('canvas'); c.width = 320; c.height = 200; const k = Math.max(320 / b.width, 200 / b.height); c.getContext('2d').drawImage(b, (320 - b.width * k) / 2, (200 - b.height * k) / 2, b.width * k, b.height * k); b.close(); small.set(p.id, c.toDataURL('image/jpeg', .8)); } return small.get(p.id); }
function mark() { for (const b of $('gallery').querySelectorAll('[data-id]')) { b.setAttribute('aria-pressed', !own.off.includes(b.dataset.id)); b.classList.toggle('now', b.dataset.id === now?.id); } const n = used().length; put('gallery-note', !all.length ? 'No pictures yet. Add some of yours.' : n === all.length ? `All ${n} pictures take turns. Click one to leave it out.` : n ? `${n} of ${all.length} take turns.` : 'None are chosen, so the picture stays as it is.'); }
function draw() {
  $('gallery').replaceChildren(...all.map((p, i) => { const img = make('img'); img.alt = ''; const b = make('button', '', img); b.dataset.id = p.id; b.setAttribute('aria-label', `${p.from}, picture ${i + 1}`); b.title = p.from; b.onclick = () => { own.off = own.off.includes(p.id) ? own.off.filter((x) => x !== p.id) : [...own.off, p.id]; save(); mark(); }; const li = make('li', '', b); if (p.from === 'Yours') { const x = make('button', 'off', 'Remove'); x.onclick = async () => { try { await post('/unpicture', { id: p.id }); await again(); } catch (e) { put('gallery-note', e.message); } }; li.append(x); } return li; })); mark();
  const me = ++filling; (async () => { for (const p of all) { if (me !== filling || !$('pictures').open) return; try { $('gallery').querySelector(`[data-id="${p.id}"] img`).src = await thumb(p); } catch { } } })();
}
const again = async () => { all = await (await fetch('/pictures')).json(); draw(); };
export function gallery() { $('every').value = String(own.every); $('pictures').showModal(); draw(); again().catch(() => { }); }
$('every').onchange = () => { own.every = Number($('every').value); save(); plan(); };
$('next-picture').onclick = () => { wait = Date.now(); next(); }; $('all-pictures').onclick = () => { own.off = []; save(); mark(); }; $('no-pictures').onclick = () => { own.off = all.map((p) => p.id); save(); mark(); };
$('add-pictures').onclick = () => $('picture-file').click(); $('pictures-done').onclick = () => $('pictures').close(); $('pictures').onclick = (e) => { if (e.target === $('pictures')) $('pictures').close(); };
// Shows a picture that was just added to yours, such as one made on the Create page.
export async function added() { const had = new Set(all.map((p) => p.id)); all = await (await fetch('/pictures')).json(); const p = all.find((x) => !had.has(x.id)) ?? all.filter((x) => x.from === 'Yours').sort((a, b) => b.at - a.at)[0]; if (p) { own.off = own.off.filter((x) => x !== p.id); save(); wait = Date.now(); show(p); } }
$('picture-file').onchange = async (e) => { const l = [...e.target.files]; e.target.value = ''; let bad = 0; for (const f of l) { const r = await fetch('/picture', { method: 'POST', body: f }).catch(() => null); if (!r?.ok) bad++; } const had = new Set(all.map((p) => p.id)); await again(); const added = all.find((p) => !had.has(p.id)); if (added) await show(added); if (bad) put('gallery-note', `${bad} couldn’t be added. SI can use JPEG, PNG and WebP pictures up to 40 MB.`); };
