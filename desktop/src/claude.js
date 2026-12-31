// Runs the official Claude Code CLI in print mode and turns its stream-json output into events.
// The CLI uses its own sign-in (the user's subscription). This app never reads or stores credentials.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, execFileSync } = require('child_process');

function find(custom) {
  if (custom && fs.existsSync(custom)) return custom;
  try {
    const out = execFileSync('where.exe', ['claude'], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }).split(/\r?\n/).filter(Boolean);
    const exe = out.find(p => p.toLowerCase().endsWith('.exe'));
    if (exe) return exe;
  } catch { }
  const local = path.join(os.homedir(), '.local', 'bin', 'claude.exe');
  if (fs.existsSync(local)) return local;
  // The VS Code / Cursor extensions ship the CLI. Pick the newest installed version.
  for (const root of ['.vscode', '.vscode-insiders', '.cursor']) {
    const dir = path.join(os.homedir(), root, 'extensions');
    let entries = [];
    try { entries = fs.readdirSync(dir).filter(n => n.startsWith('anthropic.claude-code-')); } catch { continue; }
    const ver = n => (n.match(/(\d+)\.(\d+)\.(\d+)/) || []).slice(1).map(Number);
    entries.sort((a, b) => { const x = ver(a), y = ver(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return (y[i] || 0) - (x[i] || 0); return 0; });
    for (const e of entries) {
      const exe = path.join(dir, e, 'resources', 'native-binary', 'claude.exe');
      if (fs.existsSync(exe)) return exe;
    }
  }
  return null;
}

function short(input) {
  if (!input || typeof input !== 'object') return '';
  const v = input.description || input.command || input.file_path || input.path || input.pattern || input.query || input.url || input.prompt || '';
  return String(v).replace(/\s+/g, ' ').slice(0, 160);
}

// opts: exe, cwd, prompt, resume, model, lean, systemPrompt, tools, permissionMode, appendSystemPrompt
function run(opts, onEvent) {
  const args = ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages'];
  if (opts.model) args.push('--model', opts.model);
  if (opts.resume) args.push('--resume', opts.resume);
  if (opts.resume && opts.fork) args.push('--fork-session');
  if (opts.noPersist) args.push('--no-session-persistence');
  if (opts.lean) {
    // Lean chat: replaces Claude Code's large coding prompt and tool set, which cuts each new session
    // from roughly 90k cached tokens to about 1k.
    args.push('--system-prompt', opts.systemPrompt || 'You are a helpful assistant.', '--tools', opts.tools || '', '--strict-mcp-config', '--disable-slash-commands');
  } else {
    args.push('--permission-mode', opts.permissionMode || 'acceptEdits');
    if (opts.appendSystemPrompt) args.push('--append-system-prompt', opts.appendSystemPrompt);
    if (opts.chrome) args.push('--chrome');
    // A fixed tool set for jobs that must not run commands (e.g. web research for the Learning page).
    if (opts.onlyTools) args.push('--tools', opts.onlyTools);
    // Isolated: no MCP connectors, skills, plugins or Claude Code's coding prompt. Measured: a one-line reply
    // otherwise loads about 700k tokens of connector and skill definitions (about 50x the cost).
    if (opts.isolated) {
      args.push('--system-prompt', opts.systemPrompt || 'You are a careful research assistant.', '--disable-slash-commands');
      if (!opts.chrome) args.push('--strict-mcp-config');
    }
    // Commands an agent may run without a prompt (print mode cannot ask the user), e.g. Bash(node *).
    if (opts.allowedTools?.length) args.push('--allowedTools', opts.allowedTools.join(','));
    if (opts.agents && Object.keys(opts.agents).length) args.push('--agents', JSON.stringify(opts.agents));
  }

  const proc = spawn(opts.exe, args, { cwd: opts.cwd, windowsHide: true, env: { ...process.env } });
  let buf = '', stderr = '', gotResult = false, textSoFar = false;
  // A job with sub-agents reports several results. Their cost and modelUsage are running totals, so each
  // result event carries only what was added since the previous one.
  let prevCost = 0, prevTot = null;
  const toolNames = new Map();

  const handle = (o) => {
    if (o.type === 'system' && o.subtype === 'init') return onEvent({ kind: 'session', sessionId: o.session_id, model: o.model });
    // Sub-agent (team member) lifecycle. tool_use_id ties it to the Agent tool call that started it.
    if (o.type === 'system' && o.subtype === 'task_started') return onEvent({ kind: 'taskStart', id: o.tool_use_id, member: o.subagent_type, description: o.description });
    if (o.type === 'system' && o.subtype === 'task_progress') return onEvent({ kind: 'taskProgress', id: o.tool_use_id, member: o.subagent_type, activity: o.description, lastTool: o.last_tool_name, tokens: o.usage?.total_tokens, toolUses: o.usage?.tool_uses });
    if (o.type === 'system' && o.subtype === 'task_notification') return onEvent({ kind: 'taskDone', id: o.tool_use_id, status: o.status, summary: String(o.summary || '').slice(0, 2000), tokens: o.usage?.total_tokens });
    if (o.type === 'rate_limit_event') {
      const w = o.rate_limit_info?.unifiedWindows || {};
      return onEvent({ kind: 'limits', fiveHour: w.five_hour?.utilization, week: w.seven_day?.utilization, fiveHourResets: w.five_hour?.resetsAt, weekResets: w.seven_day?.resetsAt, status: o.rate_limit_info?.status });
    }
    if (o.type === 'stream_event') {
      if (o.parent_tool_use_id) return; // sub-agent output stays out of the main answer
      const ev = o.event || {};
      if (ev.type === 'message_start' && textSoFar) onEvent({ kind: 'text', text: '\n\n' });
      if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta') { textSoFar = true; onEvent({ kind: 'text', text: ev.delta.text }); }
      return;
    }
    if (o.type === 'assistant') {
      for (const b of o.message?.content || []) if (b.type === 'tool_use') {
        toolNames.set(b.id, b.name);
        onEvent({ kind: 'tool', id: b.id, name: b.name, detail: short(b.input), sub: !!o.parent_tool_use_id, parent: o.parent_tool_use_id || null, member: (b.name === 'Agent' || b.name === 'Task') ? b.input?.subagent_type : undefined });
      }
      return;
    }
    if (o.type === 'user') {
      const c = o.message?.content;
      if (Array.isArray(c)) for (const b of c) if (b.type === 'tool_result') {
        const t = Array.isArray(b.content) ? b.content.map(x => x.text || '').join(' ') : String(b.content || '');
        onEvent({ kind: 'toolResult', id: b.tool_use_id, isError: !!b.is_error, preview: t.slice(0, 300), parent: o.parent_tool_use_id || null });
      }
      return;
    }
    if (o.type === 'result') {
      gotResult = true;
      const u = o.usage || {};
      let usage = { in: u.input_tokens || 0, out: u.output_tokens || 0, cacheR: u.cache_read_input_tokens || 0, cacheW: u.cache_creation_input_tokens || 0 };
      if (o.modelUsage && typeof o.modelUsage === 'object') {
        // modelUsage includes sub-agents' tokens; the top-level usage does not.
        const tot = { in: 0, out: 0, cacheR: 0, cacheW: 0 };
        for (const v of Object.values(o.modelUsage)) { tot.in += v.inputTokens || 0; tot.out += v.outputTokens || 0; tot.cacheR += v.cacheReadInputTokens || 0; tot.cacheW += v.cacheCreationInputTokens || 0; }
        usage = prevTot ? Object.fromEntries(Object.keys(tot).map(k => [k, Math.max(0, tot[k] - prevTot[k])])) : tot;
        prevTot = tot;
      }
      const total = o.total_cost_usd || 0;
      const cost = Math.max(0, total - prevCost);
      prevCost = Math.max(prevCost, total);
      onEvent({
        kind: 'result', ok: !o.is_error, text: o.result || '', sessionId: o.session_id, cost, usage,
        denials: (o.permission_denials || []).map(d => d.tool_name || d.toolName || 'tool'), turns: o.num_turns,
      });
    }
  };

  proc.stdout.setEncoding('utf8');
  const flush = all => {
    let i;
    while ((i = buf.indexOf('\n')) >= 0 || (all && buf.trim())) {
      const end = i >= 0 ? i : buf.length;
      const line = buf.slice(0, end).trim();
      buf = buf.slice(end + 1);
      if (!line.startsWith('{')) continue;
      try { handle(JSON.parse(line)); } catch { }
    }
  };
  proc.stdout.on('data', d => { buf += d; flush(false); });
  proc.stderr.setEncoding('utf8');
  proc.stderr.on('data', d => { stderr = (stderr + d).slice(-4000); });

  const done = new Promise(resolve => {
    proc.on('error', err => { onEvent({ kind: 'error', message: 'Could not start Claude Code: ' + err.message }); resolve(); });
    proc.on('close', code => {
      flush(true); // a last line without a newline
      if (!gotResult && !proc.killedByUser) onEvent({ kind: 'error', message: (stderr.trim() || `Claude Code exited with code ${code}`).slice(-800) });
      resolve();
    });
  });

  proc.stdin.on('error', () => { });
  proc.stdin.end(opts.prompt, 'utf8');

  return {
    done,
    kill() {
      proc.killedByUser = true;
      try { execFileSync('taskkill.exe', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch { try { proc.kill(); } catch { } }
    },
  };
}

module.exports = { find, run };
