// 학교 자료 · 학생 정보 · AI · 남의 콘텐츠 법령 흔적 점검(checks/static/school-legal.js)의 양성·음성 시험. 임시 폴더, 네트워크 없음.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkSchoolLegal, SCHOOL_LEGAL_IDS } from '../checks/static/school-legal.js';
import { runStaticScan } from '../checks/static/index.js';
import { catalogItem, natureTag } from '../core/tracks.js';
import { NATURE_LABELS } from '../catalog/security.js';
import { evaluateMinimumSecurity } from '../core/minimum-policy.js';
import { validateAnswers, scopeAssessment } from '../core/edzip-autopilot.js';
import { LEGAL_QUESTIONS, LEGAL_NOTES } from '../catalog/school-legal.js';

let pass = 0, fail = 0;
function ok(name, cond) { if (cond) { pass++; console.log('  v', name); } else { fail++; console.error('  x', name); } }
function project(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dcheck-legal-'));
  for (const [rel, body] of Object.entries(files)) {
    const p = path.join(root, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, body);
  }
  return root;
}
const st = (files, id) => checkSchoolLegal(project(files)).find(i => i.id === id)?.status;

console.log('\n[법령 흔적] 카탈로그');
ok('17개 항목이 모두 카탈로그에 있음', SCHOOL_LEGAL_IDS.every(id => catalogItem(id)?.track === 'security'));
ok('모두 마크를 막지 않는 권고 항목', SCHOOL_LEGAL_IDS.every(id => catalogItem(id)?.gate === false));
ok('모두 성격 꼬리표가 있음', SCHOOL_LEGAL_IDS.every(id => NATURE_LABELS[catalogItem(id)?.nature]));
ok('모두 근거·설명·고치는 프롬프트가 있음', SCHOOL_LEGAL_IDS.every(id => catalogItem(id)?.basis && catalogItem(id)?.plain && catalogItem(id)?.aiFix));
ok('성격 꼬리표가 제목 뒤에 붙음', natureTag('school.facility-plan') === ' (학교가 정함)');
ok('꼬리표 없는 옛 항목은 그대로', natureTag('sec.header.csp') === '');
ok('사용자 문구에 긴 줄표 없음', SCHOOL_LEGAL_IDS.every(id => !/—/.test(catalogItem(id).plain + catalogItem(id).aiFix)));

console.log('\n[법령 흔적] 학교 자료');
ok('도면 파일(.dwg)이 있으면 info', st({ 'public/school.dwg': 'x' }, 'school.facility-plan') === 'info');
ok('평면도 이름의 그림이 있으면 info', st({ 'public/1층_평면도.png': 'x' }, 'school.facility-plan') === 'info');
ok('CCTV 위치 자료가 있으면 info', st({ 'src/data.json': '{"CCTV 설치 장소": "본관 1층"}' }, 'school.facility-plan') === 'info');
ok('도면 흔적이 없으면 pass', st({ 'src/a.tsx': 'export default () => <p>3층 과학실</p>' }, 'school.facility-plan') === 'pass');
ok('사설 IP 가 있으면 info', st({ 'src/printer.ts': 'const PRINTER = "192.168.0.31";' }, 'school.internal-network') === 'info');
ok('와이파이 비밀번호가 있으면 info', st({ 'src/wifi.ts': 'const wifiPassword = "school1234";' }, 'school.internal-network') === 'info');
ok('localhost 와 함께 쓴 줄은 세지 않음', st({ 'vite.config.ts': 'host: "localhost", fallback: "127.0.0.1"' }, 'school.internal-network') === 'pass');
ok('대외비 이름의 문서는 info', st({ 'docs/대외비_공문.pdf': 'x' }, 'school.confidential-doc') === 'info');
ok('비밀번호라는 낱말은 대외비로 보지 않음', st({ 'docs/비밀번호_안내.md': '비밀번호를 바꾸세요' }, 'school.confidential-doc') === 'pass');
ok('나이스 열쇠 값이 코드에 있으면 info', st({ 'src/meal.ts': 'fetch("https://open.neis.go.kr/hub/mealServiceDietInfo?KEY=abcdef0123456789abcdef0123456789&Type=json")' }, 'school.neis-key') === 'info');
ok('나이스 열쇠가 화면용 환경 변수면 info', st({ 'src/meal.ts': 'const k = process.env.NEXT_PUBLIC_NEIS_KEY; fetch(`https://open.neis.go.kr/hub/x?KEY=${k}`)' }, 'school.neis-key') === 'info');
ok('나이스를 서버 환경 변수로 쓰면 pass', st({ 'app/api/meal/route.ts': 'fetch(`https://open.neis.go.kr/hub/x?KEY=${process.env.NEIS_API_KEY}`)' }, 'school.neis-key') === 'pass');
ok('나이스를 안 쓰면 na', st({ 'src/a.ts': 'x' }, 'school.neis-key') === 'na');

console.log('\n[법령 흔적] 학생 정보');
ok('학교폭력 표가 있으면 info', st({ 'supabase/migrations/1.sql': 'create table school_violence_cases (id int, 가해학생 text);' }, 'privacy.school-violence') === 'info');
ok('학교폭력 흔적이 없으면 na', st({ 'src/a.ts': 'x' }, 'privacy.school-violence') === 'na');
ok('세특 칸이 있으면 info', st({ 'src/Record.tsx': 'const label = "세부능력 및 특기사항";' }, 'privacy.student-record') === 'info');
ok('민감정보 칸이 있으면 info', st({ 'db/schema.sql': 'create table students (id int, counseling_notes text);' }, 'privacy.sensitive-fields') === 'info');
ok('상담 내용 칸(한글)도 info', st({ 'src/Form.tsx': '<label>상담 내용</label>' }, 'privacy.sensitive-fields') === 'info');
ok('위치 받기가 있으면 info', st({ 'src/Map.tsx': 'navigator.geolocation.getCurrentPosition(cb)' }, 'privacy.location-api') === 'info');
ok('위치 받기가 없으면 na', st({ 'src/a.ts': 'x' }, 'privacy.location-api') === 'na');
ok('예시 데이터에 휴대전화 번호가 있으면 info', st({ 'supabase/seed.sql': "insert into t values ('김철수', '010-1234-5678');" }, 'privacy.seed-data') === 'info');
ok('예시 데이터가 지어낸 값이면 pass', st({ 'supabase/seed.sql': "insert into t values ('학생1', 'none');" }, 'privacy.seed-data') === 'pass');
ok('분석 도구가 있고 처리방침에 쿠키 안내가 있으면 pass', st({ 'src/layout.tsx': 'import { Analytics } from "@vercel/analytics/react";', 'src/app/privacy/page.tsx': '<h1>개인정보 처리방침</h1><p>쿠키와 자동 수집 장치</p>' }, 'privacy.analytics-notice') === 'pass');
ok('분석 도구가 있고 처리방침에 안내가 없으면 info', st({ 'src/layout.tsx': 'gtag("config", "G-1")', 'src/app/privacy/page.tsx': '<h1>개인정보 처리방침</h1><p>이메일만 받습니다</p>' }, 'privacy.analytics-notice') === 'info');
ok('분석 도구가 없으면 na', st({ 'src/a.ts': 'x' }, 'privacy.analytics-notice') === 'na');

console.log('\n[법령 흔적] AI');
const aiServer = 'import OpenAI from "openai";\nconst client = new OpenAI();';
ok('AI 를 안 쓰면 셋 다 na', ['ai.notice', 'ai.student-data', 'ai.assessment'].every(id => st({ 'src/a.ts': 'x' }, id) === 'na'));
ok('AI 를 쓰는데 알림 문구가 없으면 info', st({ 'app/api/chat/route.ts': aiServer, 'src/Chat.tsx': '<button>보내기</button>' }, 'ai.notice') === 'info');
ok('AI 알림 문구가 화면에 있으면 pass', st({ 'app/api/chat/route.ts': aiServer, 'src/Chat.tsx': '<p>AI 가 만든 답이에요</p>' }, 'ai.notice') === 'pass');
ok('AI 를 부르는 파일에 학생 이름이 있으면 info', st({ 'app/api/r/route.ts': `${aiServer}\nconst prompt = \`\${studentName} 학생의 활동\`;` }, 'ai.student-data') === 'info');
ok('AI 파일에 학생 이름이 없으면 pass', st({ 'app/api/r/route.ts': `${aiServer}\nconst prompt = text;` }, 'ai.student-data') === 'pass');
ok('AI 로 채점하면 info', st({ 'app/api/g/route.ts': `${aiServer}\n// 루브릭으로 채점\nconst rubric = load();` }, 'ai.assessment') === 'info');
ok('AI 를 쓰지만 채점이 아니면 na', st({ 'app/api/g/route.ts': `${aiServer}\nsummarize(text)` }, 'ai.assessment') === 'na');

console.log('\n[법령 흔적] 함께 쓰는 공간 · 남의 콘텐츠 · 화면');
ok('댓글 표가 있고 신고 흔적이 없으면 info', st({ 'supabase/migrations/1.sql': 'create table comments (id int, body text);' }, 'community.report-hide') === 'info');
ok('댓글 표와 신고 표가 있으면 pass', st({ 'supabase/migrations/1.sql': 'create table comments (id int, body text, is_hidden boolean);\ncreate table reports (id int);' }, 'community.report-hide') === 'pass');
ok('게시판이 없으면 na', st({ 'src/a.ts': 'x' }, 'community.report-hide') === 'na');
ok('모르는 글꼴 파일만 있고 출처 기록이 없으면 info', st({ 'public/fonts/MyShopFont.woff2': 'x' }, 'rights.fonts-media') === 'info');
ok('모르는 글꼴이라도 CREDITS 가 있으면 pass', st({ 'public/fonts/MyShopFont.woff2': 'x', 'CREDITS.md': '| MyShopFont | 라이선스 |' }, 'rights.fonts-media') === 'pass');
ok('널리 쓰는 무료 글꼴 이름이면 pass', st({ 'public/fonts/Pretendard-Regular.woff2': 'x' }, 'rights.fonts-media') === 'pass');
ok('음원이 있고 출처 기록이 없으면 info', st({ 'public/bgm.mp3': 'x' }, 'rights.fonts-media') === 'info');
ok('글꼴·음원이 없으면 na', st({ 'src/a.ts': 'x' }, 'rights.fonts-media') === 'na');
ok('대체 글 없는 그림이 있으면 info', st({ 'src/A.tsx': 'export const A = () => <img src="/a.png" />;' }, 'a11y.basic') === 'info');
ok('대체 글이 있으면 pass', st({ 'src/A.tsx': 'export const A = () => <img src="/a.png" alt="교실 사진" />;' }, 'a11y.basic') === 'pass');
ok('화면 코드에 정답이 여럿이면 info', st({ 'src/data/quiz.ts': 'export const q = [{ answer: "1" }, { answer: "2" }, { answer: "3" }];' }, 'exam.answer-in-browser') === 'info');
ok('서버 쪽 정답은 세지 않음', st({ 'app/api/quiz/route.ts': 'const q = [{ answer: "1" }, { answer: "2" }, { answer: "3" }];' }, 'exam.answer-in-browser') === 'na');
ok('시험 폴더 안 파일은 세지 않음', st({ 'tests/a.test.ts': 'const printer = "192.168.0.2"' }, 'school.internal-network') === 'pass');

console.log('\n[법령 흔적] 보안 봇 지적 반영');
{
  const t0 = Date.now();
  st({ 'src/Bad.tsx': '<img '.repeat(200000) }, 'a11y.basic');
  ok('닫히지 않은 img 가 20만 번 반복돼도 2초 안에 끝남', Date.now() - t0 < 2000);
  const items = checkSchoolLegal(project({ 'docs/학폭_사안_홍길동_평면도.png': 'x', 'docs/대외비_홍길동.pdf': 'x', 'public/홍길동_사안/배치도.png': 'x' }));
  const ev = JSON.stringify(items.filter(i => ['school.facility-plan', 'school.confidential-doc'].includes(i.id)).map(i => i.evidence));
  ok('파일 이름이 근거인 항목은 증빙에 파일 이름을 남기지 않음', !/홍길동/.test(ev) && /파일 이름 생략/.test(ev));
  ok('화면 코드에서 나이스를 바로 부르면 info', st({ 'src/meal.ts': 'const k = cfg.key; fetch(`https://open.neis.go.kr/hub/x?KEY=${k}`)' }, 'school.neis-key') === 'info');
  ok('html lang 이 있으면 문서 언어는 문제없음', st({ 'public/index.html': '<html lang="ko"><body><img src="a.png" alt="a"></body></html>' }, 'a11y.basic') === 'pass');
}

console.log('\n[법령 흔적] 검증 봇 지적 반영');
ok('속성 안의 => 뒤 alt 도 읽음', st({ 'src/A.tsx': 'export const A = () => <img onError={() => hide()} alt="로고" src="/a.png" />;' }, 'a11y.basic') === 'pass');
ok('CSS overflow hidden 은 숨김 기능으로 보지 않음', st({ 'supabase/migrations/1.sql': 'create table comments (id int);', 'src/C.tsx': "const s = { overflow: 'hidden' }; <input type=\"hidden\" />" }, 'community.report-hide') === 'info');
ok('글꼴 이름 앞부분만 맞으면 무료 글꼴로 보지 않음', st({ 'public/fonts/InterstateCommercial.woff2': 'x' }, 'rights.fonts-media') === 'info');
ok('Inter-Bold 는 무료 글꼴 이름', st({ 'public/fonts/Inter-Bold.woff2': 'x' }, 'rights.fonts-media') === 'pass');
ok('NotoSansKR 는 무료 글꼴 이름', st({ 'public/fonts/NotoSansKR-Regular.woff2': 'x' }, 'rights.fonts-media') === 'pass');
{
  const t0 = Date.now();
  st({ 'src/Bad.tsx': '<img alt="'.repeat(50000) + '<html {'.repeat(50000) }, 'a11y.basic');
  ok('따옴표·중괄호가 닫히지 않고 반복돼도 2초 안에 끝남', Date.now() - t0 < 2000);
}

console.log('\n[법령 흔적] 두 번째 검증 지적 반영');
for (const tag of ['<img style={{width:1}} src="a" />', '<img className={cn("a",{b:c})} src="a" />', '<img onError={() => {}} src="a" />', `<img src="data:image/png;base64,${'A'.repeat(5000)}" />`]) {
  ok(`alt 없는 그림을 잡음: ${tag.slice(0, 40)}`, st({ 'src/A.tsx': `export const A = () => ${tag};` }, 'a11y.basic') === 'info');
}
ok('겹 중괄호 안의 alt 도 읽음', st({ 'src/A.tsx': 'export const A = () => <img style={{width:1}} alt="사진" src="a" />;' }, 'a11y.basic') === 'pass');
for (const [name, files] of [
  ['신고 단추', { 'src/P.tsx': '<button onClick={onReport}>신고</button>' }],
  ['/api/report', { 'src/P.tsx': 'fetch("/api/report", { method: "POST" })' }],
  ['Prisma model Report', { 'prisma/schema.prisma': 'model PostReport {\n id Int @id\n}' }],
  ['Drizzle reports', { 'src/db.ts': "export const r = pgTable('reports', {})" }],
  ['Firestore reports', { 'src/f.ts': "addDoc(collection(db, 'reports'), x)" }],
  ['hidden boolean 칸', { 'supabase/migrations/2.sql': 'alter table comments add column hidden boolean default false;' }],
]) ok(`신고·숨김으로 인정: ${name}`, st({ 'supabase/migrations/1.sql': 'create table comments (id int);', ...files }, 'community.report-hide') === 'pass');
for (const f of ['SpoqaHanSansNeo-Regular.woff2', 'GowunBatang-Bold.woff2', 'KoPubWorldDotum.ttf', 'NeoDunggeunmo.ttf', 'EastSeaDokdo.ttf', 'InterTight.woff2', 'NanumBarunGothic.woff2', 'RobotoSlab.ttf']) {
  ok(`무료 글꼴 이름: ${f}`, st({ [`public/fonts/${f}`]: 'x' }, 'rights.fonts-media') === 'pass');
}
{
  const t0 = Date.now();
  st({ 'src/Bad.tsx': '<img {'.repeat(100000) + '<img "'.repeat(100000) + '<img '.repeat(100000) }, 'a11y.basic');
  ok('닫히지 않은 중괄호·따옴표가 섞인 큰 파일도 2초 안에 끝남', Date.now() - t0 < 2000);
}

console.log('\n[법령 흔적] 전체 정적 검사와 마크');
{
  const root = project({ 'public/1층_평면도.png': 'x', 'src/printer.ts': 'const P = "192.168.0.31";', 'supabase/migrations/1.sql': 'create table comments (id int);' });
  const items = runStaticScan(root).items;
  ok('정적 검사 결과에 17개가 모두 들어감', SCHOOL_LEGAL_IDS.every(id => items.some(i => i.id === id)));
  ok('정적 검사에서 fail 로 바뀌는 항목 없음', SCHOOL_LEGAL_IDS.every(id => items.find(i => i.id === id).status !== 'fail'));
  const evaluated = evaluateMinimumSecurity({ items });
  ok('법령 흔적은 마크를 막는 항목에 들어가지 않음', !evaluated.blockingFails.some(i => SCHOOL_LEGAL_IDS.includes(i.id)));
}

console.log('\n[에듀집 적용 범위] 정규 교과 수업 물음');
{
  const base = { studentData: 'yes', curriculumContent: 'no', externalTransfer: 'yes', childDirectUse: 'no', publicPrivacyUrl: 'yes' };
  ok('예전 답 파일(regularClass 없음)도 받음', validateAnswers(base).regularClass === 'unknown');
  ok('예전 답 파일은 예전처럼 대상으로 판정', scopeAssessment(validateAnswers(base)).status === 'applicable');
  ok('정규 수업에서 학생이 안 쓰면 대상 아님', scopeAssessment(validateAnswers({ ...base, regularClass: 'no' })).status === 'out-of-scope');
  ok('대상 아님 사유에 개인정보 의무는 그대로라고 적음', /개인정보 보호법 의무는 그대로/.test(scopeAssessment(validateAnswers({ ...base, regularClass: 'no' })).reason));
  ok('정규 수업에서 쓰고 학생 정보가 있으면 대상', scopeAssessment(validateAnswers({ ...base, regularClass: 'yes' })).status === 'applicable');
  let threw = false; try { validateAnswers({ ...base, regularClass: 'maybe' }); } catch { threw = true; }
  ok('정해진 값이 아니면 거절', threw);
}

console.log('\n[dcheck legal] 물음과 설명');
ok('물음 6개 · 설명 5개', LEGAL_QUESTIONS.length === 6 && LEGAL_NOTES.length === 5);
ok('물음마다 답 갈래 둘 이상과 근거', LEGAL_QUESTIONS.every(q => q.answers.length >= 2 && q.basis && q.why));
ok('수익·요금제·겸직 이야기는 없음', !/겸직|외부강의|수익|요금제|통신판매|광고/.test(JSON.stringify([LEGAL_QUESTIONS, LEGAL_NOTES])));
ok('긴 줄표 없음', !/—/.test(JSON.stringify([LEGAL_QUESTIONS, LEGAL_NOTES])));

console.log(`\n${pass} pass, ${fail} fail`);
if (fail) process.exit(1);
