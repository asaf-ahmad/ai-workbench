// Fake claude.exe for tests: records argv + stdin, then prints the file named in FAKE_CLAUDE_STREAM.
const fs = require('fs');
const out = process.env.FAKE_CLAUDE_ARGS;
let stdin = ''; try { stdin = fs.readFileSync(0, 'utf8'); } catch {}
if (out) fs.writeFileSync(out, JSON.stringify({ argv: process.argv.slice(2), stdin, cwd: process.cwd() }));
const src = process.env.FAKE_CLAUDE_STREAM;
if (src) fs.writeSync(1, fs.readFileSync(src));
if (process.env.FAKE_CLAUDE_STDERR) fs.writeSync(2, process.env.FAKE_CLAUDE_STDERR);
process.exit(Number(process.env.FAKE_CLAUDE_EXIT || 0));
