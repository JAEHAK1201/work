// 선택과목 교실 배치 엔진
// - 수업 하나 = 선생님 · 학년 · 블록(A, B, C … 시간표에 적은 알파벳). 수업은 그 블록의 모든 시간에 같은 교실을 씀(수업-교실 고정)
// - 같은 시간에 한 교실은 한 수업만 (2·3학년 블록 시간이 겹치면 두 학년이 교실을 나눠 가짐)
// - 한 수업(같은 신청 칸의 여러 블록)은 한 교실을 통째로 씀: 묶음째로 배치하고, 묶음째로 못 넣을 때만 블록마다 나눠요
// - 점수: 배정된 수업 수 ≫ 한 수업 한 교실 > 신청 교실 > 신청 교실과 같은 층 > 같은 선생님은 같은 교실
// - 학급 교실은 그 교실을 신청한 수업에만 쓰고(비어 있는 시간일 때), 나머지는 못 넣은 수업의 대안으로만 알려 줌
//   (학급 교실은 그 학년이 선택과목 블록이거나 수업이 없는 시간에만 비어 있음)
const Solver = (() => {
  'use strict';
  const DAYS = ['월', '화', '수', '목', '금'];
  const BLOCKS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');   // 블록 이름은 알파벳 한 글자
  const GRADES = ['2', '3'];
  const FLOORS = ['3', '4', '5'];
  const W = { ASSIGN: 1000, GROUP: 900, ROOM: 100, FLOOR: 20, SAME: 4 };
  const isBlock = v => typeof v === 'string' && /^[A-Z]$/.test(v);
  const rnd = n => (Math.random() * n) | 0;
  function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; }
  const byName = (a, b) => String(a).localeCompare(String(b), 'ko', { numeric: true });

  function slotList(P) { const out = []; DAYS.forEach(d => { for (let p = 1; p <= P; p++) out.push(d + p); }); return out; }
  const slotOrder = P => { const m = new Map(); slotList(P).forEach((s, i) => m.set(s, i)); return m; };

  // 학년별 블록 시간 { '2': { A:['월2','목1'], … }, '3': {…} }
  function blockSlots(D) {
    const all = slotList(D.periods || 7), out = {};
    GRADES.forEach(g => {
      const grid = D.grades?.[g]?.grid || {};
      out[g] = {}; BLOCKS.forEach(b => out[g][b] = []);
      all.forEach(s => { const v = grid[s] || ''; if (isBlock(v)) out[g][v].push(s); });
    });
    return out;
  }
  function homerooms(D) {
    const out = [];
    GRADES.forEach(g => { const G = D.grades?.[g]; for (let k = 1; k <= (+G?.classes || 0); k++) out.push({ id: `home-${g}-${k}`, name: `${g}-${k}`, floor: String(G.floors?.[k] || G.floor || ''), home: g }); });
    return out;
  }
  // 학급 교실이 그 시간에 비는가: 그 학년이 선택과목 블록이거나 수업이 없을 때만 (학급 수업·기타 시간엔 사용 불가)
  function homeFree(D, g, s) { const v = D.grades?.[g]?.grid?.[s] || ''; return isBlock(v) || v === '-'; }
  // ⑤ 교실 시간표에 직접 적은 내용(특별실 사용 등) — 그 시간엔 그 교실을 못 씀
  // ⑤ 특별실 수업: 분반이 2·3학년 블록 글자면 그 블록 시간, 아니면 직접 고른 시간
  function spSlots(D, e) {
    const ban = String(e.ban || '').trim();
    if (GRADES.includes(String(e.grade)) && ban && /^[A-Za-z][A-Za-z\s,·]*$/.test(ban)) {
      const bs = blockSlots(D), bl = [...new Set(ban.toUpperCase().match(/[A-Z]/g))];
      return [...new Set(bl.flatMap(b => bs[e.grade][b] || []))];
    }
    return e.slots || [];
  }
  const spAt = (D, rid, s) => (D.special || []).filter(e => e.room === rid && spSlots(D, e).includes(s));
  const noteAt = (D, rid, s) => D.notes?.[rid]?.[s] || spAt(D, rid, s).map(e => e.subject || '특별실 수업').join(', ');

  function prep(D) {
    const bs = blockSlots(D);
    const rooms = (D.rooms || []).map(r => ({ ...r }));
    const homes = homerooms(D);
    const byId = new Map([...rooms, ...homes].map(r => [r.id, r]));
    const lessons = (D.lessons || []).map(l => ({ ...l, slots: bs[l.grade]?.[l.block] || [] }));
    return { bs, rooms, homes, byId, lessons };
  }
  // 희망 층: 직접 고른 층, 없으면 희망 교실이 있는 층
  const wantFloor = (l, byId) => l.prefFloor || byId.get(l.prefRoom)?.floor || '';

  function value(l, r, byId) {
    if (!r) return 0;
    let v = W.ASSIGN;
    if (l.prefRoom && r.id === l.prefRoom) v += W.ROOM;
    // 신청 교실과 같은 층이면 그다음으로 좋음 (3층 교실을 신청했으면 다른 3층 교실도 괜찮다고 봄)
    const want = l.prefFloor || byId.get(l.prefRoom)?.floor;
    if (want && r.floor === want) v += W.FLOOR;
    return v;
  }
  // 이 교실을 자동 배치에 쓸 수 있는가: 일반 교과교실, 또는 (특별실을 쓰기로 했거나 그 특별실을 희망한 수업)
  const usable = (D, l, r) => r.home ? r.id === l.prefRoom : (!r.special || D.useSpecial || r.id === l.prefRoom);

  // ───────────── 자동 배치 ─────────────
  // locked: { 수업id: {시간: 교실id} | null } — 손으로 정했거나 대안을 적용한 수업은 그대로 둠
  function solve(D, { locked = {}, ms = 1000 } = {}) {
    const P0 = prep(D), { byId, lessons } = P0;
    // 신청한 수업이 있는 학급 교실도 후보에 넣음 (학급 수업 시간은 막아 둠)
    const wantedHomes = P0.homes.filter(h => lessons.some(l => l.prefRoom === h.id));
    const rooms = [...P0.rooms, ...wantedHomes];
    const order = slotOrder(D.periods || 7), S = order.size, R = rooms.length;
    const rIdx = new Map(rooms.map((r, i) => [r.id, i]));
    const occ = new Int32Array(Math.max(1, R * S)).fill(-1);   // -1 비어 있음, -2 고정 수업, 0~ 수업 번호
    const out = {};
    rooms.forEach((r, ri) => order.forEach((si, s) => { if ((r.home && !homeFree(D, r.home, s)) || noteAt(D, r.id, s)) occ[ri * S + si] = -2; }));
    Object.entries(locked).forEach(([id, by]) => {
      out[id] = by || null;
      Object.entries(by || {}).forEach(([s, rid]) => { const ri = rIdx.get(rid); if (ri !== undefined && order.has(s)) occ[ri * S + order.get(s)] = -2; });
    });
    const L = lessons.filter(l => !(l.id in locked));
    L.filter(l => !l.slots.length).forEach(l => out[l.id] = null);
    const Lx = L.filter(l => l.slots.length), n = Lx.length;
    const sl = Lx.map(l => l.slots.map(s => order.get(s)));
    const val = Lx.map(l => rooms.map(r => value(l, r, byId)));
    const okRoom = Lx.map(l => rooms.map(r => usable(D, l, r)));
    // 한 수업(같은 신청 칸의 여러 블록)은 한 교실: 묶음을 한 덩어리로 배치해요 (신청 교실보다 우선)
    // 묶음 안의 시간이 서로 겹치면 한 교실에 못 들어가니 블록마다 따로 다뤄요
    const gkey = l => l.cell || `${l.prefRoom}|${l.teacher}|${l.grade}|${l.subject}`;
    const lockedRoom = new Map();   // 묶음 중 고정된 블록이 쓰는 교실 → 나머지도 그 교실이면 좋음
    lessons.forEach(l => { const by = locked[l.id]; if (!by) return; const rs = new Set(Object.values(by)); if (rs.size === 1 && rIdx.has([...rs][0])) lockedRoom.set(gkey(l), rIdx.get([...rs][0])); });
    const byKey = new Map(); Lx.forEach((l, i) => { const k = gkey(l); if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push(i); });
    const U = [];
    byKey.forEach((mem, k) => {
      const all = mem.flatMap(i => sl[i]);
      if (new Set(all).size === all.length) U.push({ mem, k }); else mem.forEach(i => U.push({ mem: [i], k }));
    });
    const m = U.length;
    const usl = U.map(u => u.mem.flatMap(i => sl[i]));
    const cands = U.map(u => rooms.map((r, i) => i).filter(r => u.mem.every(i => okRoom[i][r])));
    const uval = U.map(u => rooms.map((r, ri) => u.mem.reduce((t, i) => t + val[i][ri], 0) + (lockedRoom.get(u.k) === ri ? W.GROUP * u.mem.length : 0)));
    const maxVal = uval.map((v, u) => Math.max(0, ...cands[u].map(r => v[r])));
    const pref = U.map(u => { const p = Lx[u.mem[0]].prefRoom; return rIdx.has(p) ? rIdx.get(p) : -1; });
    const tk = U.map(u => (Lx[u.mem[0]].teacher || '').trim());
    const base = occ.slice();
    const a = new Int32Array(m).fill(-1);
    const free = (u, r) => { for (const s of usl[u]) if (occ[r * S + s] !== -1) return false; return true; };
    const place = (u, r) => { a[u] = r; for (const s of usl[u]) occ[r * S + s] = u; };
    const unplace = u => { const r = a[u]; if (r < 0) return; for (const s of usl[u]) if (occ[r * S + s] === u) occ[r * S + s] = -1; a[u] = -1; };
    function total() {
      let t = 0; const same = new Map();
      for (let u = 0; u < m; u++) {
        if (a[u] < 0) continue;
        t += uval[u][a[u]];
        if (tk[u]) { const k = tk[u] + '|' + a[u]; same.set(k, (same.get(k) || 0) + 1); }
      }
      same.forEach(c => t += W.SAME * (c - 1));
      return t;
    }
    function bestFree(u) {
      let best = -1, bv = -1;
      for (const r of cands[u]) {
        if (!free(u, r)) continue;
        let v = uval[u][r] + Math.random();
        if (tk[u]) for (let k = 0; k < m; k++) if (k !== u && a[k] === r && tk[k] === tk[u]) { v += W.SAME; break; }
        if (v > bv) { bv = v; best = r; }
      }
      return best;
    }
    const fillEmpty = () => { for (let u = 0; u < m; u++) if (a[u] < 0) { const b = bestFree(u); if (b >= 0) place(u, b); } };
    function greedy() {
      occ.set(base); a.fill(-1);
      const ord = shuffle([...Array(m).keys()]).sort((x, y) => (cands[x].length - cands[y].length) || (usl[y].length - usl[x].length) || ((pref[y] >= 0) - (pref[x] >= 0)));
      ord.forEach(u => { const b = bestFree(u); if (b >= 0) place(u, b); });
    }

    const t0 = performance.now();
    let bestScore = -1, bestA = null, rounds = 0;
    while (m && (rounds === 0 || performance.now() - t0 < ms)) {
      rounds++;
      greedy();
      let cur = total(); if (cur > bestScore) { bestScore = cur; bestA = a.slice(); }
      let T = 60;
      const iters = 3000 + m * 150;
      for (let it = 0; it < iters; it++) {
        let u = rnd(m);
        if (Math.random() < 0.6) {   // 못 넣었거나 희망과 다른 수업을 주로 건드림
          const bad = []; for (let k = 0; k < m; k++) if (a[k] < 0 || uval[k][a[k]] < maxVal[k]) bad.push(k);
          if (bad.length) u = bad[rnd(bad.length)];
        }
        const cs = cands[u]; if (!cs.length) continue;
        const r = (pref[u] >= 0 && Math.random() < 0.35 && cs.includes(pref[u])) ? pref[u] : cs[rnd(cs.length)];
        if (r === a[u]) continue;
        // 그 교실을 그 시간에 쓰는 수업들을 밀어내고 들어감 (고정 수업이 있으면 못 감)
        const K = new Set(); let blocked = false;
        for (const s of usl[u]) { const o = occ[r * S + s]; if (o === -2) { blocked = true; break; } if (o >= 0 && o !== u) K.add(o); }
        if (blocked) continue;
        const before = a.slice();
        unplace(u); K.forEach(unplace); place(u, r);
        shuffle([...K]).forEach(k => { const b = bestFree(k); if (b >= 0) place(k, b); });
        fillEmpty();
        const nw = total();
        if (nw >= cur || Math.random() < Math.exp((nw - cur) / T)) {
          cur = nw; if (cur > bestScore) { bestScore = cur; bestA = a.slice(); }
        } else {   // 되돌리기
          for (let k = 0; k < m; k++) if (a[k] !== before[k]) unplace(k);
          for (let k = 0; k < m; k++) if (a[k] !== before[k] && before[k] >= 0) place(k, before[k]);
        }
        T = Math.max(2, T * 0.9993);
      }
      if (performance.now() - t0 > ms) break;
    }
    occ.set(base); a.fill(-1);
    if (bestA) bestA.forEach((r, u) => { if (r >= 0) place(u, r); });
    const roomOf = new Int32Array(n).fill(-1);
    U.forEach((u, ui) => { if (a[ui] >= 0) u.mem.forEach(i => roomOf[i] = a[ui]); });
    // 묶음째로는 못 넣은 수업만 마지막에 블록마다 따로 넣어 봐요 (안 넣는 것보다는 나눠 쓰는 게 나음)
    U.forEach((u, ui) => {
      if (a[ui] >= 0) return;
      u.mem.forEach(i => {
        let best = -1, bv = -1;
        rooms.forEach((_, r) => {
          if (!okRoom[i][r] || !sl[i].every(s => occ[r * S + s] === -1)) return;
          const v = val[i][r] + (u.mem.some(j => j !== i && roomOf[j] === r) || lockedRoom.get(u.k) === r ? W.GROUP : 0);
          if (v > bv) { bv = v; best = r; }
        });
        if (best >= 0) { roomOf[i] = best; sl[i].forEach(s => occ[best * S + s] = -3); }
      });
    });
    Lx.forEach((l, i) => {
      if (roomOf[i] < 0) { out[l.id] = null; return; }
      const by = {}; l.slots.forEach(s => by[s] = rooms[roomOf[i]].id); out[l.id] = by;
    });
    return { assign: out, rounds };
  }

  // ───────────── 결과 풀이 · 대안 ─────────────
  function analyze(D, assign) {
    const P = prep(D), { byId, lessons, rooms, homes } = P;
    const lById = new Map(lessons.map(l => [l.id, l]));
    const occ = new Map();   // 교실id → Map(시간 → 수업id)
    const clash = [];
    lessons.forEach(l => {
      Object.entries(assign?.[l.id] || {}).forEach(([s, rid]) => {
        if (!occ.has(rid)) occ.set(rid, new Map());
        const m = occ.get(rid);
        if (m.has(s) && m.get(s) !== l.id) clash.push({ rid, s, a: m.get(s), b: l.id });
        m.set(s, l.id);
      });
    });
    const lab = id => { const l = lById.get(id); return l ? `${l.grade}학년 ${l.block} ${l.teacher || ''}`.trim() : '?'; };
    const isFree = (r, s, self) => { const o = occ.get(r.id)?.get(s); return (!o || o === self) && (!r.home || homeFree(D, r.home, s)) && !noteAt(D, r.id, s); };
    // 이 교실을 이 수업이 쓸 때 걸리는 시간들 [{s, why}]
    function conflictsFor(r, l) {
      return l.slots.map(s => {
        const o = occ.get(r.id)?.get(s);
        if (o && o !== l.id) return { s, why: lab(o) };
        if (r.home && !homeFree(D, r.home, s)) return { s, why: '학급 수업' };
        const nt = noteAt(D, r.id, s); if (nt) return { s, why: nt === '/' ? '사용 안 함' : `'${nt}'` };
        return null;
      }).filter(Boolean);
    }

    const rows = lessons.map(l => {
      const by = assign?.[l.id] || null;
      const ids = by ? [...new Set(Object.values(by))] : [];
      const rs = ids.map(id => byId.get(id) || { id, name: '(지운 교실)', floor: '', gone: true });
      const want = wantFloor(l, byId);
      let status;
      if (!ids.length) status = 'none';
      else if (ids.length > 1) status = 'split';
      else if (l.prefRoom && ids[0] === l.prefRoom) status = 'pref';
      else if (rs[0].home) status = 'home';
      else if (want && rs[0].floor === want) status = 'floor';
      else if (!l.prefRoom && !l.prefFloor) status = 'any';
      else status = 'other';
      // 희망 교실을 못 받은 까닭
      let note = '';
      if (l.prefRoom && !ids.includes(l.prefRoom)) {
        const pr = byId.get(l.prefRoom);
        if (!pr) note = '신청 교실이 교실 목록에 없어요';
        else {
          const cf = conflictsFor(pr, l);
          note = cf.length ? `신청 ${pr.name}: ` + cf.slice(0, 2).map(c => `${c.s} ${c.why}`).join(', ') + (cf.length > 2 ? ` 외 ${cf.length - 2}` : '')
            : (ids.length ? '' : `신청 ${pr.name}은 비어 있어요`);
        }
      }
      return { l, by, rooms: rs, status, note, want };
    });

    // 못 넣은 수업의 대안
    const alts = {};
    rows.filter(x => x.status === 'none').forEach(({ l, want }) => {
      const res = { home: [], whole: [], splits: [], reason: '' };
      if (!l.slots.length) { res.reason = `${l.grade}학년 시간표에 ${l.block}블록 시간이 없어요`; alts[l.id] = res; return; }
      const dist = r => !want ? (r.floor ? 1 : 2) : !r.floor ? 3 : Math.abs(+r.floor - +want);
      // 1) 통째로 비는 교실 (자동 배치에서 뺀 특별실 등)
      res.whole = rooms.filter(r => l.slots.every(s => isFree(r, s, l.id))).sort((x, y) => dist(x) - dist(y) || byName(x.name, y.name)).slice(0, 4);
      // 2) 빈 학급 교실
      res.home = homes.filter(h => l.slots.every(s => isFree(h, s, l.id))).sort((x, y) => dist(x) - dist(y) || byName(x.name, y.name)).slice(0, 6);
      // 3) 나눠 쓰기: 시간에 따라 교실 두 곳
      const pool = [...rooms, ...homes].map(r => ({ r, f: new Set(l.slots.filter(s => isFree(r, s, l.id))) })).filter(x => x.f.size && x.f.size < l.slots.length);
      const pen = r => (r.home ? 40 : 0) + (r.special && r.id !== l.prefRoom ? 8 : 0) + dist(r) * 5 - (r.id === l.prefRoom ? 30 : 0);
      const cand = [];
      for (let i = 0; i < pool.length; i++) for (let j = i + 1; j < pool.length; j++) {
        const A = pool[i], B = pool[j];
        if (!l.slots.every(s => A.f.has(s) || B.f.has(s))) continue;
        const [X, Y] = (A.f.size > B.f.size || (A.f.size === B.f.size && pen(A.r) <= pen(B.r))) ? [A, B] : [B, A];
        const by = {}; l.slots.forEach(s => by[s] = X.f.has(s) ? X.r.id : Y.r.id);
        const ny = l.slots.filter(s => by[s] === Y.r.id).length;
        cand.push({ by, rooms: [X.r, Y.r], score: pen(X.r) + pen(Y.r) + ny * 3 + (X.r.floor && X.r.floor === Y.r.floor ? 0 : 4) });
      }
      res.splits = cand.sort((x, y) => x.score - y.score).slice(0, 5);
      // 까닭
      const per = l.slots.map(s => ({ s, n: rooms.filter(r => usable(D, l, r) && isFree(r, s, l.id)).length }));
      const zero = per.filter(x => !x.n).map(x => x.s);
      res.reason = zero.length ? `${zero.join(' · ')}에 비어 있는 교과교실이 없어요`
        : '시간마다 비어 있는 교실이 달라서 한 교실로 고정할 수 없어요';
      alts[l.id] = res;
    });

    const st = { total: lessons.length, placed: 0, pref: 0, prefWant: 0, floor: 0, floorWant: 0, alt: 0, none: 0 };
    rows.forEach(x => {
      if (x.status === 'none') st.none++;
      else if (x.status === 'home' || x.status === 'split') st.alt++;
      else st.placed++;
      if (x.l.prefRoom) { st.prefWant++; if (x.status === 'pref') st.pref++; }
      if (x.want) { st.floorWant++; if (x.rooms.length && x.rooms.every(r => r.floor === x.want)) st.floor++; }
    });
    return { P, rows, alts, occ, clash, stats: st, lab, conflictsFor, lById };
  }

  // 시간마다 필요한 교실 수와 쓸 수 있는 교과교실 수
  function capacity(D) {
    const P = prep(D), order = slotOrder(D.periods || 7);
    const need = new Map(), specialWanted = new Map();
    P.lessons.forEach(l => l.slots.forEach(s => {
      need.set(s, (need.get(s) || 0) + 1);
      const r = P.byId.get(l.prefRoom);
      if (r?.special) { if (!specialWanted.has(s)) specialWanted.set(s, new Set()); specialWanted.get(s).add(r.id); }
    }));
    const regular = P.rooms.filter(r => !r.special).length, special = P.rooms.filter(r => r.special).length;
    return [...need.keys()].sort((a, b) => order.get(a) - order.get(b)).map(s => {
      const homesFree = new Set(P.lessons.filter(l => l.slots.includes(s) && P.byId.get(l.prefRoom)?.home && homeFree(D, P.byId.get(l.prefRoom).home, s)).map(l => l.prefRoom)).size;
      const have = regular + (D.useSpecial ? special : (specialWanted.get(s)?.size || 0)) + homesFree;
      return { s, need: need.get(s), have };
    });
  }

  return { DAYS, BLOCKS, GRADES, FLOORS, isBlock, slotList, blockSlots, homerooms, homeFree, noteAt, spSlots, spAt, solve, analyze, capacity };
})();
