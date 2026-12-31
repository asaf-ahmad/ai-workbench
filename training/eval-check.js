// Second measurement: with the base model + memory, (1) does fetching more passages help, and (2) how well does the
// app's local answer check separate right answers (keep, no Claude tokens) from wrong ones (send to Claude)?
// Uses the memory index built by eval.js. Run: node eval-check.js [N=40] [k=6]
const fs = require('fs');
const path = require('path');
const D = path.join(__dirname, '..', 'desktop', 'src');
const { Store } = require(path.join(D, 'store'));
const { Ollama } = require(path.join(D, 'ollama'));
const rag = require(path.join(D, 'rag'));
const { grounded, HEDGE, STRICT } = require(path.join(D, 'grounding'));

const R = path.join(process.env.LOCALAPPDATA, 'AIWorkbench-train');
const [N, K] = [Number(process.argv[2] || 40), Number(process.argv[3] || 6)];
const MODEL = 'qwen3:4b-instruct';
const log = (...a) => console.log(`[${new Date().toLocaleTimeString()}]`, ...a);

// Same check prompt as the app (src/main.js checkLocal).
const checkPrompt = (question, notes, answer) => `You are a strict reviewer. Decide whether the DRAFT correctly and fully answers the QUESTION.

QUESTION:
${question.slice(0, 3000)}

REFERENCE NOTES (the user's own documents and past chats; may be empty):
${notes.join('\n---\n').slice(0, 6000) || '(none)'}

DRAFT:
${answer.slice(0, 5000)}

Verdicts:
- "good": it answers what was asked, and every specific fact (names, numbers, dates, rules, code behaviour) is supported by the notes or is common, well-established knowledge.
- "unsure": it may be right but relies on specifics you cannot confirm, is vague, misses part of the question, or the question needs current information, real calculation, working code, or legal/medical/financial precision.
- "wrong": it contradicts the notes, misreads the question, or makes up specifics.
When in doubt, choose "unsure".
Return JSON only: {"verdict":"good|unsure|wrong","reason":"<under 15 words>"}`;

(async () => {
  const store = new Store(path.join(R, 'eval-store'));
  const s = store.settings();
  const ollama = new Ollama(() => s.ollamaUrl);
  const qs = JSON.parse(fs.readFileSync(path.join(R, 'run', 'heldout.json'), 'utf8')).slice(0, N);
  const json = async p => { const r = await ollama.complete(MODEL, [{ role: 'user', content: p }], { numCtx: 8192, format: 'json' }); try { return JSON.parse(r.text); } catch { return {}; } };
  const tally = { correct: 0, wrong: 0 }, m = { keptRight: 0, keptWrong: 0, sentRight: 0, sentWrong: 0 };
  const rows = [];
  for (const [i, x] of qs.entries()) {
    const hits = await rag.searchMemory(store, ollama, x.q, K, 0.5);
    const notes = hits.map(h => `[${h.title}]\n${h.text}`);
    const sys = s.localSystemPrompt + "\n\nFrom the user's past conversations and documents (use when relevant; they may be out of date):\n" + notes.join('\n---\n') + (notes.length ? '\n\n' + STRICT : '');
    const a = (await ollama.complete(MODEL, [{ role: 'system', content: sys }, { role: 'user', content: x.q }], { numCtx: 8192 })).text;
    const g = (await json(`Grade an answer against the reference answer.
QUESTION: ${x.q}
REFERENCE (correct): ${x.a}
ANSWER: ${a.slice(0, 2500)}
"correct" = the answer states the reference's key facts (numbers, names, rules) without contradicting them. Extra detail is fine if it does not contradict.
"wrong" = it contradicts the reference or gives different specifics.
"abstain" = it says it does not know or lacks the information.
Return JSON only: {"grade":"correct|wrong|abstain"}`)).grade === 'correct';
    const v = (await json(checkPrompt(x.q, notes, a))).verdict || 'unsure';
    const gr = grounded(a, notes, x.q);
    const kept = v === 'good' && gr.ok && !HEDGE.test(a) && !/couldn't find this in your documents/i.test(a);
    tally[g ? 'correct' : 'wrong']++;
    m[(kept ? 'kept' : 'sent') + (g ? 'Right' : 'Wrong')]++;
    rows.push({ q: x.q, expected: x.a, answer: a.slice(0, 1500), correct: g, verdict: v, missing: gr.missing });
    if ((i + 1) % 10 === 0) log(`${i + 1}/${qs.length}`, JSON.stringify(tally), JSON.stringify(m));
  }
  fs.writeFileSync(path.join(R, 'run', `eval-check-k${K}-strict.json`), JSON.stringify({ tally, m, rows }, null, 1));
  log(`k=${K}: correct ${tally.correct}/${qs.length}`);
  log(`check kept ${m.keptRight + m.keptWrong} locally (${m.keptRight} right, ${m.keptWrong} wrong); sent ${m.sentRight + m.sentWrong} to Claude (${m.sentWrong} were wrong, ${m.sentRight} were right)`);
  log(`wrong answers reaching the user: ${m.keptWrong}/${qs.length}; questions needing no Claude tokens: ${m.keptRight + m.keptWrong}/${qs.length}`);
})().catch(e => { console.error(e); process.exit(1); });
