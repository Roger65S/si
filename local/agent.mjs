#!/usr/bin/env node
// An agent that runs on a model on your own PC. It speaks the same language as
//   claude -p --input-format stream-json --output-format stream-json
// so SI, or anything else made for Claude Code, can start it in the same way. Started without that, it
// talks to you in the terminal.
//   node agent.mjs [folder]                 talk in the terminal
//   node agent.mjs -p "do something"        one answer, then done
//   node agent.mjs --list                   the models you can pick from
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { Agent } from './loop.mjs';
import { Model } from './model.mjs';
import { Store, HOME, isId } from './store.mjs';
import { mode as asMode } from './rules.mjs';
import { Engine } from './engine.mjs';

const ALONE = new Set(['print', 'verbose', 'include-partial-messages', 'no-session-persistence', 'list', 'help', 'continue', 'strict-mcp-config', 'fork-session', 'dangerously-skip-permissions', 'replay-user-messages']), SHORT = { p: 'print', c: 'continue', r: 'resume', h: 'help' };
export function options(argv) {
  const o = { rest: [] }; for (let i = 0; i < argv.length; i++) { const a = argv[i], m = /^--([\w-]+)(?:=([\s\S]*))?$/.exec(a) ?? (/^-[pcrh]$/.test(a) ? [a, SHORT[a[1]]] : null); if (!m) { o.rest.push(a); continue; } const k = m[1]; if (ALONE.has(k)) o[k] = true; else o[k] = m[2] ?? (argv[i + 1] !== undefined ? argv[++i] : ''); } return o;
}
const HELP = `Runs an agent on a model on your own PC.

  node agent.mjs [folder]          talk in the terminal, working in that folder
  node agent.mjs -p "words"        one answer, then done
  node agent.mjs --list            show the models you can pick from

  --model NAME                     which model
  --server ADDRESS                 use a server that is already running, such as http://127.0.0.1:8080
  --data-dir FOLDER                where chats and notes are kept (usual: ~/.si/local)
  --models-dir FOLDER              look for model files here too
  --permission-mode MODE           manual, acceptEdits, auto or plan
  --resume ID                      carry on with an earlier chat
  --context NUMBER                 most room to use for a chat
  --temperature, --top-p           how freely it writes

A key for the server goes in the SI_LOCAL_KEY setting of your terminal, never in the command.`;

async function door(o, say = () => { }) { // the server to talk to: the one given, or SI's own engine started here
  const url = o.server || process.env.SI_LOCAL_SERVER; if (url) return { url, key: process.env.SI_LOCAL_KEY ?? '', engine: null };
  const engine = new Engine({ data: o['data-dir'] || HOME, say, ...(o.llama ? { exe: o.llama } : {}) }); if (o['models-dir']) engine.saved.folders = [...new Set([...engine.saved.folders, path.resolve(o['models-dir'])])]; return { ...await engine.serve(), engine };
}
const number = (v) => (v !== undefined && Number.isFinite(Number(v)) && v !== '' ? Number(v) : undefined);

async function main() {
  const o = options(process.argv.slice(2)); if (o.help) return console.log(HELP); const stream = o['input-format'] === 'stream-json'; if (stream && o['output-format'] !== 'stream-json') throw new Error('Use --output-format stream-json together with --input-format stream-json.');
  const cwd = stream || o.print || !o.rest[0] ? process.cwd() : path.resolve(o.rest[0]); if (!fs.existsSync(cwd)) throw new Error(`The folder ${cwd} doesn’t exist.`); const data = o['data-dir'] || HOME, mode = asMode(o['permission-mode'] || 'manual'); if (!mode) throw new Error('The permission mode must be manual, acceptEdits, auto or plan.');
  const talk = stream ? new Pipe() : new Terminal(!!o.print), d = await door(o, (e, x) => talk.loading?.(x)), end = async (code = 0) => { agent?.close(); await d.engine?.close(); process.exit(code); }; let agent = null;
  const settings = { temperature: number(o.temperature), topP: number(o['top-p']), repeat: number(o['repeat-penalty']), answer: number(o['max-answer']), context: number(o.context) }, model = (id) => new Model({ url: d.url, key: d.key, id: id ?? '', options: settings }), usual = async () => (await new Model({ url: d.url, key: d.key }).list().catch(() => [])).toSorted((a, b) => !!b.loaded - !!a.loaded)[0]?.id ?? '';
  if (o.list) { for (const m of await model().list()) console.log(`${m.id}${m.size ? `   ${(m.size / 1024 ** 3).toFixed(1)} GB` : ''}`); return end(); }
  if (o.resume !== undefined && !isId(o.resume)) throw new Error('Give the number of the chat to resume.'); if (o['session-id'] !== undefined && !isId(o['session-id'])) throw new Error('A chat number must be a UUID.');
  const make = (id, back) => { const store = new Store({ data, cwd, id, keep: !o['no-session-persistence'] }), a = new Agent({ cwd, model: model(o.model && o.model !== 'default' ? o.model : ''), store, mode, append: o['append-system-prompt'] ?? '', partial: !stream || !!o['include-partial-messages'], limits: { ...(number(o['max-turns']) ? { steps: number(o['max-turns']) } : {}), ...(number(o.context) ? { context: number(o.context) } : {}) }, emit: (x) => talk.out(x), ask: (q) => talk.ask(q) }); if (back) { if (!a.resume()) throw new Error(`There is no saved chat with the number ${id}.`); } else if (store.find()) a.resume(); return a; };
  agent = make(o.resume ?? o['session-id'] ?? randomUUID(), !!o.resume); if (!agent.model.id && agent.was) agent.model.id = agent.was;
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => (s === 'SIGINT' && talk.stop?.(agent) ? null : end(0))); process.on('exit', () => { for (const r of d.engine?.running?.values() ?? []) try { r.child.kill(); } catch { } });
  await talk.run({ agent, make, model, usual, first: o.rest.join(' '), end, door: d, swap: (a) => { agent = a; } });
}

// ---- The way SI talks to it: one JSON object on each line, both ways
class Pipe {
  constructor() { this.waiting = new Map(); process.stdout.on('error', () => process.exit(0)); }
  out(o) { process.stdout.write(JSON.stringify(o) + '\n'); }
  ask({ name, input, id, why, signal }) {
    return new Promise((done) => {
      const request_id = randomUUID(), stop = () => { if (!this.waiting.delete(request_id)) return; this.out({ type: 'control_cancel_request', request_id }); done({ allow: false, message: 'Stopped.' }); };
      this.waiting.set(request_id, (r) => { signal?.removeEventListener('abort', stop); this.waiting.delete(request_id); done(r); }); if (this.closed) return stop(); signal?.addEventListener('abort', stop, { once: true });
      this.out({ type: 'control_request', request_id, request: { subtype: 'can_use_tool', tool_name: name, input, tool_use_id: id, permission_suggestions: [], ...(why ? { decision_reason: why } : {}) } });
    });
  }
  async run({ agent, model, usual, end, door }) {
    const reply = (request_id, response) => this.out({ type: 'control_response', response: { subtype: 'success', request_id, response } }), wrong = (request_id, error) => this.out({ type: 'control_response', response: { subtype: 'error', request_id, error } }), pick = async () => { if (!agent.model.id) agent.model.id = await usual(); };
    let rest = Promise.resolve(); const line = (l) => { let o; try { o = JSON.parse(l); } catch { return; } if (o.type === 'user') rest = rest.then(async () => { await pick(); agent.send(o.message?.content ?? '')?.catch((e) => this.out({ type: 'result', subtype: 'error_during_execution', is_error: true, result: e.message, session_id: agent.id, uuid: randomUUID() })); }); else if (o.type === 'control_request') this.#control(o, { agent, model, reply, wrong, usual, set: (f) => { rest = rest.then(f); } }); else if (o.type === 'control_response') { const r = o.response ?? {}, w = this.waiting.get(r.request_id), a = r.response ?? {}; if (w) w(r.subtype === 'success' && a.behavior === 'allow' ? { allow: true, input: a.updatedInput } : { allow: false, message: String(a.message ?? r.error ?? '') }); } };
    process.stdin.setEncoding('utf8'); let s = ''; process.stdin.on('data', (d) => { s += d; const l = s.split('\n'); s = l.pop(); for (const x of l) if (x.trim()) line(x); });
    await new Promise((d) => { process.stdin.on('end', d); process.stdin.on('close', d); process.stdin.on('error', d); }); if (s.trim()) line(s); this.closed = true; await rest; for (const w of [...this.waiting.values()]) w({ allow: false, message: 'Nobody is here to answer.' }); while (agent.busy) await agent.busy; await new Promise((d) => process.stdout.write('', d)); await end(0);
  }
  async #control({ request_id: id, request: r = {} }, { agent, model, reply, wrong, usual, set }) {
    if (r.subtype === 'initialize') {
      if (typeof r.appendSystemPrompt === 'string') agent.append = r.appendSystemPrompt; const l = await agent.model.list().catch(() => []), first = agent.model.id || (await usual()), named = (m) => m.name ?? String(m.id).split(/[\\/:]/).pop(), about = (m) => [m.size ? `${(m.size / 1024 ** 3).toFixed(1)} GB` : '', m.owned_by && m.context !== undefined ? m.owned_by : ''].filter(Boolean).join(', ') || 'Runs on your own PC', d = l.find((m) => m.id === first) ?? l[0];
      return reply(id, { commands: [{ name: 'compact', description: 'Sum up the chat so far', argumentHint: '' }], agents: [{ name: 'general-purpose', description: 'A helper for one job' }], output_style: 'default', available_output_styles: ['default'], account: {}, pid: process.pid, models: [...(d ? [{ value: 'default', resolvedModel: d.id, displayName: 'Usual', description: `${named(d)} · ${about(d)}` }] : []), ...l.map((m) => ({ value: m.id, resolvedModel: m.id, displayName: named(m), description: about(m) }))] }); // SI splits the first description at the dot
    }
    if (r.subtype === 'interrupt') { reply(id, {}); return agent.interrupt(); }
    if (r.subtype === 'set_permission_mode') { const m = asMode(r.mode); if (!m) return wrong(id, 'The permission mode must be manual, acceptEdits, auto or plan.'); agent.setMode(m); return reply(id, { mode: r.mode }); }
    if (r.subtype === 'set_model') return set(async () => { const want = r.model && r.model !== 'default' ? r.model : await usual(); agent.setModel(model(want)); reply(id, {}); });
    wrong(id, `SI’s local agent doesn’t know “${String(r.subtype).slice(0, 60)}”.`);
  }
}

// ---- The way a person talks to it
const C = process.stdout.isTTY && !process.env.NO_COLOR ? { dim: (s) => `\x1b[2m${s}\x1b[0m`, bold: (s) => `\x1b[1m${s}\x1b[0m`, red: (s) => `\x1b[31m${s}\x1b[0m` } : { dim: (s) => s, bold: (s) => s, red: (s) => s };
const clean = (s) => String(s).replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069]/g, ''); // nothing a file says can take over the terminal
const base = (f) => path.basename(String(f ?? '')) || 'a file', STEP = { Read: (i) => `Reading ${base(i.file_path)}`, Write: (i) => `Writing ${base(i.file_path)}`, Edit: (i) => `Changing ${base(i.file_path)}`, Glob: (i) => `Looking for files like ${i.pattern}`, Grep: (i) => `Searching for “${i.pattern}”`, Bash: (i) => i.description || `Running ${i.command}`, PowerShell: (i) => i.description || `Running ${i.command}`, WebFetch: (i) => `Reading ${i.url}`, Agent: (i) => `Asking a helper: ${i.description}`, AskUserQuestion: () => 'Asking you something', ExitPlanMode: () => 'Showing you a plan', Memory: (i) => (i.action === 'save' ? `Remembering ${i.name}` : 'Checking its notes'), TaskStop: () => 'Stopping a command' };
class Terminal {
  constructor(once) { this.once = once; this.failed = false; }
  loading(x) { if (x?.state === 'loading') process.stderr.write(C.dim(`Loading ${x.name}…\n`)); if (x?.state === 'failed') process.stderr.write(C.red(x.why + '\n')); }
  stop(agent) { if (!agent.busy) return false; agent.interrupt(); return true; }
  out(o) {
    if (this.once) { if (o.type === 'result') { if (o.is_error) { console.error(o.result); this.failed = true; } else console.log(o.result ?? ''); } return; } if (o.parent_tool_use_id) return;
    if (o.type === 'stream_event') { const e = o.event; if (e.type === 'content_block_delta' && e.delta.type === 'text_delta') { process.stdout.write(clean(e.delta.text)); this.mid = true; } if (e.type === 'content_block_stop' && this.mid) { process.stdout.write('\n'); this.mid = false; } }
    if (o.type === 'assistant') for (const b of o.message.content) if (b.type === 'tool_use') console.log(b.name === 'TodoWrite' ? C.dim((Array.isArray(b.input.todos) ? b.input.todos : []).map((t) => `  ${t?.status === 'completed' ? '✓' : t?.status === 'in_progress' ? '›' : ' '} ${clean(t?.content ?? '')}`).join('\n')) : C.dim(`  ${clean((STEP[b.name] ?? (() => b.name))(b.input)).slice(0, 160)}`));
    if (o.type === 'user') for (const b of Array.isArray(o.message.content) ? o.message.content : []) if (b.type === 'tool_result' && b.is_error) console.log(C.dim(`    ${clean(typeof b.content === 'string' ? b.content : '').split('\n')[0].slice(0, 160)}`));
    if (o.type === 'system' && o.subtype === 'compact_boundary') console.log(C.dim('  Summed up the older part of this chat to keep going.')); if (o.type === 'result') { if (o.is_error) console.log(C.red(o.result)); if (o.subtype === 'error_during_execution' && !o.is_error) console.log(C.dim('  Stopped.')); }
  }
  async ask({ name, input, why, signal }) {
    if (this.once) return { allow: false, message: 'Nobody is here to say yes. Do what you can without it, and say what you couldn’t do.' }; const q = (t) => new Promise((done) => { const off = () => done(null); signal?.addEventListener('abort', off, { once: true }); this.rl.question(t, { signal }, (a) => { signal?.removeEventListener('abort', off); done(a); }); });
    if (name === 'AskUserQuestion') { const answers = {}; for (const x of input.questions) { console.log(`\n${C.bold(clean(x.question))}`); x.options.forEach((p, i) => console.log(`  ${i + 1}. ${clean(p.label)}${p.description ? C.dim(' ' + clean(p.description)) : ''}`)); const a = await q(x.multiSelect ? 'Numbers, or your own words: ' : 'Number, or your own words: '); if (a === null || !a.trim()) return { allow: false, message: 'The user skipped the question.' }; answers[x.question] = a.split(/[\s,]+/).every((n) => x.options[n - 1]) ? a.split(/[\s,]+/).map((n) => x.options[n - 1].label).join(', ') : a.trim(); } return { allow: true, input: { ...input, answers } }; }
    const what = input.command ?? input.plan ?? (input.old_string != null ? `${input.file_path}\nReplace:\n${input.old_string}\nWith:\n${input.new_string}` : input.content != null ? `${input.file_path ?? input.name ?? ''}\n${input.content}` : Object.entries(input).map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`).join('\n'));
    console.log(`\n${C.bold(name === 'ExitPlanMode' ? 'Here’s the plan' : `Is this all right? ${clean((STEP[name] ?? (() => name))(input)).slice(0, 160)}`)}${why ? '\n' + why : ''}\n${clean(what).split('\n').map((l) => '  ' + l).join('\n')}`); const a = (await q('Yes, no, or say what you want instead: '))?.trim() ?? ''; return /^(y|yes)$/i.test(a) ? { allow: true, input } : { allow: false, message: !a || /^(n|no)$/i.test(a) ? 'The user said no to this step. Ask what they would like instead.' : `The user said no: ${a}` };
  }
  async run({ agent, make, model, usual, first, end, swap }) {
    if (!agent.model.id) agent.model.id = await usual(); if (!agent.model.id) { console.error('No models were found on this PC. Put a GGUF file in ~/.si/models, or start Ollama or LM Studio.'); return end(1); }
    if (this.once) { if (!first) { let s = ''; for await (const d of process.stdin) s += d; first = s; } await agent.send(first); return end(this.failed ? 1 : 0); }
    this.rl = readline.createInterface({ input: process.stdin, output: process.stdout }); this.rl.on('SIGINT', () => { if (!this.stop(agent)) end(0); }); console.log(`${C.bold('SI')} with ${agent.model.id} in ${agent.root}\n${C.dim('Write what you want. /help shows what else you can do. Ctrl+C stops it.')}`);
    const did = { help: () => console.log('/models  /model NAME  /mode manual|acceptEdits|auto|plan  /compact  /new  /quit'), models: async () => { for (const m of await agent.model.list()) console.log(`${m.id === agent.model.id ? '› ' : '  '}${m.id}`); }, model: async (n) => { const l = await agent.model.list(), m = l.find((x) => x.id === n) ?? l.find((x) => x.id.toLowerCase().includes(n.toLowerCase())); if (!n || !m) return console.log('There is no model with that name. /models shows them.'); agent.setModel(model(m.id)); console.log(`${m.id} answers from now on.`); }, mode: (n) => { const m = asMode(n); if (!m) return console.log('Pick manual, acceptEdits, auto or plan.'); agent.setMode(m); console.log(`Now in ${m}.`); }, new: () => { agent.close(); const a = make(randomUUID(), false); a.model.id = agent.model.id; a.mode = agent.mode; agent = a; swap(a); console.log('Started a new chat.'); }, compact: () => agent.send('/compact'), quit: () => end(0), exit: () => end(0) };
    let open = true; this.rl.on('close', () => { open = false; }); while (open) { const t = await new Promise((d) => { this.rl.question('\n> ', d); this.rl.once('close', () => d(null)); }); if (t === null) break; const c = /^\/(\w+)\s*(.*)$/.exec(t.trim()); if (c && did[c[1]]) await did[c[1]](c[2]); else if (t.trim()) await agent.send(t.trim()); } await end(0);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) main().catch((e) => { console.error(e.message); process.exit(1); });
