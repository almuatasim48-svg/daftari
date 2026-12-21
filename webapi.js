// Browser implementation of the app's storage, Google sign-in and Drive sync (replaces the desktop preload)
const CLIENT_ID = '902209078143-4qtt6l8rml2hif3l85trits6js3nh60k.apps.googleusercontent.com';
const SCOPES = 'openid email profile https://www.googleapis.com/auth/drive.file';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_NAME = 'دفتري';
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';

// ---------------- IndexedDB key/value files ----------------
let dbp = null;
function db() {
  return dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open('daftari', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('files', { keyPath: 'rel' }); r.result.createObjectStore('meta'); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function tx(store, mode, fn) {
  const d = await db();
  return new Promise((res, rej) => { const t = d.transaction(store, mode); const s = t.objectStore(store); let out; Promise.resolve(fn(s)).then(v => out = v); t.oncomplete = () => res(out); t.onerror = () => rej(t.error); });
}
const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
async function getFile(rel) { return tx('files', 'readonly', s => req(s.get(rel))); }
async function putFile(rel, data, mtime = Date.now()) { return tx('files', 'readwrite', s => req(s.put({ rel, data, mtime }))); }
async function delFile(rel) { return tx('files', 'readwrite', s => req(s.delete(rel))); }
async function allKeys() { return tx('files', 'readonly', s => req(s.getAllKeys())); }
async function getMeta(k) { return tx('meta', 'readonly', s => req(s.get(k))); }
async function setMeta(k, v) { return tx('meta', 'readwrite', s => req(s.put(v, k))); }
const enc = new TextEncoder(), dec = new TextDecoder();
const asText = d => typeof d === 'string' ? d : d instanceof Uint8Array ? dec.decode(d) : '';
try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch { }

// ---------------- sync state ----------------
let state = { folderId: null, account: null, files: {}, dirty: [], deleted: [] };
const stateReady = getMeta('sync').then(s => { if (s) state = Object.assign(state, s); });
const saveState = () => setMeta('sync', state);
const listeners = { status: [], pulled: [] };
// several tabs/windows of the app share one database: keep them in step
const bc = 'BroadcastChannel' in window ? new BroadcastChannel('daftari') : null;
if (bc) bc.onmessage = e => { if (e.data && e.data.t === 'lib') emit('pulled', ['library.json']); };
const emit = (k, v) => listeners[k].forEach(cb => { try { cb(v); } catch { } });

async function freshState() {
  const s = await getMeta('sync');
  if (s) { s.dirty = [...new Set([...(s.dirty || []), ...state.dirty])]; state = Object.assign(state, s); }
}
async function markDirty(rel) {
  await stateReady; await freshState();
  if (!state.dirty.includes(rel)) state.dirty.push(rel);
  state.deleted = state.deleted.filter(r => r !== rel);
  await saveState(); schedule(3000);
}
async function markDeleted(rel) {
  await stateReady; await freshState();
  state.dirty = state.dirty.filter(r => r !== rel);
  if (state.files[rel] && !state.deleted.includes(rel)) state.deleted.push(rel);
  await saveState(); schedule(3000);
}
// library.json is written whole: merge with what's on disk so a stale tab can never drop lectures
// local snapshots of the library (never synced), so a bad overwrite can always be undone
let lastBackup = 0, lastSet = null;
const nodeSet = l => Object.keys(l?.nodes || {}).sort().join(',');
async function snapshot(l) {
  await putFile('backups/lib-' + Date.now() + '.json', JSON.stringify(l));
  lastBackup = Date.now(); lastSet = nodeSet(l);
  const keys = (await allKeys()).filter(k => k.startsWith('backups/lib-')).sort();
  for (const k of keys.slice(0, Math.max(0, keys.length - 40))) await delFile(k);
}
async function backupLib(prev, next) {
  try {
    if (lastSet === null) { const k = (await allKeys()).filter(k => k.startsWith('backups/lib-')).sort().pop(); if (k) try { lastSet = nodeSet(JSON.parse(asText((await getFile(k)).data))); lastBackup = Number(k.slice(12, -5)); } catch { } }
    // something is about to disappear: keep the version that still has it
    if (prev?.nodes && Object.keys(prev.nodes).some(id => !next?.nodes?.[id])) { if (nodeSet(prev) !== lastSet) await snapshot(prev); return; }
    // otherwise keep the latest layout every couple of minutes when it changed
    if (next?.nodes && nodeSet(next) !== lastSet && Date.now() - lastBackup > 2 * 60000) await snapshot(next);
  } catch { }
}
function mergeLibs(base, mine) {
  if (!base) return mine;
  const deleted = { ...(base.deleted || {}), ...(mine.deleted || {}) };
  const nodes = { ...(base.nodes || {}), ...(mine.nodes || {}) };
  const tags = { ...(base.tags || {}), ...(mine.tags || {}) };
  for (const id of Object.keys(deleted)) { if (!(nodes[id]?.restored > deleted[id])) delete nodes[id]; delete tags[id]; }
  return { ...base, ...mine, nodes, tags, deleted };
}

// ---------------- Google sign-in (Google Identity Services token client) ----------------
let token = null, tokenExp = 0, tokenClient = null, profile = null, active = false;
try { profile = JSON.parse(localStorage.getItem('daftari.profile') || 'null'); } catch { }
let gisP = null;
function loadGis() {
  return gisP ||= new Promise((res, rej) => {
    if (window.google?.accounts?.oauth2) return res();
    const s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
    s.onload = () => res(); s.onerror = () => { gisP = null; rej(new Error('offline')); };
    document.head.append(s);
  });
}
let pendingTok = null;
// Google lets people untick the Drive box on the consent screen: then every Drive call fails with 403 insufficient scopes
let needScope = localStorage.getItem('daftari.needscope') === '1';
const setNeedScope = v => { needScope = v; try { v ? localStorage.setItem('daftari.needscope', '1') : localStorage.removeItem('daftari.needscope'); } catch { } };
try { const t = JSON.parse(localStorage.getItem('daftari.tok') || 'null'); if (t && t.exp > Date.now()) { token = t.token; tokenExp = t.exp; } } catch { }
if (profile) loadGis().catch(() => { });
function requestToken(interactive) {
  if (pendingTok) return pendingTok;
  const go = () => new Promise(res => {
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: CLIENT_ID, scope: SCOPES, include_granted_scopes: true,
      hint: profile?.email || undefined,
      callback: r => {
        if (r && r.access_token) {
          const granted = google.accounts.oauth2.hasGrantedAllScopes ? google.accounts.oauth2.hasGrantedAllScopes(r, DRIVE_SCOPE) : String(r.scope || '').split(' ').includes(DRIVE_SCOPE);
          if (!granted) { token = null; localStorage.removeItem('daftari.tok'); setNeedScope(true); return res({ ok: false, error: 'scope' }); }
          setNeedScope(false);
          token = r.access_token; tokenExp = Date.now() + (Number(r.expires_in || 3600) - 120) * 1000;
          try { localStorage.setItem('daftari.tok', JSON.stringify({ token, exp: tokenExp })); } catch { }
          res({ ok: true });
        } else res({ ok: false, error: r?.error || 'cancelled' });
      },
      error_callback: e => res({ ok: false, error: e?.type || 'cancelled' })
    });
    // called synchronously inside the click so the browser allows Google's window
    tokenClient.requestAccessToken({ prompt: interactive || needScope ? 'consent' : '' });
  });
  pendingTok = (window.google?.accounts?.oauth2 ? go() : loadGis().then(go)).finally(() => { setTimeout(() => pendingTok = null, 0); });
  return pendingTok;
}
const haveToken = () => token && Date.now() < tokenExp;
const tokenSoon = () => !token || tokenExp - Date.now() < 10 * 60000;
async function accessToken() {
  if (haveToken()) return token;
  throw Object.assign(new Error('need-token'), { code: 'need-token' });
}
// Google tokens last one hour. Renew them on the user's next click or key press, without asking.
let lastTry = 0;
function renewOnGesture() {
  if (!profile || pendingTok || needScope || !tokenSoon()) return;
  if (Date.now() - lastTry < 20000) return;
  lastTry = Date.now();
  requestToken(false).then(r => { if (r.ok) { if (!active) startSync(); else runNow(); } });
}
document.addEventListener('pointerdown', renewOnGesture, true);
document.addEventListener('keydown', renewOnGesture, true);

async function login() {
  try {
    const r = await requestToken(true);
    if (!r.ok) { if (r.error === 'scope' && profile) emit('status', { state: 'needscope' }); return { ok: false, error: r.error === 'popup_closed' || r.error === 'cancelled' ? 'cancelled' : r.error }; }
    const pr = await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: 'Bearer ' + token } });
    profile = await pr.json();
    localStorage.setItem('daftari.profile', JSON.stringify({ email: profile.email, name: profile.name, picture: profile.picture }));
    startSync();
    return { ok: true, email: profile.email, name: profile.name };
  } catch (e) { return { ok: false, error: String(e.message || e) }; }
}
async function logout() {
  stopSync();
  try { if (token) google.accounts.oauth2.revoke(token, () => { }); } catch { }
  token = null; profile = null; setNeedScope(false); localStorage.removeItem('daftari.profile'); localStorage.removeItem('daftari.tok');
}

// ---------------- Drive sync ----------------
let timer = null, interval = null, running = null, again = false;
function schedule(ms) { if (!active) return; clearTimeout(timer); timer = setTimeout(() => runNow().catch(() => { }), ms); }
async function startSync() {
  await stateReady;
  if (state.account && profile?.email && state.account !== profile.email) { state.folderId = null; state.files = {}; state.deleted = []; }
  state.account = profile?.email || null;
  for (const rel of await allKeys()) if (!(rel.startsWith('thumbs/') || rel.startsWith('backups/')) && !state.files[rel] && !state.dirty.includes(rel)) state.dirty.push(rel);
  await saveState();
  active = true;
  clearInterval(interval); interval = setInterval(() => runNow().catch(() => { }), 60000);
  runNow().catch(() => { });
}
function stopSync() { active = false; clearTimeout(timer); clearInterval(interval); emit('status', { state: 'signedout' }); }

async function gapi(url, init = {}) {
  const t = await accessToken();
  const r = await fetch(url, { ...init, headers: { ...(init.headers || {}), Authorization: 'Bearer ' + t } });
  if (r.status === 401) { token = null; localStorage.removeItem('daftari.tok'); throw Object.assign(new Error('need-token'), { code: 'need-token' }); }
  if (r.status === 403) {
    const body = await r.clone().text().catch(() => '');
    if (/insufficient(Permissions| authentication scopes)|ACCESS_TOKEN_SCOPE_INSUFFICIENT/i.test(body)) {
      token = null; localStorage.removeItem('daftari.tok'); setNeedScope(true);
      throw Object.assign(new Error('need-scope'), { code: 'need-scope' });
    }
  }
  return r;
}
async function json(r) { if (!r.ok) { const t = await r.text(); throw Object.assign(new Error('drive ' + r.status + ' ' + t.slice(0, 300)), { status: r.status }); } return r.json(); }
async function ensureFolder() {
  if (state.folderId) {
    const r = await gapi(`${API}/files/${state.folderId}?fields=id,trashed`);
    if (r.ok && !(await r.json()).trashed) return;
    state.folderId = null; state.files = {};
  }
  const q = `mimeType='application/vnd.google-apps.folder' and name='${FOLDER_NAME}' and trashed=false and 'root' in parents`;
  const found = await json(await gapi(`${API}/files?q=${encodeURIComponent(q)}&fields=files(id)&spaces=drive`));
  if (found.files && found.files[0]) state.folderId = found.files[0].id;
  else state.folderId = (await json(await gapi(`${API}/files?fields=id`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder' }) }))).id;
  await saveState();
}
async function listRemote() {
  const out = []; let pageToken = '';
  do {
    const q = `'${state.folderId}' in parents and trashed=false`;
    const r = await json(await gapi(`${API}/files?q=${encodeURIComponent(q)}&pageSize=1000&fields=nextPageToken,files(id,name,modifiedTime,appProperties)${pageToken ? '&pageToken=' + pageToken : ''}`));
    out.push(...(r.files || [])); pageToken = r.nextPageToken || '';
  } while (pageToken);
  return out;
}
async function downloadBytes(id) { const r = await gapi(`${API}/files/${id}?alt=media`); if (!r.ok) throw new Error('download ' + r.status); return new Uint8Array(await r.arrayBuffer()); }
const storeAs = (rel, bytes) => rel.endsWith('.json') ? dec.decode(bytes) : bytes;
async function mergeLibrary(f) {
  let remote = null, local = null;
  try { remote = JSON.parse(dec.decode(await downloadBytes(f.id))); } catch { }
  const lf = await getFile('library.json');
  try { local = JSON.parse(asText(lf?.data)); } catch { }
  if (!remote) return { changed: !!local };
  if (!local) { await putFile('library.json', JSON.stringify(remote)); return { changed: false }; }
  const localNewer = (lf?.mtime || 0) > Date.parse(f.modifiedTime);
  const localEmpty = !local.nodes || !Object.keys(local.nodes).length;
  const [older, newer] = localNewer && !localEmpty ? [remote, local] : [local, remote];
  const deleted = { ...(remote.deleted || {}), ...(local.deleted || {}) };
  const nodes = { ...(older.nodes || {}), ...(newer.nodes || {}) };
  const tags = { ...(older.tags || {}), ...(newer.tags || {}) };
  for (const id of Object.keys(deleted)) { if (!(nodes[id]?.restored > deleted[id])) delete nodes[id]; delete tags[id]; }
  const merged = { ...older, ...newer, nodes, tags, deleted, settings: localEmpty ? remote.settings : newer.settings, ui: { expanded: { ...(older.ui?.expanded || {}), ...(newer.ui?.expanded || {}) } } };
  await backupLib(local, merged);
  await putFile('library.json', JSON.stringify(merged));
  const key = l => JSON.stringify([Object.keys(l.nodes || {}).sort(), Object.keys(l.tags || {}).sort(), Object.keys(l.deleted || {}).sort()]);
  // anything the remote copy lacks (or local edits newer than it) has to go back up
  return { changed: key(merged) !== key(remote) || (localNewer && !localEmpty) };
}
let remoteIds = {};
async function upload(rel) {
  const f = await getFile(rel); if (!f) return null;
  const body = typeof f.data === 'string' ? enc.encode(f.data) : f.data;
  const mime = rel.endsWith('.pdf') ? 'application/pdf' : rel.endsWith('.webm') ? 'audio/webm' : rel.endsWith('.png') ? 'image/png' : rel.endsWith('.jpg') ? 'image/jpeg' : 'application/json';
  const st = state.files[rel] || (remoteIds[rel] && { id: remoteIds[rel] });
  if (st && st.id) {
    const r = await gapi(`${UPLOAD}/files/${st.id}?uploadType=media&fields=id,modifiedTime`, { method: 'PATCH', headers: { 'Content-Type': mime }, body });
    if (r.ok) return r.json();
    if (r.status !== 404) return json(r);
  }
  const meta = { name: rel.replace(/\//g, '__'), parents: [state.folderId], appProperties: { rel } };
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(meta)], { type: 'application/json' }));
  form.append('file', new Blob([body], { type: mime }));
  return json(await gapi(`${UPLOAD}/files?uploadType=multipart&fields=id,modifiedTime`, { method: 'POST', body: form }));
}
async function cycle() {
  emit('status', { state: 'syncing' });
  await freshState();
  for (const rel of await allKeys()) {
    if ((rel.startsWith('thumbs/') || rel.startsWith('backups/'))) continue;
    const st = state.files[rel];
    if (!st) { if (!state.dirty.includes(rel) && !state.deleted.includes(rel)) state.dirty.push(rel); continue; }
    if (st.lm == null) { st.lm = (await getFile(rel))?.mtime || 0; continue; }
    if (!state.dirty.includes(rel)) { const f = await getFile(rel); if (f && f.mtime > st.lm + 1) state.dirty.push(rel); }
  }
  await ensureFolder();
  const pulled = []; const seen = new Set(); remoteIds = {};
  for (const f of await listRemote()) {
    const rel = f.appProperties && f.appProperties.rel;
    if (!rel || rel.includes('..')) continue;
    seen.add(rel); remoteIds[rel] = f.id;
    const st = state.files[rel];
    if (st && st.remoteModified === f.modifiedTime && st.id === f.id) continue;
    if (state.deleted.includes(rel)) continue;
    if (rel === 'library.json') { const m = await mergeLibrary(f); const lm = (await getFile(rel))?.mtime || 0; if (m && m.changed) { if (!state.dirty.includes(rel)) state.dirty.push(rel); } else state.dirty = state.dirty.filter(r => r !== rel); state.files[rel] = { id: f.id, remoteModified: f.modifiedTime, lm: m && m.changed ? 0 : lm }; pulled.push(rel); await saveState(); continue; }
    if (state.dirty.includes(rel)) {
      const lf = await getFile(rel);
      if (Date.parse(f.modifiedTime) <= (lf?.mtime || 0)) { state.files[rel] = { id: f.id, remoteModified: f.modifiedTime }; continue; }
      state.dirty = state.dirty.filter(r => r !== rel);
    }
    const bytes = await downloadBytes(f.id);
    if (state.dirty.includes(rel)) continue; // edited locally while downloading: keep the local edit, it uploads below
    const mt = Date.parse(f.modifiedTime);
    await putFile(rel, storeAs(rel, bytes), mt);
    state.files[rel] = { id: f.id, remoteModified: f.modifiedTime, lm: mt };
    pulled.push(rel); await saveState();
  }
  for (const rel of Object.keys(state.files)) {
    if (!seen.has(rel) && !state.dirty.includes(rel) && !state.deleted.includes(rel) && rel !== 'library.json') { await delFile(rel); delete state.files[rel]; pulled.push(rel); }
  }
  await saveState();
  if (pulled.length) emit('pulled', pulled);
  for (const rel of [...state.deleted]) {
    const st = state.files[rel];
    if (st && st.id) { const r = await gapi(`${API}/files/${st.id}`, { method: 'DELETE' }); if (!r.ok && r.status !== 404) throw new Error('delete ' + r.status); }
    delete state.files[rel]; state.deleted = state.deleted.filter(r => r !== rel); await saveState();
  }
  for (const rel of [...state.dirty]) {
    const before = (await getFile(rel))?.mtime || 0;
    const res = await upload(rel);
    if (res && res.id) state.files[rel] = { id: res.id, remoteModified: res.modifiedTime, lm: before };
    // only clear the flag if the file wasn't changed again while it was uploading
    const now = (await getFile(rel))?.mtime || 0;
    if (now === before) state.dirty = state.dirty.filter(r => r !== rel);
    await saveState();
  }
  emit('status', { state: 'synced', at: Date.now() });
}
async function runNow() {
  if (!active) return { ok: false };
  if (running) { again = true; return running; }
  running = (async () => {
    try {
      const run = async () => { do { again = false; await cycle(); } while (again); };
      if (navigator.locks) { let got = false; await navigator.locks.request('daftari-sync', { ifAvailable: true }, async l => { if (!l) return; got = true; await run(); }); if (!got) { schedule(15000); return { ok: true, busy: true }; } }
      else await run();
      return { ok: true };
    }
    catch (e) {
      if (e.code === 'need-scope' || (e.code === 'need-token' && needScope)) emit('status', { state: 'needscope', pending: state.dirty.length });
      else if (e.code === 'need-token') emit('status', { state: 'needtoken', pending: state.dirty.length });
      else emit('status', { state: navigator.onLine === false || /Failed to fetch|NetworkError/i.test(String(e.message)) ? 'offline' : 'error', message: String(e.message || e).slice(0, 300) });
      return { ok: false };
    } finally { running = null; }
  })();
  return running;
}
window.addEventListener('online', () => runNow());
window.addEventListener('beforeunload', e => { if (active && state.dirty.length && haveToken()) { runNow(); } });

// ---------------- file picking ----------------
function pickPdfs() {
  return new Promise(res => {
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'application/pdf,.pdf'; inp.multiple = true;
    inp.onchange = () => res([...inp.files]);
    inp.addEventListener('cancel', () => res([]));
    inp.click();
  });
}

// ---------------- search ----------------
const strip = s => String(s || '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ');
async function search(q) {
  q = String(q || '').trim().toLowerCase(); if (!q) return [];
  const out = [];
  for (const rel of await allKeys()) {
    if (!rel.startsWith('lectures/')) continue;
    let data; try { data = JSON.parse(asText((await getFile(rel)).data)); } catch { continue; }
    const id = rel.slice(9).replace(/\.json$/, '');
    for (const [pi, pg] of Object.entries(data.pages || {})) {
      const texts = [pg.note || '', ...(pg.items || []).filter(i => i.t === 'text').map(i => strip(i.html))];
      for (const t of texts) { const i = t.toLowerCase().indexOf(q); if (i >= 0) { out.push({ id, page: Number(pi), snippet: t.slice(Math.max(0, i - 40), i + q.length + 60) }); break; } }
      if (out.length > 60) return out;
    }
  }
  return out;
}

window.api = {
  loadLibrary: async () => { const f = await getFile('library.json'); try { const l = f ? JSON.parse(asText(f.data)) : null; if (l) { lastBackup = 0; backupLib(null, l); } return l; } catch { return null; } },
  saveLibrary: async lib => {
    let disk = null; try { const f = await getFile('library.json'); disk = f ? JSON.parse(asText(f.data)) : null; } catch { }
    const merged = mergeLibs(disk, lib);
    await backupLib(disk, merged);
    await putFile('library.json', JSON.stringify(merged)); markDirty('library.json');
    bc && bc.postMessage({ t: 'lib' });
    // tell the caller if the disk had lectures this tab didn't know about
    return Object.keys(merged.nodes || {}).length !== Object.keys(lib.nodes || {}).length ? merged : true;
  },
  listBackups: async () => {
    const out = [];
    for (const k of (await allKeys()).filter(k => k.startsWith('backups/lib-')).sort().reverse()) {
      try { const l = JSON.parse(asText((await getFile(k)).data)); out.push({ rel: k, at: Number(k.slice(12, -5)), lib: l }); } catch { }
    }
    return out;
  },
  listKeys: async prefix => (await allKeys()).filter(k => k.startsWith(prefix)),
  loadLecture: async id => { const f = await getFile('lectures/' + id + '.json'); try { return f ? JSON.parse(asText(f.data)) : { pages: {} }; } catch { return { pages: {} }; } },
  saveLecture: async (id, data) => { await putFile('lectures/' + id + '.json', JSON.stringify(data)); markDirty('lectures/' + id + '.json'); return true; },
  saveBlob: async (rel, bytes) => { await putFile(rel, bytes); markDirty(rel); return true; },
  loadBlob: async rel => { const f = await getFile(rel); return f ? new Uint8Array(f.data) : null; },
  loadFile: async rel => { const f = await getFile(rel); try { return f ? JSON.parse(asText(f.data)) : null; } catch { return null; } },
  saveFile: async (rel, obj) => { await putFile(rel, JSON.stringify(obj)); markDirty(rel); return true; },
  deleteLecture: async id => { for (const rel of ['lectures/' + id + '.json', 'pdfs/' + id + '.pdf', 'cards/' + id + '.json']) { const ex = await getFile(rel); await delFile(rel); if (ex) markDeleted(rel); } await delFile('thumbs/' + id + '.png'); return true; },
  pickPdfs,
  addPdf: async (file, id) => { await putFile('pdfs/' + id + '.pdf', new Uint8Array(await file.arrayBuffer())); markDirty('pdfs/' + id + '.pdf'); return true; },
  readPdf: async id => { const f = await getFile('pdfs/' + id + '.pdf'); return f ? new Uint8Array(f.data) : null; },
  getThumb: async id => (await getFile('thumbs/' + id + '.png'))?.data || null,
  saveThumb: async (id, url) => { await putFile('thumbs/' + id + '.png', url); return true; },
  search,
  pathForFile: f => f,
  authStatus: async () => ({ configured: true, signedIn: !!profile, email: profile?.email || null, name: profile?.name || null, picture: profile?.picture || null }),
  login, logout,
  syncNow: async () => { if (needScope && profile) { const r = await login(); if (!r.ok && r.error !== 'scope') emit('status', { state: 'needscope' }); return r; } if (!haveToken() && profile) { const r = await requestToken(false); if (r.ok && !active) return startSync(); } return runNow(); },
  openData: null,
  version: async () => 'web',
  onSyncStatus: cb => listeners.status.push(cb),
  onPulled: cb => listeners.pulled.push(cb),
  _resume: () => { if (profile) startSync(); }
};
