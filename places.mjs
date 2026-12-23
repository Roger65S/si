// What else Claude keeps on this PC: the sections you made in its sidebar, the artifacts your
// sessions published, plugins, skills and scheduled tasks. SI only reads these, except that
// turning a plugin on or off runs Claude Code's own command for it.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { HOME } from './sessions.mjs';
import { program, env } from './chat.mjs';
import { cut } from './words.mjs';

const json = async (file, or = null) => { try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch { return or; } };
const names = async (dir) => { try { return await fs.readdir(dir, { withFileTypes: true }); } catch { return []; } };
const title = (s) => String(s).replace(/[-_]+/g, ' ').replace(/^./, (c) => c.toUpperCase());

// The Claude app's own folder. Newer versions keep it in Claude-Data, older ones in Roaming.
async function appFolders() {
  if (process.env.SI_APP_DATA) return [process.env.SI_APP_DATA];
  const local = path.join(process.env.LOCALAPPDATA ?? '', 'Claude-Data');
  return [...(await names(local)).filter((d) => d.isDirectory()).map((d) => path.join(local, d.name)), path.join(process.env.APPDATA ?? '', 'Claude')];
}

const kept = new Map(); // file -> { at, value }: each record is read again only when it changes
async function records(dir) {
  const out = [];
  for (const d of await names(dir)) {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) out.push(...await records(p));
    else if (/^local_.*\.json$/.test(d.name)) {
      const at = (await fs.stat(p).catch(() => null))?.mtimeMs; if (!at) continue;
      if (kept.get(p)?.at !== at) {
        const o = await json(p); if (!o) continue;
        kept.set(p, { at, value: { parent: o.spawnedFrom?.sessionId ?? o.forkedFromSessionId ?? null, local: o.sessionId, id: o.cliSessionId, title: o.title ?? '', archived: !!o.isArchived, mode: o.permissionMode ?? '', servers: (o.remoteMcpServersConfig ?? []).map((x) => ({ uuid: x.uuid, name: x.name })), artifacts: (o.publishedArtifacts ?? []).map((a) => ({ url: a.url, title: a.title, at: a.updatedAt ?? 0 })) } });
      }
      out.push(kept.get(p).value);
    }
  }
  return out;
}

// Sessions as the Claude app knows them, and the sections you filed them in.
export async function fromApp() {
  const sessions = new Map(), groups = [];
  for (const home of await appFolders()) {
    const scopes = Object.values((await json(path.join(home, 'claude_desktop_config.json')))?.preferences?.epitaxyPrefs?.['dframe-group-scopes'] ?? {}), filed = new Map();
    for (const s of scopes) {
      for (const g of s.groups ?? []) if (g.mode === 'code' && !groups.some((x) => x.id === g.id)) groups.push({ id: g.id, name: g.name });
      for (const [k, v] of Object.entries(s.assignments ?? {})) filed.set(k.replace(/^code:/, ''), typeof v === 'string' ? v : v?.groupId ?? v?.id);
    }
    const all = await records(path.join(home, 'claude-code-sessions')), by = new Map(all.map((r) => [r.local, r])); // one started from another belongs with it
    for (const r of all) if (r.id) { let g = null; for (let x = r, n = 0; x && !g && n < 9; x = by.get(x.parent), n++) g = filed.get(x.local) ?? null; sessions.set(r.id, { ...r, group: g }); }
  }
  return { sessions, groups };
}

// Newest first, one entry for each link.
export function artifacts(app) {
  const all = new Map();
  for (const s of app.sessions.values()) for (const a of s.artifacts) if (/^https:\/\/claude\.ai\//.test(a.url ?? '') && !(all.get(a.url)?.at > a.at)) all.set(a.url, { ...a, title: a.title || 'Untitled', session: s.id, from: s.title });
  return [...all.values()].sort((a, b) => b.at - a.at);
}

async function about(file) { // the name and description at the top of a skill or task
  let h; try { h = await fs.open(file, 'r'); const b = Buffer.alloc(4096), { bytesRead } = await h.read(b, 0, 4096, 0), t = b.toString('utf8', 0, bytesRead), head = /^---\r?\n([\s\S]*?)\r?\n---/.exec(t)?.[1] ?? '';
    const one = (k) => { const m = new RegExp(`^${k}:[ \\t]*(.*(?:\\r?\\n[ \\t]+.*)*)`, 'm').exec(head); return m ? m[1].replace(/^[>|][-+]?\s*/, '').replace(/\s+/g, ' ').replace(/^["']|["']$/g, '').trim() : ''; };
    return { name: one('name'), text: cut(one('description'), 150), when: one('schedule') || one('cron') }; } catch { return null; } finally { await h?.close(); }
}
async function skills(dir) {
  return (await Promise.all((await names(dir)).filter((d) => d.isDirectory() || d.isSymbolicLink()).map(async (d) => { const a = await about(path.join(dir, d.name, 'SKILL.md')); return a && { id: d.name, name: title(d.name), text: a.text }; }))).filter(Boolean);
}
export async function plugins() {
  const have = (await json(path.join(HOME, 'plugins', 'installed_plugins.json')))?.plugins ?? {}, on = (await json(path.join(HOME, 'settings.json')))?.enabledPlugins ?? {};
  const list = await Promise.all(Object.entries(have).map(async ([id, [p] = []]) => {
    const m = p ? await json(path.join(p.installPath, '.claude-plugin', 'plugin.json'), {}) : {};
    return { id, name: title(m.name ?? id.split('@')[0]), text: cut(m.description ?? '', 150), version: p?.version ?? '', on: on[id] !== false, skills: p ? (await names(path.join(p.installPath, 'skills'))).filter((d) => d.isDirectory()).length : 0 };
  }));
  const own = await json(path.join(HOME, '..', '.claude.json'), {});
  return {
    plugins: list.sort((a, b) => a.name.localeCompare(b.name)), skills: await skills(path.join(HOME, 'skills')),
    connectors: [...(own.claudeAiMcpEverConnected ?? []).map((n) => ({ name: n.replace(/^claude\.ai /, ''), where: 'From your Claude account' })), ...Object.keys(own.mcpServers ?? {}).map((n) => ({ name: title(n), where: 'On this PC' }))],
  };
}
export const setPlugin = (id, on) => new Promise((done, fail) => execFile(program(), ['plugin', on ? 'enable' : 'disable', id], { env: env(), windowsHide: true, timeout: 30_000 }, (e, out, err) => (e ? fail(new Error(cut(err || out || e.message, 200))) : done())));

export async function scheduled() {
  const dir = path.join(HOME, 'scheduled-tasks');
  return (await Promise.all((await names(dir)).filter((d) => d.isDirectory()).map(async (d) => { const a = await about(path.join(dir, d.name, 'SKILL.md')); return a && { id: d.name, name: a.name || title(d.name), text: a.text, when: a.when }; }))).filter(Boolean);
}

// Pages that live in your Claude account and open in the Claude app.
export const PAGES = { projects: 'projects', artifacts: 'code/artifacts', oncall: 'oncall', scheduled: 'code/scheduled', meetings: 'meetings', explore: 'explore', plugins: 'customize/plugins' };
