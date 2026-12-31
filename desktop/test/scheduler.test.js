// Tester: unit checks for src/scheduler.js with a fake runJob and a scratch Store. No real waiting.
// Run: node test/scheduler.test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Store } = require('../src/store');
const { Scheduler, nextRun, describe } = require('../src/scheduler');

let pass = 0, fail = 0;
const tests = [];
const t = (name, fn) => tests.push([name, fn]);

const at = (y, mo, d, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();
// 2026-12-24 is a Thursday.
const THU_0800 = at(2026, 12, 24, 8, 0);
const THU_1000 = at(2026, 12, 24, 10, 0);
const FRI_1000 = at(2026, 12, 25, 10, 0);
const SAT_1000 = at(2026, 12, 26, 10, 0);

t('nextRun daily: later today / tomorrow / exactly now -> tomorrow', () => {
  assert.equal(nextRun({ type: 'daily', time: '09:00' }, THU_0800), at(2026, 12, 24, 9));
  assert.equal(nextRun({ type: 'daily', time: '09:00' }, THU_1000), at(2026, 12, 25, 9));
  assert.equal(nextRun({ type: 'daily', time: '09:00' }, at(2026, 12, 24, 9)), at(2026, 12, 25, 9));
});
t('nextRun weekdays: Fri after time -> Mon; Sat -> Mon', () => {
  assert.equal(nextRun({ type: 'weekdays', time: '09:00' }, FRI_1000), at(2026, 12, 28, 9));
  assert.equal(nextRun({ type: 'weekdays', time: '09:00' }, SAT_1000), at(2026, 12, 28, 9));
  assert.equal(nextRun({ type: 'weekdays', time: '09:00' }, THU_0800), at(2026, 12, 24, 9));
});
t('nextRun weekly: same day later, same day passed -> +7, other day', () => {
  assert.equal(nextRun({ type: 'weekly', day: 4, time: '09:00' }, THU_0800), at(2026, 12, 24, 9));
  assert.equal(nextRun({ type: 'weekly', day: 4, time: '09:00' }, THU_1000), at(2026, 12, 31, 9));
  assert.equal(nextRun({ type: 'weekly', day: 0, time: '18:30' }, THU_1000), at(2026, 12, 27, 18, 30));
  assert.equal(nextRun({ type: 'weekly', day: '1', time: '09:00' }, THU_1000), at(2026, 12, 28, 9));
});
t('nextRun once: local time, invalid -> null', () => {
  assert.equal(nextRun({ type: 'once', date: '2027-01-05', time: '07:15' }), at(2027, 1, 5, 7, 15));
  assert.equal(nextRun({ type: 'once', date: 'garbage', time: '07:15' }), null);
});
t('nextRun month/year rollover', () => {
  assert.equal(nextRun({ type: 'daily', time: '06:00' }, at(2026, 12, 31, 23)), at(2027, 1, 1, 6));
});
t('describe', () => {
  assert.equal(describe({ type: 'weekly', day: 2, time: '10:00' }), 'Every Tuesday at 10:00');
  assert.equal(describe({ type: 'weekdays', time: '10:00' }), 'Weekdays at 10:00');
});

function mk() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiwb-sched-'));
  const store = new Store(dir);
  const runs = [];
  const changes = [];
  const sch = new Scheduler(store, async s => { runs.push(s); if (s.text === 'boom') throw new Error('kaput'); return { id: 'chat-' + runs.length }; }, l => changes.push(l));
  return { dir, store, runs, changes, sch };
}

t('upsert validation', () => {
  const { sch } = mk();
  assert.throws(() => sch.upsert({ text: '  ', when: { type: 'daily' } }), /Describe/);
  assert.throws(() => sch.upsert({ text: 'x', when: { type: 'once', date: '' } }), /date/);
  assert.throws(() => sch.upsert({ text: 'x', when: { type: 'once', date: '2020-01-01', time: '09:00' } }), /passed/);
  const l = sch.upsert({ text: ' job ', projectId: 'p', teamId: 'software', when: { type: 'bogus' } });
  assert.equal(l[0].when.type, 'daily'); assert.equal(l[0].when.time, '09:00'); assert.equal(l[0].text, 'job');
  assert.equal(l[0].enabled, true); assert.ok(l[0].id); assert.ok(l[0].nextRun > Date.now()); assert.equal(l[0].label, 'Every day at 09:00');
});
t('upsert edit keeps id, lastRun; no duplicate', () => {
  const { sch } = mk();
  const [a] = sch.upsert({ text: 'job', when: { type: 'daily', time: '09:00' } });
  const list = sch.list(); list[0].lastRun = 123; sch.save(list);
  const l = sch.upsert({ id: a.id, text: 'job2', when: { type: 'weekly', day: 3, time: '10:00' } });
  assert.equal(l.length, 1); assert.equal(l[0].lastRun, 123); assert.equal(l[0].text, 'job2'); assert.equal(l[0].label, 'Every Wednesday at 10:00');
});
t('upsert rejects impossible times and days', () => {
  const { sch } = mk();
  assert.throws(() => sch.upsert({ text: 'x', when: { type: 'daily', time: '99:99' } }), /valid time/);
  assert.throws(() => sch.upsert({ text: 'x', when: { type: 'daily', time: '24:00' } }), /valid time/);
  assert.throws(() => sch.upsert({ text: 'y', when: { type: 'weekly', day: 9, time: '09:00' } }), /day of the week/);
  assert.equal(sch.upsert({ text: 'z', when: { type: 'daily', time: '23:59' } }).length, 1);
});

t('tick runs due jobs, advances nextRun, records status/chat', async () => {
  const { sch, runs } = mk();
  sch.upsert({ text: 'daily', when: { type: 'daily', time: '09:00' } });
  sch.upsert({ text: 'boom', when: { type: 'daily', time: '09:00' } });
  sch.upsert({ text: 'future', when: { type: 'daily', time: '09:00' } });
  sch.upsert({ text: 'off', when: { type: 'daily', time: '09:00' } });
  let l = sch.list();
  const past = Date.now() - 60000;
  for (const s of l) if (s.text !== 'future') s.nextRun = past;
  l.find(s => s.text === 'off').enabled = false;
  sch.save(l);
  await sch.tick();
  assert.deepEqual(runs.map(r => r.text).sort(), ['boom', 'daily']);
  l = sch.list();
  const d = l.find(s => s.text === 'daily'), b = l.find(s => s.text === 'boom');
  assert.equal(d.lastStatus, 'started'); assert.ok(d.lastChatId.startsWith('chat-')); assert.ok(d.nextRun > Date.now()); assert.ok(d.lastRun);
  assert.equal(b.lastStatus, 'failed: kaput'); assert.ok(b.nextRun > Date.now());
  assert.equal(l.find(s => s.text === 'off').nextRun, past, 'disabled job untouched');
  await sch.tick();
  assert.equal(runs.length, 2, 'not run twice');
});
t('tick: once job runs once and disables', async () => {
  const { sch, runs } = mk();
  const tomorrow = new Date(Date.now() + 864e5).toLocaleDateString('en-CA');
  sch.upsert({ text: 'once', when: { type: 'once', date: tomorrow, time: '09:00' } });
  const l = sch.list(); l[0].nextRun = Date.now() - 1000; sch.save(l);
  await sch.tick();
  const s = sch.list()[0];
  assert.equal(runs.length, 1); assert.equal(s.enabled, false); assert.equal(s.nextRun, null);
  await sch.tick(); assert.equal(runs.length, 1);
});
t('tick: concurrent ticks do not double-run a slow job', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiwb-sched-'));
  const store = new Store(dir);
  let n = 0;
  const sch = new Scheduler(store, () => new Promise(r => setTimeout(() => { n++; r({ id: 'c' }); }, 200)));
  sch.upsert({ text: 'slow', when: { type: 'daily', time: '09:00' } });
  const l = sch.list(); l[0].nextRun = Date.now() - 1; sch.save(l);
  await Promise.all([sch.tick(), sch.tick()]);
  assert.equal(n, 1);
});
t('start: missed within 12 h kept (runs on tick), older skipped forward, once >12h nulled', async () => {
  const { sch, runs } = mk();
  sch.upsert({ text: 'recent', when: { type: 'daily', time: '09:00' } });
  sch.upsert({ text: 'old', when: { type: 'daily', time: '09:00' } });
  const tomorrow = new Date(Date.now() + 864e5).toLocaleDateString('en-CA');
  sch.upsert({ text: 'oldonce', when: { type: 'once', date: tomorrow, time: '09:00' } });
  const l = sch.list();
  l.find(s => s.text === 'recent').nextRun = Date.now() - 2 * 3600e3;
  l.find(s => s.text === 'old').nextRun = Date.now() - 20 * 3600e3;
  l.find(s => s.text === 'oldonce').nextRun = Date.now() - 20 * 3600e3;
  sch.save(l);
  const realSI = global.setInterval, realST = global.setTimeout;
  global.setInterval = () => 0; global.setTimeout = () => 0; // don't actually schedule
  try { sch.start(); } finally { global.setInterval = realSI; global.setTimeout = realST; }
  const after = sch.list();
  assert.ok(after.find(s => s.text === 'recent').nextRun < Date.now());
  assert.ok(after.find(s => s.text === 'old').nextRun > Date.now());
  assert.equal(after.find(s => s.text === 'oldonce').nextRun, null);
  await sch.tick();
  assert.deepEqual(runs.map(r => r.text), ['recent']);
  const oo = sch.list().find(s => s.text === 'oldonce');
  console.log(`        missed once job after start: enabled=${oo.enabled} nextRun=${oo.nextRun} (card shows "Next: ${oo.enabled ? 'when(null)' : 'Paused'}")`);
});
t('toggle off/on recomputes nextRun', () => {
  const { sch } = mk();
  const [a] = sch.upsert({ text: 'j', when: { type: 'daily', time: '09:00' } });
  let l = sch.toggle(a.id, false); assert.equal(l[0].enabled, false);
  const x = sch.list(); x[0].nextRun = Date.now() - 5 * 864e5; sch.save(x);
  l = sch.toggle(a.id, true); assert.equal(l[0].enabled, true); assert.ok(l[0].nextRun > Date.now());
});
t('re-enabling a finished/expired once job is refused and never runs', async () => {
  const { sch, runs } = mk();
  const tomorrow = new Date(Date.now() + 864e5).toLocaleDateString('en-CA');
  const [a] = sch.upsert({ text: 'once', when: { type: 'once', date: tomorrow, time: '09:00' } });
  // simulate: it ran yesterday (date now in the past), so it is disabled
  const l = sch.list(); l[0].when.date = '2020-01-01'; l[0].enabled = false; l[0].nextRun = null; sch.save(l);
  assert.throws(() => sch.toggle(a.id, true), /has passed/);
  await sch.tick();
  assert.equal(runs.length, 0, `re-enabled past once job ran immediately (runs=${runs.length})`);
});
t('remove', () => {
  const { sch } = mk();
  const [a] = sch.upsert({ text: 'j', when: { type: 'daily' } });
  assert.equal(sch.remove(a.id).length, 0);
});
t('runNow unknown rejects; known calls runJob and records lastRun', async () => {
  const { sch, runs } = mk();
  await assert.rejects(() => sch.runNow('nope'), /not found/);
  const [a] = sch.upsert({ text: 'j', when: { type: 'daily' } });
  await sch.runNow(a.id);
  assert.equal(runs.length, 1);
  assert.ok(sch.list()[0].lastRun > 0, 'lastRun recorded');
});

(async () => {
  for (const [name, fn] of tests) {
    try { await fn(); pass++; console.log('  ok  ', name); } catch (e) { fail++; console.log('  FAIL', name, '->', e.message); }
  }
  console.log(`\nscheduler.test.js: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
