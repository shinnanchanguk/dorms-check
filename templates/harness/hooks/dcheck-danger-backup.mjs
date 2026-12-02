#!/usr/bin/env node
// 도름스체크 하네스 훅(PreToolUse · Bash): 되돌리기 어려운 명령 앞에 안전장치를 둔다.
//  - 깃 기록을 덮는 명령(강제 올리기 · reset --hard · rebase · amend · 강제 버리기): 지금 상태를 가지로 남기고 그대로 진행.
//  - DB 를 지우는 명령(DROP · TRUNCATE · 조건 없는 DELETE): 사람에게 물어본다(이 훅은 운영 DB 인지 알 수 없다).
// 판정에 실패하면 통과시킨다. 이 저장소 안에서만 돈다(.claude/settings.json).
import { readFileSync } from 'node:fs';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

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
  if (new RegExp(g + String.raw`push\b[^\n;&|]{0,300}(--force\b|--force-with-lease|\s-f\b|\s\+\S)`).test(cmd)) return 'git';
  if (new RegExp(g + String.raw`(reset\s+--hard|commit\b[^\n;&|]{0,200}--amend|rebase\b|branch\s+-D\b|checkout\s+--\s+\.|checkout\s+-f\b|restore\s+\.|clean\s+-[a-z]*f)`).test(cmd)) return 'git';
  const client = /\b(psql|mysql|mariadb|sqlite3|mongosh|supabase\s+db|prisma\s+db\s+execute)\b/i.test(cmd);
  const destroy = /\b(drop\s+(table|database|schema)\b|truncate\s+(table\s+)?\w|delete\s+from\s+["\w.]+\s*(;|"|'|$)|delete\s+from\s+["\w.]+\s+where\s+(1\s*=\s*1|true)\b)/i.test(cmd);
  if (client && destroy) return 'db';
  return null;
}

let kind = null, cwd = process.cwd();
try {
  const data = JSON.parse(readFileSync(0, 'utf8') || '{}');
  if (data.tool_name === 'Bash') kind = classify(data.tool_input?.command);
  if (typeof data.cwd === 'string' && data.cwd) cwd = data.cwd;
} catch { kind = null; }

if (kind === 'git') {
  try {
    // 저장소 설정이 git 을 부를 때 다른 명령을 돌리지 못하게 끄고 부른다.
    const safe = ['-c', 'core.fsmonitor=', '-c', `core.hooksPath=${os.devNull}`, '-c', 'core.pager=cat'];
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
    const name = `backup/dcheck-${stamp}`;
    const gitExe = findGit(cwd);
    const r = gitExe ? spawnSync(gitExe, [...safe, 'branch', name], { cwd, encoding: 'utf8', timeout: 10000, windowsHide: true, shell: false }) : { error: new Error('git 없음') };
    if (!r.error && r.status === 0) process.stderr.write(`[도름스체크 하네스] 지금 상태를 ${name} 가지로 남겼어요. 되돌리려면: git reset --hard ${name}\n`);
    else process.stderr.write('[도름스체크 하네스] 깃 기록을 덮는 명령이에요. 돌아올 가지를 만들지 못했으니(깃 저장소가 아니거나 커밋이 없음) 먼저 확인하세요.\n');
  } catch { /* 통과 */ }
  process.exit(0);
}
if (kind === 'db') {
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'ask',
      permissionDecisionReason: '[도름스체크 하네스] DB 자료를 지우는 명령이에요(DROP · TRUNCATE · 조건 없는 DELETE). 운영 DB 라면 되돌릴 수 없어요. 개발용 DB 이거나, 그 표를 먼저 따로 저장해 뒀을 때만 허용하세요.',
    },
  }));
  process.exit(0);
}
process.exit(0);
