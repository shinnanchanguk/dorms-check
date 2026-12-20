// 학교 자료 · 학생 정보 · AI · 남의 콘텐츠를 다루는 법령 흔적 점검(로컬, 2026-12-20).
// 교사 앱에 흔히 섞이는 자료를 코드 · 파일 이름에서 찾아, 법이 어떤 조건을 거는지 알려 준다.
// 전부 권고(info)다. "무조건 안 된다"가 아니라 "이 조건을 갖추면 된다"를 말하려고 만든 항목이라,
// 어느 항목도 점검 마크를 막지 않는다. 근거 조문과 성격(법으로 금지 · 조건을 갖추면 가능 · 학교가 정함 ·
// 기관 규칙 · 권고)은 catalog/security.js 의 같은 id 항목에 있다.
import fs from 'node:fs';
import path from 'node:path';
import { walk } from '../../core/util.js';

const CODE_EXT = new Set(['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.vue', '.svelte', '.html', '.astro']);
const UI_EXT = new Set(['.jsx', '.tsx', '.vue', '.svelte', '.html', '.astro']);
const SQL_EXT = new Set(['.sql', '.prisma']);
const DATA_EXT = new Set(['.json', '.csv', '.tsv', '.md', '.txt', '.yaml', '.yml', '.toml', '.env.example']);
const DOC_EXT = new Set(['.pdf', '.hwp', '.hwpx', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg']);
const FONT_EXT = new Set(['.woff', '.woff2', '.ttf', '.otf']);
const MEDIA_EXT = new Set(['.mp3', '.wav', '.ogg', '.m4a', '.aac', '.flac', '.mp4', '.webm', '.mov']);
const CAD_EXT = new Set(['.dwg', '.dxf', '.ifc', '.rvt', '.skp', '.3dm']);
const MAX_BYTES = 1024 * 1024;
const TOTAL_BYTES = 64 * 1024 * 1024;
const LOCK_FILE = /(?:^|[\\/])(?:package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|composer\.lock)$/;
const TEST_PATH = /(?:^|[\\/])(?:tests?|__tests__|spec|specs|e2e|verify)[\\/]|\.(?:test|spec)\.[cm]?[jt]sx?$/i;
const SEED_PATH = /(?:^|[\\/])(?:seeds?|mocks?|fixtures?|samples?|dummy|demo-data|sample-data)(?:[\\/]|\.)|(?:^|[\\/])(?:seed|mock|sample|dummy)[\w.-]*\.(?:sql|json|csv|ts|js)$/i;

// ── 신호 ──
const FACILITY_NAME = /(?:평면도|배치도|설계도|단면도|입면도|도면|floor[-_ ]?plan|blueprint)/i;
const CCTV_PLACE = /CCTV[^\n]{0,20}(?:위치|설치\s*장소|location)|(?:위치|location)[^\n]{0,20}CCTV/i;
const PRIVATE_IP = /\b(?:10\.(?:\d{1,3}\.){2}\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b/;
const WIFI_SECRET = /(?:wi-?fi|와이파이|무선랜|ssid)[^\n]{0,40}(?:password|passwd|\bpw\b|비밀번호|비번|암호)\s*["'`]?\s*[:=]/i;
const CONFIDENTIAL_NAME = /(?:대외비|비밀(?!번호)|비공개|confidential)/i;
const CONFIDENTIAL_TEXT = /대외비|「비밀」|\[비밀\]|취급\s*주의|CONFIDENTIAL/;
const NEIS_USE = /open\.neis\.go\.kr|NEIS_[A-Z_]*KEY/;
const NEIS_LITERAL = /open\.neis\.go\.kr[^\n]*[?&]KEY=([A-Za-z0-9]{20,})|NEIS_[A-Z_]*KEY\s*[:=]\s*["'`][A-Za-z0-9]{20,}["'`]/;
const NEIS_PUBLIC = /\b(?:NEXT_PUBLIC_|VITE_|REACT_APP_|EXPO_PUBLIC_|PUBLIC_)[A-Z0-9_]*NEIS[A-Z0-9_]*\b/;
const SCHOOL_VIOLENCE = /학교\s*폭력|학폭|가해\s*학생|피해\s*학생|school_?violence|bullying_?(?:cases?|reports?|incidents?)/i;
const STUDENT_RECORD = /세부\s*능력\s*및\s*특기\s*사항|행동\s*특성\s*및\s*종합\s*의견|창의적\s*체험\s*활동\s*상황|학교\s*생활\s*기록부|건강\s*검사\s*기록|\bsaenggibu\b|\bsetuk\b/i;
const SENSITIVE_FIELD = /\b(?:disability|diagnosis|medical_\w+|health_(?:status|condition|info|note)s?|counsel(?:ing)?_(?:notes?|records?|contents?|logs?)|religion|criminal_record)\b|장애\s*(?:유형|정도|여부|등급)|진단\s*명|병력|상담\s*(?:내용|기록|일지)|복약|정신\s*건강/i;
const GEOLOCATION = /navigator\.geolocation\.(?:getCurrentPosition|watchPosition)|from\s+['"](?:expo-location|@capacitor\/geolocation|react-native-geolocation[\w-]*)['"]/;
const AI_CALL = /from\s+['"](?:openai|@anthropic-ai\/sdk|@google\/generative-ai|@google\/genai|ai|@ai-sdk\/[\w-]+)['"]|require\(\s*['"](?:openai|@anthropic-ai\/sdk|@google\/generative-ai|@google\/genai)['"]\s*\)|api\.openai\.com|api\.anthropic\.com|generativelanguage\.googleapis\.com/;
const AI_NOTICE = /AI\s*(?:가|로|를|이|와|의)?\s*(?:만든|만들|생성|답|작성|도와|동작|분석|추천|요약|피드백|대답)|인공\s*지능|생성형\s*AI|AI\s*(?:도우미|비서|튜터|챗봇|선생님|코치|친구|피드백|생성)|Powered by|AI-generated|AI generated|AI\s*안내/i;
const STUDENT_NAME = /student_?name|studentName|학생\s*(?:이름|명|성명)|learner_?name|\bpupil\b|학번/i;
const ASSESS = /채점|grading|\bgrade[_A-Z]?(?:essay|answer|submission)|rubric|루브릭|점수\s*(?:를|매기|산출|부여)|성취\s*수준|평가\s*(?:결과|등급|점수)|auto_?score|scoreAnswer/i;
const BOARD_SQL = /create\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?["`]?(?:comments?|posts?|replies|messages|chats?|chat_messages|guestbook|board_\w+|threads?)["`]?\s*\(/i;
const BOARD_CODE = /\.from\(\s*['"`](?:comments?|posts?|replies|messages|chats?|chat_messages|guestbook|threads?)['"`]\s*\)|collection\(\s*\w+\s*,\s*['"`](?:comments?|posts?|messages|chats?)['"`]/;
const REPORT_HIDE = new RegExp([
  String.raw`create\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?["\x60]?\w*reports?\b`,
  String.raw`\.from\(\s*['"\x60]\w*reports?['"\x60]`,
  String.raw`\bmodel\s+(?:Post|Comment|Message|User|Content|Abuse|Chat|Reply)?Reports?\b`,
  String.raw`(?:pgTable|sqliteTable|mysqlTable)\(\s*['"\x60]\w*reports?['"\x60]`,
  String.raw`collection\([^)\n]{0,80}['"\x60]\w*reports?['"\x60]`,
  String.raw`\/api\/[\w/-]*report`,
  String.raw`>\s*신고(?:하기)?\s*<`,
  String.raw`\b(?:on|handle)Report\w*|\breport(?:Post|Comment|Message|User|Content)\b`,
  String.raw`\breport_(?:count|reason|status|type)\b|\breported_(?:at|by)\b|\bis_reported\b`,
  String.raw`\bhidden\s+(?:boolean|bool|Boolean)\b|\bhidden\s*:\s*(?:boolean|Boolean|z\.boolean|\{\s*type\s*:\s*Boolean)`,
  String.raw`\bis_hidden\b|\bhidden_(?:at|by)\b|\bisHidden\b|\bhiddenAt\b`,
  String.raw`신고|숨김|moderat|\bis_blocked\b|\bblocked_users\b`,
].join('|'), 'i');
const ANALYTICS = /googletagmanager\.com|\bgtag\(|@vercel\/analytics|clarity\.ms|\bamplitude\b|\bmixpanel\b|posthog|react-ga4?|plausible\.io|@next\/third-parties\/google/;
const POLICY_NAME = /privacy|개인정보/i;
const POLICY_TEXT = /개인정보\s*처리\s*방침|privacy\s*policy/i;
const POLICY_AUTO = /쿠키|cookie|자동\s*수집|분석\s*도구|Google\s*Analytics|접속\s*기록|행태\s*정보/i;
const LICENSE_FILE = /(?:^|[\\/])(?:OFL|LICEN[CS]E|COPYING|CREDITS?|ATTRIBUTIONS?|NOTICE|THIRD[-_]PARTY[\w-]*|출처|라이선스|저작권)[\w.-]*$/i;
const OPEN_FONT = /^(?:pretendard|noto|nanum|spoqa|suit|ibm[-_ ]?plex|inter|roboto|gowun|gothic[-_ ]?a1|do[-_ ]?hyeon|jua|black[-_ ]?han[-_ ]?sans|gmarket|paperlogy|wanted[-_ ]?sans|galmuri|neodgm|dunggeunmo|maruburi|kopub|hahmlet|orbit|sunflower|yeon[-_ ]?sung|poor[-_ ]?story|hi[-_ ]?melody|cute[-_ ]?font|east[-_ ]?sea|stylish|gaegu|single[-_ ]?day|song[-_ ]?myung|neo[-_ ]?dunggeunmo)(?=[-_. 0-9]|$|sans|serif|mono|kr|gothic|square|myeongjo|pen|code|var|tight|display|world|batang|dokdo|barun|slab|color|emoji|han|bold|light|regular|medium|black|thin|flex|round|condensed)/i;
// 태그 하나만 본다: 다음 < 나 > 에서 멈추고 길이도 묶어, 닫히지 않은 태그가 반복된 파일에서도 선형으로 끝난다.
// 태그 끝 찾기는 정규식 대신 한 번 훑는 스캐너로 한다: 따옴표 · 중괄호(여러 겹) 안의 > 는 건너뛰고,
// 바깥에서 < 를 만나면 그 태그는 버리고 그 자리부터 다시 찾는다. 글자마다 한 번만 보므로 파일 크기에 비례해 끝난다.
function findTags(text, name, limit = 1000) {
  const out = [];
  const lower = text.toLowerCase();
  const open = '<' + name;
  let from = 0;
  while (out.length < limit) {
    const at = lower.indexOf(open, from);
    if (at < 0) break;
    const after = lower.charCodeAt(at + open.length);
    if (!(after === 32 || after === 9 || after === 10 || after === 13 || after === 47 || after === 62)) { from = at + open.length; continue; }
    let i = at + open.length, quote = 0, depth = 0, end = -1;
    for (; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (quote) { if (c === quote) quote = 0; continue; }
      if (c === 34 || c === 39 || c === 96) { quote = c; continue; }
      if (c === 123) { depth++; continue; }
      if (c === 125) { if (depth) depth--; continue; }
      if (depth) continue;
      if (c === 62) { end = i; break; }
      if (c === 60) break;
    }
    if (end >= 0) { out.push(text.slice(at, end + 1)); from = end + 1; }
    else from = Math.max(i, at + open.length);
  }
  return out;
}
const HAS_ALT = /\balt\s*=/i;
const HAS_LANG = /\blang\s*=/i;
const ANSWER_KEY = /["'`]?\b(?:answer|correctAnswer|correct_answer|answerKey|answer_key|solution)\b["'`]?\s*:\s*["'`\d[]|["'`]?정답["'`]?\s*:/;
const ANSWER_KEY_ALL = new RegExp(ANSWER_KEY.source, 'g');
const CLIENT_PATH = /(?:^|[\\/])(?:src|app|pages|components|public|static|client|lib)[\\/]/;
const SERVER_PATH = /(?:^|[\\/])(?:api|server|functions|supabase[\\/]functions|actions?)[\\/]|\.server\.[cm]?[jt]sx?$|route\.[cm]?[jt]s$/;
const PHONE = /\b01[016789]-?\d{3,4}-?\d{4}\b/;
const SCHOOL_NAME = /[가-힣]{2,10}(?:초등학교|중학교|고등학교|여자중학교|여자고등학교)/;

function readCapped(file) {
  try {
    const st = fs.lstatSync(file);
    if (!st.isFile() || st.size > MAX_BYTES) return '';
    return fs.readFileSync(file, 'utf8');
  } catch { return ''; }
}

function extOf(rel) {
  const base = path.basename(rel).toLowerCase();
  if (base.endsWith('.env.example')) return '.env.example';
  return path.extname(base);
}

function hit(list, rel, line, kind) { if (list.length < 60) list.push({ file: rel, line, kind }); }
// 파일 이름 자체가 근거인 항목(도면 · 대외비 문서)은 이름에 학생·사안 정보가 섞일 수 있어 증빙에 이름을 남기지 않는다.
// 폴더와 확장자만 남기고, 찾는 일은 고치는 프롬프트가 맡는다.
function nameHidden(rel) {
  // 폴더 이름에도 사안 정보가 섞일 수 있어 맨 위 폴더 하나만 남긴다.
  const parts = rel.split(/[\\/]/);
  const top = parts.length > 1 ? `${parts[0]}/${parts.length > 2 ? '…/' : ''}` : '';
  const ext = path.extname(rel).toLowerCase() || '(확장자 없음)';
  return `${top}(파일 이름 생략)${ext}`;
}

// 저장소를 한 번만 훑어 모든 신호를 모은다.
export function collectLegalSignals(root) {
  const files = walk(root, { maxFiles: 20000 });
  const s = {
    facility: [], network: [], confidential: [], neisUse: [], neisClient: [], neisLiteral: [], neisPublic: [],
    violence: [], record: [], sensitive: [], geo: [], aiFiles: [], aiNotice: [], aiStudent: [], aiAssess: [],
    board: [], reportHide: [], analytics: [], policyFiles: [], policyAuto: [], fonts: [], media: [], licenseFiles: [],
    uiFiles: 0, imgNoAlt: [], htmlNoLang: [], answerKeys: [], seedFiles: 0, seedHits: [],
  };
  let budget = TOTAL_BYTES;
  for (const file of files) {
    const rel = path.relative(root, file);
    if (LOCK_FILE.test(rel)) continue;
    const ext = extOf(rel);
    const base = path.basename(rel);
    const isTest = TEST_PATH.test(rel);
    const isSeed = SEED_PATH.test(rel);

    // 파일 이름만으로 보는 것
    if (CAD_EXT.has(ext)) hit(s.facility, nameHidden(rel), 0, '도면 파일');
    else if (DOC_EXT.has(ext) && FACILITY_NAME.test(base)) hit(s.facility, nameHidden(rel), 0, '도면 이름의 파일');
    if ((DOC_EXT.has(ext) || DATA_EXT.has(ext)) && CONFIDENTIAL_NAME.test(base)) hit(s.confidential, nameHidden(rel), 0, '대외비·비공개 이름의 파일');
    if (FONT_EXT.has(ext)) hit(s.fonts, rel, 0, path.basename(rel));
    if (MEDIA_EXT.has(ext)) hit(s.media, rel, 0, path.basename(rel));
    if (LICENSE_FILE.test(rel)) s.licenseFiles.push(rel);

    const isCode = CODE_EXT.has(ext);
    const isSql = SQL_EXT.has(ext);
    const isData = DATA_EXT.has(ext);
    if (!isCode && !isSql && !isData) continue;
    if (budget <= 0) continue;
    const text = readCapped(file);
    if (!text) continue;
    budget -= text.length;
    if (isSeed) s.seedFiles++;
    if (isCode && UI_EXT.has(ext) && !isTest) s.uiFiles++;
    const isPolicy = (POLICY_NAME.test(rel) && (isCode || isData)) || (UI_EXT.has(ext) && POLICY_TEXT.test(text));
    if (isPolicy) {
      s.policyFiles.push(rel);
      if (POLICY_AUTO.test(text)) s.policyAuto.push(rel);
    }
    const fileHasAi = isCode && !isTest && AI_CALL.test(text);
    if (fileHasAi) s.aiFiles.push(rel);

    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.length > 4000) continue;
      const n = i + 1;
      if (!isTest) {
        if (CCTV_PLACE.test(line)) hit(s.facility, rel, n, 'CCTV 위치');
        if (PRIVATE_IP.test(line) && !/127\.0\.0\.1|localhost/.test(line)) hit(s.network, rel, n, '학교 안 주소(사설 IP)');
        if (WIFI_SECRET.test(line)) hit(s.network, rel, n, '와이파이 비밀번호');
        if (CONFIDENTIAL_TEXT.test(line) && (isData || isSql)) hit(s.confidential, rel, n, '대외비 표시');
        if (NEIS_USE.test(line)) hit(s.neisUse, rel, n, '나이스 Open API');
        if (isCode && NEIS_USE.test(line) && CLIENT_PATH.test(rel) && !SERVER_PATH.test(rel)) hit(s.neisClient, rel, n, '화면 코드에서 나이스를 바로 부름');
        if (NEIS_LITERAL.test(line)) hit(s.neisLiteral, rel, n, '나이스 열쇠 값이 코드에');
        if (NEIS_PUBLIC.test(line)) hit(s.neisPublic, rel, n, '나이스 열쇠가 화면용 환경 변수에');
        if ((isSql || isCode) && SCHOOL_VIOLENCE.test(line)) hit(s.violence, rel, n, '학교폭력');
        if ((isSql || isCode) && STUDENT_RECORD.test(line)) hit(s.record, rel, n, '학교생활기록부·건강기록');
        if ((isSql || isCode) && SENSITIVE_FIELD.test(line)) hit(s.sensitive, rel, n, '민감정보 칸');
        if (isCode && GEOLOCATION.test(line)) hit(s.geo, rel, n, '위치 받기');
        if (isSql && BOARD_SQL.test(line)) hit(s.board, rel, n, '게시판·댓글 표');
        if (isCode && BOARD_CODE.test(line)) hit(s.board, rel, n, '게시판·댓글 읽기·쓰기');
        if ((isSql || isCode) && REPORT_HIDE.test(line)) hit(s.reportHide, rel, n, '신고·숨김');
        if (isCode && ANALYTICS.test(line)) hit(s.analytics, rel, n, '방문 분석 도구');
        if (isCode && UI_EXT.has(ext) && AI_NOTICE.test(line)) hit(s.aiNotice, rel, n, 'AI 사용 알림 문구');
        if (fileHasAi && STUDENT_NAME.test(line)) hit(s.aiStudent, rel, n, 'AI 를 부르는 파일의 학생 이름');
        if (fileHasAi && ASSESS.test(line)) hit(s.aiAssess, rel, n, 'AI 채점·평가');
        if (isCode && CLIENT_PATH.test(rel) && !SERVER_PATH.test(rel) && ANSWER_KEY.test(line)) {
          const count = (line.match(ANSWER_KEY_ALL) || []).length || 1;
          for (let k = 0; k < count; k++) hit(s.answerKeys, rel, n, '화면 코드 안의 정답');
        }
      }
      if (isSeed && (PHONE.test(line) || SCHOOL_NAME.test(line))) hit(s.seedHits, rel, n, PHONE.test(line) ? '휴대전화 번호' : '학교 이름');
    }
    if (isCode && UI_EXT.has(ext) && !isTest) {
      const noAlt = findTags(text, 'img').filter(tag => !HAS_ALT.test(tag)).length;
      if (noAlt) hit(s.imgNoAlt, rel, 0, `대체 글 없는 그림 ${noAlt}개`);
      const htmlTag = findTags(text, 'html', 1)[0];
      if (htmlTag && !HAS_LANG.test(htmlTag)) hit(s.htmlNoLang, rel, 0, '언어 표시 없는 html');
    }
  }
  return s;
}

const item = (id, status, observed, hits = []) => ({ id, status, observed, evidence: hits.length ? { hits: hits.slice(0, 40) } : (status === 'na' ? { notApplicable: true } : {}) });
const where = (hits) => `${hits.length}곳`;

export function checkSchoolLegal(root) {
  const s = collectLegalSignals(root);
  const out = [];

  out.push(s.facility.length
    ? item('school.facility-plan', 'info', `학교 도면이나 시설 위치로 보이는 자료 ${where(s.facility)}. 실제 도면은 학교 검토 없이 공개하지 말고, 길 안내가 목적이면 교실 이름만 넣은 안내도를 직접 그려 쓰기`, s.facility)
    : item('school.facility-plan', 'pass', '도면 파일·시설 위치 흔적을 찾지 못함'));

  out.push(s.network.length
    ? item('school.internal-network', 'info', `학교 안 주소(사설 IP)나 와이파이 비밀번호로 보이는 값 ${where(s.network)}. 앱과 저장소에 남기지 않기`, s.network)
    : item('school.internal-network', 'pass', '사설 IP·와이파이 비밀번호 흔적을 찾지 못함'));

  out.push(s.confidential.length
    ? item('school.confidential-doc', 'info', `대외비·비공개로 보이는 문서나 표시 ${where(s.confidential)}. 이 표시가 붙은 공문 원문은 싣지 않기`, s.confidential)
    : item('school.confidential-doc', 'pass', '대외비·비공개 표시 흔적을 찾지 못함'));

  if (!s.neisUse.length && !s.neisLiteral.length && !s.neisPublic.length) out.push(item('school.neis-key', 'na', '나이스 Open API 를 쓰는 코드를 찾지 못해 생략'));
  else if (s.neisLiteral.length || s.neisPublic.length) out.push(item('school.neis-key', 'info', `나이스 Open API 열쇠가 코드나 화면용 환경 변수에 ${where([...s.neisLiteral, ...s.neisPublic])}. 열쇠는 서버 환경 변수에만 두기`, [...s.neisLiteral, ...s.neisPublic]));
  else if (s.neisClient.length) out.push(item('school.neis-key', 'info', `화면 코드에서 나이스 Open API 를 바로 부르는 곳 ${where(s.neisClient)}. 열쇠가 브라우저로 내려가지 않게 서버 함수에서 부르기`, s.neisClient));
  else out.push(item('school.neis-key', 'pass', '나이스 Open API 열쇠 값이 코드에 보이지 않음(서버에서만 쓰는지는 직접 확인)', s.neisUse));

  out.push(s.violence.length
    ? item('privacy.school-violence', 'info', `학교폭력 관련 표·칸·낱말 ${where(s.violence)}. 사안 기록(가해·피해 학생, 신고자)을 앱에 담는다면 빼기. 예방 교육 내용이면 해당 없음`, s.violence)
    : item('privacy.school-violence', 'na', '학교폭력 사안 기록 흔적을 찾지 못해 생략'));

  out.push(s.record.length
    ? item('privacy.student-record', 'info', `학교생활기록부·건강기록 항목 이름 ${where(s.record)}. 실명이 붙은 원문을 학생·보호자 동의 없이 앱 밖(외부 AI 포함)으로 보내지 않기`, s.record)
    : item('privacy.student-record', 'na', '학교생활기록부·건강기록 항목을 찾지 못해 생략'));

  out.push(s.sensitive.length
    ? item('privacy.sensitive-fields', 'info', `건강·장애·상담처럼 민감한 정보 칸 ${where(s.sensitive)}. 꼭 필요할 때만 따로 동의를 받아 처리하기`, s.sensitive)
    : item('privacy.sensitive-fields', 'na', '민감정보 칸을 찾지 못해 생략'));

  out.push(s.geo.length
    ? item('privacy.location-api', 'info', `기기 위치를 받는 코드 ${where(s.geo)}. 위치가 꼭 필요한 기능에서만, 미리 알리고 동의를 받은 뒤 쓰기`, s.geo)
    : item('privacy.location-api', 'na', '기기 위치를 받는 코드를 찾지 못해 생략'));

  if (!s.aiFiles.length) {
    for (const id of ['ai.notice', 'ai.student-data', 'ai.assessment']) out.push(item(id, 'na', '외부 AI 를 부르는 코드를 찾지 못해 생략'));
  } else {
    const aiHits = s.aiFiles.map(f => ({ file: f, line: 0, kind: '외부 AI 호출' }));
    out.push(s.aiNotice.length
      ? item('ai.notice', 'pass', `화면에 AI 를 쓴다고 알리는 문구 ${where(s.aiNotice)}(AI 를 쓰는 모든 화면에 보이는지는 직접 확인)`, s.aiNotice)
      : item('ai.notice', 'info', `외부 AI 를 부르는 파일 ${s.aiFiles.length}개가 있는데 화면에서 AI 사용을 알리는 문구를 찾지 못함`, aiHits));
    out.push(s.aiStudent.length
      ? item('ai.student-data', 'info', `AI 를 부르는 파일에 학생 이름 칸 ${where(s.aiStudent)}. 보내기 전에 이름을 빼고, 입력을 학습에 쓰지 않는 요금제로`, s.aiStudent)
      : item('ai.student-data', 'pass', 'AI 를 부르는 파일에서 학생 이름 칸을 찾지 못함(보내는 글에 이름이 섞이지 않는지는 직접 확인)', aiHits));
    out.push(s.aiAssess.length
      ? item('ai.assessment', 'info', `AI 로 채점·평가하는 흔적 ${where(s.aiAssess)}. 점수는 교사가 확정하고 AI 결과는 참고로만`, s.aiAssess)
      : item('ai.assessment', 'na', 'AI 로 학생을 채점·평가하는 흔적을 찾지 못해 생략'));
  }

  if (!s.board.length) out.push(item('community.report-hide', 'na', '게시판·댓글·채팅 기능을 찾지 못해 생략'));
  else out.push(s.reportHide.length
    ? item('community.report-hide', 'pass', `게시판·댓글 ${where(s.board)}에 신고·숨김 흔적 ${where(s.reportHide)}(실제로 동작하는지는 직접 확인)`, s.reportHide)
    : item('community.report-hide', 'info', `게시판·댓글·채팅 ${where(s.board)}이 있는데 신고·숨김 기능 흔적을 찾지 못함`, s.board));

  if (!s.analytics.length) out.push(item('privacy.analytics-notice', 'na', '방문 분석 도구를 찾지 못해 생략'));
  else if (!s.policyFiles.length) out.push(item('privacy.analytics-notice', 'info', `방문 분석 도구 ${where(s.analytics)}이 있는데 저장소에서 개인정보처리방침을 찾지 못함`, s.analytics));
  else out.push(s.policyAuto.length
    ? item('privacy.analytics-notice', 'pass', '개인정보처리방침에 자동 수집 장치(쿠키·분석 도구) 안내가 있음', s.policyAuto.map(f => ({ file: f, line: 0, kind: '처리방침' })))
    : item('privacy.analytics-notice', 'info', `방문 분석 도구 ${where(s.analytics)}이 있는데 개인정보처리방침에 자동 수집 장치와 거부 방법 안내가 없음`, s.analytics));

  if (!s.fonts.length && !s.media.length) out.push(item('rights.fonts-media', 'na', '앱에 직접 넣은 글꼴·음원·영상 파일이 없어 생략'));
  else {
    const hasLicense = s.licenseFiles.some(f => !/^LICEN[CS]E(?:\.\w+)?$/i.test(f)) || s.licenseFiles.length > 1;
    const unknownFonts = s.fonts.filter(h => !OPEN_FONT.test(h.kind));
    const loose = [...unknownFonts, ...s.media];
    if (!loose.length) out.push(item('rights.fonts-media', 'pass', `넣은 글꼴 ${s.fonts.length}개가 모두 널리 쓰는 무료 글꼴 이름(웹에 올려도 되는 조건인지는 각 글꼴 라이선스로 확인)`, s.fonts));
    else if (hasLicense) out.push(item('rights.fonts-media', 'pass', `글꼴·음원·영상 ${where(loose)}과 출처·라이선스 기록 파일이 함께 있음(파일마다 적혀 있는지는 직접 확인)`, loose));
    else out.push(item('rights.fonts-media', 'info', `앱에 직접 넣은 글꼴·음원·영상 ${where(loose)}의 출처·라이선스 기록을 찾지 못함`, loose));
  }

  if (!s.uiFiles) out.push(item('a11y.basic', 'na', '화면 파일을 찾지 못해 생략'));
  else {
    const issues = [...s.imgNoAlt, ...s.htmlNoLang];
    out.push(issues.length
      ? item('a11y.basic', 'info', `대체 글 없는 그림이나 언어 표시 없는 문서 ${where(issues)}`, issues)
      : item('a11y.basic', 'pass', '그림 대체 글·문서 언어 표시에서 빠진 곳을 찾지 못함(키보드 조작·글자 대비는 직접 확인)'));
  }

  out.push(s.answerKeys.length >= 3
    ? item('exam.answer-in-browser', 'info', `화면 코드에 정답 칸 ${where(s.answerKeys)}. 연습·퀴즈면 괜찮고, 성적에 들어가는 시험이면 정답을 서버에서만 확인하기`, s.answerKeys)
    : item('exam.answer-in-browser', 'na', '화면 코드에 정답 목록이 거의 없어 생략'));

  if (!s.seedFiles) out.push(item('privacy.seed-data', 'na', '예시·시험용 데이터 파일이 없어 생략'));
  else out.push(s.seedHits.length
    ? item('privacy.seed-data', 'info', `예시·시험용 데이터에 휴대전화 번호나 실제 학교 이름 ${where(s.seedHits)}. 실제 학생·학교 정보 대신 만든 값 쓰기`, s.seedHits)
    : item('privacy.seed-data', 'pass', '예시·시험용 데이터에서 휴대전화 번호·학교 이름을 찾지 못함'));

  return out;
}

export const SCHOOL_LEGAL_IDS = [
  'school.facility-plan', 'school.internal-network', 'school.confidential-doc', 'school.neis-key',
  'privacy.school-violence', 'privacy.student-record', 'privacy.sensitive-fields', 'privacy.location-api',
  'ai.notice', 'ai.student-data', 'ai.assessment', 'community.report-hide', 'privacy.analytics-notice',
  'rights.fonts-media', 'a11y.basic', 'exam.answer-in-browser', 'privacy.seed-data',
];
