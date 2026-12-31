// Tester: src/claude.js run() parsing, using a fake claude.exe (Node single-executable built from
// test/fake-claude.js) that records its argv/stdin and replays a captured stream-json file. No Claude call.
// Run: node test/claude-stream.test.js [raw.jsonl]
//   raw.jsonl defaults to the real capture of a sub-agent job (see RAW below); synthetic streams are built inline.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const claude = require('../src/claude');

const RAW = process.argv[2] || 'C:\\Users\\asafs\\AppData\\Local\\Temp\\claude\\s\\544731479898\\scratchpad\\agenttest\\raw.jsonl';
const work = path.join(os.tmpdir(), 'aiwb-fake-claude');
fs.mkdirSync(work, { recursive: true });
const exe = path.join(work, 'fake-claude.exe');
if (!fs.existsSync(exe)) {
  fs.copyFileSync(path.join(__dirname, 'fake-claude.js'), path.join(work, 'fake-claude.js'));
  fs.writeFileSync(path.join(work, 'sea.json'), JSON.stringify({ main: 'fake-claude.js', output: 'fake-claude.exe', disableExperimentalSEAWarning: true }));
  execFileSync(process.execPath, ['--build-sea', 'sea.json'], { cwd: work, stdio: 'inherit' });
}

async function replay(streamText, opts = {}, env = {}) {
  const src = path.join(work, 'stream-' + Math.random().toString(36).slice(2) + '.jsonl');
  const argsFile = src + '.args.json';
  fs.writeFileSync(src, streamText);
  Object.assign(process.env, { FAKE_CLAUDE_STREAM: src, FAKE_CLAUDE_ARGS: argsFile, FAKE_CLAUDE_EXIT: '0', FAKE_CLAUDE_STDERR: '' }, env);
  const ev = [];
  const h = claude.run({ exe, cwd: work, prompt: 'hello prompt', ...opts }, e => ev.push(e));
  await h.done;
  const args = JSON.parse(fs.readFileSync(argsFile, 'utf8'));
  return { ev, args };
}

let pass = 0, fail = 0;
const tests = [];
const t = (name, fn) => tests.push([name, fn]);

t('real capture: sub-agent lifecycle events are emitted with matching ids', async () => {
  if (!fs.existsSync(RAW)) throw new Error('capture not found: ' + RAW);
  const { ev } = await replay(fs.readFileSync(RAW, 'utf8'), { permissionMode: 'acceptEdits', agents: { 'team-x': { description: 'd', prompt: 'p' } } });
  const kinds = ev.map(e => e.kind);
  console.log('        events:', JSON.stringify(kinds));
  const agentTool = ev.find(e => e.kind === 'tool' && e.name === 'Agent');
  assert.ok(agentTool, 'Agent tool event');
  assert.equal(agentTool.member, 'reader'); assert.equal(agentTool.parent, null); assert.equal(agentTool.sub, false);
  const start = ev.find(e => e.kind === 'taskStart');
  assert.equal(start.id, agentTool.id); assert.equal(start.member, 'reader'); assert.equal(start.description, 'Read note.txt for code');
  const sub = ev.find(e => e.kind === 'tool' && e.name === 'Read');
  assert.equal(sub.parent, agentTool.id); assert.equal(sub.sub, true); assert.ok(sub.detail.endsWith('note.txt'));
  const prog = ev.find(e => e.kind === 'taskProgress');
  assert.equal(prog.id, agentTool.id); assert.equal(prog.activity, 'Reading note.txt'); assert.equal(prog.lastTool, 'Read'); assert.equal(prog.tokens, 2455); assert.equal(prog.toolUses, 1);
  const done = ev.find(e => e.kind === 'taskDone');
  assert.equal(done.id, agentTool.id); assert.equal(done.status, 'completed'); assert.ok(done.summary.includes('BLUE-42'));
  const results = ev.filter(e => e.kind === 'result');
  assert.equal(results.length, 2, 'two results (Lead wakes up after the background agent)');
  assert.equal(results[1].text, 'BLUE-42');
  assert.ok(!ev.some(e => e.kind === 'error'), 'no spurious error');
  assert.equal(ev.filter(e => e.kind === 'session').length, 2);
  assert.ok(ev.some(e => e.kind === 'limits'));
});

t('real capture: result events carry per-segment cost and tokens that add up to the true total', async () => {
  const raw = fs.readFileSync(RAW, 'utf8');
  const results = raw.split('\n').filter(l => l.startsWith('{')).map(JSON.parse).filter(o => o.type === 'result');
  const last = results.at(-1), mu = Object.values(last.modelUsage)[0];
  const { ev } = await replay(raw, { permissionMode: 'acceptEdits' });
  const rs = ev.filter(x => x.kind === 'result');
  const cost = rs.reduce((n, r) => n + r.cost, 0);
  const cacheW = rs.reduce((n, r) => n + r.usage.cacheW, 0), cacheR = rs.reduce((n, r) => n + r.usage.cacheR, 0);
  console.log(`        summed cost=${cost.toFixed(6)} (true ${last.total_cost_usd}); cacheW=${cacheW} (true ${mu.cacheCreationInputTokens}); cacheR=${cacheR} (true ${mu.cacheReadInputTokens})`);
  assert.ok(Math.abs(cost - last.total_cost_usd) < 1e-9, 'cost double counted');
  assert.equal(cacheW, mu.cacheCreationInputTokens, 'sub-agent cache writes included once');
  assert.equal(cacheR, mu.cacheReadInputTokens);
});

t('args: agent mode passes permission, agents JSON, chrome, allowedTools, append prompt; prompt on stdin', async () => {
  const agents = { 'team-dev': { description: 'Dev: "quotes" & spaces', prompt: 'line1\nline2' } };
  const { args } = await replay('', { permissionMode: 'plan', agents, chrome: true, allowedTools: ['Bash(npm test *)', 'Bash(git status *)'], appendSystemPrompt: 'Lead prompt', model: 'claude-haiku-5-5', resume: 'sess-1' }, {});
  const a = args.argv;
  const val = f => a[a.indexOf(f) + 1];
  assert.equal(val('--permission-mode'), 'plan');
  assert.deepEqual(JSON.parse(val('--agents')), agents, '--agents JSON survives Windows argument quoting');
  assert.ok(a.includes('--chrome'));
  assert.equal(val('--allowedTools'), 'Bash(npm test *),Bash(git status *)');
  assert.equal(val('--append-system-prompt'), 'Lead prompt');
  assert.equal(val('--resume'), 'sess-1');
  assert.equal(args.stdin, 'hello prompt');
  assert.ok(!a.includes('--system-prompt'));
});

t('args: lean mode ignores agents/chrome and empty agents not passed', async () => {
  const { args } = await replay('', { lean: true, systemPrompt: 'S', tools: '', agents: { x: {} }, chrome: true });
  assert.ok(!args.argv.includes('--agents')); assert.ok(!args.argv.includes('--chrome'));
  const r2 = await replay('', { agents: {} });
  assert.ok(!r2.args.argv.includes('--agents'));
});

t('synthetic: partial text streaming, sub-agent deltas excluded, message_start separator', async () => {
  const L = o => JSON.stringify(o) + '\n';
  const s = L({ type: 'stream_event', event: { type: 'message_start' } })
    + L({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hello' } } })
    + L({ type: 'stream_event', parent_tool_use_id: 'toolu_A', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'SUBAGENT TEXT' } } })
    + L({ type: 'stream_event', event: { type: 'message_start' } })
    + L({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'World' } } })
    + 'not json line\n{broken json\n'
    + L({ type: 'result', is_error: false, result: 'HelloWorld', session_id: 's', total_cost_usd: 0.1, usage: { input_tokens: 1, output_tokens: 2 }, permission_denials: [{ tool_name: 'Bash' }] });
  const { ev } = await replay(s);
  const text = ev.filter(e => e.kind === 'text').map(e => e.text).join('');
  assert.equal(text, 'Hello\n\nWorld');
  const r = ev.find(e => e.kind === 'result');
  assert.deepEqual(r.denials, ['Bash']); assert.deepEqual(r.usage, { in: 1, out: 2, cacheR: 0, cacheW: 0 });
});

t('synthetic: tool_result from sub-agent carries parent; error flag', async () => {
  const L = o => JSON.stringify(o) + '\n';
  const s = L({ type: 'user', parent_tool_use_id: 'toolu_A', message: { content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: [{ type: 'text', text: 'boom' }] }] } })
    + L({ type: 'result', is_error: false, result: '', usage: {} });
  const { ev } = await replay(s);
  const tr = ev.find(e => e.kind === 'toolResult');
  assert.deepEqual(tr, { kind: 'toolResult', id: 't1', isError: true, preview: 'boom', parent: 'toolu_A' });
});

t('synthetic: no result + non-zero exit -> error event with stderr', async () => {
  const { ev } = await replay('', {}, { FAKE_CLAUDE_EXIT: '3', FAKE_CLAUDE_STDERR: 'No conversation found with session ID: abc' });
  const e = ev.find(x => x.kind === 'error');
  assert.ok(e && /No conversation found/.test(e.message), JSON.stringify(ev));
});

t('synthetic: final result line without trailing newline is still parsed', async () => {
  const s = JSON.stringify({ type: 'result', is_error: false, result: 'ok', usage: {} }); // no \n
  const { ev } = await replay(s);
  const kinds = ev.map(e => e.kind);
  assert.ok(kinds.includes('result'), 'last line lost; events=' + JSON.stringify(ev));
});

t('missing exe -> error event, no throw', async () => {
  const ev = [];
  const h = claude.run({ exe: path.join(work, 'does-not-exist.exe'), cwd: work, prompt: 'x' }, e => ev.push(e));
  await h.done;
  assert.ok(ev.some(e => e.kind === 'error' && /Could not start/.test(e.message)));
});

(async () => {
  for (const [name, fn] of tests) {
    try { await fn(); pass++; console.log('  ok  ', name); } catch (e) { fail++; console.log('  FAIL', name, '->', e.message.slice(0, 400)); }
  }
  console.log(`\nclaude-stream.test.js: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
