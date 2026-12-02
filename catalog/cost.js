// 서버 사용량 카탈로그 (SSOT). 코드 무늬 · 비용 한도 켜는 곳 · 오픈소스 도구 · 어림셈 기준.
// 무늬는 도름스·쫑알·도름슬라이드 운영에서 실제로 요금을 만든 설계에서 왔다(2026-11 사용량 조사).
// 점검 마크 조건이 아니다. 고칠지는 선생님이 정하고, 일부러 그런 자리는 그 줄 가까이에 `cost-ok: <이유>` 주석을 단다.
//
// 바깥 서비스의 화면·요금은 바뀐다. guard 의 checked 날짜가 오래됐으면 링크의 공식 문서를 먼저 본다.

export const COST_PATTERNS = [
  {
    id: 'cost.big-download', title: '앱에 직접 싣는 큰 내려받기 파일',
    why: '학교에서 만드는 보통 규모의 앱에서 요금이 가장 많이 나오는 원인이에요. PDF·한글·PPT·영상·압축 파일을 앱에 넣어 두면, 누가 받을 때마다 그 크기만큼 전송량이 나가요.',
    case: '쫑알 설치 파일 186MB 를 모두가 받아 한 달 97GB, 약 23달러가 나갔어요. 30명이 20MB 자료를 한 번씩만 받아도 600MB 예요.',
    how: '수업 자료·영상처럼 큰 파일은 구글 드라이브(공유 링크)나 유튜브에 올리고 앱에는 링크만 둬요. 앱에 꼭 둬야 하면 Supabase Storage 같은 저장소에 두고 직접 받는 주소를 써요.',
  },
  {
    id: 'cost.load-all', title: '처음부터 전부 불러오기',
    why: '화면을 열 때 표 전체(모든 학생·모든 글·모든 사진)를 한 번에 불러오면, 보이는 건 몇 줄인데 매번 전체만큼 전송량과 DB 일이 나가요. 사람이 늘수록 그대로 곱해져요.',
    case: '도름스 홈이 방문마다 앱 1,019개(약 1MB)를 실었는데 실제로 보이는 카드는 11장이었어요.',
    how: '처음에는 화면에 보이는 것만 불러와요(.limit · .range 로 쪽 나누기, 필요한 칸만 select). 나머지는 더 보기 · 다음 쪽 · 펼칠 때 하나씩 불러와요.',
  },
  {
    id: 'cost.poll-no-stop', title: '멈추지 않는 주기 조회',
    why: '몇 초마다 서버에 묻는 코드가 탭을 가려도, 일이 끝나도 계속 돌아요.',
    case: '도름스 수업 화면이 2초마다 묻다가 가려진 탭·끝난 수업에서도 새벽까지 돌아 한 달 약 19달러가 나갔어요.',
    how: '탭이 가려지면(document.hidden) 멈추고 돌아오면 한 번 바로 묻게 해요. 일이 끝나면 멈춰요. SWR·TanStack Query 를 쓰면 가려진 탭에서 쉬는 기본값을 그대로 둬요.',
  },
  {
    id: 'cost.poll-hidden', title: '가려져도 도는 조회 설정',
    why: 'refreshWhenHidden·refetchIntervalInBackground 를 켜면 보는 사람이 없어도 계속 물어요.',
    case: '켜 둔 탭 하나가 1분에 7건씩 물었어요(도름스).',
    how: '그 설정을 지우거나 false 로 둬요.',
  },
  {
    id: 'cost.poll-fast', title: '10초보다 짧은 조회 간격',
    why: '간격이 짧을수록 요청 수가 그대로 늘어요. 2초 간격은 10초 간격의 다섯 배예요.',
    case: '같은 반 30명이 2초마다 물으면 한 시간에 5만 4천 번이에요.',
    how: '10초부터 시작하고, 정말 빨라야 하면 바뀔 때 알려 받는 방식(Supabase Realtime·SSE)을 써요.',
  },
  {
    id: 'cost.cron-frequent', title: '너무 자주 도는 예약 작업',
    why: '매분 도는 작업은 할 일이 없어도 한 달에 4만 3천 번 깨어나요.',
    case: '도름스에서 9월에 끝난 일의 작업 6개가 11월까지 매분 돌았어요.',
    how: '하루 몇 번으로 줄이고, 할 일이 없으면 첫 줄에서 바로 끝내요. 끝나는 날이 있는 작업은 그날 스스로 멈추게 해요. 안 쓰는 프로젝트는 일시 정지만으로는 예약 작업이 멈추지 않을 수 있으니, 예약 작업을 끄거나 프로젝트를 지워요.',
  },
  {
    id: 'cost.proxy-body', title: '서버 함수가 파일을 그대로 넘김',
    why: '함수가 큰 파일을 받아 그대로 넘기면 그 바이트만큼 함수 전송 요금이 나가요.',
    case: '쫑알 설치 파일 186MB 를 모두가 함수로 받아 한 달 97GB, 약 23달러였어요.',
    how: '정적 주소나 저장소 서명 주소로 바로 내려받게 하고, 함수는 권한만 확인해요. 꼭 함수로 넘겨야 하면 그 답은 CDN 에 보관하지 않아요(파일의 앞부분만 달라는 요청의 답이 보관돼, 모두에게 잘린 파일이 나간 적이 있어요).',
  },
  {
    id: 'cost.no-cache', title: '누구에게나 같은 답을 매번 새로 만듦',
    why: '로그인과 상관없는 답인데 no-store 로 두면 요청마다 서버가 다시 일해요.',
    case: '쫑알 /api/latest 와 도름슬라이드 서버 경로 39곳이 이랬어요.',
    how: "같은 답이면 Cache-Control: public, s-maxage=60, stale-while-revalidate=300 처럼 몇 초라도 CDN 에 보관해요. 사람마다 다르면 private 로 둬요. 보관할 값이 아주 크면(Next.js 보관함은 한 칸 2MB 까지) 담기지 않으니 조각으로 나눠요.",
  },
  {
    id: 'cost.sheet-db', title: '많은 사람이 동시에 쓰기 어려운 저장 방식',
    why: '구글 시트·Apps Script 나 서버의 파일(JSON·SQLite)을 DB 처럼 쓰면, 한 반이 쓸 때는 괜찮아도 전교생이 한꺼번에 들어오면 느려지거나 막혀요. 구글 시트 API 는 분당 호출 수 한도가 있어요.',
    case: '축제 부스 운영처럼 전교생 규모 앱은 몇 분 사이에 수백 명이 동시에 저장해요. 이때 시트·파일 저장은 한도에 걸리거나 서로 덮어써요.',
    how: '전교생 규모라면 DB 를 Supabase(Postgres)로 옮기고, Supabase 의 요청 한도(Authentication > Rate Limits 등)를 행사 규모에 맞게 조정해요. 한 사람이 너무 자주 저장하지 않게 앱 쪽에도 횟수 제한을 둬요.',
  },
  {
    id: 'cost.link-prefetch', title: '보이기만 해도 미리 받는 링크',
    why: 'Next.js <Link> 는 화면에 보이기만 해도 그 페이지를 미리 받아요. 목록에 링크가 수십 개면 열 때마다 수십 번 요청이 나가요.',
    case: '도름스에서 링크 미리 받기가 하루 6만 7천 건이었어요.',
    how: '목록·바닥 링크처럼 여럿 깔린 곳은 <Link prefetch={false}> 로 둬요.',
  },
  {
    id: 'cost.effect-loop', title: '화면을 그릴 때마다 서버를 부르는 코드',
    why: 'React useEffect 에 두 번째 값([])이 없으면 화면이 다시 그려질 때마다 실행돼요. 받아 온 값으로 다시 그려지면 끝없이 서버를 불러요.',
    case: '바이브코딩으로 만든 앱에서 가장 흔한 요청 폭주예요. 한 사람이 열어 두기만 해도 1초에 여러 번 요청이 나가요.',
    how: 'useEffect(() => { … }, []) 처럼 언제 다시 부를지 두 번째 값을 꼭 적어요. 고친 뒤 브라우저 개발자 도구 Network 탭에서 한 번만 나가는지 봐요.',
  },
  {
    id: 'cost.big-image', title: '원본 크기 그대로 쓰는 큰 그림',
    why: '200px 칸에 3MB 사진을 보내면 전송량이 수십 배로 새요.',
    case: '도름스가 원본 그림을 그대로 내보내다 Supabase 무료 전송량을 넘겨 읽기가 멈췄어요.',
    how: '먼저 화질 저하 없이 압축해요(PNG 는 oxipng, 사진은 무손실 WebP · dcheck cost tools 참고). 그다음 표시 크기에 맞춰 줄인 그림을 쓰고(next/image 또는 저장소 이미지 변환), 원본은 확대할 때만 받아요. Supabase 이미지 변환 주소를 쓴다면 width 와 함께 resize=contain 을 넣어요(빼면 그림이 찌그러져요).',
  },
  // ── 아래는 운영 기록(도름스 · 쫑알 · 살핌 · 도름슬라이드 · 모란)의 시행착오에서 온 무늬(0.7.0) ──
  {
    id: 'cost.one-by-one', title: '하나씩 따로 묻기',
    why: '목록을 받아 온 뒤 줄마다 서버에 다시 물으면, 줄이 30개일 때 요청도 30번이에요. 화면은 같은데 요청 수가 목록 길이만큼 곱해져요.',
    case: '도름스는 화면 하나를 여는 데 조회가 20건 넘게 나갔고, 켜 둔 탭 하나가 1분에 7건씩 물었어요. 새벽에도 DB 가 쉬지 못했어요.',
    how: '필요한 번호를 모아 한 번에 물어요(.in 으로 묶기 · 함께 읽는 select). 서버가 이미 내려 준 값은 화면이 다시 묻지 않게 해요. 고친 뒤 브라우저 개발자 도구 Network 탭에서 요청 수가 줄었는지 봐요.',
  },
  {
    id: 'cost.row-cap', title: '1,000줄에서 조용히 잘리는 목록',
    why: 'Supabase 는 기본 설정에서 한 번에 1,000줄까지만 돌려줘요. 더 큰 숫자를 적어도 오류 없이 1,000줄에서 끊겨서, 명단 · 댓글 · 통계가 모르는 사이 모자라요.',
    case: '회원 2,304명 가운데 1,000명만 내려받아졌고, 댓글 528건 가운데 500건만 와서 "댓글이 안 보여요"라는 제보를 받았어요. 받아 오는 수를 늘리는 땜질을 같은 자리에서 세 번 했어요.',
    how: '쪽을 나눠 끝까지 이어 읽고(.range 로 1,000줄씩), 첫 쪽에서 받은 전체 개수(count)와 맞는지 확인해요. 정렬에 번호(id)를 함께 넣어 쪽 사이에서 줄이 빠지지 않게 해요.',
  },
  {
    id: 'cost.gate-all', title: '모든 요청에서 도는 문지기(미들웨어)',
    why: 'Next.js 의 middleware(16부터는 proxy) 파일에 matcher 가 없으면 그림 · 꾸밈 파일 요청까지 전부 그 코드를 거쳐요. 요청 하나가 함수 실행 하나가 돼요.',
    case: '도름스는 함수 호출의 절반(51.5%)이 문지기에서 나왔고, 요청의 93%가 문지기를 거치고 있었어요.',
    how: "matcher 로 필요한 경로만 지나가게 해요. 공식 예시: matcher: ['/((?!api|_next/static|_next/image|favicon.ico|sitemap.xml|robots.txt).*)']. matcher 에서 뺀 경로의 권한 확인은 그 서버 함수 안에서 따로 해요.",
  },
  {
    id: 'cost.gate-no-timeout', title: '모든 요청이 지나는 길에 시간 한도 없는 호출',
    why: '문지기에서 로그인 확인 · DB · 바깥 서비스를 부르는데 시간 한도가 없으면, 그 서비스가 느려지는 순간 사이트의 모든 화면이 함께 멈춰요.',
    case: 'DB 가 버거웠던 날 문지기의 로그인 확인이 30초씩 걸리면서 휴대폰에서 사이트가 아예 열리지 않았어요. 2.5초 한도와 물러설 길을 달아 고쳤어요.',
    how: '바깥 호출에 시간 한도(예: 2.5초, AbortSignal.timeout)를 달고, 넘으면 로그인하지 않은 것으로 보고 지나가게 해요. 로그인 쿠키가 없는 방문자와 검색 로봇은 인증 서버에 묻지 않고 바로 통과시켜요.',
  },
  {
    id: 'cost.cache-personal', title: '사람마다 다른 답을 모두에게 보관',
    why: '로그인한 사람에 따라 달라지는 답에 s-maxage 를 붙이면, 먼저 온 사람의 답이 CDN 에 남아 다음 사람에게 그대로 나갈 수 있어요. 요금 문제가 아니라 개인정보 사고예요. Vercel 은 요청에 쿠키가 있다는 이유로 보관을 건너뛰지 않아요.',
    case: '도름스는 같은 답 보관을 넣으면서, 인증한 선생님만 보는 본문이 모두가 함께 쓰는 보관함에 들어갈 뻔한 자리 6곳을 미리 찾아 보관 밖으로 뺐어요.',
    how: '쿠키 · 로그인 정보를 읽는 경로는 Cache-Control: private, no-store 로 둬요. 보관은 누구에게나 같은 답을 주는 경로에만 붙이고, 한 경로가 둘을 함께 하면 경로를 둘로 나눠요.',
  },
  {
    id: 'cost.cron-open', title: '아무나 부를 수 있는 예약 작업 주소',
    why: '예약 작업도 인터넷 주소예요. 부른 쪽을 확인하지 않으면 누구나 그 주소를 불러 메일 보내기 · 정리 · AI 호출을 몇 번이고 돌릴 수 있어요.',
    case: '반대 방향 사고도 있었어요. 확인 값(CRON_SECRET)을 배포하는 곳에 넣지 않아 예약 작업 5개가 전부 거절당했고, 지워 달라는 요청이 실제로는 한 번도 지워지지 않고 있었어요.',
    how: 'Vercel 환경 변수에 CRON_SECRET 을 넣고, 경로 첫 줄에서 요청의 Authorization 값이 "Bearer <그 값>"인지 확인해요. 넣은 뒤에는 실행 기록에서 실제로 성공하는지 한 번 봐요.',
  },
  {
    id: 'cost.double-deploy', title: '같은 내용을 두 길로 배포',
    why: '깃허브에 올리면 저절로 배포되는 설정이 켜져 있는데 명령(vercel --prod)으로 한 번 더 올리면 같은 내용이 두 번 빌드돼요. 빌드는 실패해도 요금에 잡혀요.',
    case: '도름스는 30일 배포 794건 가운데 275건이 명령으로 한 번 더 올린 것이었고, 빌드 요금이 한 달 1달러대에서 27달러로 올랐어요. 함께 돈 빌드 두 개가 DB 를 동시에 읽어 장애에도 보탰어요.',
    how: '한 길만 써요. 깃 연동이 켜져 있으면 올리기(push)만 해요. 명령으로 올리고 싶으면 vercel.json 에 "git": { "deploymentEnabled": false } 를 적어 자동 배포를 꺼요. 작은 수정은 모아서 한 번에 올려요.',
  },
  {
    id: 'cost.data-url-db', title: '사진을 글자로 바꿔 DB 에 저장',
    why: '사진을 글자(data:image…)로 바꿔 표에 넣으면 줄 하나가 몇 MB 가 돼요. 그 표를 읽는 모든 조회가 사진까지 통째로 실어 보내서, 목록 한 번에 전송량이 크게 나가요.',
    case: '도름스가 그림 전송량으로 무료 한도를 넘겨 읽기가 멈춘 뒤 세운 원칙이에요: 그림은 저장소에, 표에는 주소만.',
    how: '사진은 저장소(Supabase Storage · Firebase Storage)에 올리고 표에는 주소만 적어요. 올리기 전에 브라우저에서 크기를 줄여요. 이미 들어간 것은 AI 에게 "표에 든 data:image 값을 저장소로 옮기고 주소로 바꿔줘"라고 부탁해요.',
  },
  {
    id: 'cost.search-scan', title: '표 전체를 훑는 검색',
    why: "'%낱말%'처럼 앞에 % 가 붙는 검색은 색인을 타지 못해 줄을 처음부터 끝까지 읽어요. 글이 적을 때는 빠르지만 늘수록 느려지고, 여러 명이 함께 찾으면 DB 가 밀려요.",
    case: '도름스 검색이 글 전체를 하나하나 채점하게 짜여 있어서, 흔한 낱말을 넣으면 답이 0.75초에서 3.5초로 늘었고 절반이 빈 답으로 끝났어요.',
    how: '결과에 .limit 을 붙이고 검색어 길이에 상한을 둬요. 글이 수천 건을 넘으면 Supabase 의 전문 검색(textSearch)이나 pg_trgm 색인을 써요. 시간은 평균 낱말이 아니라 가장 흔한 낱말로 재요.',
  },
  {
    id: 'cost.shared-ip-api', title: '브라우저가 깃허브 API 를 직접 부름',
    why: '깃허브 API 는 로그인 없이 부르면 인터넷 주소(IP) 하나당 한 시간에 60번까지예요. 학교는 수십 · 수백 명이 주소 하나를 함께 써서, 한 반이 화면을 열면 금방 한도가 차요.',
    case: '내려받기 화면이 방문자 브라우저에서 깃허브에 직접 물었는데, 학교에서 한도가 차면서 내려받기 단추와 그 옆 설명서 단추까지 함께 사라졌어요.',
    how: '서버 함수가 대신 받아 몇 분 보관한 답을 나눠 줘요. 한도에 걸려도 쓸 수 있게 고정 주소를 예비로 두고, 한 요소가 실패해도 옆 단추가 같이 사라지지 않게 해요.',
  },
  {
    id: 'cost.heavy-import', title: '첫 화면부터 실리는 무거운 묶음',
    why: '엑셀 · PDF · 화면 캡처 같은 묶음은 수백 KB 예요. 파일 맨 위에서 import 하면 그 단추를 누르지 않는 사람도 화면을 열 때마다 받아요.',
    case: '도름스는 모든 화면이 받는 틀이 큰 화면 파일을 통째로 불러와 화면마다 스크립트를 약 960KB 씩 받았어요. 필요한 값만 떼어 내고 큰 화면은 누를 때 불러오게 바꾸자 틀이 3.1MB 에서 1.2MB 로 줄었어요.',
    how: "단추를 누를 때 불러와요: const XLSX = await import('xlsx'). 화면 부품이면 next/dynamic 이나 React.lazy 를 써요. 고친 뒤 dcheck cost tools --run size 로 크기를 다시 재요.",
  },
  {
    id: 'cost.anim-busy', title: '쉬는 화면을 깨우는 끝없는 애니메이션',
    why: '끝없이 도는 애니메이션이 그림자 · 배경 · 크기를 바꾸면 브라우저가 1초에 60번 화면을 다시 계산해요. 서버 요금은 아니지만 학교의 오래된 노트북에서 화면이 끊기고 배터리가 빨리 닳아요.',
    case: '도름스 첫 화면은 가만히 둔 10초 동안 600번 다시 계산하고 있었고, 학교 노트북에서 화면이 끊긴다는 제보가 왔어요.',
    how: '끝없이 도는 것은 위치 · 크기 변형(transform)과 투명도(opacity)만 바꾸게 해요. 빛 번짐은 미리 그려 둔 겹을 투명도로 깜박이게 하면 같은 모양이 나와요. 화면 밖에 있을 때는 멈춰요.',
  },
  {
    id: 'cost.installer-bulk', title: '설치 파일에 통째로 든 큰 자산',
    why: '데스크톱 앱은 판을 올릴 때마다 모두가 설치 묶음 전체를 다시 받아요. 그림 · 소리 · 3D 자산을 통째로 넣으면 그 크기가 판마다 사람 수만큼 나가요.',
    case: '쫑알 설치 파일은 판을 세 번 올리는 동안 63MB 에서 129MB, 186MB 로 아무 경고 없이 커졌어요.',
    how: '처음에 꼭 필요한 것만 넣고, 큰 자산은 앱 밖(깃허브 Releases 같은 곳)에 두었다가 필요할 때 받아요. 판을 낼 때 설치 파일 크기를 재서, 정해 둔 상한을 넘으면 멈추게 해요.',
  },
];

export const COST_GUARDS = [
  {
    id: 'guard.vercel', host: 'vercel', name: 'Vercel 비용 관리(Spend Management)',
    steps: [
      '팀 대시보드 Settings 의 Billing 에서 Spend Management 를 열어요.',
      'Add Budget 을 눌러 한 달 예산을 적어요. 50%·75%·100% 에 알림이 와요.',
      '예산을 넘으면 운영 배포를 멈추는 설정(Pause production deployments)을 켜요. 예산만 적고 이걸 안 켜면 돈은 계속 나가요.',
      '확인이 몇 분 늦게 걸려서, 넘은 뒤 몇 분 동안은 요금이 더 붙을 수 있어요.',
    ],
    docs: 'https://vercel.com/docs/spend-management',
    checked: '2026-12-02',
  },
  {
    id: 'guard.supabase', host: 'supabase', name: 'Supabase 비용 한도(Spend Cap)',
    steps: [
      '조직 Settings 의 Billing 에서 Spend Cap 이 켜져 있는지 봐요(Pro 요금제 기본값은 켜짐).',
      '켜져 있으면 전송량·디스크·실시간 메시지 초과 요금을 막아요. 대신 넘으면 서비스가 느려지거나 멈출 수 있어요.',
      'Compute(서버 크기) 요금은 한도가 막지 않아요. 프로젝트를 여러 개 켜 두면 그만큼 나가요.',
      '전교생이 한꺼번에 쓰는 행사 앱이면 Authentication 의 Rate Limits 에서 가입·로그인·메일 보내기 한도를 행사 규모에 맞게 올려 두고, 행사가 끝나면 되돌려요.',
      '조직 Usage 화면에서 한 달에 한 번 전송량을 봐요. Supabase 는 사용량을 읽는 공식 API 가 없어 화면으로 봐요.',
    ],
    docs: 'https://supabase.com/docs/guides/platform/cost-control',
    checked: '2026-12-02',
  },
  {
    id: 'guard.cloudflare', host: 'cloudflare', name: 'Cloudflare 지출 한도·예산 알림',
    steps: [
      '무료 Workers 는 하루 10만 요청까지예요. 넘으면 그날은 1027 오류가 나고 돈은 나가지 않아요.',
      '유료라면 Billing 의 Spend Management 에서 Workers 지출 한도를 정하거나 예산 알림을 켜요.',
    ],
    docs: 'https://developers.cloudflare.com/billing/manage/spend-management/',
    checked: '2026-12-02',
  },
  {
    id: 'guard.netlify', host: 'netlify', name: 'Netlify 사용량 확인',
    steps: [
      '무료 요금제는 매달 정해진 크레딧 안에서만 돌아요. 다 쓰면 다음 달까지 기다리거나, 먼저 설계와 무료 대안을 보고 그래도 안 되면 올려요.',
      'Team 의 Usage & billing 화면에서 남은 크레딧을 봐요.',
    ],
    docs: 'https://docs.netlify.com/manage/accounts-and-billing/billing/billing-for-credit-based-plans/monitor-usage-for-credit-based-plans/',
    checked: '2026-12-02',
  },
];

export const COST_TOOLS = [
  {
    id: 'size', name: '빌드 파일 크기 재기', license: '내장',
    what: '빌드한 파일(dist·.next·out)을 압축 크기로 재서 큰 파일부터 보여 줘요. 다운로드 없이 바로 돌아요.',
    run: 'dcheck cost tools --run size',
  },
  {
    id: 'oxipng', name: 'oxipng', license: 'MIT', url: 'https://github.com/shssoichiro/oxipng',
    what: 'PNG 를 화질 저하 없이 더 작게 다시 압축해요(픽셀은 그대로).',
    run: 'AI 에게 "public 폴더 PNG 를 oxipng 로 무손실 압축해줘(원본은 백업)"라고 부탁하세요',
  },
  {
    id: 'cwebp', name: 'WebP(cwebp)', license: 'BSD-3-Clause', url: 'https://developers.google.com/speed/webp/docs/cwebp',
    what: '사진을 WebP 로 바꿔요. -lossless 를 쓰면 화질 저하가 없고, 보통 PNG·JPG 보다 작아요.',
    run: 'cwebp -lossless 원본.png -o 원본.webp (화면 코드의 그림 주소도 함께 바꿔야 해요)',
  },
  {
    id: 'size-limit', name: 'size-limit', license: 'MIT', url: 'https://github.com/ai/size-limit',
    what: '첫 화면 파일 크기에 상한을 정해 두고, 넘으면 실패로 알려 줘요. 커지는 것을 막을 때 써요.',
    run: 'npx size-limit (설정 파일 .size-limit.json 이 필요해요. AI 에게 만들어 달라고 하세요)',
  },
  {
    id: 'knip', name: 'knip', license: 'ISC', url: 'https://knip.dev',
    what: '안 쓰는 파일·패키지를 찾아 줘요. 설치 파일과 빌드가 가벼워져요.',
    run: 'dcheck cost tools --run knip (처음 한 번 knip 을 내려받아요)',
  },
  {
    id: 'splinter', name: 'Supabase splinter', license: 'PostgreSQL', url: 'https://github.com/supabase/splinter',
    what: 'Supabase 대시보드의 성능·보안 조언(Advisor)이 쓰는 점검이에요. 색인 없는 외래 키, 쓰지 않는 색인, 느린 규칙(RLS)을 짚어요.',
    run: 'Supabase 대시보드 Advisors 화면에서 그대로 볼 수 있어요. 자격 값을 dorms-check 에 줄 필요가 없어요.',
  },
  {
    id: 'index_advisor', name: 'Supabase index_advisor', license: 'PostgreSQL', url: 'https://supabase.com/docs/guides/database/extensions/index_advisor',
    what: '느린 조회 하나를 넣으면 만들면 좋은 색인을 알려 줘요.',
    run: 'SQL 편집기에서 select * from index_advisor(\'<느린 조회>\'); (확장 index_advisor 를 켜야 해요)',
  },
];

// 자주 쓰는 저장소 · 서비스의 무료 한도와 동시 사용 한도(바뀔 수 있음, 공식 문서로 다시 확인한다).
// 2026-12-02 공식 문서에서 숫자 확인(Sheets 300/분 · Firestore 5만/2만 · Workers 10만/일).
export const COST_SERVICE_LIMITS = [
  { service: 'Google Sheets API', limit: '읽기 요청 분당 300회(프로젝트 전체 합). 쓰기에도 분당 한도가 따로 있어요', fit: '한 반 기록용은 괜찮지만 전교생이 동시에 저장하는 앱에는 맞지 않아요', docs: 'https://developers.google.com/workspace/sheets/api/limits' },
  { service: 'Firebase Firestore(무료)', limit: '하루 읽기 5만 · 쓰기 2만 · 지우기 2만', fit: '처음부터 전부 불러오는 화면이면 학생 수 × 문서 수만큼 읽기가 줄어요', docs: 'https://firebase.google.com/docs/firestore/quotas' },
  { service: 'Supabase(무료)', limit: 'DB 500MB · 한 달 전송량 5GB. 가입 · 로그인 · 메일 보내기는 Authentication > Rate Limits 에서 정한 한도', fit: '전교생 행사도 감당할 수 있는 DB 예요. 행사 전에 요청 한도를 규모에 맞게 조정해요', docs: 'https://supabase.com/docs/guides/auth/rate-limits' },
  { service: 'Supabase 가입 · 로그인', limit: '인터넷 주소(IP) 하나당 가입 · 메일 링크 요청 · 비밀번호 찾기는 5분에 30번, 비밀번호 로그인 · 로그인 유지는 5분에 150번, 익명 로그인은 한 시간에 30번(모두 기본값)', fit: '학교는 주소 하나를 함께 써서 한 반이 동시에 가입하면 이 한도에 먼저 걸려요. Authentication > Rate Limits 에서 올릴 수 있어요', docs: 'https://supabase.com/docs/guides/auth/rate-limits' },
  { service: 'GitHub API(로그인 없이)', limit: '인터넷 주소(IP) 하나당 한 시간에 60번', fit: '브라우저에서 직접 부르면 학교에서 금방 차요. 서버가 대신 받아 보관해요', docs: 'https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api' },
  { service: 'Cloudflare Workers(무료)', limit: '하루 요청 10만', fit: '넘으면 그날은 오류가 나고 돈은 나가지 않아요', docs: 'https://developers.cloudflare.com/workers/platform/limits/' },
];

// 어림셈 기준(바뀔 수 있음, checked 날짜와 함께 보여 준다).
export const COST_BENCHMARK = {
  checked: '2026-12-02',
  monthlyRequestsWarn: 1_000_000,
  notes: [
    '한 달 요청이 100만 번을 넘으면 설계를 다시 보는 게 좋아요(도름스 기준선).',
    'Cloudflare Workers 무료: 하루 10만 요청.',
    'Supabase 무료: 한 달 전송량 5GB(캐시 안 된 것 기준).',
    'Vercel(서울 지역) 유료: CDN 요청 100만 번에 약 2.6달러, 함수 호출 100만 번에 약 0.6달러, 여기에 CPU·전송량이 더해져요.',
  ],
};

export const COST_CHOICES = { do: '고치기로 함', skip: '그대로 두기로 함', later: '나중에 정함', done: '이미 함' };
// 비용 한도·알림 항목(guard.*)에서 같은 값이 보이는 말.
export const GUARD_CHOICES = { do: '켜기로 함', skip: '켜지 않기로 함', later: '나중에 정함', done: '이미 켬' };
