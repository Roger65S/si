// A made-up PC for the tests and the pictures in the readme: folders, Claude chats, models, a
// Hugging Face and a gallery that nobody owns. Everything goes in the folder you give.
//
//   node test/pretend.mjs C:\temp\si-pretend 5330
//
// starts SI on it and says where to look.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { gguf } from '../local/test/kit.mjs';
import { landscape } from './pictures.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), GB = 1e9;
const write = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
const FOLDERS = {
  'Bakery website': ['index.html', 'menu.html', 'style.css', 'opening-hours.json', 'pictures/bread.jpg', 'pictures/cakes.jpg', 'pictures/shop.jpg', 'orders.db', 'notes.md'],
  'Garden planner': ['app.py', 'plants.csv', 'beds.json', 'watering.py', 'tests/test_beds.py', 'tests/test_watering.py', 'readme.md'],
  'Photo tools': ['resize.mjs', 'rename.mjs', 'albums/spring.txt', 'albums/summer.txt', 'albums/autumn.txt', 'package.json'],
  'Weather station': ['main.c', 'sensor.c', 'sensor.h', 'data/april.csv', 'data/may.csv', 'data/june.csv', 'case.stl'],
  Recipes: ['sourdough.md', 'rye.md', 'cinnamon-rolls.md', 'shopping-list.txt'],
};

// One saved Claude chat, in the way Claude Code writes them down.
function chat(home, folder, id, title, turns, minutesAgo) {
  let t = Date.now() - (minutesAgo + turns.length) * 60_000, n = 0; const out = [{ type: 'custom-title', customTitle: title, sessionId: id }];
  const line = (o) => out.push({ parentUuid: null, isSidechain: false, ...o, uuid: `${id.slice(0, 8)}-${++n}`, timestamp: new Date((t += 9000)).toISOString(), cwd: folder, sessionId: id });
  const claude = (content, stop_reason = null) => line({ type: 'assistant', message: { id: `m${n}`, model: 'claude-opus-5-6', role: 'assistant', content, stop_reason, usage: { input_tokens: 900, cache_creation_input_tokens: 2400, cache_read_input_tokens: 38_000, output_tokens: 420 } } });
  for (const [who, ...x] of turns) {
    if (who === 'you') line({ type: 'user', message: { role: 'user', content: x[0] } });
    else if (who === 'claude') claude([{ type: 'text', text: x[0] }], x[1] === 'more' ? null : 'end_turn');
    else { claude([{ type: 'tool_use', id: `t${n}`, name: who, input: x[0] }], 'tool_use'); if (x[1] !== undefined) line({ type: 'user', message: { role: 'user', content: [{ tool_use_id: `t${n - 1}`, type: 'tool_result', content: x[1] }] } }); }
  }
  write(path.join(home, 'projects', folder.replace(/[^A-Za-z0-9]/g, '-'), id + '.jsonl'), out.map((o) => JSON.stringify(o)).join('\n') + '\n');
}

function chats(home, app, work) {
  const at = (p) => path.join(work, p), id = (n) => `${String(n).repeat(8)}-2222-4333-8444-555555555555`, bakery = at('Bakery website'), garden = at('Garden planner');
  chat(home, bakery, id(1), 'Autumn menu page', [
    ['you', 'Put the autumn menu on the website. The prices are in notes.md.'],
    ['TodoWrite', { todos: [{ content: 'Read the prices', status: 'completed' }, { content: 'Build the menu', status: 'completed' }, { content: 'Check it on a phone', status: 'completed' }] }, 'ok'],
    ['claude', 'I’ll read the prices first, then build the page.', 'more'],
    ['Read', { file_path: path.join(bakery, 'notes.md') }, 'Rye 6.50'], ['Read', { file_path: path.join(bakery, 'menu.html') }, '<ul>'],
    ['Edit', { file_path: path.join(bakery, 'menu.html'), old_string: 'one', new_string: 'two' }, 'ok'], ['Edit', { file_path: path.join(bakery, 'style.css'), old_string: 'one', new_string: 'two' }, 'ok'],
    ['Bash', { command: 'npm test', description: 'Check the page' }, '8 passed'],
    ['claude', 'The autumn menu is on the page:\n\n| Bread | Price |\n|---|---|\n| Rye with walnuts | $6.50 |\n| Pumpkin loaf | $7.00 |\n| Cinnamon rolls | $3.25 |\n\nIt fits on a phone too. **One thing to check:** your notes say the pumpkin loaf is only for weekends, so I added that under its name.'],
    ['you', 'Perfect. Can you add the opening hours at the bottom?'],
    ['Read', { file_path: path.join(bakery, 'opening-hours.json') }, '{}'], ['Edit', { file_path: path.join(bakery, 'menu.html'), old_string: 'one', new_string: 'two' }, 'ok'],
    ['claude', 'Done. The hours are at the bottom of [menu.html](menu.html), and they come from [opening-hours.json](opening-hours.json), so you only change them in one place.'],
  ], 6);
  chat(home, garden, id(2), 'Watering plan for July', [['you', 'Work out how much water each bed needs in July.'], ['Read', { file_path: path.join(garden, 'plants.csv') }, 'x'], ['claude', 'Checking the numbers against the beds.', 'more'], ['Bash', { command: 'python watering.py', description: 'Work out July' }]], 0);
  chat(home, garden, id(3), 'Which beds get too much shade?', [['you', 'Which beds get too much shade?'], ['claude', 'Beds 3 and 5 get less than four hours of sun. Lettuce and spinach will still do well there.']], 190);
  chat(home, at('Photo tools'), id(4), 'Rename the summer photos', [['you', 'Rename the summer photos by date.'], ['claude', 'All 214 photos are renamed. The old names are in summer.txt.']], 1500);
  chat(home, at('Recipes'), id(5), 'Rye bread for twelve', [['you', 'Make the rye recipe big enough for twelve people.'], ['claude', 'Everything is times three. Bake it in two tins, 10 minutes longer.']], 2900);
  write(path.join(home, 'sessions', process.pid + '.json'), JSON.stringify({ pid: process.pid, sessionId: id(2), cwd: garden, status: 'busy', name: 'Watering plan for July' }));
  const saved = [[1, 'Autumn menu page', 'bakery', bakery], [2, 'Watering plan for July', 'garden', garden], [3, 'Which beds get too much shade?', 'garden', garden]];
  for (const [n, title, , cwd] of saved) write(path.join(app, 'claude-code-sessions', 'a', 'b', `local_${n}.json`), JSON.stringify({ sessionId: `local_${n}`, cliSessionId: id(n), title, cwd }));
  write(path.join(app, 'claude_desktop_config.json'), JSON.stringify({ preferences: { epitaxyPrefs: { 'dframe-group-scopes': { one: { groups: [{ id: 'bakery', name: 'Bakery', mode: 'code' }, { id: 'garden', name: 'Garden', mode: 'code' }], assignments: Object.fromEntries(saved.map(([n, , g]) => [`code:local_${n}`, g])), order: ['bakery', 'garden'] } } } } }));
}

// A small Hugging Face with models that don't exist.
function hub(port) {
  const model = (id, params, more = {}) => ({ id, gated: false, tags: ['gguf', 'license:apache-2.0', 'conversational', ...(more.tags ?? [])], downloads: more.downloads ?? 48_000, likes: more.likes ?? 210, lastModified: new Date(Date.now() - (more.days ?? 9) * 86_400_000).toISOString(), gguf: { total: params, architecture: 'llama', context_length: 131_072, chat_template: 'x' } });
  const all = [model('example/Maple-Coder-14B-GGUF', 14 * GB, { downloads: 912_000, likes: 1840 }), model('example/Willow-8B-GGUF', 8 * GB, { downloads: 640_000, likes: 1212, tags: ['image-text-to-text'], days: 21 }), model('example/Birch-Mini-4B-GGUF', 4 * GB, { downloads: 385_000, likes: 640, days: 3 }), model('example/Sequoia-120B-GGUF', 120 * GB, { downloads: 97_000, likes: 505, days: 40 })];
  return new Promise((done) => { const s = http.createServer((q, r) => {
    const u = new URL(q.url, 'http://x'), json = (d) => r.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(d));
    if (u.pathname === '/api/models') return json(all.filter((m) => m.id.toLowerCase().includes((u.searchParams.get('search') ?? '').toLowerCase())));
    const m = all.find((x) => u.pathname === '/api/models/' + x.id); if (!m) return r.writeHead(404).end('{}');
    const name = m.id.split('/')[1].replace('-GGUF', ''), file = (q, bytes) => ({ rfilename: `${name}-${q}.gguf`, size: Math.round(m.gguf.total * bytes), lfs: { sha256: 'a'.repeat(64), size: Math.round(m.gguf.total * bytes) } });
    json({ ...m, sha: 'a'.repeat(40), siblings: [file('Q4_K_M', .6), file('Q5_K_M', .71), file('Q8_0', 1.06)] });
  }); s.listen(port, '127.0.0.1', () => done(s)); });
}

// Makes it all. `env` is what SI has to be started with to see only this.
export async function pretend(folder, port, { pictures = false, claude = null, more = {} } = {}) {
  const at = (...p) => path.join(folder, ...p), work = at('Projects'), data = at('si');
  for (const [f, list] of Object.entries(FOLDERS)) list.forEach((n, i) => write(path.join(work, f, n), 'x'.repeat(200 + i * 700)));
  chats(at('claude'), at('app'), work);
  gguf(at('models', 'Willow-8B-Q4_K_M.gguf'), { 'general.size_label': '8B', 'tokenizer.chat_template': '{% if tools %}<think>{% endif %}' }, 4_000_000);
  gguf(at('models', 'Birch-Mini-4B-Q4_K_M.gguf'), { 'general.size_label': '4B', 'tokenizer.chat_template': '{% if tools %}{% endif %}' }, 2_000_000);
  if (pictures) for (const [f, size] of [['Willow-8B-Q4_K_M.gguf', 4.9], ['Birch-Mini-4B-Q4_K_M.gguf', 2.5]]) { execFileSync('fsutil', ['sparse', 'setflag', at('models', f)], { windowsHide: true, stdio: 'ignore' }); fs.truncateSync(at('models', f), Math.round(size * GB)); } // looks big, takes no room
  const comfy = at('ComfyUI'); write(path.join(comfy, 'main.py'), ''); write(path.join(comfy, '.venv', 'Scripts', 'python.exe'), '');
  for (const f of ['diffusion_models/flux-2-klein-4b-fp8.safetensors', 'text_encoders/qwen_3_4b.safetensors', 'vae/flux2-vae.safetensors']) write(path.join(comfy, 'models', f), 'x');
  write(path.join(data, 'settings.json'), JSON.stringify({ roots: [work] }));
  write(path.join(data, 'databases.json'), JSON.stringify([{ name: 'Bakery orders', where: 'On the web server', kind: 'PostgreSQL', holds: 'Orders from the website.' }]));
  const [w, h] = pictures ? [2560, 1440] : [64, 36]; write(at('backgrounds', 'lake.png'), landscape(w, h, 'dusk', 3));
  if (pictures) { const made = [['A lake in the mountains under a full moon, paper cut style', 'night', 5], ['Layers of misty mountains at sunrise, soft colors', 'dawn', 8], ['A quiet lake at dusk, flat shapes', 'dusk', 12], ['Mountains at night with a few stars', 'night', 21], ['Blue hills in the first light', 'dawn', 33], ['The last light over the hills', 'dusk', 41]].map(([words, sky, seed], i) => { const id = `${String(i + 1).repeat(8)}-2222-4333-8444-555555555555`; write(at('si', 'made', id + '.png'), landscape(1024, 1024, sky, seed)); return { id, words, shape: 'square', seed, steps: 4, model: 'FLUX.2 klein', at: Date.now() - i * 3_600_000, took: 2100 }; }); write(at('si', 'made', 'list.json'), JSON.stringify(made)); }
  const shop = await hub(port + 1), env = { ...process.env, SI_KEEP_ENV: '1', SI_CLAUDE: claude ?? at('no-claude.exe'), SI_CLAUDE_HOME: at('claude'), CLAUDE_CONFIG_DIR: at('claude'), SI_APP_DATA: at('app'), SI_PICTURES: at('backgrounds'), SI_VOICE: at('voice'),
    SI_TEST_HUB: JSON.stringify({ base: `http://127.0.0.1:${port + 1}`, spare: 1000 }), SI_TEST_ENGINE: JSON.stringify({ exe: [process.execPath, path.join(here, 'pretend-llama.mjs')], places: [at('models')], ollama: '', lmstudio: '' }), SI_TEST_COMFY: JSON.stringify(comfy), ...more };
  const server = spawn(process.execPath, [path.join(here, '..', 'server.mjs'), String(port), data], { env, windowsHide: true, stdio: ['ignore', 'ignore', 'inherit'] }), url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) { try { if ((await (await fetch(url + '/hello')).text()) === 'si') break; } catch { } await new Promise((r) => setTimeout(r, 100)); }
  const key = fs.readFileSync(path.join(data, 'key.txt'), 'utf8');
  return { url, env, work, data, server, key, cookie: `si${port}=${key}`, close: async () => { shop.closeAllConnections(); shop.close(); if (server.exitCode === null) { const gone = new Promise((r) => server.once('exit', r)); server.kill(); await gone; } } };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const folder = path.resolve(process.argv[2] ?? 'pretend-data'), port = Number(process.argv[3] || 5330);
  if (fs.existsSync(folder) && fs.readdirSync(folder).length) { console.log('Give an empty folder.'); process.exit(1); }
  const p = await pretend(folder, port, { pictures: true }); console.log(`SI on a made-up PC: ${p.url}/?key=${p.key}`); process.on('SIGINT', async () => { await p.close(); process.exit(); });
}
