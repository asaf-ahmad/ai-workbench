// Scheduled team jobs: once, daily, on weekdays or weekly at a set local time. Runs while the app is open
// (the app can start with Windows). A run missed while the app was closed is started on the next launch if it
// was due in the last 12 hours, otherwise skipped to the next time.
const MISSED_WINDOW = 12 * 3600e3;

function nextRun(when, from = Date.now()) {
  const [hh, mm] = String(when.time || '09:00').split(':').map(Number);
  if (when.type === 'once') {
    const d = new Date(`${when.date}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00`);
    return isNaN(d) ? null : d.getTime();
  }
  const d = new Date(from);
  d.setSeconds(0, 0);
  d.setHours(hh, mm);
  if (d.getTime() <= from) d.setDate(d.getDate() + 1);
  for (let i = 0; i < 8; i++) {
    const day = d.getDay();
    if (when.type === 'daily' || (when.type === 'weekdays' && day >= 1 && day <= 5) || (when.type === 'weekly' && day === Number(when.day))) return d.getTime();
    d.setDate(d.getDate() + 1);
  }
  return null;
}

function describe(when) {
  const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const t = when.time || '09:00';
  return when.type === 'once' ? `Once on ${when.date} at ${t}` : when.type === 'daily' ? `Every day at ${t}` : when.type === 'weekdays' ? `Weekdays at ${t}` : `Every ${days[Number(when.day) || 0]} at ${t}`;
}

class Scheduler {
  constructor(store, runJob, onChange) { this.store = store; this.runJob = runJob; this.onChange = onChange; this.timer = null; }
  list() { return this.store.readJson('schedules.json', []); }
  save(list) { this.store.writeJson('schedules.json', list); this.onChange?.(list); return list; }

  upsert(s) {
    const list = this.list();
    const when = { type: ['once', 'daily', 'weekdays', 'weekly'].includes(s.when?.type) ? s.when.type : 'daily', time: s.when?.time == null || s.when.time === '' ? '09:00' : /^([01]\d|2[0-3]):[0-5]\d$/.test(s.when.time) ? s.when.time : null, day: Number(s.when?.day) || 0, date: s.when?.date };
    if (!when.time) throw new Error('Choose a valid time.');
    if (!(when.day >= 0 && when.day <= 6)) throw new Error('Choose a day of the week.');
    if (when.type === 'once' && !/^\d{4}-\d{2}-\d{2}$/.test(when.date || '')) throw new Error('Choose a date for a one-time job.');
    if (when.type === 'once') { const [y, m, d] = when.date.split('-').map(Number), t = new Date(y, m - 1, d); if (t.getMonth() !== m - 1 || t.getDate() !== d) throw new Error('That date does not exist.'); }
    if (!String(s.text || '').trim()) throw new Error('Describe the job.');
    const item = { enabled: true, ...list.find(x => x.id === s.id), ...s, when, text: String(s.text).trim() };
    item.id = item.id || this.store.id();
    item.nextRun = nextRun(when);
    if (when.type === 'once' && item.nextRun < Date.now()) throw new Error('That time has already passed.');
    item.label = describe(when);
    return this.save([...list.filter(x => x.id !== item.id), item]);
  }
  remove(id) { return this.save(this.list().filter(x => x.id !== id)); }
  toggle(id, enabled) {
    const s = this.list().find(x => x.id === id);
    if (enabled && s?.when.type === 'once' && !(nextRun(s.when) > Date.now())) throw new Error('That one-time job\'s time has passed. Delete it and schedule a new one.');
    return this.save(this.list().map(x => x.id === id ? { ...x, enabled, nextRun: enabled ? nextRun(x.when) : x.nextRun } : x));
  }

  start() {
    const list = this.list();
    const now = Date.now();
    // Skip runs that were missed long ago.
    for (const s of list) if (s.enabled && s.nextRun && s.nextRun < now - MISSED_WINDOW) {
      if (s.when.type === 'once') { s.nextRun = null; s.enabled = false; s.lastStatus = 'missed (the app was closed)'; }
      else s.nextRun = nextRun(s.when, now);
    }
    this.save(list);
    this.timer = setInterval(() => this.tick(), 30000);
    setTimeout(() => this.tick(), 8000);
  }
  async tick() {
    const now = Date.now();
    const list = this.list();
    const due = list.filter(s => s.enabled && s.nextRun && s.nextRun <= now);
    if (!due.length) return;
    for (const s of due) {
      s.lastRun = now;
      s.nextRun = s.when.type === 'once' ? null : nextRun(s.when, now + 60000);
      if (s.when.type === 'once') s.enabled = false;
    }
    this.save(list);
    for (const s of due) {
      let status = 'started', chatId = null;
      try { chatId = (await this.runJob(s))?.id; } catch (e) { status = 'failed: ' + e.message; }
      this.save(this.list().map(x => x.id === s.id ? { ...x, lastStatus: status, lastChatId: chatId } : x));
    }
  }
  async runNow(id) {
    const s = this.list().find(x => x.id === id);
    if (!s) throw new Error('Schedule not found.');
    const c = await this.runJob(s);
    this.save(this.list().map(x => x.id === id ? { ...x, lastRun: Date.now(), lastStatus: 'started (run now)', lastChatId: c?.id || x.lastChatId } : x));
    return c;
  }
}

module.exports = { Scheduler, nextRun, describe };
