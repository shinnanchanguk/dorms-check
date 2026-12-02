#!/usr/bin/env node
// 도름스체크 하네스 훅(Stop): 이번 대화에서 실행되는 코드를 바꿨는데 보안 점검 봇을 한 번도 띄우지 않았으면,
// 마치기 전에 한 번 알려 준다(대화마다 한 번만). 글 · 설정만 바꾼 대화는 조용히 지나간다.
// 판정에 실패하면 아무것도 하지 않는다. 이 저장소 안에서만 돈다(.claude/settings.json).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// 마지막 점검 뒤에 코드를 또 바꿨으면 다시 알린다. 셸 명령으로 고친 파일 · 다른 에이전트가 고친 파일은 여기서 보이지 않는다(보조 장치).
const CODE = new Set(['.html', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.go', '.rs', '.java', '.rb', '.php', '.swift', '.kt', '.vue', '.svelte', '.sql', '.cs', '.dart']);
const EDIT = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const SPAWN = new Set(['Task', 'Agent', 'Workflow']);
const BOT = /dcheck-security-bot|security-bot|security-deep-review|보안 점검 봇/;

try {
  const data = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
  if (data.stop_hook_active) process.exit(0);
  const sid = String(data.session_id || '').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 80);
  const tp = data.transcript_path;
  if (!sid || typeof tp !== 'string') process.exit(0);
  const st = fs.statSync(tp);
  if (!st.isFile() || st.size > 200 * 1024 * 1024) process.exit(0);
  let uid = 'u'; try { uid = String(os.userInfo().uid); } catch { /* 그대로 */ }
  const flagDir = path.join(os.tmpdir(), 'dcheck-harness-' + uid);
  const flag = path.join(flagDir, 'reminded-' + sid);
  if (fs.existsSync(flag)) process.exit(0);

  let changed = false, reviewed = false;
  for (const line of fs.readFileSync(tp, 'utf8').split('\n')) {
    if (!line || (!line.includes('"tool_use"'))) continue;
    let obj; try { obj = JSON.parse(line); } catch { continue; }
    const content = obj?.message?.content;
    if (!Array.isArray(content)) continue;
    for (const b of content) {
      if (!b || b.type !== 'tool_use') continue;
      const input = b.input && typeof b.input === 'object' ? b.input : {};
      if (EDIT.has(b.name)) {
        const fp = String(input.file_path || input.notebook_path || '').toLowerCase();
        // 하네스 자신의 파일(.claude/)을 고친 것은 앱 코드 변경으로 치지 않는다.
        if (CODE.has(path.extname(fp)) && !/[\\/]\.claude[\\/]/.test(fp)) { changed = true; reviewed = false; }
      } else if (SPAWN.has(b.name)) {
        let blob = ''; try { blob = JSON.stringify(input); } catch { /* 무시 */ }
        if (BOT.test(blob)) reviewed = true;
      }
    }
  }
  if (!changed || reviewed) process.exit(0);
  fs.mkdirSync(flagDir, { recursive: true, mode: 0o700 });
  const fd = fs.lstatSync(flagDir);
  if (fd.isSymbolicLink() || (typeof process.getuid === 'function' && fd.uid !== process.getuid())) process.exit(0);
  fs.writeFileSync(flag, '', { flag: 'wx', mode: 0o600 });
  process.stdout.write(JSON.stringify({
    decision: 'block',
    reason: '[도름스체크 하네스] 이번 대화에서 코드를 바꿨는데 보안 점검을 받지 않았어요. 마치기 전에 dcheck-security-bot 을 새 에이전트로 띄워 주세요. 봇에게는 바뀐 파일 목록과 저장소 경로만 주고, 무엇을 왜 고쳤는지는 적지 않아요(.claude/rules/dcheck-security-always.md). 실제로는 글 · 설정만 바꿨다면 그대로 마쳐도 돼요. 이 알림은 대화마다 한 번만 떠요.',
  }));
} catch { /* 통과 */ }
process.exit(0);
