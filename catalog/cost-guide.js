// 사용량 길잡이 카탈로그 (SSOT). 바이브코딩 앱에서 실제로 요금 · 멈춤 · 한도 초과를 만드는 일들을
// 앱 상황(규모 · AI · 로그인 · 저장소 · 배포처)과 코드 흔적에 따라 점수를 매겨 중요도순으로 보여 준다.
// 항목마다 "그대로 따라 하면 끝나는" 단계(열 주소 · 누를 단추 · 넣을 값)를 둔다. 에듀집 등록 길잡이와 같은 결.
//
// 바깥 화면의 단추 이름은 바뀐다. checked 날짜가 오래됐거나 화면이 다르면 docs 의 공식 문서를 함께 연다.
// open 에 적는 주소는 dcheck cost open 이 브라우저로 여는 유일한 주소다(아래 목록 밖 주소는 열지 않는다).
//
// score(ctx): 0 이면 이 앱과 상관없음. 클수록 먼저. ctx = { scale, ai, aiVendors, login, emailSignup, store, hosts,
//   realtime, uploads, event, findings(무늬 id → 걸린 수), publicSecretAi }
//   scale: 'personal' | 'class' | 'grade' | 'school' | 'public' | ''(모름)

const CHECKED = '2026-12-02';

// 돈을 쓰기 전 세 단계(형 지시 2026-12-02). 모든 항목 안내와 AI 프롬프트가 이 순서를 따른다.
// 유료 요금제를 먼저 권하지 않는다. 설계를 고쳐 보고, 무료 플랫폼을 찾아보고, 그래도 안 될 때만 불가피하다고 알린다.
export const GUIDE_LADDER = [
  { step: 1, key: 'design', name: '설계로 줄이기', say: '코드 · 설계를 고쳐 덜 쓰게 만들어요. 대부분 여기서 끝나요.' },
  { step: 2, key: 'free', name: '무료로 다른 길', say: '그래도 넘치면 같은 일을 무료로 하는 플랫폼 · 방법을 찾아요.' },
  { step: 3, key: 'paid', name: '요금제는 마지막', say: '1 · 2 를 해 봤는데도 안 될 때만, 왜 불가피한지와 한 달 한도를 함께 알려요.' },
];
const big = s => ['grade', 'school', 'public'].includes(s);
const huge = s => ['school', 'public'].includes(s);

export const GUIDE_QUESTIONS = [
  { key: 'scale', ask: '가장 붐빌 때 몇 명이 함께 쓰나요?', choices: { personal: '나 혼자 · 몇 명', class: '한 반(30명 안팎)', grade: '한 학년(수백 명)', school: '전교생이 한꺼번에(행사 · 축제)', public: '누구나(인터넷 공개)' } },
  { key: 'ai', ask: '앱이 AI(챗GPT · 클로드 · 제미나이 등)를 부르나요? 누구의 열쇠(API 키)로 부르나요?', choices: { no: 'AI 를 안 씀', teacher: '내 열쇠로(내가 요금을 냄)', user: '쓰는 사람이 자기 열쇠를 넣음' } },
  { key: 'login', ask: '가입 · 로그인은 어떻게 하나요?', choices: { none: '로그인 없음', email: '이메일 가입 · 인증 메일', social: '구글 · 도름스 같은 로그인', code: '선생님이 나눠 준 코드' } },
  { key: 'event', ask: '행사 · 수업처럼 정해진 날에 몰려서 쓰고, 그 사이에는 오래 안 쓰나요?', choices: { yes: '그래요(학기 · 행사 때만)', no: '늘 꾸준히 써요' } },
];

export const GUIDE_ITEMS = [
  {
    id: 'guide.ai-key-exposed', title: 'AI 열쇠가 브라우저 코드에 들어 있어요',
    why: '브라우저에 실린 열쇠는 누구나 꺼내 쓸 수 있어요. 남이 내 열쇠로 AI 를 부르면 그 요금이 모두 선생님께 청구돼요. 바이브코딩에서 가장 비싼 사고예요.',
    score: c => (c.publicSecretAi ? 100 : 0),
    steps: [
      { say: '먼저 그 열쇠를 지우고 새로 만들어요. 지운 열쇠는 바로 못 써요.' },
      { open: 'https://platform.openai.com/api-keys', label: 'OpenAI 열쇠 화면', button: '그 열쇠 줄 오른쪽 휴지통(삭제) 단추 → 새 열쇠는 Create new secret key', vendor: 'openai' },
      { open: 'https://platform.claude.com/settings/keys', label: 'Claude 열쇠 화면', button: '그 열쇠 줄의 메뉴(점 세 개) → 삭제, 새 열쇠는 Create Key', vendor: 'anthropic' },
      { open: 'https://aistudio.google.com/app/apikey', label: 'Google AI Studio 열쇠 화면', button: '그 열쇠를 지우고 Create API key 로 새로 만들기', vendor: 'gemini' },
      { say: '새 열쇠는 서버 환경 변수에만 넣어요(Vercel 이면 프로젝트 Settings > Environment Variables). 이름이 NEXT_PUBLIC_ · VITE_ 로 시작하면 안 돼요. AI 호출은 서버 함수에서 하도록 AI 에게 고쳐 달라고 해요.' },
    ],
  },
  {
    id: 'guide.ai-spend', title: 'AI 요금 한도와 한 사람당 하루 호출 수',
    why: 'AI 는 부를 때마다 돈이 나가요. 학생 30명이 버튼을 연타하거나 같은 글을 반복해 보내면 하루 만에 한 달 요금이 나갈 수 있어요. 회사 화면에서 한 달 한도를 정하고, 앱 안에서 한 사람당 하루 호출 수를 정해요.',
    score: c => (c.ai === 'teacher' ? (huge(c.scale) ? 95 : big(c.scale) ? 90 : 80) : c.ai === 'user' ? 35 : c.aiVendors.length ? 70 : 0),
    free: ['Gemini API 는 무료 등급이 있어요(하루 요청 수 한도, 넘으면 다음 날 다시 돼요). 학생 정보가 들어가지 않는 기능(예: 교사가 쓰는 수업 자료 초안)이면 먼저 이걸로 해 봐요. 무료 등급은 입력을 서비스 개선에 쓸 수 있다고 약관에 적혀 있어서, 학생 이름·글·성적이 들어가는 기능에는 입력을 학습에 쓰지 않는 유료 등급을 써요.', '쓰는 사람이 자기 열쇠를 넣게 하거나, 자주 나오는 질문의 답을 미리 만들어 두면 AI 를 덜 불러요.'],
    paid: '반 전체가 매일 쓰는 AI 기능이라 무료 한도로는 수업이 끊길 때만 유료를 써요. 그때도 한 달 한도를 먼저 정하고, 학교 예산이면 결재부터 받아요.',
    steps: [
      { open: 'https://platform.openai.com/settings/organization/limits', label: 'OpenAI 한도 화면', button: 'Spend 칸의 Edit spend limit → 한 달 금액(Monthly spend limit) 넣기 → Enforce a hard limit 을 켜고 Save. 이걸 켜지 않으면 알림만 오고 호출은 계속돼요', vendor: 'openai' },
      { open: 'https://platform.claude.com/settings/spend-limits', label: 'Claude 지출 한도 화면', button: 'Monthly spend limit 옆 Adjust limit(또는 Set limit)을 눌러 한 달 금액 정하기', vendor: 'anthropic' },
      { open: 'https://aistudio.google.com/', label: 'Google AI Studio 화면', button: '왼쪽 Dashboard > Usage and Limits 에서 사용량 확인, 프로젝트 지출 한도(spend cap) 정하기', vendor: 'gemini' },
      { say: '앱에는 한 사람이 하루에 부를 수 있는 횟수(예: 20번)를 두고, 같은 질문은 저장해 두었다가 다시 쓰게 AI 에게 부탁해요. 버튼은 누른 뒤 답이 올 때까지 다시 못 누르게 해요.' },
      { say: '횟수는 화면이 아니라 서버에서 세요. 거의 동시에 온 요청 두 개가 한도를 함께 통과해 두 번 불린 적이 있어서, 세는 것과 부르는 것을 한 묶음으로 처리하게 AI 에게 부탁해요.' },
    ],
    docs: 'https://developers.openai.com/api/docs/guides/spend-limits',
  },
  {
    id: 'guide.downloads', title: '큰 내려받기 파일은 구글 드라이브 링크로',
    why: '학교에서 만드는 보통 규모 앱에서 요금이 가장 많이 나오는 원인이에요. 앱에 넣어 둔 PDF · 한글 · 영상은 누가 받을 때마다 그 크기만큼 전송량이 나가요.',
    score: c => (c.findings['cost.big-download'] ? (big(c.scale) ? 90 : 82) : c.uploads ? 40 : 0),
    free: ['영상은 유튜브(일부 공개), 문서는 구글 드라이브가 가장 쉬워요.', '앱 전체가 화면 파일(정적 사이트)이면 Cloudflare Pages(정적 파일 전송량 제한 없음, 빌드 한 달 500번) · GitHub Pages(한 달 100GB 권장 한도)로 옮겨도 돼요.'],
    paid: '파일을 옮길 수 없는 앱(로그인한 사람만 받아야 하는 큰 파일 등)이고 무료 한도를 실제로 넘을 때만 저장소 요금제를 생각해요.',
    steps: [
      { open: 'https://drive.google.com/', label: '구글 드라이브 화면', button: '왼쪽 위 + 새로 만들기 → 파일 업로드' },
      { say: '올린 파일에서 오른쪽 클릭 → 공유 → 일반 액세스를 "링크가 있는 모든 사용자"로 → 링크 복사. 학생 개인정보가 든 파일이면 이렇게 공개하지 말고 학교 계정 안에서만 나눠요.' },
      { say: 'AI 에게 "앱 안의 그 파일을 지우고 이 드라이브 링크로 바꿔줘"라고 부탁해요. 영상은 유튜브(일부 공개)에 올려 링크하는 것도 좋아요.' },
    ],
  },
  {
    id: 'guide.images', title: '사진은 화질 저하 없이 줄이기',
    why: '원본 사진은 수 MB 예요. 화면에는 작게 보여도 원본을 그대로 보내면 전송량이 수십 배로 새요.',
    score: c => (c.findings['cost.big-image'] ? (big(c.scale) ? 75 : 65) : 0),
    steps: [
      { say: 'AI 에게 "public 폴더의 큰 PNG 를 oxipng 로 무손실 압축하고, 사진은 무손실 WebP 로 바꿔줘. 원본은 백업해 둬"라고 부탁해요.' },
      { open: 'https://squoosh.app/', label: '브라우저에서 바로 줄이는 스퀴시 화면', button: '사진을 끌어다 놓고 오른쪽에서 WebP · Lossless 고르기 → 아래 내려받기' },
      { say: '화면에는 표시 크기로 줄인 그림을 쓰고, 원본은 확대할 때만 받게 해요(next/image 를 쓰면 대부분 저절로 돼요).' },
    ],
  },
  {
    id: 'guide.email-limit', title: '가입 인증 메일이 시간당 2통에서 막혀요',
    why: 'Supabase 기본 메일은 프로젝트 전체에서 시간당 2통만 보내요(그것도 팀원 주소에만). 한 반이 한꺼번에 이메일로 가입하면 대부분 인증 메일을 못 받아요.',
    score: c => (c.store === 'supabase' && (c.login === 'email' || c.emailSignup) ? (big(c.scale) || c.scale === 'class' ? 88 : 60) : 0),
    free: ['구글 로그인 · 선생님 코드 로그인은 메일이 필요 없어요.', 'Resend 무료(하루 100통 · 한 달 3,000통), Brevo 무료(하루 300통)를 Supabase 메일 설정에 연결하면 돼요.'],
    paid: '매일 하루 300통 넘게 가입 · 알림 메일이 나가야 할 때만 유료 메일 요금제를 써요.',
    steps: [
      { say: '가장 쉬운 길은 이메일 가입 대신 구글 로그인이나 선생님이 나눠 주는 코드로 바꾸는 거예요. 이메일이 꼭 필요하면 아래처럼 메일 서비스를 연결해요.' },
      { open: 'https://supabase.com/dashboard/project/_/auth/smtp', label: 'Supabase 메일 설정 화면', button: 'Enable Custom SMTP 켜기 → 메일 서비스(Resend · Brevo 등)에서 받은 서버 주소 · 포트 · 아이디 · 비밀번호 넣기 → Save' },
      { open: 'https://supabase.com/dashboard/project/_/auth/rate-limits', label: 'Supabase 요청 한도 화면', button: '메일 보내기 한도(처음 시간당 30통)를 가입 인원에 맞게 올리고 Save' },
    ],
    docs: 'https://supabase.com/docs/guides/auth/rate-limits',
  },
  {
    id: 'guide.concurrency', title: '한꺼번에 몰리는 날을 버티기',
    why: '축제 부스 운영처럼 몇 분 사이에 수백 명이 저장하면, 구글 시트(분당 300회) · 서버 파일 저장은 한도에 걸리거나 서로 덮어써요. DB 와 요청 한도를 행사 규모에 맞춰야 해요.',
    // 저장하는 곳도 로그인도 없는 앱(자료를 보여 주기만 하는 앱)은 동시에 저장할 일이 없어 띄우지 않는다.
    score: c => { const sheet = c.store === 'sheets' || c.findings['cost.sheet-db']; if (!sheet && !c.store && !c.realtime && !c.uploads && !c.emailSignup && (!c.login || c.login === 'none')) return 0; return huge(c.scale) ? (sheet ? 95 : 85) : c.scale === 'grade' ? (sheet ? 75 : 45) : sheet ? 30 : 0; },
    free: ['Supabase 무료 프로젝트로도 한 학교 행사는 대개 버텨요. 요청 한도를 행사 날만 올리고, 화면을 열 때 부르는 횟수를 줄이는 게 먼저예요.'],
    paid: '고쳐 본 뒤에도 무료 한도(DB 500MB · 실시간 동시 200명)를 행사 때 실제로 넘을 때만, 그 달만 Pro 로 올렸다가 내려요.',
    steps: [
      { say: '구글 시트 · 파일에 저장하고 있으면 AI 에게 "저장을 Supabase 로 옮겨줘. 표마다 RLS 도 같이"라고 부탁해요.' },
      { open: 'https://supabase.com/dashboard/new', label: 'Supabase 새 프로젝트 화면', button: '이름 넣기 → Region 은 Northeast Asia (Seoul) → Create new project' },
      { open: 'https://supabase.com/dashboard/project/_/auth/rate-limits', label: 'Supabase 요청 한도 화면', button: '가입 · 로그인 · 익명 로그인 한도를 행사 인원보다 넉넉하게 올리고 Save(행사가 끝나면 되돌려요)' },
      { say: '행사 전날 친구 선생님 몇 분과 동시에 저장해 보는 연습을 해요. 화면을 열 때 부르는 횟수를 줄이고, 부스 목록처럼 누구에게나 같은 답은 몇 초라도 보관하게 AI 에게 부탁해요.' },
    ],
  },
  {
    id: 'guide.realtime', title: '실시간 연결은 무료에서 동시에 200개',
    why: 'Supabase 실시간(Realtime)은 무료 요금제에서 동시에 200명까지 붙어요. 넘으면 새로 들어오는 사람은 연결이 안 돼요.',
    score: c => (c.realtime ? (huge(c.scale) ? 80 : c.scale === 'grade' ? 60 : 25) : 0),
    free: ['꼭 필요한 화면만 실시간으로 두면 대부분 200명 안에 들어요.'],
    paid: '고친 뒤에도 실시간 화면에 동시에 200명 넘게 붙어야 할 때만 유료(동시 500명)를 생각해요.',
    steps: [
      { say: '정말 실시간이 필요한 화면(점수판 등)만 실시간으로 두고, 나머지는 들어올 때 · 새로고침할 때 불러오게 AI 에게 부탁해요. 화면을 떠나면 연결을 끊게 해요.' },
      { open: 'https://supabase.com/docs/guides/realtime/limits', label: 'Supabase 실시간 한도 표', button: '내 요금제 줄의 동시 연결 수 확인' },
    ],
  },
  {
    id: 'guide.pause', title: '일주일 안 쓰면 Supabase 무료 프로젝트가 멈춰요',
    why: '무료 프로젝트는 일주일 동안 쓰는 사람이 없으면 멈춰요. 학기 · 행사 때만 쓰는 앱은 그날 아침에 열리지 않을 수 있어요(멈추기 일주일 전에 메일이 와요).',
    score: c => (c.store === 'supabase' ? (c.event === 'yes' ? 78 : 30) : 0),
    free: ['행사 전날 프로젝트를 열어 켜 두면 돼요. 멈춰도 데이터는 그대로이고 Resume project 로 다시 켜져요.'],
    paid: '늘 켜져 있어야 하는데 며칠씩 아무도 안 쓰는 날이 잦은 앱만 유료를 생각해요(유료는 멈추지 않아요).',
    steps: [
      { open: 'https://supabase.com/dashboard/projects', label: 'Supabase 프로젝트 목록 화면', button: '멈춘(Paused) 프로젝트를 눌러 Resume project → 확인' },
      { say: '행사 하루 전에 이 화면에서 프로젝트가 켜져 있는지 확인해요. 멈춘 뒤 1년까지는 이 화면에서 되살릴 수 있어요.' },
    ],
    docs: 'https://supabase.com/docs/guides/platform/free-project-pausing',
  },
  {
    id: 'guide.load-all', title: '필요한 것만 먼저 불러오기',
    why: '처음부터 표 전체를 불러오면 보이는 건 몇 줄인데 매번 전체만큼 전송량과 DB 일이 나가요. 사람이 늘수록 그대로 곱해져요.',
    score: c => (c.findings['cost.load-all'] ? (big(c.scale) ? 72 : 55) : 0),
    steps: [
      { say: 'AI 에게 "COST.md 의 \'처음부터 전부 불러오기\'에 걸린 곳을 첫 화면에 보이는 만큼만(.range · .limit) 불러오고 나머지는 더 보기로 바꿔줘. 목록은 필요한 칸만 select 해줘"라고 부탁해요.' },
    ],
  },
  {
    id: 'guide.effect-loop', title: '화면이 그릴 때마다 서버를 부르는 코드',
    why: 'React 의 useEffect 에 두 번째 값([])이 빠지면 화면이 다시 그려질 때마다 서버를 불러요. 데이터를 받으면 다시 그려지니 끝없이 불러요. 한 사람이 열어 두기만 해도 요청이 쏟아져요.',
    score: c => (c.findings['cost.effect-loop'] ? 85 : 0),
    steps: [
      { say: 'AI 에게 "COST.md 의 \'그릴 때마다 서버 부르기\'에 걸린 useEffect 에 알맞은 의존 배열을 넣어 한 번만 부르게 고쳐줘"라고 부탁해요. 고친 뒤 브라우저 개발자 도구 Network 탭에서 요청이 한 번만 나가는지 봐요.' },
    ],
  },
  {
    id: 'guide.polling', title: '몇 초마다 묻기 · 매분 예약 작업 줄이기',
    why: '탭을 가려도 몇 초마다 서버에 묻거나, 할 일이 없어도 매분 도는 작업은 보는 사람이 없어도 요청을 만들어요.',
    score: c => { const n = (c.findings['cost.poll-no-stop'] || 0) + (c.findings['cost.poll-hidden'] || 0) + (c.findings['cost.poll-fast'] || 0) + (c.findings['cost.cron-frequent'] || 0); return n ? (big(c.scale) ? 70 : 50) : 0; },
    steps: [
      { say: 'AI 에게 "COST.md 의 주기 조회는 탭이 가려지면 멈추고 10초 이상 간격으로, 예약 작업은 하루 몇 번으로 줄이고 할 일이 없으면 바로 끝나게 해줘"라고 부탁해요.' },
      { say: '예약 작업은 등록했다고 도는 게 아니에요. 한 달에 한 번 배포하는 곳의 실행 기록에서 실제로 성공하는지 봐요. 확인 값이 빠져 다섯 개가 전부 거절당하는데 아무도 몰랐던 적이 있어요.' },
    ],
  },
  {
    id: 'guide.cache', title: '누구에게나 같은 답은 보관해 두기',
    why: '로그인과 상관없는 답(목록 · 공지)을 요청마다 새로 만들면 사람 수만큼 서버가 일해요. 몇 초만 보관해도 30명이 한 번처럼 돼요.',
    score: c => (c.findings['cost.no-cache'] || c.findings['cost.link-prefetch'] || c.findings['cost.proxy-body'] ? (big(c.scale) ? 60 : 35) : 0),
    steps: [
      { say: 'AI 에게 "COST.md 의 \'같은 답을 매번 새로\'에 걸린 경로에 Cache-Control: public, s-maxage=60, stale-while-revalidate=300 을 넣고, 목록 링크는 prefetch={false} 로, 큰 파일은 직접 받는 주소로 바꿔줘"라고 부탁해요.' },
    ],
  },
  {
    id: 'guide.vercel', title: 'Vercel 무료 한도와 비용 관리',
    why: 'Vercel 무료(Hobby)는 한도를 넘으면 그 기능이 멈추고 대개 30일을 기다려야 해요. 행사 당일에 멈추면 곤란해요. 무료는 영리 목적으로 쓰지 않는 개인용이에요. 유료(Pro)라면 예산과 멈춤 설정을 켜요.',
    score: c => (c.hosts.includes('vercel') ? (huge(c.scale) ? 70 : big(c.scale) ? 55 : 30) : 0),
    free: ['화면 파일만 있는 앱이면 Cloudflare Pages(정적 전송량 제한 없음) · GitHub Pages · Netlify 무료로 옮길 수 있어요.', '큰 파일 · 주기 조회 · 같은 답 보관부터 고치면 대개 무료 안에 들어와요.'],
    paid: '위를 고친 뒤에도 무료 한도를 넘거나, 수익을 내는(영리) 앱일 때만 Pro(한 달 20달러)를 써요. 그때는 Settings → Billing → Spend Management → Add Budget 으로 한 달 예산을 적고, 넘으면 멈추게 Pause production deployments 를 켜요. 예산만 적으면 돈은 계속 나가요.',
    steps: [
      { open: 'https://vercel.com/dashboard', label: 'Vercel 대시보드 화면', button: '팀을 고르고 위쪽 Usage 탭에서 이번 달 사용량 보기' },
    ],
    docs: 'https://vercel.com/docs/spend-management',
  },
  {
    id: 'guide.supabase-cap', title: 'Supabase 비용 한도 확인',
    why: '유료(Pro)는 비용 한도(Spend Cap)가 켜져 있어야 초과 요금이 막혀요. 서버 크기(Compute) 요금은 한도가 막지 않아서, 프로젝트를 여러 개 켜 두면 그만큼 나가요.',
    score: c => (c.store === 'supabase' || c.hosts.includes('supabase') ? (big(c.scale) ? 50 : 28) : 0),
    steps: [
      { open: 'https://supabase.com/dashboard/org/_/billing', label: 'Supabase 결제 화면', button: 'Cost Control 칸에서 Spend Cap 이 켜져 있는지 보기' },
      { open: 'https://supabase.com/dashboard/org/_/usage', label: 'Supabase 사용량 화면', button: '전송량(Egress) · 저장 용량이 무료 한도(5GB · 1GB) 안인지 보기' },
      { say: '화면이 갑자기 비고 데이터가 다 사라진 것처럼 보이면, 지워진 게 아니라 무료 한도를 넘어 잠깐 막힌 것일 수 있어요(응답 번호 402). 코드를 고치기 전에 위 사용량 화면부터 봐요. 데이터는 그대로이고 다음 결제 주기에 풀려요.' },
    ],
    docs: 'https://supabase.com/docs/guides/platform/cost-control',
  },
  {
    id: 'guide.cloudflare', title: 'Cloudflare 무료 하루 10만 요청',
    why: '무료 Workers 는 하루 10만 요청이 넘으면 그날은 오류가 나요(돈은 안 나가요). 유료라면 지출 한도 · 예산 알림을 켜요.',
    score: c => (c.hosts.includes('cloudflare') ? (big(c.scale) ? 50 : 25) : 0),
    steps: [
      { open: 'https://dash.cloudflare.com/?to=/:account/billing', label: 'Cloudflare 결제 화면', button: 'Spend Management 에서 Workers 한도나 예산 알림 정하기' },
    ],
    docs: 'https://developers.cloudflare.com/billing/manage/spend-management/',
  },
  {
    id: 'guide.netlify', title: 'Netlify 남은 크레딧 확인',
    why: '무료는 매달 정해진 크레딧 안에서만 돌아요. 다 쓰면 다음 달까지 멈춰요.',
    score: c => (c.hosts.includes('netlify') ? (big(c.scale) ? 50 : 25) : 0),
    steps: [
      { open: 'https://app.netlify.com/', label: 'Netlify 화면', button: '팀의 Usage & billing 에서 남은 크레딧 보기' },
    ],
  },
  {
    id: 'guide.bots', title: '사람이 아닌 방문(크롤러 · 봇)',
    why: '인터넷에 공개된 앱은 검색 · AI 수집 봇이 자주 들러요. 큰 파일이나 무거운 화면이 있으면 봇 방문만으로 전송량이 늘어요.',
    score: c => (c.scale === 'public' ? 40 : 0),
    steps: [
      { say: 'AI 에게 "public/robots.txt 에 AI 수집 봇(GPTBot · CCBot 등)을 막는 줄을 넣고, 무거운 화면 · 파일 경로도 막아줘"라고 부탁해요. Vercel 을 쓰면 프로젝트의 Firewall 화면에서 봇 차단 설정도 확인해요.' },
    ],
  },
  // ── 아래는 운영 기록(도름스 · 쫑알 · 살핌 · 도름슬라이드 · 모란)의 시행착오에서 온 항목(0.7.0) ──
  {
    id: 'guide.cache-personal', title: '사람마다 다른 답이 모두에게 보관될 수 있어요',
    why: '로그인한 사람에 따라 달라지는 답에 보관(s-maxage)이 붙어 있어요. 먼저 온 사람의 답이 남아 다음 사람에게 그대로 나가면 요금 문제가 아니라 개인정보 사고예요. 같은 답 보관을 넣을 때 가장 조심할 자리예요.',
    score: c => (c.findings['cost.cache-personal'] ? 92 : 0),
    steps: [
      { say: 'AI 에게 "COST.md 의 \'사람마다 다른 답을 모두에게 보관\'에 걸린 경로를 Cache-Control: private, no-store 로 바꾸고, 누구에게나 같은 부분만 다른 경로로 나눠서 보관해줘"라고 부탁해요.' },
      { say: '고친 뒤 서로 다른 계정 두 개(또는 로그인한 창과 안 한 창)로 같은 주소를 차례로 열어, 남의 내용이 보이지 않는지 확인해요.' },
    ],
    docs: 'https://vercel.com/docs/caching/cdn-cache',
  },
  {
    id: 'guide.row-cap', title: '명단 · 댓글이 1,000줄에서 조용히 잘려요',
    why: 'Supabase 는 기본 설정에서 한 번에 1,000줄까지만 돌려줘요. 오류가 나지 않아서, 전교생 명단이나 통계가 모자란 줄 모르고 쓰게 돼요. 회원 2,304명 가운데 1,000명만 내려받아진 적이 있어요.',
    score: c => (c.findings['cost.row-cap'] ? (big(c.scale) ? 86 : 58) : 0),
    steps: [
      { say: 'AI 에게 "COST.md 의 \'1,000줄에서 조용히 잘리는 목록\'에 걸린 조회를 1,000줄씩 쪽을 나눠 끝까지 읽게 바꾸고, 첫 쪽에서 받은 전체 개수와 맞지 않으면 오류를 내게 해줘. 정렬에는 id 도 함께 넣어줘"라고 부탁해요.' },
      { say: '고친 뒤 실제 줄 수(예: 학생 수)와 화면 · 내려받은 파일의 줄 수가 같은지 한 번 세어 봐요.' },
    ],
  },
  {
    id: 'guide.school-net', title: '학교는 인터넷 주소 하나를 함께 써요',
    why: '학교 컴퓨터와 와이파이는 바깥에서 보면 주소(IP) 하나예요. 주소 하나당 횟수를 세는 한도는 한 반의 요청을 모두 합쳐 세서, 집에서는 잘 되던 앱이 교실에서만 막혀요. Supabase 가입 · 메일 링크 요청은 주소 하나당 5분에 30번, 익명 로그인은 한 시간에 30번이 기본값이에요.',
    score: c => (c.findings['cost.shared-ip-api'] ? 84 : c.store === 'supabase' && c.login !== 'none' && ['class', 'grade', 'school'].includes(c.scale) ? 62 : ['class', 'grade', 'school'].includes(c.scale) ? 30 : 0),
    steps: [
      { open: 'https://supabase.com/dashboard/project/_/auth/rate-limits', label: 'Supabase 요청 한도 화면', button: '가입 · 로그인(sign-ups and sign-ins)과 익명 로그인(anonymous users) 한도를 한 반 인원의 두세 배로 올리고 Save' },
      { say: '이 한도는 프로젝트 전체에 걸려서, 올리면 비밀번호를 마구 넣어 보는 시도도 그만큼 쉬워져요. 올릴 때는 Authentication 의 Attack Protection 에서 봇 막기(CAPTCHA)를 켜는 것도 함께 보고, 수업 · 행사가 끝나면 되돌려요. 메일 보내기 한도는 여기서 올리지 않아요.' },
      { say: '깃허브처럼 바깥 서비스를 학생 브라우저에서 직접 부르는 코드가 있으면, 서버 함수가 대신 받아 몇 분 보관한 답을 나눠 주게 AI 에게 부탁해요(깃허브는 로그인 없이 주소 하나당 한 시간 60번).' },
      { say: '수업 전에 학교 컴퓨터에서 앱을 직접 열어 봐요. 학교 인터넷은 일부 바깥 주소를 막아서, 집에서는 되던 내려받기 · 로그인이 교실에서만 안 될 수 있어요.' },
      { say: '컴퓨터 고유 번호 같은 기기 정보로 사람을 구분하지 않게 해요. 학교 컴퓨터는 한 대를 그대로 복사해 설치하는 일이 많아 수십 대가 같은 번호를 가져요. 무료 횟수를 기기별로 나눴다가 새로 설치한 선생님께 "다 썼어요"가 뜬 적이 있어요.' },
    ],
    docs: 'https://supabase.com/docs/guides/auth/rate-limits',
  },
  {
    id: 'guide.cron-open', title: '예약 작업 주소를 아무나 부를 수 있어요',
    why: '예약 작업도 인터넷 주소라서, 부른 쪽을 확인하지 않으면 누구나 불러 메일 보내기 · 정리 · AI 호출을 몇 번이고 돌릴 수 있어요.',
    score: c => (c.findings['cost.cron-open'] ? 80 : 0),
    steps: [
      { open: 'https://vercel.com/dashboard', label: 'Vercel 대시보드 화면', button: '프로젝트 → Settings → Environment Variables 에서 CRON_SECRET 이름으로 길고 무작위인 값 넣기 → 다시 배포' },
      { say: 'AI 에게 "COST.md 의 \'아무나 부를 수 있는 예약 작업 주소\'에 걸린 경로 첫 줄에서 Authorization 값이 Bearer CRON_SECRET 과 같은지 확인하고, 다르면 401 로 끝내줘"라고 부탁해요.' },
      { say: '넣은 뒤 예약 작업 실행 기록에서 성공으로 끝나는지 봐요. 값을 넣지 않고 확인 코드만 넣으면 예약 작업이 전부 거절당해요.' },
    ],
    docs: 'https://vercel.com/docs/cron-jobs/manage-cron-jobs',
  },
  {
    id: 'guide.photo-in-db', title: '사진은 표가 아니라 저장소에',
    why: '사진을 글자로 바꿔 표에 넣으면, 그 표를 읽을 때마다 사진까지 통째로 실려 와요. 목록 한 번에 수십 MB 가 나갈 수 있어요.',
    score: c => (c.findings['cost.data-url-db'] ? (big(c.scale) ? 82 : 66) : 0),
    steps: [
      { say: 'AI 에게 "COST.md 의 \'사진을 글자로 바꿔 DB 에 저장\'에 걸린 곳을 저장소(Storage)에 올리고 표에는 주소만 적게 바꿔줘. 올리기 전에 브라우저에서 긴 쪽 1,600픽셀 안으로 줄여줘. 이미 들어간 값도 저장소로 옮겨줘"라고 부탁해요.' },
      { say: '저장소는 기본 비공개로 두고, 학생 얼굴 · 이름표가 찍힌 사진은 본 사람만 받을 수 있는 주소로 보여 줘요.' },
    ],
  },
  {
    id: 'guide.gate', title: '문지기(미들웨어)는 필요한 길에만',
    why: '모든 요청이 지나는 문지기 코드가 그림 · 꾸밈 파일까지 지키고 있거나, 그 안에서 시간 한도 없이 바깥 서비스를 기다리고 있어요. 앞의 것은 함수 호출 수를, 뒤의 것은 "한 곳이 느려지면 사이트 전체가 멈추는" 일을 만들어요.',
    score: c => { const stall = c.findings['cost.gate-no-timeout'] || 0, all = c.findings['cost.gate-all'] || 0; return stall || all ? (stall && huge(c.scale) ? 82 : big(c.scale) ? 76 : 52) : 0; },
    steps: [
      { say: 'AI 에게 "COST.md 의 문지기 항목을 고쳐줘. matcher 로 그림 · 꾸밈 파일(_next/static · _next/image · favicon)은 지나가게 하고, 문지기 안의 로그인 확인에는 2.5초 한도를 달아 넘으면 로그인하지 않은 것으로 보고 지나가게 해줘. 로그인 쿠키가 없는 방문자는 인증 서버에 묻지 않게 해줘"라고 부탁해요.' },
      { say: 'matcher 에서 뺀 경로는 문지기를 거치지 않아요. 그 경로의 서버 함수가 스스로 권한을 확인하는지 AI 에게 함께 봐 달라고 해요.' },
    ],
    docs: 'https://nextjs.org/docs/app/api-reference/file-conventions/proxy',
  },
  {
    id: 'guide.deploys', title: '배포는 한 길로, 모아서',
    why: '배포 한 번에는 값이 있어요(빌드 시간, 그리고 방문자가 받아 둔 파일이 전부 새로 받아져요). 같은 내용을 두 길로 올리거나 작은 수정마다 올리면 그 값이 곱해져요. 도름스는 한 달 794번 배포로 빌드 요금이 1달러대에서 27달러가 됐어요.',
    score: c => (c.hosts.includes('vercel') ? (c.findings['cost.double-deploy'] ? 74 : 22) : 0),
    free: ['무료(Hobby)는 하루 배포 100번까지예요. 넘으면 다음 날까지 올릴 수 없으니, 행사 전날 연달아 올리지 않게 모아서 올려요.'],
    steps: [
      { say: '깃허브에 올리면 저절로 배포되는 설정을 쓰고 있다면 명령(vercel --prod)으로는 올리지 않아요. 둘 중 하나만 써요.' },
      { open: 'https://vercel.com/dashboard', label: 'Vercel 대시보드 화면', button: '유료(Pro)라면 프로젝트 → Settings → Build and Deployment → On-Demand Concurrent Builds 를 "Run up to one build per branch"로 바꾸고 Save(가지마다 한 번에 하나씩만 빌드해요)' },
      { say: '미리보기가 필요 없는 가지는 vercel.json 의 "git": { "deploymentEnabled": { "가지이름": false } } 로 자동 배포를 꺼요. 같은 빌드 실패가 두 번 나면 손으로 다시 올리지 말고 원인을 고치거나 올리기 전 검사를 만들어요.' },
    ],
    docs: 'https://vercel.com/docs/builds/managing-builds',
  },
  {
    id: 'guide.one-by-one', title: '하나씩 따로 묻지 말고 한 번에',
    why: '목록의 줄마다 서버에 다시 묻는 코드가 있어요. 줄 수만큼 요청이 곱해지고, 여러 명이 열면 DB 가 쉬지 못해요.',
    score: c => (c.findings['cost.one-by-one'] ? (big(c.scale) ? 70 : 52) : 0),
    steps: [
      { say: 'AI 에게 "COST.md 의 \'하나씩 따로 묻기\'에 걸린 반복문을, 번호를 모아 한 번에 묻는 조회(.in 또는 함께 읽는 select)로 바꿔줘. 서버가 이미 내려 준 값을 화면이 다시 묻는 곳도 찾아줘"라고 부탁해요.' },
      { say: '고친 뒤 브라우저 개발자 도구 Network 탭을 열고 화면을 새로 열어, 요청 수가 몇 번인지 세어 봐요. 가만히 1분 두었을 때 새 요청이 없는지도 봐요.' },
    ],
  },
  {
    id: 'guide.ai-ready', title: '수업 전날, AI 열쇠가 살아 있는지 불러 보기',
    why: '열쇠가 등록돼 있다는 것과 지금 되는 것은 달라요. 연수용으로 준비한 열쇠 55개가 모두 죽어 있었는데 나눠 주는 화면은 멀쩡해서 당일에야 안 적이 있어요. 잔액도 계정 전체 잔액과 그 열쇠에 정해 둔 한도가 따로예요.',
    score: c => (c.ai === 'teacher' || (!c.ai && c.aiVendors.length) ? (c.event === 'yes' || big(c.scale) ? 66 : 46) : c.ai === 'user' ? 40 : 0),
    steps: [
      { say: 'AI 에게 "지금 서버에 넣어 둔 AI 열쇠로 가장 짧은 질문을 한 번 보내 답이 오는지 확인해줘. 열쇠 값은 화면에 찍지 말고 결과(성공 · 오류 번호)만 알려줘"라고 부탁해요. 수업 · 연수 전날 한 번, 당일 아침에 한 번 해요.' },
      { open: 'https://platform.openai.com/settings/organization/limits', label: 'OpenAI 한도 화면', button: '이번 달 쓴 금액과 남은 한도 보기', vendor: 'openai' },
      { open: 'https://platform.claude.com/usage', label: 'Claude 사용량 화면', button: '이번 달 쓴 금액 보기', vendor: 'anthropic' },
      { open: 'https://aistudio.google.com/', label: 'Google AI Studio 화면', button: '왼쪽 Dashboard > Usage and Limits 에서 오늘 남은 횟수 보기', vendor: 'gemini' },
      { say: '긴 글을 한 번에 보내면 답이 오기 전에 서버 함수 시간이 끝나 빈 답이 와요. 긴 글은 나눠 보내게 하고, 한도가 찼을 때는 "권한이 없어요"가 아니라 "오늘 쓸 수 있는 횟수를 다 썼어요"처럼 실제 이유를 보여 주게 해요.' },
    ],
  },
  {
    id: 'guide.db-box', title: '갑자기 느려지면 DB 상자의 메모리부터',
    why: 'Supabase 무료 DB 는 메모리 0.5GB 짜리 작은 상자예요. 쓰는 사람이 늘어 메모리가 차면 모든 화면이 한꺼번에 느려지는데 코드에는 문제가 없어 보여요. 도름스는 방문이 2주 새 3~5배로 늘면서 같은 조회가 0.05초에서 13초로 느려졌어요.',
    score: c => (c.store === 'supabase' ? (huge(c.scale) ? 64 : big(c.scale) ? 56 : 24) : 0),
    free: ['화면을 열 때 부르는 횟수를 줄이고(하나씩 따로 묻기 · 주기 조회) 같은 답을 보관하면, 같은 상자로 더 많은 사람을 받아요.'],
    paid: '줄인 뒤에도 스왑이 계속 차 있을 때만 상자를 한 단계 올려요(유료 Micro 1GB, Small 2GB).',
    steps: [
      { open: 'https://supabase.com/dashboard/project/_/observability/database', label: 'Supabase DB 상태 화면', button: '메모리(Memory)와 스왑(Swap) 그래프 보기. 스왑이 70%를 넘으면 상자가 일에 비해 작은 거예요' },
      { say: '내 컴퓨터에서 띄운 개발 서버가 실제 서비스의 DB 를 가리키고 있으면, 자동 시험이나 AI 가 화면을 반복해 여는 것만으로 실제 서비스가 느려져요. 도름스는 이 때문에 두 번 멈췄어요. 시험은 따로 만든 DB 로 해요.' },
      { say: '느려졌을 때는 코드를 고치기 전에 이 순서로 봐요: 조회 하나에 걸리는 시간 → 이 화면의 메모리 · 스왑 → 그 시각에 함께 돌던 것(배포 · 시험 · 예약 작업).' },
    ],
    docs: 'https://supabase.com/docs/guides/troubleshooting/exhaust-ram',
  },
  {
    id: 'guide.installer', title: '설치 파일은 가볍게, 큰 자산은 밖에서',
    why: '데스크톱 앱은 판을 올릴 때마다 모두가 설치 묶음 전체를 다시 받아요. 앱 안에 큰 그림 · 소리 · 3D 자산이 통째로 들어 있어요.',
    score: c => (c.findings['cost.installer-bulk'] ? 70 : 0),
    free: ['설치 파일과 큰 자산은 깃허브 Releases 에 올려 직접 받게 하면 전송 요금이 없어요.'],
    steps: [
      { say: 'AI 에게 "처음 실행에 꼭 필요한 자산만 설치 파일에 남기고, 나머지는 필요할 때 내려받아 앱 데이터 폴더에 두게 바꿔줘. 받은 파일은 크기와 지문(SHA-256)을 확인하고 써줘"라고 부탁해요.' },
      { say: '판을 낼 때 설치 파일 크기를 재서, 정해 둔 상한을 넘으면 멈추게 해요. 내려받기는 서버 함수를 거치지 않는 직접 주소로 줘요.' },
    ],
  },
  {
    id: 'guide.bundle', title: '누를 때만 쓰는 기능은 누를 때 불러오기',
    why: '엑셀 · PDF · 화면 캡처 같은 무거운 묶음이 첫 화면부터 실려요. 그 단추를 누르지 않는 사람도 매번 받아서, 학교의 느린 와이파이에서 첫 화면이 늦게 떠요.',
    score: c => (c.findings['cost.heavy-import'] ? (c.scale === 'public' || big(c.scale) ? 58 : 44) : 0),
    steps: [
      { say: 'AI 에게 "COST.md 의 \'첫 화면부터 실리는 무거운 묶음\'에 걸린 import 를 단추를 누를 때 불러오게(await import) 바꿔줘"라고 부탁해요.' },
      { say: '고친 뒤 빌드하고 dcheck cost tools --run size 로 첫 화면 파일 크기가 줄었는지 봐요.' },
    ],
  },
  {
    id: 'guide.search', title: '검색이 표 전체를 훑지 않게',
    why: "'%낱말%' 꼴 검색은 줄을 처음부터 끝까지 읽어요. 글이 늘수록 느려지고, 여러 명이 함께 찾으면 DB 가 밀려요.",
    score: c => (c.findings['cost.search-scan'] ? (c.scale === 'public' || huge(c.scale) ? 56 : c.scale === 'grade' ? 42 : 20) : 0),
    steps: [
      { say: 'AI 에게 "COST.md 의 \'표 전체를 훑는 검색\'에 걸린 조회에 .limit 과 검색어 길이 상한을 넣어줘. 글이 수천 건을 넘을 것 같으면 Supabase 전문 검색이나 pg_trgm 색인으로 바꿔줘"라고 부탁해요.' },
      { say: '가장 흔한 낱말(예: "수업")로 찾아 보고 시간이 얼마나 걸리는지 재요.' },
    ],
    docs: 'https://supabase.com/docs/guides/database/extensions/index_advisor',
  },
  {
    id: 'guide.idle-screen', title: '가만히 둔 화면이 쉬게',
    why: '끝없이 도는 애니메이션이 화면을 1초에 60번 다시 계산하게 해요. 서버 요금은 아니지만 학교의 오래된 노트북 · 태블릿에서 화면이 끊기고 배터리가 빨리 닳아요.',
    score: c => (c.findings['cost.anim-busy'] ? (c.scale === 'public' || big(c.scale) ? 50 : 38) : 0),
    steps: [
      { say: 'AI 에게 "COST.md 의 \'쉬는 화면을 깨우는 끝없는 애니메이션\'에 걸린 것을 transform 과 opacity 만 바꾸는 방식으로 고쳐줘. 모양은 그대로 두고, 화면 밖에 있을 때는 멈추게 해줘"라고 부탁해요.' },
      { say: '고친 뒤 화면을 가만히 두고 브라우저 개발자 도구 Performance 탭으로 10초를 녹화해, 아무것도 안 하는데 계속 일하는 구간이 없는지 봐요.' },
    ],
  },
  {
    id: 'guide.idle-projects', title: '안 쓰는 프로젝트 · 임시 사본 정리',
    why: '시험 삼아 만든 사본과 안 쓰는 프로젝트는 켜져 있는 동안 요금이나 한도를 써요. 검토용 DB 사본 하나가 두 달 넘게 한 달 약 10달러씩 나갔고, 일시 정지해 둔 배포의 예약 작업이 그 사본을 하루 4만 번 넘게 부르고 있었어요.',
    score: c => (c.store === 'supabase' || c.hosts.includes('vercel') || c.hosts.includes('supabase') ? (c.event === 'yes' ? 44 : 34) : 0),
    steps: [
      { open: 'https://supabase.com/dashboard/projects', label: 'Supabase 프로젝트 목록 화면', button: '안 쓰는 프로젝트를 골라 Settings > General 맨 아래에서 멈추거나(Pause) 지우기(Delete). 지우기 전에 DB 를 내려받아 둬요' },
      { open: 'https://vercel.com/dashboard', label: 'Vercel 대시보드 화면', button: '안 쓰는 프로젝트의 Cron Jobs 화면에서 Disable Cron Jobs. 일시 정지만으로는 예약 작업이 멈추지 않았어요' },
      { say: '임시로 만드는 것(검토용 사본 · 시험용 프로젝트)은 만드는 날에 끄는 날을 달력에 적어 둬요. 유료 팀이라면 멤버 자리 수도 봐요. 한 사람이 계정 두 개로 들어와 있으면 자리 값이 두 번 나가요.' },
    ],
    docs: 'https://vercel.com/docs/cron-jobs/manage-cron-jobs',
  },
];

// dcheck cost open 이 여는 주소(카탈로그에 적힌 것만). 바깥 주소를 열지 않으려는 허용 목록이다.
export const GUIDE_OPEN_URLS = new Set(GUIDE_ITEMS.flatMap(i => i.steps.filter(s => s.open).map(s => s.open)));

export const GUIDE_CHECKED = CHECKED;
