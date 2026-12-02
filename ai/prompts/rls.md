# ai-review 지시문: 데이터 접근(RLS) 정합성 (code.rls.anon-read)

## 무엇을 확인하나요
런타임 프로브(`checks/runtime/rls-probe.js`)가 이미 공개 anon 키로 실제 미인증 SELECT를 보내 "익명 사용자가 개인정보 행을 읽을 수 있는지"를 실측합니다. 그 실측이 이 항목의 1차 판정이며 권위를 가집니다. 이 지시문은 코드(RLS 정책)를 읽어 실측을 보강하는 역할이에요. 런타임 프로브가 닿지 못한 부분(로그인해야 보이는 테이블, 쓰기 정책, 서버 전용 키 사용)을 코드에서 확인해 정책 정합성을 판단하세요.

## 어디를 봐야 하나요
- Supabase 마이그레이션·SQL: `supabase/migrations/*.sql`, 프로젝트의 `*.sql`에서 `enable row level security`, `create policy` 문을 찾습니다.
- 개인정보가 담긴 테이블(users·profiles·students·messages 등)에 RLS가 켜져 있는지, 정책이 `auth.uid()` 등으로 본인·권한자만 읽도록 제한하는지 확인합니다.
- 클라이언트 코드에 `service_role` 키가 브라우저로 내려가지 않는지(`checks/static/client-bundle.js`의 신호와 함께) 확인합니다.
- 스캔 결과 `.dorms-check/scan.json`의 `code.rls.anon-read` 항목 `evidence`(readableTables·piiLeaks·swaggerStatus)를 근거로 봅니다.

## 놓치기 쉬운 자리 (운영에서 실제로 새던 곳)
RLS 가 켜져 있어도 아래 길로는 새요. 표의 정책만 보고 pass 하지 말고 하나씩 확인하세요.
- **뷰(view)**: RLS 를 켠 표를 읽는 뷰는 만든 사람 권한으로 돌아요. `security_invoker = true` 가 없으면 뷰로 표 전체가 읽힙니다.
- **`security definer` 함수**: 함수 안의 조회는 RLS 를 타지 않아요. 함수가 부른 사람의 자격을 스스로 확인하는지, 실행 권한을 `public`·`anon`·`authenticated` 에서 거두고(`revoke execute`) 필요한 역할에만 줬는지 봅니다. 함수를 새로 만들면 실행 권한이 기본으로 모두에게 열려 있고, `authenticated` 에 남겨 두면 로그인만 한 누구나 부를 수 있어요.
- **본인 줄 UPDATE 정책**: `using (auth.uid() = id)` 만 있으면 같은 줄의 역할·점수·승인 여부·가입일 칸도 본인이 바꿀 수 있어요. 바꿔도 되는 칸만 열려 있는지(칸 단위 권한·트리거·서버 전용 함수) 확인합니다.
- **백업·임시 표**: `_backup`·`_old`·`_copy` 같은 표가 public 스키마에 RLS 없이 남아 있지 않은지 봅니다. 원래 표를 잠가도 사본으로 읽혀요.
- **공개 읽기 정책의 범위**: 목록에 쓰려고 연 공개 정책이 그 줄의 이메일·권한 칸까지 내주지 않는지 봅니다. 줄을 여는 정책은 칸을 가리지 못해요.
- **잠근 내용의 다른 출구**: 잠근 본문이 공개 표의 다른 칸, 외부 연동 응답, 모두가 함께 쓰는 보관(캐시)에 복사돼 있지 않은지 봅니다.
- **`not in (select …)`**: 하위 조회에 NULL 이 하나라도 있으면 결과가 '모름'이 돼요. 정책 안에서는 보여야 할 줄이 사라지고, 함수 안의 `if … not in … then` 거절이나 CHECK 제약에서는 막아야 할 요청이 지나갑니다. `not exists` 로 바꿔야 해요.

## pass / fail / na 판정 기준
- **fail**: 런타임 프로브가 개인정보 컬럼 유출을 실측했거나(이 경우 그대로 fail 확정), 코드에서 개인정보 테이블에 RLS가 꺼져 있거나 정책이 익명 읽기를 허용합니다. **실측된 유출을 코드 리뷰만으로 pass로 뒤집지 마세요.**
- **pass**: 런타임 프로브가 유출 없음으로 나오고, 코드에서도 개인정보 테이블에 RLS가 켜져 있으며 정책이 본인·권한자만 읽도록 제한합니다.
- **na**: Supabase를 쓰지 않는 앱이거나 데이터베이스에 개인정보 테이블이 없습니다(공개 콘텐츠만 다루는 정적 앱 등).

## 증거 남기기 (증거 없는 pass 금지)
`파일:라인` 또는 실제로 실행한 커맨드와 그 출력으로 남기세요. 예:
- `supabase/migrations/0002_rls.sql:14, profiles·messages 테이블 enable RLS + auth.uid() 본인만 select 정책 확인`
- 실측 요약: `anon 키로 /rest/v1/profiles SELECT 요청 → 401 (rls-probe 결과와 일치)`

## 결과 기록
`answers.json`에 아래 형식으로 적고 `dcheck judge --in answers.json`으로 병합하세요.
```json
{ "code.rls.anon-read": { "status": "pass", "evidence": "supabase/migrations/0002_rls.sql:14 profiles·messages RLS 켬 + auth.uid() 정책, 런타임 프로브 유출 0" } }
```
