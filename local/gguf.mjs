// Reads what a model file says about itself, and works out whether it fits this PC.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';

export const GB = 1024 ** 3, MB = 1024 ** 2;
const FIXED = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8 }, TEXT = 8, LIST = 9;
const KINDS = { 0: 'F32', 1: 'F16', 2: 'Q4_0', 3: 'Q4_1', 7: 'Q8_0', 8: 'Q5_0', 9: 'Q5_1', 10: 'Q2_K', 11: 'Q3_K_S', 12: 'Q3_K_M', 13: 'Q3_K_L', 14: 'Q4_K_S', 15: 'Q4_K_M', 16: 'Q5_K_S', 17: 'Q5_K_M', 18: 'Q6_K', 19: 'IQ2_XXS', 20: 'IQ2_XS', 21: 'Q2_K_S', 22: 'IQ3_XS', 23: 'IQ3_XXS', 24: 'IQ1_S', 25: 'IQ4_NL', 26: 'IQ3_S', 27: 'IQ3_M', 28: 'IQ2_S', 29: 'IQ2_M', 30: 'IQ4_XS', 31: 'IQ1_M', 32: 'BF16', 36: 'TQ1_0', 37: 'TQ2_0', 38: 'MXFP4' };
export const quantIn = (name) => (/(?:^|[-._])((?:IQ|TQ|Q)\d(?:_[0-9A-Z]+)*|BF16|F16|F32|MXFP4)(?=[-._]|$)/i.exec(String(name).replace(/\.gguf$/i, ''))?.[1] ?? '').toUpperCase();

// Walks through the header a megabyte at a time, so a 40 GB file costs no more than a small one.
class Header {
  constructor(h, size) { this.h = h; this.size = size; this.at = 0; this.from = 0; this.buf = Buffer.alloc(0); }
  async take(n) {
    if (n > 8 * MB || this.at + n > this.size) throw new Error('This model file is damaged.');
    if (this.at < this.from || this.at + n > this.from + this.buf.length) { const b = Buffer.alloc(Math.min(Math.max(n, MB), this.size - this.at)); const { bytesRead } = await this.h.read(b, 0, b.length, this.at); this.buf = b.subarray(0, bytesRead); this.from = this.at; if (bytesRead < n) throw new Error('This model file is damaged.'); }
    const s = this.at - this.from; this.at += n; return this.buf.subarray(s, s + n);
  }
  skip(n) { this.at += n; if (this.at > this.size) throw new Error('This model file is damaged.'); }
  async u32() { return (await this.take(4)).readUInt32LE(); }
  async u64() { return Number((await this.take(8)).readBigUInt64LE()); }
  async text(most = Infinity) { const n = await this.u64(); if (n > most) { this.skip(n); return ''; } return (await this.take(n)).toString('utf8'); }
  async value(type, keep) {
    if (type === TEXT) return keep ? this.text(4 * MB) : (this.skip(await this.u64()), null);
    if (type === LIST) {
      const of = await this.u32(), n = await this.u64(); if (n > 50_000_000) throw new Error('This model file is damaged.');
      if (FIXED[of] && (!keep || n > 4096)) { this.skip(n * FIXED[of]); return null; }
      const l = []; for (let i = 0; i < n; i++) { const v = await this.value(of, keep && n <= 4096); if (keep && n <= 4096) l.push(v); } return l;
    }
    const b = FIXED[type] && await this.take(FIXED[type]); if (!b) throw new Error('This model file is damaged.');
    switch (type) { case 0: case 7: return b[0]; case 1: return b.readInt8(); case 2: return b.readUInt16LE(); case 3: return b.readInt16LE(); case 4: return b.readUInt32LE(); case 5: return b.readInt32LE(); case 6: return b.readFloatLE(); case 10: return Number(b.readBigUInt64LE()); case 11: return Number(b.readBigInt64LE()); default: return b.readDoubleLE(); }
  }
}

const seen = new Map();
export async function read(file) {
  const st = await fs.stat(file), key = `${file}|${st.size}|${st.mtimeMs}`; if (seen.has(key)) return seen.get(key);
  const h = await fs.open(file, 'r');
  try {
    const r = new Header(h, st.size); if ((await r.take(4)).toString('latin1') !== 'GGUF') throw new Error('This isn’t a GGUF model file.');
    const version = await r.u32(); if (version < 2 || version > 3) throw new Error('This model file is in a form SI can’t read.');
    await r.u64(); const n = await r.u64(), kv = {}; if (n > 100_000) throw new Error('This model file is damaged.');
    for (let i = 0; i < n; i++) { const k = await r.text(65536), type = await r.u32(), v = await r.value(type, !k.startsWith('tokenizer.ggml.')); if (v !== null && !k.startsWith('tokenizer.ggml.')) kv[k] = v; }
    const out = facts(kv, { file, size: st.size }); seen.set(key, out); return out;
  } finally { await h.close(); }
}
// The same names are used inside GGUF files and in what Ollama says about a model.
export function facts(kv, { file = '', size = 0 } = {}) {
  const arch = String(kv['general.architecture'] ?? ''), a = (k) => kv[`${arch}.${k}`], num = (v) => (Array.isArray(v) ? v.reduce((x, y) => x + Number(y || 0), 0) / (v.length || 1) : Number(v) || 0);
  const template = String(kv['tokenizer.chat_template'] ?? ''), heads = num(a('attention.head_count')), wide = num(a('embedding_length'));
  return {
    file, size, arch, name: String(kv['general.name'] ?? '') || path.basename(file, '.gguf'), kind: String(kv['general.type'] ?? 'model'),
    params: Number(kv['general.parameter_count']) || 0, about: String(kv['general.size_label'] ?? ''), quant: quantIn(path.basename(file)) || KINDS[kv['general.file_type']] || '',
    context: num(a('context_length')), layers: num(a('block_count')), kvHeads: num(a('attention.head_count_kv')) || heads, keySize: num(a('attention.key_length')) || (heads ? wide / heads : 0), valueSize: num(a('attention.value_length')) || (heads ? wide / heads : 0),
    tools: /\btools\b/.test(template), thinks: /enable_thinking|<think>|reasoning_effort/.test(template), parts: Number(kv['split.count']) || 1,
  };
}

// ---- What this PC has
let gpus = null;
const ask = (file, args) => new Promise((done) => execFile(file, args, { windowsHide: true, timeout: 8000 }, (e, out, err) => done(e && !out ? '' : `${out}\n${err}`)));
export async function gpu(server, fresh = false) {
  if (!fresh && gpus && Date.now() - gpus.at < 3000) return gpus;
  let found = (await ask('nvidia-smi', ['--query-gpu=name,memory.total,memory.free', '--format=csv,noheader,nounits'])).split('\n').map((l) => l.split(',').map((x) => x.trim())).filter((l) => l.length === 3 && Number(l[1])).map(([name, total, free]) => ({ name, total: total * MB, free: free * MB }));
  if (!found.length && server) found = [...(await ask(server[0], [...server.slice(1), '--list-devices'])).matchAll(/^\s+\w+: (.+?) \((\d+) MiB, (\d+) MiB free\)/gm)].map((m) => ({ name: m[1], total: m[2] * MB, free: m[3] * MB }));
  return (gpus = { at: Date.now(), name: found.map((g) => g.name).join(' and '), total: found.reduce((n, g) => n + g.total, 0), free: found.reduce((n, g) => n + g.free, 0), ram: os.totalmem(), ramFree: os.freemem() });
}
// What a chat of a given length takes on top of the model itself.
export const room = (m, context, small = false) => (m.layers && m.kvHeads && m.keySize ? m.layers * m.kvHeads * (m.keySize + m.valueSize) * context * (small ? 34 / 32 : 2) : m.size * 0.2 * (context / 8192));
export const needs = (m, context, { small = false, eyes = 0 } = {}) => m.size + eyes + room(m, context, small) + 600 * MB;
export function fit(need, pc) {
  const card = pc.total * 0.92, all = card + Math.max(0, pc.ram * 0.75), state = pc.total && need <= card ? 'card' : need <= all ? 'some' : 'big';
  return { state, words: state === 'card' ? 'Fits your card' : state === 'some' ? (pc.total ? 'Fits with some memory, slower' : 'Fits in memory, slower') : 'Too big for this PC', need, now: need <= pc.free };
}
// The longest chat that fits on the card right now, up to 32 thousand tokens.
export function bestContext(m, pc, eyes = 0, most = 32768) {
  const top = Math.min(m.context || most, most);
  for (const c of [32768, 24576, 16384, 12288, 8192].filter((c) => c <= top)) for (const small of [false, true]) if (needs(m, c, { small, eyes }) <= pc.free - 300 * MB) return { context: c, small };
  return { context: Math.min(top, 8192), small: false };
}
