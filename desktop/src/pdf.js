// Extracts the text of a PDF locally with Mozilla's pdf.js. Nothing is uploaded.
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

let lib;
async function load() {
  if (!lib) {
    let base = path.dirname(require.resolve('pdfjs-dist/package.json'));
    // In the installed app pdf.js is unpacked next to app.asar, because ES modules load more reliably from real files.
    const unpacked = base.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
    if (unpacked !== base && fs.existsSync(unpacked)) base = unpacked;
    lib = await import(pathToFileURL(path.join(base, 'legacy', 'build', 'pdf.mjs')).href);
    lib.GlobalWorkerOptions.workerSrc = pathToFileURL(path.join(base, 'legacy', 'build', 'pdf.worker.mjs')).href;
  }
  return lib;
}

async function pdfText(file, maxPages = 500) {
  const { getDocument } = await load();
  const task = getDocument({ data: new Uint8Array(fs.readFileSync(file)), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 });
  const doc = await task.promise;
  const pages = [];
  const n = Math.min(doc.numPages, maxPages);
  for (let i = 1; i <= n; i++) {
    const page = await doc.getPage(i);
    const tc = await page.getTextContent();
    let line = '', out = '';
    for (const it of tc.items) {
      line += it.str;
      if (it.hasEOL) { out += line.trimEnd() + '\n'; line = ''; }
      else if (it.str && !it.str.endsWith(' ')) line += ' ';
    }
    out += line;
    pages.push(`--- Page ${i} ---\n${out.replace(/[ \t]+\n/g, '\n').replace(/ {2,}/g, ' ').trim()}`);
    page.cleanup();
  }
  const total = doc.numPages;
  await (task.destroy ? task.destroy() : doc.cleanup?.());
  const text = pages.join('\n\n');
  const letters = text.replace(/--- Page \d+ ---|\s/g, '').length;
  return { text, pages: total, truncated: total > n, scanned: letters < total * 20 };
}

module.exports = { pdfText };
