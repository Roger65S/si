// What the tests share: a pretend model server that says what a test tells it to, made-up model files,
// throwaway folders, and a driver that talks to the agent the way SI does.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Agent } from '../loop.mjs';
import { Model } from '../model.mjs';
import { Store } from '../store.mjs';

export const HERE = path.dirname(fileURLToPath(import.meta.url)), AGENT = path.join(HERE, '..', 'agent.mjs'), WIN = process.platform === 'win32';
const root = path.join(process.env.SI_TEST_DIR || os.tmpdir(), 'si-local-tests'), made = [], open = new Set();
export const folder = (files = {}) => { const d = path.join(root, randomUUID().slice(0, 8)); fs.mkdirSync(d, { recursive: true }); made.push(d); for (const [n, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(d, n)), { recursive: true }); fs.writeFileSync(path.join(d, n), t); } return fs.realpathSync.native(d); };
export const tidy = () => { for (const s of open) { s.closeAllConnections(); s.close(); } open.clear(); for (const d of made.splice(0)) try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { } };
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export const until = async (f, ms = 15_000, what = 'it') => { const end = Date.now() + ms; for (; ;) { const v = await f(); if (v) return v; if (Date.now() > end) throw new Error(`Waited too long for ${what}`); await wait(20); } };
export const call = (name, args, more = {}) => ({ calls: [{ name, args }], ...more });

// `script` is a list of replies, or a function (question, number) that gives one. A reply is a string, or
// { text, think, calls: [{ name, args }], raw, finish, status, error, wait, drop, usage }.
export async function pretend(script, { context = 32_768, vision = false, count = (b) => Math.ceil(JSON.stringify([b.messages, b.tools ?? '']).length / 3.6), strict = false, noTools = false, own = false } = {}) {
  const asked = []; let n = 0; const s = http.createServer(async (req, res) => {
    const json = (d, code = 200) => res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(d)), at = server.context;
    if (req.url === '/props') return json({ default_generation_settings: { n_ctx: at }, modalities: { vision } }); if (req.url === '/v1/models') return json({ data: [{ id: 'pretend-7b', meta: { n_ctx_train: 131072 } }, { id: 'other-3b' }] }); if (req.url !== '/v1/chat/completions') return json({ error: { message: 'Not found' } }, 404);
    let t = ''; for await (const d of req) t += d; const body = JSON.parse(t); asked.push(body); const used = count(body); if (noTools && body.tools) return json({ error: { message: 'registry.example/pretend does not support tools' } }, 400); if (strict && used > at) return json({ error: { code: 400, message: 'the request exceeds the available context size, try increasing it', type: 'exceed_context_size_error', n_prompt_tokens: used, n_ctx: at } }, 400);
    let r = typeof script === 'function' ? await script(body, n++) : script[Math.min(n++, script.length - 1)]; if (typeof r === 'string') r = { text: r }; r ??= { text: 'Done.' }; if (r.status) return json({ error: { message: r.error ?? 'bad' } }, r.status);
    res.writeHead(200, { 'Content-Type': 'text/event-stream' }); const say = (d) => res.write(`data: ${JSON.stringify(d)}\n\n`), delta = (delta, finish_reason = null) => say({ choices: [{ index: 0, delta, finish_reason }] }); delta({ role: 'assistant', content: null });
    for (let i = 0; i < (r.think ?? '').length; i += 9) delta({ reasoning_content: r.think.slice(i, i + 9) }); const step = r.step ?? 7; for (let i = 0; i < (r.text ?? '').length && !res.destroyed; i += step) { delta({ content: r.text.slice(i, i + step) }); if (r.slow) await wait(r.slow); } if (r.wait) await wait(r.wait); if (res.destroyed) return; if (r.drop) return res.destroy();
    for (const [i, c] of (r.calls ?? []).entries()) { const a = typeof c.args === 'string' ? c.args : JSON.stringify(c.args ?? {}); delta({ tool_calls: [{ index: i, id: c.id ?? `x${i}`, type: 'function', function: { name: c.name, arguments: '' } }] }); for (let k = 0; k < a.length; k += 4000) delta({ tool_calls: [{ index: i, function: { arguments: a.slice(k, k + 4000) } }] }); }
    delta({}, r.finish ?? (r.calls?.length ? 'tool_calls' : 'stop')); if (r.usage !== false) say({ choices: [], usage: { prompt_tokens: used, completion_tokens: Math.ceil((r.text ?? '').length / 4) + 5 } }); res.end('data: [DONE]\n\n');
  }); await new Promise((d) => s.listen(0, '127.0.0.1', d)); open.add(s); const server = { url: `http://127.0.0.1:${s.address().port}`, asked, context, close: () => { open.delete(s); s.closeAllConnections(); return new Promise((d) => s.close(d)); } }; return server;
}

// A chat inside the test itself. `yes` answers questions: true, false, or a function (question).
export function chat(server, cwd, { mode = 'manual', yes = true, data, id, limits, append, resume = false, vision } = {}) {
  data ??= folder(); const out = [], asks = [], store = new Store({ data, cwd, id }), a = new Agent({ cwd, model: new Model({ url: server.url, id: 'pretend-7b', options: { vision } }), store, mode, limits, append, emit: (o) => out.push(o), ask: async (q) => { asks.push(q); const v = typeof yes === 'function' ? await yes(q) : yes; return v === true ? { allow: true, input: q.input } : v === false ? { allow: false, message: 'The user said no to this step.' } : v; } });
  if (resume && !a.resume()) throw new Error('nothing to resume'); const results = () => out.filter((o) => o.type === 'user' && !o.parent_tool_use_id).flatMap((o) => o.message.content).filter((b) => b.type === 'tool_result').map((b) => ({ text: typeof b.content === 'string' ? b.content : b.content.map((x) => x.text ?? '').join(''), bad: !!b.is_error }));
  return { agent: a, out, asks, data, store, results, say: async (t) => { await a.send(t); return out.findLast((o) => o.type === 'result'); }, lines: () => fs.readFileSync(store.file, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) };
}

// The agent as its own program, started and spoken to just as SI's chat.mjs does it.
export function drive(server, cwd, { mode = 'manual', id = randomUUID(), resume = false, data = folder(), model = '', args = [], env = {} } = {}) {
  const child = spawn(process.execPath, [AGENT, '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--permission-prompt-tool', 'stdio', '--permission-mode', mode, '--append-system-prompt', 'You are talking through SI.', ...(model ? ['--model', model] : []), ...(resume ? ['--resume', id] : ['--session-id', id]), '--data-dir', data, ...(server ? ['--server', server.url] : []), ...args], { cwd, windowsHide: true, env: { ...process.env, ...env } });
  const out = []; let rest = '', err = ''; child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8'); child.stderr.on('data', (d) => { err += d; }); child.stdout.on('data', (d) => { rest += d; const l = rest.split('\n'); rest = l.pop(); for (const x of l) out.push(JSON.parse(x)); });
  const write = (o) => child.stdin.write(JSON.stringify(o) + '\n'), over = new Promise((d) => child.on('close', d)); let seen = 0; write({ type: 'control_request', request_id: 'start', request: { subtype: 'initialize' } });
  return { child, id, data, out, over, write, get err() { return err; }, send: (t) => write({ type: 'user', message: { role: 'user', content: t } }), control: (request, request_id = randomUUID()) => { write({ type: 'control_request', request_id, request }); return until(() => out.find((o) => o.type === 'control_response' && o.response.request_id === request_id), 10_000, 'a reply'); }, answer: (o, response) => write({ type: 'control_response', response: { subtype: 'success', request_id: o.request_id, response } }),
    next: async (test, ms) => { const o = await until(() => { if (child.exitCode !== null && !out.slice(seen).some(test)) throw new Error(`The agent ended: ${err}`); const i = out.findIndex((x, k) => k >= seen && test(x)); if (i < 0) return null; seen = i + 1; return out[i]; }, ms, 'a message'); return o; }, end: async () => { child.stdin.end(); return over; } };
}

// A small made-up GGUF file: a real header, and nothing after it but filler.
export function gguf(file, kv = {}, filler = 1000) {
  const parts = [], u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); parts.push(b); }, u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); parts.push(b); }, str = (s) => { const b = Buffer.from(s); u64(b.length); parts.push(b); };
  const all = { 'general.architecture': 'llama', 'general.name': 'Pretend', 'general.file_type': 15, 'llama.context_length': 32768, 'llama.block_count': 4, 'llama.embedding_length': 512, 'llama.attention.head_count': 8, 'llama.attention.head_count_kv': 2, 'tokenizer.ggml.tokens': ['<s>', 'a', 'b'], 'tokenizer.chat_template': '{% if tools %}x{% endif %}', ...kv };
  parts.push(Buffer.from('GGUF')); u32(3); u64(0); u64(Object.keys(all).length); for (const [k, v] of Object.entries(all)) { str(k); if (typeof v === 'string') { u32(8); str(v); } else if (Array.isArray(v)) { u32(9); u32(8); u64(v.length); v.forEach(str); } else { u32(4); u32(v); } } parts.push(Buffer.alloc(filler, 7)); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, Buffer.concat(parts)); return file;
}
