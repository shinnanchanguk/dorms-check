#!/usr/bin/env node
// 도름스체크 하네스 훅(PreToolUse · Bash): 비밀값을 클립보드나 네트워크로 내보내는 명령을 막는다.
// 새어 나간 비밀값은 되돌릴 수 없어서, 이 한 가지만 실제로 막는다(종료 코드 2 + 안내).
// 판정에 실패하면 통과시킨다(작업을 멈추게 하지 않는다). 이 저장소 안에서만 돈다(.claude/settings.json).
import { readFileSync } from 'node:fs';

function verdict(cmd) {
  if (typeof cmd !== 'string' || !cmd.trim() || cmd.length > 20000) return null;
  const low = cmd.toLowerCase();
  const sink = /(^|[\s;&|(])(pbcopy|clip(\.exe)?|xclip|xsel|wl-copy|set-clipboard|curl|wget|nc|ncat|netcat|invoke-webrequest|invoke-restmethod|iwr|irm)(\s|<|$)/.test(low);
  if (!sink) return null;
  if (low.includes('-----begin')) return '개인 키 블록';
  if (/:\/\/[^/@\s:]{1,200}:[^/@\s]{1,200}@/.test(cmd)) return '비밀번호가 든 접속 주소';
  if (/(sk-[A-Za-z0-9]{12,}|sk_live_[A-Za-z0-9]{8,}|rk_live_[A-Za-z0-9]{8,}|gh[pou]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|sbp_[A-Za-z0-9]{20,}|sb_secret_[A-Za-z0-9_-]{10,}|A[KS]IA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|glpat-[A-Za-z0-9_-]{16,}|npm_[A-Za-z0-9]{30,})/.test(cmd)) return 'API 키 또는 토큰';
  if (/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/.test(cmd)) return 'JWT 토큰';
  if (/authorization:\s*bearer\s+[a-z0-9._-]{10,}/.test(low)) return 'Authorization 토큰';
  const kv = cmd.match(/(?:api[_-]?key|secret|token|password|passwd|access[_-]?key|private[_-]?key|client[_-]?secret)["']?\s*[:=]\s*["']?([A-Za-z0-9/_+.$-]{12,})/i);
  if (kv && !kv[1].startsWith('$')) return '키=값 모양의 비밀값';
  if (/(\s-u\s+|\s--user[=\s]+)[^\s:$]{1,100}:[^\s$]{3,}/.test(cmd)) return '아이디:비밀번호';
  // 예시 파일(.env.example 등)은 보통 가짜 값이라 뺀다.
  const real = cmd.replace(/\.env\.(example|sample|template|dist)\b/gi, '.envexample');
  if (/(<\s*[^\s|>;]{0,200}\.(env|pem|npmrc)\b|\b(cat|type|get-content)\s+[^\s|;]{0,200}\.(env|pem|npmrc)\b|@[^\s]{0,200}\.(env|pem)\b|\b(id_rsa|id_ed25519|\.pgpass)\b|[\\/]\.aws[\\/]credentials\b|[\\/]\.ssh[\\/]id_)/i.test(real)) return '비밀값 파일(.env · 키 파일)을 읽어 내보냄';
  return null;
}

let reason = null;
try {
  const data = JSON.parse(readFileSync(0, 'utf8') || '{}');
  if (data.tool_name === 'Bash') reason = verdict(data.tool_input?.command);
} catch { reason = null; }

if (reason) {
  process.stderr.write(`[도름스체크 하네스] 이 명령은 비밀값(${reason})을 클립보드나 바깥으로 내보내려 해서 막았어요. 새어 나간 값은 되돌릴 수 없어요.
대신 이렇게 하세요:
 1) 값을 보여 줘야 하면 앞 네 글자만 남기고 가리기
 2) 값 대신 그 값이 든 파일 경로나 설정 화면 위치를 알려 주기
 3) 서비스에 값을 넣어야 하면 그 서비스의 공식 명령이나 화면에 사용자가 직접 넣게 하기
정말 필요한 정상 요청이라면 사용자에게 이유를 설명하고 사용자가 직접 실행하게 하세요.\n`);
  process.exit(2);
}
process.exit(0);
