// Claude's steps in plain words. Used for SI's own chats and for sessions read from disk.
import path from 'node:path';

const cut = (s, n = 150) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t; };
const name = (p) => path.win32.basename(String(p ?? '').replace(/[\\/]+$/, '')) || 'a file';

// What a command without a description is for, from its first program.
function ran(command) {
  const c = String(command ?? '').replace(/^(\s*(cd|export|set|sleep)\b[^\n;&]*(;|&&|\n)|\s*[A-Za-z_]\w*=(\$\([^)]*\)|"[^"]*"|\S*)(\s*;|\s*&&|\s+))+/, '').trim(), first = (/^["']?([^\s"']+)/.exec(c)?.[1] ?? '').split(/[\\/]/).pop().toLowerCase().replace(/\.exe$/, '');
  if (/\b(vitest|jest|pytest|playwright test|node --test|(npm|pnpm|yarn)( run)? test)\b/.test(c)) return 'Running the tests';
  if (/\b((npm|pnpm|yarn) run build|vite build|tsc)\b/.test(c)) return 'Building it';
  if (first === 'git') return /^git\s+(-C\s+\S+\s+)?(commit|add|push|merge|checkout|switch)\b/.test(c) ? 'Saving work in git' : 'Checking what changed';
  if (/^(ls|cat|head|tail|sed|grep|rg|find|wc|file|stat|get-content|get-childitem|select-string)$/.test(first)) return 'Looking through files';
  if (/^(curl|invoke-webrequest|invoke-restmethod)$/.test(first)) return 'Checking a web address';
  return 'Running a command';
}

export function step(tool, input = {}) {
  const said = input.description ? cut(input.description) : '';
  switch (tool) {
    case 'Read': return `Reading ${name(input.file_path)}`;
    case 'Edit': case 'MultiEdit': return `Changing ${name(input.file_path)}`;
    case 'NotebookEdit': return `Changing ${name(input.notebook_path)}`;
    case 'Write': return `Writing ${name(input.file_path)}`;
    case 'Grep': return `Searching for “${cut(input.pattern, 60)}”`;
    case 'Glob': return `Looking for files like ${cut(input.pattern, 60)}`;
    case 'WebSearch': return `Looking up “${cut(input.query, 80)}”`;
    case 'WebFetch': return `Reading ${cut(String(input.url ?? 'a page').replace(/^https?:\/\/(www\.)?/, '').split(/[/?#]/)[0], 60)}`;
    case 'Bash': case 'PowerShell': return said || ran(input.command);
    case 'Task': case 'Agent': return said ? `Asking a helper: ${said}` : 'Asking a helper';
    case 'SendMessage': return `Messaging ${cut(input.to ?? 'another session', 60)}`;
    case 'ListAgents': return 'Finding your other sessions';
    case 'Skill': return `Following the ${cut(input.skill, 40)} guide`;
    case 'AskUserQuestion': return 'Asking you something';
    case 'ExitPlanMode': return 'Showing you a plan';
    case 'ToolSearch': return 'Getting a tool ready';
    case 'Memory': return input.action === 'save' ? 'Saving a note' : input.action === 'delete' ? 'Taking a note away' : 'Looking at its notes';
    case 'TaskStop': return 'Stopping a command';
  }
  const mcp = /^mcp__(.+?)__(.+)$/.exec(tool);
  if (mcp) {
    if (/browser|chrome/i.test(mcp[1])) return 'Looking at a page';
    if (mcp[1] === 'hardware-monitor') return 'Checking how busy the PC is';
    return said || cut(mcp[2].replace(/[_-]+/g, ' ').replace(/^./, (c) => c.toUpperCase()), 60);
  }
  return said || cut(tool);
}

// Tools that only keep the task list: they make the checklist, not steps of their own.
export const LISTS = /(^|__)(update_plan|wrap_up|mark_chapter)$|^(TodoWrite|Task(Create|Update|List|Get)|MarkChapter)$/;
export const PICTURE = /\.(png|jpe?g|webp|gif)$/i;
const clip = (s, n = 900) => { const t = String(s ?? '').replace(/\r/g, '').trim(); return t.length > n ? t.slice(0, n).trimEnd() + '\n…' : t; };

// What sort of step it is, for counting: "Read 3 files, ran 2 commands".
function kind(tool, input) {
  if (tool === 'Read') return PICTURE.test(input.file_path ?? '') ? 'see' : 'read';
  if (/^(Edit|MultiEdit|Write|NotebookEdit)$/.test(tool)) return 'change';
  if (/^(Grep|Glob)$/.test(tool)) return 'find';
  if (/^(Bash|PowerShell)$/.test(tool)) return 'run';
  if (/^Web(Search|Fetch)$/.test(tool)) return 'web';
  if (/^(Task|Agent)$/.test(tool)) return 'help';
  if (tool === 'SendMessage') return 'talk';
  return /^mcp__.*(browser|chrome)/i.test(tool) ? 'page' : 'other';
}
// The exact thing it did, for the detailed view.
function exact(tool, i) {
  if (i.command) return i.command;
  if (i.old_string != null) return `${i.file_path}\n− ${i.old_string}\n+ ${i.new_string}`;
  if (i.file_path) return i.content != null ? `${i.file_path}\n${i.content}` : i.file_path;
  if (i.pattern) return [i.pattern, i.path].filter(Boolean).join('\nin ');
  const rest = i.url ?? i.query ?? i.prompt ?? i.message; if (typeof rest === 'string') return rest;
  return Object.entries(i).map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`).join('\n');
}
// One step as the chat shows it, and what came back from it.
export function work(c, folder) {
  const i = c.input ?? {}, sent = (Array.isArray(i.files) ? i.files : []).filter((f) => typeof f === 'string' && PICTURE.test(f)).slice(0, 12);
  return { k: 'step', id: c.id, text: step(c.name, i), kind: kind(c.name, i), file: i.file_path ?? i.notebook_path ?? '', what: clip(exact(c.name, i)), ...(sent.length ? { pics: sent.map((f) => ({ u: '/image?path=' + encodeURIComponent(path.win32.resolve(folder || 'C:\\', f)), name: name(f) })) } : {}) };
}
export function outcome(r) {
  const l = Array.isArray(r.content) ? r.content : [{ type: 'text', text: r.content }];
  return { state: r.is_error ? 'failed' : 'done', out: clip(l.filter((x) => x.type === 'text').map((x) => x.text).join('\n').replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '')), pictures: l.filter((x) => x.type === 'image').length };
}

// The files a step is about, so it can be shown on the map.
export function touched(tool, input = {}) {
  const one = input.file_path ?? input.notebook_path ?? (['Grep', 'Glob'].includes(tool) ? input.path : null);
  if (one) return [String(one)];
  const text = input.command;
  if (!text) return [];
  const found = [];
  for (const [, a, b] of String(text).matchAll(/["']((?:[A-Za-z]:|\/[a-z])[\\/][^"'\n]+)["']|(?<![\w"'])((?:[A-Za-z]:|\/[a-z])[\\/][^\s"'|;&<>()]+)/g)) { found.push(a ?? b); if (found.length > 5) break; }
  return found.map((p) => p.replace(/^\/([a-z])(?=\/)/, (_, c) => c.toUpperCase() + ':'));
}

export const HELPERS = { Explore: 'Finds things', Plan: 'Makes plans', 'general-purpose': 'Does any task', claude: 'Does any task', fork: 'A copy of the session' };
export const role = (type) => HELPERS[type] ?? cut(String(type ?? 'helper').split(':').pop().replace(/[-_]+/g, ' ').replace(/^./, (c) => c.toUpperCase()), 40);
export const model = (id) => { const m = /^claude-([a-z]+)-(\d+)(?:-(\d+))?/.exec(id ?? ''); return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] && m[3].length < 3 ? '.' + m[3] : ''}` : ''; };

// A model on this PC, as its chats name it: where it comes from, then its own name.
export const LOCAL = /^(file|ollama|lmstudio|server\d+):/;
export const localName = (id) => String(id ?? '').replace(LOCAL, '').split('/').pop().replace(/\.gguf$/i, '').replace(/[-_.](?:UD-)?(?:I?Q\d\w*|BF16|F16|F32)$/i, '').replace(/[-_]+/g, ' ').trim();

// SI once sent messages on in chats of their own, starting with these words.
export const RELAY = /^Pass this message to my Claude session named “[^”]*”\.[^\n]*\n\n/;
// What a person typed, without the notes the program adds around it.
export function typed(content) {
  const text = typeof content === 'string' ? content : (content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
  return text
    .replace(/<(system-reminder|local-command-[a-z]+|command-(?:name|message|args)|task-notification|ide_[a-z_]+|side-sessions-event|ci-monitor-event|si-call)\b[^>]*>[\s\S]*?<\/\1>/g, '')
    .replace(/<\/?pasted_content[^>]*>/g, '').replace(/^\[Image: original [^\]]*\]$/gm, '').trim().replace(RELAY, '');
}
export { cut, name };
