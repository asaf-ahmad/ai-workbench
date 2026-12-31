// Tester: does the app's permission check handler (copied from src/main.js) block navigator.clipboard.writeText?
// Run: node_modules\electron\dist\electron.exe test\permcheck <out.txt>
const { app, BrowserWindow, session, clipboard } = require('electron');
const fs = require('fs'), path = require('path');
const out = process.argv[process.argv.length - 1];
app.setPath('userData', path.join(require('os').tmpdir(), 'aiwb-permcheck'));
app.whenReady().then(async () => {
  const own = u => String(u || '').startsWith('file://');
  const seen = [];
  if (!process.env.NO_HANDLERS) session.defaultSession.setPermissionRequestHandler((wc, perm, cb, details) => { seen.push('request:' + perm); cb(perm === 'media' && own(details.requestingUrl || wc.getURL()) && !(details.mediaTypes || []).includes('video')); });
  if (!process.env.NO_HANDLERS) session.defaultSession.setPermissionCheckHandler((wc, perm, origin) => { seen.push('check:' + perm + '@' + origin); return perm === 'media' && own(origin || wc?.getURL()); });
  const win = new BrowserWindow({ show: true, webPreferences: { sandbox: true, contextIsolation: true } });
  const f = path.join(app.getPath('userData'), 'p.html'); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, '<button>x</button>');
  await win.loadFile(f);
  win.focus(); win.webContents.focus();
  clipboard.writeText('BEFORE');
  const r = await win.webContents.executeJavaScript(`navigator.clipboard.writeText('COPIED-BY-PAGE').then(() => 'resolved', e => 'rejected: ' + e.name + ' ' + e.message)`, true);
  fs.writeFileSync(out, JSON.stringify({ writeText: r, clipboardNow: clipboard.readText(), permissionCalls: seen }, null, 1));
  app.quit();
});
