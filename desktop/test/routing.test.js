// Local-first routing, the GPU guard and the memory index. Uses a scratch data folder; the memory test calls the
// real local Ollama for embeddings (no Claude calls).
// Run: node test/routing.test.js [export zips folder]
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { route } = require('../src/router');
const { GpuGuard } = require('../src/gpu');
const { Ollama } = require('../src/ollama');
const { Store } = require('../src/store');
const rag = require('../src/rag');
const imp = require('../src/importers');

const tests = []; const t = (n, f) => tests.push([n, f]);
const base = { mode: 'auto', pref: 'balanced', localOk: true, smart: true, localModel: 'qwen3:4b', lightModel: 'haiku', heavyModel: 'sonnet', topModel: 'opus' };

t('smart: everyday question goes local with a check', () => {
  const r = route('What did we decide about the credit card limits for NDB?', base);
  assert.equal(r.provider, 'local'); assert.equal(r.verify, true); assert.equal(r.escalateModel, 'haiku');
});
t('smart: bigger task goes local first, escalates to the heavy model', () => {
  const r = route('Analyze the trade-offs between the two underwriting approaches in depth. ' + 'Context: '.padEnd(6500, 'x'), base);
  assert.equal(r.provider, 'local'); assert.equal(r.verify, true); assert.equal(r.escalateModel, 'sonnet');
});
t('smart: heavy coding goes straight to Claude', () => {
  const r = route('Refactor this Python function and write unit tests:\n```py\ndef f(x): return x\n```', base);
  assert.equal(r.provider, 'claude'); assert.ok(!r.verify);
});
t('smart: current events go to Claude with web', () => {
  const r = route('What is the latest news on RBI interest rates today?', base);
  assert.equal(r.provider, 'claude'); assert.equal(r.web, true);
});
t('smart off: old behaviour (no verify flag)', () => {
  const r = route('What did we decide about limits?', { ...base, smart: false });
  assert.ok(!r.verify);
});
t('explicit Local / Claude choices are respected', () => {
  assert.equal(route('anything', { ...base, mode: 'local' }).provider, 'local');
  assert.ok(!route('anything', { ...base, mode: 'local' }).verify);
  assert.equal(route('anything', { ...base, mode: 'claude' }).provider, 'claude');
});
t('local offline -> Claude, never a check', () => {
  const r = route('What did we decide?', { ...base, localOk: false });
  assert.equal(r.provider, 'claude');
});

const { grounded, HEDGE } = require('../src/grounding');
const NOTES = ['Rule 35, Discretionary level. CRIB is pulled on first save for Branch-NTB origin. Development time reduced by 90%. Version v3.0 of the FSD.'];
t('grounding: specifics in the notes pass', () => {
  assert.equal(grounded('Time was reduced by 90%.', NOTES, 'q').ok, true);
  assert.equal(grounded('It is Rule 35 (Discretionary level).', NOTES, 'q').ok, true);
  assert.equal(grounded('Per FSD v3.0 the rule applies.', NOTES, 'q').ok, true);
  assert.equal(grounded('Use the 2024 numbers', NOTES, 'What changed in 2024?').ok, true, 'numbers from the question');
  assert.equal(grounded('```js\nconst x = 4096;\n```', NOTES, 'q').ok, true, 'code blocks ignored');
  assert.equal(grounded('NSE (National Stock Exchange) data', NOTES, 'q').ok, true, 'common acronym the notes never mention');
});
t('grounding: invented specifics are caught (cases from the evaluation)', () => {
  assert.deepEqual(grounded('Time was reduced by 70%.', NOTES, 'q').missing, ['70%']);
  assert.deepEqual(grounded('It is Rule N2.', NOTES, 'q').missing, ['Rule N2']);
  assert.deepEqual(grounded('NTB (Non-Targeted Branch) proposals', NOTES, 'q').missing, ['NTB (Non-Targeted Branch)']);
});
t('hedges are recognised', () => {
  assert.ok(HEDGE.test('The DLP Module BRD is not explicitly located in the handbook'));
  assert.ok(HEDGE.test("I don't have information about that."));
  assert.ok(!HEDGE.test('The CRIB is pulled on first save.'));
});

const fakeOllama = (loaded = []) => ({ loaded: async () => loaded });
t('GPU guard: one job at a time, in order', async () => {
  const g = new GpuGuard(() => ({}), fakeOllama());
  g.stats = async () => ({ temp: 50, free: 8000 }); g.training = () => false;
  const order = []; let inside = 0, maxInside = 0;
  const job = async (n, ms) => { const s = await g.acquire('m'); inside++; maxInside = Math.max(maxInside, inside); order.push('start' + n); await new Promise(r => setTimeout(r, ms)); order.push('end' + n); inside--; s.release(); };
  await Promise.all([job(1, 60), job(2, 10), job(3, 10)]);
  assert.equal(maxInside, 1); assert.deepEqual(order, ['start1', 'end1', 'start2', 'end2', 'start3', 'end3']);
});
t('GPU guard: a failed job does not block the queue', async () => {
  const g = new GpuGuard(() => ({}), fakeOllama());
  g.stats = async () => ({ temp: 50, free: 8000 }); g.training = () => false;
  const s1 = await g.acquire('m'); s1.release(); s1.release(); // double release is harmless
  const s2 = await g.acquire('m'); assert.ok(s2); s2.release();
});
t('GPU guard: training lock -> CPU', async () => {
  const g = new GpuGuard(() => ({}), fakeOllama()); g.training = () => true;
  const s = await g.acquire('m'); assert.equal(s.options.num_gpu, 0); assert.match(s.note, /training/); s.release();
});
t('GPU guard: low free VRAM and model not loaded -> CPU; loaded -> GPU', async () => {
  const g = new GpuGuard(() => ({ gpuMinFreeMB: 3500 }), fakeOllama()); g.training = () => false; g.stats = async () => ({ temp: 60, free: 1200 });
  let s = await g.acquire('qwen3:4b'); assert.equal(s.options.num_gpu, 0); s.release();
  const g2 = new GpuGuard(() => ({ gpuMinFreeMB: 3500 }), fakeOllama([{ name: 'qwen3:4b', vram: 3e9 }])); g2.training = () => false; g2.stats = async () => ({ temp: 60, free: 1200 });
  s = await g2.acquire('qwen3:4b'); assert.deepEqual(s.options, {}); s.release();
});
t('GPU guard: hot GPU that cools -> waits, then GPU', async () => {
  const g = new GpuGuard(() => ({ gpuTempLimit: 85 }), fakeOllama()); g.training = () => false;
  const temps = [90, 82, 70]; g.stats = async () => ({ temp: temps.length > 1 ? temps.shift() : temps[0], free: 8000 });
  const realSet = global.setTimeout; global.setTimeout = (f) => realSet(f, 1); // skip the 3 s waits
  try { const s = await g.acquire('m'); assert.deepEqual(s.options, {}); s.release(); } finally { global.setTimeout = realSet; }
});

t('memory index from the real export (scratch store, real local embeddings)', async () => {
  const dl = process.argv[2] || path.join(os.homedir(), 'Downloads');
  if (!fs.existsSync(path.join(dl, 'projects-000.zip'))) { console.log('        (skipped: no export zips)'); return; }
  const dir = path.join(os.tmpdir(), 'aiwb-memtest'); fs.rmSync(dir, { recursive: true, force: true });
  const store = new Store(dir);
  const s = store.settings();
  const ollama = new Ollama(() => s.ollamaUrl);
  if (!(await ollama.version())) { console.log('        (skipped: Ollama not running)'); return; }
  console.log('        import:', JSON.stringify(imp.claudeAi(store, path.join(dl, 'projects-000.zip'))), JSON.stringify(imp.claudeAi(store, path.join(dl, 'memories-000.zip'))));
  // A small slice keeps this test quick: two projects' documents + memory.
  const all = rag.memorySources(store);
  console.log(`        sources: ${all.length} passages (${all.filter(x => x.src === 'doc').length} docs, ${all.filter(x => x.src === 'memory').length} memory)`);
  assert.ok(all.some(x => x.src === 'memory'), 'claude.ai memory included');
  const keep = new Set(store.projects().slice(0, 2).map(p => p.id));
  const realSources = rag.memorySources; let n = 0;
  const t0 = Date.now();
  const r = await rag.indexMemory(Object.assign(Object.create(store), { projects: () => store.projects().filter(p => keep.has(p.id)) }), ollama, s, () => n++);
  console.log(`        indexed ${r.chunks} passages in ${((Date.now() - t0) / 1000).toFixed(1)} s`, JSON.stringify(r.sources));
  const r2 = await rag.indexMemory(Object.assign(Object.create(store), { projects: () => store.projects().filter(p => keep.has(p.id)) }), ollama, s);
  assert.equal(r2.embedded, 0, 'rebuild reuses vectors');
  const q = store.projects().find(p => keep.has(p.id)).name;
  const hits = await rag.searchMemory(store, ollama, 'What is ' + q + ' about?', 3, 0.3);
  console.log('        search:', hits.map(h => `${h.score} ${h.title}`).join(' | '));
  assert.ok(hits.length > 0);
  const size = fs.statSync(store.p('index/memory.json')).size;
  console.log(`        index file ${(size / 1e6).toFixed(1)} MB for ${r.chunks} passages`);
});

(async () => {
  let pass = 0, fail = 0;
  for (const [n, f] of tests) { try { await f(); pass++; console.log('  ok  ', n); } catch (e) { fail++; console.log('  FAIL', n, '->', e.message); } }
  console.log(`\nrouting.test.js: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
