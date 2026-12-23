// Stands in for llama-server: takes the same words, needs its key, loads for a moment, and says back what it was sent.
import http from 'node:http';
import path from 'node:path';
const a = process.argv.slice(2), at = (k) => a[a.indexOf(k) + 1], file = path.basename(a.includes('-m') ? at('-m') : '');
if (a.includes('--help')) { console.log('-m, --model\n-c, --ctx-size\n--fit [on|off]\n--jinja\n--cache-ram N\n--no-webui\n--mmproj FILE'); process.exit(0); } if (a.includes('--list-devices')) { console.log('Available devices:'); process.exit(0); }
if (/broken/.test(file)) { console.error('ggml: failed to allocate CUDA0 buffer of size 99999'); process.exit(1); }
let ready = false; setTimeout(() => { ready = true; }, 150); const key = process.env.LLAMA_API_KEY, context = Number(at('-c')) || 4096;
http.createServer(async (q, r) => {
  const json = (d, c = 200) => r.writeHead(c, { 'Content-Type': 'application/json' }).end(JSON.stringify(d)); if (q.url === '/health') return json({ status: ready ? 'ok' : 'loading' }, ready ? 200 : 503); if (q.headers.authorization !== `Bearer ${key}`) return json({ error: { message: 'Invalid API Key' } }, 401); if (q.url === '/props') return json({ default_generation_settings: { n_ctx: context }, modalities: { vision: a.includes('--mmproj') } });
  let s = ''; for await (const d of q) s += d; const b = JSON.parse(s); r.writeHead(200, { 'Content-Type': 'text/event-stream' }); const say = (d) => r.write(`data: ${JSON.stringify(d)}\n\n`), last = b.messages.at(-1).content;
  if (/slowly/.test(last)) { let n = 0; const t = setInterval(() => say({ choices: [{ index: 0, delta: { content: `w${n++} ` } }] }), 20); r.on('close', () => { clearInterval(t); globalThis.hung = (globalThis.hung ?? 0) + 1; }); return; }
  const text = /hung/.test(last) ? String(globalThis.hung ?? 0) : JSON.stringify({ pid: process.pid, args: a, sent: { ...b, messages: undefined, tools: undefined } }); say({ choices: [{ index: 0, delta: { content: text } }] }); say({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }); say({ choices: [], usage: { prompt_tokens: 50, completion_tokens: 5 } }); r.end('data: [DONE]\n\n');
}).listen(Number(at('--port')), '127.0.0.1');
