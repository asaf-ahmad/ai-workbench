// Indexes a folder with the local embedding model and checks that search finds the right file.
// Usage: node test/rag.js <folder> "<query>" <expected file substring>
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Store } = require('../src/store');
const { Ollama } = require('../src/ollama');
const rag = require('../src/rag');

(async () => {
  const [folder, query, expect] = process.argv.slice(2);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiwb-rag-'));
  const store = new Store(dir);
  const s = store.settings();
  const ollama = new Ollama(() => s.ollamaUrl);
  const p = store.upsertProject({ name: 'rag test', folder });
  const t = Date.now();
  const r = await rag.index(store, ollama, s, p, () => { });
  console.log(`indexed ${r.files} files into ${r.chunks} chunks in ${((Date.now() - t) / 1000).toFixed(1)}s`);
  const hits = await rag.search(store, ollama, s, p.id, query, 5);
  hits.forEach(h => console.log(`  ${h.score.toFixed(3)}  ${h.file}`));
  console.log(hits.some(h => h.file.includes(expect)) ? 'RAG OK' : 'RAG MISS');
  fs.rmSync(dir, { recursive: true, force: true });
})().catch(e => { console.error('FAILED:', e.message); process.exit(1); });
