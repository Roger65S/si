// Finds the models on this PC and runs them. One engine serves every chat: it starts llama-server
// when a model is first needed, keeps it loaded while it is used, and gives the memory back after.
// Ollama, LM Studio and any server you name work through the same door. It listens on this PC only.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';
import { spawn, execFile } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { read as header, facts, gpu, fit, needs, bestContext, quantIn, GB } from './gguf.mjs';

export const HOME = path.join(os.homedir(), '.si', 'local');
const WIN = process.platform === 'win32', home = os.homedir(), wait = (ms) => new Promise((r) => setTimeout(r, ms));
export const DEFAULTS = { context: 0, layers: 'auto', temperature: 0.3, topP: 0.95, repeat: 1.05, think: 'auto', answer: 0, keep: 10, eyes: true };
// context 0 and answer 0 mean "work it out". keep is in minutes; -1 keeps the model loaded.
const between = (lo, hi) => (v) => (Number.isFinite(Number(v)) && Number(v) >= lo && Number(v) <= hi ? Number(v) : undefined);
const CHECK = {
  context: (v) => (Number(v) === 0 ? 0 : between(1024, 2_097_152)(Math.round(v))), layers: (v) => (v === 'auto' || v === 'all' ? v : between(0, 999)(Math.round(v))), temperature: between(0, 2), topP: between(0.01, 1), repeat: between(0.5, 2),
  think: (v) => (['auto', 'on', 'off'].includes(v) ? v : undefined), answer: (v) => (Number(v) === 0 ? 0 : between(128, 262_144)(Math.round(v))), keep: (v) => (Number(v) === -1 ? -1 : between(1, 1440)(v)), eyes: (v) => (typeof v === 'boolean' ? v : undefined),
};

const json = (url, { body, key, ms = 1500, method } = {}) => new Promise((done) => {
  let u; try { u = new URL(url); } catch { return done(null); }
  const req = (u.protocol === 'https:' ? https : http).request(u, { method: method ?? (body ? 'POST' : 'GET'), agent: false, timeout: ms, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(key ? { Authorization: `Bearer ${key}` } : {}) } }, (res) => {
    let s = ''; res.setEncoding('utf8'); res.on('data', (d) => { s += d; if (s.length > 20_000_000) req.destroy(); }); res.on('end', () => { try { done({ status: res.statusCode, data: JSON.parse(s) }); } catch { done({ status: res.statusCode, data: null }); } }); res.on('error', () => done(null));
  });
  req.on('timeout', () => req.destroy()); req.on('error', () => done(null)); req.end(body ? JSON.stringify(body) : undefined);
});
const port = () => new Promise((done, fail) => { const s = net.createServer(); s.on('error', fail); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => done(p)); }); });
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const base = (url) => String(url).trim().replace(/\/+$/, '').replace(/\/v1$/, '');
const tidy = (l) => l.filter((s) => /^https?:\/\//i.test(s?.url ?? '') && URL.canParse(s.url)).map((s) => ({ name: String(s.name || new URL(s.url).host), url: base(s.url), ...(s.key ? { key: s.key } : {}) }));

// llama-server, from where you say it is or the usual places.
export function findServer(given) {
  if (Array.isArray(given)) return given;
  const n = WIN ? 'llama-server.exe' : 'llama-server', near = (d) => [path.join(d, n), path.join(d, 'bin', n), path.join(d, 'build', 'bin', 'Release', n), path.join(d, 'build', 'bin', n)];
  const all = [...(given ? [given, ...near(given)] : []), ...(process.env.SI_LLAMA_SERVER ? [process.env.SI_LLAMA_SERVER] : []), ...near(path.join(home, '.si', 'llama.cpp')), ...near(path.join(home, 'llama.cpp')), ...(process.env.PATH ?? '').split(path.delimiter).filter(Boolean).map((d) => path.join(d, n)), ...(WIN ? ['C:\\llama.cpp', 'C:\\ai\\llama.cpp', path.join(process.env.LOCALAPPDATA ?? home, 'Programs', 'llama.cpp'), path.join(process.env.LOCALAPPDATA ?? home, 'Microsoft', 'WinGet', 'Links')].flatMap(near) : ['/opt/homebrew/bin/' + n, '/usr/local/bin/' + n])];
  const f = all.find((x) => { try { return fs.statSync(x).isFile(); } catch { return false; } }); return f ? [f] : null;
}
export const defaultFolders = () => [path.join(home, '.si', 'models'), path.join(home, 'models'), path.join(home, '.lmstudio', 'models'), path.join(home, '.cache', 'lm-studio', 'models'), path.join(home, '.cache', 'huggingface', 'hub'), ...(WIN ? ['C:\\models', 'C:\\ai\\models'] : [])];

// Every GGUF file under a folder, a few levels down.
async function files(folder, deep = 5, out = []) {
  let l; try { l = await fs.promises.readdir(folder, { withFileTypes: true }); } catch { return out; }
  for (const e of l) { if (out.length > 2000) break; const f = path.join(folder, e.name); if (e.isDirectory()) { if (deep && !e.name.startsWith('.git')) await files(f, deep - 1, out); } else if (/\.gguf$/i.test(e.name)) { const st = await fs.promises.stat(f).catch(() => null); if (st?.isFile() && st.size > 32) out.push({ file: f, size: st.size }); } }
  return out;
}
const PART = /-(\d{5})-of-(\d{5})(?=\.gguf$)/i, stem = (f) => path.basename(f, path.extname(f)).toLowerCase().replace(/^mmproj[-_.]?|[-_.]?mmproj$/g, '').replace(PART, '').replace(/[-_.](iq|tq|q)\d.*$|[-_.](bf16|f16|f32)$/i, '');

export class Engine {
  // `say(event, data)` hears about loading and unloading. `exe` may be a path, or a list with a program and its first words.
  // `places` are the folders to look in besides your own. `before` is waited for before a model starts, to make room.
  constructor({ data = HOME, folders, exe, servers, say = () => { }, places = defaultFolders(), before = null, ollama = 'http://127.0.0.1:11434', lmstudio = 'http://127.0.0.1:1234', minute = 60_000, patience = 300_000 } = {}) {
    Object.assign(this, { data, say, places, before, ollama, lmstudio, minute, patience, given: exe }); fs.mkdirSync(data, { recursive: true });
    this.file = path.join(data, 'models.json'); let s = {}; try { s = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { }
    this.saved = { folders: folders ?? s.folders ?? [], servers: tidy(servers ?? s.servers ?? []), models: s.models ?? {} };
    this.running = new Map(); this.list = []; this.at = 0; this.key = randomBytes(24).toString('base64url'); this.closed = false; this.#sweep();
    this.bye = () => { for (const r of this.running.values()) try { r.child.kill(); } catch { } }; process.once('exit', this.bye);
  }
  get exe() { return (this.program ??= findServer(this.given)); }
  #save() { const f = this.file + '.new'; fs.writeFileSync(f, JSON.stringify({ ...this.saved, servers: this.saved.servers.map(({ key, ...s }) => s) }, null, 2)); fs.renameSync(f, this.file); }
  setFolders(l) { this.saved.folders = [...new Set(l.filter((x) => typeof x === 'string' && path.isAbsolute(x)))]; this.at = 0; this.#save(); }
  // A server you already run: { name, url, key }. The key is used now and never written down.
  setServers(l) { this.saved.servers = tidy(l); this.at = 0; this.#save(); }

  // ---- What there is to run
  async models({ fresh = false } = {}) {
    if (this.looking) return this.looking; if (!fresh && Date.now() - this.at < 10_000) return this.#state();
    this.looking = Promise.all([this.#local(), this.#ollama(), this.#studio(), ...this.saved.servers.map((s, i) => this.#other(s, i))]).then((l) => { this.list = l.flat(); this.at = Date.now(); return this.#state(); }).finally(() => { this.looking = null; });
    return this.looking;
  }
  // What may be shown. Keys and inner details stay in here.
  #state() { return this.list.map(({ key, meta, ...m }) => ({ ...m, loaded: m.source === 'file' ? !!this.running.get(m.id)?.ready : !!m.loaded })); }
  async #local() {
    const all = new Map(); for (const d of [...this.saved.folders, ...this.places]) for (const f of await files(d)) all.set(path.resolve(f.file).toLowerCase(), f);
    const list = [...all.values()], eyes = list.filter((f) => /mmproj/i.test(path.basename(f.file))), out = [], names = new Map(), pc = await gpu(this.exe);
    for (const f of list) {
      if (eyes.includes(f)) continue; const p = PART.exec(path.basename(f.file)); if (p && Number(p[1]) !== 1) continue;
      const h = await header(f.file).catch(() => null); if (!h || ['clip', 'mmproj', 'adapter'].includes(h.arch) || h.kind === 'mmproj' || h.kind === 'adapter' || !h.context) continue;
      let size = f.size, whole = true; if (p) { const all = list.filter((x) => x.file.replace(PART, '') === f.file.replace(PART, '')); size = all.reduce((n, x) => n + x.size, 0); whole = all.length === Number(p[2]); } if (!whole) continue;
      const near = eyes.filter((e) => path.dirname(e.file) === path.dirname(f.file)), eye = near.find((e) => stem(e.file) === stem(f.file)) ?? (near.length && new Set(list.filter((x) => !eyes.includes(x) && path.dirname(x.file) === path.dirname(f.file)).map((x) => stem(x.file))).size === 1 ? near[0] : null);
      const plain = path.basename(f.file).replace(PART, '').replace(/\.gguf$/i, ''), n = (names.get(plain) ?? 0) + 1; names.set(plain, n); const id = 'file:' + plain + (n > 1 ? ` (${n})` : ''), m = { ...h, size };
      const c = this.settings(id).context || Math.min(h.context, 16384), f2 = fit(needs(m, c, { eyes: eye?.size ?? 0 }), pc);
      out.push({ id, name: nice(plain, h.quant), source: 'file', where: 'This PC', file: f.file, size, arch: h.arch, quant: h.quant, context: h.context, params: h.about, tools: h.tools, thinks: h.thinks, vision: !!eye, eye: eye?.file ?? '', eyeSize: eye?.size ?? 0, fit: f2, meta: m });
    }
    return out;
  }
  async #ollama() {
    if (!this.ollama) return []; const r = await json(this.ollama + '/api/tags', { ms: 700 }); if (!Array.isArray(r?.data?.models)) return []; const on = (await json(this.ollama + '/api/ps', { ms: 700 }))?.data?.models ?? [], pc = await gpu(this.exe);
    return Promise.all(r.data.models.slice(0, 200).map(async (x) => {
      const s = (await json(this.ollama + '/api/show', { body: { model: x.name }, ms: 3000 }))?.data ?? {}, m = { ...facts(s.model_info ?? {}, { size: x.size ?? 0 }), size: x.size ?? 0 }, can = s.capabilities ?? [];
      return { id: 'ollama:' + x.name, name: x.name, source: 'ollama', where: 'Ollama', url: this.ollama, model: x.name, size: m.size, arch: m.arch || x.details?.family || '', quant: x.details?.quantization_level ?? '', params: x.details?.parameter_size ?? '', context: m.context, tools: can.includes('tools'), thinks: can.includes('thinking'), vision: can.includes('vision'), loaded: on.some((y) => y.name === x.name), fit: fit(needs(m, Math.min(m.context || 16384, 16384)), pc), meta: m, embeds: can.includes('embedding') && !can.includes('completion') };
    })).then((l) => l.filter((m) => !m.embeds));
  }
  async #studio() {
    if (!this.lmstudio) return []; const r = await json(this.lmstudio + '/api/v0/models', { ms: 700 }); if (!Array.isArray(r?.data?.data)) return this.#other({ name: 'LM Studio', url: this.lmstudio }, 'lmstudio');
    return r.data.data.filter((x) => x.type !== 'embeddings').map((x) => ({ id: 'lmstudio:' + x.id, name: x.id.split('/').pop(), source: 'lmstudio', where: 'LM Studio', url: this.lmstudio, model: x.id, size: 0, arch: x.arch ?? '', quant: x.quantization ?? '', params: '', context: x.loaded_context_length || x.max_context_length || 0, now: x.loaded_context_length || 0, vision: x.type === 'vlm', tools: true, thinks: false, loaded: x.state === 'loaded' }));
  }
  async #other(s, i) {
    const r = await json(s.url + '/v1/models', { key: s.key, ms: 2500 }); if (!Array.isArray(r?.data?.data)) return []; const props = r.data.data.length === 1 ? (await json(s.url + '/props', { key: s.key, ms: 1500 }))?.data : null;
    return r.data.data.filter((x) => typeof x?.id === 'string').slice(0, 300).map((x) => { const now = props?.default_generation_settings?.n_ctx || x.max_model_len || x.context_length || x.meta?.n_ctx || 0; return { id: `${typeof i === 'number' ? 'server' + (i + 1) : i}:${x.id}`, name: path.basename(x.id).replace(/\.gguf$/i, ''), source: 'server', where: s.name, url: s.url, key: s.key, model: x.id, size: x.meta?.size ?? 0, arch: '', quant: quantIn(x.id), params: '', context: now || x.meta?.n_ctx_train || 0, now, vision: !!props?.modalities?.vision, tools: true, thinks: false, loaded: true, llama: !!props?.default_generation_settings }; });
  }
  async find(id) { const pick = (l) => l.find((m) => m.id === id) ?? l.find((m) => m.file === id || m.id === 'file:' + id || m.name === id || m.model === id); const now = pick(this.list); if (now) return now; await this.models({ fresh: true }); return pick(this.list) ?? null; }

  // ---- Settings of each model
  settings(id) { return { ...DEFAULTS, ...this.saved.models[id] }; }
  // What each length of chat would take, for the settings of one model.
  async lengths(id) { const m = await this.find(id), pc = await gpu(this.exe); if (!m) return null; const s = this.settings(id), eyes = s.eyes && m.eye ? m.eyeSize : 0, all = [8192, 16384, 32768, 65536, 131072, 262144].filter((c) => !m.context || c <= m.context); return { card: { name: pc.name, total: pc.total, free: pc.free }, usual: bestContext(m.meta, pc, eyes).context, lengths: all.map((context) => ({ context, ...fit(needs(m.meta, context, { eyes }), pc) })) }; }
  set(id, changes) {
    const old = this.settings(id), mine = { ...this.saved.models[id] }, wrong = []; for (const [k, v] of Object.entries(changes)) { const ok = Object.hasOwn(CHECK, k) ? CHECK[k](v) : undefined; if (ok === undefined) wrong.push(k); else mine[k] = ok; }
    this.saved.models[id] = mine; this.#save(); const now = this.settings(id), r = this.running.get(id);
    if (r) { if (['context', 'layers', 'eyes'].some((k) => old[k] !== now[k])) r.old = true; this.#rest(r); } // picked up at the next answer
    return { settings: now, wrong, again: !!r?.old };
  }

  // ---- Running one
  async load(id) {
    const m = this.running.get(id)?.m ?? await this.find(id); if (!m) throw new Error('That model isn’t on this PC any more. Pick another one.'); if (m.source !== 'file') return { m, context: this.#context(m) };
    for (; ;) {
      if (this.closed) throw new Error('SI is closing.'); const r = this.running.get(m.id);
      if (r) { await r.start; if (this.running.get(m.id) !== r) continue; if (r.old && !r.busy) { await this.unload(m.id); continue; } return { m, r, context: r.context }; }
      if (this.turn) { await this.turn.catch(() => { }); continue; } // one model starts at a time
      let free; this.turn = new Promise((d) => { free = d; }); try { await this.#start(m); } finally { this.turn = null; free(); }
    }
  }
  #context(m) { const s = this.settings(m.id); if (m.source === 'ollama') return s.context || Math.min(m.context || 8192, 16384); return m.now || Math.min(m.context || 8192, s.context || 32768); }
  async #room(need) { // other models that nobody is using make way first
    for (const r of [...this.running.values()].sort((a, b) => a.used - b.used)) {
      if ((await gpu(this.exe, true)).free >= need) return; const end = Date.now() + this.patience; while (r.busy && this.running.get(r.id) === r) { if (Date.now() > end) throw new Error(`Another chat is still using ${r.name}, and there isn’t room for both. Try again when it’s done.`); await wait(250); }
      await this.unload(r.id); await wait(300);
    }
  }
  async #flags() { if (this.known) return this.known; const [f, ...a] = this.exe; const out = await new Promise((d) => execFile(f, [...a, '--help'], { windowsHide: true, timeout: 20_000, maxBuffer: 4e6 }, (_, o, e) => d(`${o}${e}`))); return (this.known = new Set(out.match(/(?<![\w-])--?[a-z][\w-]*/g) ?? [])); }
  async #start(m) {
    if (!this.exe) throw new Error('SI can’t find llama-server, the program that runs models. Tell SI which folder it’s in.'); await this.before?.();
    const s = this.settings(m.id), eyes = s.eyes && m.eye ? m.eyeSize : 0; if (this.running.size) await this.#room(needs(m.meta, s.context || 8192, { eyes }));
    const pc = await gpu(this.exe, true), best = bestContext(m.meta, pc, eyes), context = s.context || best.context, small = s.context ? needs(m.meta, context, { eyes }) > pc.free - 300 * 1048576 : best.small, has = await this.#flags(), only = (flag, ...a) => (has.has(flag) ? [flag, ...a] : []);
    const key = randomBytes(24).toString('base64url'), at = await port(), [file, ...first] = this.exe;
    const args = [...first, '-m', m.file, '--host', '127.0.0.1', '--port', String(at), '-c', String(context), ...(s.layers === 'auto' ? (has.has('--fit') ? [] : ['-ngl', '999']) : ['-ngl', s.layers === 'all' ? '999' : String(s.layers)]), '-np', '1', ...only('--jinja'), ...(eyes ? ['--mmproj', m.eye] : []), ...(small ? ['-ctk', 'q8_0', '-ctv', 'q8_0'] : []), ...only('--cache-ram', '2048'), ...only('--no-webui'), ...only('--no-slots'), ...only('--cors-origins', 'localhost')];
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(LLAMA_|SI_)/i.test(k))), child = spawn(file, args, { env: { ...env, LLAMA_API_KEY: key }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }), r = { id: m.id, m, name: m.name, child, url: `http://127.0.0.1:${at}`, key, context, busy: 0, used: Date.now(), ready: false, log: '' };
    const hear = (d) => { r.log = (r.log + d).slice(-16_000); }; child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8'); child.stdout.on('data', hear); child.stderr.on('data', hear);
    let gone = false; child.on('error', (e) => { gone = true; hear(e.message); }); child.on('close', () => { gone = true; if (this.running.get(m.id) === r) { this.running.delete(m.id); this.#note(); this.say('model', { id: m.id, name: m.name, state: 'off' }); } });
    this.running.set(m.id, r); this.#note(); this.say('model', { id: m.id, name: m.name, state: 'loading' });
    r.start = (async () => {
      const end = Date.now() + this.patience; while (Date.now() < end) { if (gone || r.stopping) throw new Error(why(r.log)); const h = await json(r.url + '/health', { key, ms: 1500 }); if (h?.status === 200) break; await wait(200); }
      const p = (await json(r.url + '/props', { key, ms: 5000 }))?.data; if (!p) throw new Error('The model took too long to start. Try a smaller one.'); r.context = p.default_generation_settings?.n_ctx || context; r.vision = !!p.modalities?.vision; r.ready = true; r.used = Date.now();
    })();
    try { await r.start; } catch (e) { this.running.delete(m.id); try { child.kill(); } catch { } this.#note(); this.say('model', { id: m.id, name: m.name, state: 'failed', why: e.message }); throw e; }
    try { os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { } // the PC stays quick while it thinks
    this.say('model', { id: m.id, name: m.name, state: 'ready', context: r.context }); this.#rest(r);
  }
  #rest(r) { clearTimeout(r.timer); const keep = this.settings(r.id).keep; if (r.busy || keep < 0 || !r.ready) return; r.timer = setTimeout(() => { if (!r.busy) this.unload(r.id); }, keep * this.minute); r.timer.unref?.(); }
  async unload(id) {
    const r = this.running.get(id); if (!r) return false; clearTimeout(r.timer); r.stopping = true;
    if (r.child.exitCode === null && r.child.signalCode === null) { const over = new Promise((d) => r.child.once('exit', d)); r.child.kill(); await Promise.race([over, wait(5000)]); if (r.child.exitCode === null && r.child.signalCode === null) r.child.kill('SIGKILL'); }
    if (this.running.get(id) === r) { this.running.delete(id); this.#note(); this.say('model', { id, name: r.name, state: 'off' }); } return true;
  }
  // If SI was closed the hard way, its model may still hold memory. It is stopped only when it answers to
  // the secret key SI gave it, so nothing else on this PC can be stopped by mistake.
  #note() { const f = path.join(this.data, `running-${process.pid}.json`), l = [...this.running.values()].map((r) => ({ pid: r.child.pid, url: r.url, key: r.key })); try { if (l.length) fs.writeFileSync(f, JSON.stringify(l), { mode: 0o600 }); else fs.rmSync(f, { force: true }); } catch { } }
  #sweep() {
    let names = []; try { names = fs.readdirSync(this.data); } catch { }
    this.swept = Promise.all(names.map((n) => [n, Number(/^running-(\d+)\.json$/.exec(n)?.[1])]).filter(([, by]) => by && (by === process.pid || !alive(by))).map(async ([n]) => {
      const f = path.join(this.data, n); let l = []; try { l = JSON.parse(fs.readFileSync(f, 'utf8')); fs.rmSync(f, { force: true }); } catch { }
      for (const r of Array.isArray(l) ? l : []) { if (!alive(r.pid)) continue; const none = await json(r.url + '/props', { key: 'wrong', ms: 1500 }), ok = await json(r.url + '/props', { key: r.key, ms: 1500 }); if (none?.status === 401 && ok?.status === 200) try { process.kill(r.pid); } catch { } }
    }));
  }
  async close() { this.closed = true; process.off('exit', this.bye); await Promise.all([...this.running.keys()].map((id) => this.unload(id))); if (this.door) { this.door.closeAllConnections?.(); await new Promise((d) => this.door.close(d)); this.door = null; this.opening = null; } }

  // ---- The door every chat comes through. Web pages can't use it: it wants a secret key and turns browsers away.
  serve() { return this.opening ??= this.#open(); } // many chats can ask at once, and all get the same door
  async #open() {
    this.door = http.createServer((req, res) => this.#answer(req, res).catch((e) => { if (!res.headersSent) res.writeHead(e.status ?? 500, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: { message: String(e.message ?? e), type: e.type ?? 'server_error' } })); }));
    this.door.requestTimeout = 0; await new Promise((d, f) => { this.door.once('error', f); this.door.listen(0, '127.0.0.1', d); }); this.door.unref(); this.address = `http://127.0.0.1:${this.door.address().port}`; return { url: this.address, key: this.key };
  }
  async #answer(req, res) {
    const send = (d, code = 200) => res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(d)), given = Buffer.from(String(req.headers.authorization ?? '').replace(/^Bearer /, '')), key = Buffer.from(this.key);
    if (req.headers.origin || !/^(127\.0\.0\.1|localhost):\d+$/.test(req.headers.host ?? '')) return send({ error: { message: 'Not allowed.' } }, 403); if (given.length !== key.length || !timingSafeEqual(given, key)) return send({ error: { message: 'Not allowed.' } }, 401);
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/v1/models') return send({ object: 'list', data: (await this.models()).map((m) => ({ id: m.id, object: 'model', owned_by: m.where, name: m.name, size: m.size, context: m.context, loaded: m.loaded })) });
    if (u.pathname === '/si/model') { // what a chat needs to know before it asks; loads the model
      const { m, r, context } = await this.load(u.searchParams.get('id') ?? ''), s = this.settings(m.id); return send({ id: m.id, name: m.name, context, vision: r ? !!r.vision : m.vision, tools: m.tools, thinks: m.thinks, answer: s.answer });
    }
    if (u.pathname !== '/v1/chat/completions' || req.method !== 'POST') return send({ error: { message: 'Not found.' } }, 404);
    let s = ''; req.setEncoding('utf8'); for await (const d of req) { s += d; if (s.length > 200_000_000) throw Object.assign(new Error('Too long.'), { status: 413 }); }
    const body = JSON.parse(s), { m, r } = await this.load(String(body.model ?? '')), set = this.settings(m.id), llama = m.source === 'file' || m.llama;
    const full = { temperature: set.temperature, top_p: set.topP, ...(llama ? { repeat_penalty: set.repeat, cache_prompt: true } : {}), ...(set.think !== 'auto' && llama ? { chat_template_kwargs: { enable_thinking: set.think === 'on', ...(set.think === 'off' ? { reasoning_effort: 'low' } : {}) } } : {}), ...body, model: m.source === 'file' ? m.id : m.model };
    if (r) { r.busy++; clearTimeout(r.timer); } try { await (m.source === 'ollama' ? this.#askOllama(m, full, set, req, res) : pipe((r?.url ?? m.url) + '/v1/chat/completions', r?.key ?? m.key, full, res)); } finally { if (r) { r.busy--; r.used = Date.now(); this.#rest(r); } }
  }
  // Ollama cuts long chats short without saying so unless it is told how long they may be, so SI speaks its own language to it.
  #askOllama(m, b, set, _, res) {
    const messages = (b.messages ?? []).map((x) => { const parts = Array.isArray(x.content) ? x.content : null, images = parts?.filter((p) => p.type === 'image_url').map((p) => p.image_url.url.replace(/^data:[^,]*,/, '')); return { role: x.role, content: parts ? parts.filter((p) => p.type === 'text').map((p) => p.text).join('\n') : x.content ?? '', ...(images?.length ? { images } : {}), ...(x.tool_calls ? { tool_calls: x.tool_calls.map((c) => ({ function: { name: c.function.name, arguments: object(c.function.arguments) } })) } : {}), ...(x.role === 'tool' ? { tool_name: x.name ?? '' } : {}) }; });
    const body = { model: m.model, messages, stream: true, truncate: false, shift: false, keep_alive: set.keep < 0 ? -1 : `${Math.max(1, Math.round(set.keep))}m`, ...(b.tools?.length ? { tools: b.tools } : {}), ...(m.thinks && set.think !== 'auto' ? { think: set.think === 'on' } : {}), options: { num_ctx: this.#context(m), temperature: b.temperature, top_p: b.top_p, repeat_penalty: set.repeat, ...(b.max_tokens ? { num_predict: b.max_tokens } : {}) } };
    let n = 0, rest = ''; const out = (d) => res.write(`data: ${JSON.stringify(d)}\n\n`), delta = (delta, finish_reason = null) => out({ choices: [{ index: 0, delta, finish_reason }] });
    return pipe(m.url + '/api/chat', '', body, res, {
      data: (d) => { rest += d; const l = rest.split('\n'); rest = l.pop(); for (const t of l) { let o; try { o = JSON.parse(t); } catch { continue; } if (o.error) { out({ error: { message: String(o.error) } }); continue; } const x = o.message ?? {}; if (x.thinking) delta({ reasoning_content: x.thinking }); if (x.content) delta({ content: x.content }); for (const c of x.tool_calls ?? []) delta({ tool_calls: [{ index: n++, id: c.id || `call_${n}_${Date.now().toString(36)}`, type: 'function', function: { name: c.function?.name ?? '', arguments: typeof c.function?.arguments === 'string' ? c.function.arguments : JSON.stringify(c.function?.arguments ?? {}) } }] }); if (o.done) { delta({}, n ? 'tool_calls' : o.done_reason === 'length' ? 'length' : 'stop'); out({ choices: [], usage: { prompt_tokens: o.prompt_eval_count ?? 0, completion_tokens: o.eval_count ?? 0 } }); } } },
      end: () => res.end('data: [DONE]\n\n'),
    });
  }
}
const object = (s) => { if (typeof s !== 'string') return s ?? {}; try { return JSON.parse(s); } catch { return {}; } };
const nice = (plain, quant) => plain.replace(new RegExp(`[-_.]?${quant || 'zzz'}$`, 'i'), '').replace(/[-_]+/g, ' ').replace(/\b(gguf)\b/ig, '').replace(/\s+/g, ' ').trim() || plain;

// Passes a request on and its answer back as it comes. When the chat hangs up, the model stops too.
function pipe(url, key, body, res, through) {
  return new Promise((done, fail) => {
    const u = new URL(url), req = (u.protocol === 'https:' ? https : http).request(u, { method: 'POST', agent: false, headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) } }, (up) => {
      const ok = up.statusCode === 200; if (through && !ok) { let s = ''; up.setEncoding('utf8'); up.on('data', (d) => { s += d; }); up.on('end', () => { const e = object(s).error; res.writeHead(up.statusCode, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: { message: typeof e === 'string' ? e : e?.message ?? s.slice(0, 500) } })); done(); }); return; }
      res.writeHead(up.statusCode, { 'Content-Type': through ? 'text/event-stream' : up.headers['content-type'] ?? 'application/json' }); up.on('error', () => { res.destroy(); done(); });
      if (through) { up.setEncoding('utf8'); up.on('data', through.data); up.on('end', () => { through.end(); done(); }); } else { up.on('data', (d) => { if (!res.write(d)) { up.pause(); res.once('drain', () => up.resume()); } }); up.on('end', () => { res.end(); done(); }); }
      up.on('close', () => { if (!up.complete) { res.destroy(); done(); } });
    });
    req.on('error', (e) => (res.destroyed ? done() : res.headersSent ? (res.destroy(), done()) : fail(Object.assign(new Error('The model stopped or isn’t running.'), { status: 502, type: 'gone', cause: e })))); res.on('close', () => { if (!res.writableFinished) { req.destroy(); done(); } }); req.end(JSON.stringify(body));
  });
}
// What went wrong, in plain words, from the last lines the program wrote.
function why(log) {
  if (/out of memory|failed to allocate|unable to allocate|ErrorOutOfDeviceMemory/i.test(log)) return 'There isn’t enough free memory for this model right now. Close something, pick a smaller model, or give it a shorter chat length.';
  if (/unknown model architecture/i.test(log)) return 'This copy of llama.cpp is too old for this model. Update llama.cpp and try again.';
  if (/invalid argument|unknown argument/i.test(log)) return 'This copy of llama.cpp doesn’t know a setting SI uses. Update llama.cpp and try again.';
  if (/failed to (load|open)|error loading model|invalid magic/i.test(log)) return 'The model file couldn’t be opened. It may be damaged, so try getting it again.';
  const last = log.split('\n').map((l) => l.trim()).filter(Boolean).at(-1) ?? ''; return `The model didn’t start.${last ? ' It said: ' + last.slice(0, 200) : ''}`;
}
export { gpu, GB };
