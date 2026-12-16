// 저장소: 구글 시트(Apps Script 웹 앱) 또는 미리보기용 가짜 서버(이 브라우저 localStorage)
// 학년도마다 자료(시간표 · 교실 · 신청 · 배치 결과 · 특별실)를 통째로 JSON 하나로 저장
const Store = (() => {
  'use strict';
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

  // ───────────── 구글 시트 (Apps Script 웹 앱) ─────────────
  // 요청은 모두 POST(text/plain)로 보내요: 브라우저의 사전 확인(preflight) 없이 Apps Script에 바로 닿아요
  function sheetApi() {
    const K_URL = 'ra-sheet-url', K_KEY = 'ra-sheet-key';
    let url = (window.SHEET_URL || '').trim() || localStorage.getItem(K_URL) || '';
    let key = localStorage.getItem(K_KEY) || '';
    let cb = () => {};
    async function call(action, body = {}, k = key, u = url) {
      if (!u) throw new Error('시트 주소가 없어요');
      let res;
      try { res = await fetch(u, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ ...body, action, key: k }), redirect: 'follow' }); }
      catch { throw new Error('시트에 연결하지 못했어요. 주소와 인터넷 연결을 확인해 주세요'); }
      let j; try { j = await res.json(); } catch { throw new Error('시트 주소가 맞는지 확인해 주세요 (웹 앱 URL, 액세스: 모든 사용자)'); }
      if (!j.ok) { const e = new Error(j.error || '시트에서 오류가 났어요'); e.auth = !!j.auth; throw e; }
      return j;
    }
    const user = () => ({ email: '관리자', name: '관리자' });
    return {
      mode: 'sheet',
      get needUrl() { return !(window.SHEET_URL || '').trim(); },
      get url() { return url; },
      onUser(f) {
        cb = f;
        if (!url || !key) { setTimeout(() => cb(null), 0); return; }
        call('ping').then(() => cb(user())).catch(() => cb(null));
      },
      async signIn({ url: u, key: k }) {
        u = (u || url || '').trim(); k = (k || '').trim();
        if (!/^https:\/\/script\.google(usercontent)?\.com\//.test(u)) throw new Error('Apps Script 웹 앱 URL(https://script.google.com/…/exec)을 넣어 주세요');
        if (!k) throw new Error('비밀번호를 넣어 주세요');
        await call('ping', {}, k, u);
        url = u; key = k;
        if (!(window.SHEET_URL || '').trim()) localStorage.setItem(K_URL, u);
        localStorage.setItem(K_KEY, k);
        cb(user());
      },
      async signOut() { key = ''; localStorage.removeItem(K_KEY); cb(null); },
      async getAccess() { return { owner: '관리자', emails: [] }; },
      async setAccess() {},
      async listYears() { return (await call('years')).years; },
      async listTerms(y) { return (await call('get', { year: y })).data ? ['기본'] : []; },
      async getTerm(y) { return (await call('get', { year: y })).data || null; },
      async setTerm(y, t, d) { await call('set', { year: y, data: { ...clone(d), updatedAt: Date.now() } }); },
    };
  }

  let api = null;
  async function init() {
    api = (forceMock || window.FORCE_MOCK) ? mockApi() : sheetApi();
    return api;
  }
  return { init, get api() { return api; } };
})();
