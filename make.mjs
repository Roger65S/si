// Makes pictures on this PC with ComfyUI, if it is installed. SI starts it when you ask for a
// picture, talks to it on this PC only, and stops it again after a while. Nothing is sent anywhere.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { randomUUID, randomInt } from 'node:crypto';

const wait = (ms) => new Promise((r) => setTimeout(r, ms)), REST = 5 * 60_000;
const free = () => new Promise((done, fail) => { const s = net.createServer(); s.on('error', fail); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => done(p)); }); });
export const SHAPES = { square: [1024, 1024], wide: [1344, 768], tall: [768, 1344] };
const ID = /^[0-9a-f-]{36}$/;

// ComfyUI and the Python it runs on, from where you say or the usual places.
export function findComfy(given) {
  const home = os.homedir(), places = [given, process.env.COMFYUI_PATH, path.join(home, 'ComfyUI'), path.join(home, 'Documents', 'ComfyUI'), 'C:\\ComfyUI', 'C:\\ai\\ComfyUI', 'C:\\ComfyUI_windows_portable\\ComfyUI'].filter(Boolean);
  for (const d of places) { if (!fs.existsSync(path.join(d, 'main.py'))) continue; const py = [path.join(d, '.venv', 'Scripts', 'python.exe'), path.join(d, 'venv', 'Scripts', 'python.exe'), path.join(d, '..', 'python_embeded', 'python.exe'), path.join(d, '.venv', 'bin', 'python'), path.join(d, 'venv', 'bin', 'python')].find((f) => fs.existsSync(f)); if (py) return { folder: d, python: py }; }
  return null;
}
const files = (d) => { try { return fs.readdirSync(d, { recursive: true }).map(String).filter((f) => /\.(safetensors|gguf)$/i.test(f)); } catch { return []; } };
// The picture models that are ready to use: FLUX.2 klein with its two helpers, or any all-in-one checkpoint.
export function recipes(folder) {
  const m = (k) => files(path.join(folder, 'models', k)), text = m('text_encoders').find((f) => /qwen_?3_?4b/i.test(f)), vae = m('vae').find((f) => /flux2/i.test(f)), out = [];
  if (text && vae) for (const f of m('diffusion_models').filter((f) => /flux-?2-klein-4b/i.test(f)).sort((a, b) => /fp8/i.test(b) - /fp8/i.test(a)).slice(0, 1)) out.push({ id: 'klein', name: 'FLUX.2 klein', about: 'Fast, and good with words in pictures', file: f, text, vae, steps: 4, most: 8 });
  for (const f of m('checkpoints')) out.push({ id: 'ck:' + f, name: path.basename(f).replace(/\.\w+$/, '').replace(/[-_]+/g, ' '), about: 'One of your own models', file: f, steps: 25, most: 60 });
  return out;
}
// The steps ComfyUI should take, in its own words.
export function plan(r, { words, avoid = '', shape = 'square', steps = r.steps, seed }) {
  const [w, h] = SHAPES[shape] ?? SHAPES.square, n = (class_type, inputs) => ({ class_type, inputs });
  if (r.id === 'klein') return { 1: n('UNETLoader', { unet_name: r.file, weight_dtype: 'default' }), 2: n('CLIPLoader', { clip_name: r.text, type: 'flux2', device: 'default' }), 3: n('VAELoader', { vae_name: r.vae }), 4: n('CLIPTextEncode', { clip: ['2', 0], text: words }), 5: n('ConditioningZeroOut', { conditioning: ['4', 0] }), 6: n('EmptyFlux2LatentImage', { width: w, height: h, batch_size: 1 }), 7: n('Flux2Scheduler', { steps, width: w, height: h }), 8: n('KSamplerSelect', { sampler_name: 'euler' }), 9: n('CFGGuider', { model: ['1', 0], positive: ['4', 0], negative: ['5', 0], cfg: 1 }), 10: n('RandomNoise', { noise_seed: seed }), 11: n('SamplerCustomAdvanced', { noise: ['10', 0], guider: ['9', 0], sampler: ['8', 0], sigmas: ['7', 0], latent_image: ['6', 0] }), 12: n('VAEDecode', { samples: ['11', 0], vae: ['3', 0] }), 13: n('PreviewImage', { images: ['12', 0] }) };
  const big = /xl|pony|illustrious/i.test(r.file) ? 1 : .5; return { 1: n('CheckpointLoaderSimple', { ckpt_name: r.file }), 2: n('CLIPTextEncode', { clip: ['1', 1], text: words }), 3: n('CLIPTextEncode', { clip: ['1', 1], text: avoid }), 4: n('EmptyLatentImage', { width: Math.round(w * big / 64) * 64, height: Math.round(h * big / 64) * 64, batch_size: 1 }), 5: n('KSampler', { model: ['1', 0], positive: ['2', 0], negative: ['3', 0], latent_image: ['4', 0], seed, steps, cfg: 6, sampler_name: 'dpmpp_2m', scheduler: 'karras', denoise: 1 }), 6: n('VAEDecode', { samples: ['5', 0], vae: ['1', 2] }), 7: n('PreviewImage', { images: ['6', 0] }) };
}

export class Maker {
  // `room` is asked for the graphics card's memory before a picture starts.
  constructor({ data, comfy, say = () => { }, room = async () => { }, start = null, rest = REST } = {}) {
    Object.assign(this, { given: comfy, say, room, begin: start, rest }); this.folder = path.join(data, 'made'); fs.mkdirSync(this.folder, { recursive: true }); this.file = path.join(this.folder, 'list.json'); try { this.list = JSON.parse(fs.readFileSync(this.file, 'utf8')).filter((p) => fs.existsSync(this.path(p.id))); } catch { this.list = []; } this.queue = Promise.resolve(); this.job = null;
  }
  path(id) { return path.join(this.folder, id + '.png'); }
  #save() { fs.writeFileSync(this.file + '.new', JSON.stringify(this.list)); fs.renameSync(this.file + '.new', this.file); }
  have() { const c = findComfy(this.given); return { found: !!c, models: c ? recipes(c.folder).map(({ id, name, about, steps, most }) => ({ id, name, about, steps, most })) : [], pictures: this.list, job: this.job && this.#tell() }; }
  #tell() { const { id, words, state, part, left } = this.job; return { id, words, state, part, left }; }
  #note(x) { Object.assign(this.job, x); this.say('making', this.#tell()); }

  async #up() {
    clearTimeout(this.timer); if (this.url && this.child?.exitCode === null) return; const c = findComfy(this.given); if (!c) throw new Error('ComfyUI isn’t on this PC, and SI needs it to make pictures.'); const port = await free(), log = []; this.url = `http://127.0.0.1:${port}`;
    const own = path.join(this.folder, 'comfy'); fs.mkdirSync(own, { recursive: true });
    let known = ''; try { known = fs.readFileSync(path.join(c.folder, 'comfy', 'cli_args.py'), 'utf8'); } catch { } const can = (k, ...v) => (known.includes(`"${k}"`) ? [k, ...v] : []); // older versions know fewer settings
    const child = this.child = this.begin ? this.begin(port) : spawn(c.python, ['main.py', '--listen', '127.0.0.1', '--port', String(port), ...can('--disable-auto-launch'), ...can('--disable-all-custom-nodes'), ...can('--disable-api-nodes'), ...can('--offline'), ...can('--user-directory', own), ...can('--temp-directory', own), ...can('--output-directory', own), ...can('--database-url', 'sqlite:///:memory:')], { cwd: c.folder, windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    for (const s of [child.stdout, child.stderr]) { s?.setEncoding('utf8'); s?.on('data', (d) => { log.push(d); while (log.length > 40) log.shift(); }); } child.on('error', (e) => log.push(e.message)); this.log = log;
    for (let i = 0; i < 360; i++) { if (child.exitCode !== null || this.job?.stop) break; try { if ((await fetch(this.url + '/system_stats', { signal: AbortSignal.timeout(1500) })).ok) return; } catch { } await wait(250); }
    const why = this.job?.stop ? 'Stopped.' : `ComfyUI didn’t start. ${log.join('').trim().split('\n').at(-1)?.slice(0, 200) ?? ''}`.trim(); this.close(); throw new Error(why);
  }
  close() { clearTimeout(this.timer); const c = this.child; this.child = null; this.url = null; if (c && c.exitCode === null) c.kill(); }

  // One picture at a time. Gives back the picture, or says why there is none.
  make(o) {
    const words = String(o.words ?? '').trim().slice(0, 2000); if (!words) throw new Error('Say what the picture should show.'); const c = findComfy(this.given), all = c ? recipes(c.folder) : [], r = all.find((x) => x.id === o.model) ?? all[0]; if (!r) throw new Error(c ? 'There is no picture model in ComfyUI yet.' : 'ComfyUI isn’t on this PC, and SI needs it to make pictures.');
    if (this.job) throw new Error('A picture is still being made.'); const seed = Number.isSafeInteger(o.seed) && o.seed >= 0 ? o.seed : randomInt(2 ** 40), steps = Math.min(r.most, Math.max(1, Math.round(Number(o.steps)) || r.steps)), shape = Object.hasOwn(SHAPES, o.shape) ? o.shape : 'square';
    this.job = { id: randomUUID(), words, state: 'starting', part: 0 }; this.say('making', this.#tell()); this.done = this.#run(r, { words, avoid: String(o.avoid ?? '').slice(0, 1000), shape, steps, seed }); this.done.catch(() => { }); return this.#tell();
  }
  async #run(r, o) {
    const job = this.job, began = Date.now(); let ws = null;
    try {
      await this.room(); await this.#up(); if (job.stop) throw new Error('Stopped.'); this.#note({ state: 'loading' }); const client = randomUUID(), end = Promise.withResolvers(); let id = null;
      ws = new WebSocket(`${this.url.replace('http', 'ws')}/ws?clientId=${client}`); await new Promise((d, f) => { ws.onopen = d; ws.onerror = () => f(new Error('ComfyUI stopped answering.')); }); ws.onclose = () => end.reject(new Error('ComfyUI stopped before the picture was done.')); ws.onerror = ws.onclose;
      ws.onmessage = (e) => { if (typeof e.data !== 'string') return; let m; try { m = JSON.parse(e.data); } catch { return; } const d = m.data ?? {}; if (d.prompt_id && id && d.prompt_id !== id) return; if (m.type === 'progress' && d.max) this.#note({ state: 'drawing', part: d.value / d.max }); if (m.type === 'execution_success' || (m.type === 'executing' && d.node === null)) end.resolve(); if (m.type === 'execution_error') end.reject(new Error(/memory/i.test(`${d.exception_type} ${d.exception_message}`) ? 'Your graphics card ran out of memory. Close a game or a model, then try again.' : `That didn’t work: ${String(d.exception_message ?? '').split('\n')[0].slice(0, 200)}`)); if (m.type === 'execution_interrupted') end.reject(new Error('Stopped.')); };
      const res = await fetch(this.url + '/prompt', { method: 'POST', body: JSON.stringify({ client_id: client, prompt: plan(r, o) }) }), a = await res.json().catch(() => ({})); if (!res.ok) throw new Error(`ComfyUI can’t make this: ${a.error?.message ?? 'something is missing'}.`); id = a.prompt_id; const late = setTimeout(() => end.reject(new Error('This took too long, so SI stopped it.')), 10 * 60_000); try { await end.promise; } finally { clearTimeout(late); }
      const h = (await (await fetch(`${this.url}/history/${id}`)).json())[id], img = Object.values(h?.outputs ?? {}).flatMap((x) => x.images ?? [])[0]; if (!img) throw new Error('ComfyUI finished without a picture.'); const png = Buffer.from(await (await fetch(`${this.url}/view?${new URLSearchParams({ filename: img.filename, subfolder: img.subfolder ?? '', type: img.type ?? 'temp' })}`)).arrayBuffer()); if (png.subarray(1, 4).toString() !== 'PNG') throw new Error('ComfyUI finished without a picture.');
      fs.writeFileSync(this.path(job.id), png); const p = { id: job.id, words: o.words, shape: o.shape, model: r.name, steps: o.steps, seed: o.seed, took: Date.now() - began, at: Date.now() }; this.list.unshift(p); this.#save(); this.#note({ state: 'done', part: 1 }); return p;
    } catch (e) { const why = job.stop ? '' : e.message; this.say('making', { id: job.id, words: job.words, state: job.stop ? 'stopped' : 'failed', part: 0, why }); throw e; }
    finally { if (ws) { ws.onclose = ws.onerror = null; try { ws.close(); } catch { } } this.job = null; clearTimeout(this.timer); this.timer = setTimeout(() => this.close(), this.rest); this.timer.unref?.(); }
  }
  async stop() { if (!this.job) return; this.job.stop = true; if (this.url) await fetch(this.url + '/interrupt', { method: 'POST' }).catch(() => { }); }
  get(id) { return ID.test(id) && this.list.some((p) => p.id === id) ? this.path(id) : null; }
  remove(id) { const f = this.get(id); if (!f) return false; fs.rmSync(f, { force: true }); this.list = this.list.filter((p) => p.id !== id); this.#save(); return true; }
}
