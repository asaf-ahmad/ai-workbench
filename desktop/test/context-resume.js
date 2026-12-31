// Checks that continuing an imported Claude Code session really carries its earlier context.
// Resumes a session as a fork that isn't saved, so the original transcript is not changed.
// Usage: node test/context-resume.js <sessionId> <cwd>
const fs = require('fs');
const os = require('os');
const path = require('path');
const claude = require('../src/claude');
const imp = require('../src/importers');

const [sessionId, cwd] = process.argv.slice(2);
const dir = path.join(os.homedir(), '.claude', 'projects');
const file = fs.readdirSync(dir).map(d => path.join(dir, d, sessionId + '.jsonl')).find(f => fs.existsSync(f));
const msgs = imp.loadClaudeCodeTranscript(file);
const firstUser = msgs.find(m => m.role === 'user').content;
console.log('First prompt on disk:', firstUser.slice(0, 200).replace(/\s+/g, ' '));

(async () => {
  const events = [];
  const h = claude.run({
    exe: claude.find(''), cwd, resume: sessionId, fork: true, noPersist: true, model: 'claude-haiku-5-5', permissionMode: 'plan',
    prompt: 'Without using any tools: quote the first 15 words of my very first message in this session, then say in one sentence what we were working on.',
  }, e => events.push(e));
  await h.done;
  const res = events.find(e => e.kind === 'result');
  console.log('Claude says:', events.filter(e => e.kind === 'text').map(e => e.text).join('').trim());
  console.log('result ok:', res?.ok, '| tokens:', JSON.stringify(res?.usage), '| err:', events.find(e => e.kind === 'error')?.message || '');
})();
