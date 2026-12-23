// Keeps chats, notes and long outputs on this PC, in the same form Claude Code keeps its own, so
// SI's session list, search and side panel can read them.
//   <data>/projects/<folder>/<chat>.jsonl            the chat, one line for each thing said or done
//   <data>/projects/<folder>/<chat>/outputs/         long results, in full
//   <data>/projects/<folder>/<chat>/subagents/       what helpers did
//   <data>/projects/<folder>/memory/                 notes kept for this project, with an index
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';

export const HOME = path.join(os.homedir(), '.si', 'local');
export const encoded = (folder) => folder.replace(/[^A-Za-z0-9]/g, '-');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
export const isId = (s) => UUID.test(s ?? '');
// The top of the project: where its .git is, or the folder itself.
export function top(folder) { for (let d = folder; ; d = path.dirname(d)) { if (fs.existsSync(path.join(d, '.git'))) return d; if (path.dirname(d) === d) return folder; } }

export class Store {
  constructor({ data = HOME, cwd, id = randomUUID(), keep = true, helper = null }) {
    if (/[\\/]OneDrive\b/i.test(path.resolve(data)) || (process.env.OneDrive && path.resolve(data).toLowerCase().startsWith(process.env.OneDrive.toLowerCase()))) throw new Error('Chats can’t be kept in OneDrive. Pick a folder that isn’t synced.');
    if (!isId(id)) throw new Error('That isn’t a chat number.'); Object.assign(this, { data: path.resolve(data), cwd, id, keep, helper, last: null });
    this.folder = path.join(this.data, 'projects', encoded(cwd)); this.file = helper ? path.join(this.folder, id, 'subagents', `agent-${helper}.jsonl`) : path.join(this.folder, id + '.jsonl'); this.outputs = path.join(this.folder, id, 'outputs'); this.memory = path.join(this.data, 'projects', encoded(top(cwd)), 'memory');
  }
  find() { if (fs.existsSync(this.file)) return this.file; const root = path.join(this.data, 'projects'); let l = []; try { l = fs.readdirSync(root); } catch { } for (const d of l) { const f = path.join(root, d, this.id + '.jsonl'); if (fs.existsSync(f)) return f; } return null; }
  // Carries on in the file a chat already has, even when it was started from another folder.
  adopt(file) { this.file = file; this.folder = path.dirname(file); this.outputs = path.join(this.folder, this.id, 'outputs'); }

  add(o) {
    const line = { parentUuid: this.last, isSidechain: !!this.helper, ...o, uuid: o.uuid ?? randomUUID(), timestamp: new Date().toISOString(), cwd: this.cwd, sessionId: this.id, ...(this.helper ? { agentId: this.helper } : {}), userType: 'external', version: 'si-local' }; this.last = line.uuid;
    if (this.keep) { if (!this.made) { fs.mkdirSync(path.dirname(this.file), { recursive: true }); this.made = true; } const t = JSON.stringify(line) + '\n'; for (let n = 0; ; n++) try { fs.appendFileSync(this.file, t); break; } catch (e) { if (n > 4) throw new Error(`SI couldn’t save this chat: ${e.code ?? e.message}.`); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40 * (n + 1)); } }
    return line.uuid;
  }
  helperCard(card) { if (this.keep) { fs.mkdirSync(path.dirname(this.file), { recursive: true }); fs.writeFileSync(this.file.replace(/\.jsonl$/, '.meta.json'), JSON.stringify(card)); } }
  save(name, text) { fs.mkdirSync(this.outputs, { recursive: true }); const f = path.join(this.outputs, `${String(name).replace(/[^\w-]/g, '').slice(0, 60) || 'output'}.txt`); fs.writeFileSync(f, text); return f; }

  // What a chat said so far, from its last summing-up on. A last line that was cut off is left out.
  load() {
    const f = this.find(); if (!f) return null; this.adopt(f); const list = []; let from = -1, todos = [], model = '';
    for (const l of read(f).split('\n')) { if (l.length < 3) continue; let o; try { o = JSON.parse(l); } catch { continue; } if (o.isSidechain) continue; if (o.uuid) this.last = o.uuid; if (o.type === 'system' && o.subtype === 'compact_boundary') from = list.length; if (o.type === 'assistant') { model = o.message?.model ?? model; for (const c of o.message?.content ?? []) if (c.type === 'tool_use' && c.name === 'TodoWrite' && Array.isArray(c.input?.todos)) todos = c.input.todos; } if (['user', 'assistant', 'system'].includes(o.type)) list.push(o); }
    if (from >= 0) { const b = list[from], start = list.findIndex((o) => o.uuid === b.keepFrom), kept = start >= 0 ? list.slice(start, from).filter((o) => !o.isCompactSummary) : []; list.splice(0, list.length, ...list.slice(from + 1, from + 2), ...kept, ...list.slice(from + 2)); }
    const out = []; for (const o of list) {
      const m = o.message; if (!m) continue; const blocks = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content ?? [], prev = out.at(-1);
      if (o.type === 'assistant') { if (prev?.role === 'assistant' && prev.id === m.id) prev.content.push(...blocks); else out.push({ role: 'assistant', id: m.id, content: [...blocks], uuid: o.uuid }); }
      else if (o.type === 'user') { const results = blocks.length && blocks.every((b) => b.type === 'tool_result'); if (results && prev?.results) prev.content.push(...blocks); else out.push({ role: 'user', content: [...blocks], uuid: o.uuid, ...(results ? { results: true } : {}), ...(o.isMeta ? { meta: true } : {}), ...(o.isCompactSummary ? { summary: true } : {}) }); }
    }
    for (let i = 0; i < out.length; i++) if (out[i].role === 'assistant') { // every step needs an outcome, or the model gets confused
      const asked = out[i].content.filter((c) => c.type === 'tool_use').map((c) => c.id), next = out[i + 1]?.results ? out[i + 1] : null, got = new Set(next?.content.map((c) => c.tool_use_id)), none = asked.filter((x) => !got.has(x)).map((x) => ({ type: 'tool_result', tool_use_id: x, content: 'This step didn’t finish, because the chat was closed.', is_error: true }));
      if (none.length) { if (next) next.content.push(...none); else out.splice(i + 1, 0, { role: 'user', results: true, content: none }); }
    }
    return { messages: out.filter((m) => m.content.length), todos, model };
  }

  // ---- Notes for later chats
  #note(name) { const n = String(name ?? '').toLowerCase().replace(/\.md$/, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60); return n && n !== 'memory' ? path.join(this.memory, n + '.md') : null; }
  notes() { let l = []; try { l = fs.readdirSync(this.memory); } catch { } return l.filter((n) => /\.md$/i.test(n) && !/^memory\.md$/i.test(n)).slice(0, 200).map((n) => { const t = read(path.join(this.memory, n)) ?? '', one = (k) => new RegExp(`^${k}:\\s*(.+)$`, 'm').exec(t)?.[1].trim().replace(/^"|"$/g, '') ?? ''; return { file: n, name: one('name') || n.replace(/\.md$/, ''), about: one('description') }; }); }
  readNote(name) { const f = this.#note(name), t = f && read(f); return t ? t.replace(/^---\n[\s\S]*?\n---\n*/, '').trim() : null; }
  hasNote(name) { const f = this.#note(name); return !!f && fs.existsSync(f); }
  saveNote(name, about, text) {
    const f = this.#note(name); if (!f) return 'Give the note a short name.'; if (!fs.existsSync(f) && this.notes().length >= 100) return 'There are already 100 notes. Delete one that isn’t needed any more first.'; const one = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
    fs.mkdirSync(this.memory, { recursive: true }); fs.writeFileSync(f, `---\nname: ${one(name)}\ndescription: ${one(about) || one(text)}\n---\n\n${String(text).slice(0, 6000).trim()}\n`); this.#index(); return null;
  }
  deleteNote(name) { const f = this.#note(name); if (!f || !fs.existsSync(f)) return false; fs.rmSync(f); this.#index(); return true; }
  #index() { fs.writeFileSync(path.join(this.memory, 'MEMORY.md'), this.notes().map((n) => `- [${n.name}](${n.file}): ${n.about}`).join('\n') + '\n'); }

  // AGENTS.md or CLAUDE.md, from the top of the project down to the folder this chat works in.
  guides(most) {
    const dirs = [], end = top(this.cwd); for (let d = this.cwd; ; d = path.dirname(d)) { dirs.unshift(d); if (d === end || path.dirname(d) === d) break; } const out = [], seen = new Set();
    for (const d of dirs) for (const n of ['AGENTS.md', 'CLAUDE.md']) { const f = path.join(d, n), t = read(f)?.trim(); if (!t || seen.has(t) || /^@AGENTS\.md$/i.test(t)) continue; seen.add(t); out.push({ file: f, text: t }); }
    const each = Math.floor(most / Math.max(1, out.length)); return out.map((g) => ({ ...g, text: g.text.length > each ? `${g.text.slice(0, each)}\n[Cut here. The rest is in ${g.file}, which you can Read.]` : g.text }));
  }
}
