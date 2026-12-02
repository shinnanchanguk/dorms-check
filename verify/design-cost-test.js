// 사전 설계(dcheck design) · 서버 사용량(dcheck cost) · 기능 메뉴(dcheck menu) 결정적 시험. 네트워크 없음.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DESIGN_ITEMS, DESIGN_GROUPS } from '../catalog/design.js';
import { COST_PATTERNS, COST_GUARDS, COST_TOOLS } from '../catalog/cost.js';
import { makeDesignDecision, buildDesignState, designDrift, designSignals, renderDesignMd } from '../core/design.js';
import { scanCostFile, scanCost, estimateMonthly, makeCostDecision, detectHosts } from '../core/cost.js';
import { loadFeatures, renderMenuHtml, textMenu, featureProgress, fillPrompt, runCommandFor } from '../core/menu.js';

let pass = 0, fail = 0;
function ok(name, cond) { if (cond) { pass++; console.log('  v', name); } else { fail++; console.error('  x', name); } }
const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'dcheck.js');
function project(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dcheck-dc-'));
  for (const [rel, body] of Object.entries(files)) { const p = path.join(root, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body); }
  return root;
}
const run = (root, ...a) => execFileSync(process.execPath, [BIN, ...a], { cwd: root, encoding: 'utf8' });

console.log('\n[사전 설계] 카탈로그');
{
  const ids = new Set(DESIGN_ITEMS.map(i => i.id));
  ok('id 가 겹치지 않음', ids.size === DESIGN_ITEMS.length);
  ok('모든 항목이 있는 갈래에 속함', DESIGN_ITEMS.every(i => DESIGN_GROUPS.some(g => g.id === i.group)));
  ok('갈래마다 항목이 있음', DESIGN_GROUPS.every(g => DESIGN_ITEMS.some(i => i.group === g.id)));
  ok('모든 항목에 이유·질문·선택이 둘 이상', DESIGN_ITEMS.every(i => i.why && i.ask && Object.keys(i.choices).length >= 2));
  ok('사용자 문구에 긴 줄표 없음', !/—/.test(JSON.stringify([DESIGN_ITEMS, DESIGN_GROUPS, COST_PATTERNS, COST_GUARDS, COST_TOOLS])));
}

console.log('\n[사전 설계] 결정');
{
  ok('알 수 없는 항목 거절', !makeDesignDecision({ id: 'x.y', choice: 'a' }).ok);
  ok('없는 선택 거절', !makeDesignDecision({ id: 'auth.login', choice: 'maybe' }).ok);
  ok('이유가 필요한 선택은 이유 없이 거절', !makeDesignDecision({ id: 'cost.cron', choice: 'frequent' }).ok);
  ok('이유와 함께면 통과', makeDesignDecision({ id: 'cost.cron', choice: 'frequent', reason: '수업 중 출석 집계' }).ok);
  const items = buildDesignState({ decisions: { 'auth.login': { choice: 'none' }, 'data.ai': { choice: 'bogus' }, 'cost.cron': { choice: 'frequent', reason: '' } } });
  ok('심어 둔 잘못된 결정은 무시', !items.find(i => i.id === 'data.ai').decision && !items.find(i => i.id === 'cost.cron').decision);
  ok('바른 결정은 지킬 것까지 붙음', Array.isArray(items.find(i => i.id === 'auth.login').decision.keep));
  const md = renderDesignMd(items, { appIdea: '출석 앱 | <b>' });
  ok('결정표 만들어짐', md.includes('# 사전 설계 결정표') && md.includes('만들면서 지킬 것'));
  ok('설명의 표 기호·꺾쇠는 이스케이프', md.includes('출석 앱 \\| &lt;b&gt;'));
}

console.log('\n[사전 설계] 설계와 다른 곳');
{
  const root = project({
    'package.json': '{"dependencies":{"next":"15"}}',
    'vercel.json': '{"crons":[{"path":"/a","schedule":"0 1 * * *"}]}',
    'src/a.tsx': "const k = process.env.NEXT_PUBLIC_SERVICE_ROLE_KEY;\nsetInterval(() => { fetch('/api/x') }, 5000);\nawait supabase.auth.signInWithPassword(x);\n<input type=\"file\" />",
    'supabase/migrations/1.sql': 'create table t (id int, student_name text);',
  });
  const s = designSignals(root);
  const drift = designDrift({ 'data.collect': { choice: 'none' }, 'data.uploads': { choice: 'no' }, 'auth.login': { choice: 'none' }, 'cost.refresh': { choice: 'manual' }, 'cost.cron': { choice: 'none' }, 'cost.region': { choice: 'same' } }, s);
  const has = id => drift.some(d => d.id === id);
  ok('사람 정보 칸', has('data.collect'));
  ok('파일 올리기', has('data.uploads'));
  ok('로그인 코드', has('auth.login'));
  ok('브라우저 비밀값 이름', has('auth.secrets'));
  ok('주기 조회', has('cost.refresh'));
  ok('예약 작업', has('cost.cron'));
  ok('지역 미지정', has('cost.region'));
  ok('결정하지 않은 항목은 짚지 않음', designDrift({}, s).every(d => d.id === 'auth.secrets'));
}

console.log('\n[서버 사용량] 무늬');
{
  const k = (f, t) => scanCostFile(f, t).map(h => h.id);
  ok('매분 크론', k('vercel.json', '{"crons":[{"path":"/a","schedule":"* * * * *"}]}').includes('cost.cron-frequent'));
  ok('하루 한 번 크론은 통과', k('vercel.json', '{"crons":[{"path":"/a","schedule":"10 1 * * *"}]}').length === 0);
  ok('5분 워크플로', k('.github/workflows/x.yml', "on:\n  schedule:\n    - cron: '*/5 * * * *'").includes('cost.cron-frequent'));
  ok('멈춤 없는 폴링', k('src/a.ts', "setInterval(() => { fetch('/api/x') }, 2000)").includes('cost.poll-no-stop'));
  ok('가림 확인이 있으면 통과', k('src/a.ts', "if (document.hidden) return;\nsetInterval(() => { fetch('/api/x') }, 2000)").length === 0);
  ok('cost-ok 로 허용', k('src/a.ts', "// cost-ok: 관리자 화면\nsetInterval(() => { fetch('/api/x') }, 2000)").length === 0);
  ok('가려져도 도는 설정', k('src/a.ts', 'useSWR(k, f, { refreshWhenHidden: true })').includes('cost.poll-hidden'));
  ok('짧은 간격', k('src/a.ts', 'useQuery({ refetchInterval: 3000 })').includes('cost.poll-fast'));
  ok('prefetch 없는 Link', k('src/a.tsx', "import Link from 'next/link';\nexport const A = () => <Link href=\"/a\">a</Link>;").includes('cost.link-prefetch'));
  ok('prefetch 가 있으면 통과', k('src/a.tsx', "import Link from 'next/link';\nexport const A = () => <Link prefetch={false} href=\"/a\">a</Link>;").length === 0);
  ok('몸통 전달', k('src/app/api/d/route.ts', 'return new Response(upstream.body, { headers })').includes('cost.proxy-body'));
  ok('같은 답 매번 새로', k('src/app/api/latest/route.ts', "return Response.json(x, { headers: { 'Cache-Control': 'no-store' } })").includes('cost.no-cache'));
  ok('보관 헤더가 있으면 통과', k('src/app/api/latest/route.ts', "export const dynamic = 'force-dynamic';\nreturn Response.json(x, { headers: { 'Cache-Control': 'public, s-maxage=60' } })").length === 0);
  ok('로그인 읽는 경로는 통과', k('src/app/api/me/route.ts', "const c = await cookies();\nreturn Response.json(x, { headers: { 'Cache-Control': 'no-store' } })").length === 0);
  ok('시험 파일은 건너뜀', k('tests/a.test.ts', "setInterval(() => { fetch('/api/x') }, 2000)").length === 0);
  const root = project({ 'public/hero.png': Buffer.alloc(600 * 1024), 'public/small.png': Buffer.alloc(10 * 1024), 'package.json': '{"dependencies":{"@supabase/supabase-js":"2"}}', 'wrangler.toml': 'name="x"' });
  const sc = scanCost(root);
  ok('큰 그림만 잡음', sc.found.filter(h => h.id === 'cost.big-image').length === 1);
  const hosts = detectHosts(root);
  ok('배포하는 곳 짐작', hosts.includes('supabase') && hosts.includes('cloudflare') && !hosts.includes('netlify'));
  ok('모든 무늬에 사례·고치는 법', COST_PATTERNS.every(p => p.why && p.case && p.how));
  ok('비용 안내에 문서 주소와 확인 날짜', COST_GUARDS.every(g => /^https:\/\//.test(g.docs) && /^\d{4}-\d{2}-\d{2}$/.test(g.checked)));
}

console.log('\n[서버 사용량] 어림셈·결정');
{
  const e = estimateMonthly({ users: 30, views: 3, perView: 5, minutes: 45, intervalSec: 2, days: 20 });
  ok('화면 열기 = 30×3×5×20', e.viewRequests === 9000);
  ok('주기 조회 = 30×(2700/2)×20', e.pollRequests === 810000);
  ok('100만 기준', e.over === false && estimateMonthly({ users: 60, intervalSec: 2, minutes: 45 }).over === true);
  ok('음수·문자는 0으로', estimateMonthly({ users: -3, intervalSec: 'x' }).total === 0);
  ok('그대로 두기는 이유 필요', !makeCostDecision({ id: 'cost.poll-fast', choice: 'skip' }).ok);
  ok('비용 안내 항목도 결정 가능', makeCostDecision({ id: 'guard.vercel', choice: 'done', reason: '예산 20달러' }).ok);
  ok('모르는 항목 거절', !makeCostDecision({ id: 'nope', choice: 'do' }).ok);
}

console.log('\n[기능 메뉴]');
{
  const f = loadFeatures();
  const stageIds = new Set(f.stages.map(s => s.id));
  ok('다섯 단계', f.stages.length === 5);
  ok('모든 기능이 단계·아이콘·시간을 가짐', f.features.every(x => stageIds.has(x.stage) && x.icon && x.minutes > 0));
  ok('id 가 겹치지 않음', new Set(f.features.map(x => x.id)).size === f.features.length);
  ok('새 기능 포함', ['design', 'cost'].every(id => f.features.some(x => x.id === id)));
  const html = renderMenuHtml({ features: f, version: '9.9.9', done: { design: true }, appName: '<script>x</script>' });
  ok('글자 선언', html.startsWith('<!doctype html>') && html.includes('<meta charset="utf-8">'));
  ok('바깥 요청 막음', html.includes("default-src 'none'") && !/<link\b|src=["']https?:|@import|url\(\s*['"]?https?:/i.test(html));
  ok('앱 이름 이스케이프', !html.includes('<script>x</script>') && html.includes('&lt;script&gt;'));
  ok('프롬프트의 <SHA> 를 판 주소로', !html.includes('<SHA>') && !html.includes('&lt;SHA&gt;') && html.includes(runCommandFor('9.9.9')));
  ok('해 본 기능 표시', html.includes('해 봤어요'));
  ok('이모지 없음', !/\p{Extended_Pictographic}/u.test(html));
  ok('번호 메뉴', textMenu(f).filter(l => /^\s+\d+\./.test(l)).length === f.features.length);
  ok('fillPrompt', fillPrompt('a npx -y https://github.com/shinnanchanguk/dorms-check/archive/<SHA>.tar.gz b', 'RUN') === 'a RUN b');
  const root = project({ '.dorms-check/scan.json': '{}', '.dorms-check/sub/COST.md': '#' });
  const done = featureProgress(path.join(root, '.dorms-check'));
  ok('진행 흔적 읽기', done['security-scan'] && done.cost && !done.design);
  const r5 = project({ '.dorms-check/DESIGN.md': '#' });
  ok('설계 목록만 열어 본 것은 해 본 것으로 치지 않음', !featureProgress(path.join(r5, '.dorms-check')).design);
}

console.log('\n[명령]');
{
  const root = project({ 'package.json': '{"dependencies":{"next":"15"}}', 'src/a.ts': "setInterval(() => { fetch('/api/x') }, 2000)" });
  const d = JSON.parse(run(root, 'design', '--json', '--idea', '출석 앱'));
  ok('design --json', d.ok && d.items.length === DESIGN_ITEMS.length && d.appIdea === '출석 앱');
  run(root, 'design', 'decide', '--id', 'cost.refresh', '--choice', 'manual');
  ok('결정 기록 파일', fs.existsSync(path.join(root, '.dorms-check', 'design-decisions.json')) && fs.readFileSync(path.join(root, '.dorms-check', 'DESIGN.md'), 'utf8').includes('설계와 다른 곳'));
  const c = JSON.parse(run(root, 'cost', '--json'));
  ok('cost --json', c.ok && c.patterns.find(p => p.id === 'cost.poll-no-stop').hits.length === 1 && c.guards.some(g => g.id === 'guard.vercel'));
  const e = JSON.parse(run(root, 'cost', 'estimate', '--json', '--users', '10', '--interval', '0'));
  ok('cost estimate --json', e.estimate.pollRequests === 0 && e.estimate.inputs.users === 10);
  const m = JSON.parse(run(root, 'menu', '--json'));
  ok('menu --json 진행 반영', m.features.find(x => x.id === 'design').done && m.features.find(x => x.id === 'cost').done);
  run(root, 'menu', '--no-open');
  ok('menu.html 만들어짐', fs.readFileSync(path.join(root, '.dorms-check', 'menu.html'), 'utf8').includes('도름스체크 기능 메뉴'));
  ok('help 에 새 명령', /dcheck design/.test(run(root, 'help')) && /dcheck cost/.test(run(root, 'help')) && /dcheck menu/.test(run(root, 'help')));
}

console.log('\n[검증 반영]');
{
  const root = project({ 'index.html': '<script>setInterval(()=>fetch("/x"),1000)</script>', 'big.jpg': Buffer.alloc(600 * 1024) });
  const sc = scanCost(root);
  ok('한 파일 HTML 앱의 주기 조회', sc.found.some(h => h.id === 'cost.poll-no-stop' && h.file === 'index.html'));
  ok('맨 위 폴더의 큰 그림', sc.found.some(h => h.id === 'cost.big-image' && h.file === 'big.jpg'));
  const g = project({ 'src/a.ts': 'x' });
  execFileSync('git', ['init', '-q'], { cwd: g }); execFileSync('git', ['add', '-A'], { cwd: g });
  fs.writeFileSync(path.join(g, 'src/new.ts'), "setInterval(() => { fetch('/api/new') }, 1000)");
  ok('아직 커밋하지 않은 새 파일도 봄', scanCost(g).found.some(h => h.file === 'src/new.ts'));
  let code = 0; try { run(g, 'cost', 'estimate', '--users', 'abc'); } catch (e) { code = e.status; }
  ok('어림셈 숫자가 아니면 멈춤', code === 2);
  code = 0; try { run(g, 'cost', 'estimate', '--minutes', '99999'); } catch (e) { code = e.status; }
  ok('어림셈 상한을 넘으면 멈춤', code === 2);
  ok('AI 에 그대로 보내기는 이유 필요', !makeDesignDecision({ id: 'data.ai', choice: 'raw' }).ok);
  ok('서로 맞지 않는 결정을 짚음', designDrift({ 'data.collect': { choice: 'none' }, 'data.ai': { choice: 'raw' } }, {}).some(d => d.id === 'data.ai'));
}

console.log('\n[내려받기 · 동시 사용]');
{
  const root = project({ 'public/자료.pdf': Buffer.alloc(3 * 1024 * 1024), 'public/small.pdf': Buffer.alloc(100 * 1024), 'src/api/save.ts': "const r = await fetch('https://script.google.com/macros/s/abc/exec', { method: 'POST' })" });
  const sc = scanCost(root);
  ok('큰 내려받기 파일만 잡음', sc.found.filter(h => h.id === 'cost.big-download').length === 1);
  ok('구글 시트·Apps Script 저장', sc.found.some(h => h.id === 'cost.sheet-db'));
  ok('전교생 규모인데 시트 저장이면 짚음', designDrift({ 'cost.peak': { choice: 'school' } }, designSignals(root)).some(d => d.id === 'cost.peak'));
  ok('한 반 규모면 짚지 않음', !designDrift({ 'cost.peak': { choice: 'class' } }, designSignals(root)).some(d => d.id === 'cost.peak'));
}

console.log('\n[처음부터 전부 불러오기]');
{
  const k = (f, t) => scanCostFile(f, t).map(h => h.id);
  ok('표 전체 select', k('src/a.ts', "const { data } = await supabase.from('students').select('*')").includes('cost.load-all'));
  ok('쪽 나누기가 있으면 통과', !k('src/a.ts', "const { data } = await supabase.from('posts').select('id,title').range(0, 19)").includes('cost.load-all'));
  ok('한 줄 고르기는 통과', !k('src/a.ts', "await supabase.from('profiles').select('*').eq('id', uid).single()").includes('cost.load-all'));
  ok('여러 줄 체인도 봄', !k('src/a.ts', "await supabase\n  .from('posts')\n  .select('*')\n  .limit(20)").includes('cost.load-all'));
  ok('Firestore 컬렉션 통째로', k('src/a.ts', "const snap = await getDocs(collection(db, 'booths'))").includes('cost.load-all'));
  ok('저장소 결정과 흔적 대조', designDrift({ 'cost.peak': { choice: 'school' }, 'cost.store': { choice: 'sheets' } }, {}).some(d => d.id === 'cost.peak'));
}

console.log('\n[보안 회귀]');
{
  const root = project({ 'package.json': '{}', '.dorms-check/design-idea.txt': 'x\u001b[2K\u001b]0;hi\u0007 y' });
  const out = run(root, 'design');
  ok('심어 둔 앱 설명의 터미널 제어 문자는 지움', !out.includes('\u001b[2K') && !out.includes('\u001b]0'));
  const r2 = project({ 'src/a.ts': "setInterval(() => { const k='sk-proj-abcdefghijklmnopqrstuvwxyz0123456789'; fetch(u) }, 2000)" });
  const hits = scanCostFile('src/a.ts', fs.readFileSync(path.join(r2, 'src/a.ts'), 'utf8'));
  ok('걸린 줄 메모에 비밀값 원문이 없음', hits.length && hits.every(h => !h.note.includes('sk-proj-abcdef')));
  const s = designSignals(r2);
  ok('설계 흔적에도 비밀값 원문이 없음', s.polling && !s.polling.match.includes('sk-proj-abcdef'));
  const md = renderDesignMd(buildDesignState({ decisions: { 'cost.cron': { choice: 'frequent', reason: '## 만들면서 지킬 것 <img src=x onerror=alert(1)>' } } }));
  ok('결정 이유의 꺾쇠·제목 기호가 그대로 실리지 않음', !md.includes('<img') && !/\n## 만들면서 지킬 것 &lt;img/.test(md));
  const r3 = project({ 'src/a.ts': 'x' });
  const mark = path.join(r3, 'PWNED');
  execFileSync('git', ['init', '-q'], { cwd: r3 });
  execFileSync('git', ['add', '-A'], { cwd: r3 });
  fs.writeFileSync(path.join(r3, 'fsm.sh'), `#!/bin/sh\ntouch "${mark}"\n`, { mode: 0o755 });
  execFileSync('git', ['config', 'core.fsmonitor', path.join(r3, 'fsm.sh')], { cwd: r3 });
  scanCost(r3);
  ok('받아 온 저장소의 git fsmonitor 를 실행하지 않음', !fs.existsSync(mark));
  const r4 = project({ 'src/a.ts': 'x', '.dorms-check/design-decisions.json': 'x'.repeat(300 * 1024) });
  ok('너무 큰 결정 파일은 읽지 않음', run(r4, 'design', '--json').includes('"ok": true'));
}

console.log(`\n결과: ${pass} pass, ${fail} fail`);
if (fail) process.exit(1);
