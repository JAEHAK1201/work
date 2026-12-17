# 미리보기용 한 파일 만들기: public/ 의 CSS·JS를 index.html 하나에 넣어 preview.html 로 저장
# (구글 시트 없이 미리보기 모드로만 동작. 브라우저 저장소를 못 쓰는 창이면 메모리에 저장)
import pathlib, re
P = pathlib.Path(__file__).parent / 'public'
html = (P / 'index.html').read_text()
html = html.replace('?v=dev', '')  # 배포 때 붙는 버전 표시는 한 파일에선 필요 없음
shim = """(function(){try{window.localStorage.setItem('_t','1');window.localStorage.removeItem('_t');}catch(e){var m={};var s={getItem:function(k){return k in m?m[k]:null},setItem:function(k,v){m[k]=String(v)},removeItem:function(k){delete m[k]},clear:function(){m={}}};try{Object.defineProperty(window,'localStorage',{value:s,configurable:true});}catch(_){}}})();
window.SHEET_URL = ''; window.FORCE_MOCK = true;"""
html = html.replace('<link rel="stylesheet" href="style.css">', '<style>\n' + (P / 'style.css').read_text() + '\n</style>')
html = html.replace('<script src="config.js"></script>', '<script>\n' + shim + '\n</script>')
for f in ['solver.js', 'parse.js', 'xlsx.js', 'store.js', 'app.js']:
    html = html.replace(f'<script src="{f}"></script>', '<script>\n' + (P / f).read_text() + '\n</script>')
assert 'src="' not in re.sub(r'<script>.*?</script>', '', html, flags=re.S)
out = P.parent / 'preview.html'
out.write_text(html)
print(out, len(html))
