// Measures which local setup answers the user's questions most accurately, on held-out questions the
// trained model never saw. Setups: base model + memory, trained model + memory, trained model alone.
// A grader (the base model) compares each answer with the known answer from the document.
// Run: node eval.js [N=40]
const fs = require('fs');
const os = require('os');
const path = require('path');
const D = path.join(__dirname, '..', 'desktop', 'src');
const { Store } = require(path.join(D, 'store'));
const { Ollama } = require(path.join(D, 'ollama'));
const rag = require(path.join(D, 'rag'));
const imp = require(path.join(D, 'importers'));

const R = path.join(process.env.LOCALAPPDATA, 'AIWorkbench-train');
const N = Number(process.argv[2] || 40);
const BASE = 'qwen3:4b-instruct', TUNED = 'workbench-me', GRADER = 'qwen3:4b-instruct';
const out = path.join(R, 'run', 'eval-rag.json');
const log = (...a) => console.log(`[${new Date().toLocaleTimeString()}]`, ...a);

(async () => {
  const dir = path.join(R, 'eval-store');
  const store = new Store(dir);
  const s = store.settings();
  const ollama = new Ollama(() => s.ollamaUrl);
  if (!store.projects().length) {
    const dl = path.join(os.homedir(), 'Downloads');
    for (const z of ['projects-000.zip', 'memories-000.zip', 'conversations-000.zip']) log(z, JSON.stringify(imp.claudeAi(store, path.join(dl, z))));
  }
  let t0 = Date.now();
  const m = await rag.indexMemory(store, ollama, s, p => { if (p.done % 640 === 0) log(`embedding ${p.done}/${p.total}`); });
  log(`memory: ${m.chunks} passages (${JSON.stringify(m.sources)}), ${m.embedded} new, ${Math.round((Date.now() - t0) / 1000)} s`);

  const qs = JSON.parse(fs.readFileSync(path.join(R, 'run', 'heldout.json'), 'utf8')).slice(0, N);
  const sys0 = s.localSystemPrompt;
  const ask = async (model, q, notes) => {
    const sys = notes.length ? sys0 + "\n\nFrom the user's past conversations and documents (use when relevant; they may be out of date):\n" + notes.join('\n---\n') : sys0;
    const r = await ollama.complete(model, [{ role: 'system', content: sys }, { role: 'user', content: q }], { numCtx: 8192 });
    return r.text;
  };
  const grade = async (q, expected, answer) => {
    const r = await ollama.complete(GRADER, [{ role: 'user', content: `Grade an answer against the reference answer.
QUESTION: ${q}
REFERENCE (correct): ${expected}
ANSWER: ${answer.slice(0, 2500)}
"correct" = the answer states the reference's key facts (numbers, names, rules) without contradicting them. Extra detail is fine if it does not contradict.
"wrong" = it contradicts the reference or gives different specifics.
"abstain" = it says it does not know or lacks the information.
Return JSON only: {"grade":"correct|wrong|abstain"}` }], { numCtx: 4096, format: 'json' });
    try { return JSON.parse(r.text).grade; } catch { return 'wrong'; }
  };

  const setups = { 'base+memory': [BASE, true], 'trained+memory': [TUNED, true], 'trained alone': [TUNED, false] };
  const res = Object.fromEntries(Object.keys(setups).map(k => [k, { correct: 0, wrong: 0, abstain: 0 }]));
  const rows = [];
  t0 = Date.now();
  for (const [i, x] of qs.entries()) {
    const hits = await rag.searchMemory(store, ollama, x.q, 4, 0.5);
    const notes = hits.map(h => `[${h.title}]\n${h.text}`);
    const row = { q: x.q, expected: x.a, found: hits.length };
    for (const [k, [model, useMem]] of Object.entries(setups)) {
      const a = await ask(model, x.q, useMem ? notes : []);
      const g = await grade(x.q, x.a, a);
      res[k][['correct', 'wrong', 'abstain'].includes(g) ? g : 'wrong']++;
      row[k] = { grade: g, answer: a.slice(0, 600) };
    }
    rows.push(row);
    if ((i + 1) % 10 === 0) log(`${i + 1}/${qs.length}`, JSON.stringify(res));
  }
  fs.writeFileSync(out, JSON.stringify({ n: qs.length, results: res, rows }, null, 1));
  log(`done in ${Math.round((Date.now() - t0) / 60000)} min`);
  for (const [k, v] of Object.entries(res)) log(`${k.padEnd(16)} correct ${v.correct}/${qs.length} (${Math.round(100 * v.correct / qs.length)}%)  wrong ${v.wrong}  abstained ${v.abstain}`);
  log('passages found for', rows.filter(r => r.found).length, 'of', rows.length, 'questions');
})().catch(e => { console.error(e); process.exit(1); });
