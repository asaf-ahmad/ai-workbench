// The Learning view: what the local AI knows (the memory index), how its answers do in each area,
// and the topics the user wants it to learn. Read-only over chats and the index; the only things it
// writes are the user's learning goals and the training plan.
const fs = require('fs');
const path = require('path');
const rag = require('./rag');

const GOALS = path.join('learning', 'goals.json');
const TRAIN_DIR = path.join(process.env.LOCALAPPDATA || '', 'AIWorkbench-train');
const READABLE = new Set(['.md', '.txt', '.py', '.js', '.ts', '.tsx', '.jsx', '.java', '.cs', '.go', '.rs', '.rb', '.php', '.c', '.cpp', '.h', '.json', '.yaml', '.yml', '.toml', '.xml', '.html', '.css', '.scss', '.sql', '.sh', '.ps1', '.ipynb', '.csv', '.ini', '.cfg', '.kt', '.swift', '.r', '.tex', '.rst', '.pdf', '.docx', '.pptx']);
const SKIP = new Set(['node_modules', '.git', 'dist', 'build', 'target', '.venv', 'venv', '__pycache__', 'runtime', 'bin', 'obj', 'coverage', 'out']);
const GENERAL = 'General (no project)';

// Files the local AI cannot read (Word, PowerPoint, Excel, images...), counted by extension.
function unreadable(dir) {
  const out = {}; let seen = 0;
  const walk = (d, depth) => {
    if (seen > 3000 || depth > 8) return;
    let es = []; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of es) {
      if (e.name.startsWith('.')) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (!SKIP.has(e.name)) walk(p, depth + 1); continue; }
      seen++;
      const ext = path.extname(e.name).toLowerCase() || '(none)';
      if (!READABLE.has(ext)) out[ext] = (out[ext] || 0) + 1;
    }
  };
  if (dir && fs.existsSync(dir)) walk(dir, 0);
  return out;
}

// Why a checked local answer did not stand: the knowledge wasn't there, or it was and the answer still failed.
function cause(m) {
  const notes = m.notesCount ?? m.notes?.length ?? 0;
  const r = m.check?.reason || '';
  if (!notes || /could not find|was empty/.test(r)) return 'gap';
  return 'answer';
}

function questionBefore(chat, i) {
  for (let j = i - 1; j >= 0; j--) if (chat.messages[j].role === 'user') return chat.messages[j].content;
  return '';
}

function overview(store) {
  const projects = store.projects();
  const pName = id => projects.find(p => p.id === id)?.name;
  const index = store.chatIndex();
  const chatProj = new Map(index.map(c => [c.id, c.projectId]));
  const areas = new Map();
  const area = name => {
    if (!areas.has(name)) areas.set(name, { name, chats: 0, chatPassages: 0, docPassages: 0, files: new Set(), memory: 0, asked: 0, kept: 0, escalated: 0, held: 0, gaps: 0, weak: 0 });
    return areas.get(name);
  };
  for (const p of projects) area(p.name).projectId = p.id;
  for (const c of index) if (!c.agent) area(pName(c.projectId) || GENERAL).chats++;

  // What it knows: every passage in the memory index, grouped by project.
  const chunks = rag.memoryChunks(store);
  for (const c of chunks) {
    if (c.src === 'chat') area(pName(chatProj.get(c.ref)) || GENERAL).chatPassages++;
    else if (c.src === 'doc') { const a = area(pName(c.ref) || GENERAL); a.docPassages++; a.files.add(c.title); }
    else if (c.src === 'project') area(pName(c.ref) || GENERAL).docPassages++;
    else area('claude.ai memory').memory++;
  }

  // How it does: every local answer that was checked.
  const misses = [];
  for (const meta of index) {
    if (meta.agent) continue;
    const chat = store.getChat(meta.id);
    if (!chat) continue;
    chat.messages.forEach((m, i) => {
      if (m.role !== 'assistant' || !m.verify || !m.check) return;
      const a = area(m.area || pName(chat.projectId) || GENERAL);
      a.asked++;
      if (m.check.verdict === 'good') { a.kept++; return; }
      if (m.escalated) a.escalated++; else if (m.check.held) a.held++;
      const why = cause(m);
      if (why === 'gap') a.gaps++; else a.weak++;
      misses.push({ chatId: chat.id, at: m.at, area: a.name, question: questionBefore(chat, i).replace(/\s+/g, ' ').slice(0, 220), cause: why, reason: m.check.reason || '', escalated: !!m.escalated });
    });
  }

  const rows = [...areas.values()].map(a => {
    const p = a.projectId && projects.find(x => x.id === a.projectId);
    const passages = a.chatPassages + a.docPassages + a.memory;
    const rate = a.asked ? a.kept / a.asked : null;
    // Strength: measured answers decide when there are enough; otherwise how much material there is.
    const level = a.asked >= 3 ? (rate >= 0.6 ? 'strong' : rate >= 0.3 ? 'mixed' : 'weak')
      : passages >= 150 ? 'covered' : passages >= 20 ? 'thin' : 'little';
    return { name: a.name, projectId: a.projectId || null, chats: a.chats, chatPassages: a.chatPassages, docPassages: a.docPassages, files: a.files.size, memory: a.memory,
      unreadable: p ? unreadable(p.docsDir || p.path) : {}, asked: a.asked, kept: a.kept, escalated: a.escalated, held: a.held, gaps: a.gaps, weak: a.weak, rate, level, passages };
  }).filter(r => r.passages || r.asked || r.chats).sort((a, b) => b.passages - a.passages);

  const asked = rows.reduce((n, r) => n + r.asked, 0), kept = rows.reduce((n, r) => n + r.kept, 0);
  return {
    built: !!chunks.length, at: (rag.memoryStatus(store) || {}).at || null,
    totals: { passages: chunks.length, areas: rows.length, asked, kept, gaps: misses.filter(m => m.cause === 'gap').length, weak: misses.filter(m => m.cause === 'answer').length },
    rows, misses: misses.sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, 40),
    goals: goals(store), training: training(),
  };
}

// The fine-tuned model and its measured results, if training was run on this laptop.
function training() {
  const read = f => { try { return JSON.parse(fs.readFileSync(path.join(TRAIN_DIR, f), 'utf8')); } catch { return null; } };
  const out = { ran: false };
  try {
    const lines = fs.readFileSync(path.join(TRAIN_DIR, 'data', 'pairs.jsonl'), 'utf8').split('\n').filter(Boolean);
    const by = {};
    for (const l of lines) { try { const j = JSON.parse(l); const k = j.src === 'about-me' ? 'About you' : (j.proj || 'Documents'); by[k] = (by[k] || 0) + 1; } catch { } }
    out.pairs = lines.length;
    out.byArea = Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 12);
  } catch { }
  const ev = read(path.join('run', 'eval.json'));
  if (ev) { out.ran = true; out.trainPairs = ev.train_pairs; }
  const rag3 = read(path.join('run', 'eval-rag.json'));
  if (rag3?.results) out.compare = Object.entries(rag3.results).map(([k, v]) => ({ setup: k, correct: v.correct, total: v.correct + v.wrong + (v.abstain || 0) }));
  const chk = read(path.join('run', 'eval-check-k6-strict.json'));
  if (chk?.m) out.check = chk.m;
  try { out.plan = JSON.parse(fs.readFileSync(path.join(TRAIN_DIR, 'plan.json'), 'utf8')).savedAt; } catch { }
  return out;
}

// How much the memory holds about a topic: search it and summarise what comes back.
async function coverage(store, ollama, topic) {
  // nomic-embed scores loosely related text around 0.5, so only close matches (0.6+) count.
  const all = await rag.searchMemory(store, ollama, topic, 40, 0.45);
  const hits = all.filter(h => h.score >= 0.6), strong = hits.length;
  const by = new Map();
  for (const h of hits) { const k = h.title; const e = by.get(k) || { title: k, src: h.src, n: 0, best: 0 }; e.n++; e.best = Math.max(e.best, h.score); by.set(k, e); }
  const level = strong >= 8 ? 'strong' : strong >= 3 ? 'some' : strong ? 'thin' : 'none';
  return { topic, level, hits: strong, loose: all.length - strong, strong, sources: [...by.values()].sort((a, b) => b.best - a.best).slice(0, 8), at: Date.now() };
}

function goals(store) { return store.readJson(GOALS, []); }
function saveGoals(store, list) { fs.mkdirSync(store.p('learning'), { recursive: true }); store.writeJson(GOALS, list); return list; }
function addGoal(store, { topic, why, projectId, cov }) {
  topic = String(topic || '').trim().slice(0, 200);
  if (!topic) throw new Error('Write the topic first.');
  const list = goals(store);
  list.unshift({ id: 'g' + Date.now().toString(36), topic, why: String(why || '').slice(0, 300), projectId: projectId || null, coverage: cov || null, at: Date.now() });
  return saveGoals(store, list);
}
function removeGoal(store, id) { return saveGoals(store, goals(store).filter(g => g.id !== id)); }
function setCoverage(store, id, cov) { return saveGoals(store, goals(store).map(g => g.id === id ? { ...g, coverage: cov } : g)); }

// Writes the plan the dataset builder reads (training/build-dataset.js --plan). Training itself is run
// on request, never from the app: it takes the GPU for about an hour and a half.
function savePlan(store, taught = []) {
  const projects = store.projects();
  const list = goals(store);
  const plan = { savedAt: Date.now(), goals: [...list.map(g => ({ topic: g.topic, project: projects.find(p => p.id === g.projectId)?.name || null })), ...taught.map(t => ({ topic: t.name, project: null }))] };
  fs.mkdirSync(store.p('learning'), { recursive: true });
  store.writeJson(path.join('learning', 'plan.json'), plan);
  try { fs.mkdirSync(TRAIN_DIR, { recursive: true }); fs.writeFileSync(path.join(TRAIN_DIR, 'plan.json'), JSON.stringify(plan, null, 1)); } catch { }
  return { ...plan, file: path.join(TRAIN_DIR, 'plan.json') };
}

module.exports = { overview, coverage, goals, addGoal, removeGoal, setCoverage, savePlan, cause };
