// SI's chats. Each one is Claude Code itself (claude.exe) running without its own window:
// SI writes your messages to it and shows what comes back. Anything Claude Code would ask
// permission for is asked in SI, and nothing runs until you answer. A chat with a model on this
// PC works the same way, with SI's own agent (local/agent.mjs) in Claude Code's place.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { step, cut, work, outcome, model as called, LISTS, LOCAL, localName } from './words.mjs';

const REST = 10 * 60_000; // a quiet chat gives its memory back; the next message picks it up again
const MODES = ['manual', 'acceptEdits', 'auto', 'plan'], AGENT = fileURLToPath(new URL('./local/agent.mjs', import.meta.url));
const ABOUT = `You are talking through SI, an app on the user's PC that runs their own Claude Code. It shows a 3D map of their files, their Claude sessions and their databases beside this chat. Reply in plain, short sentences, without jargon. Give every command a short plain description, because SI shows those as your steps. When something takes three steps or more, keep a task list with short, plain names and keep it up to date: SI shows it to the user as a checklist. To reach the user's other Claude sessions, use ListAgents and SendMessage. Before heavy work, check the hardware-monitor tools if you have them.`;

const HERE = `You are talking through SI, an app on the user's own PC that shows their files and their chats. You run on this PC too. Reply in plain, short sentences, without jargon. Give every command a short plain description. When something takes three steps or more, keep a task list with short, plain names and keep it up to date.`;

export const CALL = '<si-call>The user said this aloud on a voice call and will hear your reply. Their words came from speech recognition, so read past small mistakes. Answer in one to three short spoken sentences, without lists, links, code or file paths unless they ask. If the work takes a while, say in one short sentence what you are about to do before you start.</si-call>';

// Claude Code from its own install, or the copy inside the Claude desktop app.
export function program() {
  if (process.env.SI_CLAUDE) return fs.existsSync(process.env.SI_CLAUDE) ? process.env.SI_CLAUDE : null;
  const own = path.join(os.homedir(), '.local', 'bin', 'claude.exe'); if (fs.existsSync(own)) return own;
  const local = process.env.LOCALAPPDATA ?? '', roaming = process.env.APPDATA ?? '', dirs = (d) => { try { return fs.readdirSync(d).map((n) => path.join(d, n)); } catch { return []; } };
  const homes = [local, ...dirs(path.join(local, 'Packages')).filter((d) => /[\\/]Claude_/i.test(d)).map((d) => path.join(d, 'LocalCache', 'Local'))];
  const versions = [...homes.flatMap((d) => dirs(path.join(d, 'Claude-Data'))), path.join(roaming, 'Claude'), ...homes.map((d) => path.join(d, '..', 'Roaming', 'Claude'))].flatMap((d) => dirs(path.join(d, 'claude-code')));
  const found = versions.flatMap((v) => [v, ...dirs(v)].map((d) => path.join(d, 'claude.exe')).filter((f) => fs.existsSync(f)).map((file) => ({ file, n: path.basename(v).split('.').map(Number) })));
  return found.sort((a, b) => b.n[0] - a.n[0] || b.n[1] - a.n[1] || b.n[2] - a.n[2])[0]?.file ?? null;
}
// Settings of a Claude session that happened to start SI must not leak into SI's own chats. Your own, such as an API key, stay.
export const env = () => (process.env.SI_KEEP_ENV || !process.env.CLAUDECODE ? process.env : Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|ANTHROPIC)/i.test(k))));

export const signedIn = () => new Promise((done) => {
  const exe = program(); if (!exe) return done({ found: false, ok: false });
  execFile(exe, ['auth', 'status'], { env: env(), windowsHide: true, timeout: 20_000 }, (_, out) => { try { done({ found: true, ok: !!JSON.parse(out).loggedIn }); } catch { done({ found: true, ok: false }); } });
});
// SI has no sign-in of its own and never sees yours. This opens Claude Code in its own window, where you sign in the way you like.
export function openClaude() { const exe = program(); if (exe) spawn('cmd.exe', ['/d', '/s', '/c', `"start "Claude Code" /d "${os.homedir()}" "${exe}""`], { env: env(), windowsVerbatimArguments: true, detached: true, windowsHide: true, stdio: 'ignore' }).unref(); return !!exe; }

// Carries your words to a session that is open in Claude. A small helper does the sending; SI puts
// the address and your exact words in itself, and the helper is not kept as a chat.
// Gives back what went wrong, or nothing.
export function pass(to, text) {
  return new Promise((done) => {
    const exe = program(); if (!exe) return done('Claude Code isn’t on this PC. Install the Claude desktop app first.');
    const child = spawn(exe, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--no-session-persistence', '--strict-mcp-config', '--setting-sources', '', '--settings', JSON.stringify({ permissions: { ask: ['SendMessage'] } }), '--tools', 'SendMessage', '--name', 'SI', '--permission-prompt-tool', 'stdio', '--permission-mode', 'manual', '--model', 'haiku'], { cwd: os.homedir(), env: env(), windowsHide: true });
    let rest = '', sent = null, arrived = false, over = false; const write = (o) => { try { child.stdin.write(JSON.stringify(o) + '\n'); } catch { } };
    const end = (why) => { if (over) return; over = true; clearTimeout(late); try { child.stdin.end(); } catch { } setTimeout(() => { if (child.exitCode === null) child.kill(); }, 3000).unref(); done(why); }, late = setTimeout(() => { child.kill(); end('Your message wasn’t sent: Claude took too long. Try again.'); }, 90_000);
    child.stdin.on('error', () => { }); child.on('error', () => end('Your message wasn’t sent: Claude Code didn’t start.')); child.on('close', () => end(arrived ? '' : 'Your message wasn’t sent: Claude stopped too early. Try again.')); child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => { rest += d; const all = rest.split('\n'); rest = all.pop(); for (const l of all) { let o; try { o = JSON.parse(l); } catch { continue; }
      if (o.type === 'control_request') { const r = o.request ?? {}, yes = r.subtype === 'can_use_tool' && r.tool_name === 'SendMessage' && !sent; if (yes) sent = r.tool_use_id ?? true; write({ type: 'control_response', response: { subtype: 'success', request_id: o.request_id, response: yes ? { behavior: 'allow', updatedInput: { ...r.input, to, message: text } } : { behavior: 'deny', message: 'Only one message to that session is allowed.' } } }); }
      if (o.type === 'user' && sent) for (const c of Array.isArray(o.message?.content) ? o.message.content : []) if (c.type === 'tool_result' && !c.is_error && /"success"\s*:\s*true/.test(typeof c.content === 'string' ? c.content : (c.content ?? []).map((x) => x.text ?? '').join(''))) arrived = true;
      if (o.type === 'result') end(arrived ? '' : /not logged in|\/login/i.test(o.result ?? '') ? 'Sign in to Claude first.' : 'Your message wasn’t sent. That chat may have just closed, so try again.'); } });
    write({ type: 'user', message: { role: 'user', content: `Use SendMessage once to send my message to my other Claude session. Its address is “${to}”. The message is “${cut(text, 200)}”. Then say in one short sentence whether it was sent.` } });
  });
}

export class Chats {
  // `local` is where models on this PC answer: { url, key, data }.
  constructor(say, home, local = null) { this.say = say; this.home = home; this.local = local; this.all = new Map(); this.models = null; }

  // The models you can pick from. Asking for the list sends no message, so it uses none of your plan.
  learn() {
    const exe = program(); if (!exe || this.models) return; const child = spawn(exe, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--no-session-persistence'], { cwd: this.home, env: env(), windowsHide: true }); let s = '';
    const end = setTimeout(() => child.kill(), 20_000); child.on('error', () => { }); child.on('close', () => clearTimeout(end)); child.stdin.on('error', () => { }); child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => { s += d; const all = s.split('\n'); s = all.pop(); for (const l of all) { try { const o = JSON.parse(l); if (o.type === 'control_response') { this.#models(o.response?.response); child.stdin.end(); child.kill(); } } catch { } } });
    child.stdin.write(JSON.stringify({ type: 'control_request', request_id: 'start', request: { subtype: 'initialize' } }) + '\n');
  }
  #models(r) { if (!r?.models) return; this.models = r.models.map((m) => { const usual = m.value === 'default', [a, b] = String(m.description ?? '').split('·').map((x) => x.trim()); return { value: usual ? '' : m.value, name: usual ? called(m.resolvedModel) || a : m.displayName, about: (usual ? b : a) ?? '', old: !!m.overflow, id: m.resolvedModel ?? '' }; }); this.say('models', this.models); }

  // `past` is what a saved session already said, so it carries on in place.
  open({ id, title = '', folder, past = [], before = 0, model = '', mode = 'manual' }) {
    let c = this.all.get(id);
    if (!c) { c = { id: id ?? randomUUID(), title, folder: folder || this.home, items: past, before, saved: !!id, model, mode, working: false, asks: new Map(), at: 0, child: null }; this.all.set(c.id, c); }
    return c;
  }
  show(c) { return { own: true, id: c.id, title: c.title, folder: c.folder, items: c.items, before: c.before, working: c.working, model: c.model, mode: c.mode, context: c.context ?? 0, doing: c.doing ?? '' }; }
  mine() { return new Map([...this.all.values()].filter((c) => c.child || c.at).map((c) => [c.id, { title: c.title, working: c.working, asking: c.asks.size > 0, at: c.at }])); }

  #state(c) { this.say('chat', { id: c.id, title: c.title, working: c.working, model: c.model, mode: c.mode, context: c.context ?? 0, doing: c.doing ?? '' }); }
  #put(c, item) { item.n = c.items.length; c.items.push(item); this.say('item', { id: c.id, item }); return item; }
  #who(c) { return LOCAL.test(c.model) ? { who: localName(c.model) } : {}; }
  #change(c, item) { this.say('item', { id: c.id, item }); }
  #write(c, o) { try { c.child?.stdin.write(JSON.stringify(o) + '\n'); } catch { } }

  #start(c) {
    const here = LOCAL.test(c.model) && this.local, exe = here ? process.execPath : program(); if (!exe) throw new Error('Claude Code isn’t on this PC. Install the Claude desktop app first.');
    if (!fs.existsSync(c.folder)) throw new Error(`This session worked in ${c.folder}, which isn’t there any more.`);
    const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--permission-prompt-tool', 'stdio', '--permission-mode', c.mode, '--append-system-prompt', here ? HERE : ABOUT, ...(c.model ? ['--model', c.model] : []), ...(c.saved ? ['--resume', c.id] : ['--session-id', c.id])];
    const child = here ? spawn(exe, [AGENT, ...args, '--server', here.url, '--data-dir', here.data], { cwd: c.folder, env: { ...env(), SI_LOCAL_KEY: here.key }, windowsHide: true }) : spawn(exe, args, { cwd: c.folder, env: env(), windowsHide: true }); let rest = '', oops = '';
    c.child = child; c.live = new Map();
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8'); child.stdin.on('error', () => { });
    child.stdout.on('data', (d) => { rest += d; const all = rest.split('\n'); rest = all.pop(); for (const l of all) { let o; try { o = JSON.parse(l); } catch { continue; } this.#hear(c, o); } });
    child.stderr.on('data', (d) => { oops = (oops + d).slice(-600); });
    child.on('error', (e) => { oops = e.message; });
    child.on('close', (code) => {
      if (c.child !== child) return;
      c.child = null; c.doing = ''; for (const a of [...c.asks.keys()]) this.#settle(c, a, 'stopped');
      if (c.working) { c.working = false; this.#put(c, { k: 'note', bad: true, text: `${here ? 'The model' : 'Claude'} stopped before finishing.${oops ? ' ' + cut(oops, 300) : ''}`, at: Date.now() }); }
      this.#state(c);
    });
    this.#write(c, { type: 'control_request', request_id: 'start', request: { subtype: 'initialize' } });
  }

  // `call`: said aloud on a call, so the answer should be good to listen to.
  send(c, text, call = false, pics = []) {
    if (!c.child) this.#start(c);
    clearTimeout(c.rest); c.at = Date.now(); c.title ||= cut(text, 60);
    this.#put(c, { k: 'me', text, at: c.at, ...(pics.length ? { pics: pics.map((p) => ({ u: `data:${p.type};base64,${p.data}`, name: 'Your picture' })) } : {}) });
    c.working = true; this.#state(c);
    this.#write(c, { type: 'user', message: { role: 'user', content: pics.length ? [...pics.map((p) => ({ type: 'image', source: { type: 'base64', media_type: p.type, data: p.data } })), ...(text ? [{ type: 'text', text }] : [])] : call ? `${text}\n\n${CALL}` : text } });
  }
  stop(c) { this.#write(c, { type: 'control_request', request_id: randomUUID(), request: { subtype: 'interrupt' } }); }
  // A chat stays with Claude, or with the models on this PC: each side keeps its own saved chats.
  set(c, { model, mode }) {
    if (typeof model === 'string' && (LOCAL.test(model) === LOCAL.test(c.model) || !(c.saved || c.items.length))) { c.model = model; if (c.child) this.#write(c, { type: 'control_request', request_id: randomUUID(), request: { subtype: 'set_model', model: model || undefined } }); }
    if (MODES.includes(mode)) { c.mode = mode; if (c.child) this.#write(c, { type: 'control_request', request_id: randomUUID(), request: { subtype: 'set_permission_mode', mode } }); }
    this.#state(c);
  }
  // Your answer to one question: yes, no, or what you picked.
  answer(c, key, { yes, answers, words }) {
    const a = c.asks.get(key); if (!a) return false;
    const response = yes || answers ? { behavior: 'allow', updatedInput: answers ? { ...a.input, answers } : a.input } : { behavior: 'deny', message: words ? `The user said no: ${words}` : 'The user said no to this step. Ask what they would like instead.' };
    this.#write(c, { type: 'control_response', response: { subtype: 'success', request_id: key, response } });
    this.#settle(c, key, answers ? 'answered' : yes ? 'yes' : 'no', answers); return true;
  }
  #settle(c, key, state, answers) { const a = c.asks.get(key); if (!a) return; c.asks.delete(key); a.item.state = state; if (answers) a.item.answers = answers; this.#change(c, a.item); this.#state(c); }

  #hear(c, o) {
    if (o.parent_tool_use_id) return; // a helper's own steps; the session list shows those
    if (o.type === 'control_response' && o.response?.request_id === 'start') return LOCAL.test(c.model) ? undefined : this.#models(o.response.response);
    if (o.type === 'control_request') return this.#ask(c, o);
    if (o.type === 'control_cancel_request') return this.#settle(c, o.request_id, 'stopped');
    if (o.type === 'system' && o.subtype === 'init') { c.saved = true; return; }
    if (o.type === 'system' && o.subtype === 'compact_boundary') { this.#put(c, { k: 'note', text: `${LOCAL.test(c.model) ? 'The model' : 'Claude'} summed up everything before this to keep going.`, at: Date.now() }); return; }
    if (o.type === 'system' && o.subtype === 'status' && LOCAL.test(c.model)) { c.doing = { loading: 'Getting the model ready', compacting: 'Summing up the chat so far' }[o.status] ?? ''; const m = o.permissionMode === 'default' ? 'manual' : o.permissionMode; if (MODES.includes(m)) c.mode = m; return this.#state(c); }
    if (o.type === 'stream_event') {
      const e = o.event;
      if (e.type === 'message_start') c.live.clear();
      if (e.type === 'content_block_start' && e.content_block.type === 'text') c.live.set(e.index, this.#put(c, { k: 'si', text: '', live: true, at: Date.now(), ...this.#who(c) }));
      if (e.type === 'content_block_delta' && e.delta.type === 'text_delta') { const item = c.live.get(e.index); if (item) { item.text += e.delta.text; this.say('more', { id: c.id, n: item.n, text: e.delta.text }); } }
      if (e.type === 'content_block_stop') { const item = c.live.get(e.index); if (item) { item.live = false; this.#change(c, item); } }
      return;
    }
    if (o.type === 'assistant') {
      const m = o.message ?? {}, u = m.usage ?? {}, n = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0); if (n) c.context = n;
      for (const b of m.content ?? []) {
        if (b.type === 'text' && b.text.trim() && ![...c.live.values()].some((i) => i.text === b.text)) this.#put(c, { k: 'si', text: b.text, at: Date.now(), ...this.#who(c) });
        if (b.type === 'tool_use' && !LISTS.test(b.name)) this.#put(c, { ...work(b, c.folder), state: 'running', at: Date.now() });
      }
    }
    if (o.type === 'user' && Array.isArray(o.message?.content)) for (const r of o.message.content) if (r.type === 'tool_result') { const item = c.items.findLast((i) => i.id === r.tool_use_id); if (item) { const { state, out, pictures } = outcome(r); Object.assign(item, { state, out, end: Date.now() }); if (pictures) item.pics = Array.from({ length: pictures }, (_, n) => ({ u: `/seen?id=${c.id}&tool=${r.tool_use_id}&i=${n}`, name: '' })); this.#change(c, item); } }
    if (o.type === 'result') {
      c.working = false; c.doing = ''; c.at = Date.now(); const u = o.usage, last = c.items.findLast((i) => i.k === 'si'); if (u && last) { last.spent = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.output_tokens ?? 0); this.#change(c, last); }
      if (/not logged in|\/login/i.test(o.result ?? '')) this.say('signin', { needed: true });
      else if (o.is_error && o.result && c.items.at(-1)?.text !== o.result) this.#put(c, { k: 'note', bad: true, text: cut(o.result, 400), at: Date.now() });
      for (const i of c.items) if (i.k === 'step' && i.state === 'running') { i.state = 'stopped'; this.#change(c, i); }
      this.#state(c); c.rest = setTimeout(() => this.close(c), REST); c.rest.unref?.();
    }
  }
  #ask(c, o) {
    const r = o.request ?? {};
    if (r.subtype !== 'can_use_tool') return this.#write(c, { type: 'control_response', response: { subtype: 'error', request_id: o.request_id, error: 'SI does not support this.' } });
    const input = r.input ?? {}, questions = r.tool_name === 'AskUserQuestion' ? input.questions : null;
    const full = input.command ?? input.plan ?? (input.old_string != null ? `Replace:\n${input.old_string}\n\nWith:\n${input.new_string}` : input.content) ?? Object.entries(input).map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`).join('\n');
    const item = this.#put(c, { k: 'ask', key: o.request_id, tool: r.tool_name, text: step(r.tool_name, input), where: input.file_path ?? input.notebook_path ?? '', full: String(full).slice(0, 12000), questions, why: cut(r.decision_reason, 200), plan: r.tool_name === 'ExitPlanMode', state: 'waiting', at: Date.now() });
    c.asks.set(o.request_id, { item, input }); this.#state(c);
  }
  close(c) { const child = c.child; if (!child) return; try { child.stdin.end(); } catch { } setTimeout(() => { if (child.exitCode === null) child.kill(); }, 4000).unref(); }
  // SI's own agent is told to stop and ends by itself, so a command it runs isn't left behind.
  end() { for (const c of this.all.values()) { clearTimeout(c.rest); if (!c.child) continue; if (LOCAL.test(c.model)) { this.stop(c); try { c.child.stdin.end(); } catch { } } else c.child.kill(); } }
}
