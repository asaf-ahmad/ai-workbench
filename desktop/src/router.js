// Decides whether a message goes to the local model or to Claude, and which Claude model.
// The aim is to keep simple work on the local GPU and save subscription usage for work that needs Claude.

const HEAVY = /\b(implement|refactor|debug|stack ?trace|traceback|exception|architecture|system design|write (a |an |the )?(program|script|function|class|app|api|test|query)|code review|review (my|this) code|optimi[sz]e|prove|derive|algorithm|legal|contract|strategy|business plan|in[- ]depth|deep dive|analy[sz]e|step[- ]by[- ]step plan|trade-?offs?)\b/i;
const CODE = /\b(refactor|debug|implement|unit tests?|test cases?|bug|compile|compiler|stack ?trace|traceback|regex|sql query|pull request|code review|function|method|class|endpoint|typescript|javascript|python|java|c#|golang|rust|kotlin|spring|angular|react|docker|kubernetes)\b/i;
const FRESH = /\b(latest|today|tonight|yesterday|current(ly)?|news|this (week|month|year)|price of|stock price|weather|recent(ly)?|search the web|look (it )?up|google)\b/i;
const LIGHT = /\b(summari[sz]e|tl;?dr|translate|rephrase|reword|paraphrase|proofread|grammar|spell(ing)?|define|definition|what is|what's|who is|meaning of|synonyms?|antonyms?|bullet points?|reformat|convert|title for|caption|quick question|simple|short)\b/i;

function route(text, o) {
  const light = { provider: 'claude', model: o.lightModel };
  const heavy = { provider: 'claude', model: o.heavyModel };
  if (o.isAgent) return { ...heavy, model: o.agentModel || o.heavyModel, reason: 'project agent (Claude Code)' };
  if (o.mode === 'local') return o.localOk ? { provider: 'local', model: o.localModel, reason: 'you chose Local' } : { ...light, reason: 'local AI is offline' };
  if (o.mode === 'claude') return { ...heavy, model: o.claudeModel || o.heavyModel, reason: 'you chose Claude', web: o.web };
  if (o.mode === 'claude-top') return { provider: 'claude', model: o.topModel, reason: 'you chose the top Claude model', web: o.web };

  let score = 0;
  const why = [];
  const len = text.length + (o.attachChars || 0);
  if (/```|^\s{4}\S/m.test(text)) { score += 2; why.push('contains code'); }
  if (CODE.test(text)) { score += 4; why.push('coding task'); }
  else if (HEAVY.test(text)) { score += 3; why.push('complex task'); }
  const fresh = FRESH.test(text);
  if (fresh) { score += 3; why.push('needs current information'); }
  if (LIGHT.test(text)) { score -= 2; why.push('simple task'); }
  if (len > 6000) { score += 1; why.push('long input'); }
  if (len < 300) score -= 1;
  if (o.web) { score += 3; why.push('web search on'); }
  const bias = { local: 2, balanced: 0, claude: -2 }[o.pref] ?? 0;
  const t = score - bias;

  if (!o.localOk) return { ...(t > 3 ? heavy : light), reason: 'local AI is offline', web: o.web || fresh };
  // The local model can't browse, so anything needing current information goes to Claude with web search.
  if (fresh) return { ...(t > 4 ? heavy : light), reason: why.join(', '), web: true };
  // Smart routing: anything that isn't clearly heavy goes to the local model first. Its answer is checked, and only
  // answers that fail the check go on to Claude (escalateModel), so Claude is used only when it is needed.
  if (o.smart && t <= 4) return { provider: 'local', model: o.localModel, verify: true, escalateModel: t > 2 ? o.heavyModel : o.lightModel, reason: 'local first' + (why.length ? ' (' + why.join(', ') + ')' : '') };
  if (t <= 0) return { provider: 'local', model: o.localModel, reason: why.length ? why.join(', ') : 'everyday question' };
  if (t <= 2 && !fresh) return { ...light, reason: why.join(', ') };
  return { ...heavy, reason: why.join(', '), web: o.web || fresh };
}

module.exports = { route };
