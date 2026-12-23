// The sidebar and its pages: search, projects, artifacts, plugins, files, databases, and the
// pages that live in your Claude account. Models and Create have files of their own.
import { $, put, make, keep, post, plural, ago, short, doing, mark, iconButton, menu, si } from './bits.js';
import * as web from './web.js';
import * as models from './models.js';
import * as create from './create.js';

const ITEMS = { search: 'Search', projects: 'Projects', artifacts: 'Artifacts', create: 'Create', models: 'Models', oncall: 'On-call', plugins: 'Plugins', browser: 'Browser', files: 'Files', databases: 'Databases', scheduled: 'Scheduled', meetings: 'Meetings', explore: 'Explore' };
const USUAL = { order: Object.keys(ITEMS), off: ['scheduled', 'meetings', 'explore'] }, NARROW = ['files', 'databases'];
let bar = (() => { try { const b = JSON.parse(keep.get('sidebar')); return { order: USUAL.order.reduce((l, k, i) => (l.includes(k) ? l : l.toSpliced(l.indexOf(USUAL.order[i - 1]) + 1, 0, k)), b.order.filter((k) => ITEMS[k])), off: b.off.filter((k) => ITEMS[k]) }; } catch { return structuredClone(USUAL); } })();
let page = null, project = null, words = '';
const trouble = (e) => { const p = $('page-note'); p.hidden = false; p.textContent = e.message; };
// The pages of your Claude account, and where each one is.
const ACCOUNT = { projects: 'projects', artifacts: 'code/artifacts', oncall: 'oncall', scheduled: 'code/scheduled', meetings: 'meetings', explore: 'explore', plugins: 'customize/plugins' };
const inClaude = (to, text) => { if (web.can) { const b = make('button', '', text); b.onclick = () => openWeb(si.home + ACCOUNT[to], text, to); return b; } return inApp(to, text); };
const inApp = (to, text) => { const b = make('button', '', text, mark('out')); b.onclick = () => post('/go', { to }).catch(trouble); return b; };

// ---- The list of pages
function showNav() {
  const row = (k) => { const b = make('button', '', mark(k), ITEMS[k]); b.dataset.page = k; if (page === k) b.setAttribute('aria-current', 'page'); b.onclick = () => (page === k && !project ? close() : open(k)); return b; };
  const start = make('button', '', mark('new'), 'New'); start.id = 'new'; start.title = 'New chat (Ctrl+N)'; start.onclick = () => { if (page && !NARROW.includes(page)) close(); si.newChat(); };
  const more = make('button', '', mark('more'), 'More'); more.id = 'more'; more.setAttribute('aria-haspopup', 'menu'); more.onclick = () => menu(more, [...bar.order.filter((k) => bar.off.includes(k)).map((k) => ({ name: ITEMS[k], icon: k, on: page === k, press: () => open(k) })), { name: 'Edit sidebar', icon: 'edit', press: editBar }]);
  const had = document.activeElement?.closest?.('#nav') ? document.activeElement.dataset.page ?? document.activeElement.id : null;
  $('nav').replaceChildren(start, ...bar.order.filter((k) => !bar.off.includes(k)).map(row), more); if (had) ($('nav').querySelector(`[data-page="${had}"]`) ?? $(had))?.focus({ preventScroll: true });
}
function editBar() {
  const d = $('edit'), draw = (focus) => {
    $('edit-list').replaceChildren(...bar.order.map((k, i) => {
      const box = make('input'); box.type = 'checkbox'; box.checked = !bar.off.includes(k); box.id = 'show-' + k; box.onchange = () => { bar.off = box.checked ? bar.off.filter((x) => x !== k) : [...bar.off, k]; done(); };
      const label = make('label', '', box, mark(k), ITEMS[k]), move = (by, name, text) => { const b = iconButton(name, `${text} ${ITEMS[k]}`, () => { bar.order.splice(i, 1); bar.order.splice(i + by, 0, k); done(); draw([k, by]); }); b.disabled = !bar.order[i + by]; b.dataset.move = k + by; return b; };
      return make('li', '', label, move(-1, 'up', 'Move up'), move(1, 'down', 'Move down'));
    })); if (focus) { const [k, by] = focus, b = d.querySelector(`[data-move="${k + by}"]`); (b.disabled ? d.querySelector(`[data-move="${k + -by}"]`) : b).focus(); }
  }, done = () => { keep.set('sidebar', JSON.stringify(bar)); showNav(); };
  draw(); d.showModal(); $('edit-usual').onclick = () => { bar = structuredClone(USUAL); done(); draw(); }; $('edit-done').onclick = () => d.close();
}

// ---- Your sessions, under what is working now and then under each project
const row = (s, long) => {
  const busy = s.state === 'working', asks = s.state === 'asking', b = make('button', 'person' + (busy ? ' works' : '') + (s.state === 'closed' ? '' : ' live')), text = make('span'), li = make('li', 'line');
  if (s.state !== 'closed') b.style.setProperty('--c', si.color(s.id)); text.append(make('b', '', s.title));
  if (busy || asks) text.append(make('small', '', busy ? doing(s) : 'Needs your answer')); else if (long) text.append(make('small', '', s.said || s.asked), make('small', '', [ago(s.at), s.model, s.archived ? 'Archived' : ''].filter(Boolean).join(', ')));
  if (busy && s.plan?.length) { const n = s.plan.filter((p) => p.state === 'completed').length, i = make('i'); i.style.width = `${n / s.plan.length * 100}%`; text.append(make('div', 'bar', i), make('small', '', `${n} of ${s.plan.length} steps done`)); }
  b.append(make('span', 'dot'), text); if (!long && !busy && !asks) b.append(make('time', '', short(s.at))); b.title = s.title; b.dataset.id = s.id; if (s.id === si.current().id) b.setAttribute('aria-current', 'true'); b.onclick = () => si.openSession(s);
  li.append(b, iconButton('more', `More for ${s.title}`, (e) => { const to = si.projects.filter((p) => p.kind !== 'folder' && p.id !== s.project), home = 'folder:' + s.folder; menu(e.currentTarget, [s.local && { name: 'Open in Claude', icon: 'out', press: () => post('/go', { session: s.id }).catch((x) => si.say(x.message)) }, s.files.length && { name: 'Show on the map', icon: 'files', press: () => si.showWork(s) }, ...(to.length || s.project !== home ? ['Move to'] : []), ...to.map((p) => ({ name: p.name, icon: 'projects', press: () => file(s, p.id) })), s.project !== home && s.folder && { name: s.folder.split('\\').pop(), icon: 'projects', press: () => file(s, home) }]); }));
  const team = s.helpers.filter((h) => h.working || Date.now() - h.at < 3600_000).slice(0, 6); if (team.length && s.state !== 'closed') li.append(make('ul', 'team', ...team.map((h) => make('li', '', make('b', '', h.who), `. ${h.job || 'Helping'}${h.working ? `. ${h.now || 'Thinking'}` : ', finished ' + ago(h.at)}`)))); return li;
};
const since = new Map(), order = (s) => { if (!since.has(s.id)) since.set(s.id, since.size); return since.get(s.id); }; // keeps the busy ones from swapping places
const file = (s, id) => post('/project', { do: 'file', session: s.id, id }).catch((e) => si.say(e.message));
const folded = new Set(JSON.parse(keep.get('folded') ?? '[]'));
const inside = (p) => si.sessions.filter((s) => s.project === p.id && !s.archived), newest = (l) => Math.max(0, ...l.map((s) => s.at));
export function showSessions() {
  const box = $('sessions'), at = box.scrollTop, focus = document.activeElement?.closest?.('.person')?.dataset.id, l = si.sessions.filter((s) => !s.archived), now = l.filter((s) => s.state === 'asking' || s.state === 'working').sort((a, b) => (b.state === 'asking') - (a.state === 'asking') || order(a) - order(b)), out = [];
  if (now.length) out.push(make('h2', '', 'Working now'), make('ul', '', ...now.map((s) => row(s))));
  for (const [p, list] of si.projects.map((p) => [p, inside(p).filter((s) => !now.includes(s))]).filter(([p]) => p.kind === 'si' || inside(p).length).sort((a, b) => newest(inside(b[0])) - newest(inside(a[0])))) {
    const shut = folded.has(p.id), head = make('button', 'fold', make('span', '', p.name), mark('down')); head.setAttribute('aria-expanded', !shut); head.onclick = () => { shut ? folded.delete(p.id) : folded.add(p.id); keep.set('folded', JSON.stringify([...folded])); showSessions(); };
    const ul = make('ul', '', ...list.slice(0, 5).map((s) => row(s))); if (list.length > 5) { const all = make('button', 'all', `Show all ${list.length}`); all.onclick = () => openProject(p.id); ul.append(make('li', '', all)); } if (!list.length) ul.append(make('li', 'quiet', now.some((s) => s.project === p.id) ? 'Working now' : 'No chats yet')); ul.hidden = shut;
    const h = make('h2', '', head); out.push(make('div', 'group', h, iconButton('new', `New chat in ${p.name}`, () => si.newChat(p))), ul);
  }
  if (!l.length) out.push(make('p', 'quiet', 'No chats yet. Start one here.')); box.replaceChildren(...out); box.scrollTop = at; if (focus) box.querySelector(`[data-id="${focus}"]`)?.focus({ preventScroll: true });
  const a = now.filter((s) => s.state === 'asking').length, w = now.length - a, o = l.filter((s) => s.state === 'open').length; put('summary', [a ? `${plural(a, 'session')} need${a === 1 ? 's' : ''} you` : '', w ? `${w} working` : 'Nothing is working', o ? `${o} open` : ''].filter(Boolean).join(', '));
  if (page === 'projects') refresh();
}

// ---- Pages
const head = (text, ...tools) => { put('page-title', text); $('page-tools').replaceChildren(...tools.filter(Boolean)); };
const find = (text, press) => { const i = make('input', 'find'); i.type = 'search'; i.placeholder = text; i.setAttribute('aria-label', text); i.autocomplete = 'off'; i.spellcheck = false; i.value = words; i.oninput = () => { words = i.value; press(); }; return i; };
const has = (...t) => { const w = words.toLowerCase().split(/\s+/).filter(Boolean), s = t.join(' ').toLowerCase(); return w.every((x) => s.includes(x)); };
const artifact = (a) => { const l = make('a', 'tile', make('b', '', a.title), make('small', '', [ago(a.at), a.from].filter(Boolean).join(', '))); l.href = a.url; l.dataset.title = a.title; l.target = '_blank'; l.rel = 'noopener'; return make('li', '', l); };
const part = (title, list, cls = '') => (list.length ? [make('h3', '', title), make('ul', cls, ...list)] : []);
let results = null;
const VIEWS = {
  search() { head('Search'); const i = find('Search your chats, files and artifacts', draw), out = make('div'); function draw() {
    if (!words.trim()) return out.replaceChildren(make('p', 'quiet', 'Type a name, or a few words from a chat.')); const hits = si.sessions.filter((s) => has(s.title, s.asked, s.said, s.first ?? '')).slice(0, 12), arts = (si.places?.artifacts ?? []).filter((a) => has(a.title)).slice(0, 9), ps = si.projects.filter((p) => has(p.name)), fs = si.findFiles(words).slice(0, 12);
    out.replaceChildren(...part('Projects', ps.map((p) => { const b = make('button', 'tile', make('b', '', p.name), make('small', '', plural(inside(p).length, 'chat'))); b.onclick = () => openProject(p.id); return make('li', '', b); }), 'tiles'), ...part('Chats', hits.map((s) => row(s, true)), 'rows'), ...part('Artifacts', arts.map(artifact), 'tiles'), ...part('Files', fs.map((f) => { const b = make('button', 'plain', make('b', '', f.name), make('small', '', f.where)); b.onclick = () => { open('files'); si.select(f.at); }; return make('li', '', b); }), 'rows')); if (!out.children.length) out.append(make('p', 'quiet', 'Nothing matches that.'));
  } results = draw; $('page-body').replaceChildren(i, out); draw(); i.focus(); },
  projects() {
    const p = project && si.projects.find((x) => x.id === project); if (project && !p) project = null; if (p) return oneProject(p);
    const make1 = make('button', 'main', 'New project'); make1.onclick = () => askProject(); head('Projects', make1, inClaude('projects', 'Projects in Claude'));
    const kind = { claude: 'A section from your Claude sidebar', si: 'Made in SI', folder: 'A folder you work in' };
    $('page-body').replaceChildren(make('ul', 'tiles big', ...si.projects.map((x) => [x, inside(x)]).sort((a, b) => newest(b[1]) - newest(a[1])).map(([x, l]) => { const b = make('button', 'tile', make('b', '', x.name), make('small', '', l.length ? `${plural(l.length, 'chat')}, last used ${ago(newest(l))}` : 'No chats yet'), make('small', '', kind[x.kind])); b.onclick = () => openProject(x.id); return make('li', '', b); })));
  },
  artifacts() { head('Artifacts', inClaude('artifacts', 'All artifacts in Claude')); const i = find('Find an artifact', draw), out = make('div'); function draw() { const l = si.places?.artifacts, x = (l ?? []).filter((a) => has(a.title, a.from)); out.replaceChildren(x.length ? make('ul', 'tiles big', ...x.map(artifact)) : make('p', 'quiet', !l ? 'Looking…' : words ? 'No artifact has that name.' : 'Your chats haven’t made any artifacts yet.')); } results = draw; $('page-body').replaceChildren(make('p', 'quiet', `Pages your chats on this PC have made.${web.can ? '' : ' They open in your browser.'}`), i, out); draw(); },
  plugins() {
    head('Plugins', inClaude('plugins', 'Get more in Claude')); if (!si.places) return void $('page-body').replaceChildren(make('p', 'quiet', 'Looking…'));
    const i = find('Find a plugin or skill', draw), out = make('div'); function draw() { const d = si.places;
      out.replaceChildren(...part('Plugins', d.plugins.filter((p) => has(p.name, p.text)).map((p) => { const b = make('input'); b.type = 'checkbox'; b.className = 'switch'; b.setAttribute('role', 'switch'); b.checked = p.on; b.onchange = async () => { b.disabled = true; try { await post('/plugin', { id: p.id, on: b.checked }); p.on = b.checked; } catch (e) { b.checked = p.on; trouble(e); } finally { b.disabled = false; } }; return make('li', '', make('label', 'plain', make('span', '', make('b', '', p.name), make('small', '', p.text || (p.skills ? plural(p.skills, 'skill') : 'Version ' + p.version))), b)); }), 'rows'),
        ...part('Connectors', d.connectors.filter((c) => has(c.name)).map((c) => make('li', 'plain', make('b', '', c.name), make('small', '', c.where))), 'rows'),
        ...part(`Skills (${d.skills.length})`, d.skills.filter((k) => has(k.name, k.text)).slice(0, words ? 60 : 24).map((k) => { const b = make('button', 'plain', make('b', '', k.name), make('small', '', k.text)); b.title = 'Use this skill in the chat'; b.onclick = () => si.type(`/${k.id} `); return make('li', '', b); }), 'rows'), ...(!words && d.skills.length > 24 ? [make('p', 'quiet', `And ${d.skills.length - 24} more. Search to find one.`)] : [])); if (!out.children.length) out.append(make('p', 'quiet', words ? 'Nothing has that name.' : 'No plugins or skills yet.'));
    } results = draw; $('page-body').replaceChildren(make('p', 'quiet', 'A change here also applies in Claude Code, from the next chat you start.'), i, out); draw();
  },
  scheduled() { const ask = make('button', 'main', 'Schedule something'); ask.onclick = () => si.type('Schedule a task for me: '); head('Scheduled', ask, inClaude('scheduled', 'Scheduled in Claude')); const l = si.places?.scheduled ?? []; $('page-body').replaceChildren(l.length ? make('ul', 'rows', ...l.map((t) => make('li', 'plain', make('b', '', t.name), make('small', '', [t.when, t.text].filter(Boolean).join('. '))))) : make('p', 'quiet', 'Nothing is scheduled on this PC. Tasks that run in the cloud are in Claude.')); },
  meetings() { const ask = make('button', 'main', 'Show my recent meetings'); ask.onclick = () => si.ask('List my recent Claude meetings with the date and one line about each.'); head('Meetings', ask, inClaude('meetings', 'Meetings in Claude')); $('page-body').replaceChildren(make('p', 'quiet', 'Your meetings are kept in your Claude account. SI can look them up for you in the chat.')); },
  browser() { head('Browser', ...(web.can ? web.buttons() : [])); web.start($('page-body')); },
  oncall() { if (web.can) return openWeb(si.home + ACCOUNT.oncall, 'On-call', 'oncall', true); head('On-call', inClaude('oncall', 'Open On-call in Claude')); $('page-body').replaceChildren(make('p', 'quiet', 'On-call runs in your Claude account, so it opens in the Claude app.')); },
  explore() { if (web.can) return openWeb(si.home + ACCOUNT.explore, 'Explore', 'explore', true); head('Explore', inClaude('explore', 'Open Explore in Claude')); $('page-body').replaceChildren(make('p', 'quiet', 'Explore is part of your Claude account, so it opens in the Claude app.')); },
  models() { models.page(head, $('page-body')); }, create() { create.page(head, $('page-body')); },
  files() { const b = make('button', '', 'Change folder'); b.onclick = () => si.pickFolder(); head('Files', b); $('page-body').replaceChildren(); $('files').hidden = false; }, databases() { head('Databases'); $('page-body').replaceChildren(); $('databases').hidden = false; },
};
// A web page in this space. `to` is its place in the Claude app, when it has one; `own` when it has its own row in the sidebar.
let from = null;
export function openWeb(url, title, to = null, own = false) {
  if (!own) { if (page !== 'web') from = page && { page, project }; begin('web'); } url = url.replace(/^https:\/\/claude\.ai\//, si.home);
  const back = !own && from ? make('button', '', `Back to ${ITEMS[from.page] ?? 'the list'}`) : null; if (back) back.onclick = () => { const f = from; open(f.page); if (f.project) { project = f.project; refresh(); } };
  head(title, ...(back ? [back] : []), ...web.buttons(to && (() => post('/go', { to }).catch(trouble)))); $('page-title').dataset.web = own ? '' : '1'; if (own) delete $('page-title').dataset.web; web.open($('page-body'), url, !own && !to);
}
export { openWeb as web };
function oneProject(p) {
  const back = make('button', '', 'All projects'), start = make('button', 'main', 'New chat'); back.onclick = () => { project = null; refresh(); }; start.onclick = () => si.newChat(p);
  const extra = p.kind === 'si' ? iconButton('more', 'More for this project', (e) => menu(e.currentTarget, [{ name: 'Rename', icon: 'edit', press: () => askProject(p) }, { name: 'Remove project', icon: 'close', press: () => post('/project', { do: 'remove', id: p.id }).then(() => { project = null; refresh(); }, trouble) }])) : null;
  head(p.name, start, back, extra); const l = inside(p), old = si.sessions.filter((s) => s.project === p.id && s.archived), ids = new Set([...l, ...old].map((s) => s.id)), arts = (si.places?.artifacts ?? []).filter((a) => ids.has(a.session));
  $('page-body').replaceChildren(make('p', 'quiet', `Works in ${p.folder.split('\\').slice(-2).join(' › ')}`), ...part('Artifacts', arts.map(artifact), 'tiles'), ...part('Chats', l.map((s) => row(s, true)), 'rows'), ...part('Archived', old.map((s) => row(s, true)), 'rows'), ...(l.length + old.length ? [] : [make('p', 'quiet', 'No chats yet. Start one, or move one here from its menu in the sidebar.')]));
}
function askProject(p) {
  const d = $('project'), pick = $('project-folder'); put('project-title', p ? 'Rename project' : 'New project'); put('project-save', p ? 'Save' : 'Create'); $('project-name').value = p?.name ?? ''; $('project-where').hidden = !!p; put('project-note', '');
  if (!p) pick.replaceChildren(...si.folders().map((f) => { const o = make('option', '', f.name); o.value = f.path; o.title = f.path; return o; }));
  $('project-form').onsubmit = async (e) => { e.preventDefault(); try { const r = await post('/project', p ? { do: 'rename', id: p.id, name: $('project-name').value } : { do: 'make', name: $('project-name').value, folder: pick.value }); d.close(); if (r.id) openProject(r.id); } catch (x) { put('project-note', x.message); } }; $('project-cancel').onclick = () => d.close(); d.showModal(); $('project-name').select();
}
let drawn = ''; // redraws a projects page only when something on it changed, and keeps its place
function refresh() { const s = $('page-body'), l = JSON.stringify([project, si.projects, si.sessions.map((x) => [x.id, x.project, x.title, x.state, x.now, x.archived, x.state === 'working' ? 0 : x.said]), si.current().id]); if (l === drawn) return; drawn = l; const at = s.scrollTop, focus = document.activeElement?.closest?.('#page-body .person')?.dataset.id; VIEWS.projects(); s.scrollTop = at; if (focus) s.querySelector(`[data-id="${focus}"]`)?.focus({ preventScroll: true }); }
function begin(k) {
  web.leave(); page = k; project = null; words = ''; results = null; drawn = ''; delete $('page-title').dataset.web; $('page-note').hidden = true; $('files').hidden = $('databases').hidden = true; $('page').hidden = false; $('page').classList.toggle('narrow', NARROW.includes(k)); $('page-grow').hidden = NARROW.includes(k); document.documentElement.classList.toggle('paged', !NARROW.includes(k)); if (k !== 'files') si.select(-1); si.plan(); showNav(); si.room();
}
export function open(k) {
  begin(k); VIEWS[k](); $('page-body').scrollTop = 0; showNav(); si.room(); if (k !== 'search') $('page-title').focus({ preventScroll: true }); if (['search', 'artifacts', 'plugins', 'scheduled', 'projects'].includes(k)) load();
}
export function openProject(id) { open('projects'); project = id; refresh(); }
export function close() { const was = page; page = null; project = null; web.leave(); $('page').hidden = true; document.documentElement.classList.remove('paged'); si.plan(); showNav(); si.room(); if ($('page').contains(document.activeElement) || document.activeElement === document.body) $('nav').querySelector(`[data-page="${was}"]`)?.focus(); }
export const shown = () => page;
async function load() { const k = page; try { si.places = await (await fetch('/places')).json(); } catch { return; } if (page !== k) return; if (results) results(); else if (k === 'projects') { drawn = ''; refresh(); } else VIEWS[k](); }
const grow = (on) => { document.documentElement.classList.toggle('big', on); $('page-grow').setAttribute('aria-pressed', on); keep.set('big', on ? 1 : ''); }; 
// When a page lies over the chat, going to the chat closes it.
export const uncover = () => { if (!$('page').hidden && !$('page').classList.contains('narrow') && (document.documentElement.classList.contains('big') || innerWidth <= 860)) close(); };
$('page-grow').onclick = () => grow(!document.documentElement.classList.contains('big')); grow(!!keep.get('big'));
$('page-close').onclick = close; for (const id of ['edit', 'project']) $(id).onclick = (e) => { if (e.target === $(id)) $(id).close(); }; // a click beside a box closes it
showNav();
