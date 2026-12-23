// The agent as SI sees it: started with the same words, spoken to line by line.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { pretend, drive, folder, call, tidy, until, wait, HERE } from './kit.mjs';

after(tidy); const ask = (o) => o.type === 'control_request' && o.request.subtype === 'can_use_tool', done = (o) => o.type === 'result';

test('starts, answers, streams and ends the way claude.exe does', async () => {
  const s = await pretend(['Hello there, how can I help?']), a = drive(s, folder()); const init = await a.next((o) => o.type === 'control_response'); assert.equal(init.response.request_id, 'start'); assert.equal(init.response.subtype, 'success');
  const m = init.response.response.models; assert.equal(m[0].value, 'default'); assert.equal(m[0].resolvedModel, 'pretend-7b'); assert.ok(m.some((x) => x.value === 'other-3b' && x.displayName));
  a.send('hi'); const start = await a.next((o) => o.type === 'system' && o.subtype === 'init'); assert.equal(start.session_id, a.id); assert.equal(start.permissionMode, 'manual'); assert.ok(start.tools.includes('Edit'));
  const r = await a.next(done); assert.equal(r.subtype, 'success'); assert.equal(r.is_error, false); assert.equal(r.result, 'Hello there, how can I help?'); assert.ok(r.usage.input_tokens > 0 && r.usage.output_tokens > 0);
  const ev = a.out.filter((o) => o.type === 'stream_event').map((o) => o.event); assert.equal(ev[0].type, 'message_start'); assert.equal(ev.at(-1).type, 'message_stop'); assert.equal(ev.filter((e) => e.type === 'content_block_delta').map((e) => e.delta.text).join(''), r.result);
  const said = a.out.find((o) => o.type === 'assistant'); assert.equal(said.message.content[0].text, r.result); assert.equal(said.parent_tool_use_id, null); assert.ok(said.message.usage.input_tokens > 0); assert.equal(await a.end(), 0); await s.close();
});

test('asks before a change, and does exactly what was allowed', async () => {
  const dir = folder({ 'a.txt': 'one\n' }), file = path.join(dir, 'a.txt'), s = await pretend([call('Read', { file_path: file }), call('Edit', { file_path: file, old_string: 'one', new_string: 'two' }), 'I changed it.']), a = drive(s, dir); a.send('change it');
  const q = await a.next(ask); assert.equal(q.request.tool_name, 'Edit'); assert.equal(q.request.input.new_string, 'two'); assert.ok(q.request.tool_use_id); assert.equal(fs.readFileSync(file, 'utf8'), 'one\n'); a.answer(q, { behavior: 'allow', updatedInput: { ...q.request.input, new_string: 'three' } }); await a.next(done);
  assert.equal(fs.readFileSync(file, 'utf8'), 'three\n'); const use = a.out.filter((o) => o.type === 'assistant').flatMap((o) => o.message.content).filter((b) => b.type === 'tool_use'), res = a.out.filter((o) => o.type === 'user').flatMap((o) => o.message.content); assert.deepEqual(res.map((r) => r.tool_use_id), use.map((u) => u.id)); assert.ok(!a.out.filter(ask).some((o) => 'parent_tool_use_id' in o)); await a.end(); await s.close();
});

test('a no is passed on, and the same thing is not asked twice', async () => {
  const dir = folder(), w = call('Write', { file_path: path.join(dir, 'x.txt'), content: 'x' }), s = await pretend([w, w, 'All right, I left it.']), a = drive(s, dir); a.send('write it'); const q = await a.next(ask); a.answer(q, { behavior: 'deny', message: 'The user said no to this step. Ask what they would like instead.' }); const r = await a.next(done);
  assert.equal(a.out.filter(ask).length, 1); assert.ok(!fs.existsSync(path.join(dir, 'x.txt'))); assert.equal(r.permission_denials.length, 1); const res = a.out.filter((o) => o.type === 'user').flatMap((o) => o.message.content); assert.ok(res.every((x) => x.is_error)); assert.match(res[0].content, /said no/); await a.end(); await s.close();
});

test('questions come back with your answer', async () => {
  const s = await pretend([call('AskUserQuestion', { questions: [{ question: 'Which colour?', header: 'Colour', options: [{ label: 'Red' }, { label: 'Blue' }] }] }), (b) => b, 'Blue it is.'].filter((x) => typeof x !== 'function')), a = drive(s, folder()); a.send('pick'); const q = await a.next(ask); assert.equal(q.request.tool_name, 'AskUserQuestion'); assert.equal(q.request.input.questions[0].options[1].label, 'Blue');
  a.answer(q, { behavior: 'allow', updatedInput: { ...q.request.input, answers: { 'Which colour?': 'Blue' } } }); await a.next(done); assert.match(s.asked[1].messages.at(-1).content, /Which colour\?.*Blue/); await a.end(); await s.close();
});

test('stop ends the answer at once, and the chat goes on after it', async () => {
  const s = await pretend((b, n) => (n === 0 ? { text: 'word '.repeat(400), slow: 20 } : 'Still here.')), a = drive(s, folder()); a.send('talk'); await a.next((o) => o.event?.delta?.type === 'text_delta'); const t = Date.now(), r0 = await a.control({ subtype: 'interrupt' }); assert.equal(r0.response.subtype, 'success'); const r = await a.next(done); assert.ok(Date.now() - t < 2000); assert.equal(r.subtype, 'error_during_execution'); assert.equal(r.is_error, false); assert.equal(r.result, undefined);
  a.send('hello?'); assert.equal((await a.next(done)).result, 'Still here.'); await a.end(); await s.close();
});

test('stop also takes back a question and ends a running command', async () => {
  const dir = folder(), s = await pretend((b, n) => (n % 2 === 0 ? call('Bash', { command: 'sleep 30; echo late', description: 'Wait' }) : 'ok')), a = drive(s, dir); a.send('go'); const q = await a.next(ask); await a.control({ subtype: 'interrupt' }); const c = await a.next((o) => o.type === 'control_cancel_request'); assert.equal(c.request_id, q.request_id); await a.next(done);
  a.send('again'); await a.next(done); a.send('more'); const q2 = await a.next(ask); a.answer(q2, { behavior: 'allow', updatedInput: q2.request.input }); await wait(700); const t = Date.now(); await a.control({ subtype: 'interrupt' }); await a.next(done); assert.ok(Date.now() - t < 4000); await a.end(); await s.close();
});

test('the model and the mode can change in the middle of a chat', async () => {
  const dir = folder(), s = await pretend([call('Write', { file_path: path.join(dir, 'x.txt'), content: 'x' }), 'Made it.', 'From the other one.']), a = drive(s, dir); await a.control({ subtype: 'set_permission_mode', mode: 'acceptEdits' }); a.send('write'); await a.next(done); assert.equal(a.out.filter(ask).length, 0); assert.ok(fs.existsSync(path.join(dir, 'x.txt')));
  assert.equal((await a.control({ subtype: 'set_model', model: 'other-3b' })).response.subtype, 'success'); a.send('hi'); await a.next(done); assert.equal(s.asked.at(-1).model, 'other-3b'); assert.equal((await a.control({ subtype: 'set_model' })).response.subtype, 'success'); assert.equal((await a.control({ subtype: 'set_permission_mode', mode: 'bypassPermissions' })).response.subtype, 'error'); assert.equal((await a.control({ subtype: 'nonsense' })).response.subtype, 'error'); await a.end(); await s.close();
});

test('words sent while it works join the same piece of work', async () => {
  const dir = folder({ 'a.txt': 'hi' }), s = await pretend((b, n) => (n === 0 ? call('Read', { file_path: path.join(dir, 'a.txt') }, { wait: 500 }) : 'Both done.')), a = drive(s, dir); a.send('first'); await until(() => s.asked.length); a.send('second'); await a.next(done); assert.match(JSON.stringify(s.asked[1].messages.at(-1)), /second/); await wait(200); assert.equal(a.out.filter(done).length, 1); await a.end(); await s.close();
});

test('a chat is saved as SI reads it, and carries on where it was', async () => {
  const dir = folder({ 'a.txt': 'hi' }), s = await pretend([call('TodoWrite', { todos: [{ content: 'Read it', status: 'in_progress' }] }), call('Read', { file_path: path.join(dir, 'a.txt') }), call('TodoWrite', { todos: [{ content: 'Read it', status: 'completed' }] }), 'It says hi.', 'As I said, hi.']), a = drive(s, dir); a.send('read it'); await a.next(done); await a.end();
  const b = drive(s, dir, { id: a.id, data: a.data, resume: true }); b.send('what did it say?'); assert.equal((await b.next(done)).result, 'As I said, hi.'); const m = s.asked.at(-1).messages; assert.ok(m.some((x) => x.role === 'user' && x.content === 'read it')); assert.ok(m.some((x) => x.role === 'tool' && /1\thi/.test(x.content))); await b.end();
  const none = drive(s, dir, { id: randomUUID(), data: a.data, resume: true }); assert.equal(await none.over, 1); assert.match(none.err, /no saved chat/);
  if (fs.existsSync(path.join(HERE, '..', '..', 'sessions.mjs'))) { // SI's own reader, pointed at the data folder
    process.env.SI_CLAUDE_HOME = a.data; const { list, messages } = await import('../../sessions.mjs'), l = await list(); assert.equal(l.length, 1); assert.equal(l[0].id, a.id); assert.equal(l[0].title, 'read it'); assert.equal(l[0].folder, dir); assert.deepEqual(l[0].plan, [{ text: 'Read it', state: 'completed' }]); assert.ok(l[0].context > 0);
    const t = await messages(a.id); assert.deepEqual(t.items.map((x) => x.k), ['me', 'step', 'si', 'me', 'si']); assert.equal(t.items[1].state, 'done');
  } await s.close();
});

test('SI’s own chat code drives it', async (t) => {
  const chat = path.join(HERE, '..', '..', 'chat.mjs'); if (!fs.existsSync(chat)) return t.skip('SI isn’t beside this folder'); const dir = folder({ 'a.txt': 'one\n' }), file = path.join(dir, 'a.txt'), data = folder(), s = await pretend([{ text: 'Let me look.', calls: [{ name: 'Read', args: { file_path: file } }] }, call('Edit', { file_path: file, old_string: 'one', new_string: 'two' }), 'Changed one to two.']);
  const { Chats } = await import('../../chat.mjs'), said = [], c0 = new Chats((e, d) => said.push([e, d]), dir, { url: s.url, key: '', data }), c = c0.open({ folder: dir, model: 'server1:pretend-7b' }); c0.send(c, 'change one to two'); const card = await until(() => c.items.find((i) => i.k === 'ask' && i.state === 'waiting'), 15_000, 'the card'); assert.equal(card.text, 'Changing a.txt'); c0.answer(c, card.key, { yes: true }); await until(() => !c.working, 15_000, 'the end');
  assert.deepEqual(c.items.map((i) => i.k), ['me', 'si', 'step', 'step', 'ask', 'si']); assert.equal(c.items[1].text, 'Let me look.'); assert.equal(c.items[1].who, 'pretend 7b'); assert.ok(c.items.filter((i) => i.k === 'step').every((i) => i.state === 'done')); assert.equal(c.items.at(-1).text, 'Changed one to two.'); assert.ok(c.items.at(-1).spent > 0); assert.ok(c.context > 0); assert.equal(fs.readFileSync(file, 'utf8'), 'two\n');
  c0.set(c, { model: 'opus' }); assert.equal(c.model, 'server1:pretend-7b', 'a chat with a model on this PC never moves to Claude'); c0.end(); await until(() => !c.child, 8000, 'closing by itself'); await s.close();
});

test('wrong starts are refused in plain words', async () => {
  const s = await pretend(['x']), dir = folder(), a = drive(s, dir, { args: ['--permission-mode', 'nonsense'] }); assert.equal(await a.over, 1); assert.match(a.err, /permission mode/); const b = drive(s, dir, { data: path.join(folder(), 'OneDrive - Me', 'x') }); assert.equal(await b.over, 1); assert.match(b.err, /OneDrive/); await s.close();
  const c = drive({ url: 'http://127.0.0.1:9' }, dir); c.send('hi'); const r = await c.next(done, 20_000); assert.equal(r.is_error, true); assert.match(r.result, /isn’t running/); await c.end();
});
