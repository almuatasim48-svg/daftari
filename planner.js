// Day plan: drop subjects into tomorrow (or today). One drop = one lecture, so a subject can be added many times.
import { h, icon, menu, toast } from './ui.js';
import { dayKey } from './dashboard.js';

let P = null; // { lib, saveLib, go, node, rerender, refreshSide }
export function initPlanner(p) { P = p; }

// ---------- data: lib.dayPlans = { 'YYYY-MM-DD': [{ id, s: subjectId, l: lectureId | null, done }] } ----------
const dateOf = off => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + off); return d; };
const keyOf = off => dayKey(dateOf(off).getTime());
const OFF = { today: 0, tomorrow: 1 };
const nameOf = day => day === 'today' ? 'اليوم' : 'بكرا';
// rows of subjects that were deleted later simply drop out
const rowsOf = key => (P.lib.dayPlans?.[key] || []).filter(r => P.node(r.s));
function write(key, rows) {
  const all = (P.lib.dayPlans ||= {});
  if (rows.length) all[key] = rows; else delete all[key];
  const old = keyOf(-60);
  for (const k of Object.keys(all)) if (k < old) delete all[k];
  P.saveLib(); P.refreshSide();
}
const lecs = n => n === 1 ? 'محاضرة وحدة' : n === 2 ? 'محاضرتين' : n <= 10 ? n + ' محاضرات' : n + ' محاضرة';
export const planCount = day => rowsOf(keyOf(OFF[day])).length;

// Same order as the sidebar, with the folder each subject sits in
function subjectList() {
  const nodes = Object.values(P.lib.nodes), out = [];
  const walk = (pid, folder) => {
    const kids = nodes.filter(n => (n.parentId || null) === pid && n.type !== 'lecture').sort((a, b) => a.name.localeCompare(b.name, 'ar', { numeric: true }));
    for (const n of kids) if (n.type === 'subject') out.push({ n, folder });
    for (const n of kids) if (n.type === 'folder') walk(n.id, n.name);
  };
  walk(null, '');
  return out;
}
const lecturesOf = sid => Object.values(P.lib.nodes).filter(n => n.type === 'lecture' && n.parentId === sid).sort((a, b) => (a.created || 0) - (b.created || 0));
// First lecture of the subject that was never opened or reviewed and isn't planned already
function nextLecture(sid) {
  const planned = new Set([0, 1].flatMap(o => rowsOf(keyOf(o)).map(r => r.l)));
  return lecturesOf(sid).find(l => !l.opened && !P.lib.stats?.rev?.[l.id] && !planned.has(l.id))?.id || null;
}
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

function tally(rows) {
  const m = new Map();
  for (const r of rows) m.set(r.s, (m.get(r.s) || 0) + 1);
  return [...m].map(([id, n]) => ({ s: P.node(id), n }));
}
const pill = ({ s, n }) => h('span', { class: 'pl-pill' }, h('span', { class: 'dot round', style: { background: s.color } }), h('span', { dir: 'auto' }, s.name), n > 1 ? h('b', { class: 'ltr' }, '×' + n) : null);

// ---------- dragging (pointer events, so mouse, finger and pen all work) ----------
let dragged = false; // swallows the click that follows a drag
function draggable(handle, { ghost, color, list, from, onDrop }) {
  handle.addEventListener('pointerdown', e => {
    if (e.button) return;
    dragged = false;
    const x0 = e.clientX, y0 = e.clientY;
    let g = null, line = null, at = null;
    const move = ev => {
      if (ev.pointerId !== e.pointerId) return;
      if (!g) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
        dragged = true;
        g = h('div', { class: 'pl-ghost' }, h('span', { class: 'dot round', style: { background: color } }), h('span', { dir: 'auto' }, ghost));
        line = h('div', { class: 'pl-line' });
        document.body.append(g); document.body.classList.add('pl-dragging');
        from?.classList.add('lifting');
      }
      ev.preventDefault();
      g.style.transform = `translate(${ev.clientX}px, ${ev.clientY}px) translate(-50%, -130%)`;
      const box = list.getBoundingClientRect();
      const inside = ev.clientX > box.left - 20 && ev.clientX < box.right + 20 && ev.clientY > box.top - 30 && ev.clientY < box.bottom + 40;
      list.classList.toggle('over', inside);
      if (!inside) { at = null; line.remove(); return; }
      const rows = [...list.querySelectorAll('.pl-row')];
      at = rows.findIndex(r => { const b = r.getBoundingClientRect(); return ev.clientY < b.top + b.height / 2; });
      if (at < 0) at = rows.length;
      if (rows.length) list.insertBefore(line, rows[at] || null);
    };
    const end = ev => {
      if (ev.pointerId !== e.pointerId) return;
      removeEventListener('pointermove', move); removeEventListener('pointerup', end); removeEventListener('pointercancel', end);
      if (!g) return;
      g.remove(); line.remove(); list.classList.remove('over'); from?.classList.remove('lifting');
      document.body.classList.remove('pl-dragging');
      setTimeout(() => { dragged = false; }, 0);
      if (ev.type === 'pointerup' && at != null) onDrop(at);
    };
    addEventListener('pointermove', move, { passive: false }); addEventListener('pointerup', end); addEventListener('pointercancel', end);
  });
}

// ---------- page ----------
export function viewPlan(v, day) {
  const key = keyOf(OFF[day]);
  const page = h('div', { class: 'page plan-page' });
  const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'اليوم' }, ...['today', 'tomorrow'].map(d =>
    h('button', { type: 'button', class: d === day ? 'on' : '', 'aria-pressed': String(d === day), onclick: () => P.go({ view: 'plan', day: d }) }, nameOf(d))));
  const date = dateOf(OFF[day]).toLocaleDateString('ar-SA-u-ca-gregory-nu-latn', { weekday: 'long', day: 'numeric', month: 'long' });
  page.append(h('div', { class: 'head' }, h('div', { class: 'greet' }, h('h1', { class: 'title' }, 'خطة ' + nameOf(day)), h('div', { class: 'muted' }, date)), seg));

  const subjects = subjectList();
  if (!subjects.length) {
    page.append(h('div', { class: 'empty' }, 'أضف موادك أول من زر + فوق، وبعدها ترجع هنا وترتب خطتك.'));
    v.append(page); return;
  }

  const tray = h('div', { class: 'pl-tray' });
  const sum = h('div', { class: 'pl-sum' });
  const list = h('div', { class: 'pl-list', role: 'list' });
  const carry = h('div');

  const add = (sid, at) => {
    const rows = rowsOf(key), row = { id: newId(), s: sid, l: nextLecture(sid), done: false };
    rows.splice(at ?? rows.length, 0, row);
    write(key, rows); draw(row.id);
  };
  const change = (id, fn) => { const rows = rowsOf(key), r = rows.find(x => x.id === id); if (r) { fn(r); write(key, rows); } draw(); };
  const removeRow = id => { write(key, rowsOf(key).filter(r => r.id !== id)); draw(); };

  function pickLecture(e, row) {
    const r = e.currentTarget.getBoundingClientRect();
    const all = lecturesOf(row.s);
    const m = menu(r.right, r.bottom + 6, [
      { title: 'أي محاضرة بتذاكر؟' },
      ...all.map(l => ({ label: (l.id === row.l ? '✓ ' : '') + l.name, onClick: () => change(row.id, x => { x.l = l.id; }) })),
      all.length ? 'sep' : null,
      { label: all.length ? 'بدون تحديد' : 'ما فيه محاضرات بهالمادة للحين', onClick: () => change(row.id, x => { x.l = null; }) }
    ]);
    m.classList.add('pl-menu');
    // the height limit applies after menu() placed it, so place it again
    const b = m.getBoundingClientRect(); m.style.top = Math.max(8, Math.min(r.bottom + 6, innerHeight - b.height - 8)) + 'px';
  }

  function draw(fresh) {
    const rows = rowsOf(key), counts = new Map(tally(rows).map(t => [t.s.id, t.n]));
    // subjects
    tray.innerHTML = '';
    const folders = [...new Set(subjects.map(x => x.folder))];
    for (const f of folders) {
      const wrap = h('div', { class: 'pl-chips' });
      for (const { n } of subjects.filter(x => x.folder === f)) {
        const c = counts.get(n.id) || 0;
        const chip = h('button', { type: 'button', class: 'pl-chip' + (c ? ' used' : ''), 'aria-label': 'أضف محاضرة ' + n.name },
          h('span', { class: 'dot round', style: { background: n.color } }), h('span', { dir: 'auto' }, n.name), c ? h('b', { class: 'ltr' }, '×' + c) : h('span', { class: 'pl-plus', html: icon('plus', 14) }));
        chip.style.setProperty('--c', n.color);
        chip.onclick = () => { if (dragged) return; add(n.id); [...tray.querySelectorAll('.pl-chip')].find(x => x.dataset.s === n.id)?.focus({ preventScroll: true }); };
        chip.dataset.s = n.id;
        draggable(chip, { ghost: n.name, color: n.color, list, onDrop: at => add(n.id, at) });
        wrap.append(chip);
      }
      tray.append(folders.length > 1 && f ? h('div', { class: 'pl-group' }, h('div', { class: 'pl-folder', dir: 'auto' }, f), wrap) : wrap);
    }
    // summary
    const done = rows.filter(r => r.done).length;
    sum.innerHTML = '';
    sum.classList.toggle('hidden', !rows.length);
    if (rows.length) {
      sum.append(h('div', { class: 'pl-sumrow' }, h('b', { class: 'pl-total' }, lecs(rows.length)), done ? h('span', { class: 'muted' }, done === rows.length ? 'خلصتها كلها، كفو' : `خلصت ${done} من ${rows.length}`) : null,
        h('button', { type: 'button', class: 'linkbtn', onclick: () => {
          const before = rowsOf(key); write(key, []); draw();
          toast(h('span', {}, 'فضيت الخطة ', h('button', { type: 'button', class: 'linkbtn', onclick: e => { write(key, before); draw(); e.target.closest('.toast')?.remove(); } }, 'تراجع')), 6000);
        } }, 'تفريغ')),
        h('div', { class: 'pl-meter', 'aria-hidden': 'true' }, ...rows.map(r => h('i', { style: { background: P.node(r.s).color, opacity: done && !r.done ? .3 : 1 } }))),
        h('div', { class: 'pl-pills' }, ...tally(rows).map(pill)));
    }
    // plan
    list.innerHTML = '';
    if (!rows.length) list.append(h('div', { class: 'pl-empty' }, h('b', {}, `وش ناوي تذاكر ${nameOf(day)}؟`), h('span', {}, 'اضغط على المادة أو اسحبها هنا. كل مرة تنزلها تنحسب محاضرة.')));
    const seen = {};
    rows.forEach((r, i) => {
      const s = P.node(r.s), l = r.l && P.node(r.l), nth = seen[r.s] = (seen[r.s] || 0) + 1;
      const cb = h('input', { type: 'checkbox', checked: r.done, 'aria-label': 'خلصتها' });
      cb.onchange = () => change(r.id, x => { x.done = cb.checked; });
      const grip = h('span', { class: 'pl-grip', title: 'اسحب للترتيب', html: icon('grip', 18) });
      const el = h('div', { class: 'pl-row' + (r.done ? ' done' : '') + (r.id === fresh ? ' fresh' : ''), role: 'listitem' }, grip, cb,
        h('div', { class: 'pl-main' },
          h('div', { class: 'pl-name' }, h('span', { dir: 'auto' }, s.name), counts.get(r.s) > 1 ? h('span', { class: 'pl-nth' }, `${nth} من ${counts.get(r.s)}`) : null),
          h('button', { type: 'button', class: 'pl-lec' + (l ? '' : ' none'), onclick: e => pickLecture(e, r) }, h('span', { dir: 'auto' }, l ? l.name : 'حدد المحاضرة (اختياري)'), h('span', { html: icon('down', 14) }))),
        l ? h('button', { type: 'button', class: 'btn ghost pl-open', onclick: () => P.go({ view: 'lecture', id: l.id }) }, 'افتحها') : null,
        h('button', { type: 'button', class: 'icon-btn pl-x', 'aria-label': 'شيلها من الخطة', title: 'شيلها من الخطة', html: icon('x', 16), onclick: () => removeRow(r.id) }));
      el.style.setProperty('--c', s.color);
      draggable(grip, { ghost: s.name, color: s.color, list, from: el, onDrop: at => {
        const cur = rowsOf(key), k = cur.findIndex(x => x.id === r.id); if (k < 0) return;
        const [x] = cur.splice(k, 1); cur.splice(at > k ? at - 1 : at, 0, x); write(key, cur); draw();
      } });
      list.append(el);
    });
    // what was left undone the day before
    carry.innerHTML = '';
    const prevKey = keyOf(OFF[day] - 1), left = rowsOf(prevKey).filter(r => !r.done);
    if (left.length && day === 'today') carry.append(h('div', { class: 'pl-carry' }, h('span', {}, `باقي عليك من أمس ${lecs(left.length)}`), h('button', { type: 'button', class: 'btn', onclick: () => {
      write(prevKey, rowsOf(prevKey).filter(r => r.done)); write(key, [...rowsOf(key), ...left]); draw();
    } }, 'انقلها لليوم')));
  }
  draw();
  page.append(carry, h('div', { class: 'pl-cols' },
    h('section', { class: 'pl-side' }, h('h2', { class: 'pl-h' }, 'موادك'), tray),
    h('section', { class: 'pl-day' }, sum, list)));
  v.append(page);
}

// ---------- strip on the home page ----------
export function planStrip() {
  const today = rowsOf(keyOf(0)), day = today.some(r => !r.done) ? 'today' : 'tomorrow';
  const rows = day === 'today' ? today : rowsOf(keyOf(1)), done = rows.filter(r => r.done).length;
  return h('button', { type: 'button', class: 'pl-strip', onclick: () => P.go({ view: 'plan', day }) },
    h('span', { class: 'pl-sic', html: icon('cal', 20) }),
    h('span', { class: 'pl-st' }, h('b', {}, 'خطة ' + nameOf(day)), h('span', { class: 'muted' }, rows.length ? lecs(rows.length) + (done ? `، خلصت ${done}` : '') : 'رتّب وش بتذاكر بكرا')),
    h('span', { class: 'pl-pills' }, ...tally(rows).map(pill)),
    h('span', { class: 'pl-go', html: icon('chev', 18) }));
}
