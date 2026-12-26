// Keyboard shortcuts for the lecture view: the list of actions, the default keys, and helpers shared by the lecture and the settings page.
// Keys are stored by physical position (e.code), so they work the same with the Arabic and the English keyboard layouts.
export const ACTIONS = [
  ['write', 'اكتب علطول مكان الماوس', ['Space']],
  ['pen', 'قلم', ['Digit1', 'KeyP']],
  ['highlight', 'تحديد ملوّن', ['Digit2', 'KeyH']],
  ['text', 'كتابة', ['Digit3', 'KeyT']],
  ['shapes', 'أشكال', ['Digit4', 'KeyS']],
  ['eraser', 'ممحاة', ['Digit5', 'KeyE']],
  ['select', 'تحديد', ['Digit6', 'KeyV']],
  ['smart', 'تحديد ذكي', ['Digit7', 'KeyA']],
  ['occ', 'غطِّ وتذكّر', ['Digit8', 'KeyO']],
  ['paper', 'ملصق ورقة', ['Digit9', 'KeyN']],
  ['undo', 'تراجع', []],
  ['redo', 'إعادة', []],
  ['focus', 'وضع التركيز', ['KeyF']],
  ['zoomin', 'تكبير', []],
  ['zoomout', 'تصغير', []],
  ['image', 'إضافة صورة', []],
  ['night', 'سلايدات ليلية', []]
];
const SYMBOLS = { Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Backquote: '`', Backslash: '\\', Comma: ',', Period: '.', Slash: '/', NumpadAdd: '+', NumpadSubtract: '-', NumpadMultiply: '*', NumpadDivide: '/', NumpadDecimal: '.' };

// The key of an event as we store it, or null when it can't be a shortcut (Enter, arrows, Delete, F5…)
export function keyOf(e) {
  let c = e.code || '';
  if (!c) { // some on-screen and tablet keyboards don't report the physical key
    if (e.key === ' ') c = 'Space';
    else if (/^[a-z]$/i.test(e.key)) c = 'Key' + e.key.toUpperCase();
    else if (/^[0-9]$/.test(e.key)) c = 'Digit' + e.key;
  }
  c = c.replace(/^Numpad(\d)$/, 'Digit$1');
  return c === 'Space' || /^(Key[A-Z]|Digit\d)$/.test(c) || SYMBOLS[c] ? c : null;
}
export const keyLabel = c => c === 'Space' ? 'المسافة' : SYMBOLS[c] || c.replace(/^(Key|Digit)/, '');

// Saved keys win; an action with nothing saved uses its defaults, minus any key the user gave to something else
export function keysFor(settings) {
  const own = settings.shortcuts || {};
  const taken = new Set(Object.values(own).flat());
  return Object.fromEntries(ACTIONS.map(([id, , def]) => [id, own[id] || def.filter(k => !taken.has(k))]));
}
export function actionFor(settings, key) {
  if (!key) return null;
  const all = keysFor(settings);
  return Object.keys(all).find(id => all[id].includes(key)) || null;
}
// Gives the key to an action and takes it from whichever action had it. Returns that previous action, if any.
export function assignKey(settings, id, key) {
  const all = keysFor(settings);
  const prev = Object.keys(all).find(a => a !== id && all[a].includes(key)) || null;
  if (prev) all[prev] = all[prev].filter(k => k !== key);
  if (!all[id].includes(key)) all[id] = [...all[id], key];
  settings.shortcuts = all;
  return prev;
}
export function removeKey(settings, id, key) {
  const all = keysFor(settings);
  all[id] = all[id].filter(k => k !== key);
  settings.shortcuts = all;
}
