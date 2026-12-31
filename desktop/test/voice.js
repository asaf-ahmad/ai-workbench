// Transcribes a 16 kHz mono 16-bit WAV with the app's speech module and prints the text and timings.
// node test/voice.js <file.wav> [cacheDir]
const fs = require('fs');
const path = require('path');
const voice = require('../src/voice');

function readWav(file) {
  const b = fs.readFileSync(file);
  let off = 12, data = null, rate = 16000;
  while (off < b.length) {
    const id = b.toString('ascii', off, off + 4), size = b.readUInt32LE(off + 4);
    if (id === 'fmt ') rate = b.readUInt32LE(off + 12);
    if (id === 'data') { data = b.subarray(off + 8, off + 8 + size); break; }
    off += 8 + size;
  }
  const pcm = new Float32Array(data.length / 2);
  for (let i = 0; i < pcm.length; i++) pcm[i] = data.readInt16LE(i * 2) / 32768;
  return { pcm, rate };
}

(async () => {
  const [file, cache] = process.argv.slice(2);
  const { pcm, rate } = readWav(file);
  console.log(`audio ${(pcm.length / rate).toFixed(1)} s at ${rate} Hz`);
  const v = new voice.Voice(cache || path.join(__dirname, '..', '.voice-cache'));
  let t = Date.now();
  await v.load(p => { if (p.status === 'progress' && Math.round(p.progress) % 25 === 0) console.log('  download', p.file, Math.round(p.progress) + '%'); });
  console.log(`load ${(Date.now() - t) / 1000}s on ${v.device}`);
  for (let i = 0; i < 2; i++) {
    t = Date.now();
    const text = await v.transcribe(pcm);
    console.log(`run ${i + 1}: ${(Date.now() - t) / 1000}s -> ${JSON.stringify(text)}`);
  }
})().catch(e => { console.error('FAILED', e); process.exit(1); });
