// Runs every test. They use made-up folders, chats and models, and need no graphics card, no
// internet and no Claude account.
import path from 'node:path';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const top = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), all = ['test', 'local/test'].flatMap((d) => fs.readdirSync(path.join(top, d)).filter((f) => f.endsWith('.test.mjs')).map((f) => path.join(top, d, f)));
spawn(process.execPath, ['--test', '--test-concurrency=4', ...all], { stdio: 'inherit' }).on('exit', (code) => process.exit(code ?? 1));
