# 보안 체크리스트 (유형별 고정 뼈대)

보안 봇(dcheck-security-bot)이 바뀐 코드를 아래 유형으로 나눈 뒤, 해당 유형 항목을 **반드시** 점검한다.
도름스체크 `dcheck harness` 가 넣은 파일이다. 프로젝트에 맞는 항목을 아래에 더해도 된다(이 파일을 고치면 `dcheck harness` 가 '고친 파일'로 보고 덮어쓰지 않는다).
Claude Code 를 쓰면 공식 security-guidance 플러그인을 함께 켜 두면 좋다(파일을 쓸 때 자동 경고). 이 점검표는 그 위에서 사람이 따지듯 하나씩 보는 층이다.
어느 유형에도 안 들어가도 **공통**은 항상 본다.
아래 `dcheck <명령>` 은 `npx -y https://github.com/shinnanchanguk/dorms-check/archive/refs/tags/v__DCHECK_VERSION__.tar.gz <명령>` 을 줄여 쓴 것이다.

## 공통 (항상)
- [ ] **하드코딩 시크릿**: 키·토큰·비번·커넥션스트링이 코드/로그/빌드 산출물/커밋에 노출되지 않는가(`.env`·시크릿 매니저 사용).
- [ ] **에러·로그**: 스택트레이스·내부 경로·PII가 응답/로그로 새지 않는가.
- [ ] **의존성**: 새로 추가한 패키지가 신뢰 가능한가, 알려진 취약 버전이 아닌가.

## 인증/인가 (auth)
- [ ] 보호 라우트/액션이 **서버에서** 세션·권한을 검증하는가(클라이언트 판단 의존 금지).
- [ ] **IDOR**: 리소스 접근 시 소유자/권한 확인(타인 id로 접근 불가).
- [ ] 권한 상승 경로 없음(역할 검증 일관).
- [ ] **세션·토큰 수명(쿠키/세션 탈취 방어)**: ① 무한 로그인 금지 → **idle 자동 로그아웃**(일정 시간 무입력 시 만료), 만료는 **서버측 revoke**여야 탈취 토큰이 죽는다(클라 local signOut만으론 복사된 쿠키가 계속 유효) ② **짧은 access 토큰 + refresh 회전**(Supabase 등 refresh rotation ON → 탈취된 refresh 토큰이 정상 사용자의 다음 갱신에서 무효화) ③ 세션 쿠키 `Secure`·`SameSite`·가능하면 `HttpOnly`(JS가 못 읽게 → XSS 탈취 차단. supabase-js 브라우저 클라는 쿠키를 읽어야 해 어려우면 CSP+idle+짧은토큰으로 보완) ④ 민감 작업 전 재인증.

## 입력 검증 (input)
- [ ] 모든 외부 입력 검증·새니타이즈(길이·타입·화이트리스트).
- [ ] **injection**: SQL/NoSQL/명령어/LDAP · 파라미터 바인딩·ORM, 문자열 결합 금지.
- [ ] **XSS**: 출력 이스케이프. `innerHTML`/`dangerouslySetInnerHTML`에 비신뢰 데이터 금지(필요 시 DOMPurify).

## 데이터/DB/RLS (data)
- [ ] (Supabase 등) **모든 테이블 RLS 켜짐 + 정책 정확**(Supabase 대시보드 Security Advisor 0건). RLS 켜고 정책 0개 = 전면 차단(서비스롤만)이라 안전하나, RLS 끈 공개 테이블은 절대 금지.
- [ ] **RLS 구현 표준**: anon 직접 접근은 차단(공개가 의도면 명시적 `(NOT hidden)` 같은 좁은 정책으로만), **쓰기·소유 데이터는 `authenticated` 롤 + `auth.uid()`** 로 행 소유자/admin만(`author_id = auth.uid() OR is_admin()`). 이래야 한 계정이 뚫려도 **그 계정 권한의 행만** 노출되지 전체 DB가 털리지 않는다(멀티테넌트 격리 효과). 민감 컬럼(이메일·제재사유·핑거프린트 등)은 **컬럼 단위 GRANT 회수**(`REVOKE SELECT (col) ... FROM anon`)로 공개 컬럼만 노출. `security definer` 뷰/함수가 RLS를 우회시키지 않는지도 확인.
- [ ] **RLS 감사는 `pg_policies`만 보지 말고 anon 키로 실측(중요)**: 정책 테이블에 `roles={public}` SELECT 정책이 보여도, 그보다 먼저 **테이블/컬럼 GRANT**가 막고 있을 수 있다(정책 읽기만 하면 '노출됨'으로 오판). 반드시 **anon 키로 실제 REST/SQL 쿼리**해 확정한다, 민감 컬럼·테이블은 `permission denied`(42501)나 빈 결과여야 하고, 쓰기는 RLS 위반으로 막혀야 한다. (실제 사례: 정책 목록에는 public SELECT 로 보였지만 anon 키로 조회하니 민감 칸은 칸 단위 권한으로 이미 막혀 있었다. 정책만 봤으면 잘못된 보고였다.)
- [ ] 최소 권한(서비스롤 키 클라이언트 노출 금지).
- [ ] 민감 데이터 저장 시 암호화/마스킹.

## 파일/업로드 (file)
- [ ] 업로드 타입·크기·확장자 검증, 실행 가능 경로에 저장 금지.
- [ ] **경로 순회**(`../`) 차단, 파일명 정규화.

## 외부 요청/SSRF (network)
- [ ] 서버가 사용자 제공 URL로 요청 시 **SSRF** 방어(내부 IP·메타데이터 엔드포인트 차단, 화이트리스트).
- [ ] 리다이렉트·웹훅 검증.

## 역직렬화/실행 (deser)
- [ ] `pickle`/`yaml.load`/`eval`/`new Function`/`os.system`/`child_process.exec`에 비신뢰 데이터 금지.
- [ ] 안전 API 사용(`yaml.safe_load`, `weights_only=True` 등).

## 인증 흐름 세부 (auth 추가)
- [ ] **OAuth·소셜 로그인 콜백**: state·PKCE·redirect_uri 를 세션에 묶어 정확히 일치로 확인하나. 우리 쪽이 인가 서버면 클라이언트 등록·코드 1회성·만료·클라이언트 묶음까지.
- [ ] **재설정·이메일 변경·계정 연결 토큰**: 사람·행동에 묶이고 1회용이며 만료되나. 이전 토큰·세션을 무효화하나.
- [ ] **로그아웃·비밀번호 변경·권한 회수 뒤** 기존 세션·리프레시 토큰이 계속 통하지 않나.
- [ ] **JWT**: 서명 검증 없이 decode 만 하지 않나. 알고리즘을 서버가 고정하고 aud·iss·exp 를 확인하나.
- [ ] **웹훅·외부 콜백**: 서명(HMAC)을 상수 시간 비교로 확인하나. cron·내부 전용 경로가 비밀값 없이 열려 있지 않나.
- [ ] **Host·X-Forwarded-***: 재설정 링크·콜백 주소·테넌트 선택이 요청 헤더로 바뀌지 않나.

## 브라우저 쪽 (client)
- [ ] **DOM XSS**: URL 조각·`window.name`·메시지·저장소 값이 `innerHTML`·`dangerouslySetInnerHTML`·마크다운 렌더·`javascript:` 주소로 흐르나(출처와 실행 지점 둘 다 적기).
- [ ] **postMessage**: 받는 쪽이 정확한 origin 목록(필요하면 `event.source`)을 확인하나. 보내는 쪽이 민감 값을 `"*"` 로 보내지 않나. 부분 문자열·접두사 비교는 확인이 아니다.
- [ ] **열린 리다이렉트**: next·returnTo·redirect_to·callbackUrl 이 외부 주소·`javascript:` 로 갈 수 있나.
- [ ] **서비스 워커·브라우저 저장소**: 개인 화면을 계정 구분 없이 캐시하거나, 로그아웃·계정 전환 뒤 토큰·자료가 남아 다른 계정이 읽나.
- [ ] **사용자 HTML 임베드**: iframe `sandbox` 에 `allow-same-origin`+`allow-scripts` 를 같이 주지 않나(같이 주면 샌드박스가 풀린다).
- [ ] **클릭재킹**: 상태를 바꾸는 화면만 대상(읽기 전용 화면의 헤더 누락은 권고).

## 데이터 수명·파생 복사본 (lifecycle)
- [ ] **정책과 쿼리 불일치**: RLS 정책·서버 쿼리·서비스 키 클라이언트가 같은 조건을 쓰나(정책은 막는데 서버 경로가 우회).
- [ ] **파생 복사본**: 검색·알림·미리보기(OG)·캐시·로그·분석 복사본이 원본의 공개 범위 변경·삭제를 따라가나.
- [ ] **숨김·삭제·탈퇴**: 직접 조회·검색·관계 조회·복원·대기열 작업 경로가 지운 자료를 다시 보이거나 되살리지 않나.
- [ ] **내보내기·가져오기·서명 URL**: 항목마다 권한을 다시 확인하나. 서명 URL 이 정확한 객체·만료·대상에 묶이나.

## 업무 규칙 (logic)
- [ ] 단계 건너뛰기·되돌리기·끝난 흐름 재전송으로 같은 보상·승인을 두 번 받을 수 없나.
- [ ] 확인 뒤 따로 쓰기(check-then-act)가 원자적인가(트랜잭션·유니크 제약·조건부 UPDATE). 동시 요청으로 이중 적립·한도 초과가 되지 않나.
- [ ] 음수·0·아주 큰 값·소수·문자열 숫자로 수량·점수·금액 계산이 깨지지 않나. 마감·하루 한도의 경계 시각·시간대.
- [ ] 설정이 비었거나 외부 서비스가 실패했을 때 막는가(fail-closed).

## AI 기능 (ai)
- [ ] 프롬프트 주입 **자체는 위험이 아니다.** 남이 쓴 글·파일·검색 결과가 **다른 사람의** AI 맥락에 들어가 그 사람 권한으로 행동·노출을 일으키는 코드 지점을 본다.
- [ ] 모델 출력이 HTML·마크다운·주소·명령으로 이스케이프 없이 실행되지 않나.
- [ ] 모델이 고른 도구 인자를 서버가 다시 권한·값 확인 없이 DB·URL·파일로 보내지 않나(스키마는 모양만 보장한다).
- [ ] 시스템 프롬프트·맥락에 비밀값·다른 사용자 자료가 들어가 꺼낼 수 있지 않나. 대화 기록·임베딩·캐시 키가 계정 구분 없이 섞이지 않나.
- [ ] "이렇게 답하지 마" 같은 안내 문구는 통제가 아니다. 코드로 된 확인만 센다.

## 자원·요금 고갈 (cost)
- [ ] 로그인 없이·횟수 제한 없이 운영자 API 키로 AI·메일·문자·지도 API 를 부를 수 있지 않나. 한도가 IP·클라이언트 값처럼 바꿀 수 있는 값에만 걸리지 않았나.
- [ ] 본문·파일·개수 상한, 압축 해제·이미지 변환 뒤 크기 재확인, ReDoS, 로그인 전 비싼 일.
- [ ] 실패 재시도가 끝없이 이어지거나 잘못된 자료 하나가 대기열을 막지 않나.
- [ ] 실서버 부하 시험은 하지 않는다. 코드의 상한과 작은 로컬 시험으로만 판단한다. 요청한 본인만 느려지는 것은 위험이 아니다.

## 의존성·CI (supply)
- [ ] 잠금 파일이 있고 버전이 고정됐나. 설치 스크립트(postinstall)가 무엇을 실행하나. 실재하지 않거나 이름이 비슷한 패키지가 아닌가.
- [ ] GitHub Actions 가 외부 기여자 코드(`pull_request_target` 등)를 비밀값이 있는 상태로 실행하지 않나. 워크플로 입력이 셸에 그대로 들어가지 않나(env 로 받기).
- [ ] 오래된 버전 자체는 위험이 아니다. 누가 무엇을 바꿔 넣고 어디서 실행되는지까지 잇는다.

## 학교 앱 개인정보 (school)
학생·교사 개인정보를 다루는 앱이면 교육부 개인정보보호 자체점검표·개인정보위 점검항목 기준으로 본다(`dcheck scan` 이 Supabase 마이그레이션·설정에서 일부를 자동으로 찾고, 운영 절차는 `dcheck ops` 가 하나씩 안내한다).
- [ ] 비밀번호 기준 8자 이상·문자 조합을 **인증 서버 설정**에서 강제하나(화면 검사만으로는 우회된다. Supabase `minimum_password_length`·`password_requirements`).
- [ ] 주민번호 같은 고유식별정보는 수집하지 않거나 암호화 저장, 비밀번호는 일방향 해시(직접 저장 칸 금지).
- [ ] 업로드 버킷에 용량·형식 제한(`file_size_limit`·`allowed_mime_types`).
- [ ] 운영 항목(코드로 확정 불가 → 흔적만 보고): 관리자 2단계 인증, 미사용 자동 로그아웃, 로그인 실패 제한, 권한 변경·조회 기록 1년 보관, 퇴직·전보자 계정 삭제.
- [ ] 개인정보를 받으면 개인정보처리방침 공개(개인정보 보호법 제30조). 방침의 수집 항목·위탁(외부 AI 포함)이 실제 코드와 맞나.
- [ ] 판정 어휘: **확인한 위험 · 권고 · 미확인**으로 나누고, 통과에도 파일:라인 근거를 남긴다. 읽지 못한 DB·방침·권한은 미확인이지 실패도 통과도 아니다.

## 기본 노출 나머지 (always)
- [ ] "TODO: 권한", "FIXME: 검증" 같은 보안 관련 주석이 남았나.
- [ ] 디버그·개발 모드를 환경변수·쿼리·헤더로 운영에서 켤 수 있나. 시험·시드 계정이 운영에서 통하나.
- [ ] `/debug`·`/admin`·`/test`·`/metrics` 같은 경로가 보호 없이 열렸나. `.gitignore` 가 비밀값·업로드·로컬 설정을 덮나.
- [ ] 운영 오류 응답이 SQL 오류·내부 경로를 돌려주나.
- [ ] 표시만 보고 위험이라 하지 않는다. 그 값이 실제로 민감한지까지 따라간다.

## 판정 규율 (모든 항목)
경계(더 낮은 권한의 사람 → 넘은 통제 → 영향받는 자원)와 결과가 없으면 위험이 아니다. 확인한 위험에만 심각도, 미확인은 막힌 사실과 확인 방법, 다층 방어 누락은 권고. 보고 전 반박 패스. 상세는 보안 봇 정의의 증거 규율.

## 비밀유지·전송 (transport)
- [ ] HTTPS 강제, 쿠키 `HttpOnly`·`Secure`·`SameSite`.
- [ ] CORS 과허용 금지, CSRF 토큰(상태변경 요청).

---

## 교과서 공격 시도 가능성 (always · "막혔나"가 아니라 "이게 가능한가"를 능동적으로 시도)
변경 코드를 **공격자 시점**으로 본다. 각 항목을 "이 입력·이 경로로 ~를 할 수 있나?"로 자문하고, 가능하면 finding.
- [ ] **RLS 우회(Supabase 등)**: ① 새/변경 테이블에 RLS `enabled`이며 정책이 모든 작업(select/insert/update/delete)을 덮나(정책 0개 = 전부 차단이 아니라 `enabled` 없으면 anon 전체 접근) ② anon/authenticated 키로 **남의 행**을 읽거나 쓸 수 있나(`auth.uid()` 미적용 정책) ③ `service_role` 키가 클라이언트 번들·`NEXT_PUBLIC_*`·브라우저 노출 경로에 들어갔나(있으면 RLS 전체 무력화) ④ `security definer` 뷰/함수가 RLS를 우회시키나 ⑤ storage 버킷 정책이 공개인가.
- [ ] **IDOR/접근통제**: URL·바디의 id를 남의 것으로 바꿔 타인 리소스에 접근·수정 가능한가. 서버가 소유자/권한을 **매 요청** 재확인하나(클라 숨김만으로 끝나지 않나).
- [ ] **인증 우회**: 보호 라우트를 비로그인·만료토큰·역할변조로 통과 가능한가. 게이트가 클라 상태(store)만 보고 서버 재검증이 없나(→ `dcheck-server-gates` 규칙).
- [ ] **SQL/NoSQL injection**: 문자열 결합 쿼리에 입력이 들어가나. `or 1=1`·`$ne`·배열주입으로 깰 수 있나.
- [ ] **XSS**: 사용자 입력이 이스케이프 없이 DOM/HTML/마크다운/SVG로 렌더되나. 저장형(댓글·프로필)·반사형 모두.
- [ ] **SSRF**: 서버가 사용자 URL로 요청하나. `http://169.254.169.254`(클라우드 메타데이터)·내부망·`file://`로 우회 가능한가.
- [ ] **CSRF**: 상태변경이 GET이거나 토큰·SameSite 없이 되나. 쿠키 인증 + CORS 과허용 조합인가.
- [ ] **경로순회/업로드**: 파일명·경로 파라미터로 `../`·심볼릭링크·널바이트로 의도 밖 파일을 읽거나 쓰나.
- [ ] **역직렬화/RCE**: 비신뢰 입력이 `eval`/`Function`/`pickle`/`yaml.load`/템플릿 엔진/명령 실행으로 흐르나.
- [ ] **레이스/TOCTOU·비즈니스 로직**: 잔액·재고·쿠폰·권한 변경에 동시성/중복요청으로 음수·이중사용·권한획득이 되나.

## 바이브코딩 AI 단골 취약점 (always · LLM이 짠 코드가 반복적으로 흘리는 것)
"동작은 하는데 위험한" 패턴. AI 생성 코드에서 통계적으로 자주 나오므로 매번 능동 점검.
- [ ] **하드코딩 시크릿·키**: API키·DB비번·JWT시크릿·`service_role`이 코드/주석/예시/`.env.example` 실값/프론트 상수로 박혔나.
- [ ] **인증 빠진 엔드포인트**: 새 API 라우트·서버액션·엣지펑션에 인증·인가가 누락됐나(데모로 만들고 게이트를 안 닫음).
- [ ] **CORS `*` / 과허용**: `Access-Control-Allow-Origin: *` + credentials, 또는 모든 오리진 허용.
- [ ] **미검증 입력 그대로 사용**: 요청 바디·쿼리를 검증 없이 쿼리·파일경로·셸·리다이렉트·`dangerouslySetInnerHTML`로.
- [ ] **클라이언트로 비밀 누설**: 서버 전용 키·내부 로직·관리자 플래그가 클라 번들·API 응답·소스맵에.
- [ ] **과도 권한**: 서비스롤로 다 처리(최소권한 무시), 와일드카드 IAM, 모두에게 쓰기 허용 버킷·정책.
- [ ] **디버그·노출 표면**: 디버그 라우트·`/debug`·스택트레이스 응답·소스맵 배포·`.git`·`.env` 정적 서빙·콘솔에 토큰 로깅.
- [ ] **rate limit·무차별 방어 부재**: 로그인·OTP·포인트 적립 등에 시도제한·CAPTCHA·쿨다운 없음(어뷰즈 표면).
- [ ] **취약·악성 의존성(slopsquatting)**: 새 import 패키지가 **실재하나**(환각 패키지명 아닌가), 타이포스쿼팅 아닌가, 알려진 CVE 버전 아닌가. *(scan: osv-scanner + 패키지 존재 확인)*
- [ ] **안전하지 않은 기본값**: 검증 끈 설정(`rejectUnauthorized:false`·TLS 무시·`verify=False`), 예측가능 토큰(`Math.random()`로 비밀 생성), 약한 해시(md5/sha1 비번).
- [ ] **누락된 출력 인코딩·콘텐츠 타입**: 사용자 콘텐츠를 `text/html`로 서빙, 파일 다운로드에 `Content-Disposition` 누락.

> 자동화: 위 항목 중 기계로 잡히는 것(비밀값·injection 패턴·취약 의존성·실재하지 않는 패키지)은 `.claude/dcheck/security-scan.mjs`(dcheck scan + 깔려 있으면 semgrep·gitleaks·trufflehog·osv-scanner)가 먼저 훑고, 보안 봇이 그 결과와 위 목록의 판단을 합친다.

## 배포 표면 보안 (always · 바깥에서 주소만으로 보이는 것)
공개 주소를 바깥에서 훑으면(API 키 노출·보안 헤더·SSL·.env) 잡히는 항목. 웹앱을 만들거나 배포 설정을 바꾸면 **코드에 이 설정이 있는지** 본다(공개 주소가 있고 내 것이면 `dcheck scan --url <주소>` 로 실제로도 잰다).
- [ ] **보안 응답 헤더 6종**(`middleware.ts`/`next.config` headers/`vercel.json`에 설정):
  - `Content-Security-Policy`(없으면 가짜 로그인 폼 주입·XSS 표면. 사용자 HTML 앱을 srcdoc 임베드하는 플랫폼이면 리소스 지시어는 https: 허용·구조 지시어[frame-ancestors·object-src·base-uri·form-action·default-src]는 엄격하게), `Strict-Transport-Security`(HSTS), `X-Frame-Options: DENY`(또는 CSP frame-ancestors), `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`.
- [ ] **시크릿 외부 노출 0**: 빌드 산출물(`_next/`·소스맵)·`NEXT_PUBLIC_*`·HTML에 `service_role`·API 키·비밀이 박히지 않았나(클라엔 anon/publishable만). `.env`·`.git`·백업 파일이 정적 경로로 서빙되지 않나.
- [ ] **전송**: HTTPS 강제 + HTTP→HTTPS 리다이렉트, 유효 SSL 인증서.
- [ ] **`x-powered-by`·서버 버전 등 불필요한 핑거프린트** 최소화(선택, 정보 누수 축소).
- [ ] (보강) **성능·SEO 위생**: 응답 압축(gzip/brotli)·합리적 페이지 크기·Title/Meta/Viewport/OG/Canonical·법적 고지(개인정보·약관·연락처) 존재. 보안은 아니지만 신뢰도에 영향을 주니 공개 서비스면 함께 본다.

> 자동화: 공개 주소가 있으면 `dcheck scan --url <주소>` 가 보안 헤더·비밀값 노출·TLS·`.env`/`.git` 노출을 읽기 요청으로 잰다. 코드만 있으면 보안 봇이 헤더 설정 코드가 있는지 본다. 헤더가 빠졌다는 것만으로 위험이라고 하지 않는다(권고).

---
*새 취약 패턴을 겪으면 이 파일에 한 줄 더한다. 같은 실수를 두 번 하지 않는 가장 싼 방법이다.*

## Supabase RLS deny-all 사각 (실제로 겪은 사고)
RLS를 deny-all로 켜도 anon 키(공개값)로 데이터가 샐 수 있다. RLS는 **직접 테이블 접근만** 막는다.
- **뷰**: `security_invoker=on`이 없으면 소유자(postgres) 권한으로 실행돼 **RLS 우회**. Supabase 기본권한이 public 객체 SELECT를 anon/authenticated에 부여 → `GET /rest/v1/<view>`로 전 회원 PII·잔액 조회.
- **SECURITY DEFINER 함수**: 기본 EXECUTE가 anon/PUBLIC → `POST /rest/v1/rpc/<fn>`로 정의자 권한 데이터 변조. `grant execute ... to service_role`은 추가일 뿐 anon을 안 막음.
- **해법(앱이 service_role만 쓰면)**: `alter view <v> set (security_invoker=on)`; `revoke all on all tables/sequences in schema public from anon, authenticated`; `revoke execute on all functions ... from anon, authenticated, public`; `alter default privileges in schema public revoke ...`(미래 객체) + service_role에 grant.
- **검증**: anon 키로 `GET /rest/v1/<view>`·`POST /rest/v1/rpc/<fn>` → `42501 permission denied`여야 정상.


---
출처: 판정 규율과 분류 일부는 cloudflare/security-audit-skill(MIT)의 기준을 우리말로 옮겨 다듬었다. 고지는 도름스체크 저장소 `audit/THIRD-PARTY-NOTICE.md` 에 있다.
