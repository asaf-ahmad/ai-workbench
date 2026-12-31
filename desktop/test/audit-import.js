// Audits the Claude Code import against what is actually on disk.
// For every transcript under ~/.claude/projects it reports whether it was imported, and why not if skipped,
// and compares the number of visible messages loaded with an independent count.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Store } = require('../src/store');
const imp = require('../src/importers');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiwb-audit-'));
const store = new Store(dir);
const res = imp.claudeCode(store, path.join(dir, 'claude-chat'));
const imported = new Map(store.chatIndex().filter(c => c.source === 'claude-code').map(c => [c.sourceId, c]));

const root = path.join(os.homedir(), '.claude', 'projects');
let total = 0, ok = 0;
const rows = [];
for (const d of fs.readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory())) {
  for (const f of fs.readdirSync(path.join(root, d.name)).filter(f => f.endsWith('.jsonl'))) {
    total++;
    const file = path.join(root, d.name, f);
    const lines = fs.readFileSync(file, 'utf8').split('\n').filter(l => l.startsWith('{')).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    const cwd = lines.find(o => o.cwd)?.cwd;
    // Independent count: user prompts typed by a person (string content, or text blocks without tool results).
    const userTexts = lines.filter(o => o.type === 'user' && !o.isMeta && !o.isSidechain).map(o => {
      const c = o.message?.content;
      return typeof c === 'string' ? c : Array.isArray(c) && !c.some(b => b.type === 'tool_result') ? c.filter(b => b.type === 'text').map(b => b.text).join('\n') : '';
    }).filter(t => t && !/^\s*<(command|local-command|system-reminder|ide_|bash-)/.test(t) && !t.startsWith('Caveat:'));
    const kb = Math.round(fs.statSync(file).size / 1024);
    const chat = imported.get(file);
    if (chat) {
      ok++;
      const loaded = imp.loadClaudeCodeTranscript(file, 100000);
      const loadedUsers = loaded.filter(m => m.role === 'user').length;
      rows.push(`OK      ${f.slice(0, 8)} ${String(kb).padStart(6)}KB  cwd=${cwd}  typed prompts: on disk ${userTexts.length}, loaded ${loadedUsers}${loadedUsers === userTexts.length ? '' : '  <-- MISMATCH'}  title="${chat.title.slice(0, 40)}"`);
    } else {
      const why = !cwd ? 'no working folder recorded' : !fs.existsSync(cwd) ? 'folder no longer exists: ' + cwd : !userTexts.length ? 'no typed prompt (empty or automated session)' : 'not found in the first 256 KB (title or cwd)';
      rows.push(`SKIPPED ${f.slice(0, 8)} ${String(kb).padStart(6)}KB  ${why}`);
    }
  }
}
console.log(rows.join('\n'));
console.log(`\nTranscripts on disk: ${total} · imported: ${ok} · projects created: ${res.projects}`);
console.log('Projects:', store.projects().map(p => `${p.name} (${p.folder})`).join(' | '));
fs.rmSync(dir, { recursive: true, force: true });
