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
  const STEPS = [['tt', '시간표'], ['rooms', '교실'], ['lessons', '교실 신청'], ['result', '배치'], ['print', '교실 시간표']];
  const SPECIAL_FLOORS = ['', '1', '2', '3', '4', '5', '6'];
  const STATUS = { pref: '신청 교실', floor: '같은 층', other: '다른 교실', any: '배정', home: '학급 교실', split: '나눠 쓰기', none: '미배정' };

  // 보내 준 2학년 시간표 (빈칸 = 학급 수업, '-' = 수업 없음)
  const GRID2 = { 월2: 'A', 월4: 'F', 월6: '자치 동아', 월7: '-', 화1: 'B', 화2: 'C', 화4: 'D', 화5: 'E',
    수2: 'E', 수3: 'D', 수5: 'C', 수6: 'B', 수7: '-', 목1: 'A', 목3: 'F', 금2: 'E', 금3: 'B', 금5: 'C', 금6: 'D', 금7: '-' };
  const DEF = () => ({
    periods: 7,
    grades: { '2': { classes: 7, floor: '', grid: { ...GRID2 } }, '3': { classes: 7, floor: '', grid: { 월7: '-', 수7: '-', 금7: '-' } } },
    rooms: [], lessons: [], useSpecial: false, result: null,
    notes: {}, special: [], print: { etc: true },
  });
  const sig = D => JSON.stringify([D.periods, D.grades, D.rooms, D.lessons.map(l => [l.id, l.grade, l.block, l.prefRoom, l.teacher]), D.useSpecial, D.notes || {}, D.special || []]);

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
    S.api.onUser(u => u ? enter(u) : showLogin(''));
  }
  function showLogin(msg) {
    $('#loading').hidden = true; $('#app').hidden = true; $('#login').hidden = false;
    $('#loginMsg').textContent = msg; $('#who').textContent = '';
    $('#accessBtn').hidden = true; $('#logoutBtn').hidden = true;
    $('#loginUrlBox').hidden = !S.api.needUrl;
    document.querySelectorAll('#login .setup-only').forEach(e => e.hidden = !S.api.needUrl);
    document.querySelectorAll('#login .shared-only').forEach(e => e.hidden = S.api.needUrl);
    if (S.api.needUrl && !$('#loginUrl').value) $('#loginUrl').value = S.api.url || '';
    ($('#loginUrlBox').hidden || $('#loginUrl').value ? $('#loginPw') : $('#loginUrl')).focus();
  }
  const doLogin = async () => {
    const b = $('#loginBtn'); b.disabled = true; $('#loginMsg').textContent = '확인하는 중…';
    try { await S.api.signIn({ url: $('#loginUrl').value, key: $('#loginPw').value }); $('#loginPw').value = ''; }
    catch (e) { $('#loginMsg').textContent = e.message; }
    finally { b.disabled = false; }
  };
  $('#loginBtn').onclick = doLogin;
  ['#loginUrl', '#loginPw'].forEach(q => $(q).onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) doLogin(); });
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
    $('#who').textContent = S.api.mode === 'sheet' ? '구글 시트에 저장' : u.email; $('#logoutBtn').hidden = S.api.mode === 'mock'; $('#accessBtn').hidden = true;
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
    D.rooms ||= []; D.lessons = (D.lessons || []).filter(l => l.prefRoom);
    D.notes ||= {}; D.print = Object.assign({ etc: true }, D.print); delete D.print.term; D.special ||= [];
    delete D.updatedAt; delete D.by;
    return D;
  }
  // 예전 '예시 자료 넣기'로 들어간 내용만 골라 지우기 (직접 넣은 것은 그대로)
  const SAMPLE_T = new Set('김하늘 이도윤 박서연 최유나 정민준 강지우 조하은 윤서준 장예린 임도현 한지민 서지안 신유진 권태오 황보람 안소율 송민재 전하린 홍준서 유다인 문가온 백시우 남도하 오채원 배윤호 구아린 노지호 류하준 진서아'.split(' '));
  const SAMPLE_R = new Set('301 302 303 304 401 402 403 501 502 503 504 화학실 컴퓨터실'.split(' '));
  function dropSample() {
    const D = S.D;
    if (D.lessons.filter(l => SAMPLE_T.has(l.teacher)).length < 20) return false;
    remember('예시 자료 지우기');
    D.lessons = D.lessons.filter(l => !SAMPLE_T.has(l.teacher));
    D.rooms = D.rooms.filter(r => !SAMPLE_R.has(r.name) || D.lessons.some(l => l.prefRoom === r.id));
    const g3 = D.grades['3'];
    if (g3.grid['월1'] === 'A' && g3.grid['목6'] === 'E' && g3.grid['금4'] === 'D') {   // 예시 3학년 시간표 그대로면 비우기
      g3.grid = DEF().grades['3'].grid;
      if (g3.floor === '3') g3.floor = '';
      if (D.grades['2'].floor === '4') D.grades['2'].floor = '';
    }
    D.result = null;
    return true;
  }
  async function loadTerm() {
    $('#view').innerHTML = '<div class="center"><div class="spin"></div>불러오는 중…</div>';
    busy(1);
    try {
      const d = await S.api.getTerm(S.year, S.term);
      S.D = normalize(d); S.fresh = !d; S.an = null;
      if (dropSample()) { changed(false); toast('예전에 넣은 예시 자료를 지웠어요. 필요하면 ↶ 되돌리기를 누르세요.'); }
      $('#saveState').textContent = '';
      render();
    } catch (e) { $('#view').innerHTML = `<div class="msg err">불러오지 못했어요: ${esc(e.message)}</div>`; }
    finally { busy(-1); }
  }

  // ───────────── 그리기 ─────────────
  function render() {
    renderTop();
    const v = S.view;
    $('#view').innerHTML = v === 'tt' ? vTT() : v === 'rooms' ? vRooms() : v === 'lessons' ? vLessons() : v === 'print' ? vPrint() : vResult();
    if (S.pickB) pickApply();
  }
  function renderTop() {
    showUndo();
    const bs = bslots(), nb = GRADES.reduce((a, g) => a + BLOCKS.filter(b => bs[g][b].length).length, 0);
    const cnt = { tt: `블록 ${nb}`, rooms: `${rooms().length}개`, lessons: `${S.D.lessons.length}개`,
      result: S.D.result ? (() => { const st = analysis().stats; return `${st.placed + st.alt}/${st.total}`; })() : '', print: `${rooms().length}실` };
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
  // 배치 결과 칸 오른쪽 클릭: 고정하기 / 고정 풀기 (고정한 수업은 다시 배치해도 그 교실 그대로)
  document.addEventListener('contextmenu', e => {
    const td = e.target.closest('td.rq.res[data-ids]'); if (!td || !S.D.result) return;
    e.preventDefault(); closeCtx();
    const R = S.D.result, ids = td.dataset.ids.split(' ').filter(id => R.assign?.[id]);
    if (!ids.length) return;
    const l0 = S.D.lessons.find(l => l.id === ids[0]), on = ids.every(id => R.locked?.[id]);
    const m = document.createElement('div'); m.id = 'ctx'; m.className = 'ctx';
    m.innerHTML = `<div class="ctxh">${esc(l0?.teacher || '')} · ${esc(l0?.subject || '')}</div>
      ${on ? '<button data-pin="0">고정 풀기 <span class="hint">(다시 배치할 때 움직일 수 있어요)</span></button>'
            : '<button data-pin="1">📌 고정하기 <span class="hint">(다시 배치해도 이 교실 그대로)</span></button>'}
      ${ids.map(id => { const l = S.D.lessons.find(x => x.id === id); return `<button data-pick="${id}">${l?.block || ''}블록 교실 목록에서 고르기 <span class="hint">(특별실 · 배정 취소)</span></button>`; }).join('')}`;
    document.body.appendChild(m);
    m.style.left = Math.min(e.clientX, innerWidth - m.offsetWidth - 8) + 'px'; m.style.top = Math.min(e.clientY, innerHeight - m.offsetHeight - 8) + 'px';
    m.onclick = ev => {
      const pk = ev.target.closest('[data-pick]'); if (pk) { closeCtx(); openChange(pk.dataset.pick); return; }
      const b = ev.target.closest('[data-pin]'); if (!b) return; closeCtx();
      const pin = b.dataset.pin === '1'; remember(pin ? '고정하기' : '고정 풀기');
      R.locked ||= {}; R.kind ||= {};
      ids.forEach(id => { if (pin) { R.locked[id] = true; R.kind[id] ||= 'manual'; } else { delete R.locked[id]; delete R.kind[id]; } });
      changed(); toast(pin ? `${l0?.teacher || ''} 선생님 수업을 고정했어요. 다시 배치해도 그대로예요.` : '고정을 풀었어요.');
    };
  });
  // 결과 칸에 마우스: 옮겨도 겹치지 않는 교실 열을 연한 초록으로
  let altOn = null;
  const altClear = () => { document.querySelectorAll('.alt-ok').forEach(x => x.classList.remove('alt-ok')); altOn = null; };
  document.addEventListener('mouseover', e => {
    if (drag) return;   // 끄는 동안에는 끌기 시작한 것의 초록을 그대로 둬요
    // 블록 글자 위면 그 블록만, 칸의 다른 곳이면 묶음 전체 기준. 블록을 고른 동안에는 다른 글자에 대면 미리 보여 주고, 벗어나면 고른 블록으로 돌아와요
    const dot = e.target.closest?.('td.rq.res .dot[data-alts]');
    if (S.pickB && !dot) { if (!altOn?.matches('.picked')) pickApply(); return; }
    const td = dot || e.target.closest?.('td.rq.res'); if (td === altOn) return;
    altShow(td);
  });
  // 블록 글자를 누르면 그 블록만 고른 상태: 초록 교실 칸(또는 위 교실 이름)을 누르면 거기로 옮겨요. 다시 누르거나 Esc면 취소
  function pickClear() { if (!S.pickB) return; S.pickB = null; document.querySelectorAll('.dot.picked').forEach(x => x.classList.remove('picked')); altClear(); }
  function pickApply() {
    const p = S.pickB; if (!p) return;
    const dot = document.querySelector(`td.rq.res .dot[data-id="${CSS.escape(p.id)}"][data-drag$="|${CSS.escape(p.from)}"]`);
    if (!dot) { S.pickB = null; return; }
    altShow(dot); dot.classList.add('picked');
  }
  document.addEventListener('click', e => {
    if (!S.pickB || e.target.closest('.dot[data-act="pickBlock"]')) return;
    const t = e.target.closest('table.sheet.rs [data-drop], table.sheet.rs th[data-col]');
    const p = S.pickB; pickClear();
    if (!t) return;
    e.stopPropagation(); e.preventDefault();
    const to = t.dataset.drop || t.dataset.col;
    if (to && to !== p.from) moveGroup(p.key, p.from, to, [p.id]);
  }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') pickClear(); });
  function altShow(td) {
    altClear(); if (!td?.dataset.alts) return; altOn = td;
    td.dataset.alts.split(' ').forEach(id => document.querySelectorAll(`table.sheet [data-drop="${CSS.escape(id)}"], table.sheet th[data-col="${CSS.escape(id)}"]`).forEach(x => x.classList.add('alt-ok')));
  }
  document.addEventListener('contextmenu', e => {
    const td = e.target.closest('table.tt td[data-s]'); if (!td) return;
    e.preventDefault(); closeCtx();
    const g = td.dataset.g, s = td.dataset.s, cur = S.D.grades[g].grid[s] || '';
    selectCell(g, s);
    const m = document.createElement('div'); m.id = 'ctx'; m.className = 'ctx';
    m.innerHTML = `<div class="ctxh">${g}학년 ${s.slice(0, 1)}요일 ${s.slice(1)}교시</div>
      <button data-ctx="">학급 수업 <span class="hint">(빈칸으로)</span></button>
      <button data-ctx="-"><i class="mini none"></i>수업 없음 <span class="hint">(사선)</span></button>
      <div class="ctxetc"><input id="ctxEtc" value="${esc(cur && !isB(cur) && cur !== '-' ? cur : S.etc)}" placeholder="기타 내용"><button data-ctx="#" class="btn small">기타로</button></div>`;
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
          ${f ? `<div class="addline"><input class="inp" data-addroom="${f}" placeholder="교실 이름 (쉼표로 여러 개)"><button class="btn small" data-act="addRoom" data-floor="${f}">추가</button></div>`
            : '<p class="hint" style="margin:0">신청표에서 가져온 교실이에요. 이름을 눌러 층을 정해 주세요.</p>'}
        </div>`).join('')}</div>
      <p class="hint">쉼표로 여러 개를 한 번에 넣을 수 있어요. 교실 이름을 누르면 이름 · 층을 바꿀 수 있어요.</p>
    </section>
    <section class="card">
      <h2>특별실 <small>과학실 · 컴퓨터실 · 영어전용교실 등</small></h2>
      <div class="chips">${sp.map(roomChip).join('') || '<span class="empty">아직 없어요</span>'}</div>
      <div class="row">
        <input class="inp" id="spName" placeholder="특별실 이름 (쉼표로 여러 개)" style="width:240px">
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
  // 신청받을 교실 순서: 층별 교과교실 → 특별실 → 학급 교실
  function formRooms() {
    const reg = f => rooms().filter(r => !r.special && (f ? r.floor === f : !FLOORS.includes(r.floor))).sort((a, b) => byName(a.name, b.name));
    return [...regFloors().flatMap(f => reg(f).map(r => ({ name: r.name, sub: floorName(r.floor) }))),
      ...rooms().filter(r => r.special).sort((a, b) => byName(a.name, b.name)).map(r => ({ name: r.name, sub: '특별실' })),
      ...homes().map(h => ({ name: h.name, sub: `${h.home}학년 학급 교실` }))];
  }
  // 신청 양식(엑셀) 내려받기: 신청 · 적는 방법 · 교실 목록
  function downloadForm() {
    const list = formRooms(), N = 300, bs = bslots();
    const H = ['교실', '선생님', '학년', '과목', '블록'].map(v => ({ v, s: 1 }));
    const blank = () => Array.from({ length: 5 }, () => ({ v: '', s: 5 }));
    const blockLines = GRADES.map(g => { const u = usedB(g); return [`${g}학년`, u.length ? u.map(b => `${b}: ${bs[g][b].join(' ')}`).join('   ') : '(시간표에 블록이 아직 없어요)']; });
    const guide = [
      [{ v: `${S.year}학년도 선택과목 교실 신청 — 적는 방법`, s: 2 }],
      [],
      [{ v: '1', s: 1 }, { v: "'신청' 시트에 신청 하나를 한 줄에 적어 주세요.", s: 3 }],
      [{ v: '2', s: 1 }, { v: "교실: 칸을 누르면 나오는 목록에서 고르세요. ('교실 목록' 시트 참고)", s: 3 }],
      [{ v: '3', s: 1 }, { v: '선생님: 함께 하시면 쉼표로 이어 적어요.', s: 3 }],
      [{ v: '4', s: 1 }, { v: '학년: 2 또는 3', s: 3 }],
      [{ v: '5', s: 1 }, { v: '블록: 알파벳으로 적어요. 여러 블록이면 띄어 적어요. 같은 수업을 두 학년이 하면 알파벳 뒤에 학년 숫자를 붙여요.', s: 3 }],
      [{ v: '6', s: 1 }, { v: '신청한 교실이 안 되면 같은 층 교실을 먼저 찾아 드려요.', s: 3 }],
      [],
      [{ v: '블록 시간', s: 1 }, { v: '', s: 1 }],
      ...blockLines.map(([x, y]) => [{ v: x, s: 3 }, { v: y, s: 3 }]),
    ];
    const sheets = [
      { name: '신청', rows: [H, ...Array.from({ length: N }, blank)], cols: [18, 18, 8, 22, 14], freeze: 1,
        valid: [...(list.length ? [{ sqref: `A2:A${N + 1}`, formula: `'교실 목록'!$A$2:$A$${list.length + 1}` }] : []), { sqref: `C2:C${N + 1}`, list: GRADES }] },
      { name: '적는 방법', rows: guide, cols: [12, 90] },
      { name: '교실 목록', rows: [[{ v: '교실', s: 1 }, { v: '구분', s: 1 }], ...list.map(r => [r.name, r.sub])], cols: [20, 18], freeze: 1 },
    ];
    Xlsx.download(Xlsx.build(sheets), `${S.year} 교실 신청 양식.xlsx`).catch(e => toast(e.message));
    toast(list.length ? '신청 양식을 내려받았어요.' : '신청 양식을 내려받았어요. ② 교실을 먼저 넣으면 교실 목록이 양식에 들어가요.');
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
        <span class="row" style="margin:0"><button class="btn" data-act="formDown">신청 양식 받기 (엑셀)</button><button class="btn primary" data-act="pasteSheet">엑셀 신청표 넣기</button></span></div>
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
    // 지운 교실의 신청(예전 자료)도 보이게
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
    const title = r?.name || '(지운 교실)';
    const pick = new Set(gr ? Object.entries(gr.byG).flatMap(([g, bl]) => bl.map(b => g + b)) : []);
    const room = roomId;
    const blockRows = () => GRADES.map(g => {
      const list = [...new Set([...usedB(g), ...[...pick].filter(x => x[0] === g).map(x => x.slice(1))])].sort();
      return `<div class="pickrow"><span class="g">${g}학년</span>${list.length ? list.map(b => {
        const on = pick.has(g + b), miss = !(bs[g]?.[b] || []).length;
        return `<button class="pk ${on ? 'on b' + b : ''} ${miss ? 'miss' : ''}" data-pk="${g}${b}" title="${miss ? '시간표에 없는 블록' : (bs[g][b] || []).join(' · ')}">${b}</button>`;
      }).join('') : '<span class="hint" style="margin:0">① 시간표에 블록이 없어요</span>'}</div>`;
    }).join('');
    modal(`<h3>${esc(title)} · ${gr ? '신청 고치기' : '신청 넣기'}</h3>
      <label class="fld">한 줄로 적기 <span class="hint" style="margin:0;font-weight:500">이름 · 학년 · 과목 · 블록 순서로 적으면 아래 칸이 채워져요</span>
        <input class="inp" id="ceQuick" placeholder="이름 학년 과목 블록"></label>
      <div class="cegrid">
        <label class="fld">선생님 <input class="inp" id="ceT" value="${esc(gr?.teacher.split('·').join(', ') || '')}" placeholder="여러 분이면 쉼표로"></label>
        <label class="fld">과목 <input class="inp" id="ceS" value="${esc(gr?.subject || '')}" placeholder="선택"></label>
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
    modal(`<h3>엑셀 신청표 넣기</h3>
      <div class="row"><label class="btn primary">엑셀 파일 고르기<input type="file" id="psFile" accept=".xlsx" hidden></label>
        <button class="btn small ghost" data-act="formDown">신청 양식 받기</button></div>
      <p class="hint">받은 양식을 채운 파일을 고르거나, 엑셀에서 표를 통째로 복사해 아래에 붙여 넣으세요. 예전처럼 <b>교실 이름 줄 + 신청자 줄</b>로 된 표도 읽어요.</p>
      <textarea id="psText" rows="8" placeholder="(엑셀에서 복사한 표)"></textarea>
      <div class="row"><span class="hint" style="margin:0">학년이 안 적힌 칸은</span><select id="psGrade"><option value="">제목에서 찾기</option>${GRADES.map(g => `<option value="${g}">${g}학년</option>`).join('')}</select>
        <label class="check" style="margin:0"><input type="checkbox" id="psReplace"> 지금 있는 신청을 모두 지우고 넣기</label></div>
      <div class="row end"><button class="btn primary" id="psRead">읽기</button></div>`, true);
    $('#psText').focus();
    const readList = rows => {
      const def = $('#psGrade').value || '2';
      const li = Parse.list(rows);
      if (!li) return false;
      if (!li.length) { toast('양식에 적힌 신청이 없어요.'); return true; }
      const items = [];
      li.forEach((x, ci) => x.parts.forEach((pt, pi) => items.push({ ci, col: x.room || '(교실 없음)', lab: `${x.row}번째 줄`, raw: x.raw, teacher: x.teachers.join(', '), grade: pt.grade || def, blocks: pt.blocks.join(' '), subject: x.subject, warn: pi === 0 ? x.warn : [] })));
      reviewPaste({ columns: [...new Set(items.map(i => i.col))] }, def, $('#psReplace').checked, items);
      return true;
    };
    $('#psFile').onchange = async e => {
      const f = e.target.files[0]; if (!f) return;
      try {
        const rows = await Xlsx.readRows(await f.arrayBuffer());
        if (!readList(rows)) {
          $('#psText').value = rows.map(r => r.map(x => /[\t\n"]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x).join('\t')).join('\n');
          $('#psRead').click();
        }
      } catch (err) { toast('파일을 읽지 못했어요: ' + err.message); }
      e.target.value = '';
    };
    $('#psRead').onclick = () => {
      if (readList(Parse.tsv($('#psText').value))) return;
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
  function reviewPaste(sh, def, replace, pre) {
    const bs = bslots();
    const items = pre || [];
    if (!pre) sh.cells.forEach((c, ci) => {
      const p = Parse.cell(c.raw, def); if (!p) return;
      p.parts.forEach((pt, pi) => items.push({ ci, col: c.col, order: c.order, raw: c.raw, teacher: p.teachers.join(', '), grade: pt.grade || def, blocks: pt.blocks.join(' '), subject: p.subject, warn: pi === 0 ? p.warn : [] }));
    });
    const mapOpts = (name) => {
      const m = name === '(교실 없음)' ? 'skip' : matchRoom(name);
      const o = (v, n) => `<option value="${v}" ${v === (m || 'new|') ? 'selected' : ''}>${n}</option>`;
      return o('new|3', '새 교과교실 · 3층') + o('new|4', '새 교과교실 · 4층') + o('new|5', '새 교과교실 · 5층') + o('new|', '새 교과교실 · 층 모름') + o('newsp|', '새 특별실')
        + (rooms().length ? `<optgroup label="있는 교실">${rooms().map(r => o(r.id, r.name)).join('')}</optgroup>` : '')
        + GRADES.map(g => `<optgroup label="${g}학년 학급 교실">${Array.from({ length: Math.max(+S.D.grades[g].classes || 0, 10) }, (_, i) => o(`home-${g}-${i + 1}`, `${g}-${i + 1}`)).join('')}</optgroup>`).join('')
        + o('skip', '빼기');
    };
    modal(`<h3>읽은 내용 확인 <small class="muted" style="font-size:14px;font-weight:500">${items.length}건</small></h3>
      <p class="hint">틀린 곳은 바로 고치세요. 블록은 알파벳을 띄어 적어요. ⚠ 표시는 꼭 확인해 주세요.</p>
      <h4 style="margin:10px 0 4px">교실 이름 맞추기</h4>
      <div class="maps">${sh.columns.filter(n => items.some(i => i.col === n)).map(n => `<label class="mapi"><b>${esc(n)}</b><select data-map="${esc(n)}">${mapOpts(n)}</select></label>`).join('')}</div>
      <h4 style="margin:14px 0 4px">신청</h4>
      <div class="tablewrap tall"><table class="tbl rv"><thead><tr><th>넣기</th><th>교실</th><th class="l">원문</th><th>선생님</th><th>학년</th><th>블록</th><th>과목</th><th class="l">확인할 것</th></tr></thead><tbody>
      ${items.map((it, i) => {
        const miss = it.blocks.split(' ').filter(b => b && !(bs[it.grade]?.[b] || []).length);
        const w = [...it.warn, ...(miss.length ? [`시간표에 없는 블록 ${miss.join(' ')}`] : [])];
        return `<tr data-i="${i}" class="${w.length ? 'warnrow' : ''}"><td><input type="checkbox" data-r="on" ${it.blocks ? 'checked' : ''}></td><td>${esc(it.col)}<br><span class="slots">${it.lab || '신청자' + it.order}</span></td>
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
  // 배치 결과: 신청표와 같은 모양 (교실마다 배정된 신청) + 그 아래 '요구대로 못 한 것'
  function vResult() {
    const R = S.D.result, bad = checks().filter(c => !c.ok);
    let h = `
    <section class="card">
      <h2><b>4</b> 배치 <small>신청 교실 → 같은 층 교실 순서로 최대한 맞춰요</small></h2>
      ${bad.length ? `<ul class="checks-list">${bad.map(c => `<li class="${c.warn ? 'warn' : 'bad'}"><span class="mk">!</span><span>${esc(c.t)}${c.sub ? `<br><span class="hint">${esc(c.sub)}</span>` : ''}</span></li>`).join('')}</ul>` : ''}
      <div class="row" style="margin-top:${bad.length ? 12 : 0}px">
        <button class="btn primary" data-act="run" ${S.running || !S.D.lessons.length || !rooms().length ? 'disabled' : ''}>${R ? '다시 배치하기' : '배치 시작'}</button>
        ${R ? `<button class="btn small ghost" data-act="clearResult">결과 지우기</button>` : ''}
        ${S.running ? '<span class="progress"><span class="spin" style="width:18px;height:18px;border-width:3px"></span>배치하는 중…</span>' : ''}
        ${R ? `<span class="hint">${new Date(R.at).toLocaleString('ko-KR')} 배치 · 블록 글자를 누르거나 끌면 그 블록만 초록 교실로 옮길 수 있어요</span>` : ''}
      </div>
      ${R && stale() ? `<div class="msg warn">배치한 뒤에 시간표 · 교실 · 신청이 바뀌었어요. <b>다시 배치하기</b>를 눌러 주세요.</div>` : ''}
    </section>`;
    if (!R) return h;
    const an = analysis();
    return h + resultSheet(an) + splits(an) + misses(an);
  }
  // 교실마다 배정된 신청 (같은 신청 묶음은 한 칸)
  // 교실 → 시간 → [수업id] (같은 시간에 여럿이면 겹침)
  function occAll() {
    const m = new Map(), A = S.D.result?.assign || {};
    S.D.lessons.forEach(l => Object.entries(A[l.id] || {}).forEach(([sl, rid]) => {
      if (!m.has(rid)) m.set(rid, new Map()); const t = m.get(rid); if (!t.has(sl)) t.set(sl, []); t.get(sl).push(l.id);
    }));
    return m;
  }
  const lessonWho = l => `${l.teacher} 선생님(${l.grade}학년 ${l.block}${l.subject ? ' ' + l.subject : ''})`;
  // 이 교실에서 이 시간들에 생기는 문제
  function problemsAt(rid, slots, selfIds, an, oa) {
    const r = an.P.byId.get(rid), m = new Map();
    const add = (msg, sl) => { if (!m.has(msg)) m.set(msg, []); m.get(msg).push(sl); };
    slots.forEach(sl => {
      (oa.get(rid)?.get(sl) || []).filter(id => !selfIds.has(id)).forEach(id => { const o = an.lById.get(id); if (o) add(`${lessonWho(o)} 수업과 겹쳐요`, sl); });
      if (r?.home && !Solver.homeFree(S.D, r.home, sl)) add(`${r.name}반 학급 수업 시간이에요`, sl);
      const nt = Solver.noteAt(S.D, rid, sl); if (nt) add(`⑤ 교실 시간표에 적은 '${nt === '/' ? '사용 안 함' : nt}'와(과) 겹쳐요`, sl);
    });
    return [...m].map(([msg, ss]) => `${ss.join('·')}: ${msg}`);
  }
  function resultSheet(an) {
    const oa = occAll();
    const rowOf = new Map(an.rows.map(x => [x.l.id, x]));
    const byRoom = new Map();   // 교실id → Map(묶음키 → [{l, slots(그 교실에서 쓰는 시간)}])
    S.D.lessons.forEach(l0 => {
      const x = rowOf.get(l0.id); if (!x?.by) return;
      const per = {}; Object.entries(x.by).forEach(([sl, rid]) => (per[rid] ||= []).push(sl));
      Object.entries(per).forEach(([rid, sl]) => {
        if (!byRoom.has(rid)) byRoom.set(rid, new Map());
        const m = byRoom.get(rid), k = gkey(l0);
        if (!m.has(k)) m.set(k, []);
        m.get(k).push({ l: x.l, slots: sl, part: sl.length < x.l.slots.length });
      });
    });
    const reg = f => rooms().filter(r => !r.special && (f ? r.floor === f : !FLOORS.includes(r.floor))).sort((a, b) => byName(a.name, b.name));
    // 한눈에 보이게: 위에 교과교실, 바로 아래에 학년별 학급 교실(신청이 없어도 모두 — 옮길 수 있는 자리라서). 특별실은 ⑤ 교실 시간표에서 봐요
    const topCols = regFloors().flatMap(f => reg(f).map(r => ({ id: r.id, name: r.name, sub: floorName(r.floor) })));
    const hcol = h => ({ id: h.id, name: h.name, sub: `학급 · ${floorName(h.floor)}` });
    const extra = [...byRoom.keys()].filter(id => /^home-/.test(id) && !homes().some(h => h.id === id)).map(id => ({ id, name: id.replace(/^home-(\d)-(\d+)$/, '$1-$2'), floor: '', home: id.split('-')[1] }));
    const homeBands = GRADES.map(g => ({ g, cols: [...homes(), ...extra].filter(h => String(h.home) === String(g)).map(hcol) })).filter(b => b.cols.length);
    const homeCols = homeBands.flatMap(b => b.cols);
    const cols = [...topCols, ...homeCols];
    const nSp = rooms().filter(r => r.special).reduce((n, r) => n + (byRoom.get(r.id)?.size || 0), 0);
    const lists = new Map(cols.map(c => [c.id, [...(byRoom.get(c.id)?.values() || [])]]));
    // 줄 수: 수업이 있는 만큼 + ＋로 늘린 만큼 (이 브라우저에 기억)
    const ex = rowsEx();
    const nrowsOf = (list, key) => Math.max(1, ...list.map(c => lists.get(c.id).length)) + (ex[key] || 0);
    const addRow = key => `<tr class="addrow"><th class="lab"><button class="rowbtn" data-act="rowAdd" data-band="${key}" title="빈 줄 하나 더">＋</button>${ex[key] ? `<button class="rowbtn" data-act="rowDel" data-band="${key}" title="늘린 줄 하나 빼기">－</button>` : ''}</th><td colspan="${W}"></td></tr>`;
    let nConf = 0;
    const cell = (c, ent) => {
      if (!ent) return `<td class="rq none" data-drop="${c.id}"></td>`;
      const l0 = ent[0].l, want = l0.prefRoom, moved = want !== c.id;
      const used = [...new Set(ent.flatMap(e => e.slots))], self = new Set(ent.map(e => e.l.id));
      const pr = problemsAt(c.id, used, self, an, oa);
      const ids = ent.map(e => e.l.id), pinned = ids.every(id => S.D.result.locked?.[id]);
      // 옮길 수 있는 교실 (교과교실 + 학급 교실, 표에 없는 학급 교실은 이름만 알려 줘요)
      // 겹친 칸은 겹치는 블록만, 나머지 칸은 묶음 전체가 들어갈 수 있는 교실
      const bad = pr.length ? ent.filter(e => problemsAt(c.id, e.slots, self, an, oa).length) : [];
      const tgt = bad.length ? bad : ent, whole = tgt.length === ent.length;
      const badSl = [...new Set(tgt.flatMap(e => e.slots))];
      const fits = id => id !== c.id && !problemsAt(id, badSl, self, an, oa).length;
      const alts = cols.filter(o => fits(o.id));
      const blockAlts = e => cols.filter(o => o.id !== c.id && !problemsAt(o.id, e.slots, self, an, oa).length).map(o => o.id).join(' ');
      const hidden = homes().filter(h => !lists.has(h.id) && fits(h.id));
      if (pr.length) nConf++;
      const badB = [...new Set(bad.map(e => e.l.block))].sort().join('·');
      let tip = pr.length ? '⚠ ' + pr.join('\n⚠ ')
          + (alts.length ? `\n💡 ${whole ? '' : `겹치는 ${badB}블록만 `}초록 교실로 끌어 옮기면 겹치지 않아요: ` + alts.map(o => o.name).join(', ') + (whole ? '' : `\n   (초록 칸에 놓으면 ${badB}블록만 옮겨져요)`) : '\n💡 이 시간에 비어 있는 교실이 표에 없어요')
          + (hidden.length ? `\n💡 표에 없는 학급 교실 ${hidden.map(h => h.name).join(', ')}도 비어 있어요 (오른쪽 클릭 → 목록에서 고를 수 있어요)` : '')
        : (moved ? '신청: ' + (anyRoom(want)?.name || '(지운 교실)') + ' · 끌어서 다른 교실로 옮길 수 있어요' : '신청한 교실 · 끌어서 다른 교실로 옮길 수 있어요')
          + (alts.length ? '\n💡 옮겨도 겹치지 않는 교실(초록): ' + alts.map(o => o.name).join(', ') : '\n💡 옮겨도 겹치지 않는 교실이 표에 없어요')
          + (hidden.length ? `\n💡 표에 없는 학급 교실 ${hidden.map(h => h.name).join(', ')}도 비어 있어요` : '');
      tip += pinned ? '\n📌 고정됨 (다시 배치해도 그대로) · 오른쪽 클릭으로 풀기' : '\n오른쪽 클릭: 고정하기';
      const byG = {}; ent.forEach(e => (byG[e.l.grade] ||= []).push(e));
      return `<td class="rq res ${pr.length ? 'conf' : moved ? 'moved' : ''}" draggable="true" data-drop="${c.id}" data-drag="${esc(gkey(l0))}|${c.id}" data-ids="${ids.join(' ')}" ${alts.length ? `data-alts="${alts.map(o => o.id).join(' ')}" data-move="${whole ? '' : bad.map(e => e.l.id).join(' ')}"` : ''} title="${esc(tip)}">${pinned ? '<span class="pin" aria-label="고정">📌</span>' : ''}
        <b>${esc(l0.teacher)}</b><div class="sj">${esc(l0.subject)}</div>
        <div class="bl">${Object.entries(byG).sort().map(([g, es]) => `<span class="g">${g}학년</span>${es.sort((a, b) => byName(a.l.block, b.l.block)).map(e =>
          `<i class="dot b${e.l.block} pick" draggable="true" data-act="pickBlock" data-id="${e.l.id}" data-drag="${esc(gkey(l0))}|${c.id}" data-move="${e.l.id}" data-only="1" data-alts="${blockAlts(e)}" title="${e.part ? e.slots.join('·') + '만 이 교실' : e.l.slots.join('·')} \n💡 ${e.l.block}블록만 옮길 수 있는 교실(초록): ${esc(blockAlts(e).split(' ').filter(Boolean).map(id => cols.find(o => o.id === id).name).join(', ') || '없음')}\n누르거나 끌면 이 블록만 옮겨요">${e.l.block}</i>${e.part ? `<span class="g">${e.slots.join('·')}</span>` : ''}`).join('')}`).join(' ')}</div>
        ${moved ? `<div class="from">신청 ${esc(anyRoom(want)?.name || '(지운 교실)')}</div>` : ''}</td>`;
    };
    if (!cols.length) return '';
    const W = Math.max(topCols.length, ...homeBands.map(b => b.cols.length));
    const head = list => list.map(c => `<th data-col="${c.id}"><div>${esc(c.name)}</div><small>${esc(c.sub)}</small></th>`).join('') + '<th class="pad"></th>'.repeat(W - list.length);
    const band = (list, key) => Array.from({ length: nrowsOf(list, key) }, (_, i) => `<tr><th class="lab">${i + 1}</th>${list.map(c => cell(c, lists.get(c.id)[i])).join('')}${'<td class="pad"></td>'.repeat(W - list.length)}</tr>`).join('');
    const body = (topCols.length ? band(topCols, 'top') + addRow('top') : '') + homeBands.map(b => `<tr class="hh"><th class="lab">${b.g}학년 학급</th>${head(b.cols)}</tr>${band(b.cols, 'h' + b.g)}${addRow('h' + b.g)}`).join('');
    return `<section class="card"><h2>배치 결과 <small>칸을 끌어 다른 교실 칸에 놓으면 통째로 옮겨져요 · 파란 칸 = 신청과 다른 교실 · 오른쪽 클릭 = 고정(📌)</small></h2>
      ${nConf ? `<div class="msg warn">노란 칸 ${nConf}개에 문제가 있어요. 마우스를 대면 무엇이 문제인지 보이고, 옮겨도 겹치지 않는 교실이 <b style="background:var(--green-soft);padding:0 4px;border-radius:4px">연한 초록</b>으로 보여요.</div>` : ''}
      ${nSp ? `<p class="hint">특별실에 배치된 수업 ${nSp}개는 이 표에 없어요. ⑤ 교실 시간표에서 볼 수 있어요.</p>` : ''}
      <div class="tablewrap"><table class="sheet rs"><thead><tr><th class="lab">교과교실</th>${head(topCols)}</tr></thead>
      <tbody>${body}</tbody></table></div></section>`;
  }
  // 배치 결과 표에서 ＋로 늘린 줄 수 (화면 모양이라 자료가 아니라 이 브라우저에만 기억)
  const rowsEx = () => S.rowsEx ||= (() => { try { return JSON.parse(localStorage.getItem('ra-rows')) || {}; } catch { return {}; } })();
  function setRowsEx(key, d) { const ex = rowsEx(); ex[key] = Math.max(0, (ex[key] || 0) + d); localStorage.setItem('ra-rows', JSON.stringify(ex)); render(); }
  // 끌어다 놓기: 묶음(같은 신청)을 그 교실에서 → 다른 교실로 통째로
  function moveGroup(key, from, to, only = null) {
    if (!to || from === to) return;
    const R0 = S.D.result; if (!R0) return;
    const ls = S.D.lessons.filter(l => (key.startsWith('id:') ? l.id === key.slice(3) : gkey(l) === key) && (!only || only.includes(l.id)));
    const bs = bslots(); let n = 0;
    remember('끌어 옮기기');
    ls.forEach(l => {
      const by = { ...(R0.assign[l.id] || {}) };
      if (key.startsWith('id:')) (bs[l.grade]?.[l.block] || []).forEach(sl => by[sl] = to);
      else Object.keys(by).forEach(sl => { if (by[sl] === from) by[sl] = to; });
      if (!Object.keys(by).length) return;
      R0.assign[l.id] = by; R0.moved ||= {}; R0.moved[l.id] = true; n++;   // 옮겨도 고정은 안 해요 (고정은 오른쪽 클릭 📌로만)
    });
    if (n) { changed(); toast(`${ls[0].teacher} 선생님 ${only ? ls.map(l => l.block).sort().join("·") + "블록을" : "수업을"} ${anyRoom(to)?.name || ''}(으)로 옮겼어요.`); }
  }
  // 나뉜 수업: 한 신청(같은 칸)의 블록들이 서로 다른 교실에 있거나, 한 블록이 시간마다 다른 교실을 쓰는 경우
  function splits(an) {
    const R = S.D.result, A = R?.assign || {}; if (!R) return '';
    const nm = id => esc(anyRoom(id)?.name || an.P.byId.get(id)?.name || '(지운 교실)');
    const groups = new Map(); S.D.lessons.forEach(l => { const k = gkey(l); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(l); });
    const list = [];
    groups.forEach(ls => {
      const roomsOf = l => [...new Set(Object.values(A[l.id] || {}))];
      const all = new Set(ls.flatMap(roomsOf));
      if (all.size < 2) return;
      const l0 = ls[0];
      const parts = ls.slice().sort((a, b) => byName(a.block, b.block)).map(l => {
        const rs = roomsOf(l);
        return `<i class="dot b${l.block}">${l.block}</i>${rs.length ? rs.map(nm).join(' + ') : '<span class="err">미배정</span>'}${R.locked?.[l.id] ? ' 📌' : ''}`;
      }).join(' &nbsp; ');
      list.push(`<li><div class="mh"><b>${esc(l0.teacher)}</b> ${l0.grade}학년 ${esc(l0.subject || '')} <span class="hint" style="margin:0">신청 ${nm(l0.prefRoom)} · 교실 ${all.size}곳</span></div><div>${parts}</div></li>`);
    });
    if (!list.length) return `<section class="card"><h2>나뉜 수업</h2><div class="msg ok">모든 수업이 한 교실을 써요. ✓</div></section>`;
    return `<section class="card"><h2>나뉜 수업 <small>${list.length}개</small></h2>
      <p class="hint">한 수업의 블록이 여러 교실로 나뉘었어요. 위 표에서 한 교실로 끌어다 모아 주세요.</p><ul class="miss">${list.join('')}</ul></section>`;
  }
  // 요구대로 못 한 것: 무엇을 · 왜 · 그래서 어떻게
  function misses(an) {
    const R = S.D.result, nm = id => esc(anyRoom(id)?.name || an.P.byId.get(id)?.name || '(지운 교실)');
    // 배치할 때 자동으로 못 맞춘 것만: 직접 옮기거나 고정(📌)한 수업은 빼요
    const off = an.rows.filter(x => x.status !== 'pref');
    const list = off.filter(x => x.status === 'none' || !(R.locked?.[x.l.id] || R.moved?.[x.l.id]))
      .sort((a, b) => (a.status === 'none' ? 0 : 1) - (b.status === 'none' ? 0 : 1) || byName(a.l.grade, b.l.grade) || byName(a.l.block, b.l.block) || byName(a.l.teacher, b.l.teacher));
    const nMine = off.length - list.length;
    const mineNote = nMine ? `<p class="hint">직접 옮기거나 고정(📌)한 수업 ${nMine}개는 이 목록에서 뺐어요.</p>` : '';
    if (!list.length) return `<section class="card"><h2>요구대로 못 한 것</h2><div class="msg ok">${nMine ? '배치할 때 자동으로 못 맞춘 수업이 없어요.' : '모든 수업을 신청한 교실 그대로 배치했어요.'} ✓</div>${mineNote}</section>`;
    const nNone = list.filter(x => x.status === 'none').length;
    const items = list.map(x => {
      const l = x.l, A = an.alts[l.id];
      const head = `<i class="dot b${l.block}">${l.block}</i><b>${esc(l.teacher)}</b> ${l.grade}학년 ${esc(l.subject || '')} <span class="hint" style="margin:0">${l.slots.join('·')} · 신청 ${nm(l.prefRoom)}</span>`;
      const manual = !!(R.locked?.[l.id] || R.moved?.[l.id]);
      const pr = an.P.byId.get(l.prefRoom), cf = pr ? an.conflictsFor(pr, l) : [];
      const byWho = {}; cf.forEach(c => (byWho[c.why] ||= []).push(c.s));
      const why = cf.length ? `신청한 ${pr.name}을(를) ` + Object.entries(byWho).map(([w, ss]) => `${ss.join('·')}에 ${w === '학급 수업' ? '학급 수업이' : w.replace(/^(\d학년 [A-Z]) (.+)$/, '$2 선생님($1)') + ' 수업이'}`).join(', ') + ' 쓰고 있어요'
        : x.note ? x.note : manual ? '직접 옮겼어요' : '다른 수업과 함께 맞추느라 옮겼어요';
      let did;
      if (x.status === 'none') did = `<span class="err">교실을 못 정했어요.</span> ${esc(A?.reason || '')}`;
      else if (x.status === 'split') { const g = {}; Object.entries(x.by).forEach(([sl, rid]) => (g[rid] ||= []).push(sl)); did = '시간을 나눠 두 교실을 써요: ' + Object.entries(g).map(([rid, sl]) => `${sl.join('·')} → <b>${nm(rid)}</b>`).join(', '); }
      else if (manual && x.rooms.length === 1) did = `직접 <b>${nm(x.rooms[0].id)}</b>(으)로 옮겼어요.`;
      else if (x.status === 'home') did = `빈 학급 교실 <b>${nm(x.rooms[0].id)}</b>을(를) 써요.`;
      else if (x.status === 'floor') did = `같은 층 <b>${nm(x.rooms[0].id)}</b>(으)로 옮겼어요.`;
      else if (!anyRoom(l.prefRoom)?.floor) did = `빈 교실 <b>${nm(x.rooms[0].id)}</b> (${x.rooms[0].special ? '특별실' : floorName(x.rooms[0].floor)})(으)로 옮겼어요.`;
      else did = `같은 층에 빈 교실이 없어 <b>${nm(x.rooms[0].id)}</b> (${x.rooms[0].special ? '특별실' : floorName(x.rooms[0].floor)})(으)로 옮겼어요.`;
      let alt = '';
      if (x.status === 'none' && A) {
        const slots = l.slots;
        const opts = [
          ...A.whole.map(r => altOpt(l, `<b>${esc(r.name)}</b> 쓰기 <span class="hint">${floorName(r.floor)}</span>`, { kind: 'manual', room: r.id })),
          ...A.home.slice(0, 3).map(r => altOpt(l, `빈 학급 교실 <b>${esc(r.name)}</b> 쓰기`, { kind: 'home', room: r.id })),
          ...A.splits.slice(0, 3).map((sp, i) => altOpt(l, '나눠 쓰기: ' + sp.rooms.map(r => `${slots.filter(s => sp.by[s] === r.id).join('·')} → <b>${esc(r.name)}</b>`).join(' / '), { kind: 'split', i }))];
        alt = `<div class="alts1">${opts.length ? opts.join('') : '<div class="empty">쓸 수 있는 대안이 없어요. 교실을 더 넣거나 다른 수업을 옮겨 보세요.</div>'}</div>`;
      }
      return `<li class="${x.status === 'none' ? 'none' : ''}" ${x.status === 'none' ? `draggable="true" data-drag="id:${l.id}|" title="위 표의 교실 칸으로 끌어다 놓을 수도 있어요"` : ''}><div class="mh">${head}</div>
        ${x.status === 'none' && !x.note ? '' : `<div><span class="k">왜</span>${esc(why)}</div>`}
        <div><span class="k">${x.status === 'none' ? '결과' : '그래서'}</span>${did}</div>${alt}</li>`;
    }).join('');
    return `<section class="card"><h2>요구대로 못 한 것 <small>${list.length}개${nNone ? ` · 그중 교실을 못 정한 수업 ${nNone}개 (대안을 누르면 적용돼요)` : ''}</small></h2>
      ${mineNote}<ul class="miss">${items}</ul></section>`;
  }
  // ───── ⑤ 교실 시간표 ─────
  const lessonLabel = l => (l.subject || l.teacher) + l.block;
  const isBan = e => GRADES.includes(String(e.grade)) && /^[A-Za-z][A-Za-z\s,·]*$/.test(String(e.ban || '').trim());
  // 특별실 수업 칸 글자: 블록 분반은 '과목+블록'(시간표 양식처럼), 그 밖엔 '과목 학년-반'
  const spLabel = (e, sl) => {
    if (isBan(e)) { const v = S.D.grades[e.grade]?.grid?.[sl]; return (e.subject || e.teacher || '') + (isB(v) ? v : ''); }
    const ban = String(e.ban || '').trim();
    return `${e.subject || e.teacher || ''}${e.grade || ban ? ' ' : ''}${e.grade ? e.grade + (ban ? '-' : '학년') : ''}${ban.replace(/반$/, '')}`.trim();
  };
  const spWho = e => `${e.teacher ? e.teacher + ' 선생님 ' : ''}${e.subject || ''} (${e.grade ? e.grade + '학년 ' : ''}${e.ban || ''})`.replace(/\s+/g, ' ').trim();
  function roomGrid(r, oa, an) {
    const out = {};
    Solver.slotList(+S.D.periods).forEach(sl => {
      const ls = (oa.get(r.id)?.get(sl) || []).map(id => an?.lById.get(id)).filter(Boolean);
      const nt = S.D.notes?.[r.id]?.[sl] || '';
      const sp = Solver.spAt(S.D, r.id, sl);
      const allNone = GRADES.every(g => (S.D.grades[g].grid[sl] || '') === '-');
      const etc = S.D.print.etc ? [...new Set(GRADES.map(g => S.D.grades[g].grid[sl] || '').filter(v => v && v !== '-' && !isB(v)))].join(' / ') : '';
      const parts = [...ls.map(lessonLabel), ...sp.map(e => spLabel(e, sl)), ...(nt && nt !== '/' ? [nt] : [])];
      const n = ls.length + sp.length + (nt ? 1 : 0);
      out[sl] = {
        text: parts.join(' / ') || (nt === '/' || allNone ? '' : etc),
        x: !parts.length && (nt === '/' || allNone),
        kind: ls.length ? 'ls' : sp.length ? 'sp' : nt && nt !== '/' ? 'nt' : etc && !allNone ? 'etc' : '',
        conf: n > 1, ls, nt, sp,
        tip: n > 1 ? '⚠ 겹쳐요: ' + [...ls.map(lessonWho), ...sp.map(spWho), ...(nt ? [nt === '/' ? '사용 안 함' : `직접 적은 '${nt}'`] : [])].join(', ') : sp.length ? sp.map(spWho).join(', ') + ' · 아래 목록에서 고쳐요' : '',
      };
    });
    return out;
  }
  const printRooms = () => {
    const reg = f => rooms().filter(r => !r.special && (f ? r.floor === f : !FLOORS.includes(r.floor))).sort((a, b) => byName(a.name, b.name));
    return [...regFloors().map(f => [f ? `${f}층 교과교실` : '층 모름', reg(f)]), ['특별실', rooms().filter(r => r.special).sort((a, b) => byName(a.name, b.name))]].filter(g => g[1].length);
  };
  function vPrint() {
    const an = S.D.result ? analysis() : null, oa = occAll(), P = +S.D.periods;
    S.pick ||= new Set(rooms().map(r => r.id));
    const pk = rooms().filter(r => S.pick.has(r.id)).length;
    const mini = r => {
      const g = roomGrid(r, oa, an);
      return `<div class="rtt ${S.pick.has(r.id) ? '' : 'off'}"><label class="rtt-h"><input type="checkbox" data-pick="${r.id}" ${S.pick.has(r.id) ? 'checked' : ''}> <b>${esc(r.name)}</b> <span class="hint" style="margin:0">${r.special ? '특별실' : floorName(r.floor)}</span></label>
        <table class="pt"><thead><tr><th></th>${DAYS.map(d => `<th>${d}</th>`).join('')}</tr></thead><tbody>
        ${Array.from({ length: P }, (_, i) => `<tr><th>${i + 1}</th>${DAYS.map(d => { const c = g[d + (i + 1)];
          return `<td class="${c.x ? 'x' : ''} ${c.kind} ${c.conf ? 'conf' : ''}" data-act="note" data-room="${r.id}" data-s="${d + (i + 1)}" title="${esc(c.tip || (c.kind === 'ls' ? '배치된 수업 · 눌러서 메모 더하기' : '눌러서 직접 적기'))}">${esc(c.text)}</td>`; }).join('')}</tr>`).join('')}
        </tbody></table></div>`;
    };
    if (!rooms().length) return `<section class="card"><h2><b>5</b> 교실 시간표</h2><p class="msg warn">② 교실에서 교실을 먼저 넣어 주세요.</p></section>`;
    return `<section class="card">
      <h2><b>5</b> 교실 시간표 <small>배치 결과로 채워져요 · 특별실은 아래 특별실 칸에 수업을 넣어요</small></h2>
      <div class="row">
        <label class="check" style="margin:0"><input type="checkbox" data-f="petc" ${S.D.print.etc ? 'checked' : ''}> 시간표의 기타 내용(자치 · 동아리 등)도 넣기</label>
        <span style="flex:1"></span>
        <button class="btn small ghost" data-act="pickAll">모두 고르기</button><button class="btn small ghost" data-act="pickNone">모두 풀기</button>
        <button class="btn primary" data-act="printTT" ${pk ? '' : 'disabled'}>고른 교실 시간표 PDF 받기 (${pk}개)</button>
      </div>
      <p class="hint">특별실 수업(파랑)과 칸을 눌러 직접 적은 내용(초록)이 있는 시간은 <b>다시 배치</b>할 때 피해요. 칸에 <b>/</b> 만 적으면 빗금(사용 안 함)이에요. 노란 칸은 겹치는 곳이에요.</p>
      ${!S.D.result ? '<div class="msg info">아직 배치 전이에요. ④ 배치를 하면 수업이 채워져요.</div>' : ''}
    </section>
    ${vSpecial(mini)}
    ${printRooms().filter(([name]) => name !== '특별실').map(([name, list]) => `<section class="card"><h2>${name}</h2><div class="rtts">${list.map(mini).join('')}</div></section>`).join('')}`;
  }
  // 특별실 칸: 특별실마다 수업 목록(수업 · 교사 · 학년 · 분반) → 시간표가 저절로 채워짐
  function vSpecial(mini) {
    const sps = rooms().filter(r => r.special).sort((a, b) => byName(a.name, b.name));
    const head = `<h2>특별실 <small>수업 · 교사 · 학년 · 분반을 넣으면 시간표가 저절로 채워지고, 배치할 때 그 시간을 피해요</small></h2>`;
    if (!sps.length) return `<section class="card">${head}<p class="msg warn">② 교실에서 특별실을 먼저 넣어 주세요.</p></section>`;
    const bs = bslots();
    return `<section class="card">${head}
      <p class="hint">분반에 <b>2·3학년 블록 글자</b>(A, B …)를 적으면 시간표의 그 블록 시간에 들어가요. 그 밖의 분반(1학년 3반 등)은 시간을 직접 골라요.</p>
      ${sps.map(r => {
        const list = S.D.special.filter(e => e.room === r.id);
        return `<div class="sprow">${mini(r)}
          <div class="splist"><table class="tbl"><thead><tr><th>수업</th><th>교사</th><th>학년</th><th>분반</th><th class="l">시간</th><th></th></tr></thead><tbody>
          ${list.map(e => { const ss = Solver.spSlots(S.D, e); return `<tr data-act="spEdit" data-room="${r.id}" data-id="${e.id}" class="click">
            <td><b>${esc(e.subject)}</b></td><td>${esc(e.teacher)}</td><td>${e.grade ? esc(e.grade) + '학년' : ''}</td><td>${esc(e.ban)}</td>
            <td class="l slots">${ss.length ? ss.join(' · ') : '<span class="err">시간 없음</span>'}</td><td><button class="ic" data-act="spDel" data-id="${e.id}" title="지우기">✕</button></td></tr>`; }).join('')}
          </tbody></table>
          <button class="btn small" data-act="spEdit" data-room="${r.id}">＋ ${esc(r.name)} 수업 넣기</button></div></div>`;
      }).join('')}
    </section>`;
  }
  function openSp(rid, id) {
    const r = anyRoom(rid), e0 = id ? S.D.special.find(e => e.id === id) : null;
    const e = e0 ? { ...e0, slots: [...(e0.slots || [])] } : { room: rid, subject: '', teacher: '', grade: S.lastSpGrade || '2', ban: '', slots: [] };
    const P = +S.D.periods;
    const timeGrid = () => {
      const auto = isBan(e), on = new Set(Solver.spSlots(S.D, e)), oa = occAll(), an = S.D.result ? analysis() : null;
      return `<div class="hint" style="margin:6px 0 4px">${auto ? `${e.grade}학년 ${esc(e.ban.toUpperCase())} 블록 시간이 저절로 들어가요` : '들어갈 시간을 눌러 고르세요'}</div>
        <table class="pt pick ${auto ? 'auto' : ''}"><thead><tr><th></th>${DAYS.map(d => `<th>${d}</th>`).join('')}</tr></thead><tbody>
        ${Array.from({ length: P }, (_, i) => `<tr><th>${i + 1}</th>${DAYS.map(d => { const sl = d + (i + 1);
          const busy = [...(oa.get(rid)?.get(sl) || []).map(x => an?.lById.get(x)).filter(Boolean).map(lessonWho),
            ...Solver.spAt(S.D, rid, sl).filter(x => x.id !== e.id).map(spWho), ...(S.D.notes?.[rid]?.[sl] ? ['직접 적은 내용'] : [])];
          return `<td class="${on.has(sl) ? 'on' : ''} ${on.has(sl) && busy.length ? 'conf' : ''}" data-sl="${sl}" title="${esc(busy.length ? '이 시간에 있음: ' + busy.join(', ') : '')}">${on.has(sl) ? '●' : busy.length ? '·' : ''}</td>`; }).join('')}</tr>`).join('')}
        </tbody></table>`;
    };
    modal(`<h3>${esc(r.name)} · ${e0 ? '수업 고치기' : '수업 넣기'}</h3>
      <label class="fld">한 줄로 적기 <span class="hint" style="margin:0;font-weight:500">수업 · 교사 · 학년 · 분반 순서로 적으면 아래 칸이 채워져요</span>
        <input class="inp" id="spQuick" placeholder="수업 교사 학년 분반"></label>
      <div class="cegrid">
        <label class="fld">수업 <input class="inp" id="spS" value="${esc(e.subject)}"></label>
        <label class="fld">교사 <input class="inp" id="spT" value="${esc(e.teacher)}"></label>
        <label class="fld">학년 <select id="spG">${['1', '2', '3'].map(g => `<option value="${g}" ${String(e.grade) === g ? 'selected' : ''}>${g}학년</option>`).join('')}</select></label>
        <label class="fld">분반 <input class="inp" id="spB" value="${esc(e.ban)}" placeholder="블록 글자 또는 반"></label>
      </div>
      <div id="spTime">${timeGrid()}</div>
      <div class="row end" style="margin-top:10px">${e0 ? '<button class="btn small danger" id="spDel">지우기</button>' : ''}<button class="btn primary" id="spSave">${e0 ? '저장' : '넣기'}</button></div>`, true);
    const sync = () => { e.subject = $('#spS').value.trim(); e.teacher = $('#spT').value.trim(); e.grade = $('#spG').value; e.ban = $('#spB').value.trim(); $('#spTime').innerHTML = timeGrid(); };
    ['#spS', '#spT', '#spB'].forEach(q => $(q).oninput = sync); $('#spG').onchange = sync;
    $('#spQuick').oninput = () => {
      const t = $('#spQuick').value.replace(/\s+/g, ' ').trim(); if (!t) return;
      const g = (t.match(/([123])\s*학년/) || [])[1]; if (g) $('#spG').value = g;
      let rest = t.replace(/[123]\s*학년/, ' ');
      const ban = (rest.match(/(\d+\s*반)|(?:^|\s)([A-Za-z](?:[\s,·]+[A-Za-z])*)(?=\s|$)/) || []);
      const banTxt = (ban[1] || ban[2] || '').trim(); if (banTxt) { $('#spB').value = banTxt.replace(/\s+/g, ' '); rest = rest.replace(ban[0], ' '); }
      const p = Parse.cell(rest, g || '2'); const tch = p?.teachers?.[0] || '';
      if (tch) { $('#spT').value = tch; rest = rest.replace(tch, ' '); }
      $('#spS').value = rest.replace(/\s+/g, ' ').trim();
      sync();
    };
    $('#spTime').onclick = ev => { if (isBan(e)) return; const td = ev.target.closest('[data-sl]'); if (!td) return; const sl = td.dataset.sl; e.slots = e.slots.includes(sl) ? e.slots.filter(x => x !== sl) : [...e.slots, sl]; $('#spTime').innerHTML = timeGrid(); };
    (e0 ? $('#spS') : $('#spQuick')).focus();
    if (e0) $('#spDel').onclick = () => { remember(`${e0.subject} 특별실 수업 지우기`); S.D.special = S.D.special.filter(x => x.id !== id); closeModal(); changed(); };
    $('#spSave').onclick = () => {
      sync();
      if (!e.subject && !e.teacher) { toast('수업이나 교사를 적어 주세요.'); return; }
      if (!Solver.spSlots(S.D, e).length) { toast(isBan(e) ? `${e.grade}학년 시간표에 ${e.ban} 블록이 없어요.` : '시간을 골라 주세요.'); return; }
      const v = { id: e0?.id || newId(), room: rid, subject: e.subject, teacher: e.teacher, grade: e.grade, ban: e.ban, slots: isBan(e) ? [] : e.slots };
      if (e0) S.D.special = S.D.special.map(x => x.id === id ? v : x); else S.D.special.push(v);
      S.lastSpGrade = e.grade; closeModal(); changed();
    };
  }
  function openNote(rid, sl) {
    const r = anyRoom(rid), an = S.D.result ? analysis() : null, c = roomGrid(r, occAll(), an)[sl];
    modal(`<h3>${esc(r.name)} · ${sl.slice(0, 1)}요일 ${sl.slice(1)}교시</h3>
      ${c.ls.length ? `<p class="msg info">배치된 수업: ${c.ls.map(l => esc(lessonWho(l))).join(', ')}</p>` : ''}
      <label class="fld">직접 적기 <span class="hint" style="margin:0;font-weight:500">적으면 그 시간엔 배치에서 이 교실을 쓰지 않아요</span>
        <input class="inp" id="ntText" value="${esc(c.nt === '/' ? '' : c.nt)}" placeholder="이 시간 교실 사용 내용"></label>
      <div class="row end" style="margin-top:10px"><button class="btn small ghost" id="ntX">빗금 (사용 안 함)</button>${c.nt ? '<button class="btn small danger" id="ntDel">지우기</button>' : ''}<button class="btn primary" id="ntSave">저장</button></div>`);
    const set = v => { const N = S.D.notes; N[rid] ||= {}; if (v) N[rid][sl] = v; else { delete N[rid][sl]; if (!Object.keys(N[rid]).length) delete N[rid]; } closeModal(); changed(); };
    $('#ntText').focus();
    $('#ntText').onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); $('#ntSave').click(); } };
    $('#ntSave').onclick = () => set($('#ntText').value.trim());
    $('#ntX').onclick = () => set('/');
    if (c.nt) $('#ntDel').onclick = () => set('');
  }
  // 인쇄용 교실 시간표 (보내 준 양식: 학년도·학기 / 제목 상자 / 요일 × 교시, 빈 시간 빗금)
  function printHTML(list, forPdf = false) {
    const an = S.D.result ? analysis() : null, oa = occAll(), P = +S.D.periods;
    const page = r => { const g = roomGrid(r, oa, an); return `<section class="page">
      <div class="term">${esc(S.year)}학년도</div>
      <div class="title">${esc(r.name)}&nbsp; 시간표</div>
      <table><thead><tr><th class="c0"></th>${DAYS.map(d => `<th>${d}</th>`).join('')}</tr></thead><tbody>
      ${Array.from({ length: P }, (_, i) => `<tr><th class="c0">${i + 1} 교시</th>${DAYS.map(d => { const c = g[d + (i + 1)]; return `<td class="${c.x ? 'x' : ''}">${esc(c.text)}</td>`; }).join('')}</tr>`).join('')}
      </tbody></table></section>`; };
    return `<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><title>${esc(S.year)} 교실 시간표</title>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/pretendard@1.3.9/dist/web/static/pretendard.min.css">
<style>
@page{size:A4 landscape;margin:10mm 14mm}
*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{margin:0;font-family:Pretendard,'맑은 고딕','Malgun Gothic',sans-serif;color:#000;background:#eee}
.bar{position:sticky;top:0;background:#26303D;color:#fff;padding:10px 16px;display:flex;gap:12px;align-items:center;font-size:14px;z-index:2}
.bar button{font:inherit;font-weight:700;padding:7px 16px;border-radius:999px;border:0;background:#FFE58A;cursor:pointer}
.page{width:269mm;height:188mm;margin:10px auto;background:#fff;position:relative;padding:4mm 6mm 0;page-break-after:always;break-after:page}
.term{position:absolute;right:6mm;top:4mm;border:1px solid #000;padding:1px 8px;font-size:11pt}
.title{width:62%;margin:9mm auto 5mm;border:1.2px solid #333;border-radius:16px;text-align:center;font-size:30pt;font-weight:800;padding:4mm 0;letter-spacing:1px;
  background-color:#F3F6FC;background-image:linear-gradient(#DCE4F2 1px,transparent 1px),linear-gradient(90deg,#DCE4F2 1px,transparent 1px);background-size:6px 6px}
table{width:100%;border-collapse:collapse;table-layout:fixed;border:2.4px solid #000}
th,td{border:1.6px solid #000;text-align:center;vertical-align:middle;font-size:13pt;word-break:keep-all;padding:2px 4px}
thead th{height:13mm;background:#EAF0FA;font-size:19pt;font-weight:800}
tbody th{font-size:16pt;font-weight:800;background:#fff}
.c0{width:12%}
tbody td,tbody th{height:${Math.floor(128 / Math.max(P, 1))}mm}
td.x{background:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100' preserveAspectRatio='none'%3E%3Cline x1='0' y1='0' x2='100' y2='100' stroke='%23000' stroke-width='1.6' vector-effect='non-scaling-stroke'/%3E%3C/svg%3E") center/100% 100% no-repeat}
${forPdf ? 'body{background:#fff}.page{margin:0 0 10px}td.x{background:none}' : ''}
@media print{body{background:#fff}.bar{display:none}.page{margin:0;box-shadow:none}}
</style></head><body>
${forPdf ? '' : `<div class="bar"><button onclick="print()">인쇄하기</button><span>인쇄 창에서 대상을 <b>PDF로 저장</b>으로 고르면 PDF 파일이 돼요 · 가로 방향, 배경 그래픽 켜기</span></div>`}
${list.map(page).join('\n')}
</body></html>`;
  }
  // 인쇄용 시간표를 PDF 파일로: 숨긴 창에 그려서 한 장씩 사진으로 찍어 A4 가로 PDF에 붙여요
  const PDF_LIBS = ['https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js', 'https://cdn.jsdelivr.net/npm/jspdf@2.5.1/dist/jspdf.umd.min.js'];
  async function printPDF(list) {
    const name = `${S.year} 교실 시간표 (${list.length}개)`;
    const f = document.createElement('iframe');
    f.style.cssText = 'position:fixed;left:-12000px;top:0;width:1120px;height:800px;border:0';
    busy(1); $('#saveState').textContent = 'PDF 만드는 중…';
    try {
      await new Promise((ok, no) => { f.onload = ok; f.onerror = no; f.srcdoc = printHTML(list, true); document.body.append(f); });
      const w = f.contentWindow, doc = f.contentDocument;
      for (const src of PDF_LIBS) await new Promise((ok, no) => { const s = doc.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error('PDF 도구를 불러오지 못했어요 (인터넷 연결 확인)')); doc.head.append(s); });
      await doc.fonts.ready;
      const pdf = new w.jspdf.jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
      const pages = [...doc.querySelectorAll('.page')];
      for (let i = 0; i < pages.length; i++) {
        $('#saveState').textContent = `PDF 만드는 중… ${i + 1}/${pages.length}`;
        const c = await w.html2canvas(pages[i], { scale: 3, backgroundColor: '#ffffff', useCORS: true, logging: false });
        // 빈 시간 사선은 사진 위에 직접 그려요 (무늬로 두면 칸 끝까지 안 늘어나요)
        const pr = pages[i].getBoundingClientRect(), k = c.width / pr.width, g = c.getContext('2d');
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.strokeStyle = '#000'; g.lineWidth = 1.6 * k;
        pages[i].querySelectorAll('td.x').forEach(td => { const r = td.getBoundingClientRect(); g.beginPath(); g.moveTo((r.left - pr.left) * k, (r.top - pr.top) * k); g.lineTo((r.right - pr.left) * k, (r.bottom - pr.top) * k); g.stroke(); });
        if (i) pdf.addPage();
        pdf.addImage(c.toDataURL('image/jpeg', 0.92), 'JPEG', 14, 11, 269, 188);
      }
      await Xlsx.download(pdf.output('blob'), name + '.pdf');
      toast('PDF를 받았어요. 열어서 인쇄할 때 "실제 크기"로 고르면 돼요.');
    } catch (e) {
      // PDF를 못 만들면 예전처럼 인쇄용 HTML을 받아요
      await Xlsx.download(new Blob([printHTML(list)], { type: 'text/html' }), name + '.html').catch(() => {});
      toast(`PDF를 만들지 못해서 인쇄용 파일(HTML)로 받았어요. 열고 인쇄하기 → PDF로 저장을 고르세요. (${e.message || e})`);
    } finally { f.remove(); busy(-1); $('#saveState').textContent = ''; }
  }
  function altOpt(l, label, o) {
    return `<div class="opt"><span>${label}</span><button class="btn small" data-act="applyAlt" data-id="${l.id}" data-kind="${o.kind}" ${o.room ? `data-room="${o.room}"` : ''} ${o.i !== undefined ? `data-i="${o.i}"` : ''}>적용</button></div>`;
  }
  function run() {
    if (S.running) return;
    const R = S.D.result, locked = {}, kind = {};
    // 고정한 수업은 지금도 맞는지 확인하고 그대로 둠 (교실이 지워졌거나 블록 시간이 바뀌었으면 풂)
    const bs = bslots(), ids = new Set([...rooms(), ...homes()].map(r => r.id)), taken = new Set();
    S.D.lessons.forEach(l => {
      if (!R?.locked?.[l.id]) return;
      const by = R.assign?.[l.id], sl = bs[l.grade]?.[l.block] || [];
      if (!(by && sl.length === Object.keys(by).length && sl.every(s => ids.has(by[s])))) return;
      // 겹치는 고정은 풀어서 다시 배치 (학급 수업 · ⑤에 적은 시간 · 다른 고정 수업)
      const hm = id => homes().find(h => h.id === id);
      if (sl.some(s => taken.has(by[s] + '|' + s) || Solver.noteAt(S.D, by[s], s) || (hm(by[s]) && !Solver.homeFree(S.D, hm(by[s]).home, s)))) return;
      sl.forEach(s => taken.add(by[s] + '|' + s));
      locked[l.id] = by; kind[l.id] = R.kind?.[l.id] || 'manual';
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
  function setAssign(id, by) {
    const R = S.D.result; R.assign[id] = by; R.moved ||= {};
    if (by) R.moved[id] = true; else { delete R.moved[id]; delete R.locked?.[id]; delete R.kind?.[id]; }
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
    modal(`<h3>${lessonTitle(l)}</h3><p class="hint">${l.slots.join(' · ')} · 고정하려면 결과 칸을 오른쪽 클릭(📌)하세요. 겹치는 교실은 먼저 그 수업을 옮겨 주세요.</p>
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
      case 'formDown': downloadForm(); break;
      case 'note': { const sp = Solver.spAt(S.D, t.dataset.room, t.dataset.s); if (sp.length) openSp(t.dataset.room, sp[0].id); else openNote(t.dataset.room, t.dataset.s); break; }
      case 'spEdit': if (!e.target.closest('[data-act="spDel"]')) openSp(t.dataset.room, t.dataset.id || ''); break;
      case 'spDel': { const x = S.D.special.find(v => v.id === id); if (!x || !await ask(`${x.subject || x.teacher} 수업을 지울까요?`, { ok: '지우기', danger: true })) break; remember('특별실 수업 지우기'); S.D.special = S.D.special.filter(v => v.id !== id); changed(); break; }
      case 'rowAdd': setRowsEx(t.dataset.band, 1); break;
      case 'rowDel': setRowsEx(t.dataset.band, -1); break;
      case 'pickAll': S.pick = new Set(rooms().map(r => r.id)); render(); break;
      case 'pickNone': S.pick = new Set(); render(); break;
      case 'printTT': {
        const list = rooms().filter(r => S.pick.has(r.id)).sort((a, b) => printRooms().flatMap(g => g[1]).indexOf(a) - printRooms().flatMap(g => g[1]).indexOf(b));
        printPDF(list);
        break;
      }
      case 'delRoom': {
        const r = roomById(id), used = S.D.lessons.filter(l => l.prefRoom === id);
        if (!await ask(`${r.name} 교실을 지울까요?${used.length ? `\n이 교실 신청 ${used.length}개도 같이 지워져요. (↶ 되돌리기로 살릴 수 있어요)` : ''}`, { ok: '지우기', danger: true })) break;
        remember(`${r.name} 지우기`);
        S.D.rooms = rooms().filter(x => x.id !== id); S.D.lessons = S.D.lessons.filter(l => l.prefRoom !== id); S.D.special = (S.D.special || []).filter(v => v.room !== id);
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
      case 'pickBlock': {
        const v = t.dataset.drag, i = v.lastIndexOf('|'), from = v.slice(i + 1);
        if (S.pickB && S.pickB.id === id && S.pickB.from === from) { pickClear(); break; }
        pickClear(); S.pickB = { id, key: v.slice(0, i), from }; pickApply();
        const l = S.D.lessons.find(x => x.id === id);
        toast(t.dataset.alts ? `${l?.teacher || ''} ${l?.block || ''}블록: 초록 교실을 누르면 이 블록만 옮겨져요 (Esc 취소)` : '이 블록만 옮겨도 겹치지 않는 교실이 표에 없어요. 오른쪽 클릭 → 목록에서 고를 수 있어요.');
        break;
      }
      case 'pick': {
        const l = analysis().lById.get(id), r = [...rooms(), ...homes()].find(x => x.id === t.dataset.room);
        const by = {}; l.slots.forEach(s => by[s] = r.id);
        closeModal(); setAssign(id, by);
        toast(`${l.teacher} 선생님 수업을 ${r.name}(으)로 정했어요.`); break;
      }
      case 'unassign': closeModal(); setAssign(id, null); break;
      case 'applyAlt': {
        const an = analysis(), l = an.lById.get(id), A = an.alts[id]; let by = {};
        if (t.dataset.kind === 'split') by = { ...A.splits[+t.dataset.i].by };
        else l.slots.forEach(s => by[s] = t.dataset.room);
        setAssign(id, by);
        toast('대안을 적용했어요.'); break;
      }
    }
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.isComposing) return;
    if (e.target.matches('[data-addroom]')) { e.preventDefault(); addRooms(e.target.dataset.addroom, e.target.value, false); }
    else if (e.target.matches('#spName')) { e.preventDefault(); addRooms($('#spFloor').value, $('#spName').value, true); }
  });
  document.addEventListener('input', e => { if (e.target.id === 'etcLabel') S.etc = e.target.value; });
  // 인쇄할 교실 고르기
  document.addEventListener('change', e => { const id = e.target.dataset?.pick; if (!id) return; S.pick ||= new Set(); e.target.checked ? S.pick.add(id) : S.pick.delete(id); render(); });
  // 배치 결과: 끌어다 놓기
  let drag = null;
  document.addEventListener('dragstart', e => { const t = e.target.closest?.('[data-drag]'); if (!t) return; const v = t.dataset.drag, i = v.lastIndexOf('|'); drag = { key: v.slice(0, i), from: v.slice(i + 1), move: t.dataset.move || '', only: !!t.dataset.only, alts: (t.dataset.alts || '').split(' ') }; pickClear(); e.stopPropagation(); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', v); t.classList.add('dragging'); if (t.dataset.alts !== undefined) altShow(t); });
  document.addEventListener('dragend', () => { drag = null; altClear(); document.querySelectorAll('.dragging,.dropon').forEach(x => x.classList.remove('dragging', 'dropon')); });
  document.addEventListener('dragover', e => {
    if (!drag) return; const t = e.target.closest?.('[data-drop]'); if (!t) return;
    e.preventDefault(); e.dataTransfer.dropEffect = 'move';
    const rid = t.dataset.drop;
    document.querySelectorAll('.dropon').forEach(x => { if (x.dataset.drop !== rid) x.classList.remove('dropon'); });
    document.querySelectorAll(`[data-drop="${CSS.escape(rid)}"]`).forEach(x => x.classList.add('dropon'));
  });
  document.addEventListener('drop', e => { if (!drag) return; const t = e.target.closest?.('[data-drop]'); if (!t) return; e.preventDefault(); const d = drag; drag = null; if (d.move && (d.only || d.alts.includes(t.dataset.drop))) moveGroup(d.key, d.from, t.dataset.drop, d.move.split(' ')); else moveGroup(d.key, d.from, t.dataset.drop); });
  document.addEventListener('change', e => {
    const t = e.target;
    if (t.dataset.f) {
      const f = t.dataset.f, D = S.D;
      if (f === 'periods') D.periods = +t.value;
      else if (f === 'classes') D.grades[t.dataset.g].classes = Math.max(0, Math.min(20, +t.value || 0));
      else if (f === 'hfloor') D.grades[t.dataset.g].floor = t.value.replace(/[^0-9]/g, '');
      else if (f === 'cfloor') { const G = D.grades[t.dataset.g]; G.floors ||= {}; const v = t.value.replace(/[^0-9]/g, ''); if (v) G.floors[t.dataset.k] = v; else delete G.floors[t.dataset.k]; }
      else if (f === 'useSpecial') D.useSpecial = t.checked;
      else if (f === 'petc') D.print.etc = t.checked;
      changed(); return;
    }
  });

  // ───────────── 도구 ─────────────
  $('#exportBtn').onclick = () => {
    const blob = new Blob([JSON.stringify({ app: 'room-assign', year: S.year, term: S.term, data: S.D }, null, 1)], { type: 'application/json' });
    Xlsx.download(blob, `교실배치_${S.year}.json`).catch(e => toast(e.message));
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
        let lost = 0;
        if ($('#cpLessons').checked) {
          // 교과교실·특별실은 이름으로 다시 찾고, 학급 교실(home-학년-반)은 그대로 둬요
          const nameOf = new Map(src.rooms.map(r => [r.id, r.name]));
          D.lessons = src.lessons.map(l => {
            const h = /^home-(\d)-(\d+)$/.exec(l.prefRoom);
            if (h) { if (+D.grades[h[1]].classes < +h[2]) D.grades[h[1]].classes = +h[2]; return { ...l, id: newId() }; }
            const nm = nameOf.get(l.prefRoom); const r = nm && D.rooms.find(x => x.name === nm);
            if (!r) { lost++; return null; }
            return { ...l, id: newId(), prefRoom: r.id };
          }).filter(Boolean);
        }
        D.result = null; closeModal(); changed();
        toast(`${y}학년도 자료를 가져왔어요.` + (lost ? ` 지금 교실 목록에 없는 교실을 신청한 ${lost}건은 빠졌어요.` : ''));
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
  boot().catch(e => { $('#loading').innerHTML = `<div class="msg err">시작하지 못했어요: ${esc(e.message)}</div>`; console.error(e); });
})();
