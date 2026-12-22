// Long-press a folder or subject in the sidebar to pick it up, then drop it between others (reorder) or on a folder (move inside).
import { h, icon } from './ui.js';

const HOLD = 350; // ms, shorter than the browser's own long-press menu so we get there first
let lifted = null; // id being carried
export const treeDragging = () => lifted !== null;

// Where a drop at (x, y) would land: { into } or { by, after }, plus the box to draw the hint on
function dropAt(tree, y, ctx) {
  const items = [...tree.querySelectorAll('[data-node]')].filter(w => w.firstElementChild.getClientRects().length);
  let hit = null;
  for (const w of items) if (y >= w.firstElementChild.getBoundingClientRect().top) hit = w;
  if (!hit) return items[0] ? { by: items[0].dataset.node, after: false, el: items[0] } : null;
  const whole = hit.getBoundingClientRect();
  const box = hit.firstElementChild.getBoundingClientRect();
  const id = hit.dataset.node;
  // empty space under the whole tree = end of the top level
  const roots = items.filter(w => w.parentElement === tree), last = roots[roots.length - 1];
  if (y > last.getBoundingClientRect().bottom + 6) return { by: last.dataset.node, after: true, el: last };
  const at = (y - box.top) / box.height;
  if (!ctx.isFolder(id)) return { by: id, after: y > (whole.top + whole.bottom) / 2, el: hit };
  if (at < .28) return { by: id, after: false, el: hit };
  const firstKid = hit.querySelector('[data-node]');
  if (at > .72 && firstKid) return { by: firstKid.dataset.node, after: false, el: firstKid };
  if (at > .72) return { by: id, after: true, el: hit };
  return { into: id, el: hit };
}

// ctx: { isFolder(id), canDrop(id, target), onDrop(id, target), onHold(x, y), onEnd() }
export function holdToMove(row, id, { name, lead }, ctx) {
  // must be there before the finger lands, otherwise the browser scrolls the list instead of dragging
  row.addEventListener('touchmove', e => { if (lifted === id) e.preventDefault(); }, { passive: false });
  row.addEventListener('pointerdown', e => {
    if (e.button || !e.isPrimary || lifted !== null || e.target.closest('.chev')) return;
    const touch = e.pointerType !== 'mouse';
    const x0 = e.clientX, y0 = e.clientY;
    let x = x0, y = y0, moved = false, target = null, ghost = null, hint = null, raf = 0;
    const tree = row.closest('.tree');

    const lift = () => {
      lifted = id;
      navigator.vibrate?.(12);
      ghost = h('div', { class: 'pl-ghost' }, lead.cloneNode(true), h('span', { dir: 'auto' }, name));
      hint = h('div', { class: 'tree-line' });
      document.body.append(ghost, hint);
      document.body.classList.add('pl-dragging');
      row.parentElement.classList.add('lifting');
      frame();
    };
    // runs every frame so the list keeps scrolling while the pointer rests near an edge
    const frame = () => {
      const b = tree.getBoundingClientRect();
      if (moved) {
        if (y < b.top + 36) tree.scrollTop -= 7; else if (y > b.bottom - 36) tree.scrollTop += 7;
      }
      ghost.style.transform = `translate(${x}px, ${y}px) translate(-50%, -130%)`;
      tree.querySelector('.drop-into')?.classList.remove('drop-into');
      const inside = moved && x > b.left - 30 && x < b.right + 30 && y > b.top - 30 && y < b.bottom + 30;
      target = inside ? dropAt(tree, y, ctx) : null;
      if (target && !ctx.canDrop(id, target)) target = null;
      hint.style.display = target && !target.into ? 'block' : 'none';
      if (target?.into) target.el.firstElementChild.classList.add('drop-into');
      else if (target) {
        const r = target.el.getBoundingClientRect();
        Object.assign(hint.style, { left: r.left + 'px', width: r.width + 'px', top: Math.min(b.bottom - 3, Math.max(b.top, (target.after ? r.bottom : r.top) - 1.5)) + 'px' });
      }
      raf = requestAnimationFrame(frame);
    };
    const move = ev => {
      if (ev.pointerId !== e.pointerId) return;
      x = ev.clientX; y = ev.clientY;
      const far = Math.hypot(x - x0, y - y0) > 8;
      if (lifted !== null) { if (far) moved = true; ev.preventDefault(); }
      else if (far && touch) stop(); // that's a scroll, not a hold
    };
    const swallow = ev => { ev.preventDefault(); ev.stopPropagation(); };
    const stop = () => {
      clearTimeout(timer); cancelAnimationFrame(raf);
      removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', cancel);
      removeEventListener('blur', cancel); removeEventListener('keydown', key, true); removeEventListener('contextmenu', menuGuard, true);
      if (lifted === null) return;
      lifted = null;
      ghost.remove(); hint.remove();
      tree.querySelector('.drop-into')?.classList.remove('drop-into');
      row.parentElement.classList.remove('lifting');
      document.body.classList.remove('pl-dragging');
      // the click that follows letting go must not open the folder
      if (moved || touch) { addEventListener('click', swallow, true); setTimeout(() => removeEventListener('click', swallow, true), 100); }
      setTimeout(ctx.onEnd, 0); // after the click, so a slow click still opens the folder
    };
    const up = ev => {
      if (ev.pointerId !== e.pointerId) return;
      if (lifted !== null && moved) { x = ev.clientX; y = ev.clientY; cancelAnimationFrame(raf); frame(); }
      const was = lifted !== null, to = target;
      stop();
      if (was && to) ctx.onDrop(id, to);
      else if (was && !moved && touch) ctx.onHold(x, y); // held without moving: the options menu, as before
    };
    const cancel = ev => { if (ev.pointerId === undefined || ev.pointerId === e.pointerId) stop(); };
    const key = ev => { if (ev.key === 'Escape' && lifted !== null) { swallow(ev); moved = true; stop(); } };
    const menuGuard = ev => { if (lifted !== null) swallow(ev); };
    const timer = setTimeout(lift, HOLD);
    addEventListener('pointermove', move, { passive: false }); addEventListener('pointerup', up); addEventListener('pointercancel', cancel);
    addEventListener('blur', cancel); addEventListener('keydown', key, true); addEventListener('contextmenu', menuGuard, true);
  });
}
