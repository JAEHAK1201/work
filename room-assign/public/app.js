// 선택과목 교실 배치 — 화면
(() => {
  'use strict';
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clone = o => o == null ? o : JSON.parse(JSON.stringify(o));
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const byName = (a, b) => String(a).localeCompare(String(b), 'ko', { numeric: true });
  const { DAYS, BLOCKS, GRADES, FLOORS } = Solver;
  const TERM = '기본';   // 학기 구분 없이 학년도마다 자료 하나 (매 학기 새로 작업)
  const STEPS = [['tt', '시간표'], ['rooms', '교실'], ['lessons', '교실 신청'], ['result', '배치']];
  const SPECIAL_FLOORS = ['', '1', '2', '3', '4', '5', '6'];
  const STATUS = { pref: '신청 교실', floor: '같은 층', other: '다른 교실', any: '배정', home: '학급 교실', split: '나눠 쓰기', none: '미배정' };

  // 보내 준 2학년 시간표 (빈칸 = 학급 수업, '-' = 수업 없음)
  const GRID2 = { 월2: 'A', 월4: 'F', 월6: '자치 동아', 월7: '-', 화1: 'B', 화2: 'C', 화4: 'D', 화5: 'E',
    수2: 'E', 수3: 'D', 수5: 'C', 수6: 'B', 수7: '-', 목1: 'A', 목3: 'F', 금2: 'E', 금3: 'B', 금5: 'C', 금6: 'D', 금7: '-' };
  const DEF = () => ({
    periods: 7,
    grades: { '2': { classes: 7, floor: '', grid: { ...GRID2 } }, '3': { classes: 7, floor: '', grid: { 월7: '-', 수7: '-', 금7: '-' } } },
    rooms: [], lessons: [], useSpecial: false, result: null,
  });
  const sig = D => JSON.stringify([D.periods, D.grades, D.rooms, D.lessons.map(l => [l.id, l.grade, l.block, l.prefRoom, l.teacher]), D.useSpecial]);

  const S = {
    api: null, user: null, owner: false, year: null, term: null, D: null, fresh: false,
    view: localStorage.getItem('ra-view') || 'tt', etc: '자치 동아', sel: null, lastGrade: '2',
    an: null, running: false,
  };

  // 블록 색: 알파벳마다 다른 파스텔 (A→하늘, B→노랑 … 12색을 돌려 씀)
  const BLOCK_COLORS = [['#DDEEFA', '#2B5F8C'], ['#FBF1CF', '#7D5A0B'], ['#FBE4E1', '#A23E34'], ['#E3F3E0', '#2F6B3A'], ['#EFE6FF', '#5B3E99'], ['#DCF3F0', '#1F6B63'],
    ['#FDE6D2', '#8A4A12'], ['#FBE0EE', '#9A2F66'], ['#EEF4CF', '#55650C'], ['#D9EBF3', '#1E5E78'], ['#E6E3F7', '#463D8F'], ['#F1E8DC', '#6B5134']];
  (() => { const st = document.createElement('style'); st.textContent = BLOCKS.map((b, i) => { const [bg, fg] = BLOCK_COLORS[i % BLOCK_COLORS.length]; return `.b${b}{background:${bg}!important;color:${fg}}`; }).join('\n'); document.head.appendChild(st); })();

  // ───────────── 공통 ─────────────
  function toast(m) { $('#toast').innerHTML = `<div class="toast">${esc(m)}</div>`; clearTimeout(toast.t); toast.t = setTimeout(() => $('#toast').innerHTML = '', 2600); }
  let busyN = 0;
  const busy = d => { busyN += d; $('#busy').classList.toggle('on', busyN > 0); };
  function modal(html, wide) { $('#modalBody').innerHTML = html; $('#modal').hidden = false; $('#modal .box').classList.toggle('wide', !!wide); }
  const closeModal = () => { $('#modal').hidden = true; $('#modalBody').innerHTML = ''; };
  // 확인 · 입력 창 (브라우저 confirm/prompt 대신 — 미리보기 창에서도 동작)
  function ask(msg, { ok = '확인', danger = false, input = null } = {}) {
    return new Promise(res => {
      modal(`<h3 style="font-size:17px;white-space:pre-line;padding-right:24px">${esc(msg)}</h3>${input !== null ? `<input class="inp" id="askIn" value="${esc(input)}" style="width:100%">` : ''}
        <div class="row end" style="margin-top:14px"><button class="btn small ghost" id="askNo">취소</button><button class="btn ${danger ? 'danger' : 'primary'}" id="askOk">${esc(ok)}</button></div>`);
      const done = v => { closeModal(); res(v); };
      $('#askNo').onclick = () => done(null);
      $('#askOk').onclick = () => done(input !== null ? $('#askIn').value : true);
      if (input !== null) { const i = $('#askIn'); i.focus(); i.select(); i.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) done(i.value); }; }
      else $('#askOk').focus();
    });
  }
  $('#modalX').onclick = closeModal;
  $('#modal').addEventListener('click', e => { if (e.target.id === 'modal') closeModal(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#modal').hidden) closeModal(); });

  let saveT = null, saving = null;
  function changed(rerender = true) {
    S.fresh = false; S.an = null;
    if (rerender) render();
    $('#saveState').textContent = '저장 중…';
    clearTimeout(saveT); saveT = setTimeout(save, 600);
  }
  async function save() {
    clearTimeout(saveT); saveT = null;
    const y = S.year, t = S.term, d = clone(S.D);
    busy(1);
    saving = S.api.setTerm(y, t, d)
      .then(() => $('#saveState').textContent = '저장됨 ✓')
      .catch(e => { $('#saveState').textContent = '저장 실패'; toast('저장하지 못했어요: ' + e.message); })
      .finally(() => { busy(-1); saving = null; });
    return saving;
  }
  async function flush() { if (saveT) await save(); else if (saving) await saving; }

  const rooms = () => S.D.rooms;
  const roomById = id => S.D.rooms.find(r => r.id === id);
  const homes = () => Solver.homerooms(S.D);
  const bslots = () => Solver.blockSlots(S.D);
  const analysis = () => S.an || (S.an = Solver.analyze(S.D, S.D.result?.assign || {}));
  const stale = () => S.D.result && S.D.result.sig !== sig(S.D);
  const floorName = f => f ? `${f}층` : '층 모름';
  // 되돌리기: 자료를 통째로 바꾸기 직전 상태를 한 번 기억 (이 브라우저에 저장)
  const UNDO_KEY = 'ra-undo';
  function remember(label) {
    const u = { year: S.year, label, at: Date.now(), D: clone(S.D) };
    S.undo = u; try { localStorage.setItem(UNDO_KEY, JSON.stringify(u)); } catch {}
  }
  function loadUndo() { try { S.undo = JSON.parse(localStorage.getItem(UNDO_KEY)) || null; } catch { S.undo = null; } }
  function showUndo() {
    const u = S.undo, b = $('#undoBtn');
    b.hidden = !(u && u.year === S.year);
    if (!b.hidden) b.textContent = `↶ 되돌리기 (${u.label} 전)`;
  }
  async function undo() {
    const u = S.undo; if (!u) return;
    if (!await ask(`${u.label} 전으로 되돌릴까요?\n(${new Date(u.at).toLocaleString('ko-KR')}에 기억해 둔 자료)`, { ok: '되돌리기' })) return;
    const now = clone(S.D);
    S.D = normalize(u.D);
    S.undo = { year: S.year, label: '되돌리기', at: Date.now(), D: now };   // 되돌린 것도 다시 되돌릴 수 있게
    try { localStorage.setItem(UNDO_KEY, JSON.stringify(S.undo)); } catch {}
    changed(); toast('되돌렸어요.');
  }

  // ───────────── 시작 · 로그인 ─────────────
  async function boot() {
    S.api = await Store.init();
    loadUndo();
    $('#undoBtn').onclick = undo;
    $('#modeTag').hidden = S.api.mode !== 'mock';
    $('#sampleBtn').hidden = S.api.mode !== 'mock';
    S.api.onUser(u => u ? enter(u) : showLogin(''));
  }
  function showLogin(msg) {
    $('#loading').hidden = true; $('#app').hidden = true; $('#login').hidden = false;
    $('#loginMsg').textContent = msg; $('#who').textContent = '';
    $('#accessBtn').hidden = true; $('#logoutBtn').hidden = !msg;
  }
  $('#loginBtn').onclick = () => S.api.signIn().catch(e => $('#loginMsg').textContent = '로그인하지 못했어요: ' + e.message);
  $('#logoutBtn').onclick = async () => { await flush(); S.api.signOut(); };

  function defaultYT() {
    const d = new Date(), m = d.getMonth() + 1, y = d.getFullYear();
    if (m === 12) return [String(y + 1), '1학기'];
    if (m <= 2) return [String(y), '1학기'];
    return [String(y), m >= 7 ? '2학기' : '1학기'];
  }
  async function enter(u) {
    S.user = u;
    let access;
    try { access = await S.api.getAccess(); }
    catch { showLogin(`${u.email} 계정은 등록되어 있지 않아요. 관리자에게 등록을 부탁하세요.`); return; }
    S.owner = access.owner === u.email;
    if (!S.owner && !(access.emails || []).includes(u.email)) { showLogin(`${u.email} 계정은 등록되어 있지 않아요. 관리자에게 등록을 부탁하세요.`); return; }
    $('#login').hidden = true; $('#loading').hidden = true; $('#app').hidden = false;
    $('#who').textContent = u.email; $('#logoutBtn').hidden = S.api.mode === 'mock'; $('#accessBtn').hidden = !S.owner || S.api.mode === 'mock';
    const [dy] = defaultYT();
    const years = [...new Set([...(await S.api.listYears()), String(+dy - 1), dy, String(+dy + 1)])].sort();
    const sy = localStorage.getItem('ra-year');
    S.year = years.includes(sy) ? sy : dy;
    S.term = TERM;
    $('#year').innerHTML = years.map(y => `<option value="${y}" ${y === S.year ? 'selected' : ''}>${y}</option>`).join('');
    await loadTerm();
  }
  $('#year').onchange = async e => { await flush(); S.year = e.target.value; localStorage.setItem('ra-year', S.year); loadTerm(); };

  function normalize(d) {
    const D = Object.assign(DEF(), d || {});
    GRADES.forEach(g => D.grades[g] = Object.assign({ classes: 7, floor: '', grid: {} }, D.grades[g]));
    D.rooms ||= []; D.lessons ||= [];
    delete D.updatedAt; delete D.by;
    return D;
  }
  async function loadTerm() {
    $('#view').innerHTML = '<div class="center"><div class="spin"></div>불러오는 중…</div>';
    busy(1);
    try {
      const d = await S.api.getTerm(S.year, S.term);
      S.D = normalize(d); S.fresh = !d; S.an = null;
      $('#saveState').textContent = '';
      render();
    } catch (e) { $('#view').innerHTML = `<div class="msg err">불러오지 못했어요: ${esc(e.message)}</div>`; }
    finally { busy(-1); }
  }

  // ───────────── 그리기 ─────────────
  function render() {
    renderTop();
    const v = S.view;
    $('#view').innerHTML = v === 'tt' ? vTT() : v === 'rooms' ? vRooms() : v === 'lessons' ? vLessons() : vResult();
  }
  function renderTop() {
    showUndo();
    const bs = bslots(), nb = GRADES.reduce((a, g) => a + BLOCKS.filter(b => bs[g][b].length).length, 0);
    const cnt = { tt: `블록 ${nb}`, rooms: `${rooms().length}개`, lessons: `${S.D.lessons.length}개`,
      result: S.D.result ? (() => { const st = analysis().stats; return `${st.placed + st.alt}/${st.total}`; })() : '' };
    $('#steps').innerHTML = STEPS.map(([k, n], i) => `<button class="step ${k === S.view ? 'on' : ''}" data-view="${k}"><b>${i + 1}</b>${n}<span class="cnt">${cnt[k]}</span></button>`).join('');
  }
  $('#steps').onclick = e => { const b = e.target.closest('[data-view]'); if (!b) return; S.view = b.dataset.view; localStorage.setItem('ra-view', S.view); render(); window.scrollTo({ top: 0 }); };

  // ───── ① 시간표 ─────
  const isB = Solver.isBlock;
  const cellCls = v => !v ? 'cls' : v === '-' ? 'none' : isB(v) ? 'b' + v : 'etc';
  const cellTip = v => !v ? '학급 수업 (학급 교실 사용 불가)' : v === '-' ? '수업 없음' : isB(v) ? `${v}블록 선택과목` : `${v} (학급 교실 사용 불가)`;
  function vTT() {
    return `
    ${S.fresh ? `<div class="msg info">새 자료예요. 보내 주신 <b>2학년 시간표</b>를 미리 넣어 두었어요. 맞게 고치고 3학년 블록을 적어 주세요. 지난 학년도 자료가 있으면 위의 <b>지난 자료 가져오기</b>를 써도 돼요.</div>` : ''}
    <section class="card">
      <h2><b>1</b> 학년별 시간표 <small>한 학년의 모든 반이 같은 블록으로 움직여요</small></h2>
      <p class="hint"><b>칸을 누르고 키보드로 A, B, C…</b>를 치세요. 새 글자마다 새 색이 붙고 아래 목록도 늘어나요.
        지우기 <b>Backspace</b> · 칸 이동 <b>방향키</b> · <b>마우스 오른쪽 버튼</b>으로 <b>기타</b>(자치·동아리 등)와 <b>수업 없음</b>(사선)을 넣어요.<br>
        빈칸 = 학급이 자기 교실에서 수업하는 시간이라 그 학급 교실은 쓸 수 없어요. 기타 시간도 학급 교실을 쓰지 않아요.</p>
      <div class="ttwrap">${GRADES.map(ttTable).join('')}</div>
      <div class="ttset"><span class="hint">반 수와 학급 교실 층은 ② 교실에서 적어요.</span><label class="fld">하루 교시 수 <select data-f="periods">${[5, 6, 7, 8, 9].map(p => `<option ${p === +S.D.periods ? 'selected' : ''}>${p}</option>`).join('')}</select></label></div>
    </section>`;
  }
  function ttTable(g) {
    const G = S.D.grades[g], P = +S.D.periods, bs = bslots()[g];
    const nl = b => S.D.lessons.filter(l => l.grade === g && l.block === b).length;
    let h = `<div><table class="tt"><thead><tr><th rowspan="2"></th><th colspan="5" class="gh">${g}학년</th></tr><tr>${DAYS.map(d => `<th>${d}</th>`).join('')}</tr></thead><tbody>`;
    for (let p = 1; p <= P; p++) h += `<tr><th>${p}</th>${DAYS.map(d => { const v = G.grid[d + p] || ''; return `<td class="${cellCls(v)}${S.sel?.g === g && S.sel?.s === d + p ? ' sel' : ''}" data-g="${g}" data-s="${d + p}" title="${esc(cellTip(v))}">${v === '-' ? '' : esc(v)}</td>`; }).join('')}</tr>`;
    h += `</tbody></table>
      <div class="bsums">${BLOCKS.filter(b => bs[b].length || nl(b)).map(b => bs[b].length
        ? `<span class="bsum"><i class="dot b${b}">${b}</i>${bs[b].join(' · ')} <em>${bs[b].length}시간 · 수업 ${nl(b)}</em></span>`
        : `<span class="bsum miss"><i class="dot">${b}</i>시간표에 없음 <em class="err">수업 ${nl(b)}개가 기다려요</em></span>`).join('') || '<span class="empty">아직 적은 블록이 없어요</span>'}</div>
      </div>`;
    return h;
  }
  // 칸 고르기 · 키보드로 적기 · 오른쪽 버튼 메뉴
  function setCell(g, s, v) {
    const grid = S.D.grades[g].grid;
    if ((grid[s] || '') === v) return;
    if (v) grid[s] = v; else delete grid[s];
    changed();
  }
  function selectCell(g, s) {
    S.sel = { g, s };
    document.querySelectorAll('table.tt td.sel').forEach(x => x.classList.remove('sel'));
    document.querySelector(`table.tt td[data-g="${g}"][data-s="${s}"]`)?.classList.add('sel');
  }
  function moveSel(dx, dy) {
    const P = +S.D.periods, d = DAYS.indexOf(S.sel.s[0]), p = +S.sel.s.slice(1);
    const nd = Math.max(0, Math.min(DAYS.length - 1, d + dx)), np = Math.max(1, Math.min(P, p + dy));
    selectCell(S.sel.g, DAYS[nd] + np);
  }
  document.addEventListener('mousedown', e => {
    const td = e.target.closest('table.tt td[data-s]');
    if (td && e.button === 0) { selectCell(td.dataset.g, td.dataset.s); return; }
    if (!e.target.closest('#ctx')) closeCtx();
    if (!td && S.sel && !e.target.closest('table.tt')) { S.sel = null; document.querySelectorAll('table.tt td.sel').forEach(x => x.classList.remove('sel')); }
  });
  document.addEventListener('keydown', e => {
    if (S.view !== 'tt' || !S.sel || !$('#modal').hidden || $('#ctx')) return;
    if (e.target.closest('input, select, textarea') || e.ctrlKey || e.metaKey || e.altKey) return;
    const m = /^Key([A-Z])$/.exec(e.code);   // 한글 입력 상태여도 자판 위치로 알파벳을 읽음
    const { g, s } = S.sel;
    if (m) { e.preventDefault(); setCell(g, s, m[1]); }
    else if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); setCell(g, s, ''); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); moveSel(0, -1); }
    else if (e.key === 'ArrowDown' || e.key === 'Enter') { e.preventDefault(); moveSel(0, 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); moveSel(-1, 0); }
    else if (e.key === 'ArrowRight' || e.key === 'Tab') { e.preventDefault(); moveSel(1, 0); }
    else if (e.key === 'Escape') { S.sel = null; render(); }
  });
  function closeCtx() { $('#ctx')?.remove(); }
  document.addEventListener('contextmenu', e => {
    const td = e.target.closest('table.tt td[data-s]'); if (!td) return;
    e.preventDefault(); closeCtx();
    const g = td.dataset.g, s = td.dataset.s, cur = S.D.grades[g].grid[s] || '';
    selectCell(g, s);
    const m = document.createElement('div'); m.id = 'ctx'; m.className = 'ctx';
    m.innerHTML = `<div class="ctxh">${g}학년 ${s.slice(0, 1)}요일 ${s.slice(1)}교시</div>
      <button data-ctx="">학급 수업 <span class="hint">(빈칸으로)</span></button>
      <button data-ctx="-"><i class="mini none"></i>수업 없음 <span class="hint">(사선)</span></button>
      <div class="ctxetc"><input id="ctxEtc" value="${esc(cur && !isB(cur) && cur !== '-' ? cur : S.etc)}" placeholder="기타 내용 (예: 자치 동아)"><button data-ctx="#" class="btn small">기타로</button></div>`;
    document.body.appendChild(m);
    const w = m.offsetWidth, h = m.offsetHeight;
    m.style.left = Math.min(e.clientX, innerWidth - w - 8) + 'px'; m.style.top = Math.min(e.clientY, innerHeight - h - 8) + 'px';
    const apply = v => { const typed = $('#ctxEtc')?.value.trim(); closeCtx(); if (v === '#') { const t = typed || '기타'; if (isB(t)) { toast('한 글자 알파벳은 블록이에요. 다른 이름을 적어 주세요.'); return; } S.etc = t; v = t; } setCell(g, s, v); };
    m.onclick = ev => { const b = ev.target.closest('[data-ctx]'); if (b) apply(b.dataset.ctx); };
    $('#ctxEtc').onkeydown = ev => { if (ev.key === 'Enter' && !ev.isComposing) apply('#'); if (ev.key === 'Escape') closeCtx(); };
  });
  document.addEventListener('scroll', closeCtx, true);

  // ───── ② 교실 ─────
  function roomChip(r) {
    return `<span class="chip ${r.special ? 'sp' : ''}"><button class="nm" data-act="editRoom" data-id="${r.id}" title="이름 · 층 바꾸기">${esc(r.name)}</button>${r.special ? `<span class="fl">${floorName(r.floor)}</span>` : ''}<button class="x" data-act="delRoom" data-id="${r.id}" title="지우기">✕</button></span>`;
  }
  const regFloors = () => [...FLOORS, ...(rooms().some(r => !r.special && !FLOORS.includes(r.floor)) ? [''] : [])];
  function vRooms() {
    const reg = f => rooms().filter(r => !r.special && (f ? r.floor === f : !FLOORS.includes(r.floor))).sort((a, b) => byName(a.name, b.name));
    const sp = rooms().filter(r => r.special).sort((a, b) => byName(a.name, b.name));
    const hs = homes();
    return `
    <section class="card">
      <h2><b>2</b> 교과교실 <small>층마다 선택과목 수업에 쓸 수 있는 교실을 넣으세요</small></h2>
      <div class="floors">${regFloors().map(f => `
        <div class="floor"><h3>${f ? f + '층' : '층 모름'} <span class="cnt">${reg(f).length}개</span></h3>
          <div class="chips">${reg(f).map(roomChip).join('') || '<span class="empty">아직 없어요</span>'}</div>
          ${f ? `<div class="addline"><input class="inp" data-addroom="${f}" placeholder="예: 교과교실1, 교과교실2"><button class="btn small" data-act="addRoom" data-floor="${f}">추가</button></div>`
            : '<p class="hint" style="margin:0">신청표에서 가져온 교실이에요. 이름을 눌러 층을 정해 주세요.</p>'}
        </div>`).join('')}</div>
      <p class="hint">쉼표로 여러 개를 한 번에 넣을 수 있어요. 교실 이름을 누르면 이름 · 층을 바꿀 수 있어요.</p>
    </section>
    <section class="card">
      <h2>특별실 <small>과학실 · 컴퓨터실 · 영어전용교실 등</small></h2>
      <div class="chips">${sp.map(roomChip).join('') || '<span class="empty">아직 없어요</span>'}</div>
      <div class="row">
        <input class="inp" id="spName" placeholder="예: 영어전용교실, 수렴당" style="width:240px">
        <select id="spFloor">${SPECIAL_FLOORS.map(f => `<option value="${f}">${f ? f + '층' : '층 모름'}</option>`).join('')}</select>
        <button class="btn small" data-act="addSpecial">추가</button>
      </div>
      <label class="check"><input type="checkbox" data-f="useSpecial" ${S.D.useSpecial ? 'checked' : ''}> 특별실도 일반 수업 배치에 쓰기</label>
      <p class="hint">꺼 두면 특별실은 <b>그 교실을 신청한 수업에만</b> 배치해요. 다른 수업에는 대안으로만 알려 줘요.</p>
    </section>
    <section class="card">
      <h2>학급 교실 <small>신청한 수업에만 쓰고, 그 밖에는 못 넣은 수업의 대안으로 추천해요</small></h2>
      ${GRADES.map(g => { const G = S.D.grades[g], list = hs.filter(h => h.home === g); return `
        <div class="hmrow">
          <b>${g}학년</b>
          <label class="fld">반 수 <input type="number" min="0" max="20" data-f="classes" data-g="${g}" value="${+G.classes || 0}"></label>
          <label class="fld">층 (반마다 다르면 아래에) <span class="unit"><input class="flin wide" data-f="hfloor" data-g="${g}" value="${esc(G.floor || '')}" placeholder="예: 4">층</span></label>
          <div class="chips">${list.map((h, i) => `<span class="chip hm">${esc(h.name)} <input class="flin" data-f="cfloor" data-g="${g}" data-k="${i + 1}" value="${esc(G.floors?.[i + 1] || '')}" placeholder="${esc(G.floor || '-')}" title="${esc(h.name)} 층">층</span>`).join('') || '<span class="empty">반 수가 0이에요</span>'}</div>
        </div>`; }).join('')}
      <p class="hint">학급 교실은 그 학년이 선택과목 블록 시간이거나 수업이 없을 때만 비어 있다고 봐요. 반마다 층이 다르면 반 칸에 적고, 비워 두면 학년 층을 써요.</p>
    </section>`;
  }
  function openRoom(id) {
    const r = roomById(id); if (!r) return;
    const kinds = [...['3', '4', '5', ''].map(f => [`r|${f}`, `교과교실 · ${f ? f + '층' : '층 모름'}`]), ...SPECIAL_FLOORS.map(f => [`s|${f}`, `특별실 · ${f ? f + '층' : '층 모름'}`])];
    const cur = `${r.special ? 's' : 'r'}|${r.special ? r.floor : (FLOORS.includes(r.floor) ? r.floor : '')}`;
    modal(`<h3>교실 고치기</h3>
      <div class="row"><label class="fld" style="flex:1">이름 <input class="inp" id="rmName" value="${esc(r.name)}"></label>
      <label class="fld">종류 · 층 <select id="rmKind">${kinds.map(([v, n]) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${n}</option>`).join('')}</select></label></div>
      <div class="row end" style="margin-top:14px"><button class="btn small danger" data-act="delRoom" data-id="${r.id}">지우기</button><button class="btn primary" id="rmSave">저장</button></div>`);
    $('#rmName').focus();
    const save = () => {
      const n = $('#rmName').value.trim(); if (!n) return;
      if (rooms().some(x => x.id !== id && x.name.replace(/\s/g, '') === n.replace(/\s/g, ''))) { toast('같은 이름의 교실이 있어요.'); return; }
      const [k, f] = $('#rmKind').value.split('|');
      r.name = n; r.special = k === 's'; r.floor = f;
      closeModal(); changed();
    };
    $('#rmSave').onclick = save;
    $('#rmName').onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) save(); };
  }
  function addRooms(floor, text, special) {
    const names = String(text).split(/[,，\n]/).map(s => s.trim()).filter(Boolean);
    if (!names.length) return;
    const have = new Set(rooms().map(r => r.name.replace(/\s/g, '')));
    const dup = [];
    names.forEach(n => {
      if (have.has(n.replace(/\s/g, ''))) { dup.push(n); return; }
      have.add(n.replace(/\s/g, ''));
      rooms().push({ id: newId(), name: n, floor, special: !!special });
    });
    if (dup.length) toast(`이미 있는 교실은 빼고 넣었어요: ${dup.join(', ')}`);
    changed();
    const inp = special ? $('#spName') : document.querySelector(`[data-addroom="${floor}"]`); inp?.focus();
  }

  // ───── ③ 교실 신청 ─────
  // 수업은 블록 하나씩 저장하고, 신청표의 칸 하나(cell)로 묶어서 보여 줌
  const allRooms = () => [...rooms(), ...homes()];
  const anyRoom = id => allRooms().find(r => r.id === id);
  function roomOptions(sel) {
    const opt = r => `<option value="${r.id}" ${r.id === sel ? 'selected' : ''}>${esc(r.name)}</option>`;
    const reg = f => rooms().filter(r => !r.special && (f ? r.floor === f : !FLOORS.includes(r.floor))).sort((a, b) => byName(a.name, b.name));
    const sp = rooms().filter(r => r.special).sort((a, b) => byName(a.name, b.name));
    const gone = sel && !anyRoom(sel) ? `<option value="${esc(sel)}" selected>(지운 교실)</option>` : '';
    return `<option value="">없음</option>${gone}` + regFloors().map(f => reg(f).length ? `<optgroup label="${f ? f + '층' : '층 모름'}">${reg(f).map(opt).join('')}</optgroup>` : '').join('')
      + (sp.length ? `<optgroup label="특별실">${sp.map(opt).join('')}</optgroup>` : '')
      + GRADES.map(g => { const hs = homes().filter(h => h.home === g); return hs.length ? `<optgroup label="${g}학년 학급 교실">${hs.map(opt).join('')}</optgroup>` : ''; }).join('');
  }
  const usedB = g => BLOCKS.filter(b => bslots()[g][b].length);
  const gkey = l => l.cell || `${l.prefRoom}|${l.teacher}|${l.grade}|${l.subject}`;
  function groupsOf() {
    const m = new Map();
    S.D.lessons.forEach(l => { const k = gkey(l); if (!m.has(k)) m.set(k, { key: k, room: l.prefRoom || '', ls: [] }); m.get(k).ls.push(l); });
    return [...m.values()].map(gr => {
      const byG = {}; gr.ls.forEach(l => (byG[l.grade] ||= []).push(l.block));
      Object.values(byG).forEach(a => a.sort());
      return { ...gr, teacher: gr.ls[0].teacher, subject: gr.ls[0].subject, byG };
    });
  }
  // 묶음 → 신청표 칸에 적는 글 (다시 읽을 수 있게)
  function groupText(gr) {
    const gs = Object.keys(gr.byG).sort(), names = gr.teacher.split('·').join(', ');
    if (gs.length === 1) return `${names} ${gs[0]}학년 ${gr.subject} ${gr.byG[gs[0]].join(', ')}`.replace(/\s+/g, ' ').trim();
    return `${names} ${gr.subject} ${gs.map(g => gr.byG[g].map(b => b + g).join(', ')).join(', ')}`.replace(/\s+/g, ' ').trim();
  }
  function vLessons() {
    return `<section class="card">
      <h2><b>3</b> 교실 신청 <small>지금 쓰는 신청 양식 그대로: 교실마다 신청자를 적어요</small></h2>
      <div class="row between"><p class="hint" style="margin:0">＋를 눌러 신청을 넣고, 적힌 칸을 누르면 고쳐요. 신청한 교실이 안 되면 <b>같은 층 교실</b>을 먼저 찾아요.</p>
        <button class="btn primary" data-act="pasteSheet">엑셀 신청표 붙여 넣기</button></div>
      ${vSheet()}
    </section>`;
  }
  // 묶음 → 그 블록들이 걸리는 시간
  const slotsOfG = (byG, bs = bslots()) => new Set(Object.entries(byG).flatMap(([g, bl]) => bl.flatMap(b => (bs[g]?.[b] || []))));
  function vSheet() {
    const gs = groupsOf(), bs = bslots();
    const cols = [
      ...regFloors().flatMap(f => rooms().filter(r => !r.special && (f ? r.floor === f : !FLOORS.includes(r.floor))).sort((a, b) => byName(a.name, b.name)).map(r => ({ id: r.id, name: r.name, sub: floorName(r.floor) }))),
      ...rooms().filter(r => r.special).sort((a, b) => byName(a.name, b.name)).map(r => ({ id: r.id, name: r.name, sub: '특별실' })),
      ...homes().map(h => ({ id: h.id, name: h.name, sub: `학급 · ${floorName(h.floor)}` }))];
    // 교실 없이 들어온 수업(예전 자료)이나 지운 교실의 신청도 보이게
    if (gs.some(g => !g.room)) cols.unshift({ id: '', name: '교실 안 정함', sub: '눌러서 교실 정하기' });
    [...new Set(gs.map(g => g.room).filter(id => id && !cols.some(c => c.id === id)))].forEach(id => cols.push({ id, name: '(지운 교실)', sub: '' }));
    const byRoom = new Map(cols.map(c => [c.id, gs.filter(g => g.room === c.id)]));
    // 같은 교실에서 시간이 겹치는 신청 (노란 칸)
    const conf = new Map();
    byRoom.forEach((list, id) => {
      if (!id) return;
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
        const a = slotsOfG(list[i].byG, bs), x = [...slotsOfG(list[j].byG, bs)].filter(s => a.has(s));
        if (x.length) [[i, j], [j, i]].forEach(([p, q]) => { const k = list[p].key; if (!conf.has(k)) conf.set(k, []); conf.get(k).push(`${list[q].teacher} (${x.join(' ')})`); });
      }
    });
    const nrows = Math.max(1, ...[...byRoom.values()].map(l => l.length)) + 1;
    const cellHtml = (c, gr) => {
      if (!gr) return `<td class="rq add" data-act="editCell" data-room="${c.id}" title="${esc(c.name)} 신청 넣기">＋</td>`;
      const cf = conf.get(gr.key), warn = Object.entries(gr.byG).some(([g, bl]) => bl.some(b => !(bs[g]?.[b] || []).length));
      return `<td class="rq ${cf ? 'conf' : ''}" data-act="editCell" data-room="${c.id}" data-key="${esc(gr.key)}" title="${esc(cf ? '겹침: ' + cf.join(', ') : '눌러서 고치기')}">
        <b>${esc(gr.teacher)}</b><div class="sj">${esc(gr.subject)}</div>
        <div class="bl">${Object.entries(gr.byG).sort().map(([g, bl]) => `<span class="g">${g}학년</span>${bl.map(b => `<i class="dot b${b}">${b}</i>`).join('')}`).join(' ')}</div>
        ${warn ? '<div class="err" style="font-size:11.5px">시간표에 없는 블록</div>' : ''}</td>`;
    };
    if (!cols.length) return '<p class="msg warn">② 교실에서 교과교실을 먼저 넣거나, 엑셀 신청표를 붙여 넣으세요(교실 이름 줄에서 교실을 만들어요).</p>';
    return `
      ${gs.length ? `<p class="hint">신청 ${gs.length}건 · 수업(블록) ${S.D.lessons.length}개${conf.size ? ` · <b style="background:var(--yellow);padding:0 4px;border-radius:4px">노란 칸 ${conf.size}건</b> = 같은 교실 신청끼리 시간이 겹쳐요(배치할 때 한쪽은 다른 교실로 가요)` : ''}</p>` : ''}
      <div class="tablewrap tall"><table class="sheet"><thead><tr><th class="lab"></th>${cols.map(c => `<th><div>${esc(c.name)}</div><small>${esc(c.sub)}</small></th>`).join('')}</tr></thead>
      <tbody>${Array.from({ length: nrows }, (_, i) => `<tr><th class="lab">신청자${i + 1}</th>${cols.map(c => { const l = byRoom.get(c.id); return i < l.length ? cellHtml(c, l[i]) : i === l.length ? cellHtml(c, null) : '<td class="rq none"></td>'; }).join('')}</tr>`).join('')}</tbody></table></div>`;
  }
  // 신청 넣기 · 고치기: 선생님 · 과목 · 학년별 블록 (한 줄로 적어도 채워짐)
  function openCell(roomId, key) {
    const gr = key ? groupsOf().find(g => g.key === key) : null;
    const r = anyRoom(roomId), bs = bslots();
    const title = roomId ? (r?.name || '(지운 교실)') : '교실 안 정함';
    const pick = new Set(gr ? Object.entries(gr.byG).flatMap(([g, bl]) => bl.map(b => g + b)) : []);
    let room = roomId;
    const blockRows = () => GRADES.map(g => {
      const list = [...new Set([...usedB(g), ...[...pick].filter(x => x[0] === g).map(x => x.slice(1))])].sort();
      return `<div class="pickrow"><span class="g">${g}학년</span>${list.length ? list.map(b => {
        const on = pick.has(g + b), miss = !(bs[g]?.[b] || []).length;
        return `<button class="pk ${on ? 'on b' + b : ''} ${miss ? 'miss' : ''}" data-pk="${g}${b}" title="${miss ? '시간표에 없는 블록' : (bs[g][b] || []).join(' · ')}">${b}</button>`;
      }).join('') : '<span class="hint" style="margin:0">① 시간표에 블록이 없어요</span>'}</div>`;
    }).join('');
    modal(`<h3>${esc(title)} · ${gr ? '신청 고치기' : '신청 넣기'}</h3>
      <label class="fld">한 줄로 적기 <span class="hint" style="margin:0;font-weight:500">지금 양식처럼 적으면 아래 칸이 채워져요</span>
        <input class="inp" id="ceQuick" placeholder="예: 이주혜 3학년 물리학2 B"></label>
      <div class="cegrid">
        <label class="fld">선생님 <input class="inp" id="ceT" value="${esc(gr?.teacher.split('·').join(', ') || '')}" placeholder="여러 분이면 쉼표로"></label>
        <label class="fld">과목 <input class="inp" id="ceS" value="${esc(gr?.subject || '')}" placeholder="선택"></label>
        ${!roomId || !r ? `<label class="fld">교실 <select id="ceRoom">${roomOptions(roomId).replace('<option value="">없음</option>', '<option value="">고르세요</option>')}</select></label>` : ''}
      </div>
      <div class="fld" style="margin-top:10px">블록 <span class="hint" style="margin:0;font-weight:500">눌러서 고르기 · 여러 개 가능</span></div>
      <div id="cePick">${blockRows()}</div>
      <div id="ceInfo" class="msg info"></div>
      <div class="row end" style="margin-top:10px">${gr ? '<button class="btn small danger" id="ceDel">이 신청 지우기</button>' : ''}<button class="btn primary" id="ceSave">${gr ? '저장' : '넣기'}</button></div>`, true);
    const info = () => {
      const by = {}; [...pick].forEach(x => (by[x[0]] ||= []).push(x.slice(1)));
      const mine = slotsOfG(by, bs);
      const others = groupsOf().filter(g => g.room === room && g.key !== key && room)
        .map(g => [g, [...slotsOfG(g.byG, bs)].filter(s => mine.has(s))]).filter(([, x]) => x.length);
      $('#ceInfo').className = 'msg ' + (others.length ? 'warn' : 'info');
      $('#ceInfo').innerHTML = !pick.size ? '블록을 골라 주세요.'
        : `시간: ${Solver.slotList(+S.D.periods).filter(x => mine.has(x)).join(' · ') || '없음'}` + (others.length ? `<br>⚠ 이 교실의 다른 신청과 겹쳐요: ${others.map(([g, x]) => `${esc(g.teacher)} (${x.join(' ')})`).join(', ')} — 배치할 때 한쪽은 다른 교실로 가요` : (room ? '<br>이 교실의 다른 신청과 겹치지 않아요.' : ''));
    };
    info();
    $('#cePick').onclick = e => { const b = e.target.closest('[data-pk]'); if (!b) return; const k = b.dataset.pk; pick.has(k) ? pick.delete(k) : pick.add(k); $('#cePick').innerHTML = blockRows(); info(); };
    if ($('#ceRoom')) $('#ceRoom').onchange = e => { room = e.target.value; info(); };
    $('#ceQuick').oninput = () => {
      const p = Parse.cell($('#ceQuick').value, r?.home || S.lastGrade || '2'); if (!p) return;
      if (p.teachers.length) $('#ceT').value = p.teachers.join(', ');
      $('#ceS').value = p.subject;
      pick.clear(); p.parts.forEach(x => x.blocks.forEach(b => pick.add(x.grade + b)));
      $('#cePick').innerHTML = blockRows(); info();
    };
    (gr ? $('#ceT') : $('#ceQuick')).focus();
    const enter = e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); $('#ceSave').click(); } };
    ['#ceQuick', '#ceT', '#ceS'].forEach(s => $(s).onkeydown = enter);
    if (gr) $('#ceDel').onclick = () => { remember(`${gr.teacher} 신청 지우기`); S.D.lessons = S.D.lessons.filter(l => gkey(l) !== key); closeModal(); changed(); };
    $('#ceSave').onclick = () => {
      if (!pick.size) { toast('블록을 골라 주세요.'); return; }
      if (!room) { toast('교실을 골라 주세요.'); return; }
      const teacher = $('#ceT').value.split(/[,，·]+/).map(s => s.trim()).filter(Boolean).join('·') || '(이름 없음)';
      const cell = gr?.ls[0].cell || newId();
      const made = [...pick].sort().map(x => ({ id: newId(), cell, teacher, grade: x[0], block: x.slice(1), subject: $('#ceS').value.trim(), prefRoom: room }));
      const at = gr ? S.D.lessons.findIndex(l => gkey(l) === key) : -1;
      if (gr) S.D.lessons = S.D.lessons.filter(l => gkey(l) !== key);
      if (at >= 0) S.D.lessons.splice(Math.min(at, S.D.lessons.length), 0, ...made); else S.D.lessons.push(...made);
      S.lastGrade = made[0].grade;
      closeModal(); changed();
    };
  }
  // 엑셀 신청표 붙여 넣기 → 확인 → 넣기
  function openPaste() {
    modal(`<h3>엑셀 신청표 붙여 넣기</h3>
      <p class="hint">엑셀에서 <b>교실 이름 줄부터 신청자 줄까지</b> 표를 통째로 복사해 붙여 넣으세요. 맨 위 제목 줄(예: 2026 교과교실 신청 (2학년 2학기))이 있어도 괜찮아요.</p>
      <textarea id="psText" rows="8" placeholder="(엑셀에서 복사한 표)"></textarea>
      <div class="row"><span class="hint" style="margin:0">학년이 안 적힌 칸은</span><select id="psGrade"><option value="">제목에서 찾기</option>${GRADES.map(g => `<option value="${g}">${g}학년</option>`).join('')}</select>
        <label class="check" style="margin:0"><input type="checkbox" id="psReplace"> 지금 있는 신청을 모두 지우고 넣기</label></div>
      <div class="row end"><button class="btn primary" id="psRead">읽기</button></div>`, true);
    $('#psText').focus();
    $('#psRead').onclick = () => {
      const sh = Parse.sheet($('#psText').value);
      if (!sh.cells.length) { toast('신청 칸을 찾지 못했어요. 교실 이름 줄이 들어갔는지 확인해 주세요.'); return; }
      const def = $('#psGrade').value || sh.defGrade || '2';
      reviewPaste(sh, def, $('#psReplace').checked);
    };
  }
  function matchRoom(name) {
    const n = name.replace(/\s/g, '');
    const r = rooms().find(x => x.name.replace(/\s/g, '') === n); if (r) return r.id;
    const m = /^([23])-(\d+)$/.exec(n); if (m) return `home-${m[1]}-${+m[2]}`;
    return '';
  }
  function reviewPaste(sh, def, replace) {
    const bs = bslots();
    const items = [];
    sh.cells.forEach((c, ci) => {
      const p = Parse.cell(c.raw, def); if (!p) return;
      p.parts.forEach((pt, pi) => items.push({ ci, col: c.col, order: c.order, raw: c.raw, teacher: p.teachers.join(', '), grade: pt.grade || def, blocks: pt.blocks.join(' '), subject: p.subject, warn: pi === 0 ? p.warn : [] }));
    });
    const mapOpts = (name) => {
      const m = matchRoom(name);
      const o = (v, n) => `<option value="${v}" ${v === (m || 'new|') ? 'selected' : ''}>${n}</option>`;
      return o('new|3', '새 교과교실 · 3층') + o('new|4', '새 교과교실 · 4층') + o('new|5', '새 교과교실 · 5층') + o('new|', '새 교과교실 · 층 모름') + o('newsp|', '새 특별실')
        + (rooms().length ? `<optgroup label="있는 교실">${rooms().map(r => o(r.id, r.name)).join('')}</optgroup>` : '')
        + GRADES.map(g => `<optgroup label="${g}학년 학급 교실">${Array.from({ length: Math.max(+S.D.grades[g].classes || 0, 10) }, (_, i) => o(`home-${g}-${i + 1}`, `${g}-${i + 1}`)).join('')}</optgroup>`).join('')
        + o('skip', '빼기');
    };
    modal(`<h3>읽은 내용 확인 <small class="muted" style="font-size:14px;font-weight:500">${items.length}건</small></h3>
      <p class="hint">틀린 곳은 바로 고치세요. 블록은 알파벳을 띄어 적어요(예: A B D). ⚠ 표시는 꼭 확인해 주세요.</p>
      <h4 style="margin:10px 0 4px">교실 이름 맞추기</h4>
      <div class="maps">${sh.columns.filter(n => items.some(i => i.col === n)).map(n => `<label class="mapi"><b>${esc(n)}</b><select data-map="${esc(n)}">${mapOpts(n)}</select></label>`).join('')}</div>
      <h4 style="margin:14px 0 4px">신청</h4>
      <div class="tablewrap tall"><table class="tbl rv"><thead><tr><th>넣기</th><th>교실</th><th class="l">원문</th><th>선생님</th><th>학년</th><th>블록</th><th>과목</th><th class="l">확인할 것</th></tr></thead><tbody>
      ${items.map((it, i) => {
        const miss = it.blocks.split(' ').filter(b => b && !(bs[it.grade]?.[b] || []).length);
        const w = [...it.warn, ...(miss.length ? [`시간표에 없는 블록 ${miss.join(' ')}`] : [])];
        return `<tr data-i="${i}" class="${w.length ? 'warnrow' : ''}"><td><input type="checkbox" data-r="on" ${it.blocks ? 'checked' : ''}></td><td>${esc(it.col)}<br><span class="slots">신청자${it.order}</span></td>
          <td class="l raw">${esc(it.raw)}</td>
          <td><input class="nm" data-r="teacher" value="${esc(it.teacher)}"></td>
          <td><select data-r="grade">${GRADES.map(g => `<option ${g === it.grade ? 'selected' : ''}>${g}</option>`).join('')}</select></td>
          <td><input data-r="blocks" value="${esc(it.blocks)}" style="width:90px"></td>
          <td><input class="sj" data-r="subject" value="${esc(it.subject)}"></td>
          <td class="l note">${w.length ? '⚠ ' + esc(w.join(' / ')) : ''}</td></tr>`;
      }).join('')}</tbody></table></div>
      <div class="row end" style="margin-top:12px">${replace ? '<span class="err" style="font-size:13.5px">지금 있는 신청을 모두 지우고 넣어요</span>' : ''}<button class="btn primary" id="rvGo">넣기</button></div>`, true);
    $('#modal .box').classList.add('xwide');
    $('#rvGo').onclick = () => {
      // 교실 맞추기: 새 교실 만들기
      const map = {};
      document.querySelectorAll('[data-map]').forEach(sel => {
        const name = sel.dataset.map, v = sel.value;
        if (v === 'skip') map[name] = null;
        else if (v.startsWith('new|') || v === 'newsp|') {
          const ex = rooms().find(r => r.name.replace(/\s/g, '') === name.replace(/\s/g, ''));
          if (ex) { map[name] = ex.id; return; }
          const r = { id: newId(), name, floor: v.startsWith('new|') ? v.slice(4) : '', special: v === 'newsp|' };
          rooms().push(r); map[name] = r.id;
        } else {
          map[name] = v;
          const m = /^home-(\d)-(\d+)$/.exec(v); if (m && +S.D.grades[m[1]].classes < +m[2]) S.D.grades[m[1]].classes = +m[2];
        }
      });
      remember(replace ? '신청표 바꿔 넣기' : '신청표 붙여 넣기');
      if (replace) { S.D.lessons = []; S.D.result = null; }
      const cells = {}, made = [];
      let skipped = 0;
      document.querySelectorAll('table.rv tbody tr').forEach(tr => {
        const it = items[+tr.dataset.i], v = k => tr.querySelector(`[data-r="${k}"]`);
        if (!v('on').checked || map[it.col] === null) return;
        const blocks = [...new Set((v('blocks').value.toUpperCase().match(/[A-Z]/g) || []))];
        const cell = cells[it.ci] ||= newId();
        const teacher = v('teacher').value.split(/[,，·\s]+/).filter(Boolean).join('·') || '(이름 없음)';
        blocks.forEach(b => {
          const l = { id: newId(), cell, teacher, grade: v('grade').value, block: b, subject: v('subject').value.trim(), prefRoom: map[it.col] || '' };
          if (S.D.lessons.some(x => x.teacher === l.teacher && x.grade === l.grade && x.block === l.block && x.prefRoom === l.prefRoom)) { skipped++; return; }
          made.push(l);
        });
      });
      S.D.lessons.push(...made);
      closeModal(); changed();
      toast(`신청 ${Object.keys(cells).length}건 · 수업 ${made.length}개를 넣었어요.${skipped ? ` 이미 있던 ${skipped}개는 뺐어요.` : ''}`);
    };
  }

  // ───── ④ 배치 ─────
  function checks() {
    const D = S.D, bs = bslots(), out = [];
    const nb = g => BLOCKS.filter(b => bs[g][b].length).length;
    GRADES.forEach(g => out.push(nb(g) ? { ok: true, t: `${g}학년 시간표: 블록 ${nb(g)}개 (${BLOCKS.filter(b => bs[g][b].length).join(' ')})` } : { ok: false, t: `${g}학년 시간표에 칠한 블록이 없어요`, warn: true }));
    const reg = rooms().filter(r => !r.special), sp = rooms().filter(r => r.special);
    out.push(reg.length ? { ok: true, t: `교과교실 ${reg.length}개 (${FLOORS.map(f => `${f}층 ${reg.filter(r => r.floor === f).length}`).join(' · ')})${sp.length ? ` · 특별실 ${sp.length}개` : ''}` } : { ok: false, t: '교과교실이 없어요. ② 교실에서 넣어 주세요.' });
    out.push(D.lessons.length ? { ok: true, t: `수업 ${D.lessons.length}개` } : { ok: false, t: '신청이 없어요. ③ 교실 신청에서 넣어 주세요.' });
    const noSlot = D.lessons.filter(l => !(bs[l.grade]?.[l.block] || []).length);
    if (noSlot.length) out.push({ ok: false, t: `시간표에 없는 블록의 수업 ${noSlot.length}개`, sub: noSlot.map(l => `${l.teacher}(${l.grade}학년 ${l.block})`).join(', ') });
    // 같은 선생님이 같은 시간에 두 수업
    const byT = new Map(); D.lessons.forEach(l => { const k = (l.teacher || '').trim(); if (!k) return; if (!byT.has(k)) byT.set(k, []); byT.get(k).push(l); });
    const tc = [];
    byT.forEach((ls, t) => { for (let i = 0; i < ls.length; i++) for (let j = i + 1; j < ls.length; j++) {
      const a = bs[ls[i].grade]?.[ls[i].block] || [], b = new Set(bs[ls[j].grade]?.[ls[j].block] || []);
      const x = a.filter(s => b.has(s)); if (x.length) tc.push(`${t}: ${ls[i].grade}학년 ${ls[i].block} · ${ls[j].grade}학년 ${ls[j].block} (${x.join(' ')})`);
    } });
    if (tc.length) out.push({ ok: false, warn: true, t: `같은 선생님 수업이 같은 시간에 겹쳐요 ${tc.length}건`, sub: tc.join(' / ') });
    // 시간마다 교실 수
    const cap = Solver.capacity(D);
    const short = cap.filter(c => c.need > c.have);
    if (short.length) out.push({ ok: false, t: `교실이 모자란 시간 ${short.length}곳`, sub: short.map(c => `${c.s} 수업 ${c.need} · 교실 ${c.have}`).join(' / ') + ' → 학급 교실이나 나눠 쓰기가 필요해요' });
    else if (cap.length) { const top = [...cap].sort((a, b) => b.need / Math.max(1, b.have) - a.need / Math.max(1, a.have))[0]; out.push({ ok: true, t: `시간마다 교실 수는 충분해요 (가장 붐비는 시간 ${top.s}: 수업 ${top.need} · 교실 ${top.have})` }); }
    return out;
  }
  const lessonTitle = l => `${l.grade}학년 ${l.block} · ${esc(l.teacher)}${l.subject ? ` <span class="muted">(${esc(l.subject)})</span>` : ''}`;
  const roomsText = row => {
    if (!row.rooms.length) return '—';
    if (row.rooms.length === 1) return `<span class="rm">${esc(row.rooms[0].name)}</span>`;
    const g = {}; Object.entries(row.by).forEach(([s, rid]) => (g[rid] ||= []).push(s));
    return row.rooms.map(r => `<span class="rm">${esc(r.name)}</span> <span class="slots">${g[r.id].join('·')}</span>`).join('<br>');
  };
  function vResult() {
    const R = S.D.result, ck = checks();
    let h = `
    <section class="card">
      <h2><b>4</b> 배치 <small>신청 교실 → 같은 층 교실 순서로 최대한 맞추고, 같은 선생님 수업은 되도록 같은 교실로</small></h2>
      <ul class="checks-list">${ck.map(c => `<li class="${c.ok ? '' : c.warn ? 'warn' : 'bad'}"><span class="mk">${c.ok ? '✓' : '!'}</span><span>${esc(c.t)}${c.sub ? `<br><span class="hint">${esc(c.sub)}</span>` : ''}</span></li>`).join('')}</ul>
      <div class="row" style="margin-top:12px">
        <button class="btn primary" data-act="run" ${S.running || !S.D.lessons.length || !rooms().length ? 'disabled' : ''}>${R ? '다시 배치하기' : '배치 시작'}</button>
        ${R ? `<button class="btn small ghost" data-act="clearResult">결과 지우기</button>` : ''}
        ${S.running ? '<span class="progress"><span class="spin" style="width:18px;height:18px;border-width:3px"></span>배치하는 중…</span>' : ''}
        ${R ? `<span class="hint">${new Date(R.at).toLocaleString('ko-KR')} 배치 · 🔒 고정한 수업은 다시 배치해도 그대로예요</span>` : ''}
      </div>
      ${R && stale() ? `<div class="msg warn">배치한 뒤에 시간표 · 교실 · 수업이 바뀌었어요. <b>다시 배치하기</b>를 눌러 주세요.</div>` : ''}
    </section>`;
    if (!R) return h;
    const an = analysis(), st = an.stats;
    h += `<div class="stats">
      <div class="stat"><div class="k">수업</div><div class="v">${st.total}<small>개</small></div></div>
      <div class="stat good"><div class="k">교실 배정</div><div class="v">${st.placed}<small>개</small></div></div>
      <div class="stat"><div class="k">신청 교실 그대로</div><div class="v">${st.pref}<small>/ ${st.prefWant}</small></div></div>
      <div class="stat"><div class="k">같은 층까지</div><div class="v">${st.floor}<small>/ ${st.floorWant}</small></div></div>
      <div class="stat ${st.none ? 'bad' : st.alt ? 'alt' : ''}"><div class="k">${st.none ? '미배정' : '대안 적용'}</div><div class="v">${st.none || st.alt}<small>개${st.none && st.alt ? ` · 대안 ${st.alt}` : ''}</small></div></div>
    </div>`;
    if (an.clash.length) h += `<div class="msg err">같은 시간에 같은 교실이 겹쳐요: ${an.clash.map(c => `${esc(an.P.byId.get(c.rid)?.name || '?')} ${c.s} (${esc(an.lab(c.a))} / ${esc(an.lab(c.b))})`).join(', ')}</div>`;
    // 못 넣은 수업과 대안
    const none = an.rows.filter(r => r.status === 'none');
    if (none.length) {
      h += `<section class="card"><h2>못 넣은 수업 · 대안 <small>${none.length}개 — 적용하면 🔒 고정돼요</small></h2><div class="alts">`;
      none.forEach(({ l }) => {
        const A = an.alts[l.id] || { home: [], whole: [], splits: [] };
        const slots = (bslots()[l.grade]?.[l.block] || []);
        h += `<div class="altc"><h4><i class="dot b${l.block}">${l.block}</i>${lessonTitle(l)}</h4>
          <div class="hint" style="margin:2px 0">${slots.join(' · ')}${l.prefRoom ? ` · 신청 ${esc(anyRoom(l.prefRoom)?.name || '')}` : ''}</div>
          <div class="why">${esc(A.reason)}</div>`;
        if (A.whole.length) h += `<div class="cap">통째로 비어 있는 교실 (자동 배치에서 뺀 특별실)</div>` + A.whole.map(r => altOpt(l, r.name + ` <span class="hint">${floorName(r.floor)}</span>`, { kind: 'manual', room: r.id })).join('');
        h += `<div class="cap">빈 학급 교실 쓰기</div>` + (A.home.length ? A.home.map(r => altOpt(l, `${esc(r.name)} 학급 교실 <span class="hint">${floorName(r.floor)}</span>`, { kind: 'home', room: r.id })).join('') : '<div class="empty">그 시간에 모두 비는 학급 교실이 없어요</div>');
        h += `<div class="cap">시간을 나눠 두 교실 쓰기</div>` + (A.splits.length ? A.splits.map((sp, i) => {
          const g = {}; Object.entries(sp.by).forEach(([s, rid]) => (g[rid] ||= []).push(s));
          return altOpt(l, sp.rooms.map(r => `${slots.filter(s => sp.by[s] === r.id).join('·')} → <b>${esc(r.name)}</b>${r.home ? '<span class="hint">(학급)</span>' : ''}`).join(' / '), { kind: 'split', i });
        }).join('') : '<div class="empty">두 교실로 나눠도 안 돼요. 교실을 더 넣거나 다른 수업을 옮겨 보세요.</div>');
        h += `<div class="row end"><button class="btn small ghost" data-act="change" data-id="${l.id}">직접 고르기</button></div></div>`;
      });
      h += `</div></section>`;
    }
    // 수업별 결과
    const rows = [...an.rows].sort((a, b) => byName(a.l.grade, b.l.grade) || byName(a.l.block, b.l.block) || byName(a.l.teacher, b.l.teacher));
    let prev = '';
    h += `<section class="card"><h2>수업별 교실 <small>교실을 눌러 직접 바꿀 수 있어요</small></h2>
      <div class="tablewrap tall"><table class="tbl"><thead><tr><th>학년</th><th>블록</th><th>시간</th><th>선생님</th><th>과목</th><th>신청 교실</th><th>배정 교실</th><th>결과</th><th>고정</th><th class="l">메모</th></tr></thead><tbody>
      ${rows.map(x => { const l = x.l, k = l.grade + l.block, sep = prev && prev !== k; prev = k; const lock = !!R.locked?.[l.id];
        return `<tr class="${sep ? 'gsep' : ''}"><td>${l.grade}</td><td><i class="dot b${l.block}">${l.block}</i></td><td class="slots">${l.slots.join(' · ') || '—'}</td>
          <td><b>${esc(l.teacher)}</b></td><td class="slots">${esc(l.subject) || ''}</td>
          <td class="slots">${l.prefRoom ? esc(anyRoom(l.prefRoom)?.name || '(지운 교실)') : '—'}</td>
          <td><button class="btn small ghost" data-act="change" data-id="${l.id}">${roomsText(x)}</button></td>
          <td><span class="st ${x.status}">${STATUS[x.status]}</span></td>
          <td><button class="ic ${lock ? 'lockon' : ''}" data-act="lock" data-id="${l.id}" title="${lock ? '고정 풀기' : '이 교실로 고정'}">${lock ? '🔒' : '🔓'}</button></td>
          <td class="note">${esc(x.note)}</td></tr>`; }).join('')}
      </tbody></table></div></section>`;
    h += matrix(an);
    return h;
  }
  function altOpt(l, label, o) {
    return `<div class="opt"><span>${label}</span><button class="btn small" data-act="applyAlt" data-id="${l.id}" data-kind="${o.kind}" ${o.room ? `data-room="${o.room}"` : ''} ${o.i !== undefined ? `data-i="${o.i}"` : ''}>적용</button></div>`;
  }
  // 교실 × 시간 현황
  function matrix(an) {
    const bs = bslots(), used = new Set();
    GRADES.forEach(g => BLOCKS.forEach(b => bs[g][b].forEach(s => used.add(s))));
    const cols = Solver.slotList(+S.D.periods).filter(s => used.has(s));
    if (!cols.length) return '';
    const days = DAYS.map(d => [d, cols.filter(s => s[0] === d)]).filter(x => x[1].length);
    const homesUsed = homes().filter(h => an.occ.has(h.id));
    const groups = [...FLOORS.map(f => [`${f}층`, rooms().filter(r => !r.special && r.floor === f).sort((a, b) => byName(a.name, b.name))]),
      ['특별실', rooms().filter(r => r.special).sort((a, b) => byName(a.name, b.name))], ['학급 교실 (대안)', homesUsed]].filter(g => g[1].length);
    const who = s => GRADES.map(g => { const v = S.D.grades[g].grid[s] || ''; return BLOCKS.includes(v) ? `${g}${v}` : ''; }).filter(Boolean).join(' ');
    let h = `<section class="card"><h2>교실 현황 <small>교실 × 시간 · 칸 = 학년·블록 선생님</small></h2>
      <div class="tablewrap tall"><table class="mx"><thead>
      <tr><th rowspan="2" style="z-index:2;left:0">교실</th>${days.map(([d, ss]) => `<th class="day" colspan="${ss.length}">${d}</th>`).join('')}</tr>
      <tr>${days.map(([, ss]) => ss.map((s, i) => `<th class="${i ? '' : 'day'}" title="${who(s)}">${s.slice(1)}<br><span style="font-size:11px">${who(s)}</span></th>`).join('')).join('')}</tr></thead><tbody>`;
    groups.forEach(([gname, list]) => {
      h += `<tr class="fl"><th colspan="${cols.length + 1}">${gname}</th></tr>`;
      list.forEach(r => {
        h += `<tr><th>${esc(r.name)}</th>${days.map(([, ss]) => ss.map((s, i) => {
          const id = an.occ.get(r.id)?.get(s), l = id && an.lById.get(id);
          const cls = i ? '' : 'd0';
          if (l) return `<td class="${cls} b${l.block}" title="${esc(`${l.grade}학년 ${l.block} ${l.teacher} ${l.subject || ''}`)}"><b>${l.grade}${l.block}</b> ${esc(l.teacher)}</td>`;
          if (r.home && !Solver.homeFree(S.D, r.home, s)) return `<td class="${cls} na" title="학급 수업"></td>`;
          return `<td class="${cls}"></td>`;
        }).join('')).join('')}</tr>`;
      });
    });
    return h + `</tbody></table></div><p class="hint">빗금 = 그 학급이 수업 중이라 쓸 수 없는 시간</p></section>`;
  }
  function run() {
    if (S.running) return;
    const R = S.D.result, locked = {}, kind = {};
    // 고정한 수업은 지금도 맞는지 확인하고 그대로 둠 (교실이 지워졌거나 블록 시간이 바뀌었으면 풂)
    const bs = bslots(), ids = new Set([...rooms(), ...homes()].map(r => r.id));
    S.D.lessons.forEach(l => {
      if (!R?.locked?.[l.id]) return;
      const by = R.assign?.[l.id], sl = bs[l.grade]?.[l.block] || [];
      if (by && sl.length === Object.keys(by).length && sl.every(s => ids.has(by[s]))) { locked[l.id] = by; kind[l.id] = R.kind?.[l.id] || 'manual'; }
    });
    S.running = true; render(); busy(1);
    setTimeout(() => {
      try {
        const n = S.D.lessons.length;
        const r = Solver.solve(S.D, { locked, ms: Math.min(2500, 500 + n * 25) });
        S.D.result = { at: Date.now(), sig: sig(S.D), assign: r.assign, locked: Object.fromEntries(Object.keys(locked).map(k => [k, true])), kind };
        S.running = false; changed();
        const st = analysis().stats;
        toast(st.none ? `${st.total}개 중 ${st.total - st.none}개를 배치했어요. ${st.none}개는 대안을 확인해 주세요.` : `${st.total}개 수업을 모두 배치했어요.`);
      } catch (e) { S.running = false; render(); toast('배치하지 못했어요: ' + e.message); console.error(e); }
      finally { busy(-1); }
    }, 40);
  }
  function setAssign(id, by, kind, lock = true) {
    const R = S.D.result; R.assign[id] = by; R.locked ||= {}; R.kind ||= {};
    if (lock && by) { R.locked[id] = true; R.kind[id] = kind; } else { delete R.locked[id]; delete R.kind[id]; }
    // 직접 바꾼 것은 결과를 새로 만든 것이 아니므로 sig는 그대로 (자료가 그대로면 '바뀌었어요' 안내가 안 뜸)
    changed();
  }
  function openChange(id) {
    const an = analysis(), row = an.rows.find(r => r.l.id === id); if (!row) return;
    const l = row.l, cur = new Set(row.rooms.map(r => r.id));
    const list = [...FLOORS.map(f => [`${f}층`, rooms().filter(r => !r.special && r.floor === f)]), ['특별실', rooms().filter(r => r.special)], ['학급 교실', homes()]]
      .filter(g => g[1].length);
    const item = r => {
      const cf = an.conflictsFor(r, l), on = cur.has(r.id) && cur.size === 1;
      return `<div class="opt"><span><b>${esc(r.name)}</b> ${r.id === l.prefRoom ? '<span class="st pref">신청</span>' : ''} ${on ? '<span class="st floor">지금</span>' : ''}
        <span class="hint">${cf.length ? '겹침: ' + esc(cf.map(c => `${c.s} ${c.why}`).join(', ')) : '모든 시간 비어 있음'}</span></span>
        <button class="btn small" data-act="pick" data-id="${l.id}" data-room="${r.id}" ${cf.length || on ? 'disabled' : ''}>고르기</button></div>`;
    };
    modal(`<h3>${lessonTitle(l)}</h3><p class="hint">${l.slots.join(' · ')} · 고르면 🔒 고정돼요. 겹치는 교실은 먼저 그 수업을 옮겨 주세요.</p>
      ${list.map(([n, rs]) => `<div class="cap" style="font-weight:800;margin:12px 0 2px">${n}</div>${rs.sort((a, b) => byName(a.name, b.name)).map(item).join('')}`).join('')}
      <div class="row end" style="margin-top:14px">${row.rooms.length ? `<button class="btn small danger" data-act="unassign" data-id="${l.id}">배정 비우기</button>` : ''}</div>`, true);
  }

  // ───────────── 클릭 · 입력 ─────────────
  document.addEventListener('click', async e => {
    const t = e.target.closest('[data-act]'); if (!t) return;
    const act = t.dataset.act, id = t.dataset.id;
    const L = () => S.D.lessons.find(l => l.id === id);
    switch (act) {
      case 'addRoom': { const inp = document.querySelector(`[data-addroom="${t.dataset.floor}"]`); addRooms(t.dataset.floor, inp.value, false); break; }
      case 'addSpecial': addRooms($('#spFloor').value, $('#spName').value, true); break;
      case 'editRoom': openRoom(id); break;
      case 'editCell': openCell(t.dataset.room || '', t.dataset.key || ''); break;
      case 'pasteSheet': openPaste(); break;
      case 'delRoom': {
        const r = roomById(id), used = S.D.lessons.filter(l => l.prefRoom === id);
        if (!await ask(`${r.name} 교실을 지울까요?${used.length ? `\n이 교실 신청 ${used.length}개는 '교실 안 정함'으로 옮겨져요.` : ''}`, { ok: '지우기', danger: true })) break;
        remember(`${r.name} 지우기`);
        S.D.rooms = rooms().filter(x => x.id !== id); used.forEach(l => l.prefRoom = '');
        closeModal();
        changed(); break;
      }
      case 'delLesson': { const l = L(); if (!await ask(`${l.teacher} 선생님 ${l.grade}학년 ${l.block} 수업을 지울까요?`, { ok: '지우기', danger: true })) break; S.D.lessons = S.D.lessons.filter(x => x.id !== id); changed(); break; }
      case 'run': run(); break;
      case 'clearResult': if (await ask('배치 결과와 고정한 교실을 모두 지울까요?', { ok: '지우기', danger: true })) { remember('결과 지우기'); S.D.result = null; changed(); } break;
      case 'lock': {
        const R = S.D.result; R.locked ||= {}; R.kind ||= {};
        if (R.locked[id]) { delete R.locked[id]; delete R.kind[id]; }
        else if (R.assign[id]) { R.locked[id] = true; R.kind[id] = 'manual'; }
        else { toast('배정된 교실이 없어서 고정할 수 없어요.'); break; }
        changed(); break;
      }
      case 'change': openChange(id); break;
      case 'pick': {
        const l = analysis().lById.get(id), r = [...rooms(), ...homes()].find(x => x.id === t.dataset.room);
        const by = {}; l.slots.forEach(s => by[s] = r.id);
        closeModal(); setAssign(id, by, r.home ? 'home' : 'manual');
        toast(`${l.teacher} 선생님 수업을 ${r.name}(으)로 정했어요.`); break;
      }
      case 'unassign': closeModal(); setAssign(id, null, '', false); break;
      case 'applyAlt': {
        const an = analysis(), l = an.lById.get(id), A = an.alts[id]; let by = {};
        if (t.dataset.kind === 'split') by = { ...A.splits[+t.dataset.i].by };
        else l.slots.forEach(s => by[s] = t.dataset.room);
        setAssign(id, by, t.dataset.kind);
        toast('대안을 적용하고 고정했어요.'); break;
      }
    }
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.isComposing) return;
    if (e.target.matches('[data-addroom]')) { e.preventDefault(); addRooms(e.target.dataset.addroom, e.target.value, false); }
    else if (e.target.matches('#spName')) { e.preventDefault(); addRooms($('#spFloor').value, $('#spName').value, true); }
  });
  document.addEventListener('input', e => { if (e.target.id === 'etcLabel') S.etc = e.target.value; });
  document.addEventListener('change', e => {
    const t = e.target;
    if (t.dataset.f) {
      const f = t.dataset.f, D = S.D;
      if (f === 'periods') D.periods = +t.value;
      else if (f === 'classes') D.grades[t.dataset.g].classes = Math.max(0, Math.min(20, +t.value || 0));
      else if (f === 'hfloor') D.grades[t.dataset.g].floor = t.value.replace(/[^0-9]/g, '');
      else if (f === 'cfloor') { const G = D.grades[t.dataset.g]; G.floors ||= {}; const v = t.value.replace(/[^0-9]/g, ''); if (v) G.floors[t.dataset.k] = v; else delete G.floors[t.dataset.k]; }
      else if (f === 'useSpecial') D.useSpecial = t.checked;
      changed(); return;
    }
  });

  // ───────────── 도구 ─────────────
  $('#exportBtn').onclick = () => {
    const blob = new Blob([JSON.stringify({ app: 'room-assign', year: S.year, term: S.term, data: S.D }, null, 1)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `교실배치_${S.year}.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  $('#importFile').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try {
      const j = JSON.parse(await f.text()), d = j.data || j;
      if (!d.grades || !Array.isArray(d.rooms) || !Array.isArray(d.lessons)) throw new Error('교실 배치 백업 파일이 아니에요');
      if (!await ask(`${j.year ? j.year + '학년도 ' : ''}백업으로 지금(${S.year}학년도) 자료를 바꿀까요?`, { ok: '바꾸기' })) return;
      remember('백업 불러오기'); S.D = normalize(d); changed(); toast('백업을 불러왔어요.');
    } catch (err) { toast('불러오지 못했어요: ' + err.message); }
  };
  $('#copyBtn').onclick = async () => {
    busy(1);
    try {
      const years = await S.api.listYears(), opts = [];
      for (const y of years) for (const t of await S.api.listTerms(y)) if (y !== S.year) opts.push([y, t]);
      if (!opts.length) { toast('가져올 지난 자료가 없어요.'); return; }
      modal(`<h3>지난 자료 가져오기</h3>
        <label class="fld">가져올 자료 <select id="cpFrom">${opts.reverse().map(([y, t]) => `<option value="${y}|${t}">${y}학년도${t === TERM ? '' : ' ' + t}</option>`).join('')}</select></label>
        <div style="margin:12px 0">
          <label class="check"><input type="checkbox" id="cpTT" checked> 시간표 (반 수 · 학급 교실 층 포함)</label><br>
          <label class="check"><input type="checkbox" id="cpRooms" checked> 교실 · 특별실</label><br>
          <label class="check"><input type="checkbox" id="cpLessons"> 교실 신청</label>
        </div>
        <p class="hint">고른 것만 지금(${S.year}학년도) 자료를 바꿔요. 배치 결과는 가져오지 않아요.</p>
        <div class="row end"><button class="btn primary" id="cpGo">가져오기</button></div>`);
      $('#cpGo').onclick = async () => {
        const [y, t] = $('#cpFrom').value.split('|'), src = normalize(await S.api.getTerm(y, t));
        remember('지난 자료 가져오기');
        const D = S.D;
        if ($('#cpTT').checked) { D.periods = src.periods; D.grades = src.grades; }
        if ($('#cpRooms').checked) { D.rooms = src.rooms; D.useSpecial = src.useSpecial; }
        if ($('#cpLessons').checked) {
          const nameOf = new Map(src.rooms.map(r => [r.id, r.name]));
          D.lessons = src.lessons.map(l => { const nm = nameOf.get(l.prefRoom); const r = nm && D.rooms.find(x => x.name === nm); return { ...l, id: newId(), prefRoom: r ? r.id : '' }; });
        }
        D.result = null; closeModal(); changed(); toast(`${y}학년도 자료를 가져왔어요.`);
      };
    } finally { busy(-1); }
  };
  $('#accessBtn').onclick = async () => {
    const a = await S.api.getAccess();
    modal(`<h3>사용자 관리</h3><p class="hint">관리자: ${esc(a.owner)}<br>함께 쓸 구글 계정 이메일을 한 줄에 하나씩 적으세요.</p>
      <textarea id="accEmails" rows="6">${esc((a.emails || []).join('\n'))}</textarea>
      <div class="row end"><button class="btn primary" id="accSave">저장</button></div>`);
    $('#accSave').onclick = async () => {
      const emails = [...new Set($('#accEmails').value.split(/[\s,]+/).map(s => s.trim().toLowerCase()).filter(s => s.includes('@')))];
      try { await S.api.setAccess(emails); closeModal(); toast('저장했어요.'); } catch (e) { toast('저장하지 못했어요: ' + e.message); }
    };
  };
  $('#sampleBtn').onclick = async () => {
    if (!S.fresh && !await ask('지금 입력한 자료를 예시 자료로 바꿀까요?\n지금 자료는 위의 ↶ 되돌리기로 다시 살릴 수 있어요.', { ok: '예시로 바꾸기', danger: true })) return;
    if (!S.fresh) remember('예시 자료 넣기');
    S.D = normalize(sample()); changed(); S.view = 'result'; render(); toast('예시 자료를 넣었어요. 배치 시작을 눌러 보세요.');
  };
  function sample() {
    const D = DEF();
    D.grades['2'].floor = '4'; D.grades['3'].floor = '3';
    D.grades['3'].grid = { 월1: 'A', 월3: 'B', 월5: 'E', 화2: 'C', 화3: 'D', 화6: 'E', 수1: 'D', 수4: 'A', 수5: 'F', 수7: '-', 목2: 'B', 목4: 'F', 목5: 'C', 목6: 'E', 금1: 'C', 금3: 'F', 금4: 'D', 월7: '-', 금7: '-', 월6: '자치 동아' };
    const R = (name, floor, special) => { const r = { id: newId(), name, floor, special: !!special }; D.rooms.push(r); return r; };
    ['301', '302', '303', '304'].forEach(n => R(n, '3')); ['401', '402', '403'].forEach(n => R(n, '4')); ['501', '502', '503', '504'].forEach(n => R(n, '5'));
    R('화학실', '2', true); R('컴퓨터실', '5', true);
    const rid = n => D.rooms.find(r => r.name === n)?.id || '';
    const T = [
      ['김하늘', '2', 'A', '물리학Ⅰ', '301', ''], ['이도윤', '2', 'A', '경제', '', '4'], ['박서연', '2', 'A', '윤리와 사상', '402', ''], ['최유나', '2', 'A', '일본어Ⅰ', '', ''], ['정민준', '2', 'A', '정보', '컴퓨터실', ''],
      ['강지우', '2', 'B', '화학Ⅰ', '화학실', ''], ['조하은', '2', 'B', '한국지리', '401', ''], ['윤서준', '2', 'B', '심리학', '', '5'], ['장예린', '2', 'B', '기하', '303', ''], ['임도현', '2', 'B', '세계사', '', ''],
      ['한지민', '2', 'C', '생명과학Ⅰ', '302', ''], ['서지안', '2', 'C', '정치와 법', '', '4'], ['신유진', '2', 'C', '중국어Ⅰ', '501', ''], ['김하늘', '2', 'C', '물리학Ⅰ', '301', ''], ['권태오', '2', 'C', '미적분', '', ''], ['황보람', '2', 'C', '사회문화', '402', ''],
      ['안소율', '2', 'D', '지구과학Ⅰ', '304', ''], ['송민재', '2', 'D', '경제', '', '4'], ['전하린', '2', 'D', '음악 연주', '', ''], ['홍준서', '2', 'D', '확률과 통계', '502', ''],
      ['유다인', '2', 'E', '고전 읽기', '', '3'], ['이도윤', '2', 'E', '경제', '403', ''], ['조하은', '2', 'E', '여행지리', '401', ''], ['박서연', '2', 'E', '윤리와 사상', '402', ''], ['정민준', '2', 'E', '정보', '컴퓨터실', ''],
      ['강지우', '2', 'F', '화학Ⅰ', '화학실', ''], ['장예린', '2', 'F', '기하', '303', ''], ['신유진', '2', 'F', '중국어Ⅰ', '501', ''], ['권태오', '2', 'F', '미적분', '', '5'],
      ['문가온', '3', 'A', '물리학Ⅱ', '301', ''], ['백시우', '3', 'A', '언어와 매체', '', '3'], ['남도하', '3', 'A', '생활과 윤리', '', ''], ['오채원', '3', 'A', '세계지리', '', '4'],
      ['배윤호', '3', 'B', '화법과 작문', '302', ''], ['구아린', '3', 'B', '화학Ⅱ', '화학실', ''], ['문가온', '3', 'B', '물리학Ⅱ', '301', ''], ['노지호', '3', 'B', '경제 수학', '', ''],
      ['류하준', '3', 'C', '생명과학Ⅱ', '302', ''], ['백시우', '3', 'C', '언어와 매체', '301', ''], ['남도하', '3', 'C', '생활과 윤리', '', '3'], ['진서아', '3', 'C', '사회문제 탐구', '', '4'], ['오채원', '3', 'C', '세계지리', '402', ''], ['노지호', '3', 'C', '경제 수학', '', '5'],
      ['배윤호', '3', 'D', '화법과 작문', '', '3'], ['구아린', '3', 'D', '화학Ⅱ', '화학실', ''], ['류하준', '3', 'D', '생명과학Ⅱ', '', ''],
      ['진서아', '3', 'E', '사회문제 탐구', '', ''], ['문가온', '3', 'E', '물리학Ⅱ', '301', ''], ['노지호', '3', 'E', '경제 수학', '', ''],
      ['백시우', '3', 'F', '심화 국어', '', '3'], ['류하준', '3', 'F', '생명과학Ⅱ', '302', ''], ['오채원', '3', 'F', '여행지리', '', ''], ['남도하', '3', 'F', '윤리 탐구', '303', ''], ['배윤호', '3', 'F', '독서', '', ''], ['구아린', '3', 'F', '화학Ⅱ', '', '2'],
    ];
    let k = 0;
    const reg = D.rooms.filter(r => !r.special);
    D.lessons = T.map(([teacher, grade, block, subject, room, floor]) => {
      const pick = rid(room) || (reg.filter(r => !floor || r.floor === floor)[k++ % (floor ? 3 : reg.length)] || reg[0]).id;
      return { id: newId(), teacher, grade, block, subject, prefRoom: pick };
    });
    return D;
  }

  boot().catch(e => { $('#loading').innerHTML = `<div class="msg err">시작하지 못했어요: ${esc(e.message)}</div>`; console.error(e); });
})();
