// A mechanical check that catches the local model inventing specifics: every number, rule/section ID and
// acronym expansion in the answer must appear in the retrieved notes (the user's documents and chats) or in
// the question. Small models are poor judges of their own made-up details; this check is not fooled by tone.
const norm = s => String(s || '').toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"');
const numKey = n => n.replace(/,/g, '').replace(/\.0+$/, '').replace(/^0+(?=\d)/, '');

function specifics(answer) {
  const a = String(answer || '').replace(/```[\s\S]*?```/g, ' '); // ignore code blocks
  const out = [];
  // Numbers with 2+ digits, decimals or percentages (single digits like "1." in lists are skipped).
  for (const m of a.matchAll(/(?<![\w.])(\d{1,3}(?:,\d{3})+|\d+\.\d+|\d{2,})(\s?%)?(?![\w])/g)) out.push({ kind: 'number', text: m[0].trim(), key: numKey(m[1]) });
  // Rule / section / annexure style identifiers.
  for (const m of a.matchAll(/\b(rule|section|annexure|annex|appendix|clause|table|figure|step|phase|version|v)\s?([A-Z]?\d+(?:\.\d+)*[A-Za-z]?)\b/gi)) out.push({ kind: 'id', text: m[0], key: m[2].toLowerCase() });
  // Acronym expansions: "NTB (Non-Targeted Branch)" or "Non-Targeted Branch (NTB)".
  for (const m of a.matchAll(/\b([A-Z]{2,6})\s*\(([A-Za-z][A-Za-z &'-]{3,60})\)/g)) out.push({ kind: 'expansion', text: m[0], key: norm(m[2]).trim(), acro: m[1] });
  for (const m of a.matchAll(/\b([A-Z][a-z]+(?:[ -][A-Za-z]+){1,6})\s*\(([A-Z]{2,6})\)/g)) out.push({ kind: 'expansion', text: m[0], key: norm(m[1]).trim(), acro: m[2] });
  return out;
}

// Returns { ok, missing: [...] }. ok is false when the answer states specifics the notes and question don't contain.
function grounded(answer, notes, question) {
  const hay = norm([question, ...(notes || [])].join('\n'));
  const hayNums = new Set([...hay.matchAll(/\d[\d,]*(?:\.\d+)?/g)].map(m => numKey(m[0])));
  const missing = [];
  for (const s of specifics(answer)) {
    if (s.kind === 'number' && !hayNums.has(s.key)) missing.push(s.text);
    // The ID may sit inside a word ("v3.0", "N2"), so only require that it isn't part of a longer number.
    else if (s.kind === 'id' && !new RegExp(`(?<![\\d.])${s.key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\d|\\.\\d)`, 'i').test(hay)) missing.push(s.text);
    // Only your own domain terms: the acronym appears in the notes but the expansion doesn't (e.g. NTB). Common
    // acronyms the notes never mention (NSE, RPM) are left alone.
    else if (s.kind === 'expansion' && !hay.includes(s.key) && new RegExp(`\\b${s.acro}\\b`, 'i').test(hay)) missing.push(s.text);
  }
  return { ok: missing.length === 0, missing: [...new Set(missing)].slice(0, 5) };
}

// Phrases that mean the model did not really find the answer.
const HEDGE = /\b(i (don't|do not) (know|have (access|information|enough))|i'?m not (sure|certain)|i cannot (confirm|verify|access|find)|i can'?t (confirm|verify|access|find)|no information (about|on)|not (explicitly )?(mentioned|provided|stated|specified|located|found|listed|defined|available) in|(is|are) not explicitly|does not (appear|contain|mention|specify|state)|do not (contain|mention|specify|state)|as an ai|my knowledge cutoff|i'?m unable to|based on the provided (documents|context|notes)[^.]{0,80}\bnot\b)/i;

// Added to the local model's instructions when notes were found, so it copies specifics instead of guessing.
const STRICT = `When the question is about the user's own projects, documents or past chats, answer only from the notes above.
Copy names, numbers, rule numbers, options and dates exactly as they are written there. Never expand an acronym unless the notes do.
If the notes do not contain the answer, reply exactly "I couldn't find this in your documents." and stop.`;

module.exports = { grounded, specifics, HEDGE, STRICT };
