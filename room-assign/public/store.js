// 저장소: Firebase(Firestore) 또는 미리보기용 가짜 서버(이 브라우저 localStorage)
// 구조
//   access/main                     { owner, emails:[] }   — 사용할 수 있는 계정
//   years/{학년도}                  { updatedAt }
//   years/{학년도}/terms/{학기}     { periods, grades, rooms, lessons, useSpecial, result, updatedAt, by }
//                                   — 학기 하나의 자료(시간표 · 교실 · 수업 · 배치 결과)를 문서 하나에 모두 담음
const Store = (() => {
  'use strict';
  const CFG = window.FIREBASE_CONFIG;
  const forceMock = new URLSearchParams(location.search).has('mock');
  const clone = o => o === undefined ? undefined : JSON.parse(JSON.stringify(o));

  // ───────────── 가짜 서버 ─────────────
  function mockApi() {
    const KEY = 'room-assign-mock';
    const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
    const save = db => localStorage.setItem(KEY, JSON.stringify(db));
    const user = { email: 'preview@example.com', name: '미리보기 사용자' };
    const later = v => new Promise(r => setTimeout(() => r(clone(v)), 20));
    return {
      mode: 'mock',
      onUser(cb) { setTimeout(() => cb(user), 0); },
      async signIn() {}, async signOut() {},
      async getAccess() { const db = load(); return later(db.access || { owner: user.email, emails: [] }); },
      async setAccess(emails) { const db = load(); db.access = { owner: user.email, emails }; save(db); },
      async listYears() { return later(Object.keys(load().years || {}).sort()); },
      async listTerms(y) { return later(Object.keys(load().years?.[y] || {}).sort()); },
      async getTerm(y, t) { return later(load().years?.[y]?.[t] || null); },
      async setTerm(y, t, d) {
        const db = load(); db.years ||= {}; db.years[y] ||= {};
        db.years[y][t] = { ...clone(d), updatedAt: Date.now(), by: user.email }; save(db);
      },
    };
  }

  // ───────────── Firebase ─────────────
  async function fbApi() {
    const V = '11.0.2', base = `https://www.gstatic.com/firebasejs/${V}/`;
    const [{ initializeApp }, A, F] = await Promise.all([import(base + 'firebase-app.js'), import(base + 'firebase-auth.js'), import(base + 'firebase-firestore.js')]);
    const app = initializeApp(CFG);
    const auth = A.getAuth(app);
    let db;
    try { db = F.initializeFirestore(app, { localCache: F.persistentLocalCache({ tabManager: F.persistentMultipleTabManager() }) }); }
    catch { db = F.initializeFirestore(app, {}); }
    const { doc, collection, getDoc, getDocs, setDoc, updateDoc, writeBatch } = F;
    const me = () => (auth.currentUser?.email || '').toLowerCase();
    const T = (y, t) => doc(db, 'years', String(y), 'terms', String(t));
    return {
      mode: 'firebase',
      onUser(cb) { A.onAuthStateChanged(auth, u => cb(u ? { email: u.email.toLowerCase(), name: u.displayName || u.email } : null)); },
      async signIn() { const p = new A.GoogleAuthProvider(); p.setCustomParameters({ prompt: 'select_account' }); await A.signInWithPopup(auth, p); },
      async signOut() { await A.signOut(auth); },
      async getAccess() {
        const ref = doc(db, 'access', 'main');
        const s = await getDoc(ref);
        if (s.exists()) return s.data();
        // 처음 한 번: 로그인한 사람이 주인이 됨(보안 규칙). 이미 있는데 등록 안 된 계정이면 권한 오류
        const d = { owner: me(), emails: [] };
        await setDoc(ref, d);
        return d;
      },
      async setAccess(emails) { await updateDoc(doc(db, 'access', 'main'), { emails }); },
      async listYears() { return (await getDocs(collection(db, 'years'))).docs.map(d => d.id).sort(); },
      async listTerms(y) { return (await getDocs(collection(db, 'years', String(y), 'terms'))).docs.map(d => d.id).sort(); },
      async getTerm(y, t) { const s = await getDoc(T(y, t)); return s.exists() ? s.data() : null; },
      async setTerm(y, t, d) {
        const now = Date.now(), b = writeBatch(db);
        b.set(doc(db, 'years', String(y)), { updatedAt: now }, { merge: true });
        b.set(T(y, t), { ...clone(d), updatedAt: now, by: me() });
        await b.commit();
      },
    };
  }

  let api = null;
  async function init() {
    api = (!CFG || !CFG.apiKey || forceMock) ? mockApi() : await fbApi();
    return api;
  }
  return { init, get api() { return api; } };
})();
