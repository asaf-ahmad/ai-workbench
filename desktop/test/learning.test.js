// The Learning page's numbers: areas, checked answers, causes of misses, goals and the training plan.
// Synthetic data in a scratch folder; no Ollama or Claude calls.
// Run: node test/learning.test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Store } = require('../src/store');

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'aiwb-learn-'));
process.env.LOCALAPPDATA = scratch; // the training folder is read from here; keep the real one untouched
const L = require('../src/learning');
const store = new Store(path.join(scratch, 'data'));
const tests = []; const t = (n, f) => tests.push([n, f]);

// Synthetic: one project with a docs folder holding a readable file and an Excel file.
const docs = path.join(scratch, 'docs'); fs.mkdirSync(docs);
fs.writeFileSync(path.join(docs, 'rules.md'), 'Synthetic rules'); fs.writeFileSync(path.join(docs, 'sheet.xlsx'), 'x');
store.writeJson('projects.json', [{ id: 'p1', name: 'Synthetic Bank', docsDir: docs }]);
const chat = (id, projectId, messages) => store.saveChat({ id, title: id, projectId, messages, createdAt: Date.now() });
chat('c1', 'p1', [
  { role: 'user', content: 'What is the card limit?' }, { role: 'assistant', content: 'It is 5,000.', verify: true, notes: ['n'], check: { verdict: 'good' }, at: 1 },
  { role: 'user', content: 'Which form is used?' }, { role: 'assistant', content: 'Form 9.', verify: true, notesCount: 2, check: { verdict: 'unsure', reason: 'not in your documents: 9' }, escalated: true, at: 2 },
]);
chat('c2', null, [
  { role: 'user', content: 'Who approved the pilot?' }, { role: 'assistant', content: "I couldn't find this in your documents.", verify: true, notesCount: 0, check: { verdict: 'unsure', reason: 'the local AI could not find the answer', held: 'plan cap' }, at: 3 },
  { role: 'user', content: 'Routed by area' }, { role: 'assistant', content: 'x', verify: true, area: 'Synthetic Bank', notesCount: 3, check: { verdict: 'good' }, at: 4 },
  { role: 'user', content: 'Not checked' }, { role: 'assistant', content: 'y', at: 5 },
]);

t('overview counts checked answers per area and splits misses by cause', () => {
  const o = L.overview(store);
  const bank = o.rows.find(r => r.name === 'Synthetic Bank'), gen = o.rows.find(r => r.name.startsWith('General'));
  assert.equal(bank.asked, 3); assert.equal(bank.kept, 2); assert.equal(bank.escalated, 1); assert.equal(bank.weak, 1);
  assert.equal(gen.asked, 1); assert.equal(gen.gaps, 1); assert.equal(gen.held, 1);
  assert.deepEqual(o.totals, { passages: 0, areas: 2, asked: 4, kept: 2, gaps: 1, weak: 1 });
  assert.equal(o.misses[0].question, 'Who approved the pilot?'); assert.equal(o.misses[0].cause, 'gap');
  assert.equal(o.misses[1].cause, 'answer');
  assert.equal(bank.level, 'strong'); // 2 of 3 passed
});
t('unreadable files in the project folder are counted', () => {
  const bank = L.overview(store).rows.find(r => r.name === 'Synthetic Bank');
  assert.deepEqual(bank.unreadable, { '.xlsx': 1 });
});
t('goals: add, recheck coverage, remove', () => {
  assert.throws(() => L.addGoal(store, { topic: '  ' }));
  const [g] = L.addGoal(store, { topic: 'Synthetic card rules', projectId: 'p1' });
  L.setCoverage(store, g.id, { level: 'thin', hits: 1, at: 1 });
  assert.equal(L.goals(store)[0].coverage.level, 'thin');
  L.addGoal(store, { topic: 'Second topic' });
  assert.equal(L.removeGoal(store, g.id).length, 1);
  L.addGoal(store, { topic: 'Synthetic card rules', projectId: 'p1' });
});
t('training plan is written for the dataset builder', () => {
  const plan = L.savePlan(store);
  const onDisk = JSON.parse(fs.readFileSync(path.join(scratch, 'AIWorkbench-train', 'plan.json'), 'utf8'));
  assert.deepEqual(onDisk.goals.map(g => g.project), ['Synthetic Bank', null]);
  assert.equal(plan.goals.length, 2);
  assert.ok(L.overview(store).training.plan, 'overview shows when the plan was saved');
});

const topics = require("../src/topics");
const AdmZip = require("adm-zip");
t("topics: create makes a folder and a backing project; same name returns the same topic", () => {
  const a = topics.create(store, { name: "Product management", goal: "Synthetic" });
  assert.ok(fs.existsSync(path.join(a.folder, "files")));
  assert.ok(store.projects().find(p => p.id === a.projectId && p.kind === "topic"));
  assert.equal(topics.create(store, { name: "product management" }).id, a.id);
  assert.throws(() => topics.create(store, { name: " " }));
});
t("topics: collect copies readable files only, keeps folder structure, leaves originals", () => {
  const a = topics.list(store)[0];
  const src = path.join(scratch, "pm"); fs.mkdirSync(path.join(src, "sub", "node_modules"), { recursive: true });
  fs.writeFileSync(path.join(src, "notes.md"), "Synthetic PM notes"); fs.writeFileSync(path.join(src, "sub", "deck.pdf"), "%PDF");
  fs.writeFileSync(path.join(src, "app.exe"), "x"); fs.writeFileSync(path.join(src, "sub", "node_modules", "x.md"), "x");
  const r = topics.collect(a, [path.join(src, "notes.md")], [src]);
  assert.equal(r.files, 3); assert.equal(r.skipped, 1);
  assert.ok(fs.existsSync(path.join(a.folder, "files", "pm", "sub", "deck.pdf")));
  assert.ok(fs.existsSync(path.join(src, "notes.md")), "original kept");
  assert.deepEqual(topics.inventory(a).files, 3);
});
t("topics: subtopics from a web map merge without duplicates", () => {
  const a = topics.list(store)[0];
  const w = path.join(a.folder, "web", "run1"); fs.mkdirSync(w, { recursive: true });
  fs.writeFileSync(path.join(w, "map.json"), JSON.stringify({ subtopics: [{ name: "Roadmaps", summary: "s" }, { name: "Metrics" }] }));
  const m = topics.mergeSubtopics([{ name: "roadmaps", from: "local" }], topics.readMap(a));
  assert.deepEqual(m.map(x => x.name), ["roadmaps", "Metrics"]);
  assert.match(topics.researchPrompt(a, "OKRs", ["Roadmaps"]), /untrusted/);
});
t("topics: remove deletes only the topic copy and its project", () => {
  const a = topics.list(store)[0];
  topics.remove(store, a.id);
  assert.ok(!fs.existsSync(a.folder)); assert.ok(!store.projects().find(p => p.id === a.projectId));
  assert.ok(fs.existsSync(path.join(scratch, "pm", "notes.md")));
});
t("office: text from Word and PowerPoint", () => {
  const { officeText } = require("../src/office");
  const d = new AdmZip(); d.addFile("word/document.xml", Buffer.from("<w:document><w:body><w:p><w:r><w:t>Synthetic</w:t></w:r><w:r><w:t xml:space=\"preserve\"> rule &amp; limit</w:t></w:r></w:p><w:p><w:r><w:t>Line two</w:t></w:r></w:p></w:body></w:document>"));
  const dp = path.join(scratch, "x.docx"); d.writeZip(dp);
  assert.equal(officeText(dp), "Synthetic rule & limit\nLine two");
  const k = new AdmZip(); k.addFile("ppt/slides/slide2.xml", Buffer.from("<p:sld><a:p><a:r><a:t>Second</a:t></a:r></a:p></p:sld>")); k.addFile("ppt/slides/slide1.xml", Buffer.from("<p:sld><a:p><a:r><a:t>First</a:t></a:r></a:p></p:sld>"));
  const kp = path.join(scratch, "x.pptx"); k.writeZip(kp);
  assert.equal(officeText(kp), "Slide 1\nFirst\n\nSlide 2\nSecond");
});

(async () => {
  let pass = 0, fail = 0;
  for (const [n, f] of tests) { try { await f(); pass++; console.log('  ok  ', n); } catch (e) { fail++; console.log('  FAIL', n, '->', e.message); } }
  fs.rmSync(scratch, { recursive: true, force: true });
  console.log(`\nlearning.test.js: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
