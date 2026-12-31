// Keeps local AI work from overloading the GPU.
// - One local model job at a time (chat, checks, embeddings queue up instead of fighting over VRAM).
// - If the GPU is hot, new jobs wait for it to cool; if it stays hot, they run on the CPU.
// - If something else holds the VRAM (a game, a training run), jobs run on the CPU instead of crashing it.
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const NVSMI = 'C:\\Windows\\System32\\nvidia-smi.exe';
const TRAIN_LOCK = path.join(process.env.LOCALAPPDATA || '', 'AIWorkbench-train', 'training.lock');
const sleep = ms => new Promise(r => setTimeout(r, ms));

class GpuGuard {
  constructor(getSettings, ollama, onState) {
    this.getSettings = getSettings; this.ollama = ollama; this.onState = onState || (() => { });
    this.queue = Promise.resolve(); this.waiting = 0; this.last = null; this.lastAt = 0; this.state = 'idle';
  }

  stats(maxAge = 3000) {
    if (this.last && Date.now() - this.lastAt < maxAge) return Promise.resolve(this.last);
    if (!fs.existsSync(NVSMI)) return Promise.resolve(null);
    return new Promise(res => execFile(NVSMI, ['--query-gpu=temperature.gpu,memory.used,memory.total,memory.free,utilization.gpu', '--format=csv,noheader,nounits'],
      { windowsHide: true, timeout: 2500 }, (err, out) => {
        if (err || !out) return res(null);
        const [temp, used, total, free, util] = out.trim().split('\n')[0].split(',').map(x => +x.trim());
        this.last = { temp, used, total, free, util }; this.lastAt = Date.now();
        res(this.last);
      }));
  }

  training() { try { return fs.existsSync(TRAIN_LOCK); } catch { return false; } }

  setState(state, note) { if (state !== this.state || note) { this.state = state; this.onState({ state, note, waiting: this.waiting }); } }

  // Decides where the next job runs. Returns extra Ollama options ({num_gpu: 0} = CPU) and a note for the user.
  async placement(model, needMB) {
    const s = this.getSettings();
    if (this.training()) return { options: { num_gpu: 0 }, note: 'A training run is using the GPU, so the local AI is running on the CPU (slower).' };
    let g = await this.stats();
    if (!g) return { options: {}, note: null };
    const limit = Number(s.gpuTempLimit) || 85;
    if (g.temp >= limit) {
      this.setState('cooling', `GPU at ${g.temp}°C, waiting for it to cool below ${limit - 5}°C…`);
      for (let i = 0; i < 20 && g && g.temp >= limit - 5; i++) { await sleep(3000); g = await this.stats(0); }
      if (g && g.temp >= limit - 5) return { options: { num_gpu: 0 }, note: `GPU stayed at ${g.temp}°C, so this ran on the CPU to protect it.` };
    }
    // Enough free VRAM is needed unless the model is already loaded on the GPU.
    const loaded = (await this.ollama.loaded()).find(m => m.name.replace(/:latest$/, '') === String(model).replace(/:latest$/, ''));
    const need = needMB || Number(s.gpuMinFreeMB) || 3500;
    if (!(loaded && loaded.vram > 0) && g.free < need) return { options: { num_gpu: 0 }, note: `Only ${g.free} MB of GPU memory free (another app is using it), so this ran on the CPU.` };
    return { options: {}, note: null };
  }

  // Waits for this job's turn. Returns { options, note, release }: pass options to Ollama, call release() when done.
  acquire(model, needMB) {
    this.waiting++;
    if (this.waiting > 1) this.setState('queued', `${this.waiting - 1} local job(s) ahead`);
    let open;
    const gate = new Promise(r => { open = r; });
    const prev = this.queue;
    this.queue = prev.then(() => gate);
    let released = false;
    const release = () => { if (released) return; released = true; this.waiting--; if (!this.waiting) this.setState('idle'); open(); };
    return prev.then(async () => {
      try {
        const p = await this.placement(model, needMB);
        this.setState(p.options.num_gpu === 0 ? 'cpu' : 'busy');
        return { ...p, release };
      } catch (e) { release(); throw e; }
    });
  }
}

module.exports = { GpuGuard, TRAIN_LOCK };
