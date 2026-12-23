// SI: your own window onto Claude and the models on this PC. Chat, your sessions, a 3D map of
// your files, where your databases are, and pictures made here. It listens on this PC only.
//   node server.mjs [port] [data folder]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { randomUUID, randomBytes, timingSafeEqual } from 'node:crypto';
import { Chats, pass, CALL, signedIn, openClaude } from './chat.mjs';
import { list, messages, open, picture, image, keepIn, HOME } from './sessions.mjs';
import { scan, follow, allowed } from './files.mjs';
import { fromApp, artifacts, plugins, setPlugin, scheduled, PAGES } from './places.mjs';
import { Speech } from './speech.mjs';
import { Pictures } from './pictures.mjs';
import { about } from './about.mjs';
import { cut, LOCAL } from './words.mjs';
import { Engine, DEFAULTS } from './local/engine.mjs';
import { Hub } from './local/hub.mjs';
import { Maker } from './make.mjs';
import { preview, site, send, opens, there } from './preview.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.argv[2] || 5230), DATA = process.argv[3] || path.join(os.homedir(), '.si');
fs.mkdirSync(DATA, { recursive: true });
const read = (f, or) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return or; } };
const settings = read(path.join(DATA, 'settings.json'), {});
const documents = () => [process.env.OneDrive && path.join(process.env.OneDrive, 'Documents'), path.join(os.homedir(), 'Documents'), os.homedir()].find((d) => d && fs.existsSync(d));
const roots = (settings.roots ?? []).filter((r) => fs.existsSync(r)); if (!roots.length) roots.push(documents()); // the folder on the map, where new chats start
const save = () => { const f = path.join(DATA, 'settings.json'); fs.writeFileSync(f + '.new', JSON.stringify(settings, null, 2)); fs.renameSync(f + '.new', f); };

// What you sent from SI to sessions open in Claude, so SI can show it as yours there.
let passed = read(path.join(DATA, 'passed.json'), []); const same = (t) => String(t).replace(/\s+/g, ' ').trim(), keepPassed = () => { passed = passed.slice(-300); fs.writeFileSync(path.join(DATA, 'passed.json'), JSON.stringify(passed)); };
const line = new Map(), inTurn = (id, f) => { const p = (line.get(id) ?? Promise.resolve()).then(f); line.set(id, p); return p; }; // two quick messages stay in order
const yours = (id, items) => items.map((x) => (x.k !== 'peer' ? x : passed.some((p) => p.id === id && same(p.text) === same(x.text)) ? { ...x, k: 'me' } : { ...x, k: 'note', text: `From ${x.who}: ${cut(x.text.replace(/\s+/g, ' '), 180)}` }));

const pages = new Set();
const say = (event, data) => { const s = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`; for (const p of pages) p.write(s); };
// Models on this PC: one engine runs them for every chat, the hub gets new ones, and the maker draws.
// The engine and the maker share one graphics card, so each makes room for the other.
const LAB = path.join(DATA, 'local'); keepIn(LAB); const test = (k) => { try { return JSON.parse(process.env[k]); } catch { return undefined; } }; // the tests use stand-ins
const hub = new Hub({ folder: path.join(DATA, 'models'), data: LAB, ...test('SI_TEST_HUB'), say: (e, d) => { say(e, d); if (d.state === 'done') tellPC(true); } });
const engine = new Engine({ data: LAB, ...test('SI_TEST_ENGINE'), say: (e, d) => { say(e, d); tellPC(); }, before: async () => { if (maker.job) await maker.done.catch(() => { }); maker.close(); } });
const maker = new Maker({ data: DATA, comfy: test('SI_TEST_COMFY'), say, room: async () => { for (const r of [...engine.running.values()]) { if (r.busy || !r.ready) throw new Error(`${r.name} is ${r.busy ? 'answering in a chat' : 'still loading'}, and the graphics card can’t do both at once. Try again when it’s done.`); await engine.unload(r.id); } } });
const mineToo = (f) => !path.relative(hub.folder, f).startsWith('..') && !path.isAbsolute(path.relative(hub.folder, f));
const onPC = async (fresh = false) => ({ models: (await engine.models({ fresh })).map(({ url, model, eye, ...m }) => ({ ...m, mine: !!m.file && mineToo(m.file) })), program: !!engine.exe, downloads: hub.downloads(), folders: engine.saved.folders, servers: engine.saved.servers.map(({ name, url }) => ({ name, url })) });
const tellPC = (fresh) => onPC(fresh).then((d) => say('local', d), () => { });
const chats = new Chats(say, roots[0] ?? os.homedir(), { ...await engine.serve(), data: LAB });
const speech = new Speech(DATA, settings.voice), pictures = new Pictures(DATA);
let app = { sessions: new Map(), groups: [] }, projects = [], shownProjects = '', sessions = [], shown = '', map = null, reading = null, sign = { found: true, ok: true };

// A project is a section you made in Claude, one you made in SI, or simply the folder a session works in.
settings.projects ??= []; settings.filed ??= {};
const sort = (l) => {
  const made = [...app.groups.map((g) => ({ ...g, kind: 'claude' })), ...settings.projects.map((p) => ({ ...p, kind: 'si' }))], has = new Set(made.map((p) => p.id)), folders = new Map();
  for (const s of l) { const f = settings.filed[s.id]; s.project = f && (has.has(f) || f.startsWith('folder:')) ? f : has.has(s.group) ? s.group : 'folder:' + s.folder; if (f?.startsWith('folder:')) s.project = 'folder:' + s.folder; if (s.project.startsWith('folder:') && s.folder && !folders.has(s.project)) folders.set(s.project, { id: s.project, name: path.basename(s.folder), folder: s.folder, kind: 'folder' }); }
  for (const p of made) if (!p.folder) { const n = new Map(); for (const s of l) if (s.project === p.id && s.folder) n.set(s.folder, (n.get(s.folder) ?? 0) + 1); p.folder = [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? roots[0]; }
  projects = [...made, ...folders.values()]; const s = JSON.stringify(projects); if (s !== shownProjects) { shownProjects = s; say('projects', projects); }
};
const look = async () => { app = await fromApp().catch(() => app); const l = await list(chats.mine(), app.sessions).catch(() => null); if (!l) return; sort(l); sessions = l; const s = JSON.stringify(l); if (s !== shown) { shown = s; say('sessions', l); } };
let looking = false; setInterval(async () => { if (looking || !pages.size) return; looking = true; try { await look(); } finally { looking = false; } }, 2500);
const mine = (p) => { const f = path.win32.normalize(String(p)), low = f.toLowerCase(), near = [...roots, HOME, path.join(os.tmpdir(), 'claude'), maker.folder, hub.folder, ...sessions.map((s) => s.folder)].filter(Boolean); return there(f) && (engine.list.some((m) => m.file && m.file.toLowerCase() === low) || near.some((d) => low === d.toLowerCase() || low.startsWith(d.toLowerCase().replace(/\\?$/, '\\')))) ? f : null; };
const files = () => (reading ??= scan(roots).then((m) => { map = m; return m; }).finally(() => { reading = null; }));
const follows = () => follow(roots, (paths) => { if (pages.size) say('changed', paths); }); let unfollow = follows();
const checkSign = async () => { sign = await signedIn(); say('signin', { needed: !sign.ok, found: sign.found }); return sign; };
let waiting = null; const waitForSign = () => { let n = 0; clearInterval(waiting); waiting = setInterval(async () => { if ((await checkSign()).ok || ++n > 200) clearInterval(waiting); }, 3000); };

// A folder whose address you pasted. Null when it isn't a folder on this PC.
const folderAt = (p) => { const at = String(p ?? '').trim().replace(/^"|"$/g, ''); return path.isAbsolute(at) && !/^[\\/]{2}/.test(at) && fs.statSync(at, { throwIfNoEntry: false })?.isDirectory() ? path.resolve(at) : null; }, NOT_THERE = 'That folder isn’t on this PC. Copy its address from Explorer and paste it here.';
const made = () => { const d = maker.have(); return { ...d, pictures: d.pictures.map((p) => ({ ...p, path: maker.path(p.id) })) }; };
const PAGE = { '/': ['index.html', 'text/html'], '/app.css': ['app.css', 'text/css'], '/app.js': ['app.js', 'text/javascript'], '/map.js': ['map.js', 'text/javascript'], '/text.js': ['text.js', 'text/javascript'], '/bits.js': ['bits.js', 'text/javascript'], '/side.js': ['side.js', 'text/javascript'], '/talk.js': ['talk.js', 'text/javascript'], '/viewer.js': ['viewer.js', 'text/javascript'], '/panel.js': ['panel.js', 'text/javascript'], '/web.js': ['web.js', 'text/javascript'], '/call.js': ['call.js', 'text/javascript'], '/backdrop.js': ['backdrop.js', 'text/javascript'], '/mic.js': ['mic.js', 'text/javascript'], '/listen.js': ['listen.js', 'text/javascript'], '/models.js': ['models.js', 'text/javascript'], '/create.js': ['create.js', 'text/javascript'], '/icon.svg': ['icon.svg', 'image/svg+xml'] };
const HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
// Everyone signed in to this PC can reach 127.0.0.1, and SI can run commands as you. So it only
// answers a window that has the key from your own user folder.
const KEY = (() => { const f = path.join(DATA, 'key.txt'); let k = ''; try { k = fs.readFileSync(f, 'utf8').trim(); } catch { } if (!/^[0-9a-f]{64}$/.test(k)) fs.writeFileSync(f, k = randomBytes(32).toString('hex'), { mode: 0o600 }); return k; })();
const isKey = (k) => { const a = Buffer.from(String(k ?? '')), b = Buffer.from(KEY); return a.length === b.length && timingSafeEqual(a, b); }, COOKIE = `si${PORT}`, hasKey = (req) => String(req.headers.cookie ?? '').split(/;\s*/).some((c) => c.startsWith(COOKIE + '=') && isKey(c.slice(COOKIE.length + 1)));
const body = (req, most = 400_000) => new Promise((done, fail) => { let s = ''; req.setEncoding('utf8'); req.on('data', (d) => { s += d; if (s.length > most) { fail(new Error('Too long')); req.destroy(); } }); req.on('end', () => { try { done(s ? JSON.parse(s) : {}); } catch (e) { fail(e); } }); });

const raw = (req, most) => new Promise((done, fail) => { const l = []; let n = 0; req.on('data', (d) => { l.push(d); if ((n += d.length) > most) { fail(new Error('Too long')); req.destroy(); } }); req.on('end', () => done(Buffer.concat(l))); req.on('error', fail); });

const server = http.createServer(async (req, res) => {
  const host = String(req.headers.host), post = req.method === 'POST';
  res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  // A web page you preview runs shut off from SI, so its own pictures and styles are asked for from outside.
  if (req.method === 'GET' && HOSTS.has(host) && req.url.startsWith('/site/')) { const f = site(new URL(req.url, 'http://x').pathname); res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin'); return f ? send(req, res, f, { 'Content-Security-Policy': 'sandbox allow-scripts allow-forms allow-popups' }) : res.writeHead(404).end(); }
  // Only SI's own page may ask for anything: other sites and pages are turned away.
  if (!HOSTS.has(host) || !['GET', 'POST'].includes(req.method) || (post && req.headers.origin !== `http://${host}`) || (req.headers['sec-fetch-site'] && !['same-origin', 'none'].includes(req.headers['sec-fetch-site']))) return res.writeHead(403).end();
  const { pathname: url, searchParams: q } = new URL(req.url, `http://${host}`), json = (d, code = 200) => res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(d));
  if (!post && url === '/hello') return res.end('si');
  if (!post && url === '/' && isKey(q.get('key'))) return res.writeHead(303, { 'Set-Cookie': `${COOKIE}=${KEY}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000`, Location: '/' }).end();
  if (!hasKey(req)) return res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Open SI from its own icon.');
  try {
    if (!post) {
      if (url === '/pictures') return json(await pictures.list());
      if (url === '/picture') { const p = await pictures.get(String(q.get('id'))).catch(() => null); return p ? res.writeHead(200, { 'Content-Type': p.type, 'Cache-Control': 'private, max-age=86400' }).end(p.data) : res.writeHead(404).end(); }
      if (url === '/stream') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' }); pages.add(res); req.on('close', () => pages.delete(res));
        res.write(`event: hello\ndata: ${JSON.stringify({ name: roots[0] ? path.basename(roots[0]) : '', roots, web: process.env.SI_WEB || 'https://claude.ai/', last: settings.last ?? null, models: chats.models, made: Math.max(...Object.values(PAGE).map(([f]) => fs.statSync(path.join(here, f)).mtimeMs)) })}\n\n`);
        if (shownProjects) res.write(`event: projects\ndata: ${shownProjects}\n\n`);
        if (sessions.length) res.write(`event: sessions\ndata: ${shown}\n\n`); look(); checkSign(); chats.learn(); onPC().then((d) => res.write(`event: local\ndata: ${JSON.stringify(d)}\n\n`), () => { }); return;
      }
      if (url === '/files') return json(map && Date.now() - map.at < 15 * 60_000 && !q.has('new') ? map : await files());
      if (url === '/places') return json({ artifacts: artifacts(app), scheduled: await scheduled(), ...(await plugins()) });
      if (url === '/speech') return json(speech.have());
      if (url === '/local') return json(await onPC(q.has('new')));
      if (url === '/local/settings') { const id = String(q.get('id')), l = await engine.lengths(id); return l ? json({ settings: engine.settings(id), usual: DEFAULTS, room: l }) : json({ error: 'That model isn’t here any more.' }, 404); }
      if (url === '/hub') return json(await hub.search(String(q.get('q') ?? ''), { limit: 40, sort: String(q.get('sort')) }));
      if (url === '/hub/model') return json(await hub.facts(String(q.get('id'))));
      if (url === '/made') return json(made());
      if (url === '/databases') return json(read(path.join(DATA, 'databases.json'), []));
      if (url === '/chat') {
        const id = String(q.get('id')), c = chats.all.get(id), n = (k) => (/^\d+$/.test(q.get(k) ?? '') ? Number(q.get(k)) : undefined), before = n('before'), after = n('after'); if (c && before == null) return json(chats.show(c));
        const m = await messages(id, { before, after }); return m ? json({ ...m, model: m.model || undefined, items: yours(id, m.items), working: false }) : json({ error: 'That session isn’t on this PC any more.' }, 404);
      }
      if (url === '/about') { const id = q.get('id') || null, c = id && chats.all.get(id), s = sessions.find((x) => x.id === id), p = projects.find((x) => x.id === q.get('project')); return json(await about(id, { folder: c?.folder || s?.folder || p?.folder || roots[0], known: app.sessions.get(id), own: !!c?.child, local: q.has('local') })); }
      if (url === '/preview') { const p = await preview(String(q.get('path'))).catch(() => null); return p ? json(p) : json({ error: 'That file isn’t there any more.' }, 404); }
      if (url === '/raw') return send(req, res, String(q.get('path')));
      if (url === '/seen' || url === '/image') {
        const n = (k) => (/^\d+$/.test(q.get(k) ?? '') ? Number(q.get(k)) : undefined), get = () => (url === '/image' ? image(String(q.get('path'))) : picture(String(q.get('id')), { at: n('at'), tool: q.get('tool'), i: n('i') })).catch(() => null);
        let d = await get(); for (let t = 0; !d && q.has('tool') && t < 6; t++) { await new Promise((r) => setTimeout(r, 400)); d = await get(); } // a running chat writes its file a moment later
        return d ? res.writeHead(200, { 'Content-Type': d.type, 'Cache-Control': url === '/seen' ? 'private, max-age=604800, immutable' : 'no-cache' }).end(d.data) : res.writeHead(404).end();
      }
      const p = PAGE[url]; if (!p) return res.writeHead(404).end();
      if (url === '/') res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self'; media-src 'self' blob:; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
      return res.writeHead(200, { 'Content-Type': p[1] + '; charset=utf-8' }).end(await fs.promises.readFile(path.join(here, p[0])));
    }
    if (url === '/hear') { const d = await raw(req, 4_000_000); return json({ text: await speech.hear(d.subarray(0, d.length - (d.length % 4))) }); }
    if (url === '/picture') { try { await pictures.add(await raw(req, 40_000_000)); return json({}); } catch (e) { return json({ error: e.message }, 400); } }
    const b = await body(req, url === '/send' ? 40_000_000 : undefined);
    if (url === '/unpicture') { await pictures.remove(String(b.id)); return json({}); }
    if (url === '/warm') return json(await speech.warm());
    if (url === '/speak') { const text = String(b.text ?? '').slice(0, 600).trim(), voice = /^[ab][fm]_[a-z]+$/.test(b.voice) ? b.voice : 'af_heart'; if (!text) return json({ error: 'Nothing to say.' }, 400); const d = await speech.speak(text, voice); return res.writeHead(200, { 'Content-Type': 'audio/wav' }).end(d); }
    if (url === '/go') { const s = b.session && sessions.find((x) => x.id === b.session)?.local, to = s ? 'epitaxy/' + s : Object.hasOwn(PAGES, b.to) && PAGES[b.to]; if (!to || !/^[\w/-]+$/.test(to)) return json({ error: 'That can’t be opened in Claude.' }, 404); spawn('explorer.exe', ['claude://claude.ai/' + to], { detached: true, stdio: 'ignore' }).unref(); return json({}); }
    if (url === '/plugin') { if (!(await plugins()).plugins.some((p) => p.id === b.id)) return json({ error: 'That plugin isn’t here any more.' }, 404); await setPlugin(b.id, !!b.on); return json({}); }
    if (url === '/folder') { const at = folderAt(b.path); if (!at) return json({ error: NOT_THERE }, 400); await reading?.catch(() => { }); roots.splice(0, roots.length, at); settings.roots = [at]; save(); chats.home = at; map = null; unfollow(); unfollow = follows(); await files(); return json({ roots }); }
    if (url === '/project') {
      const name = String(b.name ?? '').trim().slice(0, 60), mine = settings.projects.find((p) => p.id === b.id); let made = null;
      if (b.do === 'make') { if (!name) return json({ error: 'Give the project a name.' }, 400); if (projects.some((p) => p.name.toLowerCase() === name.toLowerCase() && p.kind !== 'folder')) return json({ error: 'You already have a project with that name.' }, 400); const known = sessions.find((s) => s.folder === b.folder)?.folder, folder = known && fs.existsSync(known) ? known : await allowed(roots, b.folder || roots[0]); if (!folder) return json({ error: 'That folder isn’t there any more.' }, 400); settings.projects.push(made = { id: 'si-' + randomUUID(), name, folder }); }
      else if (b.do === 'rename' && mine && name) mine.name = name;
      else if (b.do === 'remove' && mine) { settings.projects = settings.projects.filter((p) => p !== mine); for (const [k, v] of Object.entries(settings.filed)) if (v === mine.id) delete settings.filed[k]; }
      else if (b.do === 'file' && projects.some((p) => p.id === b.id) && sessions.some((s) => s.id === b.session)) settings.filed[b.session] = b.id;
      else return json({ error: 'That didn’t work. Try again.' }, 400);
      save(); await look(); return json({ id: made?.id });
    }
    if (url === '/send') {
      const text = String(b.text ?? '').trim(), pics = (Array.isArray(b.pics) ? b.pics : []).filter((p) => /^image\/(png|jpeg|webp|gif)$/.test(p?.type) && /^[A-Za-z0-9+/=]+$/.test(p.data)).slice(0, 8); if (!text && !pics.length) return json({ error: 'Write something first.' }, 400);
      let c = b.id && chats.all.get(b.id);
      const other = !c?.child && b.id && (await open()).get(b.id); if (other) { // still open in Claude: two at once would tangle it, so the words are passed on
        if (pics.length) return json({ error: 'Pictures can’t go to a chat that’s open in Claude. Paste them there, or start a new chat here.' }, 400);
        if (!other.messagingSocketPath) return json({ error: 'That chat can’t take messages from SI right now. Type it in Claude instead.' }, 409);
        const one = { id: b.id, text, at: Date.now() }; passed.push(one); keepPassed(); const why = await inTurn(b.id, () => pass('uds:' + other.messagingSocketPath, b.call === true ? `${text}\n\n${CALL}` : text)); if (why) { passed = passed.filter((p) => p !== one); keepPassed(); return json({ error: why }, 502); } look(); return json({ id: b.id, passed: true });
      }
      if (!c && b.id) { const m = await messages(b.id), s = sessions.find((x) => x.id === b.id); if (!m) return json({ error: 'That session isn’t on this PC any more.' }, 404); c = chats.open({ id: b.id, title: s?.title, folder: m.folder, past: yours(b.id, m.items).map((x, n) => ({ ...x, n })), before: m.before, model: m.model ? (LOCAL.test(b.model) ? b.model : m.model) : LOCAL.test(b.model) ? '' : b.model, mode: b.mode }); }
      if (!c) { const p = projects.find((x) => x.id === b.project && fs.existsSync(x.folder)); c = chats.open({ folder: p?.folder ?? roots[0], model: b.model, mode: b.mode }); if (p && p.kind !== 'folder') settings.filed[c.id] = p.id; }
      if (c.working && c.asks.size) return json({ error: 'Answer the question above first.' }, 409);
      settings.last = c.id; save(); chats.send(c, text, b.call === true, pics); look(); return json({ id: c.id });
    }
    if (url.startsWith('/local/')) {
      const id = String(b.id ?? '');
      if (url === '/local/set') return json(engine.set(id, b.usual ? DEFAULTS : b.changes ?? {}));
      if (url === '/local/load') { engine.load(id).catch(() => { }); return json({}); } // how it goes is told as it happens
      if (url === '/local/unload') { if (engine.running.get(id)?.busy) return json({ error: 'It’s answering in a chat right now. Stop that first.' }, 409); await engine.unload(id); return json({}); }
      if (url === '/local/folder') { const l = engine.saved.folders, at = folderAt(b.path); if (b.off) engine.setFolders(l.filter((x) => x !== b.path)); else { if (!at) return json({ error: NOT_THERE }, 400); engine.setFolders([...l, at]); } tellPC(true); return json({}); }
      if (url === '/local/server') { const l = engine.saved.servers, to = String(b.url ?? '').trim(); if (b.off) engine.setServers(l.filter((x) => x.url !== to)); else { if (!/^https?:\/\//i.test(to) || !URL.canParse(to)) return json({ error: 'Write the whole address, such as http://192.168.1.20:8080.' }, 400); engine.setServers([...l, { name: String(b.name ?? '').trim(), url: to, key: String(b.key ?? '') || undefined }]); } tellPC(true); return json({}); }
      if (url === '/local/delete') { const m = await engine.find(id); if (!m?.file) return json({ error: 'That model isn’t here any more.' }, 404); if (!mineToo(m.file)) return json({ error: 'SI only deletes models it downloaded itself.' }, 400); if (engine.running.get(m.id)?.busy) return json({ error: 'It’s answering in a chat right now. Stop that first.' }, 409); await engine.unload(m.id); hub.remove(m.file); tellPC(true); return json({}); }
    }
    if (url === '/hub/get') { try { const id = String(b.id), l = [await hub.start(id, String(b.file))]; if (b.eyes) l.push(await hub.start(id, String(b.eyes))); return json({ downloads: l }); } catch (e) { return json({ error: e.message, link: e.link }, 400); } } // only from your own click
    if (['/hub/pause', '/hub/resume', '/hub/cancel'].includes(url)) { await hub[url.slice(5)](String(b.id)); return json({}); }
    if (url === '/make') return json(maker.make(b));
    if (url === '/make/stop') { await maker.stop(); return json({}); }
    if (url === '/make/delete') return json({ ok: maker.remove(String(b.id)) });
    if (url === '/make/background') { const f = maker.get(String(b.id)); if (!f) return json({ error: 'That picture isn’t here any more.' }, 404); await pictures.add(await fs.promises.readFile(f)); return json({}); }
    const c = b.id && chats.all.get(b.id);
    if (url === '/stop') { if (c) chats.stop(c); return json({}); }
    if (url === '/set') { if (c) chats.set(c, b); return json({}); }
    if (url === '/answer') return json({ ok: !!c && chats.answer(c, String(b.key), b) });
    if (url === '/signin') { if (!openClaude()) return json({ error: 'Claude Code isn’t on this PC yet.' }, 400); waitForSign(); return json({}); }
    if (url === '/launch') { const f = mine(b.path); if (!f || !opens(f)) return json({ error: 'SI can’t open that kind of file.' }, 400); spawn('explorer.exe', [`"${f}"`], { windowsVerbatimArguments: true, detached: true, stdio: 'ignore' }).unref(); return json({}); }
    if (url === '/show') { const f = mine(b.path); if (!f) return json({ error: 'That file isn’t there any more.' }, 404); spawn('explorer.exe', [`/select,"${f}"`], { windowsVerbatimArguments: true, detached: true, stdio: 'ignore' }).unref(); return json({}); }
    return json({ error: 'Unknown' }, 404);
  } catch (e) { if (!res.headersSent) json({ error: String(e.message ?? e).slice(0, 300) }, 500); }
});
server.on('error', (e) => { console.error(e.code === 'EADDRINUSE' ? 'SI is already running.' : e.message); process.exit(1); });
server.listen(PORT, '127.0.0.1', () => console.log(`SI on http://127.0.0.1:${PORT}`));
// With the window closed and no chat, download or picture going there is nothing left to do, so it stops.
let empty = Date.now(); setInterval(() => { if (pages.size || hub.busy() || maker.job || [...chats.all.values()].some((c) => c.working)) empty = Date.now(); else if (Date.now() - empty > 5 * 60_000) process.exit(0); }, 15_000);
for (const s of ['SIGINT', 'SIGTERM', 'exit']) process.on(s, () => { chats.end(); speech.end(); maker.close(); if (s !== 'exit') process.exit(0); });
