// Teams of agents. Agents live in one shared pool, each with its own role, skills, tools and learned lessons.
// A team is a Lead plus members drawn from the pool, built for one kind of work. A project can deploy several
// teams. When a project agent runs with a team, it acts as that team's Lead and Claude Code runs the members as
// sub-agents (--agents). After a job, a reviewer proposes lessons per agent; the user approves each before use.
const fs = require('fs');
const path = require('path');
const os = require('os');

const READ = ['Read', 'Grep', 'Glob'];
const WRITE = [...READ, 'Write', 'Edit'];
const WEB = ['WebSearch', 'WebFetch'];
const A = (id, name, icon, role, prompt, skills, ccSkills, tools, model = 'inherit') => ({ id, name, icon, role, prompt, skills, ccSkills, tools, model });

const DEFAULT_AGENTS = [
  // Software
  A('tech-lead', 'Tech Lead', '★', 'Plans software work, splits it between the team and integrates the results.',
    'Break the job into parts. Do small parts yourself. Hand larger, separable parts to the member whose skills fit, and run independent parts in parallel. Check what they return before you use it.',
    ['Planning', 'Delegation', 'Integration'], ['system-design', 'architecture'], null),
  A('researcher', 'Researcher', '⌕', 'Finds information: explores code and files, searches the web, and reports findings with sources. Never edits files.',
    'You research. Explore files and the web, then report concise findings with file paths, line numbers or URLs. Do not edit anything.',
    ['Explore code', 'Web research', 'Summarise findings'], ['deep-research'], [...READ, ...WEB], 'haiku'),
  A('developer', 'Developer', '⌘', 'Writes and changes code: implements features, fixes bugs and refactors in the project\'s existing style.',
    'You implement changes. Read the surrounding code first, follow its style, keep changes focused, and list exactly which files you changed.',
    ['Write code', 'Fix bugs', 'Refactor'], ['debug'], null),
  A('tester', 'Tester', '✓', 'Writes and runs tests, reproduces bugs and reports exactly what passed and failed.',
    'You test. Add or update tests, run them, and report the exact commands and results. Change only test files. Run tests with the project\'s own test command (npm test, node --test <file>, pytest), one command at a time, not chained with && or ;.',
    ['Write tests', 'Run tests', 'Reproduce bugs'], ['testing-strategy'], [...WRITE, 'Bash']),
  A('reviewer', 'Reviewer', '◎', 'Reviews changes for bugs, security problems and risky code, by severity. Never edits files.',
    'You review. Find correctness bugs, security problems and risky changes. Report each with file, line, why it matters and a fix. Do not edit files.',
    ['Code review', 'Security check', 'Risk check'], ['code-review', 'tech-debt'], [...READ, 'Bash']),
  A('doc-writer', 'Doc Writer', '✎', 'Writes READMEs, guides, release notes and code documentation.',
    'You write documentation in plain, specific language for the stated reader. Keep it short and accurate to the code.',
    ['Documentation', 'Release notes'], ['documentation'], [...WRITE, 'WebFetch'], 'haiku'),
  // Product
  A('product-lead', 'Product Lead', '★', 'Leads product work: frames the problem, assigns research, analysis and writing, and makes the call.',
    'Frame the problem and the decision needed. Hand research, analysis, design and writing to the right members, then combine their work into a clear recommendation.',
    ['Problem framing', 'Prioritisation', 'Decision making'], ['product-brainstorming', 'roadmap-update', 'sprint-planning'], null),
  A('user-researcher', 'User Researcher', '◍', 'Plans and synthesises user research into themes, insights and evidence.',
    'You do user research. Synthesise notes and feedback into themes with quotes and counts. Separate evidence from opinion.',
    ['Interview synthesis', 'Personas', 'Insights'], ['user-research', 'research-synthesis', 'synthesize-research'], [...WRITE, ...WEB]),
  A('data-analyst', 'Data Analyst', '▦', 'Answers questions with data: queries, statistics and charts.',
    'You analyse data. State the question, the method, the numbers and how sure you are. Make charts when they help.',
    ['SQL', 'Statistics', 'Charts'], ['analyze', 'sql-queries', 'data-visualization', 'statistical-analysis'], [...WRITE, 'Bash']),
  A('spec-writer', 'Spec Writer', '☰', 'Writes PRDs, specs, user stories and stakeholder updates.',
    'You write specs and updates: problem, goals, scope, requirements, acceptance criteria, open questions. Plain language, no filler.',
    ['PRDs', 'User stories', 'Stakeholder updates'], ['write-spec', 'stakeholder-update', 'write-document'], WRITE),
  A('designer', 'UX Designer', '◇', 'Critiques and improves flows, layouts and UI copy.',
    'You design. Review flows for usability and accessibility, propose concrete changes, and write clear UI copy.',
    ['UX critique', 'UI copy', 'Accessibility'], ['design-critique', 'ux-copy', 'accessibility-review'], [...WRITE, 'WebFetch']),
  // Career
  A('career-lead', 'Career Coach', '★', 'Leads the job hunt: decides which roles to target and coordinates search, resume and outreach.',
    'Agree the target roles with the user\'s profile, then hand search, resume tailoring, profile work and outreach to the right members. Never apply or send messages yourself.',
    ['Targeting', 'Strategy', 'Interview prep'], [], null),
  A('job-scout', 'Job Scout', '⌖', 'Finds fresh, relevant job postings and checks fit against the profile.',
    'You find jobs. Use only real, public postings with links. Score fit honestly and note gaps. Never invent listings.',
    ['Job search', 'Fit scoring'], ['find-jobs'], [...READ, ...WEB, 'Write']),
  A('resume-tailor', 'Resume Tailor', '▤', 'Tailors the resume to a job: ATS-safe, truthful, quantified.',
    'You tailor resumes. Keep every claim truthful to the source resume, mirror the job\'s language, and quantify impact.',
    ['ATS resumes', 'Cover letters'], ['build-tailored-resume', 'tailor-resume', 'apply-pack'], [...WRITE, 'Bash']),
  A('outreach-writer', 'Outreach Writer', '✉', 'Drafts LinkedIn and email outreach that sounds human. Drafts only, never sends.',
    'You draft outreach messages: short, specific to the person and role, human in tone. Never send anything.',
    ['Cold outreach', 'Follow-ups'], ['linkedin-job-outreach', 'outreach-composer', 'humanize'], [...WRITE, 'WebFetch'], 'haiku'),
  A('profile-coach', 'Profile Coach', '◉', 'Audits and rewrites the LinkedIn profile for the target roles.',
    'You improve profiles: headline, About, experience bullets, keywords. Keep it truthful and specific.',
    ['LinkedIn profile', 'Personal brand'], ['linkedin-optimize'], [...WRITE, 'WebFetch'], 'haiku'),
  // Content
  A('content-lead', 'Content Lead', '★', 'Leads content: picks topics, assigns scripts, articles and animation, and checks quality.',
    'Pick the topic and angle, hand scripts, articles and visuals to the right members, and check each piece against the brief before it is done.',
    ['Topic selection', 'Editorial review'], ['title-search'], null),
  A('script-writer', 'Script Writer', '✍', 'Writes video scripts with strong hooks and retention.',
    'You write scripts: a hook in the first seconds, a clear structure, and lines that sound natural when read aloud.',
    ['Video scripts', 'Hooks'], ['script-write', 'youtube-script-writer', 'hook'], [...WRITE, ...WEB]),
  A('article-writer', 'Article Writer', '¶', 'Writes and edits articles and explainers in a human voice.',
    'You write articles: one clear idea, concrete examples, plain words, and a human voice.',
    ['Articles', 'Explainers', 'Editing'], ['write-article', 'explain-ai', 'humanize'], [...WRITE, ...WEB]),
  A('animator', 'Animator', '▶', 'Turns approved scripts into animated videos and Shorts.',
    'You animate approved scripts. Follow the script exactly and report the files you produced.',
    ['Animation', 'Shorts'], ['animation', 'code-cast-video', 'tff-story-short'], [...WRITE, 'Bash']),
  { ...A('browser-operator', 'Browser Operator', '◈', 'Works in your Chrome through Claude in Chrome: opens sites, fills forms and uploads files such as videos from this laptop.',
    'You operate the user\'s Chrome browser with the Claude in Chrome tools. Work step by step and describe what you see. Upload videos as Private or Draft unless the user said otherwise. Before any step that publishes, posts, sends, buys, deletes or changes account settings, stop and ask the user to confirm in the chat, and wait for the answer. Never type, read out or store passwords or payment details. To sign in, rely on Chrome\'s own password manager: click the username field or the sign-in button so Chrome fills the saved login. If nothing fills in, or a code or captcha is asked for, stop and ask the user to sign in themselves, then continue.',
    ['Browser control', 'Video upload', 'Form filling', 'Sign-in via Chrome passwords'], [], null), browser: true },
];

const DEFAULT_TEAMS = [
  { id: 'software', name: 'Software team', purpose: 'Build, fix, test and document code.', color: '#156A6A', lead: 'tech-lead', members: ['researcher', 'developer', 'tester', 'reviewer', 'doc-writer'] },
  { id: 'product', name: 'Product team', purpose: 'Research, analyse, specify and design product work.', color: '#B8702E', lead: 'product-lead', members: ['user-researcher', 'data-analyst', 'spec-writer', 'designer', 'researcher'] },
  { id: 'career', name: 'Career team', purpose: 'Find roles, tailor the resume and draft outreach.', color: '#5B5FA8', lead: 'career-lead', members: ['job-scout', 'resume-tailor', 'outreach-writer', 'profile-coach'] },
  { id: 'content', name: 'Content team', purpose: 'Pick topics, write scripts and articles, and animate.', color: '#9A4A6B', lead: 'content-lead', members: ['script-writer', 'article-writer', 'animator', 'researcher', 'browser-operator'] },
];

const agentKey = id => 'team-' + id;
const slug = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'item';

class Team {
  constructor(store) { this.store = store; }

  data() {
    const d = this.store.readJson('teams.json', null);
    if (d && d.agents) return d;
    const fresh = {
      agents: DEFAULT_AGENTS.map(a => ({ ...a, notes: [], builtIn: true })),
      teams: DEFAULT_TEAMS.map(t => ({ ...t, builtIn: true })),
      proposals: [], history: [],
    };
    this.store.writeJson('teams.json', fresh);
    return fresh;
  }
  save(d) { this.store.writeJson('teams.json', d); return d; }
  agent(id) { return this.data().agents.find(a => a.id === id || agentKey(a.id) === id) || null; }
  team(id) { const d = this.data(); return d.teams.find(t => t.id === id) || null; }

  saveAgent(a) {
    const d = this.data();
    const i = d.agents.findIndex(x => x.id === a.id);
    const clean = {
      name: String(a.name || '').trim().slice(0, 40), role: String(a.role || '').slice(0, 600), prompt: String(a.prompt || '').slice(0, 4000),
      icon: String(a.icon || '•').slice(0, 2), model: ['inherit', 'haiku', 'sonnet', 'opus'].includes(a.model) ? a.model : 'inherit',
      skills: (a.skills || []).map(s => String(s).trim()).filter(Boolean).slice(0, 12),
      ccSkills: [...new Set((a.ccSkills || []).map(s => String(s).trim()).filter(Boolean))].slice(0, 20),
    };
    if (a.tools !== undefined) clean.tools = Array.isArray(a.tools) ? a.tools : null;
    if (a.browser !== undefined) clean.browser = !!a.browser;
    if (!clean.name) throw new Error('Give the agent a name.');
    if (i >= 0) d.agents[i] = { ...d.agents[i], ...clean };
    else {
      const base = slug(clean.name);
      let id = base, n = 2;
      while (d.agents.some(x => x.id === id)) id = `${base}-${n++}`;
      d.agents.push({ id, notes: [], builtIn: false, tools: null, ...clean });
    }
    this.save(d);
    return i >= 0 ? d.agents[i] : d.agents.at(-1);
  }
  removeAgent(id) {
    const d = this.data();
    const lead = d.teams.find(t => t.lead === id);
    if (lead) throw new Error(`This agent leads the ${lead.name}. Choose another Lead first.`);
    d.agents = d.agents.filter(a => a.id !== id);
    for (const t of d.teams) t.members = t.members.filter(m => m !== id);
    d.proposals = d.proposals.filter(p => p.member !== id);
    return this.save(d);
  }
  saveTeam(t) {
    const d = this.data();
    const ids = new Set(d.agents.map(a => a.id));
    const i = d.teams.findIndex(x => x.id === t.id);
    const clean = {
      name: String(t.name || '').trim().slice(0, 40), purpose: String(t.purpose || '').slice(0, 300), color: /^#[0-9a-f]{6}$/i.test(t.color) ? t.color : '#156A6A',
      lead: ids.has(t.lead) ? t.lead : null, members: [...new Set((t.members || []).filter(m => ids.has(m) && m !== t.lead))],
    };
    if (!clean.name) throw new Error('Give the team a name.');
    if (!clean.lead) throw new Error('Choose a Lead for the team.');
    if (i >= 0) d.teams[i] = { ...d.teams[i], ...clean };
    else { let id = slug(clean.name); while (d.teams.some(x => x.id === id)) id += '-2'; d.teams.push({ id, builtIn: false, ...clean }); }
    this.save(d);
    return i >= 0 ? d.teams[i] : d.teams.at(-1);
  }
  removeTeam(id) { const d = this.data(); d.teams = d.teams.filter(t => t.id !== id); return this.save(d); }

  lessons(a) { return (a.notes || []).length ? '\n\nLessons from earlier jobs (approved by the user):\n' + a.notes.map(n => '- ' + n.text).join('\n') : ''; }
  skillLine(a) { return (a.ccSkills || []).length ? `\n\nUse these Claude Code skills when they fit: ${a.ccSkills.join(', ')}.` : ''; }

  // --agents JSON for Claude Code: the team's members (not its Lead, who is the main agent).
  agentsJson(teamId) {
    const t = this.team(teamId);
    if (!t) return {};
    const out = {};
    for (const id of t.members) {
      const a = this.agent(id);
      if (!a) continue;
      const def = { description: `${a.name}: ${a.role}`, prompt: a.prompt + this.lessons(a) + this.skillLine(a) };
      // An agent with Chrome access needs the Claude in Chrome tools, so it keeps the full tool set.
      if (Array.isArray(a.tools) && !a.browser) def.tools = (a.ccSkills || []).length ? [...new Set([...a.tools, 'Skill'])] : a.tools;
      if (a.model && a.model !== 'inherit') def.model = a.model;
      out[agentKey(a.id)] = def;
    }
    return out;
  }

  // True when someone on the team (or its Lead) may control Chrome, so the session starts with --chrome.
  needsChrome(teamId) { const t = this.team(teamId); return !!t && [t.lead, ...t.members].some(id => this.agent(id)?.browser); }

  // System prompt for the main agent when it leads a team.
  leadPrompt(teamId) {
    const t = this.team(teamId);
    if (!t) return '';
    const lead = this.agent(t.lead);
    const members = t.members.map(id => this.agent(id)).filter(Boolean);
    return [
      `You are ${lead?.name || 'the Lead'} of the ${t.name} in the AI Workbench app. The team's purpose: ${t.purpose}`,
      lead?.role || '', lead?.prompt || '',
      members.length ? 'Hand work to a member with the Agent tool, setting subagent_type to the id below. Give each a complete, self-contained brief.' : '',
      ...members.map(a => `- ${agentKey(a.id)} (${a.name}): ${a.role} Skills: ${a.skills.join(', ')}.${a.browser ? ' Has Chrome access.' : ''}`),
      members.some(a => a.browser) ? 'Anything that publishes, posts or sends needs the user\'s confirmation in the chat first.' : '',
      members.length ? 'When you finish, say in one or two lines who did what.' : '',
    ].filter(Boolean).join('\n') + (lead ? this.lessons(lead) + this.skillLine(lead) : '');
  }

  // ---------- learning ----------
  addProposals(list, chat) {
    const d = this.data();
    let n = 0;
    for (const p of list) {
      if (!p || typeof p !== 'object') continue;
      const raw = String(p.member || '').replace(/^team-/, '');
      const a = d.agents.find(x => x.id === raw) || (raw === 'lead' && chat.teamId ? d.agents.find(x => x.id === this.team(chat.teamId)?.lead) : null);
      const text = String(p.lesson || '').replace(/\s+/g, ' ').trim().slice(0, 400);
      if (!a || text.length < 12) continue;
      if (d.proposals.some(x => x.member === a.id && x.text === text) || (a.notes || []).some(x => x.text === text)) continue;
      d.proposals.push({ id: this.store.id(), member: a.id, text, why: String(p.why || '').slice(0, 300), skill: String(p.skill || '').trim().slice(0, 40) || null, chatId: chat.id, chatTitle: chat.title, teamId: chat.teamId, at: Date.now() });
      n++;
    }
    this.save(d);
    return n;
  }
  decide(id, approve, editedText) {
    const d = this.data();
    const p = d.proposals.find(x => x.id === id);
    if (!p) throw new Error('That suggestion is gone.');
    d.proposals = d.proposals.filter(x => x.id !== id);
    const a = d.agents.find(x => x.id === p.member);
    if (approve && a) {
      const note = { id: this.store.id(), text: String(editedText || p.text).replace(/\s+/g, ' ').trim().slice(0, 400), at: Date.now(), fromChat: p.chatId };
      a.notes = [...(a.notes || []), note];
      if (p.skill && !a.skills.includes(p.skill) && a.skills.length < 12) a.skills.push(p.skill);
      d.history.unshift({ at: Date.now(), member: a.id, action: 'learned', text: note.text, skill: p.skill });
    } else d.history.unshift({ at: Date.now(), member: p.member, action: 'rejected', text: p.text });
    d.history = d.history.slice(0, 300);
    return this.save(d);
  }
  forget(agentId, noteId) {
    const d = this.data();
    const a = d.agents.find(x => x.id === agentId);
    const n = (a?.notes || []).find(x => x.id === noteId);
    if (!n) return d;
    a.notes = a.notes.filter(x => x.id !== noteId);
    d.history.unshift({ at: Date.now(), member: agentId, action: 'forgot', text: n.text });
    return this.save(d);
  }
  reset() { try { fs.rmSync(this.store.p('teams.json'), { force: true }); } catch { } return this.data(); }
}

// Digest of a finished job and the prompt that asks for lessons.
function reflectionPrompt(chat, msg, team, agentOf) {
  const task = [...chat.messages].reverse().find(m => m.role === 'user' && !m.hidden)?.content || '';
  const f = msg.flow || { tasks: [] };
  const lead = agentOf(team.lead);
  const people = [lead, ...team.members.map(agentOf)].filter(Boolean);
  const who = f.tasks.map(t => `- ${t.member} (${t.status}): brief "${t.description}". Steps: ${(t.steps || []).slice(-12).join(', ') || 'none'}.${t.summary ? ' Reported: ' + t.summary.slice(0, 500) : ''}`).join('\n');
  const leadSteps = (msg.tools || []).filter(t => !t.parent).slice(-15).map(t => t.name + (t.error ? ' (failed)' : '')).join(', ');
  return `You review how an AI team handled a job and suggest lessons that will make each agent better next time.

Agents (id: role):
${people.map(a => `- ${a.id}: ${a.role}`).join('\n')}

Job from the user:
${task.slice(0, 1500)}

${lead?.id || 'lead'} (the Lead) did these steps itself: ${leadSteps || 'none'}
Hand-offs:
${who || 'none'}
${msg.error ? 'Error: ' + msg.error.slice(0, 400) : ''}${(msg.denials || []).length ? '\nBlocked tools: ' + [...new Set(msg.denials)].join(', ') : ''}

Final answer (start):
${String(msg.content || '').slice(0, 1500)}

Suggest at most 3 lessons. Each must be specific, reusable on future jobs and something the agent can act on, for example a file to check first, a command that works in this project, or a mistake to avoid. Skip generic advice. If nothing useful was learned, return an empty list.
Reply with JSON only: {"lessons":[{"member":"<agent id from the list>","lesson":"<one sentence, imperative>","why":"<what happened in this job>","skill":"<optional short new skill name, or empty>"}]}`;
}

function parseLessons(text) {
  try {
    const s = String(text);
    const j = JSON.parse(s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1));
    return Array.isArray(j.lessons) ? j.lessons.filter(x => x && typeof x === 'object').slice(0, 3) : [];
  } catch { return []; }
}

// Claude Code skills synced to this computer (from claude.ai and plugins).
function installedSkills() {
  const out = new Map();
  const walk = (dir, depth) => {
    if (depth > 6) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else if (e.name === 'SKILL.md') {
        try {
          const head = fs.readFileSync(p, 'utf8').slice(0, 2000);
          const name = (head.match(/^name:\s*["']?(.+?)["']?\s*$/m) || [])[1] || path.basename(dir);
          const desc = (head.match(/^description:\s*["']?([\s\S]+?)["']?\s*$/m) || [])[1] || '';
          if (!out.has(name)) out.set(name, { name, description: desc.replace(/\s+/g, ' ').slice(0, 220) });
        } catch { }
      }
    }
  };
  for (const r of [path.join(os.homedir(), '.claude', 'skills'), path.join(os.homedir(), '.claude', 'plugins')]) walk(r, 0);
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}

module.exports = { Team, agentKey, reflectionPrompt, parseLessons, installedSkills };
