// Finds models on Hugging Face and gets the one you pick. It never signs in and never sends a token.
// A download starts only when `start` is called, which SI ties to your click. Every file is checked
// against the fingerprint the hub gives for it before it is used.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import https from 'node:https';
import { createHash, randomUUID } from 'node:crypto';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { gpu, fit, needs, quantIn, GB, MB } from './gguf.mjs';

const wait = (ms, signal) => new Promise((r) => { const t = setTimeout(r, ms); signal?.addEventListener('abort', () => { clearTimeout(t); r(); }, { once: true }); });
const REPO = /^[A-Za-z0-9][\w.-]{0,95}\/[A-Za-z0-9][\w.-]{0,95}$/, GOOD = /\.(gguf|safetensors)$/i, PART = /-(\d{5})-of-(\d{5})(?=\.(gguf|safetensors)$)/i;
const NAME = (n) => /^[\w.\- ()+]{1,180}$/.test(n) && !/^\.|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)|[. ]$/i.test(n);
// How big a model is by its name or the hub's own count, in billions, and what a good balanced file of it takes.
const billions = (name, total) => { const l = [...String(name).matchAll(/(?<![A-Za-z\d.])(\d+(?:\.\d+)?)\s*([BM])(?![A-Za-z])/gi)].map((m) => Number(m[1]) / (/m/i.test(m[2]) ? 1000 : 1)); return Math.max(0, ...l, (total ?? 0) / 1e9); };
// Of the files a model comes in, the one most people should take: a balanced one that fits.
const pick = (files) => { const l = files.filter((f) => !f.eyes && f.kind === 'gguf' && f.size), on = l.filter((f) => f.fit?.state === 'card'), some = l.filter((f) => f.fit?.state === 'some'); for (const s of [on, some]) for (const q of [/^Q4_K_M$/i, /^Q4_K/i, /^Q5/i, /Q4|IQ4/i, /^Q6/i, /^Q8/i]) { const f = s.find((x) => q.test(x.quant)); if (f) return f; } return on.at(-1) ?? some[0] ?? null; };
const size = (n) => (n >= GB ? `${(n / GB).toFixed(1)} GB` : `${Math.max(1, Math.round(n / MB))} MB`);
class Stop extends Error { } // trying again won't help

export class Hub {
  // `hosts` says where a download may be sent on to. The hub keeps its big files on its own other addresses.
  constructor({ folder = path.join(os.homedir(), '.si', 'models'), data = path.join(os.homedir(), '.si', 'local'), base = 'https://huggingface.co', hosts = /^([a-z0-9-]+\.)*(huggingface\.co|hf\.co)$/i, say = () => { }, pc = () => gpu(), pause = 1000, tries = 6, spare = GB } = {}) {
    Object.assign(this, { folder, data, base: base.replace(/\/+$/, ''), hosts, say, pc, first: pause, tries, spare }); this.file = path.join(data, 'downloads.json'); this.jobs = new Map(); fs.mkdirSync(data, { recursive: true });
    try { for (const j of JSON.parse(fs.readFileSync(this.file, 'utf8'))) this.jobs.set(j.id, { ...j, state: j.state === 'going' || j.state === 'checking' ? 'paused' : j.state }); } catch { }
  }
  #save() { const f = this.file + '.new'; fs.writeFileSync(f, JSON.stringify([...this.jobs.values()].map(({ stop, run, speed, ...j }) => j), null, 1)); fs.renameSync(f, this.file); }

  // One request, following the hub to its own file addresses and nowhere else.
  #get(url, { headers = {}, signal, hops = 5 } = {}) {
    return new Promise((done, fail) => {
      const u = new URL(url), home = new URL(this.base); if (u.host !== home.host && !(u.protocol === 'https:' && this.hosts.test(u.hostname))) return fail(new Stop('The hub pointed to an address SI doesn’t trust, so SI stopped.')); if (u.protocol !== 'https:' && home.protocol === 'https:') return fail(new Stop('The hub pointed to an address that isn’t secure, so SI stopped.'));
      const req = (u.protocol === 'https:' ? https : http).get(u, { headers: { 'User-Agent': 'si-local', ...headers }, signal, timeout: 60_000 }, (res) => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) { res.resume(); if (!hops) return fail(new Stop('The hub sent SI in circles.')); return done(this.#get(new URL(res.headers.location, u).href, { headers, signal, hops: hops - 1 })); } done(res);
      });
      req.on('timeout', () => req.destroy(new Error('The hub stopped answering.'))); req.on('error', fail);
    });
  }
  async #json(url) {
    let res; try { res = await this.#get(url, { signal: AbortSignal.timeout(20_000) }); } catch (e) { throw e instanceof Stop ? e : new Error('Hugging Face can’t be reached right now. Check your internet connection.'); }
    let s = ''; res.setEncoding('utf8'); for await (const d of res) { s += d; if (s.length > 30_000_000) throw new Error('The hub sent too much.'); }
    if (res.statusCode === 429) throw new Error('Hugging Face asked SI to slow down. Try again in a few minutes.'); if (res.statusCode === 401 || res.statusCode === 404) throw new Error('That model isn’t on Hugging Face, or it’s private.'); if (res.statusCode !== 200) throw new Error('Hugging Face had a problem. Try again later.'); return JSON.parse(s);
  }
  #card(m) {
    const tag = (k) => (m.tags ?? []).find((t) => t.startsWith(k + ':'))?.slice(k.length + 1), [by, name] = m.id.split('/');
    const params = billions(name, m.gguf?.total); return { id: m.id, name: name.replace(/[-_.]?gguf$/i, '').replace(/[-_]+/g, ' '), by, params, license: tag('license') ?? m.cardData?.license ?? 'Not stated', gated: !!m.gated, link: `${this.base}/${m.id}`, downloads: m.downloads ?? 0, likes: m.likes ?? 0, updated: Date.parse(m.lastModified) || 0, arch: m.gguf?.architecture ?? '', context: m.gguf?.context_length ?? 0, sees: (m.tags ?? []).includes('image-text-to-text'), chats: !!m.gguf?.chat_template || (m.tags ?? []).includes('conversational') };
  }

  // ---- Looking
  async search(words = '', { limit = 20, sort = 'downloads' } = {}) {
    const q = new URLSearchParams({ filter: 'gguf', sort: ['downloads', 'likes', 'lastModified', 'trendingScore'].includes(sort) ? sort : 'downloads', direction: '-1', limit: String(Math.min(Math.max(1, limit), 50)) }); if (words.trim()) q.set('search', words.trim().slice(0, 100)); for (const k of ['gated', 'gguf', 'downloads', 'likes', 'lastModified', 'tags']) q.append('expand[]', k);
    const [l, pc] = [await this.#json(`${this.base}/api/models?${q}`), await this.pc()]; return (Array.isArray(l) ? l : []).filter((m) => REPO.test(m?.id ?? '')).map((m) => { const c = this.#card(m), n = Math.round(c.params * 0.62e9); return { ...c, size: n, fit: n ? fit(needs({ size: n }, 8192), pc) : null }; }); // the hub only gives the size of one file, which can be any of them
  }
  // One model: what it is, and the files it comes in. Files that can carry programs are left out.
  async facts(repo) {
    if (!REPO.test(repo) || repo.includes('..')) throw new Error('That isn’t the name of a model.'); const [m, pc] = [await this.#json(`${this.base}/api/models/${repo}?blobs=true`), await this.pc()], groups = new Map(); let left = 0;
    for (const s of m.siblings ?? []) {
      const full = String(s.rfilename ?? ''), n = full.split('/').pop(); if (!GOOD.test(n) || !NAME(n) || full.split('/').some((x) => !NAME(x))) { if (/\.(bin|pt|pth|ckpt|pkl|pickle|py|sh|bat|ps1|exe|dll|so|h5|onnx|npz|joblib)$/i.test(n)) left++; continue; }
      const key = full.replace(PART, ''), g = groups.get(key) ?? { file: key, name: n.replace(PART, ''), quant: quantIn(n.replace(PART, '')), size: 0, of: Number(PART.exec(n)?.[2] ?? 1), parts: [], eyes: /mmproj/i.test(n), kind: n.split('.').pop().toLowerCase() }; groups.set(key, g);
      g.size += s.size ?? s.lfs?.size ?? 0; g.parts.push({ file: full, size: s.size ?? s.lfs?.size ?? 0, sha256: /^[0-9a-f]{64}$/i.test(s.lfs?.sha256 ?? '') ? s.lfs.sha256.toLowerCase() : '' });
    }
    const files = [...groups.values()].filter((g) => g.parts.length === g.of).map((g) => ({ ...g, parts: g.parts.sort((a, b) => (a.file < b.file ? -1 : 1)), fit: g.eyes ? null : fit(needs({ size: g.size }, 8192), pc), here: g.parts.every((p) => fs.existsSync(this.#place(repo, p.file))) })).sort((a, b) => a.eyes - b.eyes || a.size - b.size);
    const best = pick(files), eyes = files.filter((f) => f.eyes).sort((a, b) => /f16/i.test(b.quant) - /f16/i.test(a.quant) || a.size - b.size)[0]; for (const f of files) f.best = f === best || f === eyes;
    return { ...this.#card(m), rev: /^[0-9a-f]{40}$/.test(m.sha ?? '') ? m.sha : 'main', files, skipped: left, words: m.gated ? 'The people who made this model ask you to accept their terms first. Open its page to do that, then download it there.' : '' };
  }
  #place(repo, file) { return path.join(this.folder, ...repo.split('/'), file.split('/').pop()); }

  // ---- Getting one. Call this only from the user's own click.
  async start(repo, file) {
    if (!GOOD.test(file)) throw new Error('SI only gets GGUF and safetensors files. Other kinds can carry programs.');
    const m = await this.facts(repo); if (m.gated) throw Object.assign(new Error(m.words), { link: m.link }); const g = m.files.find((f) => f.file === file || f.parts.some((p) => p.file === file)); if (!g) throw new Error('That file isn’t part of this model any more.');
    if (g.parts.some((p) => !p.sha256)) throw new Error('The hub gives no fingerprint for this file, so SI can’t check it.');
    const old = [...this.jobs.values()].find((j) => j.repo === repo && j.file === g.file && j.state !== 'done'); if (old) return this.resume(old.id);
    const j = { id: randomUUID(), repo, file: g.file, name: g.eyes ? `${m.name}, the part that sees pictures` : `${m.name} ${g.quant}`.trim(), rev: m.rev, parts: g.parts.map((p) => ({ ...p, to: this.#place(repo, p.file) })), total: g.size, done: 0, state: 'paused', why: '', at: Date.now() }; this.jobs.set(j.id, j); return this.resume(j.id);
  }
  resume(id) { const j = this.jobs.get(id); if (!j) throw new Error('That download isn’t here any more.'); if (j.run || j.state === 'done') return this.#show(j); j.stop = new AbortController(); j.why = ''; j.state = 'going'; this.#tell(j); j.run = this.#go(j).catch((e) => { if (j.state === 'going' || j.state === 'checking') { j.state = 'failed'; j.why = e.message; } }).finally(() => { j.run = null; j.speed = 0; this.#save(); this.#tell(j); }); this.#save(); return this.#show(j); }
  async pause(id) { const j = this.jobs.get(id); if (!j?.run) return false; j.state = 'paused'; j.stop.abort(); await j.run; return true; }
  async cancel(id) { const j = this.jobs.get(id); if (!j) return false; if (j.run) { j.state = 'cancelled'; j.stop.abort(); await j.run; } if (j.state !== 'done') for (const p of j.parts) fs.rmSync(p.to + '.part', { force: true }); this.jobs.delete(id); this.#save(); this.say('download', { id, state: 'gone' }); return true; }
  downloads() { return [...this.jobs.values()].map((j) => this.#show(j)); }
  busy() { return [...this.jobs.values()].some((j) => j.run); }
  // Deletes a model SI downloaded, for your own click. Files from anywhere else are left alone.
  remove(file) {
    const f = path.resolve(file), inside = path.relative(this.folder, f); if (!inside || inside.startsWith('..') || path.isAbsolute(inside) || !GOOD.test(f)) throw new Error('SI only deletes models it downloaded itself.');
    const d = path.dirname(f), whole = (n) => n.replace(PART, ''), gone = [], drop = (n) => { fs.rmSync(path.join(d, n), { force: true }); gone.push(path.join(d, n).toLowerCase()); }; for (const n of fs.readdirSync(d)) if (whole(n) === whole(path.basename(f))) drop(n);
    const left = fs.readdirSync(d).filter((n) => GOOD.test(n)); if (left.every((n) => /mmproj/i.test(n))) left.forEach(drop); for (const [id, j] of this.jobs) if (j.state === 'done' && j.parts.some((p) => gone.includes(path.resolve(p.to).toLowerCase()))) this.jobs.delete(id); this.#save();
    for (let x = d; x !== path.resolve(this.folder) && !fs.readdirSync(x).length; x = path.dirname(x)) fs.rmdirSync(x); return gone.length;
  }
  async settled(id) { await this.jobs.get(id)?.run; return this.downloads().find((j) => j.id === id) ?? null; }
  async close() { await Promise.all([...this.jobs.keys()].map((id) => this.pause(id))); }
  #show(j) { const speed = j.speed ?? 0, left = speed && j.state === 'going' ? (j.total - j.done) / speed : 0; return { id: j.id, repo: j.repo, file: j.file, name: j.name, state: j.state, done: j.done, total: j.total, speed, left, why: j.why, path: j.parts[0].to, words: { going: `${size(j.done)} of ${size(j.total)}`, checking: 'Checking the file', paused: `Paused at ${size(j.done)} of ${size(j.total)}`, done: 'Ready to use', failed: j.why, cancelled: 'Cancelled' }[j.state] }; }
  #tell(j) { this.say('download', this.#show(j)); }

  async #go(j) {
    const have = (p) => { try { return fs.statSync(p.to).size === p.size ? p.size : 0; } catch { } try { return Math.min(p.size, fs.statSync(p.to + '.part').size); } catch { return 0; } }; for (const p of j.parts) fs.mkdirSync(path.dirname(p.to), { recursive: true });
    j.done = j.parts.reduce((n, p) => n + have(p), 0); const s = await fs.promises.statfs(path.dirname(j.parts[0].to)), free = s.bavail * s.bsize, need = j.total - j.done; if (free < need + this.spare) throw new Error(`There isn’t enough room on the disk. This needs ${size(need + this.spare)} and ${size(free)} is free.`);
    for (const p of j.parts) { if (fs.existsSync(p.to) && fs.statSync(p.to).size === p.size) continue; await this.#part(j, p); if (j.stop.signal.aborted) return; await this.#check(j, p); if (j.stop.signal.aborted) return; }
    j.state = 'done'; j.done = j.total;
  }
  async #part(j, p) {
    const file = p.to + '.part', signal = j.stop.signal, before = j.done; let fails = 0; const start = (() => { try { return fs.statSync(file).size; } catch { return 0; } })(), rest = before - Math.min(start, p.size);
    for (; ;) {
      let have = 0; try { have = fs.statSync(file).size; } catch { } if (have > p.size) { fs.rmSync(file, { force: true }); have = 0; } j.done = rest + have; if (have === p.size) return; const from = have;
      try {
        const res = await this.#get(`${this.base}/${j.repo}/resolve/${j.rev}/${p.file.split('/').map(encodeURIComponent).join('/')}`, { signal, headers: have ? { Range: `bytes=${have}-` } : {} }), code = res.statusCode;
        if (code === 401 || code === 403) { res.destroy(); throw new Stop('The people who made this model ask you to accept their terms first. Open its page to do that.'); } if (code === 404) { res.destroy(); throw new Stop('That file isn’t there any more.'); } if (code === 416) { res.destroy(); fs.rmSync(file, { force: true }); throw new Error('Started again.'); } if (code !== 200 && code !== 206) { res.destroy(); throw new Error('Hugging Face had a problem.'); }
        if (code === 206) { const m = /^bytes (\d+)-\d+\/(\d+)$/.exec(res.headers['content-range'] ?? ''); if (!m || Number(m[1]) !== have || Number(m[2]) !== p.size) { res.destroy(); fs.rmSync(file, { force: true }); throw new Error('Started again.'); } } else have = 0; // it sent the whole file from the start
        let at = Date.now(), got = 0, told = at; const count = new Transform({ transform: (d, _, next) => { have += d.length; got += d.length; if (have > p.size) return next(new Stop('The file is bigger than the hub said, so SI stopped.')); const now = Date.now(); j.done = rest + have; if (now - told > 400) { const v = got / ((now - at) / 1000); j.speed = j.speed ? j.speed * 0.6 + v * 0.4 : v; at = told = now; got = 0; this.#tell(j); } next(null, d); } });
        await pipeline(res, count, fs.createWriteStream(file, { flags: code === 206 ? 'a' : 'w' }), { signal }); if (have !== p.size) throw new Error('The connection dropped.');
      } catch (e) {
        if (signal.aborted) return; if (e instanceof Stop) throw e; if (e.code === 'ENOSPC') throw new Error('The disk is full.'); let now = 0; try { now = fs.statSync(file).size; } catch { } fails = now > from ? 1 : fails + 1; if (fails >= this.tries) throw new Error('The connection keeps dropping. Resume it when you’re back online.'); j.speed = 0; await wait(Math.min(30_000, this.first * 2 ** (fails - 1)), signal); if (signal.aborted) return;
      }
    }
  }
  // Reads back what is on the disk, so a bad disk or a broken resume is caught too.
  async #check(j, p) {
    const file = p.to + '.part'; j.state = 'checking'; this.#tell(j); const h = createHash('sha256'); let head = Buffer.alloc(0);
    for await (const d of fs.createReadStream(file, { highWaterMark: 4 * MB })) { if (j.stop.signal.aborted) return; if (head.length < 16) head = Buffer.concat([head, d.subarray(0, 16)]); h.update(d); }
    const bad = h.digest('hex') !== p.sha256, odd = /\.gguf$/i.test(p.to) ? head.toString('latin1', 0, 4) !== 'GGUF' : !(head.length > 8 && head[8] === 0x7b); if (bad || odd) { fs.rmSync(file, { force: true }); throw new Error(bad ? 'The file arrived damaged, so SI removed it. Try again.' : 'That isn’t really a model file, so SI removed it.'); }
    fs.renameSync(file, p.to); if (j.state === 'checking') j.state = 'going';
  }
}
