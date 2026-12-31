// Local storage for chats, projects, settings and usage. Everything lives in the app's
// user-data folder (%APPDATA%\AI Workbench), not in the synced project folder.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DEFAULTS = {
  smartRouting: true, answerCheck: 'local', checkModel: '', autoEscalate: true, escalateMaxPlanPct: 75, useMemory: true, autoIndexMemory: true,
  gpuTempLimit: 85, gpuMinFreeMB: 3500, localKeepAlive: '10m',
  claudePath: '',
  ollamaUrl: 'http://127.0.0.1:11434',
  localModel: 'qwen3:4b-instruct', // measured best with memory (see training/eval.js)
  embedModel: 'nomic-embed-text',
  localCtx: 8192,
  claudeLight: 'claude-haiku-5-5',
  claudeHeavy: 'claude-sonnet-5-5',
  claudeTop: 'claude-opus-5-5',
  routerPreference: 'balanced', // local | balanced | claude
  slimAttachments: true,
  slimThreshold: 12000,
  agentPermission: 'acceptEdits', // plan | default | acceptEdits | bypassPermissions
  maxAgents: 4,
  voiceQuality: 'standard', // standard (Whisper base, 133 MB) | high (Whisper small, 390 MB)
  voiceLanguage: 'english', // or 'auto', 'hindi', ...
  voiceAutoSend: false,
  autoImportClaudeAi: true,
  teamLearning: true,
  startWithWindows: false,
  allowedCommands: 'node --test, npm test, npm run test, npx jest, npx vitest, python -m pytest, pytest, git status, git diff, git log',
  localSystemPrompt: 'You are a helpful, accurate assistant running locally on the user\'s laptop. Answer clearly and concisely. Use Markdown. If you are not sure, say so.',
  claudeChatSystem: 'You are Claude, used through the user\'s personal AI Workbench app. Be clear and concise. Use Markdown.',
};

class Store {
  constructor(dir) {
    this.dir = dir;
    for (const d of ['chats', 'index', 'docs', 'claude-chat', 'models']) fs.mkdirSync(path.join(dir, d), { recursive: true });
  }
  p(...a) { return path.join(this.dir, ...a); }
  readJson(f, def) { try { return JSON.parse(fs.readFileSync(this.p(f), 'utf8')); } catch { return def; } }
  writeJson(f, v) {
    const target = this.p(f), tmp = target + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(v));
    fs.renameSync(tmp, target);
  }
  id() { return crypto.randomUUID(); }

  settings() { return { ...DEFAULTS, ...this.readJson('settings.json', {}) }; }
  saveSettings(s) {
    const clean = {};
    for (const k of Object.keys(DEFAULTS)) if (s[k] !== undefined) clean[k] = typeof DEFAULTS[k] === 'number' ? Number(s[k]) || DEFAULTS[k] : s[k];
    this.writeJson('settings.json', { ...this.readJson('settings.json', {}), ...clean });
    return this.settings();
  }

  projects() { return this.readJson('projects.json', []); }
  saveProjects(list) { this.writeJson('projects.json', list); }
  project(id) { return this.projects().find(p => p.id === id) || null; }
  upsertProject(p) {
    const list = this.projects();
    const i = list.findIndex(x => x.id === p.id);
    if (i >= 0) list[i] = { ...list[i], ...p }; else list.push({ id: this.id(), createdAt: Date.now(), instructions: '', ...p });
    this.saveProjects(list);
    return i >= 0 ? list[i] : list[list.length - 1];
  }
  deleteProject(id) {
    this.saveProjects(this.projects().filter(p => p.id !== id));
    for (const c of this.chatIndex().filter(c => c.projectId === id)) this.deleteChat(c.id);
    try { fs.rmSync(this.p('index', id + '.json'), { force: true }); } catch { }
  }

  chatIndex() { return this.readJson('chats.json', []); }
  getChat(id) { return this.readJson(path.join('chats', id + '.json'), null); }
  saveChat(c) {
    this.writeJson(path.join('chats', c.id + '.json'), c);
    const meta = { id: c.id, title: c.title, projectId: c.projectId || null, agent: !!c.agent, source: c.source || 'local', updatedAt: c.updatedAt || Date.now(), permissionMode: c.permissionMode, sourceId: c.sourceId, teamId: c.teamId || null };
    const list = this.chatIndex().filter(x => x.id !== c.id);
    list.unshift(meta);
    list.sort((a, b) => b.updatedAt - a.updatedAt);
    this.writeJson('chats.json', list);
  }
  deleteChat(id) {
    this.writeJson('chats.json', this.chatIndex().filter(x => x.id !== id));
    try { fs.rmSync(this.p('chats', id + '.json'), { force: true }); } catch { }
  }

  addUsage(kind, u) {
    const all = this.readJson('usage.json', { days: {}, limits: null });
    const d = new Date().toLocaleDateString('en-CA');
    const day = all.days[d] || (all.days[d] = { claude: { calls: 0 }, local: { calls: 0 } });
    const t = day[kind] || (day[kind] = { calls: 0 });
    t.calls++;
    for (const [k, v] of Object.entries(u || {})) if (typeof v === 'number') t[k] = (t[k] || 0) + v;
    this.writeJson('usage.json', all);
  }
  setLimits(l) {
    const all = this.readJson('usage.json', { days: {}, limits: null });
    all.limits = { ...l, at: Date.now() };
    this.writeJson('usage.json', all);
  }
  usageSummary() {
    const all = this.readJson('usage.json', { days: {}, limits: null });
    const today = new Date().toLocaleDateString('en-CA');
    const sum = (days) => {
      const r = { claude: { calls: 0, in: 0, out: 0, cacheR: 0, cacheW: 0, cost: 0 }, local: { calls: 0, in: 0, out: 0 }, routing: { calls: 0, kept: 0, escalated: 0, held: 0 } };
      for (const d of days) for (const k of ['claude', 'local', 'routing']) for (const [f, v] of Object.entries(d[k] || {})) r[k][f] = (r[k][f] || 0) + v;
      return r;
    };
    const week = Object.entries(all.days).filter(([d]) => (Date.now() - new Date(d).getTime()) < 7 * 864e5).map(([, v]) => v);
    return { today: sum(all.days[today] ? [all.days[today]] : []), week: sum(week), limits: all.limits };
  }
}

module.exports = { Store, DEFAULTS };
