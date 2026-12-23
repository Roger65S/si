// Stands in for llama-server: loads for a moment, then answers with a few set replies.
import http from 'node:http';
import path from 'node:path';

const a = process.argv.slice(2), at = (k) => a[a.indexOf(k) + 1];
if (a.includes('--help')) { console.log('-m, --model\n-c, --ctx-size\n--fit [on|off]\n--jinja\n--cache-ram N\n--no-webui\n--mmproj FILE'); process.exit(0); }
if (a.includes('--list-devices')) { console.log('Available devices:'); process.exit(0); }
const key = process.env.LLAMA_API_KEY, context = Number(at('-c')) || 4096; let ready = false; setTimeout(() => { ready = true; }, 200);

http.createServer(async (q, r) => {
  const json = (d, c = 200) => r.writeHead(c, { 'Content-Type': 'application/json' }).end(JSON.stringify(d));
  if (q.url === '/health') return json({ status: ready ? 'ok' : 'loading' }, ready ? 200 : 503);
  if (q.headers.authorization !== `Bearer ${key}`) return json({ error: { message: 'Invalid API Key' } }, 401);
  if (q.url === '/props') return json({ default_generation_settings: { n_ctx: context }, modalities: { vision: false } });
  let s = ''; for await (const d of q) s += d;
  const m = JSON.parse(s).messages.at(-1), last = typeof m.content === 'string' ? m.content : JSON.stringify(m.content);
  const say = (delta, finish_reason = null) => r.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
  r.writeHead(200, { 'Content-Type': 'text/event-stream' });
  if (m.role !== 'tool' && /make a note/i.test(last)) { say({ tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name: 'Write', arguments: JSON.stringify({ file_path: 'note.txt', content: 'Buy flour' }) } }] }); say({}, 'tool_calls'); }
  else { for (const w of (m.role !== 'tool' ? 'Hello from the model on this PC.' : /error|no to this/i.test(last) ? 'All right, I left it alone.' : 'Done. The note is saved.').match(/.{1,9}/g)) say({ content: w }); say({}, 'stop'); }
  r.end('data: [DONE]\n\n');
}).listen(Number(at('--port')), '127.0.0.1');
