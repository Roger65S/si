// Smaller models make small slips when they ask for a tool: a missing bracket, a wrong name, the
// whole thing written out as text. This puts right what is clearly meant and says plainly what isn't.

// ---- JSON with slips in it
const OPEN = { '"': '"', "'": "'", '“': '”', '‘': '’', '`': '`' }, ESC = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', '"': '"', "'": "'", '\\': '\\', '/': '/' };
// `broken` is 'text' when it stops in the middle of a word or value: that must never be run, because
// half a command or half a file is not what was meant. 'open' only misses closing brackets.
export function lenient(input) {
  const s = String(input ?? ''); let i = 0, broken = null;
  const gap = () => { while (i < s.length && /\s/.test(s[i])) i++; };
  const text = () => {
    const triple = s.startsWith('"""', i) ? '"""' : '', close = triple || OPEN[s[i]]; i += triple ? 3 : 1; let out = '';
    for (; ;) {
      if (i >= s.length) { broken = 'text'; return out; }
      if (triple ? s.startsWith('"""', i) : s[i] === close) { if (triple) { i += 3; return out; } let k = i + 1; while (k < s.length && /\s/.test(s[k])) k++; if (k >= s.length || /[,}\]:]/.test(s[k])) { i++; return out; } out += s[i++]; continue; } // a quote inside the text that should have been escaped
      if (s[i] === '\\') { const c = s[i + 1]; if (c === undefined) { broken = 'text'; return out; } if (c === 'u' && /^[0-9a-f]{4}$/i.test(s.slice(i + 2, i + 6))) { out += String.fromCharCode(parseInt(s.slice(i + 2, i + 6), 16)); i += 6; continue; } out += Object.hasOwn(ESC, c) ? ESC[c] : '\\' + c; i += 2; continue; }
      out += s[i++];
    }
  };
  const value = (deep = 0) => {
    gap(); if (deep > 60) throw new Error('too deep'); const c = s[i]; if (c === undefined) { broken ??= 'open'; return null; }
    if (c === '{') { i++; const o = {}; for (; ;) { gap(); if (s[i] === ',') { i++; continue; } if (s[i] === '}') { i++; return o; } if (i >= s.length) { broken ??= 'open'; return o; } if (s[i] === ']') return o; const k = OPEN[s[i]] ? text() : word(/[:\s,}]/); if (broken === 'text') return o; gap(); if (s[i] === ':' || s[i] === '=') i++; else if (!k) throw new Error('no name'); if (k !== '__proto__') o[k] = value(deep + 1); else value(deep + 1); if (broken === 'text') return o; } }
    if (c === '[') { i++; const l = []; for (; ;) { gap(); if (s[i] === ',') { i++; continue; } if (s[i] === ']') { i++; return l; } if (i >= s.length) { broken ??= 'open'; return l; } if (s[i] === '}') return l; l.push(value(deep + 1)); if (broken === 'text') return l; } }
    if (OPEN[c]) return text(); const w = word(/[,}\]\n]/).trim(); if (w === '') throw new Error('nothing there'); if (/^(true|True|TRUE)$/.test(w)) return true; if (/^(false|False|FALSE)$/.test(w)) return false; if (/^(null|None|undefined)$/.test(w)) return null; return /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(w) ? Number(w) : w;
  };
  const word = (stop) => { const from = i; while (i < s.length && !stop.test(s[i])) i++; return s.slice(from, i); };
  try { gap(); const v = value(); gap(); return { value: v, broken, rest: s.slice(i) }; } catch { return { value: undefined, broken: broken ?? 'text', rest: '' }; }
}
const plainObject = (v) => v && typeof v === 'object' && !Array.isArray(v);
// The words after a tool's name, as a set of fields.
export function parseInput(given, { cutOff = false, deep = 0 } = {}) {
  if (plainObject(given)) return { input: given }; let s = String(given ?? '').trim(); s = /^```\w*\s*([\s\S]*?)\s*```$/.exec(s)?.[1] ?? s; if (!s) return cutOff ? { cut: true } : { input: {} };
  let v; try { v = JSON.parse(s); } catch { const l = lenient(s); if (l.broken === 'text' || (l.broken && cutOff)) return { cut: true }; v = l.value; if (plainObject(v)) return { input: v, fixed: true }; }
  if (typeof v === 'string') { if (deep > 2 || !/[{[]/.test(v)) return { bad: true }; const again = parseInput(v, { cutOff, deep: deep + 1 }); return again.input ? { ...again, fixed: true } : again; } if (Array.isArray(v) && v.length === 1 && plainObject(v[0])) return { input: v[0], fixed: true }; return plainObject(v) ? { input: v } : v === null ? { input: {} } : { bad: true };
}

// ---- Names and fields other programs use for the same things
const NAMES = {
  Read: 'read_file readfile cat view open_file view_file get_file file_read open', Write: 'write_file writefile create_file createfile save_file file_write create new_file', Edit: 'edit_file str_replace str_replace_editor str_replace_based_edit_tool replace replace_in_file search_replace apply_edit modify_file update_file file_edit multiedit',
  Glob: 'find_files list_files list_dir list_directory ls dir glob_search file_search listfiles find', Grep: 'search search_files grep_search search_code find_in_files ripgrep rg search_file_content', Bash: 'run shell run_command run_shell_command execute_command execute exec terminal cmd sh command run_terminal_cmd bash_command execute_bash', PowerShell: 'pwsh powershell_command run_powershell',
  WebFetch: 'web_fetch fetch fetch_url open_url get_url browse read_url', TodoWrite: 'todo todo_write todos update_plan update_todo_list write_todos task_list tasklist plan', AskUserQuestion: 'ask ask_user question ask_question ask_followup_question ask_user_question', Agent: 'task subagent sub_agent delegate helper dispatch_agent spawn_agent', Memory: 'remember memory_save save_memory memories note notes', ExitPlanMode: 'exit_plan_mode exit_plan present_plan show_plan submit_plan', TaskStop: 'task_stop kill_shell killshell stop_task killbash',
};
const flat = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, ''), ALIAS = new Map(Object.entries(NAMES).flatMap(([k, v]) => [[flat(k), k], ...v.split(' ').map((x) => [flat(x), k])]));
const apart = (a, b) => { let row = Array.from({ length: b.length + 1 }, (_, i) => i); for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); row = next; } return row[b.length]; };
export function fixName(name, known, guess = true) {
  const n = String(name ?? '').trim().replace(/^(functions?|tools?|default_api|namespace)[.:/]+/i, '').replace(/[:#]\d+$/, ''); if (known.includes(n)) return n; const f = flat(n); if (!f) return null;
  let hit = known.find((k) => flat(k) === f) ?? ALIAS.get(f); if (hit === 'Bash' && !known.includes('Bash')) hit = 'PowerShell'; if (hit === 'PowerShell' && !known.includes(hit)) hit = 'Bash'; if (hit && known.includes(hit)) return hit;
  if (!guess || f.length < 4) return null; const near = known.map((k) => [apart(flat(k), f), k]).sort((a, b) => a[0] - b[0]); return near[0]?.[0] <= 2 && near[0][0] < (near[1]?.[0] ?? 9) ? near[0][1] : null;
}
const FIELDS = {
  file_path: 'path file filename file_name filepath target_file absolute_path relative_path', old_string: 'old_str old_text old search original find old_content old_code', new_string: 'new_str new_text new replacement replace_with updated new_content new_code', content: 'contents text body file_text data code file_content', command: 'cmd script code bash shell_command commands', pattern: 'regex query search glob_pattern search_term q expression', path: 'dir directory folder root cwd dir_path directory_path target_directory', url: 'link href uri address', todos: 'tasks items list plan todo_list steps', questions: 'question', prompt: 'task instructions query request', plan: 'text content steps summary', offset: 'start start_line line_start from line first_line', limit: 'lines max_lines num_lines count line_count', replace_all: 'all global', timeout: 'timeout_ms', name: 'title key', description: 'summary about desc', task_id: 'id shell_id bash_id', output_mode: 'mode', head_limit: 'max_results', action: 'operation op command',
};
const PATHS = new Set(['file_path', 'path']), BACK = { '\t': '\\t', '\n': '\\n', '\r': '\\r', '\b': '\\b', '\f': '\\f', '\v': '\\v' };
// Puts fields under their right names and in the right form. `fields` is the tool's own list.
export function fixFields(fields, given) {
  let v = given; const known = Object.keys(fields); for (const k of ['arguments', 'parameters', 'input', 'args', 'params']) if (!known.includes(k) && plainObject(v[k]) && !known.some((x) => x in v)) v = v[k]; const out = {};
  for (const [k, x] of Object.entries(v)) if (Object.hasOwn(fields, k)) out[k] = x; const spare = Object.entries(v).filter(([k]) => !Object.hasOwn(fields, k));
  for (const k of known) if (out[k] === undefined && FIELDS[k]) { const names = [k, ...FIELDS[k].split(' ')].map(flat), at = spare.findIndex(([n]) => names.includes(flat(n))); if (at >= 0) out[k] = spare.splice(at, 1)[0][1]; }
  for (const [k, x] of Object.entries(out)) {
    const type = fields[k].type; if (x === null || x === undefined) { delete out[k]; continue; }
    if (type === 'number' && typeof x === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(x)) out[k] = Number(x); else if (type === 'boolean' && typeof x === 'string') out[k] = /^(true|yes|1)$/i.test(x.trim()); else if (type === 'array' && typeof x === 'string') { const l = lenient(x); out[k] = Array.isArray(l.value) && !l.broken ? l.value : k === 'todos' ? x.split('\n').map((t) => t.replace(/^\s*([-*]|\d+[.)])\s*/, '').trim()).filter(Boolean) : [x]; } else if (type === 'array' && !Array.isArray(x)) out[k] = [x];
    else if (type === 'string' && typeof x !== 'string') out[k] = Array.isArray(x) && x.every((y) => typeof y === 'string') ? x.join(k === 'content' ? '\n' : ' ') : typeof x === 'object' ? JSON.stringify(x, null, 2) : String(x);
    if (PATHS.has(k) && typeof out[k] === 'string') out[k] = out[k].replace(/[\t\n\r\b\f\v]/g, (c) => BACK[c]).trim().replace(/^(["'`])(.*)\1$/, '$2').replace(/^file:\/\/\/?(?=[a-z]:)/i, ''); // C:\temp\new, written without doubling the backslashes
  }
  return { input: out, missing: known.filter((k) => fields[k].need && (out[k] === undefined || (fields[k].type === 'number' && typeof out[k] !== 'number'))) };
}

// ---- Tools asked for in the text itself
const KEY = '(?:name|tool|function|tool_name)', JSONISH = new RegExp(`^\\{\\s*"${KEY}"\\s*:|^\\{\\s*"type"\\s*:\\s*"function"`), MARK = new RegExp(`<tool_call>|<function=[\\w.:-]+>|<invoke name=|\\[TOOL_CALLS\\]|<\\|python_tag\\|>|<\\|tool_call|\`\`\`(?:json|tool_call|tool_code|xml)?\\s*(?:\\{\\s*"${KEY}"\\s*:|<tool_call>|<function=)|(?:^|\\n)TodoWrite:?\\n\\s*[-*] \\[`);
const STARTS = ['<tool_call>', '<function=', '<invoke name=', '[TOOL_CALLS]', '<|python_tag|>', '<|tool_call', '<think>', '</think>', 'TodoWrite\n- [', 'TodoWrite:\n- [', 'TodoWrite\n* ['];
const shape = (v) => { if (!plainObject(v)) return null; const f = plainObject(v.function) ? v.function : v, name = f.name ?? f.tool ?? f.tool_name ?? (typeof v.function === 'string' ? v.function : null), args = f.arguments ?? f.parameters ?? f.args ?? f.input ?? f.tool_input ?? f.params; return typeof name === 'string' ? { name, args: args ?? Object.fromEntries(Object.entries(f).filter(([k]) => !['name', 'tool', 'tool_name', 'function', 'type', 'id'].includes(k))) } : null; };
const tagged = (body, one, all = {}) => { for (const m of body.matchAll(one)) all[m[1].trim()] = m[2].replace(/^\r?\n|\r?\n$/g, ''); return all; };
export function textCalls(text, known) {
  const calls = [], raw = []; let cut = false, rest = text; const add = (name, args, piece) => { const n = fixName(name, known, false); if (n) { calls.push({ name: n, args }); raw.push(piece); rest = rest.replace(piece, () => ''); } };
  const each = (s, piece) => { const l = lenient(s.trim()); if (l.broken === 'text') { if (JSONISH.test(s.trim())) cut = true; return; } for (const v of Array.isArray(l.value) ? l.value : [l.value]) { const c = shape(v); if (c) add(c.name, c.args, piece); } };
  const inner = (body, piece) => {
    const f = /<function=([\w.:-]+)>([\s\S]*?)(?:<\/function>|$)/.exec(body); if (f) { if (/<parameter=[^>]+>(?![\s\S]*<\/parameter>)/.test(f[2])) { cut = true; return; } const p = tagged(f[2], /<parameter=([^>]+)>([\s\S]*?)<\/parameter>/g); if (Object.keys(p).length || !f[2].trim()) return add(f[1], p, piece); const j = parseInput(f[2]); if (j.cut) { cut = true; return; } return j.input && add(f[1], j.input, piece); }
    const g = /^\s*([\w.]+)\s*(<arg_key>[\s\S]*)$/.exec(body); if (g) return add(g[1], tagged(g[2], /<arg_key>([\s\S]*?)<\/arg_key>\s*<arg_value>([\s\S]*?)<\/arg_value>/g), piece); each(body, piece);
  };
  for (const m of text.matchAll(/<tool_call>([\s\S]*?)(<\/tool_call>|(?=<tool_call>)|$)/g)) inner(m[1], m[0]);
  if (!calls.length && !cut) for (const m of text.matchAll(/<function=[\w.:-]+>[\s\S]*?(?:<\/function>|$)/g)) inner(m[0], m[0]);
  if (!calls.length && !cut) for (const m of text.matchAll(/<invoke name="([^"]+)">([\s\S]*?)(<\/invoke>|$)/g)) { if (!m[3]) { cut = true; break; } add(m[1], tagged(m[2], /<parameter name="([^"]+)"[^>]*>([\s\S]*?)<\/parameter>/g), m[0]); }
  if (!calls.length && !cut) { const m = /\[TOOL_CALLS\]\s*([\s\S]+)$/.exec(text); if (m) { const one = /^([\w.]+)\s*(?:\[ARGS\])?\s*(\{[\s\S]*)$/.exec(m[1]); if (one) { const p = parseInput(one[2]); if (p.cut) cut = true; else if (p.input) add(one[1], p.input, m[0]); } else each(m[1], m[0]); } }
  if (!calls.length && !cut) { const m = /<\|python_tag\|>\s*(\{[\s\S]*)$/.exec(text) ?? /```(?:json|tool_call|tool_code)?\s*(\{[\s\S]*?\})\s*```\s*$/.exec(text) ?? (JSONISH.test(text.trim()) ? [text, text] : null); if (m) each(m[1], m[0]); }
  if (!calls.length && !cut && known.includes('TodoWrite')) { const m = /(?:^|\n)TodoWrite:?\n((?:[ \t]*[-*] \[[^\]\n]?\][^\n]*(?:\n|$))+)/.exec(text); if (m) { let now = false; add('TodoWrite', { todos: m[1].trim().split('\n').map((l) => { const [, x, content] = /^\s*[-*] \[([^\]]?)\]\s*(.*)$/.exec(l), done = /[x✓✔]/i.test(x), status = done ? 'completed' : now ? 'pending' : 'in_progress'; if (!done) now = true; return { content, status }; }) }, m[0]); } }
  return { calls, raw, cut: cut && !calls.length, rest: rest.replace(/<\/?tool_call>/g, '').trim() };
}

// Lets words through as they come, and holds back anything that may turn out to be a tool call or a private thought.
export class Sieve {
  constructor() { this.wait = ''; this.held = ''; this.thinking = false; this.any = false; }
  feed(d) {
    let show = '', think = ''; if (this.held) { this.held += d; return { show, think }; } this.wait += d;
    for (; ;) {
      if (this.thinking) { const e = this.wait.indexOf('</think>'); if (e < 0) { const keep = part(this.wait, ['</think>']); think += this.wait.slice(0, this.wait.length - keep); this.wait = this.wait.slice(this.wait.length - keep); return { show, think }; } think += this.wait.slice(0, e); this.wait = this.wait.slice(e + 8).trimStart(); this.thinking = false; continue; }
      if (!this.any) { this.wait = this.wait.trimStart(); if (this.wait.startsWith('<think>')) { this.thinking = true; this.wait = this.wait.slice(7); continue; } if (JSONISH.test(this.wait)) { this.held = this.wait; this.wait = ''; return { show, think }; } if (/^\{\s*("(\w{0,9}"?\s*:?\s*"?\w{0,8})?)?$/.test(this.wait)) return { show, think }; }
      const m = MARK.exec(this.wait); if (m) { show += this.wait.slice(0, m.index).trimEnd(); this.held = this.wait.slice(m.index); this.gap = /\s*$/.exec(this.wait.slice(0, m.index))[0]; this.wait = ''; if (show) this.any = true; return { show, think }; }
      let keep = Math.max(part(this.wait, STARTS), /\s*$/.exec(this.wait)[0].length); const f = this.wait.lastIndexOf('```'); if (f >= 0 && /^```\w{0,10}\s*(\{\s*("\w{0,9}"?\s*)?|<[\w=]{0,10})?$/.test(this.wait.slice(f))) keep = Math.max(keep, this.wait.length - f); const t = /`{1,2}$/.exec(this.wait); if (t) keep = Math.max(keep, t[0].length);
      if (keep) keep += /\s*$/.exec(this.wait.slice(0, this.wait.length - keep))[0].length; const out = this.wait.slice(0, this.wait.length - keep).replaceAll('</think>', ''); show += out; this.wait = this.wait.slice(this.wait.length - keep); if (out) this.any = true; return { show, think };
    }
  }
  // What was still held back at the end. `back(text)` gives it to be shown after all.
  end() { const held = this.held || ''; const show = held ? '' : this.thinking ? '' : this.wait.trimEnd(); this.wait = ''; this.held = ''; return { show, held, gap: this.gap ?? '' }; }
}
const part = (s, marks) => { let most = 0; for (const m of marks) for (let k = Math.min(m.length - 1, s.length); k > most; k--) if (s.endsWith(m.slice(0, k))) { most = k; break; } return most; };

// The same few words over and over: the model is stuck.
export function stuck(s, span = 600) { if (s.length < span) return false; const t = s.slice(-span); for (let p = 1; p <= span / 4; p++) { let i = p; while (i < span && t[i] === t[i - p]) i++; if (i === span) return true; } return false; }

const DONE = 'created|updated|fixed|edited|changed|written|wrote|added|removed|saved|modified|replaced|renamed|corrected|implemented|applied|refactored', RUNS = 'ran|run|executed|tested';
export const saysDid = (t) => new RegExp(`\\b(I|I['’]ve|I have|we['’]ve)\\s+(have\\s+|just\\s+|now\\s+|already\\s+|successfully\\s+|also\\s+)*(${DONE})\\b|\\b(has|have) (now |just )?been (successfully )?(${DONE})\\b|\\bis now (fixed|updated|corrected)\\b`, 'i').test(t);
export const saysRan = (t) => new RegExp(`\\b(I|I['’]ve|I have)\\s+(have\\s+|just\\s+|now\\s+|already\\s+|successfully\\s+|also\\s+)*(${RUNS})\\b|\\ball (the )?tests (now )?pass`, 'i').test(t);
export const saysWill = (t) => { const last = t.trim().split(/(?<=[.!?])\s+|\n+/).at(-1) ?? ''; return !/let me know|\?$|if you|would you|once you|when you/i.test(last) && /\b(let me|let['’]s|I['’]ll|I will|I['’]m going to|I am going to|I need to|now I['’]ll)\s+(now\s+|first\s+|next\s+|start by\s+|begin by\s+|also\s+|then\s+)*(check|look|read|open|run|fix|create|write|edit|update|search|find|use|add|make|change|test|examine|inspect|list|see|start|continue|apply|modify|explore|verify|reading|running|checking)/i.test(last); };
