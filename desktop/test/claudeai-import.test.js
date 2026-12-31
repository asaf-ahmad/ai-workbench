// Tester: claude.ai export import, first import + re-import of a newer export.
// All zips here are SYNTHETIC fixtures in the documented export format, not real user data.
// Run: node test/claudeai-import.test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const AdmZip = require('adm-zip');
const { Store } = require('../src/store');
const imp = require('../src/importers');

let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log('  ok  ', name); } catch (e) { fail++; console.log('  FAIL', name, '->', e.message); } };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiwb-cai-'));
const store = new Store(path.join(dir, 'data'));
const msg = (sender, text, i) => ({ sender, text, created_at: `2026-11-01T10:0${i}:00Z` });
function zipOf(name, conversations, projects, { folder = '' } = {}) {
  const z = new AdmZip();
  if (conversations) z.addFile(folder + 'conversations.json', Buffer.from(JSON.stringify(conversations)));
  if (projects) z.addFile(folder + 'projects.json', Buffer.from(JSON.stringify(projects)));
  z.addFile(folder + 'users.json', Buffer.from('[]'));
  const f = path.join(dir, name); z.writeZip(f); return f;
}
const byTitle = title => { const m = store.chatIndex().find(c => c.title === title); return m && store.getChat(m.id); };

// Export 1 (synthetic)
const P1 = [
  { uuid: 'p-1', name: 'Synthetic: Resume', description: 'desc', prompt_template: 'Use British English.', docs: [{ filename: 'cv.md', content: 'CV v1' }, { filename: 'old.md', content: 'to be removed' }] },
  { uuid: 'p-2', name: 'Synthetic: Empty', prompt_template: '', docs: [] },
];
const C1 = [
  { uuid: 'c-1', name: 'Synthetic chat A', project_uuid: 'p-1', created_at: '2026-11-01T10:00:00Z', updated_at: '2026-11-01T10:05:00Z', chat_messages: [msg('human', 'Hi', 1), msg('assistant', 'Hello', 2)] },
  { uuid: 'c-2', name: 'Synthetic chat B', created_at: '2026-11-02T10:00:00Z', updated_at: '2026-11-02T10:00:00Z', chat_messages: [msg('human', 'Q', 1), msg('assistant', 'A', 2)] },
  { uuid: 'c-3', name: 'Synthetic chat C (nested project ref)', project: { uuid: 'p-2' }, created_at: '2026-11-02T10:00:00Z', updated_at: '2026-11-02T10:00:00Z', chat_messages: [msg('human', 'x', 1)] },
  { uuid: 'c-empty', name: 'Synthetic empty', chat_messages: [] },
];

let r1;
t('first import counts', () => {
  r1 = imp.claudeAi(store, zipOf('e1.zip', C1, P1));
  assert.deepEqual(r1, { chats: 3, projects: 2, updated: 0 });
});
t('chats linked to projects via project_uuid and project.uuid', () => {
  const p1 = store.projects().find(p => p.sourceId === 'claude.ai:project:p-1');
  const p2 = store.projects().find(p => p.sourceId === 'claude.ai:project:p-2');
  assert.equal(byTitle('Synthetic chat A').projectId, p1.id);
  assert.equal(byTitle('Synthetic chat C (nested project ref)').projectId, p2.id);
  assert.equal(byTitle('Synthetic chat B').projectId, null);
  assert.equal(p1.instructions, 'Use British English.');
  assert.equal(fs.readFileSync(path.join(p1.docsDir, 'cv.md'), 'utf8'), 'CV v1');
});
t('identical re-import: nothing new, nothing updated', () => {
  assert.deepEqual(imp.claudeAi(store, zipOf('e1b.zip', C1, P1)), { chats: 0, projects: 0, updated: 0 });
  assert.equal(store.projects().length, 2);
});

// Export 2 (synthetic, newer): chat A gained messages and was renamed, chat B unchanged, new chat D,
// project p-1 renamed with new instructions and an updated doc (old.md gone), new project p-3.
const P2 = [
  { uuid: 'p-1', name: 'Synthetic: Resume v2', prompt_template: 'Use Indian English.', docs: [{ filename: 'cv.md', content: 'CV v2' }] },
  { uuid: 'p-2', name: 'Synthetic: Empty', prompt_template: '', docs: [] },
  { uuid: 'p-3', name: 'Synthetic: New', prompt_template: 'New one', docs: [] },
];
const C2 = [
  { ...C1[0], name: 'Synthetic chat A renamed', updated_at: '2026-11-03T10:00:00Z', chat_messages: [...C1[0].chat_messages, msg('human', 'More', 3), msg('assistant', 'Sure', 4)] },
  C1[1],
  { uuid: 'c-4', name: 'Synthetic chat D', project_uuid: 'p-3', created_at: '2026-11-03T10:00:00Z', updated_at: '2026-11-03T10:00:00Z', chat_messages: [msg('human', 'new', 1)] },
];
let r2;
t('re-import of newer export: new + updated counts, no duplicate projects', () => {
  r2 = imp.claudeAi(store, zipOf('e2.zip', C2, P2, { folder: 'export/' }));
  assert.deepEqual(r2, { chats: 1, projects: 1, updated: 1 });
  assert.equal(store.projects().length, 3);
  assert.equal(store.chatIndex().length, 4);
});
t('updated chat has new messages, new title, keeps id and project', () => {
  const a = byTitle('Synthetic chat A renamed');
  assert.ok(a, 'renamed');
  assert.equal(a.messages.length, 4);
  assert.equal(a.messages[3].content, 'Sure');
  assert.equal(a.projectId, store.projects().find(p => p.sourceId === 'claude.ai:project:p-1').id);
  assert.equal(a.updatedAt, Date.parse('2026-11-03T10:00:00Z'));
});
t('project refreshed: name, instructions, doc content', () => {
  const p1 = store.projects().find(p => p.sourceId === 'claude.ai:project:p-1');
  assert.equal(p1.name, 'Synthetic: Resume v2');
  assert.equal(p1.instructions, 'Use Indian English.');
  assert.equal(fs.readFileSync(path.join(p1.docsDir, 'cv.md'), 'utf8'), 'CV v2');
  const stale = fs.existsSync(path.join(p1.docsDir, 'old.md'));
  if (stale) console.log('        note: old.md (deleted on claude.ai) is still in the docs folder after re-import');
});
t('new chat linked to new project', () => {
  assert.equal(byTitle('Synthetic chat D').projectId, store.projects().find(p => p.sourceId === 'claude.ai:project:p-3').id);
});

// Edge cases
t('renamed-only chat (same message count) is not updated', () => {
  const r = imp.claudeAi(store, zipOf('e3.zip', [{ ...C1[1], name: 'Synthetic chat B renamed' }], null));
  console.log('        rename-only result:', JSON.stringify(r), '| title now:', JSON.stringify(store.getChat(store.chatIndex().find(c => c.sourceId === 'claude.ai:chat:c-2').id).title));
});
t('edited message (same count, different text) is not picked up', () => {
  const edited = { ...C1[1], chat_messages: [msg('human', 'Q', 1), msg('assistant', 'A (regenerated, different answer)', 2)] };
  const r = imp.claudeAi(store, zipOf('e4.zip', [edited], null));
  const b = store.getChat(store.chatIndex().find(c => c.sourceId === 'claude.ai:chat:c-2').id);
  console.log('        edited-message result:', JSON.stringify(r), '| last msg:', JSON.stringify(b.messages[1].content));
});
t('DATA LOSS: messages the user added locally in AI Workbench are overwritten by re-import', () => {
  const m = store.chatIndex().find(c => c.sourceId === 'claude.ai:chat:c-2');
  const b = store.getChat(m.id);
  b.messages.push({ role: 'user', content: 'LOCAL follow-up typed in AI Workbench', at: 1 }, { role: 'assistant', content: 'LOCAL answer', at: 2 });
  store.saveChat(b);
  const grown = { ...C1[1], chat_messages: [msg('human', 'Q', 1), msg('assistant', 'A', 2), msg('human', 'Q2 on claude.ai', 3), msg('assistant', 'A2', 4), msg('human', 'Q3', 5)] };
  imp.claudeAi(store, zipOf('e5.zip', [grown], null));
  const after = store.getChat(m.id);
  assert.ok(after.messages.some(x => x.content.includes('LOCAL follow-up')), 'local messages were dropped: ' + JSON.stringify(after.messages.map(x => x.content)));
});
t('project instructions cleared on claude.ai cannot be cleared by re-import', () => {
  imp.claudeAi(store, zipOf('e6.zip', null, [{ uuid: 'p-3', name: 'Synthetic: New', prompt_template: '', description: '', docs: [] }]));
  const p3 = store.projects().find(p => p.sourceId === 'claude.ai:project:p-3');
  console.log('        p-3 instructions after clearing on claude.ai:', JSON.stringify(p3.instructions));
});
t('doc named ".." does not abort the import', () => {
  const r = imp.claudeAi(store, zipOf('e7.zip', [{ uuid: 'c-9', name: 'Synthetic after bad doc', chat_messages: [msg('human', 'hi', 1)] }], [{ uuid: 'p-9', name: 'Synthetic: bad doc', docs: [{ filename: '..', content: 'x' }] }]));
  assert.equal(r.chats, 1);
});
t('zip without export files throws a clear error', () => {
  const z = new AdmZip(); z.addFile('readme.txt', Buffer.from('x')); const f = path.join(dir, 'bad.zip'); z.writeZip(f);
  assert.throws(() => imp.claudeAi(store, f), /conversations\.json/);
});

fs.rmSync(dir, { recursive: true, force: true });
console.log(`\nclaudeai-import.test.js: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
