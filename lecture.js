// Lecture view: slides + free writing (pen, highlighter, text anywhere, shapes, eraser) + side notes
import { getStroke } from './vendor/perfect-freehand.mjs';
import { h, icon, esc, modal } from './ui.js';
import { keyOf, keyLabel, keysFor, actionFor } from './shortcuts.js';

const PALETTES = {
  pen: [['أسود', '#1B1B1B'], ['أزرق', '#2F6FED'], ['أحمر', '#E5484D'], ['أخضر', '#30A46C'], ['برتقالي', '#F08A4B'], ['بنفسجي', '#8E4EC6'], ['أبيض', '#FFFFFF']],
  highlight: [['أصفر', '#FFE27A'], ['أخضر', '#9BE3B5'], ['وردي', '#F7A8C4'], ['أزرق', '#9CC8FF'], ['برتقالي', '#FFC58A']],
  text: [['أبيض', '#FFFFFF'], ['أزرق', '#7FB0FF'], ['أحمر', '#FF7A7F'], ['أخضر', '#6FD39B'], ['أصفر', '#FFE27A'], ['أسود', '#1B1B1B'], ['أزرق غامق', '#2F6FED'], ['أحمر غامق', '#C62828']]
};
PALETTES.shapes = PALETTES.pen;
PALETTES.paper = [['أبيض', '#FFFFFF'], ['أصفر', '#FFF3B0'], ['أزرق فاتح', '#DCEBFF'], ['أخضر فاتح', '#DDF5E3'], ['وردي', '#FFE1EA'], ['أسود', '#1B1B1B']];
const PAPERS = [['lined', 'مسطرة'], ['white', 'بيضا'], ['grid', 'مربعات']];
const ROW = 28; // distance between the lines of a paper sticker, in page units
const THICK = { pen: [2, 3.5, 6], highlight: [10, 16, 24], shapes: [2, 3.5, 6] };
const SIZES = [12, 14, 16, 18, 22, 28, 36];
const SHAPES = [['rect', 'مربع'], ['ellipse', 'دائرة'], ['star', 'نجمة'], ['triangle', 'مثلث'], ['arrow', 'سهم'], ['line', 'خط مستقيم'], ['diamond', 'معين'], ['bubble', 'فقاعة كلام']];
const TOOLS = [['select', 'تحديد', 'select'], ['pen', 'قلم', 'pen'], ['highlight', 'تحديد ملوّن', 'hl'], ['text', 'كتابة', 'text'], ['shapes', 'أشكال', 'shapes'], ['paper', 'ملصق ورقة', 'paper'], ['eraser', 'ممحاة', 'eraser'], ['smart', 'تحديد ذكي', 'smart'], ['occ', 'غطِّ وتذكّر', 'occ']];
const MORE = { pen: 'خيارات القلم', highlight: 'خيارات قلم التحديد', text: 'حجم الخط', shapes: 'اختيار الشكل', eraser: 'نوع الممحاة' };
const NS = 'http://www.w3.org/2000/svg';
const uid = () => Math.random().toString(36).slice(2, 10);
const r1 = v => Math.round(v * 10) / 10;
const lum = hex => { const [r, g, b] = [1, 3, 5].map(k => { const v = parseInt(String(hex).slice(k, k + 2), 16) / 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
const isBox = it => it.t === 'img' || it.t === 'paper';
// Bottom to top. A paper sticker covers everything added before it; between two papers, pictures sit under the ink.
function layers(items) {
  const segs = [[]];
  for (const it of items) if (it.t === 'paper') segs.push([it]); else segs[segs.length - 1].push(it);
  return segs.map(g => [...g.filter(t => t.t === 'paper'), ...g.filter(t => t.t === 'img'), ...g.filter(t => !isBox(t))]);
}

export async function openLecture(container, ctx) {
  const { node, lib, pdfjsLib, api } = ctx;
  const st = lib.settings;
  const prefs = st.tools;
  let tool = st.lastTool && TOOLS.some(t => t[0] === st.lastTool) ? st.lastTool : 'pen';
  let zoom = st.zoom || 1;
  let data = await api.loadLecture(node.id);
  // Edits made right before a refresh/close are kept in a synchronous backup, because the async save can be cut off by the page unloading
  const BK = 'daftari.unsaved.' + node.id;
  try { const bk = JSON.parse(localStorage.getItem(BK) || 'null'); if (bk && bk.data) { data = bk.data; await api.saveLecture(node.id, data); } localStorage.removeItem(BK); } catch { }
  data.pages ||= {};
  let doc = null, sizes = [], boards = [], fit = 1, closed = false;
  let selected = null; // {i, id}
  let editing = null;  // {i, item, el, before}
  let undo = [], redo = [];
  let saveT = null, saving = false;
  let pop = null;
  const blank = node.kind === 'blank';
  if (blank && (tool === 'smart' || tool === 'occ')) tool = 'pen';
  const sideNotes = st.notesMode !== 'onslide' && !blank;
  let narrow = false;
  const renders = new Map();

  container.innerHTML = '';
  const root = h('div', { class: 'lecv' });
  container.append(root);

  // ---------- header ----------
  const saved = h('div', { class: 'saved' }, h('span', { class: 'dot round', style: { width: '7px', height: '7px', background: '#3FBF7F' } }), h('span', {}, 'محفوظ'));
  const focusBtn = h('button', { class: 'icon-btn', type: 'button', title: 'وضع التركيز', 'aria-label': 'وضع التركيز', html: icon('focus') });
  let focusOn = false;
  const setFocusMode = on => { focusOn = on; ctx.setFocus(on); root.classList.toggle('focusm', on); focusBtn.classList.toggle('on', on); setTimeout(relayout, 30); };
  focusBtn.onclick = () => setFocusMode(!focusOn);
  const focusExit = h('button', { class: 'focus-exit', type: 'button', title: 'اطلع من وضع التركيز', 'aria-label': 'اطلع من وضع التركيز', html: '<svg class="i" viewBox="0 0 24 24"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg>', onclick: () => setFocusMode(false) });
  const moreBtn = h('button', { class: 'icon-btn', type: 'button', title: 'خيارات المحاضرة', 'aria-label': 'خيارات المحاضرة', html: '<svg class="i" viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/></svg>' });
  moreBtn.onclick = () => { const r = moreBtn.getBoundingClientRect(); ctx.contextMenu(r.right, r.bottom + 6); };
  const title = h('div', { class: 't' });
  for (const t of ctx.tags) title.append(h('span', { class: 'tagpill', style: { background: t.color, color: '#1B1B1B' } }, t.name));
  title.append(h('span', { class: 'ltr', dir: 'auto' }, node.name));
  root.append(h('div', { class: 'lec-head' },
    h('button', { class: 'btn ghost', type: 'button', style: { height: '36px', padding: '0 10px' }, html: icon('back', 16) + `<span class="ltr lb">${esc(ctx.subject?.name || 'رجوع')}</span>`, onclick: () => ctx.back() }),
    title, saved, moreBtn, focusBtn));
  const head = root.querySelector('.lec-head');
  // night slides
  const nightBtn = h('button', { class: 'icon-btn' + (st.nightSlides ? ' on' : ''), type: 'button', title: 'سلايدات ليلية', 'aria-label': 'سلايدات ليلية', html: '<svg class="i" viewBox="0 0 24 24"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>' });
  nightBtn.onclick = () => { st.nightSlides = !st.nightSlides; root.classList.toggle('night-slides', st.nightSlides); nightBtn.classList.toggle('on', st.nightSlides); ctx.saveSettings(); };
  root.classList.toggle('night-slides', !!st.nightSlides);
  // audio recording
  let rec = null, audioEl = null;
  const recBtn = h('button', { class: 'icon-btn', type: 'button', title: 'تسجيل صوت المحاضرة', 'aria-label': 'تسجيل صوت المحاضرة', html: '<svg class="i" viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>' });
  const recLbl = h('span', { class: 'rec-lbl hidden' });
  recBtn.onclick = async () => {
    if (rec) { rec.mr.stop(); return; }
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { return toastL('ما قدرت أوصل للمايك. اسمح للمتصفح يستخدمه.'); }
    const id = Math.random().toString(36).slice(2, 9);
    const mr = new MediaRecorder(stream, { mimeType: MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : '' , audioBitsPerSecond: 32000 });
    const chunks = [];
    mr.ondataavailable = e => e.data.size && chunks.push(e.data);
    mr.onstop = async () => {
      stream.getTracks().forEach(t => t.stop());
      const dur = Math.round((Date.now() - rec.start) / 1000);
      const blob = new Blob(chunks, { type: mr.mimeType || 'audio/webm' });
      await api.saveBlob('audio/' + node.id + '-' + id + '.webm', new Uint8Array(await blob.arrayBuffer()));
      (data.recs ||= []).push({ id, start: rec.start, dur });
      rec = null; clearInterval(recTimer); recLbl.classList.add('hidden'); recBtn.classList.remove('recording'); scheduleSave();
      toastL('انحفظ التسجيل. اختر أي شي كتبته وقته بأداة "تحديد" وشغّل الصوت من لحظته.');
    };
    mr.start(1000);
    rec = { id, mr, start: Date.now() };
    recBtn.classList.add('recording'); recLbl.classList.remove('hidden');
    const tick = () => { const t = Math.round((Date.now() - rec.start) / 1000); recLbl.textContent = Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); };
    tick(); recTimer = setInterval(tick, 1000);
  };
  let recTimer = null;
  const stamp = it => { if (rec) it.at = { r: rec.id, t: Math.max(0, Math.round((Date.now() - rec.start) / 1000) - 2) }; return it; };
  async function playAt(at) {
    const bytes = await api.loadBlob('audio/' + node.id + '-' + at.r + '.webm');
    if (!bytes) return toastL('التسجيل ما وصل لهذا الجهاز للحين');
    if (audioEl) audioEl.pause();
    audioEl = new Audio(URL.createObjectURL(new Blob([bytes], { type: 'audio/webm' })));
    audioEl.currentTime = at.t; audioEl.play();
  }
  const toastL = t => ctx.toast(t);
  // pomodoro
  const pomoBtn = h('button', { class: 'btn ghost pomo', type: 'button', title: 'مؤقت بومودورو: ٢٥ دقيقة تركيز و٥ راحة' });
  const P = window.__pomo ||= { end: 0, phase: 'idle', round: 0 };
  const drawPomo = () => {
    if (P.phase === 'idle') { pomoBtn.innerHTML = '<svg class="i" viewBox="0 0 24 24"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2M9 2h6"/></svg><span class="lb">بومودورو</span>'; pomoBtn.classList.remove('on'); return; }
    const left = Math.max(0, P.end - Date.now()), m = Math.floor(left / 60000), s2 = Math.floor(left / 1000) % 60;
    pomoBtn.innerHTML = `<span class="ltr">${m}:${String(s2).padStart(2, '0')}</span> ${P.phase === 'focus' ? 'تركيز' : 'راحة'}`;
    pomoBtn.classList.add('on');
    if (left <= 0) { const wasFocus = P.phase === 'focus'; if (wasFocus) P.round++; P.phase = wasFocus ? 'break' : 'focus'; P.end = Date.now() + (wasFocus ? (P.round % 4 === 0 ? 15 : 5) : 25) * 60000; beep(); toastL(wasFocus ? 'خلصت جلسة التركيز، خذ راحة' : 'خلصت الراحة، يلا نكمل'); }
  };
  pomoBtn.onclick = () => { if (P.phase === 'idle') { P.phase = 'focus'; P.end = Date.now() + 25 * 60000; } else { P.phase = 'idle'; } drawPomo(); };
  const pomoTimer = setInterval(drawPomo, 1000); drawPomo();
  function beep() { try { const a = new AudioContext(), o = a.createOscillator(), g = a.createGain(); o.frequency.value = 880; o.connect(g); g.connect(a.destination); g.gain.setValueAtTime(0.2, a.currentTime); g.gain.exponentialRampToValueAtTime(0.001, a.currentTime + 1.2); o.start(); o.stop(a.currentTime + 1.2); } catch { } }
  const sumBtn = h('button', { class: 'btn', type: 'button', html: '<svg class="i" viewBox="0 0 24 24"><path d="M4 6h16M4 12h10M4 18h7"/></svg><span class="lb">ملخص</span>', onclick: () => ctx.openSummary() });
  head.querySelector('.saved').before(recLbl, recBtn, pomoBtn);
  const expBtn = h('button', { class: 'icon-btn', type: 'button', title: 'تصدير', 'aria-label': 'تصدير', html: '<svg class="i" viewBox="0 0 24 24"><path d="M12 3v12M7 10l5 5 5-5M5 21h14"/></svg>', onclick: () => exportDialog() });
  const findBtn = h('button', { class: 'icon-btn', type: 'button', title: 'ابحث في المحاضرة (Ctrl+F)', 'aria-label': 'ابحث في المحاضرة', html: '<svg class="i" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>', onclick: () => openFind() });
  moreBtn.before(findBtn, nightBtn, expBtn);
  // study time: count a minute when the person touched something in the last 2 minutes
  let lastAct = Date.now();
  const markAct = () => { lastAct = Date.now(); };
  root.addEventListener('pointerdown', markAct); document.addEventListener('keydown', markAct); root.addEventListener('wheel', markAct, { passive: true });
  const actTimer = setInterval(() => { if (document.visibilityState === 'visible' && Date.now() - lastAct < 120000) ctx.onActive && ctx.onActive(); }, 60000);

  // ---------- toolbar ----------
  const toolsWrap = h('div', { class: 'tools-wrap' });
  const toolbar = h('div', { class: 'toolbar', role: 'toolbar', 'aria-label': 'أدوات الكتابة' });
  const strip = h('div', { class: 'strip' });
  const studyBtns = h('div', { class: 'study-btns' },
    h('button', { class: 'btn', type: 'button', html: icon('cards', 16) + '<span class="lb">البطاقات</span>', onclick: () => ctx.openCards() }),
    h('button', { class: 'btn', type: 'button', html: icon('quiz', 16) + '<span class="lb">اختبار</span>', onclick: () => ctx.openQuiz() }));
  if (!blank) studyBtns.prepend(sumBtn);
  toolsWrap.append(toolbar, strip);
  root.querySelector('.lec-head .saved').before(studyBtns);
  root.append(toolsWrap, focusExit);
  const zoomLbl = h('span', { class: 'zoom' });

  function drawToolbar() {
    toolbar.innerHTML = '';
    const keys = keysFor(lib.settings);
    const tip = (label, ks) => ks.length ? `${label} (${ks.map(keyLabel).join(' / ')})` : label;
    for (const [id, label, ic] of TOOLS) {
      const wrap = h('div', { class: 'tool' + (tool === id ? ' on' : '') });
      const svgI = ic === 'smart' ? '<svg class="i" viewBox="0 0 24 24"><path d="M4 4h5M4 4v5M20 4h-5M20 4v5M4 20h5M4 20v-5M20 20h-5M20 20v-5"/><path d="M12 8l1.2 2.8L16 12l-2.8 1.2L12 16l-1.2-2.8L8 12l2.8-1.2z"/></svg>' : ic === 'occ' ? '<svg class="i" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><rect x="6" y="9" width="7" height="3" rx="1" fill="currentColor"/><path d="M6 15h10"/></svg>' : icon(ic);
      if ((id === 'smart' || id === 'occ') && blank) continue;
      const b = h('button', { type: 'button', title: tip(label, keys[id]), 'aria-label': label, html: svgI + `<span class="lb">${label}</span>` });
      b.onclick = () => setTool(id);
      wrap.append(b);
      if (MORE[id]) {
        const m = h('button', { type: 'button', class: 'more', 'aria-label': MORE[id], title: MORE[id], html: icon('down', 14) });
        m.onclick = e => { e.stopPropagation(); setTool(id); openPop(id, m); };
        wrap.append(m);
      }
      toolbar.append(wrap);
    }
    toolbar.append(h('span', { class: 'tb-sep' }),
      h('button', { class: 'icon-btn', type: 'button', title: 'إضافة صورة (أو اضغط مكان والصق Ctrl+V)', 'aria-label': 'إضافة صورة', html: '<svg class="i" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.8"/><path d="m21 16-5-5-8 9"/></svg>', onclick: () => pickImage() }),
      h('button', { class: 'icon-btn', type: 'button', title: 'تراجع (Ctrl+Z)', 'aria-label': 'تراجع', html: icon('undo'), onclick: doUndo }),
      h('button', { class: 'icon-btn', type: 'button', title: 'إعادة (Ctrl+Y)', 'aria-label': 'إعادة', html: icon('redo'), onclick: doRedo }),
      h('span', { class: 'tb-sep' }),
      h('button', { class: 'icon-btn', type: 'button', title: 'تصغير', 'aria-label': 'تصغير', html: icon('zout'), onclick: () => setZoom(zoom / 1.15) }),
      zoomLbl,
      h('button', { class: 'icon-btn', type: 'button', title: 'تكبير', 'aria-label': 'تكبير', html: icon('zin'), onclick: () => setZoom(zoom * 1.15) }));
    zoomLbl.textContent = Math.round(zoom * 100) + '%';
  }

  function colorRow(kind) {
    const p = prefs[kind];
    const sel = selItem();
    const cur = sel && kindOf(sel) === kind ? sel.c : p.color;
    const els = [];
    for (const [name, hex] of PALETTES[kind]) {
      els.push(h('button', { type: 'button', class: 'sw' + (hex.toLowerCase() === String(cur).toLowerCase() ? ' on' : '') + (hex === '#1B1B1B' ? ' dark' : ''), style: { background: hex }, title: name, 'aria-label': name, onclick: () => setPref(kind, 'color', hex) }));
    }
    const custom = h('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(cur) ? cur : '#ffffff', 'aria-label': 'لون مخصص' });
    custom.oninput = () => setPref(kind, 'color', custom.value, true);
    custom.onchange = () => setPref(kind, 'color', custom.value);
    els.push(h('label', { class: 'cp', title: 'لون مخصص', html: icon('plus', 14) }, custom));
    return els;
  }
  function thickRow(kind) {
    const p = prefs[kind];
    const sel = selItem();
    const cur = sel && kindOf(sel) === kind ? sel.w : p.size;
    return [h('span', { class: 'lbl' }, 'السُمك'), ...THICK[kind].map((v, i) => h('button', { type: 'button', class: 'thick' + (Math.abs(v - cur) < .01 ? ' on' : ''), 'aria-label': ['رفيع', 'متوسط', 'عريض'][i], title: ['رفيع', 'متوسط', 'عريض'][i], onclick: () => setPref(kind, 'size', v) }, h('span', { style: { height: [2, 4, 7][i] + 'px' } })))];
  }
  function toggle(kind, key, label) {
    const inp = h('input', { type: 'checkbox', checked: !!prefs[kind][key] });
    inp.onchange = () => setPref(kind, key, inp.checked);
    return h('label', { class: 'tog' }, inp, label);
  }
  function paperRow() {
    const it = selItem(), cur = it?.t === 'paper' ? it.p : prefs.paper.style;
    return [h('span', { class: 'lbl' }, 'الورقة'), ...PAPERS.map(([k, l]) => h('button', { type: 'button', class: 'mini' + (k === cur ? ' on' : ''), onclick: () => setPref('paper', 'style', k) }, l)), sep(), h('span', { class: 'lbl' }, 'اللون'), ...colorRow('paper')];
  }
  const sep = () => h('span', { class: 'tb-sep', style: { height: '22px', margin: 0 } });
  function drawStrip() {
    strip.innerHTML = '';
    const add = (...xs) => strip.append(...xs.flat());
    if (tool === 'pen') add(h('span', { class: 'lbl' }, 'لون القلم'), colorRow('pen'), sep(), thickRow('pen'), sep(), toggle('pen', 'smooth', 'تنعيم الخط'));
    else if (tool === 'highlight') {
      const tm = prefs.highlight.mode === 'text' && !blank;
      const modeBtns = blank ? [] : [h('span', { class: 'lbl' }, 'الطريقة'),
        h('button', { type: 'button', class: 'mini' + (!tm ? ' on' : ''), onclick: () => setPref('highlight', 'mode', 'free') }, 'حر'),
        h('button', { type: 'button', class: 'mini' + (tm ? ' on' : ''), title: 'يمشي على الكلام نفسه مثل تحديد المتصفح', onclick: () => setPref('highlight', 'mode', 'text') }, 'على النص فقط'), sep()];
      add(modeBtns, h('span', { class: 'lbl' }, 'لون التحديد'), colorRow('highlight'), tm ? [] : [sep(), thickRow('highlight'), sep(), toggle('highlight', 'straight', 'خط مستقيم تلقائي')]);
    }
    else if (tool === 'paper') add(paperRow(), narrow ? [] : [sep(), h('span', { class: 'lbl' }, 'اسحب على المكان اللي تبي تغطيه')]);
    else if (tool === 'select' && selItem()?.t === 'paper') add(
      h('button', { type: 'button', class: 'mini on', style: { fontWeight: 700 }, onclick: () => { const { i } = selected, it = selItem(); setTool('text'); writeOnPaper(i, it); } }, 'اكتب فيها'), sep(), paperRow(), sep(),
      h('button', { type: 'button', class: 'mini', html: icon('trash', 16) + 'حذف', onclick: deleteSelected }));
    else if (tool === 'text') {
      const t = prefs.text; const sel = selItem(); const it = sel && sel.t === 'text' ? sel : null;
      const size = it ? it.s : t.size;
      const sizeBtn = h('button', { type: 'button', class: 'mini on', title: 'حجم الخط', html: `<b>${size}</b>` + icon('down', 12) });
      sizeBtn.onclick = e => { e.stopPropagation(); openPop('text', sizeBtn); };
      add(h('span', { class: 'lbl' }, 'لون النص'), colorRow('text'), sep(), h('span', { class: 'lbl' }, 'الحجم'), sizeBtn,
        h('button', { type: 'button', class: 'mini' + ((it ? it.b : t.bold) ? ' on' : ''), 'aria-label': 'عريض', title: 'عريض (Ctrl+B)', style: { fontWeight: 800 }, onclick: () => setPref('text', 'bold', !(it ? it.b : t.bold)) }, 'B'),
        h('button', { type: 'button', class: 'mini' + ((it ? it.it : t.italic) ? ' on' : ''), 'aria-label': 'مائل', title: 'مائل', style: { fontStyle: 'italic' }, onclick: () => setPref('text', 'italic', !(it ? it.it : t.italic)) }, 'I'),
        ...(narrow ? [] : [sep(), h('span', { class: 'lbl' }, 'اضغط أي مكان في الصفحة وابدأ اكتب')]));
    } else if (tool === 'shapes') {
      const k = SHAPES.find(s => s[0] === prefs.shapes.kind) || SHAPES[0];
      const shBtn = h('button', { type: 'button', class: 'mini on', title: 'الشكل', html: icon(k[0]) + k[1] + icon('down', 12) });
      shBtn.onclick = e => { e.stopPropagation(); openPop('shapes', shBtn); };
      add(shBtn, sep(), h('span', { class: 'lbl' }, 'لون الشكل'), colorRow('shapes'), sep(), thickRow('shapes'), sep(), toggle('shapes', 'fill', 'تعبئة بلون فاتح'));
    } else if (tool === 'eraser') {
      const m = prefs.eraser.mode;
      add(h('span', { class: 'lbl' }, 'الممحاة'),
        h('button', { type: 'button', class: 'mini' + (m === 'whole' ? ' on' : ''), onclick: () => setPref('eraser', 'mode', 'whole') }, 'تمسح الشي كامل'),
        h('button', { type: 'button', class: 'mini' + (m === 'part' ? ' on' : ''), onclick: () => setPref('eraser', 'mode', 'part') }, 'تمسح جزء من الخط'));
    } else if (tool === 'smart') {
      if (!narrow) add(h('span', { class: 'lbl' }, 'اسحب مربع على أي جزء من السلايد (كلام أو صورة)، واختر: اشرح لي، أو سوِّ منه بطاقة، أو ترجم'));
    } else if (tool === 'occ') {
      const hideAll = st.occHideAll !== false;
      const cnt = Object.values(data.pages).reduce((n, pg) => n + ((pg.occ || []).length), 0);
      add(narrow ? [] : [h('span', { class: 'lbl' }, 'ارسم مربعات على الأسماء اللي تبي تحفظها، واضغط على مربع عشان تحذفه'), sep()], h('button', { type: 'button', class: 'mini', onclick: autoCover }, 'تغطية تلقائية للكلام (السلايد الظاهر)'),
        h('label', { class: 'tog' }, Object.assign(h('input', { type: 'checkbox', checked: hideAll }), { onchange: e => { st.occHideAll = e.target.checked; persist(); } }), 'أخفِ الكل وأسأل عن واحد'),
        sep(), h('button', { type: 'button', class: 'mini on', style: { fontWeight: 700 }, onclick: saveOcc }, `حفظ كبطاقات (${cnt})`));
    } else if (!narrow) add(h('span', { class: 'lbl' }, 'اضغط على أي شي عشان تحركه، Delete تحذفه، ودبل كليك على النص تعدّله'));
    const si = selItem();
    if (tool === 'select' && si && si.at) strip.append(sep(), h('button', { type: 'button', class: 'mini on', onclick: () => playAt(si.at) }, 'شغّل الصوت من هنا'));
  }

  function openPop(kind, anchor) {
    closePop();
    const p = h('div', { class: 'pop' });
    if (kind === 'text') {
      p.append(h('div', { class: 'lbl', style: { fontSize: '12px', color: 'var(--muted)', padding: '4px 8px' } }, 'حجم الخط'));
      const sel = selItem(); const cur = sel && sel.t === 'text' ? sel.s : prefs.text.size;
      for (const n of SIZES) p.append(h('button', { type: 'button', class: 'size-opt' + (n === cur ? ' on' : ''), onclick: () => { setPref('text', 'size', n); closePop(); } },
        h('span', { style: { fontSize: Math.min(n, 24) + 'px' } }, n <= 14 ? 'صغير' : n <= 18 ? 'عادي' : n <= 28 ? 'كبير' : 'عنوان'), h('span', { class: 'n' }, n)));
      p.append(h('div', { class: 'lock', html: icon('lock', 14) + 'يثبت على هذا الحجم لين تغيّره' }));
    } else if (kind === 'shapes') {
      p.append(h('div', { style: { fontSize: '12px', color: 'var(--muted)', padding: '2px 4px 6px' } }, 'اختر الشكل'));
      const g = h('div', { class: 'shape-grid' });
      for (const [k, l] of SHAPES) g.append(h('button', { type: 'button', class: prefs.shapes.kind === k ? 'on' : '', title: l, 'aria-label': l, html: icon(k, 24), onclick: () => { prefs.shapes.kind = k; persist(); closePop(); drawStrip(); } }));
      p.append(g, h('div', { class: 'hint' }, 'اسحب بالماوس لترسم، و Shift يخليه متساوي'));
    } else if (kind === 'eraser') {
      for (const [m, l, d] of [['whole', 'تمسح الشي كامل', 'ضغطة على الخط أو الشكل أو النص تمسحه'], ['part', 'تمسح جزء من الخط', 'تمسح بس المكان اللي تمر عليه']])
        p.append(h('button', { type: 'button', class: 'size-opt' + (prefs.eraser.mode === m ? ' on' : ''), style: { flexDirection: 'column', alignItems: 'flex-start', padding: '8px 10px', gap: 0 }, onclick: () => { setPref('eraser', 'mode', m); closePop(); } }, h('span', {}, l), h('span', { class: 'n' }, d)));
    } else return;
    toolsWrap.append(p);
    const ar = anchor.getBoundingClientRect(), wr = toolsWrap.getBoundingClientRect();
    let left = ar.right - wr.left - p.offsetWidth;
    left = Math.max(8, Math.min(left, wr.width - p.offsetWidth - 8));
    p.style.left = left + 'px'; p.style.top = (ar.bottom - wr.top + 6) + 'px';
    pop = p;
  }
  function closePop() { if (pop) { pop.remove(); pop = null; } }
  const onDocDown = e => { if (pop && !pop.contains(e.target)) closePop(); };
  document.addEventListener('pointerdown', onDocDown, true);

  function setTool(id) {
    const prevTool = tool;
    if (editing && id !== 'text') endEdit();
    tool = id; st.lastTool = id; persist();
    if (id !== 'select' && !(id === 'text' && selItem()?.t === 'text')) setSelected(null, false);
    closePop(); drawToolbar(); drawStrip();
    for (const b of boards) b.el.dataset.tool = tool;
    if (id === 'occ' || prevTool === 'occ') boards.forEach((_, k) => renderPage(k));
  }
  function kindOf(it) { return it.t === 'pen' ? 'pen' : it.t === 'hl' ? 'highlight' : it.t === 'text' ? 'text' : it.t === 'shape' ? 'shapes' : it.t === 'paper' ? 'paper' : null; }
  function setPref(kind, key, val, live) {
    prefs[kind][key] = val;
    persist();
    // apply to selected / editing item of the same kind
    const it = selItem();
    if (it && kindOf(it) === kind && (key === 'color' || key === 'size' || key === 'bold' || key === 'italic' || key === 'fill' || key === 'style')) {
      const i = selected.i;
      if (!live) pushUndo(i);
      if (key === 'color') it.c = val;
      if (key === 'size') { if (it.t === 'text') it.s = val; else it.w = val; }
      if (key === 'bold') it.b = val;
      if (key === 'italic') it.it = val;
      if (key === 'fill') it.f = val;
      if (key === 'style') it.p = val;
      renderPage(i); scheduleSave();
      if (editing) { const el = boards[i].texts.querySelector(`[data-id="${it.id}"]`); if (el) { editing.el = el; startEdit(i, it, el, true); } }
    }
    if (!live) drawStrip();
  }
  let persistT = null;
  function persist() { clearTimeout(persistT); persistT = setTimeout(() => ctx.saveSettings(), 500); }

  // ---------- pages ----------
  const pagesEl = h('div', { class: 'pages' });
  root.append(pagesEl);
  pagesEl.append(h('div', { class: 'loading' }, 'جاري فتح المحاضرة…'));
  if (blank) {
    const n = Math.max(1, data.pageCount || node.pages || 1);
    for (let i = 0; i < n; i++) sizes.push({ W: 595, H: 842 });
  } else {
    try {
      const bytes = await api.readPdf(node.id);
      if (!bytes) throw new Error('missing');
      doc = await pdfjsLib.getDocument({ data: bytes }).promise;
    } catch (e) {
      pagesEl.innerHTML = '';
      pagesEl.append(h('div', { class: 'loading' }, 'ملف المحاضرة مو موجود على هذا الجهاز للحين. لو أضفته من جهاز ثاني، انتظر المزامنة شوي.'));
      drawToolbar(); drawStrip();
      return { close: async () => { closed = true; document.removeEventListener('pointerdown', onDocDown, true); }, reloadFromDisk: async () => ctx.back() };
    }
    for (let i = 1; i <= doc.numPages; i++) { const pg = await doc.getPage(i); const v = pg.getViewport({ scale: 1 }); sizes.push({ W: v.width, H: v.height }); }
    if (node.pages !== doc.numPages) { node.pages = doc.numPages; ctx.saveSettings(); }
  }
  pagesEl.innerHTML = '';

  // on-slide notes mode: hide the empty writing gutter on the left (unless there's ink in it)
  const cropX = i => {
    if (sideNotes || blank) return 0;
    const { W } = sizes[i]; const G = Math.round(W * 0.42);
    let minX = G;
    for (const it of (data.pages[i]?.items || [])) {
      if (it.pts) for (const p of it.pts) minX = Math.min(minX, p[0] - (it.w || 4));
      else if (it.x != null) minX = Math.min(minX, it.x + Math.min(0, it.gw || 0));
    }
    return Math.max(0, Math.floor(minX) - 16);
  };
  const geo = i => { const { W, H } = sizes[i]; const G = Math.round(W * (blank ? 0.12 : 0.42)), M = 24; return { W, H, G, M, BW: G + W + M, BH: H + 2 * M }; };
  const pageData = i => (data.pages[i] ||= { note: '', items: [] });

  const io = new IntersectionObserver(ents => { for (const en of ents) if (en.isIntersecting) renderPdf(Number(en.target.dataset.i)); }, { root: pagesEl, rootMargin: '900px 0px' });

  function buildPage(i) {
    const g = geo(i);
    const board = h('div', { class: 'board', 'data-i': i, 'data-tool': tool });
    const slide = h('div', { class: 'slide' });
    const canvas = h('canvas');
    if (blank) { slide.classList.add('paper', 'paper-' + (data.paper || 'lined')); slide.append(h('span', { class: 'pno' }, `${i + 1}`)); }
    else slide.append(canvas, h('span', { class: 'pno' }, `${i + 1} / ${sizes.length}`));
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'ink'); svg.setAttribute('viewBox', `0 0 ${g.BW} ${g.BH}`); svg.setAttribute('preserveAspectRatio', 'none');
    const texts = h('div', { class: 'texts' });
    board.append(slide, svg, texts);
    const row = h('div', { class: 'prow' }, board);
    let note = null;
    if (sideNotes) {
      const ta = h('textarea', { dir: 'auto', placeholder: 'اكتب ملاحظتك هنا…', 'aria-label': `ملاحظة سلايد ${i + 1}` });
      ta.value = pageData(i).note || '';
      const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.max(120, ta.scrollHeight) + 'px'; };
      ta.oninput = () => { pageData(i).note = ta.value; grow(); scheduleSave(); };
      note = h('div', { class: 'note' }, h('div', { class: 'h' }, h('span', {}, 'سلايد ' + (i + 1)), h('span', {}, 'ملاحظة')), ta);
      row.append(note);
      requestAnimationFrame(grow);
      note._grow = grow; note._ta = ta;
    }
    if (addRow && addRow.isConnected) pagesEl.insertBefore(row, addRow); else pagesEl.append(row);
    boards.push({ el: board, slide, canvas, svg, texts, note, row, rendered: 0 });
    io.observe(board);
    bindBoard(i);
  }

  let addRow = null;
  for (let i = 0; i < sizes.length; i++) buildPage(i);
  if (blank) {
    addRow = h('button', { class: 'btn ghost add-page', type: 'button', html: icon('plus', 16) + 'صفحة جديدة', onclick: () => {
      sizes.push({ W: 595, H: 842 }); data.pageCount = sizes.length; node.pages = sizes.length; ctx.saveSettings();
      const i = sizes.length - 1; buildPage(i); relayout(); renderPage(i); scheduleSave();
      boards[i].row.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } });
    pagesEl.append(addRow);
    if (!data.pageCount) { data.pageCount = sizes.length; }
  }

  function computeFit() {
    const avail = pagesEl.clientWidth - (narrow ? 16 : 48) - (sideNotes ? 18 + Math.min(460, Math.max(280, pagesEl.clientWidth * 0.28)) : 0);
    const g0 = geo(0);
    fit = Math.max(0.3, avail / (g0.BW - cropX(0)));
  }
  const S = () => fit * zoom;
  function relayout() {
    computeFit();
    const s = S();
    boards.forEach((b, i) => {
      const g = geo(i);
      b.el.style.width = g.BW * s + 'px'; b.el.style.height = g.BH * s + 'px';
      const cx = cropX(i);
      b.el.style.marginLeft = cx ? -cx * s + 'px' : '';
      Object.assign(b.row.style, cx ? { width: (g.BW - cx) * s + 'px', overflow: 'hidden', direction: 'ltr', display: 'block', borderRadius: '14px', flex: 'none' } : { width: '', overflow: '', direction: '', display: '', borderRadius: '', flex: '' });
      Object.assign(b.slide.style, { left: g.G * s + 'px', top: g.M * s + 'px', width: g.W * s + 'px', height: g.H * s + 'px' });
      if (blank) b.slide.style.setProperty('--ls', (28 * s).toFixed(2) + 'px');
      if (b.note) b.note.style.maxHeight = 'none';
      layoutTexts(i);
      if (b.rendered && Math.abs(b.rendered - s) > 0.01) b.stale = true;
    });
    // re-render visible stale pages
    const vr = pagesEl.getBoundingClientRect();
    boards.forEach((b, i) => { const r = b.el.getBoundingClientRect(); if (r.bottom > vr.top - 900 && r.top < vr.bottom + 900) renderPdf(i); });
    zoomLbl.textContent = Math.round(zoom * 100) + '%';
  }
  async function renderPdf(i) {
    if (blank) return;
    const b = boards[i]; const s = S();
    if (b.rendered && !b.stale) return;
    if (renders.has(i)) { try { renders.get(i).cancel(); } catch { } }
    const pg = await doc.getPage(i + 1);
    if (closed) return;
    const dpr = window.devicePixelRatio || 1;
    const vp = pg.getViewport({ scale: s * dpr });
    const c = document.createElement('canvas'); c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
    const task = pg.render({ canvasContext: c.getContext('2d'), viewport: vp });
    renders.set(i, task);
    try { await task.promise; } catch { return; }
    renders.delete(i);
    if (closed) return;
    b.slide.replaceChild(c, b.canvas); b.canvas = c;
    b.rendered = s; b.stale = false;
  }
  function setZoom(z) {
    const old = zoom;
    zoom = Math.min(3, Math.max(0.4, z));
    if (zoom === old) return;
    const ratio = zoom / old, top = pagesEl.scrollTop;
    st.zoom = zoom; persist();
    relayout();
    pagesEl.scrollTop = top * ratio;
  }
  // ---------- reading position ----------
  // {p: page, o: how far into it (0-1, so it survives zoom and screen size), at}. This device keeps its own copy; the one on the lecture node syncs.
  let posReady = false, posT = null, lastPos = null;
  const readPosMap = () => { try { return JSON.parse(localStorage.getItem('daftari.pos') || '{}') || {}; } catch { return {}; } };
  function savePos() {
    clearTimeout(posT); posT = null;
    if (!posReady || closed || !pagesEl.isConnected || !pagesEl.clientHeight) return;
    const top = pagesEl.getBoundingClientRect().top;
    const p = boards.findIndex(b => b.row.getBoundingClientRect().bottom > top + 1);
    if (p < 0) return;
    const r = boards[p].row.getBoundingClientRect();
    const o = Math.round((top - r.top) / r.height * 1e4) / 1e4;
    if (lastPos && lastPos.p === p && lastPos.o === o) return;
    lastPos = { p, o, at: Date.now() };
    try { localStorage.setItem('daftari.pos', JSON.stringify({ ...readPosMap(), [node.id]: lastPos })); } catch { }
  }
  function goToPos({ p, o }) {
    const r = boards[p].row.getBoundingClientRect();
    pagesEl.scrollTop += r.top - pagesEl.getBoundingClientRect().top + o * r.height;
  }
  function restorePos() {
    const here = readPosMap()[node.id], synced = node.pos;
    const pos = (synced?.at || 0) > (here?.at || 0) ? synced : here;
    const jump = ctx.startPage != null && boards[ctx.startPage] ? { p: ctx.startPage, o: 0 } : null;
    const to = jump || (pos && boards[pos.p] ? pos : null);
    if (!to) { posReady = true; return; }
    if (!jump) lastPos = to;
    goToPos(to);
    // the first resize pass can change the page sizes, so settle once more unless the user already moved
    let moved = false;
    const onMove = () => { moved = true; };
    const evs = ['wheel', 'pointerdown', 'keydown'];
    evs.forEach(e => root.addEventListener(e, onMove, { passive: true }));
    setTimeout(() => {
      evs.forEach(e => root.removeEventListener(e, onMove));
      if (closed || !pagesEl.isConnected) return;
      if (!moved) goToPos(to);
      posReady = true; savePos();
    }, 60);
  }
  // ---------- page indicator ----------
  const pageInd = h('div', { class: 'page-ind', 'aria-live': 'polite' });
  root.append(pageInd);
  function visiblePage() {
    const vr = pagesEl.getBoundingClientRect(); let best = 0, bestA = -1;
    boards.forEach((b, k) => { const r = b.el.getBoundingClientRect(); const a = Math.max(0, Math.min(r.bottom, vr.bottom) - Math.max(r.top, vr.top)); if (a > bestA) { bestA = a; best = k; } });
    return best;
  }
  let indT = null;
  pagesEl.addEventListener('scroll', () => {
    if (!boards.length) return;
    posT ||= setTimeout(savePos, 250);
    pageInd.innerHTML = `<span class="ltr">${visiblePage() + 1} / ${boards.length}</span>`;
    pageInd.classList.add('show');
    clearTimeout(indT); indT = setTimeout(() => pageInd.classList.remove('show'), 1400);
  }, { passive: true });

  // ---------- find in lecture ----------
  let findBox = null;
  const normQ = t => String(t || '').toLowerCase().replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/\s+/g, ' ');
  function clearHits() { root.querySelectorAll('.hitmark').forEach(e => e.remove()); }
  async function pageSearchItems(i) {
    const pd = data.pages[i] || {};
    const typed = (pd.items || []).filter(t => t.t === 'text').map(t => ({ x: t.x, y: t.y, w: maxW(i, t), h: t.pid && textEl(i, t) ? textEl(i, t).offsetHeight / S() : t.s * 1.4, str: t.html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' '), board: true }));
    const pdf = blank || !doc ? [] : await pageTextItems(i);
    return { items: [...pdf, ...typed], note: pd.note || '' };
  }
  function openFind() {
    if (findBox) { findBox.querySelector('input').select(); return; }
    const input = h('input', { class: 'field', type: 'text', dir: 'auto', placeholder: 'اكتب كلمة…', 'aria-label': 'كلمة البحث' });
    const info = h('span', { class: 'muted find-info' });
    const list = h('div', { class: 'find-list' });
    const close = () => { findBox?.remove(); findBox = null; clearHits(); };
    findBox = h('div', { class: 'find-box' },
      h('div', { class: 'find-row' }, input, info, h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'إغلاق البحث', html: '<svg class="i" viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg>', onclick: close })),
      list);
    root.append(findBox);
    input.focus();
    let runId = 0, t = null;
    const run = async () => {
      const my = ++runId; const q = normQ(input.value.trim());
      list.innerHTML = ''; clearHits();
      if (q.length < 2) { info.textContent = ''; return; }
      info.textContent = 'أدوّر…';
      let pages = 0, total = 0;
      for (let i = 0; i < boards.length; i++) {
        const { items, note } = await pageSearchItems(i);
        if (my !== runId || !findBox) return;
        const hits = items.filter(it => normQ(it.str).includes(q));
        const noteHit = normQ(note).includes(q);
        if (!hits.length && !noteHit) continue;
        pages++; total += hits.length + (noteHit ? 1 : 0);
        const g = geo(i), s = S();
        for (const it of hits) {
          const x = it.board ? it.x : g.G + it.x, y = it.board ? it.y : g.M + it.y;
          boards[i].el.append(h('div', { class: 'hitmark', style: { left: x * s - 2 + 'px', top: y * s - 1 + 'px', width: it.w * s + 4 + 'px', height: it.h * s + 2 + 'px' } }));
        }
        const src = hits[0] ? hits[0].str : note;
        const k = normQ(src).indexOf(q);
        const snip = src.slice(Math.max(0, k - 30), k + q.length + 40).trim();
        const row = h('button', { class: 'find-item', type: 'button', onclick: () => { boards[i].row.scrollIntoView({ behavior: 'smooth', block: 'start' }); list.querySelectorAll('.on').forEach(e => e.classList.remove('on')); row.classList.add('on'); } },
          h('b', {}, (blank ? 'صفحة ' : 'سلايد ') + (i + 1)), h('span', { dir: 'auto' }, (hits.length ? '' : 'في ملاحظتك: ') + snip));
        list.append(row);
      }
      info.textContent = pages ? `${pages} ${blank ? 'صفحة' : 'سلايد'}` : 'ما لقيتها';
    };
    input.oninput = () => { clearTimeout(t); t = setTimeout(run, 250); };
    input.onkeydown = e => {
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      if (e.key === 'Enter') { e.preventDefault(); const items = [...list.children]; if (!items.length) return; const cur = items.findIndex(x => x.classList.contains('on')); items[(cur + 1) % items.length].click(); }
    };
  }

  const ro = new ResizeObserver(() => {
    const nw = root.clientWidth < 1100;
    if (nw !== narrow) { narrow = nw; root.classList.toggle('narrow', nw); drawStrip(); }
    relayout();
  });
  ro.observe(pagesEl);
  const onWheel = e => { if (e.ctrlKey) { e.preventDefault(); setZoom(zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08)); } };
  pagesEl.addEventListener('wheel', onWheel, { passive: false });

  // ---------- items rendering ----------
  function strokePath(pts, size, smooth, last = true) {
    const out = getStroke(pts, { size: size * 1.6, thinning: 0.35, smoothing: 0.6, streamline: smooth ? 0.55 : 0.25, simulatePressure: true, last });
    if (!out.length) return '';
    const d = out.reduce((acc, [x0, y0], i, arr) => { const [x1, y1] = arr[(i + 1) % arr.length]; acc.push(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2); return acc; }, ['M', ...out[0], 'Q']);
    d.push('Z');
    return d.map(v => typeof v === 'number' ? r1(v) : v).join(' ');
  }
  function polyline(pts) { return pts.map((p, i) => (i ? 'L' : 'M') + r1(p[0]) + ' ' + r1(p[1])).join(' '); }
  function norm(it) { const x = Math.min(it.x, it.x + it.w), y = Math.min(it.y, it.y + it.h); return { x, y, w: Math.abs(it.w), h: Math.abs(it.h) }; }
  function starPts(b) { const cx = b.x + b.w / 2, cy = b.y + b.h / 2, out = []; for (let k = 0; k < 10; k++) { const a = -Math.PI / 2 + k * Math.PI / 5, r = k % 2 ? 0.42 : 1; out.push([cx + Math.cos(a) * b.w / 2 * r, cy + Math.sin(a) * b.h / 2 * r]); } return out; }
  function shapeEl(it) {
    const g = document.createElementNS(NS, 'g');
    const stroke = it.c, sw = it.w, fill = it.f ? it.c : 'none';
    const mk = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); e.setAttribute('stroke', stroke); e.setAttribute('stroke-width', sw); e.setAttribute('stroke-linejoin', 'round'); e.setAttribute('stroke-linecap', 'round'); e.setAttribute('fill', fill); if (it.f) e.setAttribute('fill-opacity', '0.22'); g.append(e); return e; };
    const b = normG(it);
    const poly = pts => mk('polygon', { points: pts.map(p => r1(p[0]) + ',' + r1(p[1])).join(' ') });
    switch (it.kind) {
      case 'rect': mk('rect', { x: b.x, y: b.y, width: b.w, height: b.h, rx: 6 }); break;
      case 'ellipse': mk('ellipse', { cx: b.x + b.w / 2, cy: b.y + b.h / 2, rx: b.w / 2, ry: b.h / 2 }); break;
      case 'star': poly(starPts(b)); break;
      case 'triangle': poly([[b.x + b.w / 2, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]]); break;
      case 'diamond': poly([[b.x + b.w / 2, b.y], [b.x + b.w, b.y + b.h / 2], [b.x + b.w / 2, b.y + b.h], [b.x, b.y + b.h / 2]]); break;
      case 'bubble': mk('path', { d: `M${b.x + 8} ${b.y} H${b.x + b.w - 8} Q${b.x + b.w} ${b.y} ${b.x + b.w} ${b.y + 8} V${b.y + b.h * 0.72 - 8} Q${b.x + b.w} ${b.y + b.h * 0.72} ${b.x + b.w - 8} ${b.y + b.h * 0.72} H${b.x + b.w * 0.32} L${b.x + b.w * 0.14} ${b.y + b.h} L${b.x + b.w * 0.18} ${b.y + b.h * 0.72} H${b.x + 8} Q${b.x} ${b.y + b.h * 0.72} ${b.x} ${b.y + b.h * 0.72 - 8} V${b.y + 8} Q${b.x} ${b.y} ${b.x + 8} ${b.y} Z` }); break;
      case 'line': mk('line', { x1: it.x, y1: it.y, x2: it.x + it.gw, y2: it.y + it.gh }).setAttribute('fill', 'none'); break;
      case 'arrow': {
        const x2 = it.x + it.gw, y2 = it.y + it.gh, a = Math.atan2(it.gh, it.gw), L = Math.max(10, sw * 4);
        mk('line', { x1: it.x, y1: it.y, x2, y2 }).setAttribute('fill', 'none');
        const hd = mk('path', { d: `M${r1(x2 - L * Math.cos(a - 0.45))} ${r1(y2 - L * Math.sin(a - 0.45))} L${r1(x2)} ${r1(y2)} L${r1(x2 - L * Math.cos(a + 0.45))} ${r1(y2 - L * Math.sin(a + 0.45))}` });
        hd.setAttribute('fill', 'none');
        break;
      }
    }
    return g;
  }
  function paperEl(it) {
    const g = document.createElementNS(NS, 'g');
    const mk = (n, a) => { const e = document.createElementNS(NS, n); for (const k in a) e.setAttribute(k, a[k]); g.append(e); };
    const dark = lum(it.c) < .2, x1 = r1(it.x + it.gw), y1 = r1(it.y + it.gh);
    mk('rect', { x: it.x, y: it.y, width: it.gw, height: it.gh, rx: 3, fill: it.c, stroke: dark ? '#4A525B' : '#B9C0C8', 'stroke-width': 1 });
    let d = '';
    if (it.p !== 'white') for (let y = it.y + ROW; y < y1 - 3; y += ROW) d += `M${it.x} ${r1(y)}H${x1}`;
    if (it.p === 'grid') for (let x = it.x + ROW; x < x1 - 3; x += ROW) d += `M${r1(x)} ${it.y}V${y1}`;
    if (d) mk('path', { d, fill: 'none', stroke: dark ? '#FFFFFF' : '#3E6FA8', 'stroke-opacity': dark ? .2 : .28, 'stroke-width': 1 });
    return g;
  }
  function itemEl(it) {
    let e;
    if (it.t === 'pen') { e = document.createElementNS(NS, 'path'); e.setAttribute('d', strokePath(it.pts, it.w, it.sm !== false)); e.setAttribute('fill', it.c); }
    else if (it.t === 'hl') { e = document.createElementNS(NS, 'path'); e.setAttribute('d', polyline(it.pts)); e.setAttribute('fill', 'none'); e.setAttribute('stroke', it.c); e.setAttribute('stroke-width', it.w); e.setAttribute('stroke-linecap', it.pts.length === 2 ? 'butt' : 'round'); e.setAttribute('stroke-linejoin', 'round'); e.setAttribute('stroke-opacity', '0.5'); e.setAttribute('class', 'hl'); }
    else if (it.t === 'shape') e = shapeEl(it);
    else if (it.t === 'paper') e = paperEl(it);
    else if (it.t === 'img') {
      e = document.createElementNS(NS, 'image');
      e.setAttribute('x', it.x); e.setAttribute('y', it.y); e.setAttribute('width', it.gw); e.setAttribute('height', it.gh); e.setAttribute('preserveAspectRatio', 'none');
      const u = imgUrls.get(it.r);
      if (u) e.setAttribute('href', u); else loadImg(it.r);
    }
    if (e) e.dataset.id = it.id;
    return e;
  }
  function bbox(it) {
    if (it.t === 'pen' || it.t === 'hl') { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const [x, y] of it.pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); } const p = it.w / 2 + 2; return { x: x0 - p, y: y0 - p, w: x1 - x0 + 2 * p, h: y1 - y0 + 2 * p }; }
    if (isBox(it)) return { x: it.x - 2, y: it.y - 2, w: it.gw + 4, h: it.gh + 4 };
    if (it.t === 'shape') { const b = normG(it); const p = it.w + 2; return { x: b.x - p, y: b.y - p, w: b.w + 2 * p, h: b.h + 2 * p }; }
    return null;
  }
  function renderPage(i) {
    const b = boards[i]; const pd = pageData(i);
    const svg = b.svg;
    while (svg.firstChild) svg.firstChild.remove();
    for (const it of layers(pd.items).flat()) if (it.t !== 'text') { const e = itemEl(it); if (e) svg.append(e); }
    if (tool === 'occ' && pd.occ?.length) {
      const g0 = geo(i);
      pd.occ.forEach((bx, k) => {
        const r = document.createElementNS(NS, 'rect'); r.setAttribute('class', 'occbox'); r.setAttribute('x', bx.x + g0.G); r.setAttribute('y', bx.y + g0.M); r.setAttribute('width', bx.w); r.setAttribute('height', bx.h); r.setAttribute('rx', 4); svg.append(r);
        const t = document.createElementNS(NS, 'text'); t.setAttribute('class', 'occnum'); t.setAttribute('x', bx.x + g0.G + bx.w / 2); t.setAttribute('y', bx.y + g0.M + bx.h / 2); t.textContent = k + 1; svg.append(t);
      });
    }
    if (selected && selected.i === i) {
      const it = pd.items.find(x => x.id === selected.id);
      const bb = it && bbox(it);
      if (it && isBox(it)) for (const [k, hx, hy] of imgHandles(it)) {
        const corner = k.length === 2, z = Math.max(.5, S());
        const hd = document.createElementNS(NS, corner ? 'circle' : 'rect');
        hd.setAttribute('class', 'imghandle ' + k);
        if (corner) { hd.setAttribute('cx', hx); hd.setAttribute('cy', hy); hd.setAttribute('r', 6.5 / z); }
        else { const w = (k === 'n' || k === 's' ? 18 : 7) / z, hh = (k === 'n' || k === 's' ? 7 : 18) / z; hd.setAttribute('x', hx - w / 2); hd.setAttribute('y', hy - hh / 2); hd.setAttribute('width', w); hd.setAttribute('height', hh); hd.setAttribute('rx', 3.5 / z); }
        svg.append(hd);
      }
      if (bb) { const r = document.createElementNS(NS, 'rect'); r.setAttribute('class', 'selbox'); r.setAttribute('x', bb.x); r.setAttribute('y', bb.y); r.setAttribute('width', bb.w); r.setAttribute('height', bb.h); r.setAttribute('rx', 4); svg.append(r); }
    }
    renderTexts(i);
  }
  function renderTexts(i) {
    const b = boards[i]; const pd = pageData(i);
    const keep = editing && editing.i === i ? editing.item.id : null;
    for (const el of [...b.texts.children]) if (el.dataset.id !== keep) el.remove();
    for (const it of pd.items) {
      if (it.t !== 'text' || it.id === keep) continue;
      const el = h('div', { class: 'tbox' + (selected && selected.id === it.id ? ' sel' : ''), 'data-id': it.id, dir: 'auto' });
      el.innerHTML = it.html;
      bindText(i, el);
      b.texts.append(el);
    }
    layoutTexts(i);
  }
  // text that starts in the free margin wraps before the slide; text on the slide wraps at its edge
  function maxW(i, it) { const pp = paperOf(i, it); if (pp) return pp.gw; const g = geo(i); return it.x < g.G - 20 ? Math.max(120, g.G - it.x - 10) : Math.max(120, g.G + g.W - it.x - 6); }
  // ---------- paper stickers ----------
  // Typing on a paper is one text item tied to it by pid: it fills the paper's width, sits on its lines and moves with it
  const paperOf = (i, it) => it.pid ? pageData(i).items.find(x => x.id === it.pid) || null : null;
  const paperText = (i, pp) => pageData(i).items.find(x => x.pid === pp.id) || null;
  const lineH = it => Math.ceil(it.s * 1.15 / ROW) * ROW;
  const textEl = (i, it) => boards[i].texts.querySelector(`[data-id="${it.id}"]`);
  const inBox = (p, b) => p[0] >= b.x && p[0] <= b.x + b.gw && p[1] >= b.y && p[1] <= b.y + b.gh;
  const paperAt = (i, p) => pageData(i).items.filter(x => x.t === 'paper' && inBox(p, x)).pop() || null;
  const papersOver = (i, it) => { const its = pageData(i).items; return its.slice(its.indexOf(it) + 1).filter(x => x.t === 'paper'); };
  // the item itself, plus what was put on it when it is a paper
  function withContents(i, it) {
    if (it.t !== 'paper') return [it];
    const its = pageData(i).items, at = its.indexOf(it);
    return its.filter((x, k) => {
      if (x === it || x.pid === it.id) return true;
      if (k < at || x.pid) return x.pid && its.some((pp, n) => n > at && pp.id === x.pid && inBox([pp.x + pp.gw / 2, pp.y + pp.gh / 2], it));
      const bb = bbox(x), el = !bb && textEl(i, x), s = S();
      return inBox(bb ? [bb.x + bb.w / 2, bb.y + bb.h / 2] : [x.x + (el ? el.offsetWidth / s / 2 : 4), x.y + (el ? el.offsetHeight / s / 2 : 4)], it);
    });
  }
  function deleteSelected() {
    const it = selItem(); if (!it) return;
    const i = selected.i, gone = withContents(i, it);
    pushUndo(i);
    pageData(i).items = pageData(i).items.filter(x => !gone.includes(x));
    selected = null; renderPage(i); scheduleSave(); drawStrip();
  }
  // makes the paper taller when what's typed on it needs more lines
  function fitPaper(i, pp) {
    const t = paperText(i, pp), el = t && textEl(i, t); if (!el) return;
    const need = el.offsetHeight / S() - 3;
    if (need > pp.gh) { pp.gh = Math.ceil(need / ROW) * ROW; renderPage(i); }
  }
  function drawPaper(i, e, p0) {
    e.preventDefault();
    const it = stamp({ t: 'paper', id: uid(), p: prefs.paper.style, c: prefs.paper.color, x: p0[0], y: p0[1], gw: 0, gh: 0 });
    let live = null;
    capture(e, ev => {
      const q = boardPt(i, ev);
      Object.assign(it, { x: Math.min(p0[0], q[0]), y: Math.min(p0[1], q[1]), gw: r1(Math.abs(q[0] - p0[0])), gh: r1(Math.abs(q[1] - p0[1])) });
      if (live) live.remove(); live = paperEl(it); boards[i].svg.append(live);
    }, () => {
      if (live) live.remove();
      if (it.gw < 12 && it.gh < 12) { it.gw = 280; it.gh = ROW * 6; } // just a click
      it.gw = Math.max(40, it.gw); it.gh = Math.max(ROW, it.gh);
      pushUndo(i);
      pageData(i).items.push(it);
      setTool('select'); setSelected({ i, id: it.id });
      renderPage(i); scheduleSave();
    });
  }
  // p is where the person clicked; without it, writing continues at the end
  function writeOnPaper(i, pp, p) {
    if (editing) endEdit();
    const before = JSON.stringify(pageData(i).items);
    let t = paperText(i, pp);
    const fresh = !t;
    if (fresh) {
      const pr = prefs.text;
      const c = contrast(pr.color, pp.c) >= 3 ? pr.color : lum(pp.c) > .2 ? '#1B1B1B' : '#FFFFFF';
      t = stamp({ t: 'text', id: uid(), pid: pp.id, x: pp.x, y: pp.y, s: pr.size, c, b: !!pr.bold, it: !!pr.italic, html: '' });
      pageData(i).items.push(t);
    }
    renderPage(i);
    const el = textEl(i, t);
    startEdit(i, t, el);
    editing.before = before;
    const lh = lineH(t), used = fresh ? 0 : Math.round(el.offsetHeight / S() / lh);
    const row = p ? Math.max(0, Math.min(Math.floor((p[1] - pp.y) / lh), Math.floor(pp.gh / lh) - 1)) : fresh ? 0 : -1;
    const r = document.createRange();
    if (row >= used) {
      for (let k = used; k <= row; k++) el.append(h('div', {}, document.createElement('br')));
      r.setStart(el.lastChild, 0);
    } else if (p) {
      const br = boards[i].el.getBoundingClientRect(), s = S();
      const at = document.caretRangeFromPoint?.(br.left + p[0] * s, br.top + p[1] * s);
      if (!at || !el.contains(at.startContainer)) return;
      r.setStart(at.startContainer, at.startOffset);
    } else return;
    r.collapse(true);
    const sl = getSelection(); sl.removeAllRanges(); sl.addRange(r);
  }
  // Typed text is drawn above the ink, so the part of an older text that lies under a paper is cut out here
  function clipUnder(i, it, el) {
    const over = papersOver(i, it);
    if (!over.length) { el.style.clipPath = ''; return; }
    const s = S(), w = el.offsetWidth, hh = el.offsetHeight;
    let parts = [[0, 0, w, hh]];
    for (const pp of over) {
      const [a, b, c, d] = [(pp.x - it.x) * s, (pp.y - it.y) * s, (pp.x + pp.gw - it.x) * s, (pp.y + pp.gh - it.y) * s];
      parts = parts.flatMap(([x0, y0, x1, y1]) => {
        if (a >= x1 || c <= x0 || b >= y1 || d <= y0) return [[x0, y0, x1, y1]];
        const m0 = Math.max(y0, b), m1 = Math.min(y1, d);
        return [[x0, y0, x1, m0], [x0, m1, x1, y1], [x0, m0, a, m1], [c, m0, x1, m1]].filter(([p, q, u, v]) => u - p > .5 && v - q > .5);
      });
    }
    el.style.clipPath = parts.length ? `path("${parts.map(([x0, y0, x1, y1]) => `M${r1(x0)} ${r1(y0)}H${r1(x1)}V${r1(y1)}H${r1(x0)}Z`).join('')}")` : 'inset(100%)';
  }
  function layoutTexts(i) {
    const b = boards[i]; const s = S(); const pd = pageData(i);
    for (const el of b.texts.children) {
      const it = pd.items.find(x => x.id === el.dataset.id); if (!it) continue;
      Object.assign(el.style, { left: it.x * s + 'px', top: it.y * s + 'px', fontSize: it.s * s + 'px', color: it.c, fontWeight: it.b ? '700' : '400', fontStyle: it.it ? 'italic' : 'normal', maxWidth: maxW(i, it) * s + 'px' });
      const pp = paperOf(i, it);
      el.classList.toggle('onpaper', !!pp);
      // nudged down inside each row so the letters rest near the line
      Object.assign(el.style, pp ? { width: pp.gw * s + 'px', lineHeight: lineH(it) * s + 'px', paddingTop: (lineH(it) - it.s * 1.2) / 2 * s + 'px' } : { width: '', lineHeight: '', paddingTop: '' });
      if (!(editing && editing.el === el)) clipUnder(i, it, el);
    }
  }
  const selItem = () => { if (!selected) return null; return pageData(selected.i).items.find(x => x.id === selected.id) || null; };
  function setSelected(sel, redraw = true) {
    const prev = selected; selected = sel;
    if (redraw) { if (prev) renderPage(prev.i); if (sel && (!prev || prev.i !== sel.i)) renderPage(sel.i); }
    else if (prev) renderPage(prev.i);
    drawStrip();
  }

  // ---------- undo / save ----------
  function pushUndo(i) { undo.push({ i, items: JSON.stringify(pageData(i).items) }); if (undo.length > 150) undo.shift(); redo = []; }
  function swap(from, to) {
    const e = from.pop(); if (!e) return;
    if (editing) endEdit(true);
    to.push({ i: e.i, items: JSON.stringify(pageData(e.i).items) });
    pageData(e.i).items = JSON.parse(e.items);
    selected = null; renderPage(e.i); scheduleSave(); drawStrip();
    boards[e.i].el.scrollIntoView({ block: 'nearest' });
  }
  const doUndo = () => swap(undo, redo);
  const doRedo = () => swap(redo, undo);
  function scheduleSave() {
    saved.lastChild.textContent = 'جاري الحفظ…'; saved.firstChild.style.background = '#E8C46A';
    clearTimeout(saveT); saveT = setTimeout(flush, 300);
  }
  async function flush() {
    clearTimeout(saveT); saveT = null;
    if (editing) syncEditing();
    saving = true;
    await api.saveLecture(node.id, data);
    saving = false;
    try { localStorage.removeItem(BK); } catch { }
    saved.lastChild.textContent = 'محفوظ'; saved.firstChild.style.background = '#3FBF7F';
  }

  // ---------- text editing ----------
  function syncEditing() { if (!editing) return; editing.item.html = cleanHtml(editing.el.innerHTML); }
  function cleanHtml(s) { return String(s).replace(/<(?!\/?(div|br|b|i|span)\b)[^>]*>/gi, '').replace(/\s(on\w+|style|class)="[^"]*"/gi, ''); }
  function startEdit(i, item, el, keepUndo) {
    if (editing && editing.item.id !== item.id) endEdit();
    if (!keepUndo || !editing) editing = { i, item, el, before: JSON.stringify(pageData(i).items) };
    else editing.el = el;
    selected = { i, id: item.id };
    el.contentEditable = 'true'; el.classList.add('editing'); el.classList.remove('sel');
    el.focus();
    const r = document.createRange(); r.selectNodeContents(el); r.collapse(false);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    drawStrip();
  }
  function endEdit(silent) {
    if (!editing) return;
    const { i, item, el, before } = editing;
    editing = null;
    item.html = cleanHtml(el.innerHTML);
    el.contentEditable = 'false'; el.classList.remove('editing');
    const pd = pageData(i);
    if (item.pid) item.html = item.html.replace(/(<div>(<br>|\s)*<\/div>)+$/i, '');
    if (!el.textContent.trim()) pd.items = pd.items.filter(x => x.id !== item.id);
    if (!silent && JSON.stringify(pd.items) !== before) { undo.push({ i, items: before }); redo = []; scheduleSave(); }
    if (selected && selected.id === item.id && !pd.items.includes(item)) selected = null;
    renderPage(i);
  }
  function bindText(i, el) {
    el.addEventListener('pointerdown', e => {
      const pd = pageData(i); const it = pd.items.find(x => x.id === el.dataset.id); if (!it) return;
      const pp = paperOf(i, it);
      if (tool === 'text' && pp) { e.stopPropagation(); if (!(editing && editing.item.id === it.id)) { e.preventDefault(); writeOnPaper(i, pp, boardPt(i, e)); } }
      else if (tool === 'text') { e.stopPropagation(); if (!(editing && editing.item.id === it.id)) { e.preventDefault(); startEdit(i, it, el); } }
      else if (tool === 'select') { e.stopPropagation(); e.preventDefault(); if (editing) endEdit(); if (grabHandle(i, e)) return; const m = pp || it; setSelected({ i, id: m.id }); dragMove(i, m, e); }
    });
    el.addEventListener('dblclick', () => { const it = pageData(i).items.find(x => x.id === el.dataset.id); if (it && !paperOf(i, it)) { setTool('text'); const fresh = boards[i].texts.querySelector(`[data-id="${it.id}"]`); startEdit(i, it, fresh || el); } });
    el.addEventListener('input', () => { if (editing && editing.el === el) { syncEditing(); const pp = paperOf(i, editing.item); if (pp) fitPaper(i, pp); scheduleSave(); } });
    el.addEventListener('blur', () => { if (editing && editing.el === el) setTimeout(() => { if (editing && editing.el === el && document.activeElement !== el) endEdit(); }, 0); });
    el.addEventListener('paste', e => { e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain')); });
    el.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); el.blur(); } if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') { e.preventDefault(); setPref('text', 'bold', !editing?.item.b); } });
  }

  function newText(i, p) {
    const pp = paperAt(i, p);
    if (pp) return writeOnPaper(i, pp, p);
    const t = prefs.text;
    const it = stamp({ t: 'text', id: uid(), x: p[0], y: r1(p[1] - t.size * 0.75), s: t.size, c: t.color, b: !!t.bold, it: !!t.italic, html: '' });
    pageData(i).items.push(it);
    const tb = h('div', { class: 'tbox', 'data-id': it.id, dir: 'auto' });
    bindText(i, tb); boards[i].texts.append(tb); layoutTexts(i);
    editing = null;
    startEdit(i, it, tb);
    editing.before = JSON.stringify(pageData(i).items.filter(x => x.id !== it.id));
  }
  // Shortcut: start typing right where the mouse is, without a click. Off the page it only picks the text tool.
  let mouseAt = null;
  root.addEventListener('pointermove', e => { mouseAt = [e.clientX, e.clientY]; }, { passive: true });
  function writeAtMouse() {
    setTool('text');
    const under = mouseAt && document.elementFromPoint(...mouseAt);
    const i = under ? boards.findIndex(b => b.el.contains(under)) : -1;
    if (i < 0) return;
    const tb = under.closest('.tbox');
    const old = tb && pageData(i).items.find(x => x.id === tb.dataset.id);
    if (old && !old.pid) return startEdit(i, old, tb);
    const r = boards[i].el.getBoundingClientRect(), s = S();
    const p = [r1((mouseAt[0] - r.left) / s), r1((mouseAt[1] - r.top) / s)];
    lastPt = { i, p };
    newText(i, p);
  }

  // ---------- pointer interaction ----------
  function bindBoard(i) {
    const b = boards[i];
    const el = b.el;
    const pt = e => { const r = el.getBoundingClientRect(); const s = S(); return [r1((e.clientX - r.left) / s), r1((e.clientY - r.top) / s)]; };
    el.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      if (e.target.closest('.tbox')) return;
      closePop();
      const p = pt(e);
      lastPt = { i, p };
      if (tool === 'text') {
        e.preventDefault();
        if (editing) { endEdit(); }
        newText(i, p);
        return;
      }
      if (editing) endEdit();
      if (tool === 'highlight' && prefs.highlight.mode === 'text' && !blank && !(textItems.has(i) && !textItems.get(i).length) && !paperAt(i, p)) return drawTextHl(i, e, p);
      if (tool === 'pen' || tool === 'highlight') return drawStroke(i, e, p);
      if (tool === 'shapes') return drawShape(i, e, p);
      if (tool === 'paper') return drawPaper(i, e, p);
      if (tool === 'eraser') return erase(i, e, p);
      if (tool === 'smart') return dragRect(i, e, p, r => smartMenu(i, r));
      if (tool === 'occ') {
        const g0 = geo(i); const pd = pageData(i);
        const hitBox = (pd.occ || []).find(b => p[0] - g0.G >= b.x && p[0] - g0.G <= b.x + b.w && p[1] - g0.M >= b.y && p[1] - g0.M <= b.y + b.h);
        if (hitBox) { pd.occ = pd.occ.filter(b => b !== hitBox); renderPage(i); scheduleSave(); drawStrip(); return; }
        return dragRect(i, e, p, r => { if (r.w < 6 || r.h < 4) return; (pd.occ ||= []).push({ id: uid(), x: r1(r.x - g0.G), y: r1(r.y - g0.M), w: r1(r.w), h: r1(r.h) }); renderPage(i); scheduleSave(); drawStrip(); });
      }
      if (tool === 'select') {
        if (grabHandle(i, e)) return;
        const hit = hitTest(i, p);
        if (hit) { setSelected({ i, id: hit.id }); dragMove(i, hit, e); }
        else setSelected(null);
      }
    });
    el.addEventListener('contextmenu', e => { e.preventDefault(); });
  }
  // Two taps on a paper: write there. Done by hand because the page redraws between the taps and touch screens don't send dblclick here.
  let tap = null;
  function tapPaper(i, pp, p) {
    const now = Date.now();
    const twice = tap && tap.id === pp.id && now - tap.at < 450 && Math.hypot(p[0] - tap.p[0], p[1] - tap.p[1]) < 12;
    tap = twice ? null : { id: pp.id, at: now, p };
    if (twice) { setTool('text'); writeOnPaper(i, pp, p); }
  }
  function grabHandle(i, e) {
    const si = selItem(); if (!si || !isBox(si) || selected.i !== i) return false;
    const p = boardPt(i, e);
    const hk = imgHandles(si).find(([, hx, hy]) => Math.hypot(p[0] - hx, p[1] - hy) < 12 / Math.max(.5, S()));
    if (hk) resizeImg(i, si, e, hk[0]);
    return !!hk;
  }
  function capture(e, move, up) {
    const tgt = e.currentTarget || e.target;
    try { tgt.setPointerCapture(e.pointerId); } catch { }
    const mv = ev => move(ev);
    const fin = ev => { tgt.removeEventListener('pointermove', mv); tgt.removeEventListener('pointerup', fin); tgt.removeEventListener('pointercancel', fin); up(ev); };
    tgt.addEventListener('pointermove', mv); tgt.addEventListener('pointerup', fin); tgt.addEventListener('pointercancel', fin);
  }
  function boardPt(i, ev) { const r = boards[i].el.getBoundingClientRect(); const s = S(); return [r1((ev.clientX - r.left) / s), r1((ev.clientY - r.top) / s)]; }

  function drawStroke(i, e, p0) {
    e.preventDefault();
    const hl = tool === 'highlight';
    const pr = hl ? prefs.highlight : prefs.pen;
    const pts = [p0];
    const tmp = document.createElementNS(NS, 'path');
    if (hl) { tmp.setAttribute('fill', 'none'); tmp.setAttribute('stroke', pr.color); tmp.setAttribute('stroke-width', pr.size); tmp.setAttribute('stroke-linecap', 'round'); tmp.setAttribute('stroke-linejoin', 'round'); tmp.setAttribute('stroke-opacity', '0.5'); tmp.setAttribute('class', 'hl'); }
    else tmp.setAttribute('fill', pr.color);
    boards[i].svg.append(tmp);
    let raf = 0;
    const paint = () => { raf = 0; tmp.setAttribute('d', hl ? polyline(pts) : strokePath(pts, pr.size, pr.smooth, false)); };
    capture(e, ev => {
      const evs = ev.getCoalescedEvents ? ev.getCoalescedEvents() : [ev];
      for (const c of (evs.length ? evs : [ev])) { const q = boardPt(i, c); const l = pts[pts.length - 1]; if (Math.hypot(q[0] - l[0], q[1] - l[1]) >= 0.6) pts.push(q); }
      if (!raf) raf = requestAnimationFrame(paint);
    }, () => {
      cancelAnimationFrame(raf); tmp.remove();
      let fin = pts;
      if (hl && pr.straight && pts.length > 1) {
        const a = pts[0], z = pts[pts.length - 1];
        const dx = z[0] - a[0], dy = z[1] - a[1];
        if (Math.abs(dy) < Math.abs(dx) * 0.35) { const y = r1(pts.reduce((s, q) => s + q[1], 0) / pts.length); fin = [[a[0], y], [z[0], y]]; }
        else fin = [a, z];
      }
      if (fin.length === 1) fin = [fin[0], [fin[0][0] + 0.1, fin[0][1] + 0.1]];
      pushUndo(i);
      pageData(i).items.push(stamp(hl ? { t: 'hl', id: uid(), pts: fin, c: pr.color, w: pr.size } : { t: 'pen', id: uid(), pts: fin, c: pr.color, w: pr.size, sm: !!pr.smooth }));
      renderPage(i); scheduleSave();
    });
  }
  // highlighter that snaps to the PDF text, like selecting text in a browser
  function textLines(items) {
    const ls = [];
    for (const t of [...items].sort((a, b) => (a.y + a.h / 2) - (b.y + b.h / 2))) {
      const cy = t.y + t.h / 2;
      const l = ls.find(l => Math.abs(l.cy - cy) < Math.min(l.h, t.h) * 0.5);
      if (l) { l.items.push(t); l.y0 = Math.min(l.y0, t.y); l.y1 = Math.max(l.y1, t.y + t.h); l.cy = (l.y0 + l.y1) / 2; l.h = l.y1 - l.y0; }
      else ls.push({ items: [t], y0: t.y, y1: t.y + t.h, cy, h: t.h });
    }
    for (const l of ls) {
      l.items.sort((a, b) => a.x - b.x);
      l.x0 = Math.min(...l.items.map(t => t.x)); l.x1 = Math.max(...l.items.map(t => t.x + t.w));
      l.rtl = /[\u0600-\u06FF]/.test(l.items.map(t => t.str).join(''));
    }
    return ls.sort((a, b) => a.cy - b.cy);
  }
  function snapX(l, x) {
    // snap to the nearest character boundary inside the line
    let best = x < l.x0 ? l.x0 : l.x1, bd = 1e9;
    for (const t of l.items) {
      const n = Math.max(1, t.str.length), cw = t.w / n;
      for (let k = 0; k <= n; k++) { const bx = t.x + k * cw, d = Math.abs(bx - x); if (d < bd) { bd = d; best = bx; } }
    }
    return Math.min(l.x1, Math.max(l.x0, best));
  }
  function lineAt(ls, y) {
    let best = 0, bd = 1e9;
    ls.forEach((l, k) => { const d = y < l.y0 ? l.y0 - y : y > l.y1 ? y - l.y1 : 0; if (d < bd) { bd = d; best = k; } });
    return best;
  }
  function drawTextHl(i, e, p0) {
    e.preventDefault();
    const pr = prefs.highlight, g = geo(i);
    const grp = document.createElementNS(NS, 'g');
    boards[i].svg.append(grp);
    let ls = null, cur = p0, segs = [];
    const compute = () => {
      if (!ls || !ls.length) { segs = []; return; }
      const a = [p0[0] - g.G, p0[1] - g.M], b = [cur[0] - g.G, cur[1] - g.M];
      let la = lineAt(ls, a[1]), lb = lineAt(ls, b[1]);
      let A = a, B = b;
      if (lb < la || (lb === la && (ls[la].rtl ? b[0] > a[0] : b[0] < a[0]))) { [la, lb] = [lb, la]; [A, B] = [B, A]; }
      segs = [];
      for (let k = la; k <= lb; k++) {
        const l = ls[k];
        // reading start/end of this line depend on direction
        const start = l.rtl ? l.x1 : l.x0, end = l.rtl ? l.x0 : l.x1;
        const s0 = k === la ? snapX(l, A[0]) : start, s1 = k === lb ? snapX(l, B[0]) : end;
        const x0 = Math.min(s0, s1), x1 = Math.max(s0, s1);
        if (x1 - x0 > 0.5) segs.push({ x0: x0 + g.G, x1: x1 + g.G, y: l.cy + g.M, h: l.h });
      }
    };
    const paint = () => {
      grp.innerHTML = '';
      for (const sg of segs) { const r = document.createElementNS(NS, 'rect'); r.setAttribute('x', sg.x0); r.setAttribute('y', sg.y - sg.h / 2); r.setAttribute('width', sg.x1 - sg.x0); r.setAttribute('height', sg.h); r.setAttribute('fill', pr.color); r.setAttribute('fill-opacity', '0.5'); r.setAttribute('class', 'hl'); grp.append(r); }
    };
    pageTextItems(i).then(items => { ls = textLines(items); if (!ls.length) toastL('ما فيه كلام قابل للتحديد في هذا السلايد، استخدم الطريقة الحرة'); compute(); paint(); });
    capture(e, ev => { cur = boardPt(i, ev); compute(); paint(); }, () => {
      grp.remove();
      if (!segs.length) return;
      pushUndo(i);
      for (const sg of segs) pageData(i).items.push(stamp({ t: 'hl', id: uid(), pts: [[r1(sg.x0), r1(sg.y)], [r1(sg.x1), r1(sg.y)]], c: pr.color, w: r1(sg.h) }));
      renderPage(i); scheduleSave();
    });
  }
  function drawShape(i, e, p0) {
    e.preventDefault();
    const pr = prefs.shapes;
    // shapes keep geometry in gw/gh; w is the stroke width
    const it = { t: 'shape', id: uid(), kind: pr.kind, x: p0[0], y: p0[1], c: pr.color, f: !!pr.fill };
    const sw = pr.size;
    let live = null, gw = 0, gh = 0;
    const paint = () => { if (live) live.remove(); live = shapeEl({ ...it, w: sw, gw, gh }); boards[i].svg.append(live); };
    capture(e, ev => {
      const q = boardPt(i, ev);
      gw = q[0] - p0[0]; gh = q[1] - p0[1];
      if (ev.shiftKey) {
        if (it.kind === 'line' || it.kind === 'arrow') { const a = Math.round(Math.atan2(gh, gw) / (Math.PI / 4)) * Math.PI / 4, L = Math.hypot(gw, gh); gw = Math.cos(a) * L; gh = Math.sin(a) * L; }
        else { const m = Math.max(Math.abs(gw), Math.abs(gh)); gw = Math.sign(gw || 1) * m; gh = Math.sign(gh || 1) * m; }
      }
      paint();
    }, () => {
      if (live) live.remove();
      if (Math.abs(gw) < 4 && Math.abs(gh) < 4) { if (it.kind === 'line' || it.kind === 'arrow') { gw = 90; gh = 0; } else { gw = 80; gh = 80; } }
      pushUndo(i);
      pageData(i).items.push(stamp({ t: 'shape', id: it.id, kind: it.kind, x: r1(it.x), y: r1(it.y), gw: r1(gw), gh: r1(gh), c: it.c, w: sw, f: it.f }));
      renderPage(i); scheduleSave();
    });
  }

  function dist2seg(p, a, b) { const dx = b[0] - a[0], dy = b[1] - a[1]; const L = dx * dx + dy * dy; let t = L ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L : 0; t = Math.max(0, Math.min(1, t)); return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy); }
  function hitItem(p, it, tol) {
    if (it.t === 'pen' || it.t === 'hl') { const r = it.w / 2 + tol; for (let k = 0; k < it.pts.length; k++) { const a = it.pts[k], b = it.pts[k + 1] || a; if (dist2seg(p, a, b) <= r) return true; } return false; }
    if (isBox(it)) return p[0] >= it.x - tol && p[0] <= it.x + it.gw + tol && p[1] >= it.y - tol && p[1] <= it.y + it.gh + tol;
    if (it.t === 'shape') {
      if (it.kind === 'line' || it.kind === 'arrow') return dist2seg(p, [it.x, it.y], [it.x + it.gw, it.y + it.gh]) <= it.w / 2 + tol;
      const b = normG(it); return p[0] >= b.x - tol && p[0] <= b.x + b.w + tol && p[1] >= b.y - tol && p[1] <= b.y + b.h + tol;
    }
    if (it.t === 'text') {
      const el = boards[currentHitPage].texts.querySelector(`[data-id="${it.id}"]`); if (!el) return false;
      const s = S(); const w = el.offsetWidth / s, hh = el.offsetHeight / s;
      return p[0] >= it.x - tol && p[0] <= it.x + w + tol && p[1] >= it.y - tol && p[1] <= it.y + hh + tol;
    }
    return false;
  }
  let currentHitPage = 0;
  function hitTest(i, p, tol = 4, skip) {
    currentHitPage = i;
    const tt = tol / Math.max(.5, S()) * 1.2;
    return layers(pageData(i).items).flat().reverse().find(it => !(skip && skip(it)) && hitItem(p, it, tt)) || null;
  }
  function normG(it) { return norm({ x: it.x, y: it.y, w: it.gw, h: it.gh }); }

  function erase(i, e, p0) {
    e.preventDefault();
    const part = prefs.eraser.mode === 'part';
    const R = 10;
    let changed = false;
    const ring = h('div', { class: 'eraser-ring' });
    if (part) { boards[i].el.append(ring); }
    const before = JSON.stringify(pageData(i).items);
    const at = p => {
      if (part) { const s = S(); Object.assign(ring.style, { left: p[0] * s + 'px', top: p[1] * s + 'px', width: R * 2 * s + 'px', height: R * 2 * s + 'px' }); }
      const pd = pageData(i);
      if (!part) {
        // papers and what's typed on them stay put, so erasing a line on a paper can't take the whole sheet
        const hit = hitTest(i, p, 6, t => paperOf(i, t));
        if (hit && hit.t !== 'paper') { pd.items = pd.items.filter(x => x !== hit); changed = true; renderPage(i); }
        return;
      }
      let any = false;
      const out = [];
      for (const it of pd.items) {
        if (it.t !== 'pen' && it.t !== 'hl') { if (hitItem(p, it, R * 0.6) && it.t === 'shape') { any = true; continue; } out.push(it); continue; }
        if (it.t === 'hl' && it.pts.length === 2) {
          // straight highlight: densify so it can be split
          const [a, b] = it.pts; const n = Math.max(2, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 3));
          it.pts = Array.from({ length: n + 1 }, (_, k) => [r1(a[0] + (b[0] - a[0]) * k / n), r1(a[1] + (b[1] - a[1]) * k / n)]);
        }
        const segs = []; let cur = [];
        for (const q of it.pts) { if (Math.hypot(q[0] - p[0], q[1] - p[1]) <= R + it.w / 2) { if (cur.length) segs.push(cur); cur = []; any = true; } else cur.push(q); }
        if (cur.length) segs.push(cur);
        if (segs.length === 1 && segs[0].length === it.pts.length) { out.push(it); continue; }
        for (const sgm of segs) if (sgm.length >= 2) out.push({ ...it, id: uid(), pts: sgm });
      }
      if (any) { pd.items = out; changed = true; renderPage(i); }
    };
    at(p0);
    capture(e, ev => at(boardPt(i, ev)), () => {
      ring.remove();
      if (changed) { undo.push({ i, items: before }); redo = []; scheduleSave(); }
    });
  }
  // ---------- images ----------
  const imgUrls = new Map(), imgLoading = new Set();
  let lastPt = null;
  async function loadImg(rel) {
    if (imgLoading.has(rel)) return; imgLoading.add(rel);
    const bytes = await api.loadBlob(rel);
    if (!bytes) { imgLoading.delete(rel); return; }
    imgUrls.set(rel, URL.createObjectURL(new Blob([bytes], { type: rel.endsWith('.png') ? 'image/png' : 'image/jpeg' })));
    boards.forEach((b, k) => { if ((data.pages[k]?.items || []).some(t => t.r === rel)) renderPage(k); });
  }
  async function insertImage(file, at) {
    if (!file || !/^image\//.test(file.type)) return;
    try {
      const bmp = await createImageBitmap(file);
      const mx = 1600, sc = Math.min(1, mx / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas'); c.width = Math.round(bmp.width * sc); c.height = Math.round(bmp.height * sc);
      const cx = c.getContext('2d');
      const png = file.type === 'image/png' && file.size < 700000;
      if (!png) { cx.fillStyle = '#fff'; cx.fillRect(0, 0, c.width, c.height); }
      cx.drawImage(bmp, 0, 0, c.width, c.height);
      const blob = await new Promise(r => c.toBlob(r, png ? 'image/png' : 'image/jpeg', 0.86));
      const id = uid(), rel = `images/${node.id}-${id}.${png ? 'png' : 'jpg'}`;
      await api.saveBlob(rel, new Uint8Array(await blob.arrayBuffer()));
      imgUrls.set(rel, URL.createObjectURL(blob));
      const i = at ? at.i : visiblePage(), g = geo(i);
      const gw = r1(Math.min(g.W * 0.5, bmp.width / 2)), gh = r1(gw * bmp.height / bmp.width);
      let x = at ? at.p[0] : g.G + (g.W - gw) / 2, y = at ? at.p[1] : g.M + (g.H - gh) / 2;
      x = r1(Math.max(0, Math.min(g.BW - gw, x))); y = r1(Math.max(0, Math.min(g.BH - gh, y)));
      pushUndo(i);
      pageData(i).items.push(stamp({ t: 'img', id, r: rel, x, y, gw, gh }));
      setTool('select'); setSelected({ i, id });
      renderPage(i); scheduleSave();
      toastL('انحطت الصورة. اسحبها عشان تحركها، النقاط اللي بالزوايا تكبّرها، واللي على الأطراف تمطّها عرض أو طول');
    } catch (err) { toastL('ما قدرت أضيف الصورة: ' + err.message); }
  }
  function pickImage() {
    const inp = h('input', { type: 'file', accept: 'image/*', multiple: true });
    inp.onchange = async () => { const at = lastPt; let n = 0; for (const f of inp.files) { await insertImage(f, at && { i: at.i, p: [at.p[0] + n * 20, at.p[1] + n * 20] }); n++; } };
    inp.click();
  }
  const onPaste = e => {
    const t = e.target;
    if (t && t.closest && (t.closest('[contenteditable=true]') || t.tagName === 'TEXTAREA' || t.tagName === 'INPUT')) return;
    if (document.querySelector('.modal-bg, .st-bg')) return;
    const files = [...(e.clipboardData?.items || [])].filter(x => x.kind === 'file' && x.type.startsWith('image/')).map(x => x.getAsFile());
    if (!files.length) return;
    e.preventDefault();
    files.forEach(f => insertImage(f, lastPt));
  };
  document.addEventListener('paste', onPaste);
  pagesEl.addEventListener('dragover', e => { if ([...(e.dataTransfer?.items || [])].some(x => x.kind === 'file')) e.preventDefault(); });
  pagesEl.addEventListener('drop', e => {
    const files = [...(e.dataTransfer?.files || [])].filter(f => f.type.startsWith('image/'));
    if (!files.length) return;
    e.preventDefault();
    const bEl = e.target.closest && e.target.closest('.board');
    const at = bEl ? { i: Number(bEl.dataset.i), p: boardPt(Number(bEl.dataset.i), e) } : null;
    files.forEach(f => insertImage(f, at));
  });
  function imgHandles(it) {
    const { x, y, gw: w, gh: hh } = it;
    return [['nw', x, y], ['n', x + w / 2, y], ['ne', x + w, y], ['e', x + w, y + hh / 2], ['se', x + w, y + hh], ['s', x + w / 2, y + hh], ['sw', x, y + hh], ['w', x, y + hh / 2]];
  }
  // corners keep the shape (Shift = free), side handles stretch one direction
  function resizeImg(i, it, e, k = 'se') {
    e.preventDefault();
    const before = JSON.stringify(pageData(i).items), o = { x: it.x, y: it.y, w: it.gw, h: it.gh }, ratio = o.h / o.w, MIN = 20;
    capture(e, ev => {
      const q = boardPt(i, ev);
      let x0 = o.x, y0 = o.y, x1 = o.x + o.w, y1 = o.y + o.h;
      if (k.includes('w')) x0 = Math.min(q[0], x1 - MIN);
      if (k.includes('e')) x1 = Math.max(q[0], x0 + MIN);
      if (k.includes('n')) y0 = Math.min(q[1], y1 - MIN);
      if (k.includes('s')) y1 = Math.max(q[1], y0 + MIN);
      if (k.length === 2 && it.t === 'img' && !ev.shiftKey) {
        // keep aspect: follow whichever direction moved more
        let w = x1 - x0, hh = y1 - y0;
        if (w / o.w > hh / o.h) hh = w * ratio; else w = hh / ratio;
        if (k.includes('w')) x0 = x1 - w; else x1 = x0 + w;
        if (k.includes('n')) y0 = y1 - hh; else y1 = y0 + hh;
      }
      it.x = r1(x0); it.y = r1(y0); it.gw = r1(x1 - x0); it.gh = r1(y1 - y0);
      const t = it.t === 'paper' && paperText(i, it);
      if (t) { t.x = it.x; t.y = it.y; }
      renderPage(i);
    }, () => { if (it.t === 'paper') fitPaper(i, it); undo.push({ i, items: before }); redo = []; scheduleSave(); });
  }

  function dragMove(i, it, e) {
    const start = boardPt(i, e);
    let moved = false; let before = JSON.stringify(pageData(i).items);
    let last = start;
    const grp = withContents(i, it);
    const tgt = boards[i].el;
    try { tgt.setPointerCapture(e.pointerId); } catch { }
    const mv = ev => {
      const q = boardPt(i, ev); const dx = q[0] - last[0], dy = q[1] - last[1]; last = q;
      if (!moved && Math.hypot(q[0] - start[0], q[1] - start[1]) < 2) { last = start; return; }
      // with papers on the page, whatever is dragged comes to the front so it doesn't slide under one
      if (!moved && pageData(i).items.some(x => x.t === 'paper')) pageData(i).items = [...pageData(i).items.filter(x => !grp.includes(x)), ...grp];
      moved = true;
      for (const m of grp) {
        if (m.pts) m.pts = m.pts.map(([x, y]) => [r1(x + dx), r1(y + dy)]);
        else { m.x = r1(m.x + dx); m.y = r1(m.y + dy); }
      }
      if (it.t === 'text') layoutTexts(i); else renderPage(i);
    };
    const up = () => { tgt.removeEventListener('pointermove', mv); tgt.removeEventListener('pointerup', up); if (moved) { undo.push({ i, items: before }); redo = []; scheduleSave(); renderPage(i); } else if (it.t === 'paper') tapPaper(i, it, start); };
    tgt.addEventListener('pointermove', mv); tgt.addEventListener('pointerup', up);
  }

  // ---------- smart select / occlusion helpers ----------
  function dragRect(i, e, p0, done) {
    e.preventDefault();
    const tmp = document.createElementNS(NS, 'rect'); tmp.setAttribute('class', 'dragrect'); boards[i].svg.append(tmp);
    let r = { x: p0[0], y: p0[1], w: 0, h: 0 };
    capture(e, ev => { const q = boardPt(i, ev); r = { x: Math.min(p0[0], q[0]), y: Math.min(p0[1], q[1]), w: Math.abs(q[0] - p0[0]), h: Math.abs(q[1] - p0[1]) }; tmp.setAttribute('x', r.x); tmp.setAttribute('y', r.y); tmp.setAttribute('width', r.w); tmp.setAttribute('height', r.h); }, () => { tmp.remove(); done(r, i); });
  }
  const textItems = new Map();
  async function pageTextItems(i) {
    if (textItems.has(i)) return textItems.get(i);
    const pg = await doc.getPage(i + 1); const vp = pg.getViewport({ scale: 1 });
    const tc = await pg.getTextContent();
    const out = tc.items.filter(x => x.str && x.str.trim()).map(x => { const [X, Y] = vp.convertToViewportPoint(x.transform[4], x.transform[5]); const hgt = Math.hypot(x.transform[2], x.transform[3]) || 10; return { x: X, y: Y - hgt, w: x.width, h: hgt * 1.15, str: x.str }; });
    textItems.set(i, out); return out;
  }
  async function textInRect(i, rp) { const items = await pageTextItems(i); return items.filter(t => t.x < rp.x + rp.w && t.x + t.w > rp.x && t.y < rp.y + rp.h && t.y + t.h > rp.y).map(t => t.str).join(' ').replace(/\s+/g, ' ').trim(); }
  function cropImage(i, rp) {
    const c = boards[i].canvas; const k = c.width / sizes[i].W;
    const sw = Math.max(1, rp.w * k), sh = Math.max(1, rp.h * k), scale = Math.min(1, 1024 / Math.max(sw, sh));
    const o = document.createElement('canvas'); o.width = Math.round(sw * scale); o.height = Math.round(sh * scale);
    o.getContext('2d').drawImage(c, rp.x * k, rp.y * k, sw, sh, 0, 0, o.width, o.height);
    return o.toDataURL('image/jpeg', 0.85);
  }
  async function region(i, r) {
    const g0 = geo(i);
    const rp = { x: Math.max(0, r.x - g0.G), y: Math.max(0, r.y - g0.M), w: r.w, h: r.h };
    const text = await textInRect(i, rp);
    const image = boards[i].rendered ? cropImage(i, rp) : null;
    return { lid: node.id, page: i + 1, text, image: text.length > 400 ? null : image };
  }
  function smartMenu(i, r) {
    if (r.w < 8 || r.h < 6) return;
    const bx = boards[i].el.getBoundingClientRect(), s = S();
    const x = bx.left + (r.x + r.w) * s, y = bx.top + (r.y + r.h) * s + 6;
    ctx.menu(x, y, [
      { label: 'اشرح لي هذا', onClick: async () => explainPanel(await region(i, r)) },
      { label: 'سوِّ منه بطاقة', onClick: async () => cardPanel(await region(i, r)) },
      { label: 'ترجم للعربي', onClick: async () => translatePanel(await region(i, r)) },
      { label: 'هايلايت أصفر', onClick: () => { pushUndo(i); pageData(i).items.push(stamp({ t: 'shape', id: uid(), kind: 'rect', x: r.x, y: r.y, gw: r.w, gh: r.h, c: '#FFE27A', w: 0.5, f: true })); renderPage(i); scheduleSave(); } }
    ]);
  }
  let panel = null;
  function openPanel(titleTxt) {
    if (panel) panel.remove();
    const body = h('div', { class: 'ai-body' });
    panel = h('div', { class: 'ai-panel' }, h('div', { class: 'ai-head' }, h('b', {}, titleTxt), h('span', { style: { flex: 1 } }), h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'إغلاق', html: '<svg class="i" viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg>', onclick: () => { panel.remove(); panel = null; } })), body);
    root.append(panel);
    return body;
  }
  const spin = (body, t) => { body.innerHTML = ''; body.append(h('div', { class: 'st-busy', style: { margin: '30px auto' } }, h('div', { class: 'spin' }), h('div', {}, t))); };
  const fail = (body, e) => { body.innerHTML = ''; body.append(h('div', { style: { color: 'var(--danger)' }, class: 'ltr' }, e.code === 'nokey' ? 'يحتاج مفتاح الذكاء الاصطناعي من الإعدادات' : e.message)); };
  async function explainPanel(reg, simpler) {
    const body = openPanel('الشرح · سلايد ' + reg.page);
    spin(body, 'أشرح لك…');
    try {
      const r = await ctx.study.explainRegion({ ...reg, simpler });
      body.innerHTML = '';
      body.append(h('p', { dir: 'auto', class: 'ai-text' }, r.explanation));
      if (r.clinical) body.append(h('div', { class: 'st-exp', dir: 'auto' }, h('b', {}, 'مثال سريري: '), r.clinical));
      body.append(h('div', { class: 'st-acts' },
        h('button', { class: 'btn', type: 'button', onclick: () => explainPanel(reg, true) }, 'بسّطه أكثر'),
        h('button', { class: 'btn', type: 'button', onclick: () => { const pd = pageData(reg.page - 1); pd.note = (pd.note ? pd.note + '\n\n' : '') + r.explanation + (r.clinical ? '\nمثال سريري: ' + r.clinical : ''); const b = boards[reg.page - 1]; if (b.note) { b.note._ta.value = pd.note; b.note._grow(); } scheduleSave(); toastL(sideNotes ? 'انحفظ في ملاحظة السلايد' : 'انحفظ في ملاحظات السلايد'); } }, 'احفظه كملاحظة'),
        h('button', { class: 'btn primary', type: 'button', onclick: () => cardPanel(reg) }, 'سوِّ منه بطاقة')));
    } catch (e) { fail(body, e); }
  }
  async function cardPanel(reg) {
    const body = openPanel('بطاقة جديدة · سلايد ' + reg.page);
    spin(body, 'أجهز البطاقة…');
    try {
      const r = await ctx.study.cardFromRegion(reg);
      body.innerHTML = '';
      const q = h('textarea', { class: 'field ai-edit', dir: 'auto' }); q.value = r.q;
      const a = h('textarea', { class: 'field ai-edit', dir: 'auto' }); a.value = r.a;
      body.append(h('label', { class: 'ai-lbl' }, 'السؤال', q), h('label', { class: 'ai-lbl' }, 'الجواب', a),
        h('div', { class: 'st-acts' }, h('button', { class: 'btn primary', type: 'button', onclick: async () => { await ctx.study.addCard(node.id, reg.page, q.value.trim(), a.value.trim()); toastL('انضافت البطاقة لمراجعتك'); panel.remove(); panel = null; } }, 'حفظ البطاقة'),
          h('button', { class: 'btn ghost', type: 'button', onclick: () => cardPanel(reg) }, 'غيرها')));
    } catch (e) { fail(body, e); }
  }
  async function translatePanel(reg) {
    const body = openPanel('الترجمة · سلايد ' + reg.page);
    spin(body, 'أترجم…');
    try { const r = await ctx.study.translateRegion(reg); body.innerHTML = ''; body.append(h('p', { dir: 'auto', class: 'ai-text' }, r.ar)); }
    catch (e) { fail(body, e); }
  }
  async function autoCover() {
    // the page whose slide is most visible
    const vr = pagesEl.getBoundingClientRect(); let best = 0, bestA = -1;
    boards.forEach((b, k) => { const r = b.el.getBoundingClientRect(); const a = Math.max(0, Math.min(r.bottom, vr.bottom) - Math.max(r.top, vr.top)); if (a > bestA) { bestA = a; best = k; } });
    const items = (await pageTextItems(best)).filter(t => t.str.trim().length >= 2 && t.str.trim().length <= 40 && t.w > 8);
    const pd = pageData(best); pd.occ ||= [];
    for (const t of items) pd.occ.push({ id: uid(), x: r1(t.x - 2), y: r1(t.y - 1), w: r1(t.w + 4), h: r1(t.h + 2) });
    renderPage(best); scheduleSave(); drawStrip();
    toastL(items.length ? `غطيت ${items.length} كلمة في سلايد ${best + 1}. اضغط على أي مربع ما تبيه عشان تحذفه.` : 'ما لقيت كلام قصير أغطيه في هذا السلايد');
  }
  async function saveOcc() {
    let total = 0;
    for (const [pi, pg] of Object.entries(data.pages)) {
      const i = Number(pi);
      if (!pg.occ) continue;
      const texts = [];
      for (const b of pg.occ) texts.push(await textInRect(i, b));
      total += await ctx.study.syncOcclusion(node.id, i, pg.occ, sizes[i].W, sizes[i].H, texts);
    }
    await flush();
    toastL(total ? `انحفظت ${total} بطاقة "غطِّ وتذكّر". تلقاها في البطاقات.` : 'ما فيه مربعات للحين');
  }

  // ---------- export ----------
  async function exportDialog() {
    const r = await modal((box, close) => {
      let kind = 'ink';
      const opts = [['ink', 'PDF مع كتاباتي ورسوماتي'], ['notes', 'PDF مع الملاحظات الجانبية تحت كل سلايد'], ['anki', 'البطاقات كملف Anki (نص)']];
      const list = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } });
      for (const [k, l] of opts) list.append(h('label', { style: { flexDirection: 'row', alignItems: 'center', gap: '8px', color: 'var(--text)' } }, Object.assign(h('input', { type: 'radio', name: 'exk', checked: k === kind, style: { accentColor: 'var(--accent)', width: '18px', height: '18px' } }), { onchange: () => kind = k }), l));
      const from = h('input', { class: 'field ltr', type: 'number', min: 1, max: sizes.length, value: 1, style: { width: '90px' } });
      const to = h('input', { class: 'field ltr', type: 'number', min: 1, max: sizes.length, value: sizes.length, style: { width: '90px' } });
      box.append(h('h3', {}, 'تصدير'), list, h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center' } }, h('span', { class: 'muted' }, blank ? 'الصفحات من' : 'السلايدات من'), from, h('span', { class: 'muted' }, 'إلى'), to),
        h('div', { class: 'acts' }, h('button', { class: 'btn primary', type: 'button', onclick: () => close({ kind, from: Math.max(1, +from.value || 1), to: Math.min(sizes.length, +to.value || sizes.length) }) }, 'تصدير'), h('button', { class: 'btn ghost', type: 'button', onclick: () => close(null) }, 'إلغاء')));
    });
    if (!r) return;
    if (r.kind === 'anki') return exportAnki();
    toastL('أجهز الملف…');
    try {
      await flush();
      const { PDFDocument } = await import('./vendor/pdf-lib.mjs');
      const out = await PDFDocument.create();
      for (let i = r.from - 1; i <= r.to - 1; i++) {
        const { canvas, w, hgt } = await composePage(i, r.kind === 'notes');
        const jpg = await out.embedJpg(await (await fetch(canvas.toDataURL('image/jpeg', 0.9))).arrayBuffer());
        const page = out.addPage([w, hgt]);
        page.drawImage(jpg, { x: 0, y: 0, width: w, height: hgt });
      }
      download(new Blob([await out.save()], { type: 'application/pdf' }), node.name + '.pdf');
    } catch (e) { toastL('ما قدرت أصدّر: ' + e.message); }
  }
  async function exportAnki() {
    const cards = (await ctx.study.loadCards(node.id)).filter(c => c.type !== 'occ');
    if (!cards.length) return toastL('ما فيه بطاقات نصية للمحاضرة هذي');
    const clean = t => String(t).replace(/[\t\n\r]+/g, ' ');
    download(new Blob(['#separator:tab\n#html:false\n' + cards.map(c => clean(c.q) + '\t' + clean(c.a)).join('\n')], { type: 'text/plain' }), node.name + ' - Anki.txt');
    toastL('في أنكي: File ← Import واختر الملف');
  }
  function download(blob, name) { const a = h('a', { href: URL.createObjectURL(blob), download: name.replace(/[\\/:*?"<>|]/g, '-') }); document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000); }
  async function composePage(i, withNotes) {
    const g = geo(i), k = 2;
    const pd = pageData(i);
    const noteTxt = withNotes ? (pd.note || '').trim() : '';
    const tmp = document.createElement('canvas').getContext('2d');
    tmp.font = `${13 * k}px Plex, Tahoma, sans-serif`;
    const noteLines = noteTxt ? wrap(tmp, noteTxt, (g.BW - 40) * k) : [];
    const noteH = noteLines.length ? 30 + noteLines.length * 20 : 0;
    const w = g.BW, hgt = g.BH + noteH;
    const c = document.createElement('canvas'); c.width = w * k; c.height = hgt * k;
    const x = c.getContext('2d');
    x.fillStyle = '#F4F5F7'; x.fillRect(0, 0, c.width, g.BH * k);
    // slide
    if (blank) {
      x.fillStyle = '#fff'; x.fillRect(g.G * k, g.M * k, g.W * k, g.H * k);
      const style = data.paper || 'lined'; x.strokeStyle = '#dbe4ee'; x.lineWidth = 1;
      if (style === 'lined') for (let y = 56; y < g.H; y += 28) { x.beginPath(); x.moveTo(g.G * k, (g.M + y) * k); x.lineTo((g.G + g.W) * k, (g.M + y) * k); x.stroke(); }
      if (style === 'grid') { for (let y = 28; y < g.H; y += 28) { x.beginPath(); x.moveTo(g.G * k, (g.M + y) * k); x.lineTo((g.G + g.W) * k, (g.M + y) * k); x.stroke(); } for (let xx = 28; xx < g.W; xx += 28) { x.beginPath(); x.moveTo((g.G + xx) * k, g.M * k); x.lineTo((g.G + xx) * k, (g.M + g.H) * k); x.stroke(); } }
    } else {
      const pg = await doc.getPage(i + 1);
      const vp = pg.getViewport({ scale: k });
      const sc = document.createElement('canvas'); sc.width = vp.width; sc.height = vp.height;
      await pg.render({ canvasContext: sc.getContext('2d'), viewport: vp }).promise;
      x.drawImage(sc, g.G * k, g.M * k, g.W * k, g.H * k);
    }
    // pictures, papers and ink, layer by layer
    for (const layer of layers(pd.items)) {
      const svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('xmlns', NS); svg.setAttribute('viewBox', `0 0 ${g.BW} ${g.BH}`); svg.setAttribute('width', g.BW * k); svg.setAttribute('height', g.BH * k);
      const stampSvg = async () => {
        if (!svg.firstChild) return;
        const img = new Image();
        img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg));
        await img.decode().catch(() => { });
        x.drawImage(img, 0, 0, g.BW * k, g.BH * k);
        svg.replaceChildren();
      };
      for (const it of layer) {
        if (it.t === 'text') continue;
        if (it.t !== 'img') { const e = itemEl(it); if (e) svg.append(e); continue; }
        await stampSvg();
        const bytes = await api.loadBlob(it.r); if (!bytes) continue;
        const bm = await createImageBitmap(new Blob([bytes])).catch(() => null);
        if (bm) x.drawImage(bm, it.x * k, it.y * k, it.gw * k, it.gh * k);
      }
      await stampSvg();
    }
    // typed text
    for (const it of pd.items.filter(t => t.t === 'text')) {
      const pp = paperOf(i, it);
      let txt = it.html.replace(/<div><br\s*\/?><\/div>/gi, '\n').replace(/<div>/gi, '\n').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
      // on a paper the blank lines above the text count, they decide which line it sits on
      txt = pp ? txt.replace(/^\n/, /^<div>/i.test(it.html) ? '' : '\n').trimEnd() : txt.trim();
      if (!txt.trim()) continue;
      x.save();
      for (const o of papersOver(i, it)) { x.beginPath(); x.rect(0, 0, c.width, c.height); x.rect(o.x * k, o.y * k, o.gw * k, o.gh * k); x.clip('evenodd'); }
      x.font = `${it.it ? 'italic ' : ''}${it.b ? 700 : 400} ${it.s * k}px Plex, Tahoma, sans-serif`;
      x.fillStyle = it.c; x.textBaseline = 'top';
      const maxw = (maxW(i, it) - (pp ? 20 : 0)) * k;
      const lines = txt.split('\n').flatMap(l => wrap(x, l, maxw));
      const rtl = /^[^A-Za-z]*[\u0600-\u06FF]/.test(txt);
      const width = pp ? maxw : Math.min(maxw, Math.max(...lines.map(l => x.measureText(l).width)));
      x.direction = rtl ? 'rtl' : 'ltr'; x.textAlign = rtl ? 'right' : 'left';
      lines.forEach((l, n) => x.fillText(l, (it.x + (pp ? 10 : 4)) * k + (rtl ? width : 0), (it.y + (pp ? lineH(it) - it.s * 1.2 : 2)) * k + n * (pp ? lineH(it) : it.s * 1.45) * k));
      x.restore();
    }
    // notes below
    if (noteLines.length) {
      x.fillStyle = '#fff'; x.fillRect(0, g.BH * k, c.width, noteH * k);
      x.fillStyle = '#222'; x.font = `${13 * k}px Plex, Tahoma, sans-serif`; x.textBaseline = 'top'; x.direction = 'rtl'; x.textAlign = 'right';
      noteLines.forEach((l, n) => x.fillText(l, (g.BW - 20) * k, (g.BH + 15 + n * 20) * k));
    }
    return { canvas: c, w, hgt };
  }
  function wrap(x, text, maxw) {
    const words = String(text).split(/\s+/); const out = []; let cur = '';
    for (const wd of words) { const t = cur ? cur + ' ' + wd : wd; if (x.measureText(t).width > maxw && cur) { out.push(cur); cur = wd; } else cur = t; }
    if (cur) out.push(cur);
    return out.length ? out : [''];
  }

  // ---------- keyboard ----------
  const onKey = e => {
    const typing = e.target.closest && (e.target.closest('.tbox[contenteditable=true]') || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT');
    const mod = e.ctrlKey || e.metaKey;
    if (document.querySelector('.modal-bg, .st-bg')) return;
    if (mod && !typing && e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); doUndo(); return; }
    if (mod && !typing && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) { e.preventDefault(); doRedo(); return; }
    if (mod && (e.key === '=' || e.key === '+')) { e.preventDefault(); setZoom(zoom * 1.15); return; }
    if (mod && e.key === '-') { e.preventDefault(); setZoom(zoom / 1.15); return; }
    if (mod && e.key === '0') { e.preventDefault(); setZoom(1); return; }
    if (mod && (e.key.toLowerCase() === 'f' || e.key === 'ب')) { e.preventDefault(); openFind(); return; }
    if (typing || mod || e.altKey) return;
    if ((e.key === 'Delete' || e.key === 'Backspace') && selected) {
      e.preventDefault();
      deleteSelected(); return;
    }
    if (e.key === 'Escape') { setSelected(null); return; }
    const act = actionFor(lib.settings, keyOf(e));
    if (!act || (blank && (act === 'smart' || act === 'occ'))) return;
    e.preventDefault();
    if (e.repeat && !['undo', 'redo', 'zoomin', 'zoomout'].includes(act)) return;
    const run = { write: writeAtMouse, undo: doUndo, redo: doRedo, focus: () => setFocusMode(!focusOn), zoomin: () => setZoom(zoom * 1.15), zoomout: () => setZoom(zoom / 1.15), image: pickImage, night: () => nightBtn.click() };
    if (run[act]) run[act](); else setTool(act);
  };
  document.addEventListener('keydown', onKey);
  const onHide = () => {
    savePos();
    if (editing) syncEditing();
    if (saveT || saving) {
      try { localStorage.setItem(BK, JSON.stringify({ at: Date.now(), data })); } catch { }
      if (saveT) { clearTimeout(saveT); saveT = null; api.saveLecture(node.id, data).then(() => { try { localStorage.removeItem(BK); } catch { } }); }
    }
  };
  window.addEventListener('pagehide', onHide);
  document.addEventListener('visibilitychange', onHide);

  // ---------- go ----------
  drawToolbar(); drawStrip();
  relayout();
  for (let i = 0; i < sizes.length; i++) renderPage(i);
  restorePos();

  return {
    async close() {
      if (closed) return;
      savePos();
      if (lastPos) ctx.savePos(lastPos);
      if (editing) endEdit();
      if (saveT) await flush();
      closed = true;
      document.removeEventListener('keydown', onKey); document.removeEventListener('paste', onPaste); imgUrls.forEach(u => URL.revokeObjectURL(u));
      clearInterval(pomoTimer); clearInterval(actTimer); document.removeEventListener('keydown', markAct);
      if (rec) rec.mr.stop(); if (audioEl) audioEl.pause();
      window.removeEventListener('pagehide', onHide); document.removeEventListener('visibilitychange', onHide);
      document.removeEventListener('pointerdown', onDocDown, true);
      io.disconnect(); ro.disconnect();
      for (const t of renders.values()) { try { t.cancel(); } catch { } }
      try { await doc.destroy(); } catch { }
    },
    async reloadFromDisk() {
      if (editing || saveT || saving) return;
      data = await api.loadLecture(node.id); data.pages ||= {};
      selected = null; undo = []; redo = [];
      for (let i = 0; i < sizes.length; i++) { renderPage(i); const b = boards[i]; if (b.note) { b.note._ta.value = pageData(i).note || ''; b.note._grow(); } }
    }
  };
}
