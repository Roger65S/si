// Builds SI's own window with the compiler that comes with Windows, when it is missing
// or out of date.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const net = path.join(process.env.SystemRoot || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319');

function build(exe, sources, references, extra = [], target = 'winexe') {
  const from = sources.map((f) => path.join(here, f));
  try { if (from.every((f) => fs.statSync(f).mtimeMs < fs.statSync(exe).mtimeMs)) return Promise.resolve(exe); } catch { }
  // Built beside the old one and swapped in, so a running copy is not in the way.
  const next = exe + '.new';
  return new Promise((done, fail) => {
    execFile(path.join(net, 'csc.exe'), ['/nologo', '/target:' + target, '/optimize+', '/codepage:65001', '/out:' + next, '/win32icon:' + path.join(here, 'icon.ico'), '/lib:' + path.join(net, 'WPF'),
      ...references.map((r) => `/r:${r}.dll`), ...extra, ...from], { windowsHide: true, timeout: 60_000 }, (err, out) => {
      if (err) { fail(new Error(out || err.message)); return; }
      try {
        const old = exe + '.old';
        fs.rmSync(old, { force: true });
        if (fs.existsSync(exe)) fs.renameSync(exe, old);
        fs.renameSync(next, exe);
        try { fs.rmSync(old, { force: true }); } catch { } // still running: removed next time
        done(exe);
      } catch (e) { fail(e); }
    });
  });
}


// The window shows its page with WebView2, which is part of Windows 11. The two
// small Microsoft files that connect to it are copied from programs already on
// this PC. Without them SI opens in an Edge window instead.
const X86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
const TOOLS = path.join(X86, 'Microsoft Visual Studio', '2022', 'BuildTools', 'Common7', 'IDE');
const PARTS = {
  'Microsoft.Web.WebView2.Core.dll': path.join(TOOLS, 'PrivateAssemblies', 'Microsoft.Web.WebView2.Core.dll'),
  'WebView2Loader.dll': path.join(TOOLS, 'CommonExtensions', 'Microsoft', 'Markdown', 'runtimes', 'win-x64', 'native', 'WebView2Loader.dll'),
};
export async function siWindow(folder) {
  for (const [name, from] of Object.entries(PARTS)) if (!fs.existsSync(path.join(folder, name))) fs.copyFileSync(from, path.join(folder, name));
  return build(path.join(folder, 'SI.exe'), ['window.cs'], ['System.Windows.Forms', 'System.Drawing', 'System.Core'], ['/platform:x64', '/r:' + path.join(folder, 'Microsoft.Web.WebView2.Core.dll')]);
}
