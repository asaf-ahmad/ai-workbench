// Imports projects and chats from Claude Code, a claude.ai data export, and the Desktop "My Files" folders.
const fs = require('fs');
const path = require('path');
const os = require('os');

const sameDir = (a, b) => a && b && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

function textOf(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.filter(b => b.type === 'text').map(b => b.text).join('\n');
  return '';
}
const isNoise = t => !t || /^\s*<(command|local-command|system-reminder|ide_|bash-)/.test(t) || t.startsWith('Caveat:');

function readHead(file, bytes = 256 * 1024) {
  const fd = fs.openSync(file, 'r');
  try {
    const b = Buffer.alloc(bytes);
    const n = fs.readSync(fd, b, 0, bytes, 0);
    return b.slice(0, n).toString('utf8');
  } finally { fs.closeSync(fd); }
}

function findProject(store, folder, name, source) {
  const existing = store.projects().find(p => sameDir(p.folder, folder));
  return existing || store.upsertProject({ name, folder, source });
}

// Claude Code keeps one .jsonl transcript per session under ~/.claude/projects/<encoded path>/.
function claudeCode(store, skipDir) {
  const root = path.join(os.homedir(), '.claude', 'projects');
  let dirs = [];
  try { dirs = fs.readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory()); } catch { return { projects: 0, sessions: 0 }; }
  const known = new Set(store.chatIndex().map(c => c.sourceId).filter(Boolean));
  let sessions = 0;
  const projects = new Set();
  for (const d of dirs) {
    const dir = path.join(root, d.name);
    for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.jsonl'))) {
      const file = path.join(dir, f);
      if (known.has(file)) continue;
      let cwd = null, title = null, started = null;
      for (const line of readHead(file).split('\n')) {
        if (!line.startsWith('{')) continue;
        let o; try { o = JSON.parse(line); } catch { continue; }
        cwd = cwd || o.cwd;
        started = started || o.timestamp;
        if (!title && o.type === 'user' && !o.isMeta) {
          const t = textOf(o.message?.content).trim();
          if (!isNoise(t)) title = t.replace(/\s+/g, ' ').slice(0, 70);
        }
        if (cwd && title) break;
      }
      if (!cwd || !title || sameDir(cwd, skipDir) || !fs.existsSync(cwd)) continue;
      const proj = findProject(store, cwd, path.basename(cwd) || cwd, 'claude-code');
      projects.add(proj.id);
      const stat = fs.statSync(file);
      store.saveChat({
        id: store.id(), title, projectId: proj.id, agent: true, cwd, source: 'claude-code', sourceId: file,
        claudeSessionId: f.replace(/\.jsonl$/, ''), messages: [], needsLoad: true,
        createdAt: started ? Date.parse(started) : stat.birthtimeMs, updatedAt: stat.mtimeMs,
      });
      sessions++;
    }
  }
  return { projects: projects.size, sessions };
}

// Reads the visible conversation from a Claude Code transcript (text and tool names only).
function loadClaudeCodeTranscript(file, max = 300) {
  const out = [];
  let raw = '';
  try { raw = fs.readFileSync(file, 'utf8'); } catch { return out; }
  for (const line of raw.split('\n')) {
    if (!line.startsWith('{')) continue;
    let o; try { o = JSON.parse(line); } catch { continue; }
    if (o.isSidechain || o.isMeta) continue;
    if (o.type === 'user') {
      const t = textOf(o.message?.content).trim();
      if (!isNoise(t)) out.push({ role: 'user', content: t, at: Date.parse(o.timestamp) || 0 });
    } else if (o.type === 'assistant') {
      const c = o.message?.content || [];
      const t = textOf(c).trim();
      const tools = c.filter(b => b.type === 'tool_use').map(b => ({ name: b.name, detail: '' }));
      const last = out[out.length - 1];
      if (last && last.role === 'assistant') {
        if (t) last.content += (last.content ? '\n\n' : '') + t;
        last.tools.push(...tools);
      } else if (t || tools.length) out.push({ role: 'assistant', content: t, tools, provider: 'claude', model: o.message?.model, status: 'done', at: Date.parse(o.timestamp) || 0 });
    }
  }
  return out.slice(-max);
}

// claude.ai: Settings > Privacy > Export data. Older exports are one data-*.zip with conversations.json and
// projects.json. Newer ones are a manifest plus separate zips: projects-000.zip holds projects/<uuid>.json (one
// project each) and conversations-000.zip holds conversations.json. Either kind can be imported on its own.
function claudeAi(store, zipFile) {
  const AdmZip = require('adm-zip');
  const zip = new AdmZip(zipFile);
  const entry = name => zip.getEntries().find(e => e.entryName.toLowerCase().endsWith(name));
  const parse = e => { try { return JSON.parse(e.getData().toString('utf8')); } catch { return null; } };
  const known = new Map(store.chatIndex().filter(c => c.sourceId).map(c => [c.sourceId, c.id]));
  let chats = 0, projects = 0, updated = 0;
  const projOf = new Map(); // claude.ai project uuid -> local project id

  const pe = entry('projects.json');
  const projectFiles = zip.getEntries().filter(e => /^projects\/[^/]+\.json$/i.test(e.entryName));
  const projectList = [...((pe && parse(pe)) || []), ...projectFiles.map(parse).filter(p => p && p.uuid)];
  for (const p of projectList) {
    const sourceId = 'claude.ai:project:' + p.uuid;
    const existing = store.projects().find(x => x.sourceId === sourceId);
    // A later export refreshes the project's name, instructions and documents.
    const proj = existing ? store.upsertProject({ id: existing.id, name: p.name || existing.name, instructions: ('prompt_template' in p ? p.prompt_template : p.description) || '' })
      : store.upsertProject({ name: p.name || 'claude.ai project', folder: null, source: 'claude.ai', sourceId, instructions: p.prompt_template || p.description || '' });
    projOf.set(p.uuid, proj.id);
    const docsDir = store.p('docs', proj.id);
    // The documents folder mirrors the export: replaced as a whole, so documents deleted on claude.ai go too.
    fs.rmSync(docsDir, { recursive: true, force: true });
    fs.mkdirSync(docsDir, { recursive: true });
    const used = new Set();
    for (const d of p.docs || []) {
      let name = String(d.filename || 'document.txt').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/^\.+/, '_').replace(/[. ]+$/, '').slice(0, 150) || 'document.txt';
      if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)) name = '_' + name;
      const ext = path.extname(name), stem = name.slice(0, name.length - ext.length);
      for (let n = 2; used.has(name.toLowerCase()); n++) name = `${stem} (${n})${ext}`;
      used.add(name.toLowerCase());
      try { fs.writeFileSync(path.join(docsDir, name), d.content || ''); } catch { }
    }
    store.upsertProject({ id: proj.id, docsDir });
    if (!existing) projects++;
  }

  const ce = entry('conversations.json');
  for (const c of (ce && parse(ce)) || []) {
    const sourceId = 'claude.ai:chat:' + c.uuid;
    const messages = (c.chat_messages || []).map(m => {
      let t = m.text || textOf(m.content);
      for (const a of m.attachments || []) if (a.extracted_content) t += `\n\n[Attached file: ${a.file_name}]\n${String(a.extracted_content).slice(0, 20000)}`;
      return { role: m.sender === 'human' ? 'user' : 'assistant', content: t, provider: m.sender === 'human' ? undefined : 'claude', status: 'done', at: Date.parse(m.created_at) || 0, imported: true };
    }).filter(m => m.content);
    if (!messages.length) continue;
    const puid = c.project_uuid || c.project?.uuid;
    // The project may have come in an earlier zip (newer exports put projects in their own zip).
    const projectId = projOf.get(puid) || (puid && store.projects().find(x => x.sourceId === 'claude.ai:project:' + puid)?.id) || null;
    if (known.has(sourceId)) {
      // Already imported: update it only if claude.ai has newer messages.
      const old = store.getChat(known.get(sourceId));
      if (!old) continue;
      // Messages from claude.ai are replaced by the export's; messages the user added in AI Workbench are kept
      // after them. Older imports have no 'imported' flag; their messages have status 'done', no model and no attachments list.
      const fromExport = m => m.imported || (m.status === 'done' && !m.model && !('attachments' in m) && (m.role === 'user' ? m.provider === undefined : m.provider === 'claude'));
      const oldExport = (old.messages || []).filter(fromExport);
      const local = (old.messages || []).filter(m => !fromExport(m));
      const changed = messages.length !== oldExport.length || messages.some((m, i) => m.content !== oldExport[i]?.content) || (c.name && c.name !== old.title);
      if (changed) { store.saveChat({ ...old, title: c.name || old.title, messages: [...messages, ...local], projectId: old.projectId || projectId, updatedAt: Math.max(old.updatedAt || 0, Date.parse(c.updated_at) || 0) || Date.now() }); updated++; }
      continue;
    }
    store.saveChat({
      id: store.id(), title: c.name || messages[0].content.slice(0, 60), projectId, source: 'claude.ai', sourceId, messages,
      createdAt: Date.parse(c.created_at) || Date.now(), updatedAt: Date.parse(c.updated_at) || Date.now(),
    });
    chats++;
  }
  // memories-000.zip: what claude.ai remembers about the user (overall and per project). Kept for the local AI.
  const memFiles = zip.getEntries().filter(e => /^memories\/[^/]+\.json$/i.test(e.entryName)).map(parse).filter(Boolean);
  let memory = 0;
  if (memFiles.length) {
    const m = { conversations_memory: memFiles.map(x => x.conversations_memory).filter(Boolean).join('\n\n'), project_memories: Object.assign({}, ...memFiles.map(x => x.project_memories || {})), at: Date.now() };
    store.writeJson('claudeai-memory.json', m); memory = 1;
  }
  if (!pe && !ce && !projectFiles.length && !memFiles.length) throw new Error('This zip has no conversations.json or projects. Use the export from claude.ai Settings > Privacy > Export data (the conversations and projects zips).');
  return memory ? { chats, projects, updated, memory } : { chats, projects, updated };
}

function myFilesRoots() {
  const h = os.homedir();
  return [path.join(h, 'OneDrive', 'Desktop', 'My Files'), path.join(h, 'Desktop', 'My Files')].filter(p => fs.existsSync(p));
}

// Folders under My Files, two levels deep, as candidates for projects.
function myFilesSuggest(store) {
  const out = [];
  const have = store.projects();
  const list = dir => { try { return fs.readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory() && !d.name.startsWith('.')); } catch { return []; } };
  for (const root of myFilesRoots()) for (const a of list(root)) {
    const pa = path.join(root, a.name);
    out.push({ path: pa, name: a.name, depth: 1, added: have.some(p => sameDir(p.folder, pa)) });
    for (const b of list(pa)) {
      const pb = path.join(pa, b.name);
      out.push({ path: pb, name: b.name, parent: a.name, depth: 2, added: have.some(p => sameDir(p.folder, pb)) });
    }
  }
  return out;
}

function addFolders(store, folders) {
  return folders.filter(f => fs.existsSync(f)).map(f => findProject(store, f, path.basename(f), 'folder'));
}

module.exports = { claudeCode, loadClaudeCodeTranscript, claudeAi, myFilesSuggest, addFolders };
