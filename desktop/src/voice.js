// Local speech-to-text with Whisper (Transformers.js + ONNX Runtime). Audio never leaves the laptop.
// The model downloads once from Hugging Face into the app's data folder.
const fs = require('fs');
const path = require('path');

// Measured on this laptop with a 5-second clip (both transcribed it exactly):
//   base on CPU: 133 MB, about 1.5 s.   small on CPU: 390 MB, about 4.5 s.
// DirectML (GPU) was slower than the CPU for both, and the CPU leaves the GPU free for the local chat model.
const MODELS = {
  standard: { id: 'onnx-community/whisper-base', dtype: { encoder_model: 'fp32', decoder_model_merged: 'q8' }, mb: 133 },
  high: { id: 'onnx-community/whisper-small', dtype: { encoder_model: 'fp16', decoder_model_merged: 'q4' }, mb: 390 },
};

class Voice {
  constructor(cacheDir, quality = 'standard') {
    this.cacheDir = cacheDir;
    this.quality = MODELS[quality] ? quality : 'standard';
    this.asr = null; this.loading = null; this.device = null;
  }
  get model() { return MODELS[this.quality]; }
  ready() { return !!this.asr; }

  // True once this model's files are on disk, so loading needs no download.
  downloaded() {
    const dir = path.join(this.cacheDir, ...this.model.id.split('/'), 'onnx');
    try { return fs.readdirSync(dir).filter(f => f.endsWith('.onnx')).length >= 2; } catch { return false; }
  }

  load(onProgress) {
    if (this.asr) return Promise.resolve();
    if (this.loading) return this.loading;
    this.loading = (async () => {
      const { pipeline, env } = await import('@huggingface/transformers');
      env.cacheDir = this.cacheDir;
      env.allowLocalModels = false;
      this.device = process.env.WB_DEVICE || 'cpu';
      this.asr = await pipeline('automatic-speech-recognition', this.model.id, {
        dtype: this.model.dtype, device: this.device, progress_callback: p => onProgress && onProgress(p),
      });
    })().finally(() => { this.loading = null; });
    return this.loading;
  }

  // pcm: Float32Array of 16 kHz mono samples. language: 'english', 'hindi', ... or 'auto'.
  async transcribe(pcm, language = 'english') {
    await this.load();
    const opts = { task: 'transcribe', chunk_length_s: 30, stride_length_s: 5 };
    if (language && language !== 'auto') opts.language = language;
    const out = await this.asr(pcm, opts);
    return String(out.text || '').replace(/\s+/g, ' ').trim();
  }
}

module.exports = { Voice, MODELS };
