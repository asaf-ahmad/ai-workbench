// Talks to the local Ollama server (native Windows install) over its HTTP API.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

class Ollama {
  constructor(getUrl) { this.getUrl = getUrl; }
  url(p) { return this.getUrl().replace(/\/$/, '') + p; }

  async version() {
    try {
      const r = await fetch(this.url('/api/version'), { signal: AbortSignal.timeout(1500) });
      return r.ok ? (await r.json()).version : null;
    } catch { return null; }
  }

  exePath() {
    const c = [path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Ollama', 'ollama.exe'), 'C:\\Program Files\\Ollama\\ollama.exe'];
    return c.find(p => fs.existsSync(p)) || null;
  }

  // Starts `ollama serve` when the server is not running. Returns the version or null.
  async ensure() {
    let v = await this.version();
    if (v) return v;
    const exe = this.exePath();
    if (!exe) return null;
    const p = spawn(exe, ['serve'], {
      detached: true, stdio: 'ignore', windowsHide: true,
      env: { ...process.env, OLLAMA_NUM_PARALLEL: '1', OLLAMA_MAX_LOADED_MODELS: '2' },
    });
    p.unref();
    for (let i = 0; i < 20 && !v; i++) { await new Promise(r => setTimeout(r, 500)); v = await this.version(); }
    return v;
  }

  async models() {
    try {
      const r = await fetch(this.url('/api/tags'), { signal: AbortSignal.timeout(3000) });
      return r.ok ? (await r.json()).models.map(m => ({ name: m.name, size: m.size })) : [];
    } catch { return []; }
  }

  async has(name) {
    const base = n => n.replace(/:latest$/, '');
    return (await this.models()).some(m => base(m.name) === base(name));
  }

  async loaded() {
    try {
      const r = await fetch(this.url('/api/ps'), { signal: AbortSignal.timeout(2000) });
      return r.ok ? (await r.json()).models.map(m => ({ name: m.name, vram: m.size_vram, size: m.size })) : [];
    } catch { return []; }
  }

  async *lines(res) {
    const dec = new TextDecoder();
    let buf = '';
    for await (const chunk of res.body) {
      buf += dec.decode(chunk, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line) yield JSON.parse(line);
      }
    }
    if (buf.trim()) yield JSON.parse(buf);
  }

  // Streams chat output. Yields Ollama's JSON objects.
  async *chat(model, messages, { signal, numCtx = 8192, format } = {}) {
    // Qwen3 honours "/no_think" in the system prompt; some Ollama versions ignore the think flag for it.
    if (/qwen3/i.test(model)) {
      messages = messages.slice();
      const i = messages.findIndex(m => m.role === 'system');
      if (i >= 0) messages[i] = { ...messages[i], content: messages[i].content + '\n/no_think' };
      else messages.unshift({ role: 'system', content: '/no_think' });
    }
    // The GPU guard queues jobs one at a time and may move this one to the CPU (see gpu.js).
    const slot = this.guard ? await this.guard.acquire(model) : null;
    try {
      if (slot?.note) yield { note: slot.note };
      const res = await fetch(this.url('/api/chat'), {
        method: 'POST', signal,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model, messages, stream: true, think: false, keep_alive: this.keepAlive || '10m', options: { num_ctx: numCtx, ...(slot?.options || {}) }, ...(format ? { format } : {}) }),
      });
      if (!res.ok) throw new Error(`Local AI error ${res.status}: ${(await res.text()).slice(0, 300)}`);
      for await (const ev of this.lines(res)) {
        if (ev.error) throw new Error('Local AI: ' + ev.error);
        yield ev;
      }
    } finally { slot?.release(); }
  }

  // Non-streaming helper that returns the full text and token counts.
  async complete(model, messages, opts = {}) {
    let text = '', usage = { in: 0, out: 0 };
    for await (const ev of this.chat(model, messages, opts)) {
      if (ev.message?.content) text += ev.message.content;
      if (ev.done) usage = { in: ev.prompt_eval_count || 0, out: ev.eval_count || 0 };
    }
    return { text: stripThink(text), usage };
  }

  async embed(model, input) {
    const slot = this.guard ? await this.guard.acquire(model, 800) : null;
    let res;
    try {
      res = await fetch(this.url('/api/embed'), {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model, input, keep_alive: '10m', ...(slot?.options?.num_gpu === 0 ? { options: { num_gpu: 0 } } : {}) }),
      });
    } finally { slot?.release(); }
    if (!res.ok) throw new Error(`Embedding error ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return (await res.json()).embeddings;
  }

  async pull(name, onProgress) {
    const res = await fetch(this.url('/api/pull'), {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: name, stream: true }),
    });
    if (!res.ok) throw new Error(`Download failed: ${res.status}`);
    for await (const ev of this.lines(res)) {
      if (ev.error) throw new Error(ev.error);
      onProgress({ name, status: ev.status, done: ev.completed || 0, total: ev.total || 0 });
    }
  }
}

// Removes model reasoning, including the case where the opening <think> tag is missing.
function stripThink(t) {
  t = String(t || '');
  const end = t.lastIndexOf('</think>');
  if (end >= 0) t = t.slice(end + 8);
  return t.replace(/<think>[\s\S]*$/, '').trim();
}

module.exports = { Ollama, stripThink };
