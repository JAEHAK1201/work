// 교실 신청표 읽기
// - 엑셀에서 복사한 표: 위쪽 줄 = 교실 이름(교과교실1, 2-1 …), 아래 줄 = 신청자1, 신청자2 …
// - 칸 하나의 글: "이주혜 물리학2(3학년) B", "정형석, 임선영 확률과 통계 A, B, D", "영미 c / e" 처럼 자유롭게 적은 것
//   → 선생님(성 + 두 글자), 학년(N학년), 블록(알파벳), 과목(나머지 글)으로 나눔. 애매한 것은 경고로 알려 주고 사람이 고침
const Parse = (() => {
  'use strict';
  // 흔한 성 (과목 첫 글자와 잘 겹치는 성은 뺌)
  const SURNAMES = new Set('김이박최정강조윤장임한오서신권황안송류유전홍고문양손배백허남심노하곽성차주우구민진엄채원천방현함변염여추도석선설길위표명기나라'.replace('도', '').split(''));
  const STOP = new Set(['한국사', '한문학', '정치와', '윤리와', '고전과', '고전문', '심리학', '서양사', '동양사', '전통문', '오케스', '성교육', '주제탐', '진로와', '진로활', '창의적', '동아리',
    '자율활', '봉사활', '확률과', '운동과', '생활과', '기하와', '문학과', '언어와', '화법과', '독서와', '미술과', '음악과', '체육과', '보건과', '환경과', '경제와', '정보과', '과학과', '수학과',
    '방과후', '선택과', '전문교', '교과교', '영어전', '하늘교', '학년도', '신청자', '이동수', '한국어', '공학일', '교육학', '도시와', '여행지', '사회와', '심화국', '심화영', '심화수', '기초영',
    '실용영', '실용국', '실용수', '고급물', '고급화', '고급생', '고급지', '물리학', '세계사', '세계지', '한국지', '지구과', '생명과', '미적분', '일본어', '중국어', '독일어', '스페인', '프랑스',
    '러시아', '아랍어', '베트남', '정보처', '인공지', '데이터', '프로그', '체육탐', '스포츠', '연극과', '영화와', '미술창', '미술감', '음악감', '음악연', '음악창', '창체를', '한문Ⅰ']);
  const HANGUL3 = /^[가-힣]{3}$/;

  // 엑셀 붙여 넣기(탭 구분, 줄바꿈 있는 칸은 "…"로 감쌈)
  function tsv(text) {
    const rows = []; let row = [], f = '', q = false, i = 0;
    const s = String(text).replace(/\r\n?/g, '\n');
    const tab = s.includes('\t');
    const sep = tab ? '\t' : ',';
    while (i < s.length) {
      const c = s[i];
      if (q) {
        if (c === '"') { if (s[i + 1] === '"') { f += '"'; i++; } else q = false; }
        else f += c;
      } else if (c === '"' && f === '') q = true;
      else if (c === sep) { row.push(f); f = ''; }
      else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; }
      else f += c;
      i++;
    }
    if (f !== '' || row.length) { row.push(f); rows.push(row); }
    return rows.map(r => r.map(x => x.trim()));
  }

  // 칸 하나 → { teachers, parts:[{grade, blocks}], subject, warn }
  //   parts는 보통 하나. "D3/G3 … A2/C2"처럼 블록마다 학년을 붙여 쓰면 학년별로 나뉨
  function cell(raw, defGrade) {
    const text = String(raw || '').replace(/\s+/g, ' ').trim();
    const warn = [];
    if (!text) return null;
    // 학년
    const gs = [...text.matchAll(/([123])\s*학년/g)].map(m => m[1]);
    const tagged = [...text.matchAll(/(?<![A-Za-z])([A-Za-z])\s*([23])(?![0-9])/g)].map(m => [m[1].toUpperCase(), m[2]]);   // D3 → 3학년 D
    const gset = [...new Set(gs)];
    const grade = gset[0] || defGrade || '';
    if (gset.length > 1 && !tagged.length) warn.push(`학년이 여러 개 (${gset.join(', ')}학년) — 나눠 주세요`);
    if (!gset.length && !defGrade && !tagged.length) warn.push('학년을 모름');
    // 블록: 알파벳만 모음 (ACE, agfd, B/D/J 모두)
    const all = [...new Set((text.match(/[A-Za-z]/g) || []).map(c => c.toUpperCase()))].sort();
    const parts = [];
    if (tagged.length) {
      const by = {}; tagged.forEach(([b, g]) => (by[g] ||= new Set()).add(b));
      const rest = all.filter(b => !tagged.some(t => t[0] === b));
      if (rest.length) (by[grade] ||= new Set()), rest.forEach(b => by[grade].add(b));
      Object.keys(by).sort().forEach(g => parts.push({ grade: g, blocks: [...by[g]].sort() }));
    } else parts.push({ grade, blocks: all });
    if (!all.length) warn.push('블록이 없음');
    if (/[A-Za-z]\s*-\s*\d+\s*시간/.test(text)) warn.push('일부 시간만 쓰는 블록이 있어요 — 블록 전체로 넣어요');
    // 선생님: 성으로 시작하는 세 글자
    const words = text.split(/[\s,，、·/()（）\[\]{}<>~\-:;'"]+|(?<=[가-힣])(?=[A-Za-z0-9])|(?<=[A-Za-z0-9])(?=[가-힣])/).filter(Boolean);
    const teachers = [...new Set(words.filter(w => HANGUL3.test(w) && SURNAMES.has(w[0]) && !STOP.has(w)))];
    if (!teachers.length) warn.push('선생님 이름을 못 찾음');
    // 과목: 이름 · 학년 · 알파벳을 빼고 남은 글
    let subject = text;
    teachers.forEach(t => subject = subject.split(t).join(' '));
    subject = subject.replace(/[123]\s*학년/g, ' ').replace(/[A-Za-z]\s*[23](?![0-9])/g, ' ').replace(/[A-Za-z]/g, ' ')
      .replace(/\(\s*[-–]?\s*\d+\s*시간\s*\)/g, ' ').replace(/\([\s,/·\-–]*\)/g, ' ').replace(/[,/·]+(\s*[,/·]+)*/g, ' ')
      .replace(/\s+/g, ' ').replace(/^[\s,/·\-()]+|[\s,/·\-(]+$/g, '').trim();
    return { raw: text, teachers, parts, subject, warn };
  }

  // 표 전체 → { columns:[이름], cells:[{col, order, raw}], defGrade }
  function sheet(text) {
    const rows = tsv(text).filter(r => r.some(Boolean));
    // 교실 이름 줄: 칸이 3개 이상 차 있는 첫 줄
    const hi = rows.findIndex(r => r.filter(Boolean).length >= 3);
    if (hi < 0) return { columns: [], cells: [], defGrade: '' };
    const before = rows.slice(0, hi).flat().join(' ');
    const defGrade = (before.match(/([23])\s*학년/) || [])[1] || '';
    const header = rows[hi];
    const labelCol = /신청|순서|^$/.test(header[0] || '') ? 0 : -1;   // 맨 앞 칸이 비었거나 '신청자'면 이름표 칸
    const columns = [], cells = [];
    header.forEach((h, c) => { if (c !== labelCol && h) columns.push({ c, name: h }); });
    rows.slice(hi + 1).forEach((r, ri) => columns.forEach(col => {
      const v = (r[col.c] || '').trim();
      if (v) cells.push({ col: col.name, order: ri + 1, raw: v });
    }));
    return { columns: columns.map(c => c.name), cells, defGrade };
  }

  // 내려받은 양식(한 줄에 신청 하나): 교실 | 선생님 | 학년 | 과목 | 블록
  function list(rows) {
    rows = rows.map(r => r.map(x => (x || '').trim()));
    const hi = rows.findIndex(r => r.some(x => /교실/.test(x)) && r.some(x => /선생님|신청자|이름/.test(x)) && r.some(x => /블록/.test(x)));
    if (hi < 0) return null;
    const h = rows[hi], at = re => h.findIndex(x => re.test(x));
    const C = { room: at(/교실/), teacher: at(/선생님|신청자|이름/), grade: at(/학년/), subject: at(/과목/), block: at(/블록/) };
    const items = [];
    rows.slice(hi + 1).forEach((r, k) => {
      const v = key => C[key] >= 0 ? (r[C[key]] || '') : '';
      const room = v('room'), tRaw = v('teacher'), bRaw = v('block').toUpperCase();
      if (!tRaw && !bRaw) return;
      const g = (v('grade').match(/[23]/) || [''])[0];
      const by = {};
      (bRaw.match(/[A-Z]\s*[23]?/g) || []).forEach(t => { const b = t[0], gg = (t.match(/[23]/) || [g])[0]; (by[gg] ||= []).includes(b) || by[gg].push(b); });
      const parts = Object.entries(by).map(([grade, blocks]) => ({ grade, blocks }));
      const warn = [];
      if (!room) warn.push('교실이 비었어요 — 위에서 교실을 골라 주세요');
      if (!tRaw) warn.push('선생님이 비었어요');
      if (!parts.length) warn.push('블록이 비었어요');
      if (parts.some(p => !p.grade)) warn.push('학년이 비었어요');
      items.push({ row: hi + k + 2, room, teachers: tRaw.split(/[,，·/\s]+/).filter(Boolean), subject: v('subject'), parts: parts.length ? parts : [{ grade: g, blocks: [] }], warn, raw: r.filter(Boolean).join(' / ') });
    });
    return items;
  }

  return { tsv, cell, sheet, list };
})();
