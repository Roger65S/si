// Web pages inside SI: artifacts, the pages of your Claude account and links from chats. SI's
// window lays a second, separate browser over the space this page leaves free for it, so those
// sites can't see SI and SI can't see your sign-in. window.cs is the other half.
import { $, make, put, iconButton, menu, si } from './bits.js';

const host = window.chrome?.webview, tell = (...a) => host.postMessage(['web', ...a].join('|'));
export const can = !!host;
let room = null, at = '', now = { url: '', title: '', back: false, forward: false, busy: false }, bar = null, last = '', watch = null;
const covered = () => !!document.querySelector('dialog[open], :popover-open');
function place() { // where the other browser goes, or nowhere while a box or menu is open over it
  if (!room) return; const r = room.getBoundingClientRect(), k = devicePixelRatio, s = !room.isConnected || covered() || r.width < 40 ? 'hide' : ['show', ...[r.left, r.top, r.width, r.height].map((v) => Math.round(v * k))].join('|'); if (s !== last) { last = s; tell(s); }
}
const loop = () => { if (!room) return; place(); watch = requestAnimationFrame(loop); };
// What you type is an address, or else something to search for.
const meant = (t) => { t = t.trim(); if (/^https?:\/\//i.test(t)) return /^http:\/\/(localhost|127\.0\.0\.1)([:/]|$)/i.test(t) ? t : t.replace(/^http:/i, 'https:'); if (/^(localhost|127\.0\.0\.1)([:/]|$)/i.test(t)) return 'http://' + t; return /^[^\s/]+\.[a-z]{2,}([:/?#]\S*)?$/i.test(t) ? 'https://' + t : 'https://www.google.com/search?q=' + encodeURIComponent(t); };
function address(box) {
  const i = make('input', 'find'), f = make('form', '', i); f.id = 'address'; i.type = 'text'; i.placeholder = 'Web address or search'; i.setAttribute('aria-label', 'Web address or search'); i.autocomplete = 'off'; i.spellcheck = false; i.onfocus = () => i.select(); f.onsubmit = (e) => { e.preventDefault(); if (i.value.trim()) { $('page-title').dataset.web = '1'; open(box, meant(i.value), true); } }; return f;
}
export function start(box) { // the Browser page, before you go anywhere
  if (!can) return box.replaceChildren(make('p', 'quiet', 'The browser works in the SI window. This page is open in another browser.'));
  bar.back.disabled = bar.forward.disabled = bar.again.disabled = bar.out.disabled = true; const go = (name, url) => { const b = make('button', '', name); b.onclick = () => { $('page-title').dataset.web = '1'; open(box, url, true); }; return b; };
  box.replaceChildren(address(box), make('p', 'quiet', 'Go to any site without leaving SI. Sign-ins you make here stay here, apart from your other browsers.'), make('div', 'row', go('Claude', si.home), go('Google', 'https://www.google.com/'))); box.querySelector('input').focus();
}
export function open(box, url, typed = false) {
  room = make('div'); room.id = 'web'; room.append(make('p', 'quiet', 'Opening…')); box.replaceChildren(...(typed ? [address(box)] : []), room); if (bar) bar.again.disabled = bar.out.disabled = false; at = url; now = { url, title: '', back: false, forward: false, busy: true }; last = ''; tell('go', url); cancelAnimationFrame(watch); loop(); draw();
}
export function leave() { if (!room) return; room = null; cancelAnimationFrame(watch); last = ''; tell('hide'); }
// `app` opens the same page in the Claude app, for the pages that are there too.
export function buttons(app) {
  const b = { back: iconButton('left', 'Back', () => tell('back')), forward: iconButton('right', 'Forward', () => tell('forward')), again: iconButton('again', 'Load again', () => tell('again')), out: iconButton('out', app ? 'Open somewhere else' : 'Open in your browser', () => (app ? menu(b.out, [{ name: 'Open in your browser', press: () => tell('out') }, { name: 'Open in the Claude app', press: app }]) : tell('out'))) }; bar = b; draw(); return Object.values(b);
}
function draw() { if (!bar) return; bar.back.disabled = !now.back; bar.forward.disabled = !now.forward; if (room && now.title && $('page-title').dataset.web) put('page-title', now.title); const i = $('address')?.firstChild; if (i && room && document.activeElement !== i) i.value = now.url; if (room) room.firstChild.textContent = now.oops || 'Opening…'; }
host?.addEventListener('message', ({ data }) => { if (typeof data !== 'string' || !data.startsWith('web|')) return; const [, back, forward, busy, oops, url, ...title] = data.split('|'); now = { back: back === '1', forward: forward === '1', busy: busy === '1', oops: oops === '1' ? 'This page didn’t open. Check your internet connection, then load it again.' : '', url, title: title.join('|') }; if (now.oops) { last = 'hide'; tell('hide'); room && cancelAnimationFrame(watch); } else if (room) { cancelAnimationFrame(watch); loop(); } draw(); });
// Links open here, not in another program.
document.addEventListener('click', (e) => { const a = e.target.closest?.('a[href^="http"]'); if (!a || !can || e.ctrlKey) return; e.preventDefault(); $('viewer').open && $('viewer').close(); si.web(a.href, a.dataset.title || a.textContent); });
