// SI itself, on a made-up PC: what it shows, what it does, and who it listens to.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pretend } from './pretend.mjs';

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'si-test-')), port = 21_000 + (process.pid % 9000); let si, heard = [], line;
const ask = (p, headers = {}) => fetch(si.url + p, { headers: { Cookie: si.cookie, ...headers } }), get = async (p) => (await ask(p)).json(), post = async (p, b = {}, headers = {}) => { const r = await fetch(si.url + p, { method: 'POST', headers: { Origin: si.url, Cookie: si.cookie, ...headers }, body: JSON.stringify(b) }); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
const until = async (f, what) => { for (let i = 0; i < 200; i++) { const v = await f(); if (v) return v; await new Promise((r) => setTimeout(r, 100)); } throw new Error('Waited too long for ' + what); };
const raw = ({ headers, ...o }) => new Promise((done, fail) => { http.request({ host: '127.0.0.1', port, headers: { Cookie: si.cookie, ...headers }, ...o }, (r) => { r.resume(); done(r.statusCode); }).on('error', fail).end(); });

before(async () => {
  si = await pretend(folder, port); line = new AbortController();
  const r = await fetch(si.url + '/stream', { signal: line.signal, headers: { Cookie: si.cookie } }); // what an open window hears
  (async () => { let s = ''; for await (const d of r.body.pipeThrough(new TextDecoderStream())) { s += d; const l = s.split('\n\n'); s = l.pop(); for (const x of l) { const m = /^event: (.*)\ndata: (.*)$/s.exec(x); if (m) heard.push({ event: m[1], data: JSON.parse(m[2]) }); } } })().catch(() => { });
});
after(async () => { line.abort(); await si.close(); fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });

test('the map has the folders and files', async () => { const m = await get('/files'); assert.ok(['Bakery website', 'Garden planner', 'menu.html'].every((n) => m.names.includes(n))); });
test('saved Claude chats are listed, with the one that is working', async () => { const l = (await until(() => heard.findLast((x) => x.event === 'sessions'), 'the chats')).data; assert.equal(l.length, 5); assert.equal(l.find((s) => s.title === 'Watering plan for July').state, 'working'); });
test('a chat can be read back', async () => { const l = heard.findLast((x) => x.event === 'sessions').data, c = await get('/chat?id=' + l.find((s) => s.title === 'Autumn menu page').id); assert.match(JSON.stringify(c.items), /Rye with walnuts/); });
test('without Claude, SI says so and carries on', async () => { const d = (await until(() => heard.findLast((x) => x.event === 'signin'), 'the sign-in')).data; assert.deepEqual(d, { needed: true, found: false }); });
test('the models on this PC are found', async () => { const d = await get('/local'); assert.equal(d.models.length, 2); assert.ok(d.program); });
test('Hugging Face can be searched, with a word on what fits', async () => { const l = await get('/hub?q=maple&sort='); assert.equal((l.models ?? l).length, 1); assert.ok((l.models ?? l)[0].fit); });

test('a model on this PC writes a file, but only after a yes', async () => {
  const model = (await get('/local')).models.find((m) => /Birch/.test(m.name)).id, { id } = await post('/send', { text: 'Please make a note', model, mode: 'manual' }); assert.ok(id);
  const ask = (await until(() => heard.findLast((x) => x.event === 'item' && x.data.id === id && x.data.item.k === 'ask'), 'the question')).data.item, note = path.join(si.work, 'note.txt'); assert.ok(!fs.existsSync(note), 'nothing is written before the yes');
  assert.equal((await post('/answer', { id, key: ask.key, yes: true })).ok, true);
  await until(() => heard.findLast((x) => x.event === 'item' && x.data.id === id && /note is saved/.test(x.data.item.text ?? '') && x.data.item.live === false), 'the answer'); assert.equal(fs.readFileSync(note, 'utf8'), 'Buy flour');
});

test('another folder can be chosen, and a wrong one is turned down', async () => {
  for (const p of ['C:\\no\\such\\folder', '\\\\else\\where', 'Recipes', '']) assert.equal((await post('/folder', { path: p })).status, 400, p);
  const to = path.join(si.work, 'Recipes'); assert.deepEqual((await post('/folder', { path: `"${to}"` })).roots, [to]); assert.ok(!(await get('/files')).names.includes('menu.html')); assert.deepEqual(JSON.parse(fs.readFileSync(path.join(si.data, 'settings.json'), 'utf8')).roots, [to]);
});
test('someone else on this PC gets nothing without the key', async () => {
  for (const p of ['/', '/files', '/stream', '/app.js', '/?key=', '/?key=' + 'a'.repeat(64)]) for (const Cookie of ['', `si${port}=`, `si${port}=${'a'.repeat(64)}`, `other=${si.key}`]) assert.equal(await raw({ path: p, headers: { Cookie } }), 403, `${p} with ${Cookie}`);
  assert.equal((await post('/send', { text: 'hi' }, { Cookie: '' })).status, 403); assert.equal(await raw({ path: '/hello', headers: { Cookie: '' } }), 200);
  const r = await fetch(si.url + '/?key=' + si.key, { redirect: 'manual' }); assert.equal(r.status, 303); assert.equal(r.headers.get('location'), '/'); assert.match(r.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/); assert.match(si.key, /^[0-9a-f]{64}$/);
});
test('files on other computers are never opened', async () => { for (const p of ['//else/where.txt', '\\\\else\\where.txt']) for (const at of ['/preview', '/raw', '/image']) assert.equal((await ask(`${at}?path=${encodeURIComponent(p)}`)).status, 404, at + p); });
test('its own files are not served, only the page', async () => { for (const p of ['/server.mjs', '/..%2Fserver.mjs', '/local/agent.mjs', '/README.md']) assert.equal(await raw({ path: p }), 404, p); assert.equal(await raw({ path: '/' }), 200); });
test('websites can’t read it, press its buttons, or use another name for this PC', async () => {
  assert.equal(await raw({ path: '/files', headers: { 'Sec-Fetch-Site': 'cross-site' } }), 403); assert.equal(await raw({ path: '/files', headers: { Host: 'example.com' } }), 403);
  assert.equal((await post('/send', { text: 'hi' }, { Origin: 'https://example.com' })).status, 403); assert.equal(await raw({ path: '/send', method: 'POST' }), 403);
});
