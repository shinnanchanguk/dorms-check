#!/usr/bin/env node
// 도름스체크 하네스 훅(PreToolUse · Bash): 되돌리기 어려운 명령 앞에 안전장치를 둔다.
//  - 커밋을 버리는 깃 명령(강제 올리기 · reset --hard · branch -D): 지금 커밋을 가지로 남기고, 커밋 안 한 변경이 있으면
//    그것도 따로 가지로 남긴 뒤 그대로 진행한다. 남긴 가지 이름은 사용자와 AI 에게 알린다.
//  - 작업 중인 파일을 버리는 명령(checkout -- . · restore . · checkout -f): 커밋 안 한 변경을 가지로 남기고 진행한다.
//  - 추적되지 않는 파일까지 지우는 명령(clean -f)과 DB 를 지우는 명령: 남겨 둘 방법이 없어 사람에게 묻는다.
// 판정에 실패하면 통과시킨다. 이 저장소 안에서만 돈다(.claude/settings.json).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';

// git 은 PATH 에서 절대 경로로 찾는다. 저장소 안의 파일 · 상대 경로 항목은 쓰지 않는다(윈도우는 현재 폴더의 git.exe 를 먼저 실행한다).
function findGit(cwd) {
  const win = process.platform === 'win32';
  let rootReal = cwd; try { rootReal = fs.realpathSync(cwd); } catch { /* 그대로 */ }
  const norm = p => (win ? p.toLowerCase() : p);
  const inside = p => norm(p) === norm(rootReal) || norm(p).startsWith(norm(rootReal) + path.sep);
  for (const dir of String(process.env.PATH || process.env.Path || '').split(path.delimiter)) {
    if (!dir || !path.isAbsolute(dir)) continue;
    for (const ext of win ? ['.exe', '.com'] : ['']) {
      const cand = path.join(dir, 'git' + ext);
      try { const real = fs.realpathSync(cand); if (fs.statSync(real).isFile() && !inside(real) && !inside(cand)) return cand; } catch { /* 없음 */ }
    }
  }
  return null;
}

function classify(cmd) {
  if (typeof cmd !== 'string' || !cmd.trim() || cmd.length > 20000) return null;
  const g = String.raw`git\s+(?:-C\s+\S+\s+)?[^\n;&|]{0,300}`;
  if (new RegExp(g + String.raw`clean\s+-[a-z]*f`).test(cmd)) return 'clean';
  if (new RegExp(g + String.raw`push\b[^\n;&|]{0,300}(--force\b|--force-with-lease|\s-f\b|\s\+\S)`).test(cmd)) return 'push';
  if (new RegExp(g + String.raw`(reset\s+--hard|branch\s+-D\b|checkout\s+--\s+\.|checkout\s+-f\b|restore\s+\.)`).test(cmd)) return 'git';
  const client = /\b(psql|mysql|mariadb|sqlite3|mongosh|supabase\s+db|prisma\s+db\s+execute)\b/i.test(cmd);
  const destroy = /\b(drop\s+(table|database|schema)\b|truncate\s+(table\s+)?\w|delete\s+from\s+["\w.]+\s*(;|"|'|$)|delete\s+from\s+["\w.]+\s+where\s+(1\s*=\s*1|true)\b)/i.test(cmd);
  if (client && destroy) return 'db';
  if (/\bsupabase\s+db\s+reset\b|\bprisma\s+migrate\s+reset\b|\bprisma\s+db\s+push\b[^\n;&|]{0,200}--force-reset/i.test(cmd)) return 'db';
  return null;
}

const out = obj => process.stdout.write(JSON.stringify(obj));
const ask = reason => out({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: reason } });
const tell = text => out({ systemMessage: text, hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: text } });

let kind = null, cwd = process.cwd();
try {
  const data = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
  if (data.tool_name === 'Bash') kind = classify(data.tool_input?.command);
  if (typeof data.cwd === 'string' && data.cwd) cwd = data.cwd;
  // git -C <경로> 로 다른 저장소를 가리키면 그 저장소에 가지를 남긴다.
  const c = String(data.tool_input?.command || '').match(/\bgit\s+-C\s+("[^"]{1,300}"|'[^']{1,300}'|[^\s;&|]{1,300})/);
  if (kind && c) { const p = path.resolve(cwd, c[1].replace(/^["']|["']$/g, '')); try { if (fs.statSync(p).isDirectory()) cwd = p; } catch { /* 그대로 */ } }
} catch { kind = null; }

if (kind === 'db') {
  ask('[도름스체크 하네스] DB 자료를 지우는 명령이에요(DROP · TRUNCATE · 조건 없는 DELETE · reset). 운영 DB 라면 되돌릴 수 없어요. 개발용 DB 이거나, 그 표를 먼저 따로 저장해 뒀을 때만 허용하세요.');
} else if (kind === 'clean') {
  ask('[도름스체크 하네스] 깃이 모르는 새 파일까지 지우는 명령이에요(git clean). 지워진 파일은 깃으로 되살릴 수 없어요. 지워도 되는 파일인지 확인한 뒤에만 허용하세요.');
} else if (kind === 'git' || kind === 'push') {
  try {
    const gitExe = findGit(cwd);
    // 저장소 설정이 git 을 부를 때 다른 명령을 돌리지 못하게 끄고 부른다.
    const safe = ['-c', 'core.fsmonitor=', '-c', `core.hooksPath=${os.devNull}`, '-c', 'core.pager=cat'];
    const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_AUTHOR_NAME: 'dcheck-harness', GIT_AUTHOR_EMAIL: 'dcheck-harness@localhost', GIT_COMMITTER_NAME: 'dcheck-harness', GIT_COMMITTER_EMAIL: 'dcheck-harness@localhost' };
    const git = (...a) => (gitExe ? spawnSync(gitExe, [...safe, ...a], { cwd, encoding: 'utf8', timeout: 15000, windowsHide: true, shell: false, env }) : { status: 1, stdout: '', stderr: '' });
    const stamp = new Date().toISOString().replace(/[-:.]/g, '').replace('T', '-').slice(0, 19) + '-' + randomBytes(2).toString('hex');
    const made = [];
    const branch = (name, at) => { const r = git('branch', name, at); if (r.status === 0) made.push(name); return r.status === 0; };
    const head = branch(`backup/dcheck-${stamp}`, 'HEAD');
    // 커밋 안 한 변경(깃이 아는 파일)은 따로 커밋으로 묶어 가지로 남긴다. 작업 폴더는 건드리지 않는다.
    const wip = String(git('stash', 'create', 'dcheck-harness backup').stdout || '').trim();
    const wipOk = /^[0-9a-f]{7,64}$/.test(wip) && branch(`backup/dcheck-${stamp}-wip`, wip);
    if (kind === 'push') {
      const up = String(git('rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}').stdout || '').trim();
      if (/^[\w./-]{1,200}$/.test(up) && !up.startsWith('-')) branch(`backup/dcheck-${stamp}-remote`, up);
    }
    const untracked = String(git('ls-files', '--others', '--exclude-standard').stdout || '').split('\n').filter(Boolean).length;
    if (made.length) {
      const lines = [`[도름스체크 하네스] 되돌리기 어려운 깃 명령이라 돌아올 자리를 남겼어요: ${made.join(', ')}`];
      if (head) lines.push(`커밋을 되돌리려면: git reset --hard backup/dcheck-${stamp}`);
      if (wipOk) lines.push(`커밋 안 한 변경을 되살리려면: git checkout backup/dcheck-${stamp}-wip -- .`);
      if (kind === 'push' && made.some(n => n.endsWith('-remote'))) lines.push(`원격에 있던 커밋은 backup/dcheck-${stamp}-remote 에 남겼어요.`);
      if (untracked) lines.push(`깃이 모르는 새 파일 ${untracked}개는 가지에 담기지 않았어요(이 명령으로는 보통 지워지지 않아요).`);
      tell(lines.join('\n'));
    } else {
      ask('[도름스체크 하네스] 깃 기록이나 작업 중인 파일을 버리는 명령인데, 돌아올 가지를 만들지 못했어요(깃 저장소가 아니거나 커밋이 아직 없어요). 잃어도 되는지 확인한 뒤에만 허용하세요.');
    }
  } catch { /* 통과 */ }
}
process.exit(0);
