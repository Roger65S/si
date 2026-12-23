// Small helpers every part of the page uses, and `si`, where the parts find each other.
export const $ = (id) => document.getElementById(id);
export const put = (id, text) => { const e = $(id); if (e.textContent !== text) e.textContent = text; };
export const make = (tag, cls, ...kids) => { const e = document.createElement(tag); if (cls) e.className = cls; if (tag === 'button') e.type = 'button'; e.append(...kids); return e; };
export const keep = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { } } };
export const post = async (url, data = {}) => { const r = await fetch(url, { method: 'POST', body: JSON.stringify(data) }), d = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(d.error ?? 'That didn’t work. Try again.'), { status: r.status }); return d; };
export const size = (b) => (b < 1000 ? `${b} bytes` : b < 1e6 ? `${Math.round(b / 1e3)} KB` : b < 1e9 ? `${(b / 1e6).toFixed(b < 1e7 ? 1 : 0)} MB` : `${(b / 1e9).toFixed(1)} GB`);
export const plural = (n, one, more = one + 's') => `${n.toLocaleString()} ${n === 1 ? one : more}`;
const day = (ms) => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: new Date(ms).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
export const ago = (ms) => { const m = Math.round((Date.now() - ms) / 60000); if (m < 1) return 'just now'; if (m < 60) return `${plural(m, 'minute')} ago`; if (m < 1440) return `${plural(Math.round(m / 60), 'hour')} ago`; const d = Math.round(m / 1440); return d < 8 ? (d === 1 ? 'yesterday' : `${d} days ago`) : day(ms); };
export const short = (ms) => { const m = Math.round((Date.now() - ms) / 60000); return m < 1 ? 'now' : m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : m < 11520 ? `${Math.round(m / 1440)}d` : day(ms); };

// The time of a message, with the day when it wasn't today.
export const clock = (ms) => { const d = new Date(ms), t = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }), n = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(ms).setHours(0, 0, 0, 0)) / 864e5); return n === 0 ? t : n === 1 ? `yesterday, ${t}` : `${day(ms)}, ${t}`; };

const ICONS = {
  new: 'M8 3v10M3 8h10', search: 'M7 12A5 5 0 1 0 7 2a5 5 0 0 0 0 10zM10.7 10.7L14 14', projects: 'M2 5.2V13h12V5.2zM3.5 5V3h9v2', artifacts: 'M2.5 2.5h5v5h-5zM11.2 8.2a2.7 2.7 0 1 0 0-5.4 2.7 2.7 0 0 0 0 5.4zM5 9.5L8 14H2z',
  oncall: 'M3.5 11.5h9L11.4 9.8V7a3.4 3.4 0 0 0-6.8 0v2.8zM6.6 13.6h2.8', plugins: 'M5.5 2v3.5M10.5 2v3.5M3.5 5.5h9v2a4.5 4.5 0 0 1-9 0zM8 12v2.5', files: 'M8 3.6a1.6 1.6 0 1 0 0-.1zM3.2 13.4a1.6 1.6 0 1 0 0-.1zM12.6 13.4a1.6 1.6 0 1 0 0-.1zM7.4 5L4 10.6M8.8 5l3.2 5.6', databases: 'M2.8 4c0 1.2 2.3 2 5.2 2s5.2-.8 5.2-2-2.3-2-5.2-2-5.2.8-5.2 2zM2.8 4v8c0 1.2 2.3 2 5.2 2s5.2-.8 5.2-2V4M2.8 8c0 1.2 2.3 2 5.2 2s5.2-.8 5.2-2',
  more: 'M3.4 8h.01M8 8h.01M12.6 8h.01', scheduled: 'M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12zM8 4.8V8l2.3 1.6', meetings: 'M2.2 4.2h7.6v7.6H2.2zM9.8 7.2l4-2.2v6l-4-2.2', explore: 'M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12zM10.6 5.4L9.2 9.2l-3.8 1.4 1.4-3.8z', edit: 'M2 5h7M12 5h2M2 11h2M7 11h7M10.5 6.6a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2zM5.5 12.6a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2z',
  models: 'M4.500 4.500h7v7h-7zM6.500 2v2.500M9.500 2v2.500M6.500 11.500V14M9.500 11.500V14M2 6.500h2.500M2 9.500h2.500M11.500 6.500H14M11.500 9.500H14', create: 'M2 3h12v10H2zM2 11.200l3.600-3.700 3 3 1.900-1.900L14 12M10.800 6h.01',
  close: 'M4 4l8 8M12 4l-8 8', out: 'M9 3h4v4M13 3L7.5 8.5M11 9.5V13H3V5h3.5', up: 'M4 10l4-4 4 4', down: 'M4 6l4 4 4-4', chat: 'M2.5 3h11v8H7l-3 2.6V11H2.5z', left: 'M10 3L5 8l5 5', right: 'M6 3l5 5-5 5', again: 'M13 8a5 5 0 1 1-1.6-3.7M13 2.6v2.8h-2.800', check: 'M2.500 8.600l3.500 3.400 7.500-8', file: 'M4 1.800h5.500L12.500 5v9.200H4zM9.300 2v3.200h3', run: 'M4.500 3l8 5-8 5z', tokens: 'M2.500 13.500v-4M6.200 13.500v-8M9.900 13.500v-5.500M13.500 13.500v-11', note: 'M3 2.500h10v11H3zM5.500 6h5M5.500 8.500h5M5.500 11h3', browser: 'M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2zM2 8h12M8 2c2 1.700 2.600 3.800 2.600 6S10 12.300 8 14c-2-1.700-2.600-3.800-2.600-6S6 3.700 8 2z', memory: 'M4.500 2.500h7v11L8 10.600l-3.500 2.900z', grow: 'M9.500 2.500h4v4M13.500 2.500L9 7M6.500 13.500h-4v-4M2.500 13.500L7 9',
};
export const doing = (s) => s.plan?.find((x) => x.state === 'in_progress')?.text ?? s.now; // the task it is on, or the step
export const mark = (name) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 16 16'); s.setAttribute('aria-hidden', 'true'); s.classList.add('mark'); const p = document.createElementNS(s.namespaceURI, 'path'); p.setAttribute('d', ICONS[name]); s.append(p); return s; };
export const iconButton = (name, label, press) => { const b = make('button', 'icon', mark(name)); b.setAttribute('aria-label', label); b.title = label; b.onclick = press; return b; };

// A model on this PC, as chats name it: where it comes from, then its own name.
export const LOCAL = /^(file|ollama|lmstudio|server\d+):/;
export const localName = (id) => String(id ?? '').replace(LOCAL, '').split('/').pop().replace(/\.gguf$/i, '').replace(/[-_.](?:UD-)?(?:I?Q\d\w*|BF16|F16|F32)$/i, '').replace(/[-_]+/g, ' ').trim();

export const si = { sessions: [], projects: [], places: null };

// Asks before something that can't be undone. Gives back true only for a yes.
export const sure = (title, text, yes, no = 'Cancel') => new Promise((done) => { const d = $('sure'); put('sure-title', title); put('sure-text', text); put('sure-yes', yes); put('sure-no', no); let said = false; $('sure-yes').onclick = () => { said = true; d.close(); }; $('sure-no').onclick = () => d.close(); d.onclick = (e) => { if (e.target === d) d.close(); }; d.onclose = () => done(said); d.showModal(); $('sure-no').focus(); });

// A small menu beside the button that opened it. Arrow keys move, Escape closes.
export function menu(from, items) {
  const m = $('menu'); m.replaceChildren(...items.filter(Boolean).map((i) => { if (typeof i === 'string') return make('p', '', i); const b = make('button', '', ...(i.icon ? [mark(i.icon)] : []), i.about ? make('span', '', make('b', '', i.name), make('small', '', i.about)) : i.name); b.setAttribute('role', 'menuitem'); if (i.on) b.setAttribute('aria-current', 'true'); b.onclick = () => { m.hidePopover(); i.press(); }; return b; }));
  m.showPopover(); const r = from.getBoundingClientRect(), h = m.offsetHeight, w = m.offsetWidth; m.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, r.left))}px`; m.style.top = `${r.bottom + h + 12 > innerHeight ? Math.max(8, r.top - h - 6) : r.bottom + 6}px`; (m.querySelector('[aria-current]') ?? m.querySelector('button'))?.focus();
  m.onkeydown = (e) => { const all = [...m.querySelectorAll('button')], d = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (d) { e.preventDefault(); all[(all.indexOf(document.activeElement) + d + all.length) % all.length].focus(); } };
  m.ontoggle = (e) => { if (e.newState === 'closed' && (document.activeElement === document.body || m.contains(document.activeElement))) from.focus({ preventScroll: true }); };
}
