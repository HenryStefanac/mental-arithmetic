// Storage: games are kept in this browser's IndexedDB first (works offline),
// then uploaded to Firestore when signed in. Games from other devices are
// downloaded incrementally (only documents newer than the last sync).
import { firebaseConfig } from './config.js?v=6b14a849';

const FIREBASE = 'https://www.gstatic.com/firebasejs/12.6.0';
export const LOCAL = 'local';

// ---------------------------------------------------------------------------
// IndexedDB
let dbp = null;
function idb() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const r = indexedDB.open('mental-arithmetic', 1);
    r.onupgradeneeded = () => {
      const db = r.result;
      const games = db.createObjectStore('games', { keyPath: 'k' });
      games.createIndex('owner', 'owner');
      db.createObjectStore('meta', { keyPath: 'owner' });
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  return dbp;
}
function tx(store, mode, fn) {
  return idb().then(db => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let out;
    Promise.resolve(fn(s)).then(v => { out = v; });
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}
const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export async function allRecords(owner) {
  return tx('games', 'readonly', s => req(s.index('owner').getAll(owner)));
}
export async function allGames(owner) {
  return (await allRecords(owner)).map(r => r.game).sort((a, b) => a.start - b.start);
}
export async function putGames(owner, games, synced) {
  // JSON round trip drops `undefined` fields, which Firestore rejects.
  const clean = games.map(g => JSON.parse(JSON.stringify(g)));
  return tx('games', 'readwrite', s => { for (const g of clean) s.put({ k: owner + '/' + g.id, owner, id: g.id, synced: synced ? 1 : 0, game: g }); });
}
export async function hasGame(owner, id) {
  return tx('games', 'readonly', s => req(s.get(owner + '/' + id))).then(Boolean);
}
async function clearOwner(owner) {
  const recs = await allRecords(owner);
  return tx('games', 'readwrite', s => { for (const r of recs) s.delete(r.k); });
}
async function getMeta(owner) {
  return (await tx('meta', 'readonly', s => req(s.get(owner)))) || { owner, epoch: 0, lastSt: 0 };
}
async function setMeta(m) { return tx('meta', 'readwrite', s => { s.put(m); }); }

// ---------------------------------------------------------------------------
// Preferences (practice settings + heatmap options), kept in localStorage and
// copied to the account so they follow you between devices.
const PREFS_KEY = 'ma.prefs';
export function loadPrefs() {
  try { return JSON.parse(localStorage.getItem(PREFS_KEY)) || null; } catch { return null; }
}
export function savePrefsLocal(p) {
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(p)); } catch { /* storage full or blocked */ }
}

// ---------------------------------------------------------------------------
// Cloud (Firebase). Loaded only when js/config.js has a config.
export const cloudConfigured = !!(firebaseConfig && firebaseConfig.apiKey);
let fb = null;       // { auth, fs, mod: {...} }
let user = null;
const listeners = new Set();

export function onUser(fn) { listeners.add(fn); }
export function currentUser() { return user; }
export function owner() { return user ? user.uid : LOCAL; }

export async function initCloud() {
  if (!cloudConfigured) { listeners.forEach(fn => fn(null)); return; }
  const [appM, authM, fsM] = await Promise.all([
    import(`${FIREBASE}/firebase-app.js`),
    import(`${FIREBASE}/firebase-auth.js`),
    import(`${FIREBASE}/firebase-firestore.js`),
  ]);
  const app = appM.initializeApp(firebaseConfig);
  fb = { auth: authM.getAuth(app), fs: fsM.getFirestore(app), A: authM, F: fsM };
  await new Promise(resolve => {
    let first = true;
    fb.A.onAuthStateChanged(fb.auth, u => {
      user = u ? { uid: u.uid, name: u.displayName || '', email: u.email || '' } : null;
      listeners.forEach(fn => fn(user));
      if (first) { first = false; resolve(); }
    });
  });
}

export async function signIn() {
  if (!fb) return;
  await fb.A.signInWithPopup(fb.auth, new fb.A.GoogleAuthProvider());
}
export async function signOutUser() { if (fb) await fb.A.signOut(fb.auth); }

// Upload anything not yet in the cloud, then download what's new.
let syncing = null;
export function sync(onPrefs) {
  if (!fb || !user) return Promise.resolve({ pushed: 0, pulled: 0 });
  if (syncing) return syncing;
  syncing = doSync(onPrefs).finally(() => { syncing = null; });
  return syncing;
}

async function doSync(onPrefs) {
  const { F, fs } = fb;
  const uid = user.uid;
  // Pull the account document first: it carries the erase counter and prefs.
  const udoc = await F.getDoc(F.doc(fs, 'users', uid));
  const remote = udoc.exists() ? udoc.data() : {};
  let meta = await getMeta(uid);
  const epoch = remote.epoch || 0;
  if (epoch !== meta.epoch) {
    // History was erased from another device: start over from the cloud copy.
    await clearOwner(uid);
    meta = { owner: uid, epoch, lastSt: 0 };
  }
  // Push.
  const pending = (await allRecords(uid)).filter(r => !r.synced);
  for (const r of pending) {
    await F.setDoc(F.doc(fs, 'users', uid, 'games', r.id), { ...r.game, st: F.serverTimestamp() });
    await putGames(uid, [r.game], true);
  }
  // Pull (>= so documents sharing the boundary timestamp aren't missed; duplicates just overwrite).
  const q = F.query(F.collection(fs, 'users', uid, 'games'),
    F.where('st', '>=', F.Timestamp.fromMillis(meta.lastSt)), F.orderBy('st'));
  const snap = await F.getDocs(q);
  const pulled = [];
  let maxSt = meta.lastSt;
  snap.forEach(d => {
    const data = d.data();
    if (data.st) maxSt = Math.max(maxSt, data.st.toMillis());
    delete data.st;
    pulled.push(data);
  });
  if (pulled.length) await putGames(uid, pulled, true);
  await setMeta({ owner: uid, epoch, lastSt: maxSt });
  if (remote.prefs && onPrefs) onPrefs(remote.prefs);
  return { pushed: pending.length, pulled: pulled.length };
}

let prefsTimer = null;
export function savePrefsCloud(p) {
  if (!fb || !user) return;
  clearTimeout(prefsTimer);
  const uid = user.uid;
  prefsTimer = setTimeout(() => {
    fb.F.setDoc(fb.F.doc(fb.fs, 'users', uid), { prefs: p }, { merge: true }).catch(e => console.warn('prefs save failed', e));
  }, 1500);
}

export async function pendingCount() {
  return (await allRecords(owner())).filter(r => !r.synced).length;
}

// Save a finished game locally, then try to upload it.
export async function saveGame(game) {
  await putGames(owner(), [game], false);
  if (user) sync().catch(e => console.warn('sync failed', e));
}

// Move games saved on this device before signing in into the account.
export async function adoptLocalGames() {
  if (!user) return 0;
  const recs = await allRecords(LOCAL);
  if (!recs.length) return 0;
  await putGames(user.uid, recs.map(r => r.game), false);
  await clearOwner(LOCAL);
  await sync();
  return recs.length;
}
export async function localGameCount() { return (await allRecords(LOCAL)).length; }

// Erase every game for the current owner, here and in the cloud.
export async function eraseAll() {
  const o = owner();
  if (fb && user) {
    const { F, fs } = fb;
    const snap = await F.getDocs(F.collection(fs, 'users', o, 'games'));
    let batch = F.writeBatch(fs), n = 0;
    for (const d of snap.docs) {
      batch.delete(d.ref);
      if (++n % 400 === 0) { await batch.commit(); batch = F.writeBatch(fs); }
    }
    await batch.commit();
    await F.setDoc(F.doc(fs, 'users', o), { epoch: F.increment(1) }, { merge: true });
    const after = await F.getDoc(F.doc(fs, 'users', o));
    await clearOwner(o);
    await setMeta({ owner: o, epoch: after.data().epoch || 0, lastSt: 0 });
    return;
  }
  await clearOwner(o);
}
