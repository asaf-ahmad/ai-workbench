// `api` is the global the preload script exposes.
const esc = window.md.esc;
const $ = s => document.querySelector(s);
const main = $('#main');

const S = {
  settings: {}, chats: [], projects: [], usage: null, gpu: null, ollama: null, claudePath: null,
  running: new Set(), tab: 'chats', view: 'home', chat: null, projectId: null, attach: [], filter: '', notes: {}, pull: {}, indexing: {},
  team: { agents: [], teams: [], proposals: [], history: [], skills: [] }, schedules: [], drawer: null, voiceNote: '',
};

// ---------- helpers ----------
let toastTimer;
function toast(text, err) {
  const t = $('#toast');
  t.textContent = text;
  t.className = 'show' + (err ? ' err' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = ''), err ? 7000 : 4500);
}
async function call(ch, args) {
  try { return await api.invoke(ch, args); }
  catch (e) { toast(String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), true); throw e; }
}
const fmt = n => n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(Math.round(n || 0));
const ago = t => { const s = (Date.now() - t) / 1000; return s < 60 ? 'now' : s < 3600 ? Math.floor(s / 60) + 'm' : s < 86400 ? Math.floor(s / 3600) + 'h' : Math.floor(s / 86400) + 'd'; };
const agoText = t => { const a = ago(t); return a === 'now' ? 'just now' : a + ' ago'; };
const dur = ms => { const s = Math.round(ms / 1000); return s < 60 ? s + 's' : Math.floor(s / 60) + 'm ' + (s % 60) + 's'; };
const when = t => t ? new Date(t).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
const projectName = id => S.projects.find(p => p.id === id)?.name || '';
const shortModel = m => String(m || '').replace(/^claude-/, '').replace(/-(\d+)-(\d+)$/, ' $1.$2');
const pct = v => v == null ? null : Math.round(v * 100);
const barCls = p => p >= 85 ? 'err' : p >= 65 ? 'warn' : '';
const agentOf = id => S.team.agents.find(a => a.id === id || 'team-' + a.id === id);
const teamOf = id => S.team.teams.find(t => t.id === id);
const teamsOfAgent = id => S.team.teams.filter(t => t.lead === id || t.members.includes(id));
const avatar = (a, color, size = '') => `<span class="av ${size}" style="--c:${esc(color || teamsOfAgent(a?.id)[0]?.color || '#156A6A')}">${esc(a?.icon || '•')}</span>`;
const MIC = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-2.08A7 7 0 0 0 19 12h-2Z"/></svg>';
const TOOLSETS = [
  ['read', 'Read files only', ['Read', 'Grep', 'Glob']],
  ['research', 'Read files and the web', ['Read', 'Grep', 'Glob', 'WebSearch', 'WebFetch']],
  ['write', 'Read and write files', ['Read', 'Grep', 'Glob', 'Write', 'Edit']],
  ['write-web', 'Write files and use the web', ['Read', 'Grep', 'Glob', 'Write', 'Edit', 'WebSearch', 'WebFetch']],
  ['code', 'Write files and run commands', ['Read', 'Grep', 'Glob', 'Write', 'Edit', 'Bash']],
  ['full', 'Everything', null],
];
const toolsetOf = tools => {
  if (!Array.isArray(tools)) return 'full';
  const key = [...tools].sort().join();
  return TOOLSETS.find(([, , t]) => t && [...t].sort().join() === key)?.[0] || 'custom';
};

// ---------- sidebar ----------
function renderSide() {
  document.querySelectorAll('.tab').forEach(b => b.classList.toggle('on', b.dataset.tab === S.tab));
  document.querySelectorAll('[data-go]').forEach(b => b.classList.toggle('on', b.dataset.go === S.view));
  const f = S.filter.toLowerCase();
  const list = $('#list');
  if (S.tab === 'chats') {
    const chats = S.chats.filter(c => !c.agent && (!f || c.title.toLowerCase().includes(f)));
    const groups = { Today: [], 'Last 7 days': [], Older: [] };
    for (const c of chats) groups[Date.now() - c.updatedAt < 864e5 ? 'Today' : Date.now() - c.updatedAt < 7 * 864e5 ? 'Last 7 days' : 'Older'].push(c);
    list.innerHTML = Object.entries(groups).filter(([, v]) => v.length).map(([g, v]) => `<div class="group">${g}</div>` + v.map(c => `
      <div class="item ${S.chat?.id === c.id ? 'on' : ''}" data-chat="${c.id}">
        <span class="dot ${S.running.has(c.id) ? 'run' : ''}"></span>
        <span class="t">${esc(c.title)}</span>
        <span class="sub">${c.source === 'claude.ai' ? 'claude.ai' : c.projectId ? esc(projectName(c.projectId)).slice(0, 12) : ''}</span>
      </div>`).join('')).join('') || '<div class="muted small" style="padding:10px">No chats yet.</div>';
  } else {
    const ps = S.projects.filter(p => !f || p.name.toLowerCase().includes(f)).sort((a, b) => a.name.localeCompare(b.name));
    list.innerHTML = `<div class="item" id="addFolder"><span class="t muted">+ Add a folder as a project</span></div>` + ps.map(p => {
      const agents = S.chats.filter(c => c.projectId === p.id && c.agent);
      const busy = agents.some(a => S.running.has(a.id));
      const teams = (p.teams || []).map(teamOf).filter(Boolean);
      return `<div class="item ${S.view === 'project' && S.projectId === p.id ? 'on' : ''}" data-project="${p.id}">
        <span class="dot ${busy ? 'run' : ''}"></span><span class="t">${esc(p.name)}</span>
        <span class="sub">${teams.length ? teams.map(t => `<i class="tdot" style="background:${esc(t.color)}" title="${esc(t.name)}"></i>`).join('') : agents.length ? agents.length + ' agents' : p.source === 'claude.ai' ? 'claude.ai' : ''}</span></div>`;
    }).join('');
  }
  const n = S.team.proposals.length;
  $('#teamBadge').textContent = n || '';
  $('#teamBadge').style.display = n ? '' : 'none';
  renderStatus();
}

function renderStatus() {
  const L = S.usage?.limits;
  const w = pct(L?.week), h = pct(L?.fiveHour);
  const g = S.gpu;
  const o = S.ollama;
  $('#status').innerHTML = `
    ${w != null ? `<div>Plan, this week: <b>${w}%</b><div class="bar ${barCls(w)}"><i style="width:${w}%"></i></div></div>
    <div>Plan, 5-hour window: <b>${h}%</b><div class="bar ${barCls(h)}"><i style="width:${h}%"></i></div></div>` : '<div>Plan usage: unknown until the first Claude reply</div>'}
    <div>Local AI: ${o?.version ? '<span style="color:var(--local)">ready</span>' : '<span style="color:var(--warn)">offline</span>'}
    ${g ? ` · GPU ${g.util}% · ${(g.used / 1024).toFixed(1)}/${(g.total / 1024).toFixed(0)} GB` : ''}</div>`;
}

// ---------- navigation ----------
function go(view, id) {
  S.view = view;
  if (view !== 'chat') S.chat = null;
  if (view === 'project') S.projectId = id;
  ({ home: renderHome, import: renderImport, settings: renderSettings, project: renderProject, team: renderTeam, schedule: renderSchedule, learning: renderLearning })[view]?.();
  if (view === 'chat') openChat(id);
  renderSide();
}

async function openChat(id) {
  S.view = 'chat';
  S.chat = await call('chat:get', { id });
  S.attach = [];
  renderChat();
  renderSide();
}

async function newChat(projectId) {
  const c = await call('chat:new', { projectId });
  S.tab = 'chats';
  openChat(c.id);
}

// ---------- voice ----------
// Records 16 kHz mono audio in the page; the main process turns it into text with local Whisper.
const rec = { on: false, busy: false, chunks: [], ctx: null, stream: null, node: null, t0: 0, timer: 0, level: 0, target: null };
async function micToggle(target) {
  if (rec.busy) return;
  if (rec.on) return micStop();
  try { rec.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
  catch (e) { toast('The microphone is not available: ' + e.message, true); return; }
  rec.target = target || '#input';
  rec.ctx = new AudioContext({ sampleRate: 16000 });
  const src = rec.ctx.createMediaStreamSource(rec.stream);
  rec.node = rec.ctx.createScriptProcessor(4096, 1, 1);
  rec.chunks = [];
  rec.node.onaudioprocess = e => {
    const d = e.inputBuffer.getChannelData(0);
    rec.chunks.push(new Float32Array(d));
    let peak = 0; for (let i = 0; i < d.length; i += 16) peak = Math.max(peak, Math.abs(d[i]));
    rec.level = Math.min(1, peak * 3);
  };
  src.connect(rec.node); rec.node.connect(rec.ctx.destination);
  rec.on = true; rec.t0 = Date.now();
  rec.timer = setInterval(() => { paintMic(); if (Date.now() - rec.t0 > 5 * 60e3) micStop(); }, 150);
  paintMic();
}
function micCancel() {
  if (!rec.on) return;
  clearInterval(rec.timer); rec.on = false;
  rec.stream.getTracks().forEach(t => t.stop()); rec.ctx.close();
  paintMic();
}
async function micStop() {
  clearInterval(rec.timer);
  rec.on = false; rec.busy = true;
  rec.stream.getTracks().forEach(t => t.stop());
  await rec.ctx.close();
  const n = rec.chunks.reduce((s, c) => s + c.length, 0);
  const pcm = new Float32Array(n);
  let o = 0; for (const c of rec.chunks) { pcm.set(c, o); o += c.length; }
  paintMic();
  try {
    const { text } = await call('voice:transcribe', { pcm });
    if (!text) { toast('No speech was heard.'); return; }
    const el = $(rec.target);
    if (el) {
      const at = el.selectionStart ?? el.value.length;
      const before = el.value.slice(0, at), after = el.value.slice(at);
      const join = before && !/\s$/.test(before) ? ' ' : '';
      el.value = before + join + text + after;
      el.focus();
      el.selectionStart = el.selectionEnd = (before + join + text).length;
      el.dispatchEvent(new Event('input'));
      if (rec.target === '#input' && S.settings.voiceAutoSend) send();
    }
  } catch { } finally { rec.busy = false; S.voiceNote = ''; paintMic(); }
}
function paintMic() {
  document.querySelectorAll('.mic').forEach(b => {
    const mine = '#' + b.dataset.for === rec.target;
    b.classList.toggle('rec', rec.on && mine);
    b.classList.toggle('busy', rec.busy && mine);
    b.innerHTML = rec.on && mine ? `<i class="lvl" style="--l:${rec.level.toFixed(2)}"></i> ${dur(Date.now() - rec.t0)} · Stop`
      : rec.busy && mine ? (S.voiceNote || 'Transcribing…') : `${MIC}<span>Speak</span>`;
    b.title = 'Speak instead of typing (Ctrl+Space). Esc cancels. Runs on this laptop.';
  });
}
const micButton = target => `<button class="mic link" data-for="${target}" type="button">${MIC}<span>Speak</span></button>`;
function bindMics(root = document) { root.querySelectorAll('.mic').forEach(b => b.onclick = () => micToggle('#' + b.dataset.for)); paintMic(); }

// ---------- home ----------
function renderHome() {
  const u = S.usage || { today: { claude: {}, local: {} }, week: { claude: {}, local: {} } };
  const L = u.limits;
  const o = S.ollama || {};
  const t = u.today, wk = u.week;
  const localShare = (wk.local.calls || 0) + (wk.claude.calls || 0) ? Math.round(100 * (wk.local.calls || 0) / ((wk.local.calls || 0) + (wk.claude.calls || 0))) : 0;
  const working = S.chats.filter(c => c.agent && S.running.has(c.id));
  const next = S.schedules.filter(s => s.enabled && s.nextRun).sort((a, b) => a.nextRun - b.nextRun)[0];
  main.innerHTML = `<div class="page">
    <h1>Good ${new Date().getHours() < 12 ? 'morning' : new Date().getHours() < 18 ? 'afternoon' : 'evening'}</h1>
    <p class="lead">Simple questions run on your laptop's GPU. Harder work and project teams go to Claude through your subscription.</p>
    ${working.length || S.team.proposals.length || next ? `<div class="cards">
      ${working.length ? `<div class="card click" data-chat="${working[0].id}"><h3>Working now</h3>${working.map(c => `<div class="row small"><span class="dot run"></span>${esc(c.title)}</div>`).join('')}</div>` : ''}
      ${S.team.proposals.length ? `<div class="card click" id="hLearn"><h3>Your team learned something</h3><div class="big">${S.team.proposals.length}</div><p>suggestion${S.team.proposals.length > 1 ? 's' : ''} waiting for your OK.</p></div>` : ''}
      ${next ? `<div class="card click" id="hSched"><h3>Next scheduled job</h3><p><b>${esc(when(next.nextRun))}</b><br>${esc(teamOf(next.teamId)?.name || '')} · ${esc(next.text.slice(0, 80))}</p></div>` : ''}
    </div><h2>Today</h2>` : ''}
    <div class="cards">
      <div class="card"><h3>Claude plan usage</h3>
        ${L ? `<div class="kv"><span>This week</span><b>${pct(L.week)}%</b><span>5-hour window</span><b>${pct(L.fiveHour)}%</b><span>Checked</span><b>${agoText(L.at)}</b></div>`
      : '<p>Shown after your first Claude reply.</p>'}
        <div class="row" style="margin-top:10px"><button id="refreshUsage">Check now</button><span class="muted small">uses about 1k tokens</span></div></div>
      <div class="card"><h3>This week</h3><div class="big">${localShare}%</div><p>of replies came from the local AI instead of Claude.</p>
        <div class="kv"><span>Local replies</span><b>${wk.local.calls || 0} · ${fmt((wk.local.in || 0) + (wk.local.out || 0))} tokens</b>
        <span>Claude replies</span><b>${wk.claude.calls || 0} · ${fmt((wk.claude.in || 0) + (wk.claude.out || 0) + (wk.claude.cacheW || 0))} new</b>
        <span>API-equivalent</span><b>$${(wk.claude.cost || 0).toFixed(2)}</b>
        ${wk.routing && (wk.routing.kept || wk.routing.escalated || wk.routing.held) ? `<span>Local first</span><b>${wk.routing.kept || 0} kept · ${wk.routing.escalated || 0} sent to Claude${wk.routing.held ? ' · ' + wk.routing.held + ' held' : ''}</b>` : ''}</div></div>
      <div class="card"><h3>Today</h3>
        <div class="kv"><span>Local replies</span><b>${t.local.calls || 0}</b><span>Claude replies</span><b>${t.claude.calls || 0}</b>
        <span>Claude cached reads</span><b>${fmt(t.claude.cacheR || 0)}</b></div></div>
      <div class="card"><h3>Local AI (Ollama)</h3>
        <div class="kv"><span>Status</span><b>${o.version ? 'Running, v' + esc(o.version) : o.installed ? 'Installed, not running' : 'Not installed'}</b>
        <span>Chat model</span><b>${esc(S.settings.localModel)}</b>
        <span>In GPU memory</span><b>${(o.loaded || []).map(m => esc(m.name)).join(', ') || 'nothing loaded'}</b></div>
        ${(o.need || []).length && o.version ? `<p style="margin-top:10px">Models still to download:</p>` + o.need.map(m => `<div class="row" style="margin-bottom:6px"><button class="pull" data-m="${esc(m)}">Download ${esc(m)}</button>
          <span class="muted small" id="pull-${esc(m).replace(/[^a-z0-9]/gi, '_')}">${S.pull[m] || ''}</span></div>`).join('') : ''}
        ${o.suggest ? `<p style="margin-top:10px">Faster option: <b>${esc(o.suggest)}</b> answers directly instead of reasoning first (2.5 GB).</p>
          <div class="row"><button class="pull" data-m="${esc(o.suggest)}">Download and use it</button><span class="muted small" id="pull-${esc(o.suggest).replace(/[^a-z0-9]/gi, '_')}">${S.pull[o.suggest] || ''}</span></div>` : ''}
        ${!o.installed ? '<p style="margin-top:10px">Install Ollama from ollama.com, then restart this app.</p>' : ''}</div>
      <div class="card"><h3>Claude Code</h3>
        <div class="kv"><span>Program</span><b>${S.claudePath ? esc(S.claudePath.split('\\').slice(-4).join('\\')) : 'Not found'}</b></div>
        <p style="margin-top:10px">Signs in with your Claude subscription. This app never sees your password or tokens.</p></div>
      <div class="card"><h3>GPU</h3>${S.gpu ? `<div class="kv"><span>Card</span><b>${esc(S.gpu.name)}</b><span>Load</span><b>${S.gpu.util}%</b>
        <span>Memory</span><b>${(S.gpu.used / 1024).toFixed(1)} of ${(S.gpu.total / 1024).toFixed(1)} GB</b><span>Temperature</span><b>${S.gpu.temp} °C</b></div>` : '<p>Waiting for nvidia-smi…</p>'}</div>
    </div>
    <h2>Get started</h2>
    <div class="cards">
      <div class="card click" id="hNew"><h3>New chat</h3><p>Type or press <b>Speak</b>. The router picks the local AI or Claude for each message.</p></div>
      <div class="card click" id="hTeam"><h3>Teams</h3><p>${S.team.teams.length} teams of specialist agents, each with their own skills. Deploy them on a project.</p></div>
      <div class="card click" id="hImport"><h3>Import your work</h3><p>Claude Code projects, your claude.ai export (imported automatically) and My Files folders.</p></div>
    </div></div>`;
  $('#hNew').onclick = () => newChat();
  $('#hImport').onclick = () => go('import');
  $('#hTeam').onclick = () => go('team');
  $('#hLearn')?.addEventListener('click', () => go('team'));
  $('#hSched')?.addEventListener('click', () => go('schedule'));
  main.querySelectorAll('.card[data-chat]').forEach(el => el.onclick = () => openChat(el.dataset.chat));
  $('#refreshUsage').onclick = async e => { e.target.disabled = true; try { S.usage = await call('usage:refresh'); renderHome(); renderStatus(); } finally { e.target.disabled = false; } };
  main.querySelectorAll('.pull').forEach(b => b.onclick = async () => {
    b.disabled = true;
    try {
      S.ollama = await call('ollama:pull', { name: b.dataset.m });
      S.settings = (await call('app:init')).settings;
      toast(b.dataset.m + ' downloaded.');
    } finally { b.disabled = false; renderHome(); }
  });
}

// ---------- team flow (inside an agent's reply) ----------
function flowHtml(m, chat) {
  const f = m.flow;
  if (!f) return '';
  const t = teamOf(chat?.teamId);
  const lead = agentOf(t?.lead);
  const running = m.status === 'running';
  const leadSteps = (m.tools || []).filter(x => !x.parent && x.name !== 'Agent' && x.name !== 'Task').length;
  const st = { queued: 'Waiting', working: 'Working', done: 'Done', failed: 'Failed' };
  const kids = f.tasks.map((k, i) => {
    const a = agentOf(k.member);
    const took = k.endedAt && k.startedAt ? dur(k.endedAt - k.startedAt) : k.startedAt ? dur(Date.now() - k.startedAt) : '';
    return `<div class="kid ${k.status}">
      <div class="node">${avatar(a || { icon: '•' }, t?.color)}
        <div class="nb"><div class="row"><b>${esc(a?.name || k.member)}</b><span class="chipst ${k.status}">${st[k.status] || k.status}</span><span class="muted small">#${i + 1}${took ? ' · ' + took : ''}${k.steps?.length ? ' · ' + k.steps.length + ' steps' : ''}${k.tokens ? ' · ' + fmt(k.tokens) + ' tokens' : ''}</span></div>
          <div class="small">${esc(k.description || '')}</div>
          ${k.status === 'working' && (k.last || k.activity) ? `<div class="small muted">Now: ${esc(k.last || k.activity)}</div>` : ''}
          ${k.summary ? `<details class="small"><summary>What ${esc(a?.name || 'it')} handed back</summary><div class="content">${window.md.render(k.summary)}</div></details>` : ''}</div></div></div>`;
  }).join('');
  return `<div class="flow" style="--c:${esc(t?.color || '#156A6A')}">
    <div class="flow-head"><b>${esc(t?.name || 'Team')}</b><span class="muted small">${f.tasks.length ? `${f.tasks.filter(k => k.status === 'done').length} of ${f.tasks.length} hand-offs done` : running ? 'The Lead is planning…' : 'The Lead did this job alone'}</span></div>
    <div class="node lead ${running ? 'working' : 'done'}">${avatar(lead || { icon: '★' }, t?.color, 'lg')}
      <div class="nb"><b>${esc(lead?.name || 'Lead')}</b><div class="small muted">${running ? 'Coordinating' : 'Finished'} · ${leadSteps} own steps</div></div></div>
    ${kids ? `<div class="kids">${kids}</div>` : ''}
  </div>`;
}

// ---------- chat ----------
function msgHtml(m, i) {
  if (m.hidden) return '';
  if (m.role === 'user') {
    return `<div class="msg user">${(m.attachments || []).length ? `<div class="att">${m.attachments.map(a => `<span class="pill">📎 ${esc(a.name)}</span>`).join(' ')}</div>` : ''}
      <div class="bubble">${esc(m.content)}</div></div>`;
  }
  const u = m.usage;
  const usage = u ? (m.provider === 'local' ? `${fmt(u.in + u.out)} tokens on GPU` : `${fmt(u.in + u.out + (u.cacheW || 0))} new + ${fmt(u.cacheR || 0)} cached tokens`) : '';
  const tools = (m.tools || []);
  const running = m.status === 'running';
  return `<div class="msg" data-i="${i}">
    <div class="meta">${m.provider ? `<span class="pill ${m.provider}">${m.provider === 'local' ? 'Local' : 'Claude'} · ${esc(shortModel(m.model))}</span>` : ''}
      ${m.reason ? `<span>${esc(m.reason)}</span>` : ''}${m.web ? '<span>· web</span>' : ''}${usage ? `<span>· ${usage}</span>` : ''}
      ${m.slimmed ? `<span>· local AI cut ${fmt(m.slimmed)} characters</span>` : ''}
      ${(m.sources || []).length ? `<span title="${esc(m.sources.join('\n'))}">· ${m.sources.length} sources used</span>` : ''}
      ${m.check?.verdict === 'good' ? '<span class="chk ok" title="The local model checked this answer and kept it, so no Claude tokens were used.">· ✓ checked, no Claude tokens</span>' : ''}
      ${m.gpuNote ? `<span title="${esc(m.gpuNote)}">· ran on CPU</span>` : ''}</div>
    ${flowHtml(m, S.chat)}
    ${tools.length ? `<details class="tools" ${running && !m.flow ? 'open' : ''}><summary>${tools.length} tool step${tools.length > 1 ? 's' : ''}${running && !tools.at(-1).done ? ' · working…' : ''}</summary>
      ${tools.slice(-60).map(t => `<div class="${t.error ? 'err' : ''}">${t.parent ? '↳ ' + esc(agentOf(m.flow?.tasks.find(k => k.id === t.parent)?.member)?.name || '') + ': ' : ''}${esc(t.name)} ${esc(t.detail || '')}</div>`).join('')}</details>` : ''}
    ${S.notes[S.chat?.id] && running ? `<div class="note">${esc(S.notes[S.chat.id])}</div>` : ''}
    ${m.escalated ? `<div class="note">The local answer didn't pass its check${m.check?.reason ? ' (' + esc(m.check.reason) + ')' : ''}, so Claude answered below.</div><details class="draft"><summary>Show the local draft</summary><div class="content">${window.md.render(m.content)}</div></details>`
      : `<div class="content ${running ? 'cursor' : ''}">${window.md.render(m.content)}</div>`}
    ${m.check && m.check.verdict !== 'good' && m.check.held ? `<div class="note">The local AI isn't sure about this answer${m.check.reason ? ' (' + esc(m.check.reason) + ')' : ''}. It wasn't sent to Claude because ${esc(m.check.held)}. Use <b>Check with Claude</b> to send it anyway.</div>` : ''}
    ${(m.denials || []).length ? `<div class="note">Claude was not allowed to use: ${esc([...new Set(m.denials)].join(', '))}. Change the agent's permissions to let it.</div>` : ''}
    ${m.error ? `<div class="err-box">${esc(m.error)}</div>` : ''}
    ${!running && m.content ? `<div class="actions"><button class="cp">Copy</button>${m.provider === 'local' && !m.escalated ? '<button class="esc">Check with Claude</button>' : ''}</div>` : ''}
  </div>`;
}

function renderChat() {
  const c = S.chat;
  if (!c) return;
  const keep = $('#input') && S.renderedChat === c.id ? $('#input').value : '';
  S.renderedChat = c.id;
  const busy = S.running.has(c.id);
  const proj = c.projectId ? S.projects.find(p => p.id === c.projectId) : null;
  const t = teamOf(c.teamId);
  const modes = [['auto', 'Auto'], ['local', 'Local'], ['claude', 'Claude'], ['claude-top', 'Claude max']];
  main.innerHTML = `
    <div class="chat-head">
      <span class="title" id="title" title="Double-click to rename">${esc(c.title)}</span>
      ${proj ? `<span class="pill" style="cursor:pointer" id="projChip">${esc(proj.name)}</span>` : ''}
      ${c.agent ? `<span class="pill agent">${t ? esc(t.name) : 'Agent'}</span>` : ''}
      ${c.source === 'claude.ai' ? '<span class="pill">from claude.ai</span>' : c.source === 'claude-code' ? '<span class="pill">from Claude Code</span>' : ''}
      <span class="grow"></span>
      ${c.agent ? `<select id="teamSel" title="Team this agent leads">${[['', 'No team'], ...S.team.teams.map(x => [x.id, x.name])].map(([v, l]) => `<option value="${esc(v)}" ${(c.teamId || '') === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
          <select id="perm" title="What the agents may do">${[['plan', 'Read only (plan)'], ['default', 'Ask (edits blocked)'], ['acceptEdits', 'Can edit files'], ['bypassPermissions', 'Full access']].map(([v, l]) => `<option value="${v}" ${(c.permissionMode || S.settings.agentPermission) === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
          <select id="agentModel">${[['', 'Default model'], [S.settings.claudeLight, shortModel(S.settings.claudeLight)], [S.settings.claudeHeavy, shortModel(S.settings.claudeHeavy)], [S.settings.claudeTop, shortModel(S.settings.claudeTop)]].map(([v, l]) => `<option value="${esc(v)}" ${(c.model || '') === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
          <label class="small muted" title="Lets the agents use your Chrome through Claude in Chrome"><input type="checkbox" id="chrome" ${c.chrome ? 'checked' : ''}> Chrome</label>`
      : `<div class="seg" id="modes">${modes.map(([v, l]) => `<button data-m="${v}" class="${(c.mode || 'auto') === v ? 'on' : ''}">${l}</button>`).join('')}</div>
         <label class="small muted"><input type="checkbox" id="web" ${c.web ? 'checked' : ''}> Web search</label>`}
      <button class="link danger" id="del">Delete</button>
    </div>
    <div class="msgs" id="msgs">${c.messages.length ? c.messages.map(msgHtml).join('') : `<div class="empty"><h2>${c.agent ? esc(c.title) : 'What can I help with?'}</h2>
      <p>${c.agent ? `${t ? `The <b>${esc(t.name)}</b> works on this in <b>${esc(c.cwd || '')}</b>. ${esc(agentOf(t.lead)?.name || 'The Lead')} plans the job and hands parts to the team.` : `This agent runs Claude Code in <b>${esc(c.cwd || '')}</b>.`} ${c.role ? 'Role: ' + esc(c.role) : ''}` : 'Type, or press <b>Speak</b> and talk. Auto sends everyday questions to the local AI and harder ones to Claude.'}</p></div>`}</div>
    <div class="composer"><div class="box">
      <div class="chips" id="chips">${S.attach.map((a, i) => `<span class="chip">📎 ${esc(a.name)} <button data-rm="${i}">×</button></span>`).join('')}</div>
      <textarea id="input" rows="2" placeholder="${c.agent ? 'Give the team a job… or press Speak' : 'Message AI Workbench… or press Speak'}"></textarea>
      <div class="row"><div class="row"><button class="link" id="attach">📎 Attach</button>${micButton('input')}</div>
        ${busy ? '<button class="danger" id="stop">Stop</button>' : '<button class="primary" id="send">Send</button>'}</div>
    </div><div class="hintline">Enter to send · Shift+Enter for a new line · Ctrl+Space to speak${c.agent ? ' · several agents can run at once' : ''}</div></div>`;

  const msgs = $('#msgs');
  msgs.scrollTop = msgs.scrollHeight;
  const input = $('#input');
  input.value = keep;
  input.focus();
  input.addEventListener('input', () => { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 260) + 'px'; });
  input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
  bindMics(main);
  $('#send')?.addEventListener('click', send);
  $('#stop')?.addEventListener('click', () => call('chat:stop', { chatId: c.id }));
  $('#attach').onclick = async () => { const f = await call('dialog:files'); S.attach.push(...f); renderChips(); };
  $('#chips').onclick = e => { const i = e.target.dataset.rm; if (i != null) { S.attach.splice(+i, 1); renderChips(); } };
  $('#del').onclick = async () => { if (confirm('Delete this chat?')) { await call('chat:delete', { id: c.id }); go('home'); } };
  $('#title').ondblclick = async () => { const t = prompt('Rename chat', c.title); if (t) { S.chat = await call('chat:update', { id: c.id, title: t }); renderChat(); } };
  $('#projChip')?.addEventListener('click', () => go('project', c.projectId));
  $('#modes')?.addEventListener('click', async e => { const m = e.target.dataset.m; if (m) { S.chat = await call('chat:update', { id: c.id, mode: m }); renderChat(); } });
  $('#web')?.addEventListener('change', async e => { S.chat = await call('chat:update', { id: c.id, web: e.target.checked }); });
  $('#perm')?.addEventListener('change', async e => { S.chat = await call('chat:update', { id: c.id, permissionMode: e.target.value }); if (e.target.value === 'bypassPermissions') toast('Full access lets the agents run any command in the project folder without asking.'); });
  $('#agentModel')?.addEventListener('change', async e => { S.chat = await call('chat:update', { id: c.id, model: e.target.value }); });
  $('#teamSel')?.addEventListener('change', async e => { S.chat = await call('chat:update', { id: c.id, teamId: e.target.value || null }); renderChat(); });
  $('#chrome')?.addEventListener('change', async e => { S.chat = await call('chat:update', { id: c.id, chrome: e.target.checked }); if (e.target.checked) toast('The agents can now use your Chrome. They ask you before anything is published or sent.'); });
  msgs.addEventListener('click', onMsgClick);
}

function renderChips() {
  $('#chips').innerHTML = S.attach.map((a, i) => `<span class="chip">📎 ${esc(a.name)} <button data-rm="${i}">×</button></span>`).join('');
}

async function onMsgClick(e) {
  const b = e.target;
  if (b.classList.contains('copy-code')) { navigator.clipboard.writeText(b.closest('.code').querySelector('code').textContent); toast('Copied.'); return; }
  const el = b.closest('.msg');
  if (!el) return;
  const i = +el.dataset.i;
  if (b.classList.contains('cp')) { navigator.clipboard.writeText(S.chat.messages[i].content); toast('Copied.'); }
  if (b.classList.contains('esc')) await call('chat:escalate', { chatId: S.chat.id, index: i });
}

async function send() {
  const input = $('#input');
  const text = input.value.trim();
  if (!text || !S.chat) return;
  const attachments = S.attach;
  input.value = '';
  S.attach = [];
  try { await call('chat:send', { chatId: S.chat.id, text, attachments }); }
  catch { input.value = text; S.attach = attachments; renderChips(); }
}

let raf = 0;
function updateLastMessage() {
  if (raf) return;
  raf = requestAnimationFrame(() => {
    raf = 0;
    const c = S.chat;
    if (!c) return;
    const i = c.messages.length - 1;
    const el = document.querySelector(`.msg[data-i="${i}"]`);
    const msgs = $('#msgs');
    if (!el || !msgs) return;
    const atBottom = msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight < 80;
    const open = [...el.querySelectorAll('details')].map(d => d.open);
    el.outerHTML = msgHtml(c.messages[i], i);
    const now = document.querySelector(`.msg[data-i="${i}"]`);
    if (now) [...now.querySelectorAll('details')].forEach((d, k) => { if (open[k] !== undefined) d.open = open[k]; });
    if (atBottom) msgs.scrollTop = msgs.scrollHeight;
  });
}

async function onChatEvent(ev) {
  if (ev.type === 'start') S.running.add(ev.chatId);
  if (ev.type === 'end') { S.running.delete(ev.chatId); delete S.notes[ev.chatId]; }
  if (ev.type === 'note') S.notes[ev.chatId] = ev.text;
  const mine = S.view === 'chat' && S.chat?.id === ev.chatId;
  if (mine) {
    if (ev.type === 'start' || ev.type === 'end') { S.chat = await call('chat:get', { id: ev.chatId }); renderChat(); }
    else {
      const m = S.chat.messages[S.chat.messages.length - 1];
      if (ev.type === 'delta') { m.content += ev.text; delete S.notes[ev.chatId]; }
      if (ev.type === 'tools') m.tools = ev.tools;
      if (ev.type === 'flow') m.flow = ev.flow;
      updateLastMessage();
    }
  }
  if (ev.type === 'flow' && S.view === 'project') liveProject(ev);
  if (ev.type === 'start' || ev.type === 'end') { renderSide(); if (S.view === 'project') renderProject(); if (S.view === 'home') renderHome(); }
}

// ---------- org chart (Team page and project page) ----------
function orgChart(t, { live = {}, compact = false } = {}) {
  const lead = agentOf(t.lead);
  const node = (a, isLead) => {
    if (!a) return '';
    const st = live[a.id];
    return `<button class="org-node ${isLead ? 'lead' : ''} ${st ? 'st-' + st : ''}" data-agent="${esc(a.id)}" title="${esc(a.role)}">
      ${avatar(a, t.color, isLead ? 'lg' : '')}<b>${esc(a.name)}</b>
      ${compact ? '' : `<span class="skills">${a.skills.slice(0, 3).map(s => `<i>${esc(s)}</i>`).join('')}</span>`}
      ${(a.notes || []).length && !compact ? `<span class="learned">${a.notes.length} lesson${a.notes.length > 1 ? 's' : ''}</span>` : ''}
      ${a.browser ? '<span class="learned">Chrome</span>' : ''}
      ${st ? `<span class="chipst ${st}">${st === 'working' ? 'Working' : st === 'done' ? 'Done' : st === 'failed' ? 'Failed' : 'Waiting'}</span>` : ''}</button>`;
  };
  return `<div class="org ${compact ? 'compact' : ''}" style="--c:${esc(t.color)}">
    <div class="org-top">${node(lead, true)}</div>
    ${t.members.length ? `<div class="org-kids">${t.members.map(id => `<div class="org-kid">${node(agentOf(id))}</div>`).join('')}</div>` : '<p class="muted small center">No members yet.</p>'}
  </div>`;
}

// ---------- team page ----------
function renderTeam() {
  const T = S.team;
  main.innerHTML = `<div class="page">
    <div class="row"><h1 class="grow">Teams</h1><button id="newTeam" class="primary">+ New team</button><button id="newAgent">+ New agent</button></div>
    <p class="lead">Each team is a Lead with specialist agents for one kind of work. Every agent has its own skills, tools and lessons. Click an agent to see or improve it. Deploy teams on a project from the project's page.</p>
    ${T.proposals.length ? `<h2>Waiting for your OK</h2><div class="cards">${T.proposals.map(p => {
      const a = agentOf(p.member);
      return `<div class="card proposal" data-p="${esc(p.id)}"><div class="row">${avatar(a)}<h3 class="grow" style="margin:0">${esc(a?.name || p.member)} wants to learn</h3></div>
        <textarea rows="3" class="ptext">${esc(p.text)}</textarea>
        <p class="small muted">${esc(p.why || '')}${p.skill ? ` · new skill: <b>${esc(p.skill)}</b>` : ''} · from "${esc(p.chatTitle || '')}"</p>
        <div class="row"><button class="primary pyes">Approve</button><button class="pno">Reject</button>${p.chatId ? '<button class="link popen">Open the job</button>' : ''}</div></div>`;
    }).join('')}</div>` : ''}
    <h2>Teams</h2>
    <div class="team-grid">${T.teams.map(t => `<div class="card team-card" data-team="${esc(t.id)}" style="--c:${esc(t.color)}">
      <div class="row"><span class="tdot lg" style="background:${esc(t.color)}"></span><h3 class="grow" style="margin:0">${esc(t.name)}</h3>
        <button class="link tedit">Edit</button><button class="link danger tdel">Delete</button></div>
      <p>${esc(t.purpose)}</p>${orgChart(t)}</div>`).join('')}</div>
    <h2>All agents</h2>
    <div class="cards">${T.agents.map(a => `<div class="card click agent-tile" data-agent="${esc(a.id)}">
      <div class="row">${avatar(a)}<div class="grow"><h3 style="margin:0">${esc(a.name)}</h3><span class="small muted">${teamsOfAgent(a.id).map(t => esc(t.name)).join(' · ') || 'Not in a team'}</span></div></div>
      <p class="small" style="margin-top:8px">${esc(a.role)}</p>
      <div class="skills">${a.skills.map(s => `<i>${esc(s)}</i>`).join('')}${(a.ccSkills || []).map(s => `<i class="cc">${esc(s)}</i>`).join('')}</div></div>`).join('')}</div>
    ${T.history.length ? `<h2>Learning history</h2><div class="card"><div class="hist">${T.history.slice(0, 15).map(h => `<div class="small"><b>${esc(agentOf(h.member)?.name || h.member)}</b> ${h.action === 'learned' ? 'learned' : h.action === 'forgot' ? 'forgot' : 'rejected'}: ${esc(h.text)} <span class="muted">· ${agoText(h.at)}</span></div>`).join('')}</div></div>` : ''}
    <div class="row" style="margin-top:20px"><button class="link" id="refreshSkills">Refresh Claude Code skills (${T.skills.length})</button><button class="link danger" id="resetTeams">Reset teams to the starting set</button></div>
  </div>`;
  main.querySelectorAll('[data-agent]').forEach(el => el.onclick = e => { e.stopPropagation(); openAgent(el.dataset.agent); });
  main.querySelectorAll('.proposal').forEach(el => {
    const id = el.dataset.p;
    el.querySelector('.pyes').onclick = async () => { S.team = await call('team:decide', { id, approve: true, text: el.querySelector('.ptext').value }); toast('Learned. The agent uses this from its next job.'); renderTeam(); renderSide(); };
    el.querySelector('.pno').onclick = async () => { S.team = await call('team:decide', { id, approve: false }); renderTeam(); renderSide(); };
    el.querySelector('.popen')?.addEventListener('click', () => openChat(S.team.proposals.find(p => p.id === id).chatId));
  });
  main.querySelectorAll('.team-card').forEach(el => {
    el.querySelector('.tedit').onclick = () => openTeamEditor(el.dataset.team);
    el.querySelector('.tdel').onclick = async () => { const t = teamOf(el.dataset.team); if (confirm(`Delete the ${t.name}? Its agents stay in the pool.`)) { S.team = await call('team:removeTeam', { id: t.id }); renderTeam(); } };
  });
  $('#newTeam').onclick = () => openTeamEditor(null);
  $('#newAgent').onclick = () => openAgent(null);
  $('#refreshSkills').onclick = async () => { S.team = await call('team:skills'); toast(`${S.team.skills.length} Claude Code skills found.`); renderTeam(); };
  $('#resetTeams').onclick = async () => { if (confirm('Reset all teams and agents to the starting set? Custom agents and learned lessons are removed.')) { S.team = await call('team:reset'); renderTeam(); } };
}

// Side drawer that shows one agent: skills, tools, lessons. Everything is editable.
function openAgent(id) {
  const a = id ? agentOf(id) : { id: null, name: '', icon: '•', role: '', prompt: '', skills: [], ccSkills: [], tools: ['Read', 'Grep', 'Glob'], model: 'inherit', notes: [] };
  if (!a) return;
  const pending = S.team.proposals.filter(p => p.member === a.id);
  const set = toolsetOf(a.tools);
  const d = $('#drawer');
  d.innerHTML = `<div class="drawer-in">
    <div class="row">${avatar(a, null, 'lg')}<h2 class="grow" style="margin:0">${a.id ? esc(a.name) : 'New agent'}</h2><button class="link" id="dClose">Close</button></div>
    ${a.id ? `<p class="muted small">In: ${teamsOfAgent(a.id).map(t => esc(t.name)).join(', ') || 'no team yet'}</p>` : ''}
    <div class="dform">
      <label>Name</label><input id="dName" value="${esc(a.name)}">
      <label>Symbol</label><input id="dIcon" value="${esc(a.icon)}" maxlength="2" style="width:70px">
      <label>Role</label><textarea id="dRole" rows="2" placeholder="What this agent does, in one or two sentences">${esc(a.role)}</textarea>
      <label>How it works</label><textarea id="dPrompt" rows="4" placeholder="Instructions it follows on every job">${esc(a.prompt)}</textarea>
      <label>Skills</label><div><div class="skills edit" id="dSkills">${a.skills.map(s => `<i>${esc(s)}<button data-x="${esc(s)}">×</button></i>`).join('')}</div>
        <input id="dSkillAdd" placeholder="Add a skill and press Enter" style="margin-top:6px;width:100%"></div>
      <label>Claude Code skills</label><div><div class="skills" id="dCc">${(a.ccSkills || []).map(s => `<i class="cc">${esc(s)}<button data-x="${esc(s)}">×</button></i>`).join('') || '<span class="muted small">None yet</span>'}</div>
        <input id="dCcFind" placeholder="Search ${S.team.skills.length} installed skills…" style="margin-top:6px;width:100%"><div class="cclist" id="dCcList"></div></div>
      <label>Tools</label><select id="dTools">${TOOLSETS.map(([v, l]) => `<option value="${v}" ${set === v ? 'selected' : ''}>${l}</option>`).join('')}${set === 'custom' ? `<option value="custom" selected>Custom: ${esc(a.tools.join(', '))}</option>` : ''}</select>
      <label>Model</label><select id="dModel">${[['inherit', 'Same as the Lead'], ['haiku', 'Haiku (cheapest)'], ['sonnet', 'Sonnet'], ['opus', 'Opus (strongest)']].map(([v, l]) => `<option value="${v}" ${a.model === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <label>Chrome</label><label class="small"><input type="checkbox" id="dBrowser" ${a.browser ? 'checked' : ''}> Can use your Chrome (asks before publishing or sending)</label>
    </div>
    <div class="row" style="margin-top:14px"><button class="primary" id="dSave">Save</button>${a.id && !teamsOfAgent(a.id).some(t => t.lead === a.id) ? '<button class="link danger" id="dDel">Delete agent</button>' : ''}</div>
    ${a.id ? `<h3 class="dh">Lessons learned (${(a.notes || []).length})</h3>
    ${(a.notes || []).length ? a.notes.map(n => `<div class="lesson"><span>${esc(n.text)}</span><button class="link" data-forget="${esc(n.id)}">Forget</button></div>`).join('') : '<p class="muted small">Nothing yet. After each team job you approve or reject what it learned.</p>'}
    ${pending.length ? `<p class="small"><b>${pending.length}</b> suggestion${pending.length > 1 ? 's' : ''} waiting on the Team page.</p>` : ''}` : ''}
  </div>`;
  d.className = 'show';
  const st = { skills: [...a.skills], cc: [...(a.ccSkills || [])] };
  const paint = () => {
    $('#dSkills').innerHTML = st.skills.map(s => `<i>${esc(s)}<button data-x="${esc(s)}">×</button></i>`).join('');
    $('#dCc').innerHTML = st.cc.map(s => `<i class="cc">${esc(s)}<button data-x="${esc(s)}">×</button></i>`).join('') || '<span class="muted small">None yet</span>';
  };
  $('#dSkills').onclick = e => { const x = e.target.dataset.x; if (x) { st.skills = st.skills.filter(s => s !== x); paint(); } };
  $('#dCc').onclick = e => { const x = e.target.dataset.x; if (x) { st.cc = st.cc.filter(s => s !== x); paint(); } };
  $('#dSkillAdd').onkeydown = e => { if (e.key === 'Enter' && e.target.value.trim()) { st.skills.push(e.target.value.trim()); e.target.value = ''; paint(); } };
  $('#dCcFind').oninput = e => {
    const q = e.target.value.toLowerCase().trim();
    $('#dCcList').innerHTML = q ? S.team.skills.filter(s => (s.name + ' ' + s.description).toLowerCase().includes(q)).slice(0, 8).map(s => `<div class="ccitem" data-add="${esc(s.name)}"><b>${esc(s.name)}</b> <span class="muted">${esc(s.description.slice(0, 110))}</span></div>`).join('') || '<div class="muted small">No match</div>' : '';
  };
  $('#dCcList').onclick = e => { const n = e.target.closest('[data-add]')?.dataset.add; if (n && !st.cc.includes(n)) { st.cc.push(n); paint(); } };
  $('#dClose').onclick = closeDrawer;
  d.querySelectorAll('[data-forget]').forEach(b => b.onclick = async () => { S.team = await call('team:forget', { agentId: a.id, noteId: b.dataset.forget }); openAgent(a.id); if (S.view === 'team') renderTeam(); });
  $('#dSave').onclick = async () => {
    const tv = $('#dTools').value;
    const tools = tv === 'custom' ? a.tools : TOOLSETS.find(([v]) => v === tv)[2];
    S.team = await call('team:saveAgent', { id: a.id, name: $('#dName').value, icon: $('#dIcon').value, role: $('#dRole').value, prompt: $('#dPrompt').value, skills: st.skills, ccSkills: st.cc, tools, model: $('#dModel').value, browser: $('#dBrowser').checked });
    toast('Saved.'); closeDrawer(); if (S.view === 'team') renderTeam(); if (S.view === 'project') renderProject();
  };
  $('#dDel')?.addEventListener('click', async () => { if (confirm(`Delete ${a.name}?`)) { S.team = await call('team:removeAgent', { id: a.id }); closeDrawer(); renderTeam(); } });
}
function closeDrawer() { $('#drawer').className = ''; }

function openTeamEditor(id) {
  const t = id ? teamOf(id) : { id: null, name: '', purpose: '', color: '#156A6A', lead: '', members: [] };
  const d = $('#drawer');
  const colors = ['#156A6A', '#B8702E', '#5B5FA8', '#9A4A6B', '#3F7A3A', '#55514A'];
  d.innerHTML = `<div class="drawer-in">
    <div class="row"><h2 class="grow" style="margin:0">${id ? 'Edit ' + esc(t.name) : 'New team'}</h2><button class="link" id="dClose">Close</button></div>
    <div class="dform">
      <label>Name</label><input id="tName" value="${esc(t.name)}" placeholder="e.g. Marketing team">
      <label>Purpose</label><textarea id="tPurpose" rows="2" placeholder="The kind of work this team does">${esc(t.purpose)}</textarea>
      <label>Colour</label><div class="row" id="tColors">${colors.map(c => `<button class="swatch ${c === t.color ? 'on' : ''}" data-c="${c}" style="background:${c}"></button>`).join('')}</div>
      <label>Lead</label><select id="tLead">${S.team.agents.map(a => `<option value="${esc(a.id)}" ${t.lead === a.id ? 'selected' : ''}>${esc(a.icon)} ${esc(a.name)}</option>`).join('')}</select>
      <label>Members</label><div class="checks">${S.team.agents.map(a => `<label><input type="checkbox" value="${esc(a.id)}" ${t.members.includes(a.id) ? 'checked' : ''}> ${esc(a.icon)} <b>${esc(a.name)}</b> <span class="muted small">${esc(a.role.slice(0, 70))}</span></label>`).join('')}</div>
    </div>
    <div class="row" style="margin-top:14px"><button class="primary" id="tSave">Save team</button></div></div>`;
  d.className = 'show';
  let color = t.color;
  $('#tColors').onclick = e => { const c = e.target.dataset.c; if (c) { color = c; $('#tColors').querySelectorAll('.swatch').forEach(s => s.classList.toggle('on', s.dataset.c === c)); } };
  $('#dClose').onclick = closeDrawer;
  $('#tSave').onclick = async () => {
    S.team = await call('team:saveTeam', { id: t.id, name: $('#tName').value, purpose: $('#tPurpose').value, color, lead: $('#tLead').value, members: [...d.querySelectorAll('.checks input:checked')].map(i => i.value) });
    toast('Team saved.'); closeDrawer(); renderTeam();
  };
}

// ---------- projects ----------
// Live status of each agent in the project's running team jobs.
function projectLive(p) {
  const live = {};
  for (const c of S.chats.filter(c => c.projectId === p.id && c.agent && c.teamId && S.running.has(c.id))) {
    const t = teamOf(c.teamId);
    if (!t) continue;
    live[t.id] = live[t.id] || {};
    live[t.id][t.lead] = 'working';
    for (const k of (S.flows[c.id]?.tasks || [])) live[t.id][k.member] = k.status;
  }
  return live;
}
S.flows = {};
function liveProject(ev) { S.flows[ev.chatId] = ev.flow; clearTimeout(liveProject.t); liveProject.t = setTimeout(() => { if (S.view === 'project') renderProject(); }, 400); }

async function renderProject() {
  const p = S.projects.find(x => x.id === S.projectId);
  if (!p) return go('home');
  const st = await api.invoke('project:status', { id: p.id }).catch(() => ({}));
  const agents = S.chats.filter(c => c.projectId === p.id && c.agent);
  const chats = S.chats.filter(c => c.projectId === p.id && !c.agent);
  const ix = S.indexing[p.id];
  const deployed = (p.teams || []).map(teamOf).filter(Boolean);
  const live = projectLive(p);
  const keepJob = $('#jobText')?.value || '';
  main.innerHTML = `<div class="page">
    <div class="row"><h1 class="grow">${esc(p.name)}</h1><button class="link danger" id="delProj">Remove project</button></div>
    <p class="lead">${p.folder ? `<a href="#" id="openFolder">${esc(p.folder)}</a>` : p.source === 'claude.ai' ? 'Imported from claude.ai (instructions and documents, no folder)' : ''}</p>

    ${p.folder ? `<h2>Teams on this project</h2>
    ${deployed.length ? `<div class="team-grid">${deployed.map(t => `<div class="card team-card" style="--c:${esc(t.color)}">
        <div class="row"><span class="tdot lg" style="background:${esc(t.color)}"></span><h3 class="grow" style="margin:0">${esc(t.name)}</h3><button class="link undeploy" data-t="${esc(t.id)}">Remove</button></div>
        ${orgChart(t, { live: live[t.id] || {}, compact: true })}</div>`).join('')}</div>` : '<p class="muted">No team deployed yet. Add one below and give it a job.</p>'}
    <div class="row" style="margin-top:12px"><select id="deploySel">${S.team.teams.filter(t => !(p.teams || []).includes(t.id)).map(t => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('')}</select><button id="deploy" ${S.team.teams.every(t => (p.teams || []).includes(t.id)) ? 'disabled' : ''}>Deploy team</button></div>

    ${deployed.length ? `<div class="card job" style="margin-top:20px"><h3>Give a team a job</h3>
      <textarea id="jobText" rows="3" style="width:100%" placeholder="Describe the job, or press Speak. For example: Add a dark-mode switch to Settings and test it."></textarea>
      <div class="row" style="margin-top:8px">${micButton('jobText')}<span class="grow"></span>
        <select id="jobTeam">${deployed.map(t => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('')}</select>
        <select id="jobPerm">${[['plan', 'Read only'], ['acceptEdits', 'Can edit files'], ['bypassPermissions', 'Full access']].map(([v, l]) => `<option value="${v}" ${S.settings.agentPermission === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <button id="jobSched">Schedule…</button><button class="primary" id="jobGo">Start</button></div></div>` : ''}

    <h2>Agents and jobs</h2>
    <div class="cards">${agents.map(a => { const t = teamOf(a.teamId); return `<div class="card click agent-card" data-chat="${a.id}" ${t ? `style="border-top:3px solid ${esc(t.color)}"` : ''}>
        <div class="row"><span class="dot ${S.running.has(a.id) ? 'run' : ''}"></span><h3 class="grow" style="margin:0">${esc(a.title)}</h3></div>
        <p class="small" style="margin:6px 0 0">${t ? esc(t.name) + ' · ' : ''}${S.running.has(a.id) ? 'Working…' : 'Idle'} · ${agoText(a.updatedAt)}${a.source === 'claude-code' ? ' · from Claude Code' : ''}</p></div>`; }).join('')}
      <div class="card"><h3>Single agent</h3>
        <input id="aName" placeholder="Name, e.g. Tester" style="width:100%;margin-bottom:6px">
        <textarea id="aRole" rows="2" placeholder="Role (optional), e.g. You write and run tests." style="width:100%;margin-bottom:6px"></textarea>
        <div class="row"><select id="aPerm">${[['plan', 'Read only'], ['acceptEdits', 'Can edit files'], ['bypassPermissions', 'Full access']].map(([v, l]) => `<option value="${v}" ${S.settings.agentPermission === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <button class="primary" id="addAgent">Create</button></div></div></div>
      <p class="muted small">Each job is its own Claude Code session in this folder, and several can run at once (up to ${S.settings.maxAgents}).</p>`
      : '<p class="muted">Teams and agents need a folder on this computer. This project has none, so use chats instead.</p>'}

    <h2>Chats</h2>
    <div class="cards">${chats.map(c => `<div class="card click" data-chat="${c.id}"><h3>${esc(c.title)}</h3><p class="small">${agoText(c.updatedAt)}</p></div>`).join('')}
      <div class="card click" id="projChat"><h3>+ New chat</h3><p>Uses the project's instructions and knowledge.</p></div></div>

    <h2>Instructions</h2>
    <textarea id="instr" rows="4" style="width:100%;max-width:900px" placeholder="Instructions used in every chat in this project">${esc(p.instructions || '')}</textarea>
    <div class="row" style="margin-top:6px"><button id="saveInstr">Save instructions</button></div>

    <h2>Local knowledge</h2>
    <p class="muted">Index the project's text files and PDFs on your GPU. Chats then send only the relevant parts to the AI, which saves Claude tokens.</p>
    <div class="row"><button id="index" ${ix ? 'disabled' : ''}>${st.index ? 'Re-index' : 'Index files'}</button>
      <span class="muted small">${ix ? `Indexing ${ix.done}/${ix.total} chunks…` : st.index ? `${st.index.files} files, ${st.index.chunks} chunks · indexed ${agoText(st.index.at)}` : 'Not indexed yet'}</span></div>
    ${ix ? `<div class="progress" style="max-width:400px"><i style="width:${Math.round(100 * ix.done / (ix.total || 1))}%"></i></div>` : ''}
  </div>`;

  if ($('#jobText')) $('#jobText').value = keepJob;
  bindMics(main);
  main.querySelectorAll('[data-chat]').forEach(el => el.onclick = () => openChat(el.dataset.chat));
  main.querySelectorAll('.org-node').forEach(el => el.onclick = () => openAgent(el.dataset.agent));
  main.querySelectorAll('.undeploy').forEach(b => b.onclick = async () => { await call('project:deploy', { id: p.id, teams: (p.teams || []).filter(t => t !== b.dataset.t) }); });
  $('#deploy')?.addEventListener('click', async () => { await call('project:deploy', { id: p.id, teams: [...(p.teams || []), $('#deploySel').value] }); toast('Team deployed.'); });
  $('#jobGo')?.addEventListener('click', async e => {
    const text = $('#jobText').value.trim();
    if (!text) return toast('Describe the job first.');
    e.target.disabled = true;
    try { const c = await call('team:job', { projectId: p.id, teamId: $('#jobTeam').value, text, permissionMode: $('#jobPerm').value }); $('#jobText').value = ''; openChat(c.id); }
    finally { e.target.disabled = false; }
  });
  $('#jobSched')?.addEventListener('click', () => { S.schedDraft = { projectId: p.id, teamId: $('#jobTeam').value, text: $('#jobText').value, permissionMode: $('#jobPerm').value }; go('schedule'); });
  $('#openFolder')?.addEventListener('click', e => { e.preventDefault(); call('shell:open', { target: p.folder }); });
  $('#projChat').onclick = () => newChat(p.id);
  $('#addAgent')?.addEventListener('click', async () => {
    const c = await call('chat:new', { projectId: p.id, agent: true, name: $('#aName').value.trim(), role: $('#aRole').value.trim(), permissionMode: $('#aPerm').value });
    openChat(c.id);
  });
  $('#saveInstr').onclick = async () => { await call('project:save', { id: p.id, instructions: $('#instr').value }); toast('Saved.'); };
  $('#delProj').onclick = async () => { if (confirm(`Remove "${p.name}" and its chats from AI Workbench? Your files are not touched.`)) { await call('project:delete', { id: p.id }); go('home'); } };
  $('#index').onclick = async () => {
    S.indexing[p.id] = { done: 0, total: 0 };
    renderProject();
    try { const r = await call('project:index', { id: p.id }); toast(`Indexed ${r.files} files.`); }
    finally { delete S.indexing[p.id]; if (S.view === 'project') renderProject(); }
  };
}

// ---------- schedule ----------
function renderSchedule() {
  const folders = S.projects.filter(p => p.folder).sort((a, b) => a.name.localeCompare(b.name));
  const d = S.schedDraft || {};
  S.schedDraft = null;
  const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const today = new Date().toLocaleDateString('en-CA');
  main.innerHTML = `<div class="page">
    <h1>Schedule</h1><p class="lead">Give a team a job that runs by itself: once, every day, on weekdays or every week. Jobs run while AI Workbench is open${S.settings.startWithWindows ? ', and it starts with Windows' : ''}.</p>
    <div class="cards">${S.schedules.sort((a, b) => (a.nextRun || 9e15) - (b.nextRun || 9e15)).map(s => { const t = teamOf(s.teamId); return `<div class="card sched ${s.enabled ? '' : 'off'}" data-s="${esc(s.id)}" ${t ? `style="border-top:3px solid ${esc(t.color)}"` : ''}>
        <div class="row"><h3 class="grow" style="margin:0">${esc(s.label)}</h3><label class="small"><input type="checkbox" class="stog" ${s.enabled ? 'checked' : ''}> On</label></div>
        <p class="small" style="margin:6px 0">${esc(t?.name || 'Team removed')} · ${esc(projectName(s.projectId))}</p>
        <p>${esc(s.text.slice(0, 160))}</p>
        <div class="kv small"><span>Next</span><b>${s.enabled ? esc(when(s.nextRun)) : 'Paused'}</b><span>Last</span><b>${s.lastRun ? esc(when(s.lastRun)) + ' · ' + esc(s.lastStatus || '') : 'Not run yet'}</b></div>
        <div class="row" style="margin-top:10px"><button class="srun">Run now</button>${s.lastChatId ? '<button class="link slast">Open last run</button>' : ''}<span class="grow"></span><button class="link danger sdel">Delete</button></div></div>`; }).join('') || '<p class="muted">No scheduled jobs yet.</p>'}</div>
    <h2>New scheduled job</h2>
    ${folders.length ? `<div class="form">
      <label>Project</label><select id="sProj">${folders.map(p => `<option value="${esc(p.id)}" ${d.projectId === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
      <label>Team</label><select id="sTeam">${S.team.teams.map(t => `<option value="${esc(t.id)}" ${d.teamId === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select>
      <label>Job</label><div><textarea id="sText" rows="3" style="width:100%" placeholder="What the team should do each time">${esc(d.text || '')}</textarea><div style="margin-top:4px">${micButton('sText')}</div></div>
      <label>When</label><div class="row"><select id="sType">${[['daily', 'Every day'], ['weekdays', 'Weekdays'], ['weekly', 'Every week'], ['once', 'Once']].map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>
        <select id="sDay" style="display:none">${days.map((n, i) => `<option value="${i}">${n}</option>`).join('')}</select>
        <input id="sDate" type="date" value="${today}" min="${today}" style="display:none"><input id="sTime" type="time" value="09:00"></div>
      <label>Permissions</label><select id="sPerm">${[['plan', 'Read only'], ['acceptEdits', 'Can edit files'], ['bypassPermissions', 'Full access']].map(([v, l]) => `<option value="${v}" ${(d.permissionMode || S.settings.agentPermission) === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <div class="hint">Anything that would publish, post or send still waits for your OK in the job's chat.</div>
    </div>
    <div class="row" style="margin-top:14px"><button class="primary" id="sSave">Schedule it</button>
      <label class="small muted"><input type="checkbox" id="sWin" ${S.settings.startWithWindows ? 'checked' : ''}> Start AI Workbench with Windows (minimised) so jobs run</label></div>`
      : '<p class="muted">Add a project folder first (Projects tab).</p>'}
  </div>`;
  bindMics(main);
  const typeSel = $('#sType');
  if (typeSel) typeSel.onchange = () => { $('#sDay').style.display = typeSel.value === 'weekly' ? '' : 'none'; $('#sDate').style.display = typeSel.value === 'once' ? '' : 'none'; };
  $('#sSave')?.addEventListener('click', async () => {
    S.schedules = await call('schedule:save', { projectId: $('#sProj').value, teamId: $('#sTeam').value, text: $('#sText').value, permissionMode: $('#sPerm').value, when: { type: typeSel.value, time: $('#sTime').value, day: $('#sDay').value, date: $('#sDate').value } });
    toast('Scheduled.'); renderSchedule();
  });
  $('#sWin')?.addEventListener('change', async e => { const r = await call('settings:save', { startWithWindows: e.target.checked }); S.settings = r.settings; toast(e.target.checked ? 'AI Workbench will start with Windows.' : 'AI Workbench will not start with Windows.'); });
  main.querySelectorAll('.sched').forEach(el => {
    const id = el.dataset.s;
    el.querySelector('.stog').onchange = async e => { S.schedules = await call('schedule:toggle', { id, enabled: e.target.checked }); renderSchedule(); };
    el.querySelector('.srun').onclick = async () => { const c = await call('schedule:run', { id }); if (c) openChat(c.id); };
    el.querySelector('.slast')?.addEventListener('click', () => openChat(S.schedules.find(s => s.id === id).lastChatId));
    el.querySelector('.sdel').onclick = async () => { if (confirm('Delete this scheduled job?')) { S.schedules = await call('schedule:remove', { id }); renderSchedule(); } };
  });
}

// ---------- import ----------
async function renderImport() {
  const ai = await api.invoke('claudeai:status').catch(() => ({}));
  const mem = await api.invoke('memory:status').catch(() => ({}));
  main.innerHTML = `<div class="page"><h1>Import</h1><p class="lead">Bring your existing work into AI Workbench. Nothing is uploaded anywhere.</p>
    <div class="cards">
      <div class="card"><h3>Claude Code projects</h3><p>Every folder you've used Claude Code in, with its past sessions. You can continue any session as an agent.</p>
        <button class="primary" id="impCC">Import Claude Code projects</button><p class="small" id="ccRes" style="margin-top:8px"></p></div>
      <div class="card"><h3>claude.ai chats and Projects</h3>
        <p>claude.ai has no API for your chats, so this uses its official export. Click below, then <b>Export data</b>. claude.ai emails you a link; download the zips (or the single data zip) and the app imports them by itself${ai.watching ? '' : ' (turn on auto-import in Settings)'}.</p>
        <div class="row"><button class="primary" id="openAI">Export from claude.ai</button><button id="impAI">Choose zips…</button></div>
        <p class="small muted" style="margin-top:8px">${ai.watching ? `Watching ${esc(ai.dir || 'Downloads')} for the export.` : 'Auto-import is off.'}${ai.last ? ` Last import ${agoText(ai.last.at)}: ${ai.last.chats} new chats, ${ai.last.updated || 0} updated, ${ai.last.projects} projects.` : ''}</p>
        <p class="small" id="aiRes"></p></div>
      <div class="card"><h3>Memory for the local AI</h3>
        <p>One search index over all your chats (claude.ai and here), every project's documents and your claude.ai memory. The local AI looks things up here before answering, so more questions are answered without Claude.</p>
        <p class="small" id="memRes">${mem.chunks ? `${mem.chunks.toLocaleString()} passages: ${mem.chats.toLocaleString()} from chats, ${mem.docs.toLocaleString()} from documents, ${mem.memory} from claude.ai memory. Updated ${agoText(mem.at)}.` : 'Not built yet.'}${mem.building ? ' Updating…' : ''}</p>
        <button id="memBuild">${mem.chunks ? 'Update now' : 'Build memory'}</button></div>
    </div>
    <h2>Folders from My Files</h2><p class="muted">Tick the folders to add as projects.</p>
    <div class="checks" id="mf">Loading…</div>
    <div class="row" style="margin-top:10px"><button class="primary" id="addMF">Add selected</button><button id="pickFolder">Choose another folder…</button></div></div>`;
  $('#impCC').onclick = async e => { e.target.disabled = true; try { const r = await call('import:claudeCode'); $('#ccRes').textContent = `Imported ${r.sessions} new sessions in ${r.projects} projects.`; } finally { e.target.disabled = false; } };
  $('#openAI').onclick = () => { call('claudeai:open'); toast('Opened claude.ai in your browser. Click Export data there.'); };
  $('#impAI').onclick = async () => { const r = await call('import:claudeAi'); if (r) $('#aiRes').textContent = `Imported ${r.chats} new chats, ${r.updated || 0} updated, ${r.projects} projects.`; };
  $('#memBuild').onclick = async e => { e.target.disabled = true; $('#memRes').textContent = 'Updating… (runs on the GPU, a few minutes the first time)'; try { await call('memory:index'); renderImport(); } finally { e.target.disabled = false; } };
  $('#pickFolder').onclick = async () => { const p = await call('project:newFromFolder'); if (p) go('project', p.id); };
  const list = await call('myfiles:suggest');
  $('#mf').innerHTML = list.length ? list.map(f => `<label class="${f.depth === 2 ? 'd2' : ''}"><input type="checkbox" value="${esc(f.path)}" ${f.added ? 'checked disabled' : ''}> ${esc(f.name)}${f.added ? ' <span class="muted small">(added)</span>' : ''}</label>`).join('') : '<span class="muted">No My Files folder was found on the Desktop.</span>';
  $('#addMF').onclick = async () => {
    const paths = [...document.querySelectorAll('#mf input:checked:not(:disabled)')].map(i => i.value);
    if (!paths.length) return toast('Tick at least one folder.');
    const n = await call('myfiles:add', { paths });
    toast(`Added ${n} projects.`);
    renderImport();
  };
}

// ---------- learning ----------
const LEVEL = {
  strong: ['Strong', 'ok', 'Most of its answers here pass the check.'], mixed: ['Mixed', 'warn', 'About half its answers here pass.'],
  weak: ['Weak', 'err', 'Most answers here go to Claude.'], covered: ['Well covered', 'ok', 'Lots of material; not tested much yet.'],
  thin: ['Thin', 'warn', 'Some material; not tested much yet.'], little: ['Little', 'err', 'Very little material.'],
};
const COV = { strong: ['Knows a lot', 'ok'], some: ['Knows some', 'warn'], thin: ['Knows little', 'warn'], none: ['Nothing yet', 'err'] };
const LCOLOR = { strong: '#3F7A3A', covered: '#3F7A3A', some: '#156A6A', mixed: '#A87A12', thin: '#A87A12', little: '#B3452F', weak: '#B3452F', none: '#B3452F' };
const chip = ([label, cls]) => `<span class="lvl ${cls}">${esc(label)}</span>`;
const unreadText = u => { const e = Object.entries(u || {}).filter(([x]) => !['.png', '.jpg', '.jpeg', '.gif', '.svg', '.ico', '.zip', '.exe', '.dll', '(none)', '.lock', '.log'].includes(x)).sort((a, b) => b[1] - a[1]); return e.length ? e.slice(0, 4).map(([x, n]) => `${n} ${x}`).join(', ') : ''; };
const LF = () => (S.learnForm = S.learnForm || { name: '', goal: '', files: [], folders: [], web: false, chrome: false, focus: '', depth: 'quick' });
const STEP_ICON = { collect: '📄', web: '🌐', read: '🔎', memory: '🧠', map: '🗺️' };

async function renderLearning() {
  if (!S.learnData) main.innerHTML = '<div class="page"><h1>Learning</h1><p class="lead">Loading…</p></div>';
  const d = S.learnData = await call('learning:overview');
  if (S.view !== 'learning') return;
  const T = d.totals, tr = d.training, f = LF();
  const rate = T.asked ? Math.round(100 * T.kept / T.asked) : null;
  const topicsList = d.topics || [];
  if (S.learnSel && !topicsList.find(t => t.id === S.learnSel)) S.learnSel = null;
  main.innerHTML = `<div class="page wide"><h1>Learning</h1>
    <p class="lead">Teach your local AI a topic from your files, your folders and the web. Everything it learns goes into its memory on this laptop, and the map below redraws itself.</p>

    <h2>Teach it something</h2>
    <div class="card teach" id="drop">
      <div class="row"><input id="lName" list="lTopics" placeholder="Topic, e.g. Product management" value="${esc(f.name)}" style="flex:1">
        <datalist id="lTopics">${topicsList.map(t => `<option value="${esc(t.name)}">`).join('')}</datalist>
        <input id="lGoal" placeholder="Why (optional), e.g. to prepare for PM interviews" value="${esc(f.goal)}" style="flex:1.4"></div>
      <div class="sources">
        <div class="src"><b>Your files</b><span class="small muted">PDF, Word, PowerPoint, text. Or drop them anywhere on this card.</span><button id="lFiles">Add files…</button></div>
        <div class="src"><b>A folder</b><span class="small muted">Everything readable inside it, including subfolders.</span><button id="lFolders">Add folder…</button></div>
        <div class="src"><label><input type="checkbox" id="lWeb" ${f.web ? 'checked' : ''}> <b>The web, through Claude</b></label><span class="small muted">Claude searches public sites, docs and GitHub repositories and writes notes with sources. Uses your Claude plan.</span>
          <select id="lDepth" ${f.web ? '' : 'disabled'}><option value="quick" ${f.depth !== 'thorough' ? 'selected' : ''}>Quick: Haiku, 3-4 sources (lightest)</option><option value="thorough" ${f.depth === 'thorough' ? 'selected' : ''}>Thorough: Sonnet, 6+ sources</option></select>
          <label class="small"><input type="checkbox" id="lChrome" ${f.chrome ? 'checked' : ''} ${f.web ? '' : 'disabled'}> Use my Chrome (Claude in Chrome; loads your connectors, so it costs much more)</label></div>
      </div>
      ${f.files.length || f.folders.length ? `<div class="picked">${[...f.files.map(x => ['file', x]), ...f.folders.map(x => ['folder', x])].map(([k, x], i) => `<span class="pick">${k === 'folder' ? '📁' : '📄'} ${esc(x.split(/[\\/]/).pop())}<button class="link" data-unpick="${k}:${esc(x)}">×</button></span>`).join('')}</div>` : ''}
      <div class="row" style="margin-top:12px"><input id="lFocus" placeholder="Focus for web research (optional), e.g. prioritisation frameworks and roadmaps" value="${esc(f.focus)}" style="flex:1" ${f.web ? '' : 'disabled'}>
        <button id="lCheck">Check what it knows</button><button class="primary" id="lStart" ${d.learning ? 'disabled' : ''}>Start learning</button></div>
      <div id="lRes" class="small" style="margin-top:10px"></div>
    </div>

    <h2>How it learns</h2>
    <div id="pipe">${pipeline(d)}</div>

    <h2>Knowledge map</h2>
    <div class="card mapcard"><div id="map">${knowledgeMap(d)}</div>
      <div class="legend small muted"><span><i style="background:${LCOLOR.strong}"></i>knows a lot</span><span><i style="background:${LCOLOR.some}"></i>some</span><span><i style="background:${LCOLOR.thin}"></i>a little</span><span><i style="background:${LCOLOR.none}"></i>nothing yet</span><span>Big circles: topics you taught it. Small: areas from your projects and chats. Click a topic.</span></div>
      <div id="tdetail">${topicDetail(topicsList.find(t => t.id === S.learnSel))}</div></div>

    <h2>How it does</h2>
    <div class="cards">
      <div class="card"><h3>What it knows</h3><div class="big">${T.passages.toLocaleString()}</div><p>passages in memory from your chats, documents, taught topics and claude.ai memory.${d.at ? ` Updated ${agoText(d.at)}.` : ''}</p></div>
      <div class="card"><h3>Answers without Claude</h3><div class="big">${rate == null ? '—' : rate + '%'}</div><p>${T.asked ? `of ${T.asked} checked local answers passed.` : 'Ask questions in Auto mode and results show up here.'}</p></div>
      <div class="card"><h3>Where it falls short</h3><div class="kv"><span>Missing knowledge</span><b>${T.gaps}</b><span>Had the notes, answer failed</span><b>${T.weak}</b></div>
        <p class="small" style="margin-top:10px">Missing knowledge: teach it the topic. Failed with the notes: a stronger model or training.</p></div>
    </div>
    <div class="tblwrap" style="margin-top:16px"><table class="tbl"><thead><tr><th>Area</th><th>Level</th><th>Chats</th><th>From chats</th><th>From documents</th><th>Local answers</th><th>Can't read</th></tr></thead><tbody>
    ${d.rows.map(r => `<tr><td>${r.projectId ? `<a href="#" data-proj="${r.projectId}">${esc(r.name)}</a>` : esc(r.name)}</td>
      <td title="${esc(LEVEL[r.level][2])}">${chip(LEVEL[r.level])}</td><td>${r.chats || ''}</td><td>${r.chatPassages || ''}</td>
      <td>${r.docPassages ? r.docPassages + (r.files ? ` <span class="muted small">(${r.files} files)</span>` : '') : r.memory || ''}</td>
      <td>${r.asked ? `${r.kept} of ${r.asked} passed${r.gaps ? ` <span class="muted small">· ${r.gaps} missing</span>` : ''}` : '<span class="muted">not tested</span>'}</td>
      <td class="small muted">${esc(unreadText(r.unreadable))}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">Nothing yet.</td></tr>'}
    </tbody></table></div>

    <h2>Recent misses</h2>
    ${d.misses.length ? `<div class="misses">${d.misses.slice(0, 12).map(m => `<div class="miss"><div class="row" style="justify-content:space-between"><span>${chip(m.cause === 'gap' ? ['Missing knowledge', 'err'] : ['Answer failed', 'warn'])} <span class="muted small">${esc(m.area)} · ${agoText(m.at)}${m.escalated ? ' · Claude answered' : ''}</span></span>
      <span><button class="link" data-open="${m.chatId}">Open</button><button class="link" data-want="${esc(m.question)}">Teach this</button></span></div>
      <div>${esc(m.question)}</div>${m.reason ? `<div class="small muted">${esc(m.reason)}</div>` : ''}</div>`).join('')}</div>` : '<p class="muted">No misses yet.</p>'}

    <h2>Training (optional)</h2>
    <div class="cards">
      <div class="card"><h3>Trained model</h3>${tr.ran ? `<p>Fine-tuned on ${tr.trainPairs} pairs from your own messages and documents. Installed as <b>workbench-me</b>.</p>
        ${tr.compare ? `<div class="kv">${tr.compare.map(c => `<span>${esc(c.setup)}</span><b>${c.correct} of ${c.total} right</b>`).join('')}</div>` : ''}
        <p class="small" style="margin-top:10px">Memory beat training on exact facts, so learning above goes into memory. Training only uses your own files, never Claude's notes.</p>` : '<p>No training run on this laptop yet.</p>'}
        <div class="row"><button id="gPlan">Save topics as training plan</button><span class="muted small" id="planRes">${tr.plan ? `Saved ${agoText(tr.plan)}.` : ''}</span></div></div>
    </div></div>`;
  bindLearning(d);
}

// The learning pipeline as a picture: sources feed in on the left, each step lights up as the run reaches it.
function pipeline(d) {
  const run = d.learning?.job || (d.topics || []).flatMap(t => (t.jobs || []).map(j => ({ ...j, topic: t.name }))).sort((a, b) => b.at - a.at)[0];
  const topicName = d.learning?.topic || run?.topic;
  const steps = run?.steps || [['collect', 'Collect your files'], ['web', 'Research the web with Claude'], ['read', 'Read and index on the GPU'], ['memory', 'Add to memory'], ['map', 'Update the map']].map(([key, label]) => ({ key, label, status: 'idle' }));
  const said = { idle: '', waiting: 'waiting', running: 'working…', done: 'done', skipped: 'not used', failed: 'failed' };
  return `<div class="pipe">
    <div class="pipe-src"><div class="psrc">📄 Your files</div><div class="psrc">📁 Folders</div><div class="psrc">🌐 Web via Claude</div><div class="psrc">🧭 Your Chrome</div></div>
    <div class="pipe-arrow">→</div>
    ${steps.map((s, i) => `<div class="pstep ${s.status}"><div class="picon">${STEP_ICON[s.key]}</div><b>${esc(s.label)}</b><span class="small">${esc(said[s.status] || '')}</span>${s.detail ? `<span class="small muted">${esc(s.detail)}</span>` : ''}</div>${i < steps.length - 1 ? '<div class="pipe-arrow">→</div>' : ''}`).join('')}
  </div>
  <p class="small muted">${run ? `${d.learning ? 'Learning now' : 'Last run'}: <b>${esc(topicName || '')}</b>, ${agoText(run.at)}${run.status === 'failed' ? ' · failed: ' + esc(run.error || '') : run.status === 'stopped' ? ' · stopped' : ''}` : 'Nothing learned yet. Name a topic above, add sources and press Start learning.'}
  ${d.learning ? ' <button class="link danger" id="lStop">Stop</button>' : ''} The local model answers from memory; it never sends your files anywhere. Only the web step uses Claude.</p>`;
}

// Mind map: your local AI in the middle-left, your project areas on a half-ring to the left, and the topics you
// taught it on the right, each with its subtopics around it.
function knowledgeMap(d) {
  const topicsList = d.topics || [];
  const W = 1400, H = Math.max(720, 300 * topicsList.length), cx = topicsList.length ? 520 : W / 2, cy = H / 2;
  const areas = d.rows.filter(r => !String(r.projectId || "").startsWith("topic-") && r.passages).slice(0, 14);
  if (!areas.length && !topicsList.length) return "<p class=\"muted\">The map appears once memory is built.</p>";
  const clip = (s, n) => s.length > n ? s.slice(0, n - 1) + "…" : s;
  const busy = d.learning?.topicId;
  let lines = "", nodes = "";
  // Areas: a half-ring on the left (a full ring when nothing has been taught yet), two staggered radii.
  const from = topicsList.length ? Math.PI * 0.55 : -Math.PI / 2, range = topicsList.length ? Math.PI * 0.9 : Math.PI * 2;
  areas.forEach((ar, i) => {
    const ang = from + range * (i + 0.5) / areas.length, r = i % 2 ? 300 : 215;
    const x = cx + r * Math.cos(ang), y = cy + r * Math.sin(ang) * 0.9, right = Math.cos(ang) >= 0;
    lines += `<line x1="${cx}" y1="${cy}" x2="${x}" y2="${y}" class="ml"/>`;
    nodes += `<g class="mnode area" ${ar.projectId ? `data-proj="${ar.projectId}"` : ""}><title>${esc(ar.name)}: ${ar.passages} passages</title><circle cx="${x}" cy="${y}" r="${7 + Math.min(9, Math.sqrt(ar.passages) / 5)}" fill="${LCOLOR[ar.level]}" opacity=".55"/>
      <text x="${x + (right ? 16 : -16)}" y="${y + 4}" text-anchor="${right ? "start" : "end"}">${esc(clip(ar.name, 24))}</text></g>`;
  });
  // Topics: stacked on the right; subtopics around each one, away from the centre.
  topicsList.forEach((t, i) => {
    const n = topicsList.length, ang = n === 1 ? 0 : -0.75 + 1.5 * i / (n - 1);
    const x = cx + 360 * Math.cos(ang), y = cy + (n === 1 ? 0 : (i - (n - 1) / 2) * 290);
    const subs = t.subtopics, spread = Math.min(2 * Math.PI - 1.3, Math.max(1.4, subs.length * 0.45));
    subs.forEach((s, k) => {
      const sa = -spread / 2 + spread * (k + 0.5) / subs.length, rr = subs.length > 7 && k % 2 ? 235 : 160;
      const sx = x + rr * Math.cos(sa), sy = y + rr * Math.sin(sa) * 0.92, right = Math.cos(sa) >= -0.05;
      lines += `<line x1="${x}" y1="${y}" x2="${sx}" y2="${sy}" class="ml"/>`;
      nodes += `<g class="mnode sub" data-topic="${t.id}"><title>${esc(s.name)}: ${esc(s.summary || "")} (${s.hits || 0} close matches)</title><circle cx="${sx}" cy="${sy}" r="${6 + Math.min(6, (s.hits || 0) / 5)}" fill="${LCOLOR[s.level || "none"]}"/>
        <text x="${sx + (right ? 12 : -12)}" y="${sy + 4}" text-anchor="${right ? "start" : "end"}">${esc(clip(s.name, 30))}</text></g>`;
    });
    lines += `<line x1="${cx}" y1="${cy}" x2="${x}" y2="${y}" class="ml main"/>`;
    nodes += `<g class="mnode topic ${busy === t.id ? "busy" : ""} ${S.learnSel === t.id ? "sel" : ""}" data-topic="${t.id}"><title>${esc(t.name)}: click for details</title><circle cx="${x}" cy="${y}" r="30" fill="${LCOLOR[t.level || "none"]}"/>
      <text x="${x}" y="${y + 48}" text-anchor="middle" class="tl">${esc(clip(t.name, 26))}</text></g>`;
  });
  return `<svg viewBox="0 0 ${W} ${H}" class="mindmap" role="img" aria-label="Knowledge map">${lines}
    <g class="mnode root"><circle cx="${cx}" cy="${cy}" r="44"/><text x="${cx}" y="${cy - 2}" text-anchor="middle">Your</text><text x="${cx}" y="${cy + 14}" text-anchor="middle">local AI</text></g>${nodes}</svg>`;
}

function topicDetail(t) {
  if (!t) return (S.learnData?.topics || []).length ? '' : '<p class="small muted">No taught topics yet.</p>';
  const inv = t.inv || {};
  return `<div class="tdetail"><div class="row" style="justify-content:space-between"><h3>${esc(t.name)} ${t.level ? chip(COV[t.level]) : ''}</h3>
      <span><button id="tMore">Teach it more</button><button class="link danger" id="tDel">Remove topic</button></span></div>
    ${t.goal ? `<p class="small muted">${esc(t.goal)}</p>` : ''}
    <div class="kv small"><span>Material</span><b>${inv.files || 0} of your files, ${inv.web || 0} web notes (${inv.mb || 0} MB)</b><span>Close matches in memory</span><b>${t.hits || 0}</b><span>Last updated</span><b>${t.updatedAt ? agoText(t.updatedAt) : '—'}</b></div>
    <div class="subs">${t.subtopics.map(s => `<div class="subt"><i style="background:${LCOLOR[s.level || 'none']}"></i><b>${esc(s.name)}</b> <span class="small muted">${s.hits || 0} matches${s.from === 'web' ? ' · from the web' : s.from === 'files' ? ' · from your files' : ''}</span>${s.summary ? `<div class="small muted">${esc(s.summary)}</div>` : ''}</div>`).join('') || '<p class="small muted">Subtopics appear after the first run.</p>'}</div>
    ${t.sources.length ? `<p class="small" style="margin-top:10px"><b>Sources:</b> ${t.sources.slice(-12).map(s => `${s.kind === 'web' ? '🌐' : s.kind === 'folder' ? '📁' : '📄'} ${esc(s.label.split(/[\\/]/).pop())}`).join(' · ')}</p>` : ''}
    ${(t.jobs || []).length ? `<p class="small muted">Runs: ${(t.jobs || []).slice(0, 5).map(j => `${agoText(j.at)} ${j.status}`).join(' · ')}</p>` : ''}
    <p class="small"><button class="link" data-askchat="${esc(t.name)}">Ask the local AI about ${esc(t.name)}</button></p></div>`;
}

function bindLearning(d) {
  const f = LF();
  const sync = () => { f.name = $('#lName').value; f.goal = $('#lGoal').value; f.focus = $('#lFocus').value; f.web = $('#lWeb').checked; f.chrome = $('#lChrome').checked; f.depth = $('#lDepth').value; };
  ['#lName', '#lGoal', '#lFocus'].forEach(s => $(s).oninput = sync);
  $('#lName').onchange = () => { sync(); const t = (d.topics || []).find(x => x.name.toLowerCase() === f.name.trim().toLowerCase()); if (t && !f.goal) { f.goal = t.goal; $('#lGoal').value = t.goal; } };
  $('#lWeb').onchange = () => { sync(); $('#lChrome').disabled = !f.web; $('#lFocus').disabled = !f.web; $('#lDepth').disabled = !f.web; if (!f.web) { $('#lChrome').checked = false; f.chrome = false; } };
  $('#lChrome').onchange = sync; $('#lDepth').onchange = sync;
  const addPaths = (kind, paths) => { sync(); for (const p of paths) if (p && !f[kind].includes(p)) f[kind].push(p); renderLearning(); };
  $('#lFiles').onclick = async () => addPaths('files', await call('topics:pickFiles'));
  $('#lFolders').onclick = async () => addPaths('folders', await call('topics:pickFolder'));
  main.querySelectorAll('[data-unpick]').forEach(b => b.onclick = () => { const [k, ...rest] = b.dataset.unpick.split(':'); const p = rest.join(':'); f[k === 'folder' ? 'folders' : 'files'] = f[k === 'folder' ? 'folders' : 'files'].filter(x => x !== p); sync(); renderLearning(); });
  const drop = $('#drop');
  drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); addPaths('files', [...e.dataTransfer.files].map(x => api.pathOf(x)).filter(Boolean)); };
  $('#lCheck').onclick = async () => {
    sync(); if (!f.name.trim()) return toast('Name the topic first.');
    $('#lRes').innerHTML = '<span class="muted">Searching memory…</span>';
    const c = await call('learning:coverage', { topic: f.name });
    $('#lRes').innerHTML = `${chip(COV[c.level])} <b>${c.hits}</b> close matches in memory now${c.sources.length ? ': ' + c.sources.slice(0, 4).map(s => esc(s.title.slice(0, 60))).join(' · ') : ''}. ${c.level === 'strong' ? 'It already knows a lot; teach it more only for depth.' : 'Add files or turn on web research, then press Start learning.'}`;
  };
  $('#lStart').onclick = async e => {
    sync(); if (!f.name.trim()) return toast('Name the topic first, e.g. Product management.');
    const existing = (d.topics || []).find(x => x.name.toLowerCase() === f.name.trim().toLowerCase());
    if (!f.files.length && !f.folders.length && !f.web && !existing) return toast('Add files or a folder, or turn on web research.');
    e.target.disabled = true;
    try {
      const t = existing || await call('topics:create', { name: f.name, goal: f.goal });
      await call('topics:learn', { id: t.id, files: f.files, folders: f.folders, web: f.web, chrome: f.chrome, focus: f.focus, depth: f.depth });
      S.learnSel = t.id; S.learnForm = null;
      toast(`Learning "${t.name}". You can keep working; the map updates when it's done.`);
      renderLearning();
    } catch { e.target.disabled = false; }
  };
  $('#lStop') && ($('#lStop').onclick = () => call('topics:stop'));
  main.querySelectorAll('[data-topic]').forEach(g => g.onclick = () => { S.learnSel = g.dataset.topic; $('#tdetail').innerHTML = topicDetail((d.topics || []).find(t => t.id === S.learnSel)); $('#map').innerHTML = knowledgeMap(d); bindLearning(d); $('#tdetail').scrollIntoView({ behavior: 'smooth', block: 'nearest' }); });
  main.querySelectorAll('[data-proj]').forEach(a => a.onclick = e => { e.preventDefault(); go('project', a.dataset.proj); });
  main.querySelectorAll('[data-open]').forEach(b => b.onclick = () => go('chat', b.dataset.open));
  main.querySelectorAll('[data-want]').forEach(b => b.onclick = () => { f.name = b.dataset.want.slice(0, 80); f.web = true; renderLearning().then(() => $('.page')?.scrollTo({ top: 0, behavior: 'smooth' })); });
  main.querySelectorAll('[data-askchat]').forEach(b => b.onclick = () => newChat());
  const sel = (d.topics || []).find(t => t.id === S.learnSel);
  $('#tMore') && ($('#tMore').onclick = () => { Object.assign(f, { name: sel.name, goal: sel.goal }); renderLearning().then(() => $('.page')?.scrollTo({ top: 0, behavior: 'smooth' })); });
  $('#tDel') && ($('#tDel').onclick = async () => { if (!confirm(`Remove "${sel.name}" and the copies of its files from memory? Your original files are not touched.`)) return; await call('topics:remove', { id: sel.id }); S.learnSel = null; renderLearning(); });
  $('#gPlan').onclick = async () => { const r = await call('learning:savePlan'); $('#planRes').textContent = `Saved ${r.goals.length} topics to ${r.file}.`; };
}

// ---------- settings ----------
function renderSettings() {
  const s = S.settings;
  const f = (k, label, hint, type = 'text') => `<label>${label}</label><input data-k="${k}" type="${type}" value="${esc(s[k])}">${hint ? `<div class="hint">${hint}</div>` : ''}`;
  const sel = (k, label, opts, hint) => `<label>${label}</label><select data-k="${k}">${opts.map(([v, l]) => `<option value="${v}" ${String(s[k]) === String(v) ? 'selected' : ''}>${l}</option>`).join('')}</select>${hint ? `<div class="hint">${hint}</div>` : ''}`;
  const onoff = [['true', 'On'], ['false', 'Off']];
  main.innerHTML = `<div class="page"><h1>Settings</h1><p class="lead">Your data is stored in a local folder.</p>
    <h2>Routing</h2>
    <div class="form">
      ${sel('routerPreference', 'Router preference', [['local', 'Prefer local (save the most tokens)'], ['balanced', 'Balanced'], ['claude', 'Prefer Claude (best quality)']], 'How eagerly Auto sends messages to the local AI.')}
      ${f('localModel', 'Local chat model', 'Any model you have in Ollama, e.g. qwen3:4b or qwen3:8b.')}
      ${f('embedModel', 'Local embedding model', 'Used to index project files.')}
      ${f('localCtx', 'Local context size (tokens)', 'Higher remembers more but uses more GPU memory.', 'number')}
      ${f('claudeLight', 'Claude model for light work', 'Used when Auto picks Claude for a medium task, and for checking local answers.')}
      ${f('claudeHeavy', 'Claude model for heavy work', 'Used for code, complex tasks and agents.')}
      ${f('claudeTop', 'Claude model for "Claude max"', '')}
      ${sel('slimAttachments', 'Trim long attachments locally', onoff, 'Before a long file goes to Claude, the local AI keeps only the passages that matter.')}
      ${f('slimThreshold', 'Trim files longer than (characters)', '', 'number')}
    </div>
    <h2>Local first</h2>
    <div class="form">
      ${sel('smartRouting', 'Try the local AI first', onoff, 'In Auto, everything except heavy coding and current-events questions goes to the local AI first.')}
      ${sel('answerCheck', 'Check local answers', [['local', 'Yes, with the local AI (free)'], ['off', 'Only catch "I don\'t know" answers']], 'A local answer that fails the check goes to Claude.')}
      ${f('checkModel', 'Model that checks answers', 'Leave empty to use the local chat model. A different model (e.g. qwen3:4b-instruct) is a stricter judge of a trained model.')}
      ${sel('autoEscalate', 'Send failed answers to Claude automatically', onoff, 'Off: you decide with the Check with Claude button.')}
      ${f('escalateMaxPlanPct', 'Stop sending to Claude above (% of weekly plan)', 'Above this, answers that fail the check stay local and you decide.', 'number')}
      ${sel('useMemory', 'Let the local AI use your memory', onoff, 'Searches your past chats, documents and claude.ai memory before answering.')}
      ${sel('autoIndexMemory', 'Update memory automatically', onoff, 'After each claude.ai import and when the app starts. Only new or changed passages are processed.')}
    </div>
    <h2>GPU protection</h2>
    <div class="form">
      ${f('gpuTempLimit', 'Pause local AI above (°C)', 'New jobs wait for the GPU to cool. If it stays hot, they run on the CPU.', 'number')}
      ${f('gpuMinFreeMB', 'Free GPU memory needed (MB)', 'If a game or another app is using the GPU memory, the local AI runs on the CPU instead.', 'number')}
      ${f('localKeepAlive', 'Unload the model when idle after', 'For example 5m or 10m. Frees GPU memory sooner when lower.')}
    </div>
    <h2>Voice</h2>
    <div class="form">
      ${sel('voiceQuality', 'Speech recognition', [['standard', 'Standard: fast, 133 MB download'], ['high', 'High accuracy: slower, 390 MB download']], 'Runs on this laptop with Whisper. Audio never leaves it.')}
      ${sel('voiceLanguage', 'Language you speak', [['english', 'English'], ['hindi', 'Hindi'], ['auto', 'Detect automatically']], '')}
      ${sel('voiceAutoSend', 'Send after speaking', onoff, 'Off lets you check the text before sending.')}
    </div>
    <h2>Teams and agents</h2>
    <div class="form">
      ${sel('agentPermission', 'Default agent permissions', [['plan', 'Read only (plan)'], ['default', 'Ask (edits blocked)'], ['acceptEdits', 'Can edit files'], ['bypassPermissions', 'Full access']], 'What new agents may do in the project folder.')}
      ${f('maxAgents', 'Jobs running at once', '', 'number')}
      ${f('allowedCommands', 'Commands agents may run', 'Comma-separated test commands agents may run (with any arguments) without asking. Not in read-only mode. Bare interpreters such as node or python are ignored, because they would run any code.')}
      ${sel('teamLearning', 'Suggest lessons after each job', onoff, 'Uses the local AI. Nothing is learned until you approve it on the Team page.')}
      ${sel('startWithWindows', 'Start with Windows', onoff, 'Starts minimised so scheduled jobs run.')}
    </div>
    <h2>Import</h2>
    <div class="form">
      ${sel('autoImportClaudeAi', 'Import claude.ai exports automatically', onoff, 'Watches Downloads for the export zip. Takes effect after a restart.')}
    </div>
    <h2>Advanced</h2>
    <div class="form">
      ${f('claudePath', 'Claude Code program', 'Leave empty to find it automatically. Found: ' + esc(S.claudePath || 'nothing'))}
      ${f('ollamaUrl', 'Ollama address', '')}
      <label>Local AI instructions</label><textarea data-k="localSystemPrompt" rows="3">${esc(s.localSystemPrompt)}</textarea>
      <label>Claude chat instructions</label><textarea data-k="claudeChatSystem" rows="3">${esc(s.claudeChatSystem)}</textarea>
    </div>
    <div class="row" style="margin-top:16px"><button class="primary" id="saveS">Save settings</button><button class="link" id="openData">Open data folder</button></div></div>`;
  $('#saveS').onclick = async () => {
    const v = {};
    main.querySelectorAll('[data-k]').forEach(el => { v[el.dataset.k] = el.value === 'true' ? true : el.value === 'false' ? false : el.value; });
    const r = await call('settings:save', v);
    S.settings = r.settings; S.claudePath = r.claudePath;
    toast('Settings saved.');
    renderSettings();
  };
  $('#openData').onclick = () => call('shell:open', { target: S.dataDir });
}

// ---------- startup ----------
async function init() {
  const d = await api.invoke('app:init');
  Object.assign(S, { settings: d.settings, chats: d.chats, projects: d.projects, usage: d.usage, claudePath: d.claudePath, ollama: d.ollama, dataDir: d.dataDir, team: d.team || S.team });
  S.running = new Set(d.running);
  S.schedules = await api.invoke('schedule:list').catch(() => []);

  document.querySelectorAll('.tab').forEach(b => b.onclick = () => { S.tab = b.dataset.tab; renderSide(); });
  document.querySelectorAll('[data-go]').forEach(b => b.onclick = () => go(b.dataset.go));
  $('#newChat').onclick = () => newChat();
  $('#search').oninput = e => { S.filter = e.target.value; renderSide(); };
  $('#list').onclick = async e => {
    const el = e.target.closest('[data-chat],[data-project],#addFolder');
    if (!el) return;
    if (el.id === 'addFolder') { const p = await call('project:newFromFolder'); if (p) go('project', p.id); }
    else if (el.dataset.chat) openChat(el.dataset.chat);
    else go('project', el.dataset.project);
  };
  document.addEventListener('keydown', e => {
    if (e.ctrlKey && e.code === 'Space') { e.preventDefault(); const f = document.activeElement?.id; micToggle(['jobText', 'sText'].includes(f) ? '#' + f : '#input'); }
    if (e.key === 'Escape') { if (rec.on) micCancel(); else if ($('#drawer').className) closeDrawer(); }
  });
  $('#drawer').addEventListener('click', e => { if (e.target.id === 'drawer') closeDrawer(); });

  api.on('chats:changed', l => { S.chats = l; renderSide(); });
  api.on('projects:changed', l => { S.projects = l; renderSide(); if (S.view === 'project') renderProject(); });
  api.on('chat:event', onChatEvent);
  api.on('debug:open', id => openChat(id));
  api.on('gpu', g => { S.gpu = g; renderStatus(); });
  api.on('usage', u => { S.usage = u; renderStatus(); if (S.view === 'home') renderHome(); });
  api.on('ollama', o => { S.ollama = o; renderStatus(); if (S.view === 'home') renderHome(); });
  api.on('toast', t => toast(t));
  api.on('learning:job', ({ topicId, job }) => { if (S.view !== 'learning' || !S.learnData) return; S.learnData.learning = job.status === 'running' ? { topicId, topic: (S.learnData.topics || []).find(t => t.id === topicId)?.name, job } : null; const el = $('#pipe'); if (el) { el.innerHTML = pipeline(S.learnData); const st = $('#lStop'); if (st) st.onclick = () => call('topics:stop'); } });
  api.on('learning:changed', () => { if (S.view === 'learning') renderLearning(); });
  api.on('memory:progress', p => { const el = $('#memRes'); if (el && !p.finished) el.textContent = `Updating memory: ${p.done.toLocaleString()} of ${p.total.toLocaleString()} new passages…`; });
  api.on('gpu:guard', st => { if (st.state === 'cooling' && st.note) toast(st.note); });
  api.on('team:changed', t => { S.team = t; renderSide(); if (S.view === 'team' && !$('#drawer').className) renderTeam(); if (S.view === 'home') renderHome(); });
  api.on('schedules:changed', l => { S.schedules = l; if (S.view === 'schedule') renderSchedule(); });
  api.on('voice:progress', p => { S.voiceNote = p.done ? 'Transcribing…' : `Downloading speech model (one time): ${p.pct}%`; paintMic(); });
  api.on('index:progress', p => {
    S.indexing[p.projectId] = p;
    if (S.view === 'project' && S.projectId === p.projectId) {
      const bar = main.querySelector('.progress > i');
      if (bar) bar.style.width = Math.round(100 * p.done / (p.total || 1)) + '%'; else renderProject();
    }
  });
  api.on('pull:progress', p => {
    S.pull[p.name] = p.total ? `${p.status} ${Math.round(100 * p.done / p.total)}%` : p.status;
    const el = document.getElementById('pull-' + p.name.replace(/[^a-z0-9]/gi, '_'));
    if (el) el.textContent = S.pull[p.name];
  });

  const v = d.startView;
  if (['import', 'settings', 'team', 'schedule', 'learning'].includes(v)) go(v);
  else if (v === 'projects') { S.tab = 'projects'; go('home'); }
  else if (v && v.startsWith('project:')) go('project', S.projects.find(p => p.name === v.slice(8))?.id);
  else if (v && v.startsWith('agent:')) { go('team'); openAgent(v.slice(6)); }
  else if (v === 'chat' && d.chats[0]) openChat(d.chats[0].id);
  else if (v && v.startsWith('chat:')) openChat(v.slice(5));
  else go('home');
}
init();
