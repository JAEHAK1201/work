/**
 * 선택과목 교실 배치 — 구글 시트 저장소
 *
 * 쓰는 법
 *  1) 새 구글 시트 → 확장 프로그램 → Apps Script → 이 내용을 통째로 붙여 넣기
 *  2) 아래 PASSWORD 를 원하는 비밀번호로 바꾸고 저장(💾)
 *  3) 배포 → 새 배포 → 유형: 웹 앱
 *       실행: 나 / 액세스 권한: 모든 사용자 → 배포 → (권한 허용) → 웹 앱 URL 복사
 *  4) 웹앱 첫 화면에 그 URL과 비밀번호를 넣으면 끝
 *
 * 자료는 '자료' 시트에 JSON으로 저장되고(건드리지 마세요),
 * 저장할 때마다 '2027 배치' 같은 시트에 배치 결과를 보기 좋게 적어 둬요.
 */
const PASSWORD = '여기에-비밀번호';

const DATA_SHEET = '자료';
const CHUNK = 45000;   // 칸 하나에 5만 자까지 들어가서 나눠 저장

function doGet() {
  return out({ ok: true, app: 'room-assign' });
}

function doPost(e) {
  let q;
  try { q = JSON.parse((e && e.postData && e.postData.contents) || '{}'); }
  catch (err) { return out({ ok: false, error: '요청을 읽지 못했어요' }); }
  if (PASSWORD === '여기에-비밀번호') return out({ ok: false, error: 'Apps Script의 PASSWORD를 먼저 바꿔 주세요' });
  if (q.key !== PASSWORD) { Utilities.sleep(800); return out({ ok: false, error: '비밀번호가 맞지 않아요', auth: true }); }
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    switch (q.action) {
      case 'ping': return out({ ok: true });
      case 'years': return out({ ok: true, years: years_() });
      case 'get': return out({ ok: true, data: read_(String(q.year)) });
      case 'set':
        write_(String(q.year), q.data);
        try { view_(String(q.year), q.data); } catch (err) { /* 보기용 시트는 실패해도 저장은 됨 */ }
        return out({ ok: true, at: new Date().toISOString() });
      default: return out({ ok: false, error: '알 수 없는 요청: ' + q.action });
    }
  } catch (err) {
    return out({ ok: false, error: String(err && err.message || err) });
  } finally {
    lock.releaseLock();
  }
}

function out(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function dataSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(DATA_SHEET);
  if (!sh) {
    sh = ss.insertSheet(DATA_SHEET);
    sh.getRange(1, 1, 1, 4).setValues([['학년도', '조각', '내용(JSON) — 건드리지 마세요', '저장 시각']]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}
function rows_() {
  const sh = dataSheet_(), n = sh.getLastRow() - 1;
  return n > 0 ? sh.getRange(2, 1, n, 4).getValues() : [];
}
function years_() {
  const set = {};
  rows_().forEach(r => { if (r[0] !== '') set[String(r[0])] = true; });
  return Object.keys(set).sort();
}
function read_(year) {
  const parts = rows_().filter(r => String(r[0]) === year).sort((a, b) => a[1] - b[1]);
  if (!parts.length) return null;
  return JSON.parse(parts.map(r => String(r[2])).join(''));
}
function write_(year, data) {
  const sh = dataSheet_();
  const text = JSON.stringify(data);
  const chunks = [];
  for (let i = 0; i < text.length; i += CHUNK) chunks.push(text.slice(i, i + CHUNK));
  // 그 학년도 줄 지우고 새로 적기 (아래에서부터 지워야 줄 번호가 안 밀림)
  const all = rows_();
  for (let i = all.length - 1; i >= 0; i--) if (String(all[i][0]) === year) sh.deleteRow(i + 2);
  const now = new Date();
  const vals = chunks.map((c, i) => [year, i, c, now]);
  if (vals.length) {
    const r = sh.getRange(sh.getLastRow() + 1, 1, vals.length, 4);
    r.setNumberFormat('@');
    r.setValues(vals.map(v => [String(v[0]), v[1], v[2], v[3]]));
  }
}

// 보기용: '{학년도} 배치' 시트에 수업별 배정 교실
function view_(year, D) {
  if (!D) return;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const name = year + ' 배치';
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  sh.clear();
  const roomName = {};
  (D.rooms || []).forEach(r => roomName[r.id] = r.name);
  const nm = id => roomName[id] || (/^home-(\d)-(\d+)$/.test(id) ? id.replace(/^home-(\d)-(\d+)$/, '$1-$2') : '(지운 교실)');
  const A = (D.result && D.result.assign) || {};
  const head = ['학년', '블록', '선생님', '과목', '신청 교실', '배정 교실', '신청대로?'];
  const body = (D.lessons || []).map(l => {
    const by = A[l.id] || {};
    const used = Object.keys(by).map(s => by[s]).filter((v, i, a) => a.indexOf(v) === i);
    const got = used.length === 1 ? nm(used[0]) : used.length ? Object.keys(by).map(s => s + ' ' + nm(by[s])).join(', ') : '못 정함';
    return [l.grade, l.block, l.teacher || '', l.subject || '', nm(l.prefRoom), got, used.length === 1 && used[0] === l.prefRoom ? 'O' : 'X'];
  }).sort((a, b) => (a[0] + a[1] + a[2]).localeCompare(b[0] + b[1] + b[2], 'ko'));
  sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#FFF27A');
  if (body.length) sh.getRange(2, 1, body.length, head.length).setValues(body);
  if (!D.result) sh.getRange(body.length + 3, 1).setValue('아직 배치 전이에요');
  sh.setFrozenRows(1);
  sh.autoResizeColumns(1, head.length);
}
