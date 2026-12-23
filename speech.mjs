// SI's hearing and voice. Both run on this PC with models you put there yourself: Parakeet
// turns speech into text and Kokoro speaks. No sound is saved or sent anywhere. They start
// when you first use the microphone and stop again after five quiet minutes.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fork, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), REST = 5 * 60_000, there = (...p) => fs.existsSync(path.join(...p));
const CACHE = path.join(os.homedir(), '.cache', 'hyperframes'), FILES = ['encoder.int8.onnx', 'decoder.int8.onnx', 'joiner.int8.onnx', 'tokens.txt'];

export class Speech {
  // `voice` is the folder Kokoro is in, if it isn't one of the usual ones.
  constructor(data, voice) { this.own = path.join(data, 'speech'); this.voices = [process.env.SI_VOICE, voice, path.join(data, 'kokoro'), path.join(process.env.LOCALAPPDATA ?? '', 'kokoro-tts')].filter(Boolean); this.jobs = new Map(); this.n = 0; }

  // SI keeps its own link to the listening files, so tidying another program's cache doesn't break it.
  #ears() {
    const mine = path.join(this.own, 'parakeet'), code = path.join(this.own, 'sherpa');
    if (FILES.every((f) => there(mine, f)) && there(code, 'node_modules', 'sherpa-onnx-node')) return { model: mine, code };
    const model = path.join(CACHE, 'parakeet', 'parakeet-tdt-0.6b-v3-int8'); let from = null; try { from = fs.readdirSync(path.join(CACHE, 'optional')).filter((n) => n.startsWith('sherpa-onnx-node@')).sort().at(-1); } catch { }
    if (!from || !FILES.every((f) => there(model, f))) return null; from = path.join(CACHE, 'optional', from);
    try { fs.mkdirSync(mine, { recursive: true }); for (const f of FILES) if (!there(mine, f)) fs.linkSync(path.join(model, f), path.join(mine, f)); fs.cpSync(from, code, { recursive: true }); return { model: mine, code }; } catch { return { model, code: from }; }
  }
  #voice() { return this.voices.find((d) => there(d, 'kokoro-v1.0.onnx') && there(d, 'voices-v1.0.bin') && there(d, 'Scripts', 'python.exe')) ?? null; }
  have() { return { ears: !!this.#ears(), voice: !!this.#voice() }; }

  #start(which) {
    const p = this[which]; if (p) return p.up;
    const me = this[which] = {}; let ready, fail; me.up = new Promise((a, b) => { ready = a; fail = b; }); me.up.catch(() => { });
    const got = (o) => { if (o.ready) return ready(o); const j = this.jobs.get(o.id); if (!j) return; this.jobs.delete(o.id); o.error ? j.fail(new Error(o.error)) : j.done(o); };
    const gone = () => { if (this[which] === me) this[which] = null; fail(new Error('Speech stopped. Try again.')); for (const [id, j] of this.jobs) if (j.which === which) { this.jobs.delete(id); j.fail(new Error('Speech stopped. Try again.')); } };
    if (which === 'ears') { const at = this.#ears(); if (!at) { this.ears = null; throw new Error('The files SI needs to understand speech aren’t on this PC.'); } me.child = fork(path.join(here, 'ears.mjs'), [at.code, at.model], { serialization: 'advanced', windowsHide: true, stdio: 'ignore', execArgv: [] }); me.child.on('message', got); me.send = (o) => me.child.send(o); }
    else { const at = this.#voice(); if (!at) { this.voice = null; throw new Error('SI’s own voice isn’t on this PC.'); } me.child = spawn(path.join(at, 'Scripts', 'python.exe'), ['-I', '-u', path.join(here, 'voice.py'), at], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, PYTHONIOENCODING: 'utf-8' } }); createInterface({ input: me.child.stdout }).on('line', (l) => { try { got(JSON.parse(l)); } catch { } }); me.child.stdin.on('error', () => { }); me.send = (o) => me.child.stdin.write(JSON.stringify(o).replace(/[\u007f-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')) + '\n'); }
    me.child.on('error', gone); me.child.on('exit', gone); return me.up;
  }
  #rest(which) { const p = this[which]; if (!p) return; clearTimeout(p.rest); p.rest = setTimeout(() => { if (this[which] === p) { this[which] = null; p.child.kill(); } }, REST); p.rest.unref(); }
  async warm() { const h = this.have(); await Promise.all(['ears', 'voice'].filter((w) => h[w]).map(async (w) => { await this.#start(w); this.#rest(w); })); return h; }
  async #ask(which, o) { await this.#start(which); this.#rest(which); const id = ++this.n; return new Promise((done, fail) => { this.jobs.set(id, { which, done, fail }); this[which].send({ id, ...o }); }); }

  async hear(sound) { return (await this.#ask('ears', { sound })).text; }
  async speak(text, voice) { // a small sound file
    const { rate, sound } = await this.#ask('voice', { text, voice }), pcm = Buffer.from(sound, 'base64'), h = Buffer.alloc(44);
    h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
    return Buffer.concat([h, pcm]);
  }
  end() { this.ears?.child?.kill(); this.voice?.child?.kill(); }
}
