// Backend smoke test: runs the non-Electron modules against a temporary data folder.
// Usage: node test/smoke.js [--live]   (--live also sends one tiny lean request to Claude)
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Store } = require('../src/store');
const { route } = require('../src/router');
const imp = require('../src/importers');
const claude = require('../src/claude');
const { Ollama } = require('../src/ollama');

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiwb-'));
  const store = new Store(dir);
  const s = store.settings();
  const o = { pref: 'balanced', localOk: true, localModel: s.localModel, lightModel: s.claudeLight, heavyModel: s.claudeHeavy, topModel: s.claudeTop };

  // Router
  const r = t => route(t, { ...o, mode: 'auto' });
  assert.equal(r('What is a mutex?').provider, 'local');
  assert.equal(r('Translate this to Hindi: good morning').provider, 'local');
  assert.equal(r('Refactor this function and write unit tests for the edge cases').model, s.claudeHeavy);
  assert.equal(r("What's the latest news on the RBI repo rate today?").provider, 'claude');
  assert.equal(r("What's the latest news on the RBI repo rate today?").web, true);
  assert.equal(route('hi', { ...o, mode: 'auto', localOk: false }).provider, 'claude');
  assert.equal(route('hi', { ...o, isAgent: true }).provider, 'claude');
  assert.equal(route('hi', { ...o, mode: 'local' }).provider, 'local');
  console.log('router ok');

  // Store
  const p = store.upsertProject({ name: 'Demo', folder: dir });
  store.saveChat({ id: 'c1', title: 'Hello', projectId: p.id, messages: [{ role: 'user', content: 'hi' }], updatedAt: Date.now() });
  assert.equal(store.getChat('c1').messages.length, 1);
  assert.equal(store.chatIndex()[0].id, 'c1');
  store.addUsage('local', { in: 10, out: 5 });
  store.setLimits({ week: 0.3, fiveHour: 0.1 });
  assert.equal(store.usageSummary().today.local.out, 5);
  assert.equal(store.saveSettings({ maxAgents: '6', bogus: 1 }).maxAgents, 6);
  console.log('store ok');

  // Importers (read-only scans of the real folders)
  const cc = imp.claudeCode(store, path.join(dir, 'claude-chat'));
  console.log(`claude code import: ${cc.sessions} sessions in ${cc.projects} projects`);
  const first = store.chatIndex().find(c => c.source === 'claude-code');
  if (first) console.log(`  first transcript loads ${imp.loadClaudeCodeTranscript(first.sourceId).length} messages`);
  const mf = imp.myFilesSuggest(store);
  console.log(`my files: ${mf.length} folders suggested`);

  // External programs
  const exe = claude.find('');
  console.log('claude code:', exe || 'NOT FOUND');
  const ol = new Ollama(() => s.ollamaUrl);
  console.log('ollama:', (await ol.version()) || 'not running', '| exe:', ol.exePath() || 'not installed');

  if (process.argv.includes('--live') && exe) {
    const events = [];
    const h = claude.run({ exe, cwd: path.join(dir, 'claude-chat'), prompt: 'Reply with exactly: pong', model: s.claudeLight, lean: true, systemPrompt: 'Be brief.' }, e => events.push(e));
    await h.done;
    const res = events.find(e => e.kind === 'result');
    const text = events.filter(e => e.kind === 'text').map(e => e.text).join('');
    assert.ok(res && res.ok, 'claude result: ' + JSON.stringify(events.slice(-2)));
    console.log(`claude live ok: "${text.trim()}" · tokens ${JSON.stringify(res.usage)} · week ${events.find(e => e.kind === 'limits')?.week}`);
  }
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('ALL OK');
})().catch(e => { console.error('FAILED:', e); process.exit(1); });
