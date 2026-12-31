// A small local search index: project files are split into chunks and embedded on the GPU by Ollama.
// Used to give the local model project knowledge, and to send Claude only the relevant parts.
const fs = require('fs');
const path = require('path');
const { pdfText } = require('./pdf');
const { officeText, isOffice } = require('./office');

const EXT = new Set(['.md', '.txt', '.py', '.js', '.ts', '.tsx', '.jsx', '.java', '.cs', '.go', '.rs', '.rb', '.php', '.c', '.cpp', '.h', '.json', '.yaml', '.yml', '.toml', '.xml', '.html', '.css', '.scss', '.sql', '.sh', '.ps1', '.ipynb', '.csv', '.ini', '.cfg', '.kt', '.swift', '.r', '.tex', '.rst', '.env.example']);
const SKIP = new Set(['node_modules', '.git', 'dist', 'build', 'target', '.venv', 'venv', '__pycache__', '.angular', '.next', 'runtime', 'bin', 'obj', '.idea', '.vscode', 'coverage', 'out']);
const MAX_FILES = 600, MAX_SIZE = 300 * 1024, CHUNK = 1200, OVERLAP = 150;

function walk(dir, files = [], depth = 0) {
  if (files.length >= MAX_FILES || depth > 8) return files;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return files; }
  for (const e of entries) {
    if (files.length >= MAX_FILES) break;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!SKIP.has(e.name) && !e.name.startsWith('.')) walk(p, files, depth + 1); }
    else {
      const ext = path.extname(e.name).toLowerCase();
      const limit = ext === '.pdf' || ext === '.docx' || ext === '.pptx' ? 30 * 1024 * 1024 : MAX_SIZE;
      if (EXT.has(ext) || ext === '.pdf' || ext === '.docx' || ext === '.pptx') try { if (fs.statSync(p).size <= limit) files.push(p); } catch { }
    }
  }
  return files;
}

function chunks(text) {
  const out = [];
  for (let i = 0; i < text.length; i += CHUNK - OVERLAP) out.push(text.slice(i, i + CHUNK));
  return out;
}

const norm = v => { const n = Math.hypot(...v) || 1; return v.map(x => Math.round((x / n) * 1e4) / 1e4); };

async function index(store, ollama, settings, project, onProgress) {
  const root = project.folder || project.docsDir;
  if (!root || !fs.existsSync(root)) throw new Error('This project has no folder or documents to index.');
  const files = walk(root);
  const items = [];
  for (const f of files) {
    let t = '';
    try { t = f.toLowerCase().endsWith('.pdf') ? (await pdfText(f, 200)).text : isOffice(f) ? officeText(f) : fs.readFileSync(f, 'utf8'); } catch { continue; }
    if (t.includes('\u0000')) continue;
    for (const c of chunks(t)) if (c.trim().length > 40) items.push({ file: path.relative(root, f), text: c });
  }
  const out = [];
  for (let i = 0; i < items.length; i += 16) {
    const batch = items.slice(i, i + 16);
    const vecs = await ollama.embed(settings.embedModel, batch.map(b => 'search_document: ' + b.text));
    batch.forEach((b, j) => out.push({ ...b, v: norm(vecs[j]) }));
    onProgress({ projectId: project.id, done: Math.min(i + 16, items.length), total: items.length });
  }
  store.writeJson(path.join('index', project.id + '.json'), { model: settings.embedModel, at: Date.now(), chunks: out });
  return { files: files.length, chunks: out.length };
}

async function search(store, ollama, settings, projectId, query, k = 5) {
  const idx = store.readJson(path.join('index', projectId + '.json'), null);
  if (!idx || !idx.chunks.length) return [];
  const [q] = await ollama.embed(idx.model, ['search_query: ' + query]);
  const qv = norm(q);
  return idx.chunks
    .map(c => ({ file: c.file, text: c.text, score: c.v.reduce((s, x, i) => s + x * qv[i], 0) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, k)
    .filter(c => c.score > 0.35);
}

function status(store, projectId) {
  const idx = store.readJson(path.join('index', projectId + '.json'), null);
  return idx ? { chunks: idx.chunks.length, at: idx.at, files: new Set(idx.chunks.map(c => c.file)).size } : null;
}

// ---------- Memory: one index over everything (all chats, all projects' documents, claude.ai memory) ----------
// Lets the local model answer from everything you have discussed with Claude, so fewer questions need Claude.
// Vectors are stored as Int8 in base64 (about 1 KB per passage). Unchanged passages keep their vectors on rebuild.
const crypto = require('crypto');
const MEM_FILE = path.join('index', 'memory.json');
const toB64 = v => Buffer.from(Int8Array.from(norm(v), x => Math.max(-127, Math.min(127, Math.round(x * 127)))).buffer).toString('base64');
// Copy out exactly this vector's bytes: small Buffers share one pooled ArrayBuffer.
const fromB64 = b => { const buf = Buffer.from(b, 'base64'); return new Int8Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length)); };
const hash = t => crypto.createHash('sha1').update(t).digest('hex').slice(0, 16);
let memCache = null; // { at, chunks, vecs }

function memorySources(store) {
  const out = [];
  // Chats: each question with its answer is one passage.
  for (const meta of store.chatIndex()) {
    const c = store.getChat(meta.id);
    if (!c || c.agent) continue;
    const proj = c.projectId ? store.project(c.projectId)?.name : null;
    const msgs = (c.messages || []).filter(m => m.content && !m.hidden && !m.error);
    for (let i = 0; i < msgs.length; i++) {
      if (msgs[i].role !== 'user') continue;
      const a = msgs[i + 1]?.role === 'assistant' ? msgs[i + 1].content.replace(/<think>[\s\S]*?<\/think>/g, '') : '';
      const text = `Chat "${c.title || ''}"${proj ? ' (project ' + proj + ')' : ''}, ${new Date(msgs[i].at || c.createdAt || 0).toISOString().slice(0, 10)}\nUser: ${msgs[i].content.slice(0, 700)}\nAnswer: ${a.slice(0, 1100)}`;
      if (text.length > 120) out.push({ src: 'chat', ref: c.id, title: c.title || 'chat', text });
    }
  }
  // Project documents, and project instructions.
  for (const p of store.projects()) {
    if (p.instructions && p.instructions.length > 80) out.push({ src: 'project', ref: p.id, title: p.name + ' (instructions)', text: `Project "${p.name}" instructions:\n${p.instructions.slice(0, 2400)}` });
    const idx = store.readJson(path.join('index', p.id + '.json'), null);
    if (idx && idx.chunks?.length) { for (const c of idx.chunks) out.push({ src: 'doc', ref: p.id, title: `${p.name} / ${c.file}`, text: c.text }); continue; }
    if (!p.docsDir || !fs.existsSync(p.docsDir)) continue;
    for (const f of walk(p.docsDir)) {
      if (f.toLowerCase().endsWith('.pdf')) continue;
      let t = ''; try { t = isOffice(f) ? officeText(f) : fs.readFileSync(f, 'utf8'); } catch { continue; }
      if (t.includes('\u0000')) continue;
      for (const c of chunks(t)) if (c.trim().length > 80) out.push({ src: 'doc', ref: p.id, title: `${p.name} / ${path.basename(f)}`, text: c });
    }
  }
  // claude.ai memory (what Claude remembers about you), from the export.
  const mem = store.readJson('claudeai-memory.json', null);
  if (mem) {
    const parts = [['claude.ai memory', mem.conversations_memory], ...Object.entries(mem.project_memories || {}).map(([uuid, t]) => [`claude.ai memory, project ${store.projects().find(p => p.sourceId === 'claude.ai:project:' + uuid)?.name || uuid}`, t])];
    for (const [title, t] of parts) for (const c of chunks(String(t || ''))) if (c.trim().length > 80) out.push({ src: 'memory', ref: null, title, text: c });
  }
  return out;
}

async function indexMemory(store, ollama, settings, onProgress = () => { }) {
  const old = store.readJson(MEM_FILE, null);
  const reuse = new Map(old && old.model === settings.embedModel ? old.chunks.map(c => [c.h, c.v]) : []);
  const items = memorySources(store).slice(0, 40000).map(x => ({ ...x, h: hash(x.text) }));
  const todo = items.filter(x => !reuse.has(x.h));
  for (let i = 0; i < todo.length; i += 32) {
    const batch = todo.slice(i, i + 32);
    const vecs = await ollama.embed(settings.embedModel, batch.map(b => 'search_document: ' + b.text));
    batch.forEach((b, j) => reuse.set(b.h, toB64(vecs[j])));
    onProgress({ done: Math.min(i + 32, todo.length), total: todo.length });
  }
  const out = items.map(x => ({ src: x.src, ref: x.ref, title: x.title, text: x.text, h: x.h, v: reuse.get(x.h) }));
  store.writeJson(MEM_FILE, { model: settings.embedModel, at: Date.now(), chunks: out });
  memCache = null;
  return { chunks: out.length, embedded: todo.length, sources: { chats: out.filter(c => c.src === 'chat').length, docs: out.filter(c => c.src === 'doc').length, memory: out.filter(c => c.src === 'memory').length } };
}

function loadMemory(store) {
  let st; try { st = fs.statSync(store.p(MEM_FILE)); } catch { return null; }
  if (memCache && memCache.mtime === st.mtimeMs) return memCache;
  const idx = store.readJson(MEM_FILE, null);
  if (!idx || !idx.chunks?.length) return null;
  memCache = { mtime: st.mtimeMs, model: idx.model, at: idx.at, chunks: idx.chunks.map(({ v, ...c }) => c), vecs: idx.chunks.map(c => fromB64(c.v)) };
  return memCache;
}

async function searchMemory(store, ollama, query, k = 5, minScore = 0.5) {
  const m = loadMemory(store);
  if (!m) return [];
  const [q] = await ollama.embed(m.model, ['search_query: ' + query]);
  const qv = norm(q);
  const scored = [];
  for (let i = 0; i < m.vecs.length; i++) {
    const v = m.vecs[i]; let s = 0;
    for (let j = 0; j < v.length; j++) s += v[j] * qv[j];
    scored.push([s / 127, i]);
  }
  scored.sort((a, b) => b[0] - a[0]);
  return scored.slice(0, k).filter(([s]) => s >= minScore).map(([s, i]) => ({ ...m.chunks[i], score: Math.round(s * 1000) / 1000 }));
}

function memoryStatus(store) {
  const m = loadMemory(store);
  if (!m) return null;
  const n = src => m.chunks.filter(c => c.src === src).length;
  return { chunks: m.chunks.length, at: m.at, chats: n('chat'), docs: n('doc'), memory: n('memory') + n('project') };
}

const memoryChunks = store => loadMemory(store)?.chunks || [];
module.exports = { index, search, status, indexMemory, searchMemory, memoryStatus, memorySources, memoryChunks };
