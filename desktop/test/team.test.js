// Tester: unit checks for src/team.js (agent pool, teams, --agents JSON, lead prompt, learning).
// Run: node test/team.test.js   (uses a throwaway data folder, never the real app data)
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Store } = require('../src/store');
const { Team, agentKey, parseLessons, installedSkills, reflectionPrompt } = require('../src/team');

let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log('  ok  ', name); } catch (e) { fail++; console.log('  FAIL', name, '->', e.message); } };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiwb-team-'));
const store = new Store(dir);
const team = new Team(store);

t('defaults: 4 teams, browser-operator flagged', () => {
  const d = team.data();
  assert.deepEqual(d.teams.map(x => x.id), ['software', 'product', 'career', 'content']);
  assert.equal(team.agent('browser-operator').browser, true);
  assert.ok(fs.existsSync(path.join(dir, 'teams.json')));
});

t('agent() resolves team- prefixed ids', () => assert.equal(team.agent('team-developer').id, 'developer'));

t('agentsJson(software): members only, team- keys, tools/model mapping', () => {
  const j = team.agentsJson('software');
  assert.deepEqual(Object.keys(j).sort(), ['team-developer', 'team-doc-writer', 'team-researcher', 'team-reviewer', 'team-tester']);
  assert.ok(!j['team-tech-lead'], 'lead is not a sub-agent');
  assert.equal(j['team-researcher'].model, 'haiku');
  assert.ok(j['team-researcher'].tools.includes('Skill'), 'agent with ccSkills gets Skill tool');
  assert.ok(!j['team-developer'].tools, 'null tools = inherit all');
  assert.ok(!j['team-developer'].model, 'inherit model omitted');
  assert.ok(j['team-tester'].prompt.includes('testing-strategy'));
  JSON.parse(JSON.stringify(j));
});

t('agentsJson(content): browser agent keeps full tool set', () => {
  const j = team.agentsJson('content');
  assert.ok(j['team-browser-operator']);
  assert.equal(j['team-browser-operator'].tools, undefined);
});

t('agentsJson(unknown) = {}', () => assert.deepEqual(team.agentsJson('nope'), {}));

t('needsChrome', () => {
  assert.equal(team.needsChrome('content'), true);
  assert.equal(team.needsChrome('software'), false);
  assert.equal(team.needsChrome('nope'), false);
});

t('leadPrompt lists members by subagent id and Chrome rule', () => {
  const p = team.leadPrompt('content');
  assert.ok(p.startsWith('You are Content Lead of the Content team'));
  assert.ok(p.includes('- team-browser-operator (Browser Operator)'));
  assert.ok(p.includes('Has Chrome access.'));
  assert.ok(p.includes('needs the user\'s confirmation'));
  assert.ok(!team.leadPrompt('software').includes('confirmation in the chat'));
  assert.equal(team.leadPrompt('nope'), '');
});

t('saveAgent validation: empty name rejected, model/icon clamped', () => {
  assert.throws(() => team.saveAgent({ name: '   ' }), /name/);
  const a = team.saveAgent({ name: 'QA Bot', model: 'gpt-9', icon: 'XYZ', skills: [' a ', '', 'b'], ccSkills: ['x', 'x', 'y'] });
  assert.equal(a.id, 'qa-bot');
  assert.equal(a.model, 'inherit');
  assert.equal(a.icon.length, 2);
  assert.deepEqual(a.skills, ['a', 'b']);
  assert.deepEqual(a.ccSkills, ['x', 'y']);
  assert.equal(a.tools, null);
  assert.equal(a.builtIn, false);
});

t('saveAgent: duplicate names get unique ids', () => {
  const b = team.saveAgent({ name: 'QA Bot' });
  const c = team.saveAgent({ name: 'QA Bot' });
  assert.notEqual(b.id, 'qa-bot'); assert.notEqual(c.id, b.id);
  console.log('        (ids: ' + [b.id, c.id].join(', ') + ')');
});

t('saveAgent: update keeps notes and builtIn', () => {
  const before = team.agent('developer');
  const after = team.saveAgent({ ...before, role: 'New role' });
  assert.equal(after.role, 'New role'); assert.equal(after.builtIn, true); assert.deepEqual(after.notes, []);
});

t('saveTeam validation + lead removed from members + unknown members dropped', () => {
  assert.throws(() => team.saveTeam({ name: 'X', lead: 'nobody' }), /Lead/);
  assert.throws(() => team.saveTeam({ name: '', lead: 'developer' }), /name/);
  const tm = team.saveTeam({ name: 'QA Squad', lead: 'qa-bot', members: ['qa-bot', 'tester', 'ghost', 'tester'], color: 'red' });
  assert.equal(tm.id, 'qa-squad');
  assert.deepEqual(tm.members, ['tester']);
  assert.equal(tm.color, '#156A6A');
});

t('removeAgent: refuses lead, strips from teams and proposals', () => {
  assert.throws(() => team.removeAgent('qa-bot'), /leads/);
  team.addProposals([{ member: 'tester', lesson: 'Run node --test test/ before reporting.' }], { id: 'c1', title: 'x', teamId: 'qa-squad' });
  team.removeAgent('tester');
  const d = team.data();
  assert.ok(!d.agents.some(a => a.id === 'tester'));
  assert.ok(!d.teams.some(x => x.members.includes('tester')));
  assert.ok(!d.proposals.some(p => p.member === 'tester'));
});

t('removeTeam', () => { team.removeTeam('qa-squad'); assert.equal(team.team('qa-squad'), null); });

t('addProposals: team- prefix, "lead" alias, too short, dupes, unknown', () => {
  const chat = { id: 'c2', title: 'job', teamId: 'software' };
  const n = team.addProposals([
    { member: 'team-developer', lesson: 'Read src/store.js before changing persistence.', why: 'w', skill: 'Persistence' },
    { member: 'lead', lesson: 'Split UI and backend work into parallel hand-offs.' },
    { member: 'developer', lesson: 'short' },
    { member: 'ghost', lesson: 'This member does not exist at all.' },
    { member: 'developer', lesson: 'Read src/store.js before changing persistence.' },
  ], chat);
  assert.equal(n, 2);
  const d = team.data();
  assert.ok(d.proposals.some(p => p.member === 'tech-lead'));
});

t('addProposals survives null / non-object entries (from parseLessons)', () => {
  const list = parseLessons('{"lessons":[null, "text", {"member":"developer","lesson":"Use the existing esc() helper for HTML."}]}');
  team.addProposals(list, { id: 'c3', title: 'x', teamId: 'software' });
});

t('decide approve with edit: note added, skill added, history', () => {
  const p = team.data().proposals.find(x => x.member === 'developer');
  team.decide(p.id, true, 'Edited lesson text here.');
  const a = team.agent('developer');
  assert.equal(a.notes.at(-1).text, 'Edited lesson text here.');
  assert.ok(a.skills.includes('Persistence'));
  assert.equal(team.data().history[0].action, 'learned');
  assert.ok(team.agentsJson('software')['team-developer'].prompt.includes('Edited lesson text here.'), 'lesson flows into --agents prompt');
  assert.throws(() => team.decide(p.id, true), /gone/);
});

t('decide reject', () => {
  const p = team.data().proposals.find(x => x.member === 'tech-lead');
  team.decide(p.id, false);
  assert.ok(!team.agent('tech-lead').notes.length);
  assert.equal(team.data().history[0].action, 'rejected');
});

t('approved lead lesson appears in leadPrompt', () => {
  team.addProposals([{ member: 'lead', lesson: 'Always ask the Tester to run the full suite.' }], { id: 'c4', title: 'x', teamId: 'software' });
  const p = team.data().proposals.at(-1);
  team.decide(p.id, true);
  assert.ok(team.leadPrompt('software').includes('Always ask the Tester to run the full suite.'));
});

t('forget removes note and logs it; unknown note is a no-op', () => {
  const a = team.agent('developer');
  team.forget('developer', a.notes[0].id);
  assert.equal(team.agent('developer').notes.length, 0);
  assert.equal(team.data().history[0].action, 'forgot');
  team.forget('developer', 'nope');
  team.forget('ghost', 'nope');
});

t('parseLessons: wrapped JSON, garbage, >3 capped', () => {
  assert.deepEqual(parseLessons('nope'), []);
  assert.deepEqual(parseLessons(''), []);
  assert.equal(parseLessons('Sure! ```json\n{"lessons":[{"member":"a","lesson":"b"}]}\n```').length, 1);
  assert.equal(parseLessons(JSON.stringify({ lessons: [1, 2, 3, 4, 5].map(i => ({ member: 'a', lesson: 'l' + i })) })).length, 3);
  assert.deepEqual(parseLessons('{"lessons":"x"}'), []);
});

t('reflectionPrompt builds with flow + tools', () => {
  const chat = { messages: [{ role: 'user', content: 'Add isEven' }] };
  const msg = { content: 'done', tools: [{ name: 'Read' }, { name: 'Agent' }, { name: 'Bash', parent: 'x', error: true }], flow: { tasks: [{ member: 'developer', status: 'done', description: 'write', steps: ['Edit'], summary: 'ok' }] } };
  const p = reflectionPrompt(chat, msg, team.team('software'), id => team.agent(id));
  assert.ok(p.includes('- developer (done)') && p.includes('Add isEven') && p.includes('Read, Agent'));
});

t('installedSkills returns name/description list', () => {
  const s = installedSkills();
  assert.ok(Array.isArray(s));
  for (const x of s) assert.ok(typeof x.name === 'string' && typeof x.description === 'string');
  console.log(`        (${s.length} skills found; sample: ${s.slice(0, 3).map(x => x.name).join(', ')})`);
  const weird = s.filter(x => /^[>|]$/.test(x.description.trim()) || x.description.trim() === '');
  if (weird.length) console.log(`        note: ${weird.length} skills have empty or YAML-block-marker descriptions: ${weird.slice(0, 5).map(x => x.name).join(', ')}`);
});

t('reset restores defaults', () => {
  team.reset();
  assert.ok(team.agent('tester'));
  assert.equal(team.agent('developer').notes.length, 0);
});

fs.rmSync(dir, { recursive: true, force: true });
console.log(`\nteam.test.js: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
