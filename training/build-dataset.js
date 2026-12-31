// Builds a fine-tuning dataset from the user's own claude.ai export: project documents and the messages
// the user wrote. Claude's replies and Claude-written memory are NOT used (Anthropic's terms forbid
// training models on Claude outputs). Question/answer pairs are written by the LOCAL model via Ollama.
//
// Run: node build-dataset.js <downloads folder> <output folder> [docChunks=450]
// Focus: PLAN=<plan.json> (saved from the app's Learning page) keeps only documents from the planned projects
// and passages that mention the planned topics.
// Resumable: finished sources are recorded in <out>/done.json and skipped on the next run.
const fs = require('fs');
const path = require('path');
const AdmZip = require(path.join(__dirname, '..', 'desktop', 'node_modules', 'adm-zip'));

const [src = path.join(process.env.USERPROFILE, 'Downloads'), out = path.join(process.env.LOCALAPPDATA, 'AIWorkbench-train', 'data'), docTarget = '450'] = process.argv.slice(2);
const MODEL = process.env.GEN_MODEL || 'qwen3:4b-instruct';
const OLLAMA = 'http://127.0.0.1:11434';
fs.mkdirSync(out, { recursive: true });
const pairsFile = path.join(out, 'pairs.jsonl');
const doneFile = path.join(out, 'done.json');
const done = new Set(fs.existsSync(doneFile) ? JSON.parse(fs.readFileSync(doneFile, 'utf8')) : []);
const log = (...a) => { const l = `[${new Date().toLocaleTimeString()}] ${a.join(' ')}`; console.log(l); fs.appendFileSync(path.join(out, 'build.log'), l + '\n'); };

const TEXT_EXT = /\.(md|txt|docx|pptx|pdf|csv)$/i;
function chunks(text, size = 2400) {
  const paras = text.replace(/\r/g, '').split(/\n{2,}/);
  const res = []; let cur = '';
  for (const p of paras) {
    if ((cur + '\n\n' + p).length > size && cur) { res.push(cur); cur = ''; }
    cur = cur ? cur + '\n\n' + p : p;
    while (cur.length > size * 1.5) { res.push(cur.slice(0, size)); cur = cur.slice(size); }
  }
  if (cur.trim()) res.push(cur);
  return res.filter(c => c.replace(/\s/g, '').length > 300);
}
// Deterministic sample spread across projects: round-robin, then evenly spaced within each project.
function sample(groups, target) {
  const picked = [];
  const per = groups.map(g => ({ g, i: 0, step: 1 }));
  let budget = target;
  const fair = Math.max(1, Math.floor(target / groups.length));
  for (const p of per) { const n = Math.min(p.g.items.length, fair); p.take = n; budget -= n; }
  // Hand the leftover budget to the larger projects in proportion to their size.
  const rest = per.filter(p => p.g.items.length > p.take); const restTotal = rest.reduce((n, p) => n + p.g.items.length - p.take, 0);
  for (const p of rest) p.take += Math.floor(budget * (p.g.items.length - p.take) / Math.max(1, restTotal));
  for (const p of per) { const s = p.g.items.length / Math.max(1, p.take); for (let k = 0; k < p.take; k++) picked.push(p.g.items[Math.floor(k * s)]); }
  return picked;
}

async function gen(prompt) {
  const r = await fetch(OLLAMA + '/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: MODEL, stream: false, format: 'json', options: { temperature: 0.3, num_ctx: 6144 }, messages: [{ role: 'user', content: prompt }] }) });
  if (!r.ok) throw new Error('ollama ' + r.status);
  const j = await r.json();
  try { return JSON.parse(j.message.content); } catch { return null; }
}
const clean = s => String(s || '').trim();
function keep(pairs, meta) {
  let n = 0;
  for (const p of Array.isArray(pairs) ? pairs : []) {
    const q = clean(p && p.q), a = clean(p && p.a);
    if (q.length < 12 || a.length < 20 || a.length > 1800) continue;
    fs.appendFileSync(pairsFile, JSON.stringify({ q, a, ...meta }) + '\n'); n++;
  }
  return n;
}

const DOC_PROMPT = (proj, file, text) => `You are building study questions from the user's own document.
Project: "${proj}". File: "${file}".

Write 3 question-and-answer pairs that someone working on this project would ask.
Rules:
- Every answer must be fully supported by the excerpt. Do not add facts that are not in it.
- Questions must stand alone: name the project, product, client or topic instead of saying "this document".
- Answers: 1-5 sentences, plain and specific (names, numbers, rules, steps from the text).
- Never expand an acronym unless the excerpt spells it out.
Return JSON only: {"pairs":[{"q":"...","a":"..."}]}

Excerpt:
"""
${text}
"""`;
const ME_PROMPT = text => `Below are messages the user wrote to an assistant. Find lasting facts about the user:
their job and role, employer and clients, projects, products they build, skills and tools, goals, plans,
preferences for how work should be done, and personal context they chose to share.

Write up to 5 question-and-answer pairs. The question is asked BY the user about themselves and the answer
speaks TO the user ("You ..."). Make every question specific to its fact, naming the project, product, client
or tool (e.g. "What does the ACDS I'm designing use to classify expenses?"), never a generic question such as
"What is my role?" or "What are my goals?".
Rules: only facts clearly stated in the messages; never expand an acronym unless the messages spell it out; skip one-off tasks, passwords, account numbers, phone numbers,
email addresses and other secrets; if there are no lasting facts, return {"pairs":[]}.
Return JSON only: {"pairs":[{"q":"...","a":"..."}]}

Messages:
"""
${text}
"""`;

(async () => {
  const t0 = Date.now();
  // ---- documents ----
  const pz = new AdmZip(path.join(src, 'projects-000.zip'));
  const groups = [];
  for (const e of pz.getEntries()) {
    if (!e.entryName.endsWith('.json')) continue;
    const p = JSON.parse(e.getData().toString('utf8'));
    const items = [];
    if (clean(p.prompt_template).length > 300) items.push({ id: `${p.uuid}:instructions`, proj: p.name, file: 'project instructions', text: p.prompt_template.slice(0, 3000) });
    for (const d of p.docs || []) {
      if (!TEXT_EXT.test(d.filename || '')) continue;
      chunks(d.content || '').forEach((c, i) => items.push({ id: `${d.uuid}:${i}`, proj: p.name, file: d.filename, text: c }));
    }
    if (items.length) groups.push({ name: p.name, items });
  }
  const planFile = process.env.PLAN;
  if (planFile) {
    const plan = JSON.parse(fs.readFileSync(planFile, "utf8"));
    const projs = new Set(plan.goals.map(g => g.project).filter(Boolean));
    const words = plan.goals.map(g => g.topic.toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 3));
    const hit = t => { const l = t.toLowerCase(); return words.some(ws => ws.length && ws.filter(w => l.includes(w)).length >= Math.min(2, ws.length)); };
    for (const g of groups) if (!projs.has(g.name)) g.items = g.items.filter(it => hit(it.text));
    for (let i = groups.length - 1; i >= 0; i--) if (!groups[i].items.length) groups.splice(i, 1);
    log(`plan: ${plan.goals.length} topics, ${projs.size} projects`);
  }
  const docs = sample(groups, Number(docTarget));
  log(`documents: ${groups.reduce((n, g) => n + g.items.length, 0)} passages in ${groups.length} projects; using ${docs.length}`);

  // ---- the user's own messages ----
  const cz = new AdmZip(path.join(src, 'conversations-000.zip'));
  const convs = JSON.parse(cz.getEntries().find(e => e.entryName.endsWith('conversations.json')).getData().toString('utf8'));
  const batches = []; let cur = '', curId = 0;
  for (const c of convs) for (const m of c.chat_messages || []) {
    if (m.sender !== 'human') continue;
    const t = clean(m.text || (m.content || []).map(x => x.text || '').join(''));
    if (t.length < 60) continue;
    cur += `\n---\n${t.slice(0, 2500)}`;
    if (cur.length > 6000) { batches.push({ id: `me:${curId++}`, text: cur }); cur = ''; }
  }
  if (cur) batches.push({ id: `me:${curId++}`, text: cur });
  log(`your messages: ${batches.length} batches`);

  const jobs = [...batches.map(b => ({ ...b, kind: 'me' })), ...docs.map(d => ({ ...d, kind: 'doc' }))].filter(j => !done.has(j.id));
  let total = 0, i = 0;
  for (const j of jobs) {
    i++;
    try {
      const r = await gen(j.kind === 'me' ? ME_PROMPT(j.text) : DOC_PROMPT(j.proj, j.file, j.text));
      total += keep(r && r.pairs, j.kind === 'me' ? { src: 'about-me' } : { src: 'doc', proj: j.proj, file: j.file });
      done.add(j.id); fs.writeFileSync(doneFile, JSON.stringify([...done]));
    } catch (e) { log('failed', j.id, e.message); }
    if (i % 20 === 0) log(`${i}/${jobs.length} done, ${total} pairs, ${Math.round((Date.now() - t0) / 60000)} min`);
  }
  log(`finished: ${total} new pairs in ${Math.round((Date.now() - t0) / 60000)} min -> ${pairsFile}`);
})();
