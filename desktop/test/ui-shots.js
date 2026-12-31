// Tester: builds a SCRATCH data folder with synthetic content (project, schedules, a team suggestion, a learned
// lesson, a finished team-job chat with a hand-off flow) and screenshots each view with the dev Electron binary.
// Never touches %APPDATA%\AI Workbench. Runs one app instance at a time.
// Run: node test/ui-shots.js <outDir>
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { Store } = require('../src/store');
const { Team } = require('../src/team');
const { Scheduler } = require('../src/scheduler');

const out = path.resolve(process.argv[2] || path.join(require('os').tmpdir(), 'aiwb-shots'));
const data = path.join(out, 'data');
const folder = path.join(out, 'demo-folder');
fs.rmSync(data, { recursive: true, force: true });
fs.mkdirSync(folder, { recursive: true });
const store = new Store(data);
store.saveProjects([{ id: 'p1', name: 'Demo', folder, teams: ['software', 'content'], instructions: '' }]);
const team = new Team(store);
team.addProposals([
  { member: 'developer', lesson: 'Run node test/smoke.js after editing src/store.js; it catches broken JSON writes.', why: 'Synthetic: the job broke settings.json once.', skill: 'Smoke tests' },
  { member: 'lead', lesson: 'Give the Tester the exact file list the Developer changed before asking for tests.' },
], { id: 'chat1', title: 'Synthetic job', teamId: 'software' });
const p = team.data().proposals[0];
team.addProposals([{ member: 'tester', lesson: 'Use node --test test/ rather than npm test in this project, it is faster.' }], { id: 'chat1', title: 'Synthetic job', teamId: 'software' });
team.decide(team.data().proposals.find(x => x.member === 'tester').id, true);
const sch = new Scheduler(store, async () => ({}));
sch.upsert({ projectId: 'p1', teamId: 'software', text: 'Synthetic: run the test suite and report failures', permissionMode: 'plan', when: { type: 'weekdays', time: '08:30' } });
sch.upsert({ projectId: 'p1', teamId: 'content', text: 'Synthetic: draft three video topics for next week with a very long description that should wrap nicely inside the card without overflowing the edges', when: { type: 'weekly', day: 1, time: '10:00' } });
const now = Date.now();
store.saveChat({
  id: 'chat1', title: 'Software team: Synthetic job', projectId: 'p1', agent: true, teamId: 'software', cwd: folder, mode: 'auto', source: 'local', createdAt: now, updatedAt: now,
  messages: [
    { role: 'user', content: 'Synthetic: add isEven(n) to math.js and test it.', at: now },
    { role: 'assistant', provider: 'claude', model: 'claude-haiku-5-5', reason: 'agent', status: 'done', at: now, content: 'Done. **Developer** wrote `isEven`, **Tester** added `math.test.js` (2 passing).',
      usage: { in: 10, out: 900, cacheR: 120000, cacheW: 8000 }, cost: 0.02,
      tools: [{ id: 'a1', name: 'Agent', detail: 'Write isEven', done: true }, { id: 'x1', name: 'Write', detail: 'math.js', parent: 'a1', done: true }, { id: 'a2', name: 'Agent', detail: 'Test isEven', done: true }, { id: 'x2', name: 'Bash', detail: 'node math.test.js', parent: 'a2', done: true, error: true }, { id: 'x3', name: 'Bash', detail: 'node --test', parent: 'a2', done: true }],
      flow: { tasks: [
        { id: 'a1', member: 'developer', description: 'Write isEven(n) in math.js', status: 'done', steps: ['Read', 'Write'], startedAt: now - 9000, endedAt: now - 4000, tokens: 4200, summary: 'Added `isEven` to math.js.' },
        { id: 'a2', member: 'tester', description: 'Add math.test.js using node:assert and run it with a long description to check wrapping in the flow diagram', status: 'done', steps: ['Write', 'Bash', 'Bash'], startedAt: now - 4000, endedAt: now - 500, tokens: 6100, summary: '2 tests passing.' },
        { id: 'a3', member: 'reviewer', description: 'Review the change', status: 'failed', steps: [], startedAt: now - 3000, endedAt: now - 2500, summary: 'Stopped: permission denied.' },
      ] } },
  ],
});

const electron = path.join(__dirname, '..', 'node_modules', 'electron', 'dist', 'electron.exe');
const views = process.argv.slice(3).length ? process.argv.slice(3) : ['home', 'team', 'schedule', 'import', 'settings', 'project:Demo', 'agent:developer', 'chat:chat1'];
for (const v of views) {
  const png = path.join(out, v.replace(/[^a-z0-9]+/gi, '_') + '.png');
  fs.rmSync(png, { force: true });
  const t = Date.now();
  const r = spawnSync(electron, ['.', '--data', data, '--shot', png, '--wait', '3500', '--view', v], { cwd: path.join(__dirname, '..'), timeout: 90000, stdio: 'ignore' });
  console.log(`${v.padEnd(16)} ${fs.existsSync(png) ? 'shot ' + png : 'NO SCREENSHOT'} (${Date.now() - t} ms, exit ${r.status}${r.error ? ' ' + r.error.message : ''})`);
}
const log = path.join(data, 'renderer.log');
console.log('renderer.log:', fs.existsSync(log) ? '\n' + fs.readFileSync(log, 'utf8') : '(none, no renderer errors/warnings)');
