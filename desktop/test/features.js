// Feature checks: claude.ai export import (SYNTHETIC test zip in the documented export format),
// My Files import, and a real Claude Code agent that edits a file in a temporary project folder.
// Usage: node test/features.js [--agent]
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const AdmZip = require('adm-zip');
const { Store } = require('../src/store');
const imp = require('../src/importers');
const claude = require('../src/claude');

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiwb-feat-'));
  const store = new Store(path.join(dir, 'data'));

  // 1. claude.ai export: SYNTHETIC fixture, not real user data.
  const zip = new AdmZip();
  zip.addFile('conversations.json', Buffer.from(JSON.stringify([
    { uuid: 'c-1', name: 'Synthetic: trip plan', created_at: '2026-11-01T10:00:00Z', updated_at: '2026-11-01T10:05:00Z', chat_messages: [
      { sender: 'human', text: 'Plan a 3-day trip to Jaipur', created_at: '2026-11-01T10:00:00Z', attachments: [{ file_name: 'notes.txt', extracted_content: 'Budget 20k' }] },
      { sender: 'assistant', text: '', content: [{ type: 'text', text: 'Day 1: Amber Fort...' }], created_at: '2026-11-01T10:01:00Z' }] },
    { uuid: 'c-2', name: '', created_at: '2026-11-02T10:00:00Z', updated_at: '2026-11-02T10:00:00Z', chat_messages: [] },
  ])));
  zip.addFile('projects.json', Buffer.from(JSON.stringify([
    { uuid: 'p-1', name: 'Synthetic: Resume project', description: 'd', prompt_template: 'Always use British English.', docs: [{ filename: 'cv.md', content: '# CV\nSynthetic content' }] },
  ])));
  const zf = path.join(dir, 'export.zip');
  zip.writeZip(zf);
  const r1 = imp.claudeAi(store, zf);
  assert.deepEqual(r1, { chats: 1, projects: 1, updated: 0 }, JSON.stringify(r1));
  const chat = store.getChat(store.chatIndex()[0].id);
  assert.equal(chat.messages.length, 2);
  assert.ok(chat.messages[0].content.includes('Budget 20k'), 'attachment text kept');
  assert.equal(chat.messages[1].content, 'Day 1: Amber Fort...');
  const proj = store.projects()[0];
  assert.equal(proj.instructions, 'Always use British English.');
  assert.ok(fs.readFileSync(path.join(proj.docsDir, 'cv.md'), 'utf8').includes('Synthetic'));
  assert.deepEqual(imp.claudeAi(store, zf), { chats: 0, projects: 0, updated: 0 }, 're-import must not duplicate');
  console.log('claude.ai import ok (synthetic export): chats, attachments, project instructions, docs, no duplicates');

  // 2. My Files
  const sugg = imp.myFilesSuggest(store);
  const coding = sugg.filter(s => s.parent === '5 Coding and Data');
  assert.ok(coding.length > 0, 'finds the coding subfolders');
  const n = imp.addFolders(store, coding.map(s => s.path)).length;
  assert.equal(n, coding.length);
  assert.ok(imp.myFilesSuggest(store).filter(s => s.parent === '5 Coding and Data').every(s => s.added));
  console.log(`my files ok: ${sugg.length} folders found; added ${n} coding projects: ${coding.map(s => s.name).join(', ')}`);

  // 3. Agent: real Claude Code run that edits a file
  if (process.argv.includes('--agent')) {
    const work = path.join(dir, 'agent-project');
    fs.mkdirSync(work);
    fs.writeFileSync(path.join(work, 'README.md'), '# Test project\n');
    const ev = [];
    const h = claude.run({ exe: claude.find(''), cwd: work, noPersist: true, model: 'claude-haiku-5-5', permissionMode: 'acceptEdits',
      appendSystemPrompt: 'You are a test agent. Be brief.',
      prompt: 'Create a file named hello.txt in the current folder containing exactly the text: hello from agent' }, e => ev.push(e));
    await h.done;
    const res = ev.find(e => e.kind === 'result');
    const content = fs.existsSync(path.join(work, 'hello.txt')) ? fs.readFileSync(path.join(work, 'hello.txt'), 'utf8').trim() : null;
    console.log('agent tools used:', ev.filter(e => e.kind === 'tool').map(e => `${e.name}(${e.detail})`).join(', '));
    console.log('agent result ok:', res?.ok, '| hello.txt =', JSON.stringify(content), '| tokens', JSON.stringify(res?.usage));
    assert.equal(content, 'hello from agent');
    console.log('agent ok');
  }
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('FEATURES OK');
})().catch(e => { console.error('FAILED:', e.message); process.exit(1); });
