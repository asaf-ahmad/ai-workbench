// Text from Word (.docx) and PowerPoint (.pptx) files: both are zips of XML. Only the visible text is kept.
const AdmZip = require('adm-zip');

const unxml = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const runs = (xml, tag) => [...xml.matchAll(new RegExp(`<${tag}(?: [^>]*)?>([^<]*)</${tag}>`, 'g'))].map(m => unxml(m[1]));

function officeText(file) {
  const zip = new AdmZip(file);
  const lower = file.toLowerCase();
  if (lower.endsWith('.docx')) {
    const xml = zip.readAsText('word/document.xml');
    // One line per paragraph.
    return xml.split(/<\/w:p>/).map(p => runs(p, 'w:t').join('')).filter(l => l.trim()).join('\n');
  }
  if (lower.endsWith('.pptx')) {
    const slides = zip.getEntries().map(e => e.entryName).filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n))
      .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
    return slides.map((n, i) => `Slide ${i + 1}\n` + zip.readAsText(n).split(/<\/a:p>/).map(p => runs(p, 'a:t').join('')).filter(l => l.trim()).join('\n')).join('\n\n');
  }
  throw new Error('not an Office file');
}
const isOffice = f => /\.(docx|pptx)$/i.test(f);

module.exports = { officeText, isOffice };
