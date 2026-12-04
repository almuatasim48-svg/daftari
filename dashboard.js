// Home dashboard: exam countdowns with a daily plan, study stats and streak
import { h, icon, modal, toast, confirmBox } from './ui.js';
import { loadCards, openCards, openQuiz } from './study.js';

const DAY = 86400000;
export const dayKey = (t = Date.now()) => { const d = new Date(t); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

let D = null; // { lib, saveLib, go, node }
export function initDashboard(d) { D = d; }
function stats() { const s = (D.lib.stats ||= {}); s.days ||= {}; s.subj ||= {}; s.quiz ||= {}; s.rev ||= {}; return s; }
function today() { const s = stats(); return (s.days[dayKey()] ||= { min: 0, rev: 0, quiz: 0 }); }

// ---------- tracking ----------
export function trackActive(lid) {
  today().min++;
  const subj = subjectOf(lid); if (subj) stats().subj[subj.id] = Date.now();
  D.saveLib();
}
export function trackReview(lid) { today().rev++; stats().rev[lid] = Date.now(); D.saveLib(); }
export function trackQuiz(ids, pct) { today().quiz++; for (const id of ids) { const a = (stats().quiz[id] ||= []); a.push(pct); if (a.length > 10) a.shift(); stats().rev[id] = Date.now(); } D.saveLib(); }
function subjectOf(id) { let c = D.node(id); while (c && c.type !== 'subject') c = c.parentId ? D.node(c.parentId) : null; return c; }

function streak() {
  const s = stats(); let n = 0;
  const active = k => { const d = s.days[k]; return d && (d.min >= 10 || d.rev >= 10 || d.quiz >= 1); };
  let t = Date.now();
  if (!active(dayKey(t))) t -= DAY; // today not done yet: count up to yesterday
  while (active(dayKey(t))) { n++; t -= DAY; }
  return n;
}

// ---------- exams ----------
// Exams default to 8 AM when no time was set (older exams had only a date)
export const examTarget = ex => new Date(ex.date + 'T' + (ex.time || '08:00'));
const ar = (n, one, two, few, many) => n === 1 ? one : n === 2 ? two : n <= 10 ? n + ' ' + few : n + ' ' + many;
const calDays = t => Math.round((new Date(dayKey(t) + 'T12:00') - new Date(dayKey() + 'T12:00')) / DAY);
// What's left until the exam: whole days, then hours on the last day, then minutes in the last hour
export function timeLeft(ex) {
  const ms = examTarget(ex) - Date.now();
  if (ms <= 0) return { done: true, n: 0, unit: '', text: 'بدأ الاختبار' };
  if (ms < 3600000) { const n = Math.max(1, Math.ceil(ms / 60000)); return { n, unit: n === 1 ? 'دقيقة' : n === 2 ? 'دقيقتين' : n <= 10 ? 'دقايق' : 'دقيقة', text: ar(n, 'دقيقة', 'دقيقتين', 'دقايق', 'دقيقة'), urgent: true }; }
  if (ms < DAY) { const n = Math.ceil(ms / 3600000); return { n, unit: n === 1 ? 'ساعة' : n === 2 ? 'ساعتين' : n <= 10 ? 'ساعات' : 'ساعة', text: ar(n, 'ساعة', 'ساعتين', 'ساعات', 'ساعة'), urgent: true }; }
  const n = Math.max(1, calDays(examTarget(ex)));
  return { n, unit: n === 1 ? 'يوم' : n === 2 ? 'يومين' : n <= 10 ? 'أيام' : 'يوم', text: ar(n, 'يوم', 'يومين', 'أيام', 'يوم') };
}
export function upcomingExams() { return (D.lib.exams || []).filter(e => examTarget(e) - Date.now() > -3 * 3600000).sort((a, b) => examTarget(a) - examTarget(b)); }
function scopeLectures(ex) {
  const all = Object.values(D.lib.nodes).filter(n => n.type === 'lecture');
  if (ex.tag) return all.filter(n => (n.tags || []).includes(ex.tag));
  if (ex.subject) return all.filter(n => { const s = subjectOf(n.id); return s && s.id === ex.subject; });
  return [];
}
export async function editExam(ex) {
  const tags = Object.values(D.lib.tags); const subjects = Object.values(D.lib.nodes).filter(n => n.type === 'subject');
  const r = await modal((box, close) => {
    const name = h('input', { class: 'field', placeholder: 'مثلاً: ميد الأناتومي', value: ex?.name || '', dir: 'auto' });
    const date = h('input', { class: 'field ltr', type: 'date', value: ex?.date || dayKey(Date.now() + 14 * DAY) });
    const time = h('input', { class: 'field ltr', type: 'time', value: ex?.time || '08:00' });
    const scope = h('select', { class: 'field' });
    for (const t of tags) scope.append(h('option', { value: 'tag:' + t.id, selected: ex?.tag === t.id }, 'كل محاضرات تصنيف «' + t.name + '»'));
    for (const s of subjects) scope.append(h('option', { value: 'subj:' + s.id, selected: ex?.subject === s.id }, 'كل محاضرات مادة ' + s.name));
    const ok = h('button', { class: 'btn primary', type: 'button' }, 'حفظ');
    ok.onclick = () => { if (!scope.value) return toast('سوِّ تصنيف أو مادة أول'); const [k, v] = scope.value.split(':'); close({ name: name.value.trim() || 'اختبار', date: date.value, time: time.value || '08:00', tag: k === 'tag' ? v : null, subject: k === 'subj' ? v : null }); };
    box.append(h('h3', {}, ex ? 'تعديل الاختبار' : 'اختبار جاي'), h('label', {}, 'الاسم', name), h('div', { class: 'two' }, h('label', {}, 'التاريخ', date), h('label', {}, 'الساعة', time)), h('label', {}, 'يشمل', scope),
      h('div', { class: 'acts' }, ok, ex ? h('button', { class: 'btn ghost', type: 'button', style: { color: 'var(--danger)' }, onclick: async () => { close({ del: true }); } }, 'حذف') : null, h('button', { class: 'btn ghost', type: 'button', onclick: () => close(null) }, 'إلغاء')));
  });
  if (!r) return;
  D.lib.exams ||= [];
  if (r.del) D.lib.exams = D.lib.exams.filter(x => x !== ex);
  else if (ex) Object.assign(ex, r);
  else D.lib.exams.push({ id: Date.now().toString(36), ...r });
  D.saveLib(); D.rerender();
}

async function examCard(ex) {
  const lecs = scopeLectures(ex);
  const left = timeLeft(ex);
  const days = left.done ? -1 : left.urgent ? 0 : left.n;
  const s = stats();
  const seen = lecs.filter(n => n.opened || s.rev[n.id]);
  let due = 0; const dueIds = [];
  for (const l of lecs) { const c = await loadCards(l.id); const d = c.filter(x => (x.due || 0) <= Date.now()).length; if (d) { due += d; dueIds.push(l.id); } }
  const quizAvg = (() => { const a = lecs.flatMap(l => s.quiz[l.id] || []); return a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : null; })();
  const pct = lecs.length ? Math.round(seen.length / lecs.length * 100) : 0;
  const card = h('section', { class: 'dash-card exam' },
    h('div', { class: 'ex-count' + (left.urgent ? ' urgent' : '') }, h('div', { class: 'n' }, left.done ? '—' : String(left.n)), h('div', { class: 's' }, left.done ? 'بدأ الاختبار' : left.unit + ' على ' + ex.name)),
    h('div', { class: 'ex-body' },
      h('div', { class: 'ex-row' }, h('b', {}, 'جاهزيتك'), h('span', { class: 'muted' }, `${seen.length} من ${lecs.length} محاضرة راجعتها`), h('button', { class: 'linkbtn', type: 'button', onclick: () => editExam(ex) }, 'تعديل')),
      h('div', { class: 'bar' }, h('div', { style: { width: pct + '%' } })),
      h('div', { class: 'chips' },
        lecs.length - seen.length ? h('span', { class: 'pill-s red' }, `${lecs.length - seen.length} ما فتحتها`) : null,
        due ? h('span', { class: 'pill-s orange' }, `${due} بطاقة مستحقة`) : null,
        quizAvg != null ? h('span', { class: 'pill-s green' }, `متوسط اختباراتك ${quizAvg}٪`) : null)));
  // daily plan
  const done = new Set((D.lib.planDone ||= {})[dayKey()] || []);
  const items = [];
  if (due) items.push({ k: 'due', t: `راجع ${Math.min(due, 40)} بطاقة مستحقة`, m: Math.ceil(Math.min(due, 40) * 0.6), go: () => openCards(dueIds, 'مراجعة ' + ex.name) });
  for (const l of lecs.filter(n => !n.opened && !s.rev[n.id]).sort((a, b) => (a.created || 0) - (b.created || 0)).slice(0, days > 7 ? 1 : 2)) items.push({ k: 'open:' + l.id, t: `ذاكر ${l.name} (ما فتحتها)`, m: 60, go: () => D.go({ view: 'lecture', id: l.id }) });
  const weak = lecs.map(l => ({ l, a: s.quiz[l.id] })).filter(x => x.a?.length).map(x => ({ ...x, avg: x.a.reduce((p, q) => p + q, 0) / x.a.length })).sort((a, b) => a.avg - b.avg)[0];
  if (weak && weak.avg < 75) items.push({ k: 'weak:' + weak.l.id, t: `اختبار على ${weak.l.name} (متوسطك ${Math.round(weak.avg)}٪)`, m: 15, go: () => openQuiz([weak.l.id], weak.l.name) });
  if (lecs.length && items.length < 3) items.push({ k: 'mix', t: `اختبار شامل على ${ex.name}`, m: 15, go: () => openQuiz(lecs.slice(-6).map(l => l.id), ex.name) });
  const plan = h('section', { class: 'dash-card plan' }, h('div', { class: 'ex-row' }, h('b', { style: { fontSize: '16px' } }, 'خطة اليوم · ' + ex.name), h('span', { class: 'muted' }, 'تقريباً ' + items.reduce((a, x) => a + x.m, 0) + ' دقيقة')));
  for (const it of items) {
    const cb = h('input', { type: 'checkbox', checked: done.has(it.k) });
    cb.onchange = () => { const arr = new Set(D.lib.planDone[dayKey()] || []); cb.checked ? arr.add(it.k) : arr.delete(it.k); D.lib.planDone = { [dayKey()]: [...arr] }; D.saveLib(); row.classList.toggle('done', cb.checked); };
    const row = h('div', { class: 'plan-row' + (done.has(it.k) ? ' done' : '') }, cb, h('button', { type: 'button', class: 'plan-t', dir: 'auto', onclick: it.go }, it.t), h('span', { class: 'muted' }, it.m + ' د'));
    plan.append(row);
  }
  if (!items.length) plan.append(h('div', { class: 'muted' }, 'ما فيه شي مستعجل اليوم. أضف محاضرات للتصنيف أو سوِّ بطاقات.'));
  return [card, plan];
}

function statsCard() {
  const s = stats(); const st = streak();
  const days = Array.from({ length: 7 }, (_, k) => { const t = Date.now() - (6 - k) * DAY; return { k: dayKey(t), d: s.days[dayKey(t)] || { min: 0 } }; });
  const max = Math.max(30, ...days.map(x => x.d.min));
  const subjects = Object.values(D.lib.nodes).filter(n => n.type === 'subject' && Object.values(D.lib.nodes).some(l => l.type === 'lecture' && l.parentId === n.id));
  const neglected = subjects.map(sj => ({ sj, t: s.subj[sj.id] || 0 })).sort((a, b) => a.t - b.t)[0];
  const todayMin = (s.days[dayKey()] || { min: 0 }).min;
  const bars = h('div', { class: 'bars' });
  const names = ['أحد', 'اثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة', 'سبت'];
  for (const [k, x] of days.entries()) bars.append(h('div', { class: 'bar-col', title: `${x.d.min} دقيقة` }, h('div', { class: 'b' + (k === 6 ? ' today' : ''), style: { height: Math.max(3, x.d.min / max * 100) + '%' } }), h('span', {}, names[new Date(x.k + 'T12:00').getDay()].slice(0, 3))));
  return h('section', { class: 'dash-card stats' },
    h('div', { class: 'ex-row' }, h('b', { style: { fontSize: '16px' } }, 'إحصائياتك'), st ? h('span', { class: 'pill-s orange', style: { fontWeight: 700 } }, `${st} ${st === 1 ? 'يوم' : 'أيام'} متواصلة`) : h('span', { class: 'muted' }, 'ذاكر ١٠ دقايق تبدأ سلسلة')),
    bars,
    h('div', { class: 'muted', style: { textAlign: 'center', fontSize: '12px' } }, `دقائق المذاكرة آخر ٧ أيام · اليوم ${todayMin >= 60 ? Math.floor(todayMin / 60) + ' س ' + (todayMin % 60) + ' د' : todayMin + ' د'}`),
    neglected && subjects.length > 1 ? h('div', { class: 'neglect' }, 'أكثر مادة مهملة: ', h('b', { dir: 'auto' }, neglected.sj.name), neglected.t ? ` — آخر مرة قبل ${Math.max(1, Math.round((Date.now() - neglected.t) / DAY))} يوم` : ' — ما ذاكرتها للحين') : null);
}

export async function renderDashboard(container) {
  const wrap = h('div', { class: 'dash' });
  container.append(wrap);
  const exams = upcomingExams();
  const left = h('div', { class: 'dash-main' });
  wrap.append(left, statsCard());
  if (!exams.length) left.append(h('section', { class: 'dash-card add-exam' }, h('div', {}, h('b', {}, 'عندك اختبار جاي؟'), h('div', { class: 'muted' }, 'حط تاريخه، وأسويلك عدّاد وخطة يومية للمحاضرات اللي فيه.')), h('button', { class: 'btn primary', type: 'button', html: icon('plus', 16) + 'أضف اختبار', onclick: () => editExam(null) })));
  for (const ex of exams.slice(0, 2)) { for (const el of await examCard(ex)) left.append(el); }
  if (exams.length) left.append(h('button', { class: 'btn ghost', type: 'button', style: { alignSelf: 'flex-start' }, html: icon('plus', 16) + 'اختبار ثاني', onclick: () => editExam(null) }));
}
