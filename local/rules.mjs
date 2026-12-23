// What may happen without asking you. It is decided here, in code. The model is never asked, and
// nothing it reads or says can change the answer. Anything not clearly safe is asked about.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const WIN = process.platform === 'win32', low = (s) => (WIN || process.platform === 'darwin' ? s.toLowerCase() : s);
export const MODES = ['manual', 'acceptEdits', 'auto', 'plan'];
export const mode = (m) => (m === 'default' ? 'manual' : MODES.includes(m) ? m : null);

// ---- Where a path really leads
const within = (file, dir) => { const r = path.relative(low(dir), low(file)); return r === '' || (r !== '..' && !r.startsWith('..' + path.sep) && !path.isAbsolute(r)); };
const HIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/; // marks that can hide part of a command from you
const real = (f) => (fs.realpathSync.native ?? fs.realpathSync)(f);
export function place(given, root) {
  let p = String(given ?? '').trim(); if (!p) return { bad: 'No path was given.' }; if (HIDDEN.test(p) || /[\n\r\t]/.test(p)) return { bad: 'That path has hidden characters in it.' };
  if (/^~(?=$|[\\/])/.test(p)) p = os.homedir() + p.slice(1); if (WIN) { p = p.replace(/^\/([a-z])(?=\/|$)/i, (_, d) => d.toUpperCase() + ':/'); if (/^[a-z]:$/i.test(p)) p += '/'; }
  if (WIN && /^[\\/]{2}/.test(p) && !within(path.resolve(p), root)) return { bad: 'Network folders and device paths aren’t allowed here.' };
  const full = path.resolve(root, p);
  if (WIN) { const rest = full.slice(path.parse(full).root.length).split('\\').filter(Boolean); if (rest.some((s) => s.includes(':'))) return { bad: 'That path isn’t a plain file name.' }; if (rest.some((s) => /[. ]$/.test(s) || /^(con|prn|aux|nul|com\d|lpt\d|conin\$|conout\$)(\.|$)/i.test(s))) return { bad: 'Windows can’t use that file name.' }; }
  let at = full, tail = [], true_; // links and short names are followed, so a link can't lead out unseen
  for (; ;) { try { true_ = path.join(real(at), ...tail); break; } catch { let link = false; try { link = !!fs.lstatSync(at); } catch { } if (link) return { bad: 'That path goes through a broken link.' }; const up = path.dirname(at); if (up === at) return { full, inside: false }; tail.unshift(path.basename(at)); at = up; } }
  let home; try { home = real(root); } catch { home = root; } return { full, real: true_, inside: within(true_, home), rel: path.relative(home, true_) || '.' };
}
export const insideOf = (file, dir) => { const p = place(file, dir); return !p.bad && !!p.inside; };

// Files inside a project that can run programs by themselves later, or hold keys.
const TOUCHY = /(^|[\\/])(\.git|\.claude|\.si|\.vscode|\.idea|\.husky|\.github|\.ssh|\.gnupg|\.aws|\.azure|\.kube)([\\/]|$)|(^|[\\/])\.(gitconfig|gitmodules|npmrc|yarnrc(\.yml)?|envrc|mcp\.json|bashrc|bash_profile|profile|zshrc|zprofile)$/i, KEYS = /(^|[\\/])\.(ssh|gnupg|aws|azure|kube)([\\/]|$)/i;
const wide = (root) => within(os.homedir(), root) || path.parse(root).root === root; // your whole user folder, or a whole drive

// ---- Commands
// Splits a command into words. Gives nothing back when it holds anything beyond plain words and simple
// quotes: chains, pipes, redirects, variables, substitution, wildcards and escapes all end up there.
function words(s, shell) {
  const ps = shell === 'PowerShell', plain = ps ? /[A-Za-z0-9_\-./\\:=*?]/ : /[A-Za-z0-9_\-./:=,@%+^~]/, out = []; let w = null, asked = false; if (HIDDEN.test(s) || (ps && /[^\x20-\x7e]/.test(s))) return null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i]; if (c === ' ') { if (w !== null) out.push({ t: w, quoted: asked }); w = null; asked = false; continue; }
    if (c === "'" || c === '"') {
      const end = s.indexOf(c, i + 1), body = s.slice(i + 1, end); if (end < 0 || /[\n\r\t]/.test(body) || (c === '"' && (/[$`!]/.test(body) || (!ps && /\\(?=[$`"\\]|$)/.test(body)))) || (ps && (w !== null || (s[end + 1] ?? ' ') !== ' '))) return null;
      if (!asked && w !== null && /^-/.test(w) === false && !/=$/.test(w) && w !== '') return null; w = (w ?? '') + body; asked = true; i = end; continue;
    }
    if (!plain.test(c) && !(!ps && /\p{L}/u.test(c))) return null; if (c === '~' && w === null) return null; w = (w ?? '') + c;
  }
  if (w !== null) out.push({ t: w, quoted: asked }); return out.length ? out : null;
}
const N = '\\d{1,6}', re = (...l) => new RegExp(`^(${l.join('|')})$`);
// For each program: the options that only read. `v` are options followed by a value, `first` skips a search word.
const BASH = {
  pwd: {}, whoami: { none: true }, true: { none: true }, echo: { free: true },
  date: { o: re('-u', '-I', '-R', '\\+.*'), none: true },
  ls: { o: re('-[1AaBCdFghilmnopqRrSstux]+', '--all', '--almost-all', '--human-readable', '--recursive', '--size', '--reverse', '--sort=\\w+', '--group-directories-first') },
  cat: { o: re('-[AbeEnstTv]+') }, head: { o: re(`-${N}`, `-[nc]${N}`, '-q', '-v', `--(lines|bytes)=${N}`), v: { '-n': re(N), '-c': re(N) } }, tail: { o: re(`-${N}`, `-[nc]\\+?${N}`, '-q', '-v', `--(lines|bytes)=\\+?${N}`), v: { '-n': re(`\\+?${N}`), '-c': re(`\\+?${N}`) } },
  wc: { o: re('-[clmwL]+', '--lines', '--words', '--bytes') }, stat: {}, file: { o: re('-[bi]+', '--brief', '--mime-type') }, du: { o: re('-[ahsck]+', `-d${N}`, `--max-depth=${N}`, '--human-readable', '--summarize'), v: { '-d': re(N) } }, basename: {}, dirname: {}, realpath: {}, which: { o: re('-a'), free: true },
  diff: { o: re('-[urqNwbBiy]+', `-U${N}`, '--brief', '--unified', '--recursive', '--ignore-all-space') },
  grep: { first: true, o: re('-[EFGPinvclLoqswxHhrI]+', `-[ABCm]${N}`, '--(in|ex)clude(-dir)?=.*', '--color=\\w+', '--line-number', '--ignore-case', '--recursive', '--count', '--files-with-matches', '--fixed-strings', '--extended-regexp', '--word-regexp', `--max-count=${N}`), v: { '-e': /^/, '-A': re(N), '-B': re(N), '-C': re(N), '-m': re(N) }, pattern: '-e' },
  rg: { first: true, o: re('-[inlcvwFSNoH]+', `-[ABCm]${N}`, '--files', '--hidden', '--no-heading', '--glob=.*', '--type=\\w+', '--line-number', '--ignore-case', '--count', '--files-with-matches', '--fixed-strings', '--json'), v: { '-e': /^/, '-g': /^/, '-t': re('\\w+'), '-A': re(N), '-B': re(N), '-C': re(N), '-m': re(N) }, pattern: '-e' },
};
const GIT = {
  status: { o: re('-s', '-b', '-sb', '--short', '--branch', '--long', '--porcelain(=v?\\d)?', '-u(no|normal|all)?', '--untracked-files(=\\w+)?', '--ignored') },
  'rev-parse': { o: re('--show-toplevel', '--abbrev-ref', '--short', '--is-inside-work-tree', '--verify') }, 'ls-files': { o: re('-[mosc]', '--others', '--exclude-standard', '--cached', '--modified', '--deleted') }, blame: { o: re('-w', `-L${N},${N}`), v: { '-L': re(`${N},\\+?${N}`) } },
  branch: { none: true, o: re('-a', '-r', '-v', '-vv', '--list', '--all', '--remotes', '--show-current') }, tag: { none: true, o: re('-l', '--list') }, remote: { none: true, o: re('-v') }, stash: { only: ['list'] }, describe: { o: re('--tags', '--always', '--dirty') },
};
GIT.log = GIT.show = GIT.diff = { o: re(`-${N}`, `-n${N}`, '--oneline', '--stat', '--shortstat', '--numstat', '--name-only', '--name-status', '--graph', '--decorate(=\\w+)?', '--all', '--no-color', '--cached', '--staged', '--patch', '-p', '-s', '-w', '-b', '--no-patch', `-U${N}`, `--unified=${N}`, '--(since|until|after|before|author|grep)=.*', '--(format|pretty)=[^\\n]*', '--abbrev-commit', '--merges', '--no-merges', '--follow', '--reverse', '--summary', '--word-diff', '--first-parent', '--no-ext-diff', '--no-textconv'), v: { '-n': re(N) } };
const PS = (() => {
  const file = /^[^*?]+$/, any = /^/, o = { '-recurse': 0, '-name': 0, '-file': 0, '-directory': 0, '-force': 0, '-hidden': 0, '-raw': 0, '-simplematch': 0, '-casesensitive': 0, '-list': 0, '-path': 'p', '-literalpath': 'p', '-filter': any, '-include': any, '-exclude': any, '-depth': re(N), '-totalcount': re(N), '-tail': re(N), '-encoding': re('\\w+'), '-pattern': 'f', '-context': re(N), '-algorithm': re('\\w+'), '-pathtype': re('\\w+'), '-format': any };
  const of = (...l) => ({ file, o: Object.fromEntries(['-path', '-literalpath', ...l].map((k) => [k, o[k]])) }), dir = of('-recurse', '-name', '-file', '-directory', '-force', '-hidden', '-filter', '-include', '-exclude', '-depth'), get = of('-raw', '-totalcount', '-tail', '-encoding'), find = { ...of('-pattern', '-simplematch', '-casesensitive', '-list', '-context', '-include', '-exclude', '-encoding'), first: true }, here = { none: true, o: {} };
  return { 'get-childitem': dir, gci: dir, dir, ls: dir, 'get-content': get, gc: get, cat: get, type: get, 'select-string': find, sls: find, 'get-location': here, pwd: here, gl: here, 'test-path': of('-pathtype'), 'resolve-path': of(), 'get-item': of('-force'), 'get-filehash': of('-algorithm'), 'get-date': { none: true, o: { '-format': any } } };
})();

// Git runs programs that a project's own settings name. When those settings name any, git isn't "only reading".
function gitQuiet(root) {
  for (let d = root; ; d = path.dirname(d)) {
    if (['HEAD', 'objects', 'refs'].every((n) => fs.existsSync(path.join(d, n)))) return false; const g = path.join(d, '.git'); let st; try { st = fs.lstatSync(g); } catch { if (path.dirname(d) === d) return true; continue; }
    try {
      let dir = g; if (st.isFile()) { dir = path.resolve(d, /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(g, 'utf8'))[1].trim()); } else if (!st.isDirectory()) return false; const common = path.join(dir, 'commondir'), top = fs.existsSync(common) ? path.resolve(dir, fs.readFileSync(common, 'utf8').trim()) : dir;
      return [path.join(top, 'config'), path.join(dir, 'config.worktree')].every((f) => { let s = ''; try { s = fs.readFileSync(f, 'utf8'); } catch (e) { return e.code === 'ENOENT'; } return !/fsmonitor|external|textconv|pager|sshcommand|hookspath|askpass|editor|gpg|\bprogram\b|\bcommand\b|process|clean|smudge|driver|^\s*\[\s*(alias|include|filter|diff|merge|credential|trace2?)/im.test(s); });
    } catch { return false; }
  }
}
// True only for one plain command that can do nothing but read inside the project folder.
export function onlyReads(command, shell, root) {
  const no = (why) => ({ ok: false, why }), s = String(command ?? '').trim(); if (/[\n\r]/.test(s)) return no('It runs more than one command.'); const l = words(s, shell); if (!l) return no('SI can’t be sure what this does.');
  const [first, ...rest] = l, name = first.t; if (first.quoted || /[/\\=]/.test(name)) return no('SI can’t be sure what this does.');
  const ok = (p) => { const x = place(p, root); return !x.bad && x.inside && !KEYS.test(x.rel); }, path_ = (p) => ((WIN && shell !== 'PowerShell' && /^\/(?![a-z](\/|$))/i.test(p)) || (shell === 'PowerShell' && p.replace(/^[a-z]:(?=[\\/])/i, '').includes(':')) || !ok(p) ? no('It looks outside the project folder.') : null);
  if (/^(node|npm|pnpm|yarn|git|python|python3|deno|bun|go|cargo|dotnet|java)$/.test(name) && rest.length === 1 && /^(--version|-v|-V)$/.test(rest[0].t)) return { ok: true };
  if (name === 'git') {
    const sub = rest[0]?.t, g = Object.hasOwn(GIT, sub ?? '') ? GIT[sub] : null; if (!g) return no('This git command may change something.'); if (!gitQuiet(root)) return no('This project’s git settings can run programs.'); const more = rest.slice(1); if (g.only) return more.length === 1 && more[0].t === g.only[0] ? { ok: true } : no('This git command may change something.');
    let files = false; for (let i = 0; i < more.length; i++) { const t = more[i].t; if (t === '--') { files = true; continue; } if (!files && t.startsWith('-')) { if (g.v?.[t]) { if (!g.v[t].test(more[++i]?.t ?? '')) return no('SI can’t be sure what this does.'); continue; } if (!g.o.test(t)) return no('SI can’t be sure what this does.'); continue; } if (g.none) return no('This git command may change something.'); const p = !files && t.includes(':') && !/^[a-z]:[\\/]/i.test(t) ? t.slice(t.indexOf(':') + 1) || '.' : t, bad = path_(p); if (bad) return bad; } return { ok: true };
  }
  if (shell === 'PowerShell') {
    const p = Object.hasOwn(PS, name.toLowerCase()) ? PS[name.toLowerCase()] : null; if (!p) return no('SI doesn’t know this command.'); let skip = !!p.first && !rest.some((x) => !x.quoted && x.t.toLowerCase() === '-pattern');
    for (let i = 0; i < rest.length; i++) {
      const t = rest[i].t; if (t.startsWith('-') && !rest[i].quoted) { const k = t.toLowerCase(); if (!Object.hasOwn(p.o, k)) return no('SI can’t be sure what this does.'); const v = p.o[k]; if (v === 0) continue; const x = rest[++i]; if (!x || (!x.quoted && x.t.startsWith('-'))) return no('SI can’t be sure what this does.'); if (v === 'f') continue; if (v === 'p') { if (!p.file.test(x.t)) return no('SI can’t be sure what this does.'); const bad = path_(x.t); if (bad) return bad; } else if (!v.test(x.t) || (['-filter', '-include'].includes(k) && /[\\/:]/.test(x.t))) return no('SI can’t be sure what this does.'); continue; }
      if (p.none) return no('SI can’t be sure what this does.'); if (skip) { skip = false; continue; } if (!p.file.test(t)) return no('SI can’t be sure what this does.'); const bad = path_(t); if (bad) return bad;
    } return { ok: true };
  }
  if (name === 'sed') { if (rest.length < 3 || rest[0].t !== '-n' || !/^\d+(,(\d+|\$))?p$/.test(rest[1].t)) return no('SI can’t be sure what this does.'); for (const x of rest.slice(2)) { if (x.t.startsWith('-')) return no('SI can’t be sure what this does.'); const bad = path_(x.t); if (bad) return bad; } return { ok: true }; }
  if (name === 'find') { const v = { '-name': /^/, '-iname': /^/, '-path': /^/, '-ipath': /^/, '-type': /^[fdl]$/, '-maxdepth': re(N), '-mindepth': re(N), '-size': /^[+-]?\d+[ckMG]?$/, '-mtime': /^[+-]?\d+$/, '-mmin': /^[+-]?\d+$/ }; let i = 0; for (; i < rest.length && !rest[i].t.startsWith('-'); i++) { const bad = path_(rest[i].t); if (bad) return bad; } for (; i < rest.length; i++) { const t = rest[i].t; if (['-not', '-print', '-empty', '-a', '-o'].includes(t)) continue; if (!Object.hasOwn(v, t) || !v[t].test(rest[++i]?.t ?? '\n') || rest[i] === undefined) return no('SI can’t be sure what this does.'); } return { ok: true }; }
  const p = Object.hasOwn(BASH, name) ? BASH[name] : null; if (!p) return no('SI doesn’t know this command.'); if (p.free && !rest.some((x) => x.t.startsWith('-') && name === 'which' && !p.o.test(x.t))) return { ok: true };
  let skip = !!p.first && !rest.some((x) => x.t === p.pattern || x.t === '--files'), files = false;
  for (let i = 0; i < rest.length; i++) {
    const t = rest[i].t; if (!files && t === '--') { files = true; continue; }
    if (!files && (t.startsWith('-') || (name === 'date' && t.startsWith('+')))) { if (p.v && Object.hasOwn(p.v, t)) { const x = rest[++i]; if (!x || !p.v[t].test(x.t)) return no('SI can’t be sure what this does.'); continue; } if (!p.o?.test(t)) return no('SI can’t be sure what this does.'); continue; }
    if (p.none) return no('SI can’t be sure what this does.'); if (skip) { skip = false; continue; } const bad = path_(t); if (bad) return bad;
  } return { ok: true };
}
const DELETES = /(^|[\s;&|(])(rm|rmdir|del|erase|rd|unlink|shred|remove-item|ri|clear-content|format|diskpart)(\.exe)?\b|\bgit\s+(clean|reset\s+--hard|push\s+.*(--force|-f\b)|branch\s+-D|checkout\s+--)|\s-delete\b|::Delete\(/i, WEB = /\b(curl|wget|invoke-webrequest|iwr|invoke-restmethod|irm|ssh|scp|ftp|nc|npm\s+(i|install|publish)|pip\s+install|git\s+(push|pull|fetch|clone))\b/i;

// ---- The decision: 'yes' goes ahead, 'ask' waits for you, 'no' never happens. `why` is for you to read.
// `extra` are SI's own folders for this chat. `strange` says this chat has read something from the web or from outside
// the project, so a note it wants to keep for later chats is shown to you first.
const FREE = new Set(['TodoWrite', 'AskUserQuestion', 'ExitPlanMode', 'Agent', 'TaskStop']);
export function decide(tool, input, { mode: m, root, extra = [], strange = false }) {
  const yes = { do: 'yes' }, ask = (why = '') => ({ do: 'ask', why }), no = (why) => ({ do: 'no', why }), plan = m === 'plan', edits = m === 'acceptEdits' || m === 'auto';
  if (FREE.has(tool)) return yes; // these ask you themselves, or only keep SI's own list
  if (tool === 'Read' || tool === 'Glob' || tool === 'Grep') { const p = place(input.file_path ?? input.path ?? '.', root); if (p.bad) return no(p.bad); if (extra.some((d) => insideOf(p.full, d))) return yes; if (!p.inside) return ask('This is outside the project folder.'); return KEYS.test(p.rel) ? ask('This folder usually holds keys.') : yes; }
  if (tool === 'Write' || tool === 'Edit') {
    if (plan) return no('SI is only planning right now, so nothing may be changed. Show the plan with ExitPlanMode first.'); const p = place(input.file_path, root); if (p.bad) return no(p.bad); if (!p.inside) return ask('This is outside the project folder.'); if (p.rel === '.') return no('That is the project folder itself, not a file.');
    if (TOUCHY.test(p.rel)) return ask('This file can change how your tools behave.'); if (wide(root)) return ask('This chat works in a very big folder, so every change is asked about.'); if (input.empties) return ask('This would leave the file empty.'); return edits ? yes : ask();
  }
  if (tool === 'Bash' || tool === 'PowerShell') {
    const s = String(input.command ?? ''); if (HIDDEN.test(s) || /\r(?!\n)/.test(s)) return no('The command has hidden characters in it.'); if (/[ \t]{80,}|(\n[ \t]*){12,}/.test(s)) return no('The command has long empty stretches that could hide part of it.'); if (s.length > 8000) return no('That command is too long to show you in full. Put it in a script file first.');
    const r = input.run_in_background ? { ok: false, why: 'It keeps running in the background.' } : onlyReads(s, tool, root); if (r.ok && (plan || m === 'auto')) return { do: 'yes', reads: true }; if (plan) return no('SI is only planning right now, so it may only look. Use Read, Glob and Grep, then show the plan with ExitPlanMode.');
    return ask(DELETES.test(s) ? 'This may delete something.' : WEB.test(s) ? 'This uses the internet.' : m === 'auto' ? r.why : '');
  }
  if (tool === 'WebFetch') return ask('This opens a web page.');
  if (tool === 'Memory') { if (input.action === 'read' || input.action === 'list') return yes; if (plan) return no('SI is only planning right now, so nothing may be saved.'); return input.action === 'save' && edits && !strange ? yes : ask(input.action === 'delete' ? 'This deletes a saved note.' : 'This is remembered in later chats.'); }
  return no('There is no tool with that name.');
}
