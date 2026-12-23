// Looks at one thing, large: a picture from a chat, or a file on this PC without leaving SI.
import { $, put, make, post, size, ago, plural, si } from './bits.js';
import { write } from './text.js';

let around = [], at = 0, open = null;
const v = $('viewer'), room = $('viewer-room');
const name = (f) => f.split(/[\\/]/).pop();
export const pictureOf = (path) => (/\.(png|jpe?g|webp|gif)$/i.test(path) ? '/image?path=' + encodeURIComponent(path) : null);
function show(...kids) { room.replaceChildren(...kids); v.classList.remove('full'); if (!v.open) v.showModal(); }
function look() {
  const p = around[at], i = make('img'); i.src = p.u; i.alt = p.name || 'Picture'; i.id = 'viewer-img'; i.onclick = () => v.classList.toggle('full'); v.className = 'pictures'; show(i); put('viewer-name', p.name || 'Picture'); put('viewer-count', around.length > 1 ? `${at + 1} of ${around.length}` : '');
  $('viewer-back').disabled = !at; $('viewer-next').disabled = at === around.length - 1; $('viewer-back').hidden = $('viewer-next').hidden = around.length < 2; tools(p.path ? { path: p.path, opens: true } : null);
}
function tools(f) {
  open = f; $('viewer-open').hidden = !f?.opens; $('viewer-where').hidden = $('viewer-ask').hidden = !f; $('viewer-map').hidden = !f || !si.onMap(f.path);
}
const turn = (by) => { if (v.className.startsWith('pictures') && around[at + by]) { at += by; look(); } };
// `list` is every picture in the chat, so the arrow keys can go through them.
export function view(u, title = '', list = [], path = null) { around = list; at = around.findIndex((p) => p.u === u); if (at < 0) { around = [{ u, name: title, path }]; at = 0; } look(); }
export async function peek(path) {
  const pic = pictureOf(path); if (pic) return view(pic, name(path), [], path);
  let p; try { p = await (await fetch('/preview?path=' + encodeURIComponent(path))).json(); } catch { p = { error: 'SI stopped. Try again in a moment.' }; } if (p.error) return si.say(p.error);
  v.className = 'file ' + p.kind; put('viewer-name', p.name); put('viewer-count', p.kind === 'folder' ? 'Folder' : [size(p.size), `changed ${ago(p.at)}`].join(', ')); $('viewer-back').hidden = $('viewer-next').hidden = true; tools(p);
  const frame = (box) => { const f = make('iframe'); f.title = p.name; if (box) f.setAttribute('sandbox', box); f.src = p.url; return f; }, note = (t) => make('p', 'quiet', t);
  if (p.kind === 'pdf') show(frame()); else if (p.kind === 'page') show(frame('allow-scripts allow-forms allow-popups'));
  else if (p.kind === 'video' || p.kind === 'sound') { const m = make(p.kind === 'video' ? 'video' : 'audio'); m.controls = true; m.src = p.url; show(m); }
  else if (p.kind === 'writing' || p.kind === 'words') { const d = make('article', 'si'); d.append(write(p.text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '')) || ''); show(make('div', 'sheet', ...(p.kind === 'words' && !p.csv ? [note('These are the words only. Open it to see how it looks.')] : []), p.text.trim() ? d : note('This file is empty.'), ...(p.part ? [note('This is the start of a long file.')] : []))); }
  else if (p.kind === 'text') show(make('div', 'sheet', p.text.trim() ? make('pre', '', p.text) : note('This file is empty.'), ...(p.part ? [note('This is the start of a long file.')] : [])));
  else show(note(p.kind === 'folder' ? 'This is a folder.' : 'SI can’t show this kind of file.'));
}
$('viewer-back').onclick = () => turn(-1); $('viewer-next').onclick = () => turn(1); $('viewer-close').onclick = () => v.close(); v.onclose = () => room.replaceChildren();
addEventListener('keydown', (e) => { if (!v.open) return; const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (by && v.className.startsWith('pictures')) { e.preventDefault(); turn(by); } }); v.onclick = (e) => { if (e.target === v || e.target === room) v.close(); };
const act = (id, f) => { $(id).onclick = () => Promise.resolve(f(open.path)).catch((e) => put('viewer-count', e.message)); };
act('viewer-open', (path) => post('/launch', { path })); act('viewer-where', (path) => post('/show', { path })); act('viewer-ask', (path) => { v.close(); si.attach(path); }); act('viewer-map', (path) => { v.close(); si.showOnMap(path); });
