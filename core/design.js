// 사전 설계(dcheck design): 앱을 만들기 전에 정할 것을 갈래별로 묻고, 선생님 결정과 "만들면서 지킬 것"을
// .dorms-check/DESIGN.md 로 정리한다. 이미 만든 앱이면 코드가 그 결정과 다른 곳을 짚는다(권고, 강제 아님).
// 앱 소스는 바꾸지 않는다. 결정 파일은 남의 저장소가 심어 둘 수 있으니 읽을 때 다시 검증한다.
import fs from 'node:fs';
import path from 'node:path';
import { DESIGN_GROUPS, DESIGN_ITEMS } from '../catalog/design.js';
import { walk, readJsonSafe } from './util.js';
import { sqlFiles } from '../checks/static/supabase-sql.js';
import { cleanReason } from './school-ops.js';
import { redactString } from './redact.js';
import { readJsonCapped } from './cost.js';

export const DESIGN_DECISIONS_FILE = 'design-decisions.json';
const CODE_EXT = ['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.vue', '.svelte', '.astro', '.html'];
const MAX_BYTES = 2 * 1024 * 1024;
const TOTAL_BYTES = 48 * 1024 * 1024;

function readCapped(p) {
  try {
    const st = fs.lstatSync(p);
    if (!st.isFile() || st.size > MAX_BYTES) return '';
    return fs.readFileSync(p, 'utf8');
  } catch { return ''; }
}

export function designItem(id) { return DESIGN_ITEMS.find(i => i.id === id) || null; }

export function readDesignDecisions(stateDir) {
  const j = readJsonCapped(path.join(stateDir, DESIGN_DECISIONS_FILE));
  return j && typeof j === 'object' && !Array.isArray(j) ? j : {};
}

export function makeDesignDecision({ id, choice, reason }) {
  const item = designItem(id);
  if (!item) return { ok: false, reason: `알 수 없는 항목: ${cleanReason(id)} (dcheck design 으로 목록 확인)` };
  if (!Object.hasOwn(item.choices, choice)) return { ok: false, reason: `${id} 의 --choice 는 ${Object.keys(item.choices).join('|')} 중 하나` };
  const r = cleanReason(reason);
  if (item.choices[choice].reasonRequired && r.length < 4) return { ok: false, reason: '이 선택은 이유(--reason)를 함께 적어 주세요.' };
  return { ok: true, value: { choice, reason: r, at: new Date().toISOString() } };
}

function validDecision(item, d) {
  if (!d || typeof d !== 'object' || typeof d.choice !== 'string' || !Object.hasOwn(item.choices, d.choice)) return null;
  const reason = typeof d.reason === 'string' ? cleanReason(d.reason) : '';
  if (item.choices[d.choice].reasonRequired && reason.length < 4) return null;
  return { choice: d.choice, reason, at: typeof d.at === 'string' ? cleanReason(d.at).slice(0, 40) : '', label: item.choices[d.choice].label, keep: item.choices[d.choice].keep };
}

// 코드 흔적(있을 수 있다는 뜻이지 증명이 아니다).
const SIGNALS = {
  personalColumns: ['sql', /\b(student_name|real_name|full_name|birth(day|_date)?|phone(_number)?|student_no|student_number|grade_score|address)\b/i],
  personalInputs: ['code', /name=["'](phone|tel|birth|birthday|address|student_?no)["']|type=["']tel["']/i],
  uploads: ['code', /\.storage\s*\.from\([^)]*\)\s*\.upload\(|type=["']file["']|\bput\(\s*[^,]+,\s*file\b/i],
  publicSecret: ['code', /\b(NEXT_PUBLIC|VITE|PUBLIC|EXPO_PUBLIC)_[A-Z0-9_]*(SERVICE_ROLE|SECRET|PRIVATE|OPENAI|ANTHROPIC|GEMINI)[A-Z0-9_]*\b/],
  polling: ['code', /setInterval\s*\(\s*(async\s*)?\(?[^)]*\)?\s*=>\s*\{?[^}]{0,200}\b(fetch|\.from\(|\.rpc\(|refetch|reload|load\w*)\s*\(|refreshInterval\s*:|refetchInterval\s*:/],
  login: ['code', /\.auth\.(signInWithPassword|signUp|signInWithOtp|signInWithOAuth)\b|next-auth|@clerk\/|signIn\(/],
  sheetDb: ['code', /sheets\.googleapis\.com|script\.google\.com\/macros|google-spreadsheet|lowdb|better-sqlite3|node-json-db/],
  ai: ['code', /from\s+['"](openai|@anthropic-ai\/sdk|@google\/generative-ai|@google\/genai|ai)['"]|api\.openai\.com|api\.anthropic\.com|generativelanguage\.googleapis\.com/],
};

export function designSignals(root) {
  const out = Object.fromEntries(Object.keys(SIGNALS).map(k => [k, null]));
  let budget = TOTAL_BYTES;
  const scan = (files, kind) => {
    for (const f of files) {
      if (budget <= 0) break;
      const text = readCapped(f);
      budget -= text.length;
      for (const [k, [where, re]] of Object.entries(SIGNALS)) {
        if (out[k] || where !== kind) continue;
        const m = text.match(re);
        if (m) out[k] = { file: cleanReason(path.relative(root, f)), match: cleanReason(redactString(m[0])).slice(0, 80) };
      }
    }
  };
  scan(sqlFiles(root), 'sql');
  scan(walk(root, { exts: CODE_EXT, maxFiles: 6000 }), 'code');
  const vj = readJsonSafe(path.join(root, 'vercel.json'));
  out.vercel = vj ? { hasRegions: Array.isArray(vj.regions) && vj.regions.length > 0, crons: Array.isArray(vj.crons) ? vj.crons.length : 0 } : null;
  let wf = 0;
  for (const f of walk(path.join(root, '.github', 'workflows'), { exts: ['.yml', '.yaml'], maxFiles: 200 })) if (/^\s*-?\s*cron:/m.test(readCapped(f))) wf++;
  out.workflowCrons = wf;
  out.codeFound = walk(root, { exts: CODE_EXT, maxFiles: 50 }).length > 0;
  return out;
}

// 결정과 코드가 다른 곳. 결정을 내린 항목만 본다.
export function designDrift(decisions, s) {
  const out = [];
  const d = id => decisions[id]?.choice;
  const at = sig => sig ? ` (${sig.file}: ${sig.match})` : '';
  if (['none', 'minimal'].includes(d('data.collect'))) {
    const sig = s.personalColumns || s.personalInputs;
    if (sig) out.push({ id: 'data.collect', note: `사람 정보를 거의 받지 않기로 했는데 이름·생년월일·전화 같은 칸이 보여요${at(sig)}` });
  }
  if (d('data.uploads') === 'no' && s.uploads) out.push({ id: 'data.uploads', note: `파일을 올리지 않기로 했는데 올리기 코드가 보여요${at(s.uploads)}` });
  if (d('data.ai') === 'no' && s.ai) out.push({ id: 'data.ai', note: `AI 를 쓰지 않기로 했는데 AI 호출 흔적이 보여요${at(s.ai)}` });
  if (d('auth.login') === 'none' && s.login) out.push({ id: 'auth.login', note: `로그인 없이 쓰기로 했는데 로그인 코드가 보여요${at(s.login)}` });
  if (s.publicSecret) out.push({ id: 'auth.secrets', note: `브라우저에 실리는 변수 이름에 비밀값처럼 보이는 것이 있어요${at(s.publicSecret)}` });
  if (d('data.collect') === 'none' && d('data.ai') === 'raw') out.push({ id: 'data.ai', note: '사람 정보를 받지 않기로 했는데 AI 에는 그대로 보내기로 했어요. 둘 중 하나를 다시 정해 주세요' });
  if (d('data.students') === 'under14' && d('auth.login') === 'everyone') out.push({ id: 'data.students', note: '만 14세 미만 학생도 로그인하게 했어요. 보호자 동의 절차를 함께 만들거나, 로그인 없이 쓰는 방식을 먼저 검토해 주세요' });
  if (['manual', 'push'].includes(d('cost.refresh')) && s.polling) out.push({ id: 'cost.refresh', note: `몇 초마다 묻지 않기로 했는데 주기 조회 코드가 보여요${at(s.polling)}` });
  const crons = (s.vercel?.crons || 0) + (s.workflowCrons || 0);
  if (d('cost.store') === 'supabase' && s.sheetDb) out.push({ id: 'cost.store', note: `Supabase 에 저장하기로 했는데 구글 시트·파일 저장 흔적이 보여요${at(s.sheetDb)}` });
  if (['school', 'grade'].includes(d('cost.peak')) && d('cost.store') === 'sheets') out.push({ id: 'cost.peak', note: '많은 사람이 동시에 쓰기로 했는데 저장소를 구글 시트로 정했어요. 분당 호출 한도에 걸릴 수 있어요' });
  if (['school', 'grade'].includes(d('cost.peak')) && s.sheetDb) out.push({ id: 'cost.peak', note: `많은 사람이 동시에 쓰기로 했는데 구글 시트·파일을 저장소로 쓰는 흔적이 보여요${at(s.sheetDb)}` });
  if (d('cost.cron') === 'none' && crons > 0) out.push({ id: 'cost.cron', note: `저절로 도는 작업이 필요 없다고 했는데 예약 작업이 ${crons}개 있어요` });
  if (d('cost.region') === 'same' && s.vercel && !s.vercel.hasRegions) out.push({ id: 'cost.region', note: 'vercel.json 에 regions 가 없어 기본 지역(미국)으로 배포돼요' });
  return out;
}

export function buildDesignState({ decisions = {} } = {}) {
  return DESIGN_ITEMS.map(item => ({ ...item, decision: validDecision(item, decisions[item.id]) }));
}

// 결정표에 실리는 남의 글(앱 설명 · 결정 이유 · 코드 흔적)은 표 기호와 꺾쇠를 막아 제목·태그로 읽히지 않게 한다.
const esc = t => cleanReason(t).replace(/\|/g, '\\|').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/^#+/, '').replace(/`/g, "'");

export function readDesignIdea(file) {
  try { const st = fs.lstatSync(file); if (!st.isFile() || st.size > 4096) return ''; return cleanReason(fs.readFileSync(file, 'utf8')); } catch { return ''; }
}

export function renderDesignMd(items, { drift = [], appIdea = '' } = {}) {
  const decided = items.filter(i => i.decision).length;
  const L = ['# 사전 설계 결정표', '',
    '앱을 만들기 전에 정해 두면 나중에 고칠 일이 줄어드는 것들이에요. 강제 항목이 아니고, 언제든 바꿀 수 있어요. AI 코딩 도구는 아래 "만들면서 지킬 것"을 따라 만들어요.', ''];
  if (appIdea) L.push(`- 앱 한 줄 설명: ${esc(appIdea)}`);
  L.push(`- 정한 항목: ${decided} / ${items.length}`, '- 결정 기록: `dcheck design decide --id <항목> --choice <값> [--reason "<이유>"]`', '');
  const keep = items.filter(i => i.decision?.keep?.length);
  if (keep.length) {
    L.push('## 만들면서 지킬 것', '');
    for (const i of keep) for (const k of i.decision.keep) L.push(`- [${i.title}] ${k}`);
    L.push('');
  }
  if (drift.length) {
    L.push('## 설계와 다른 곳(코드에서 찾음)', '');
    for (const x of drift) L.push(`- ${esc(designItem(x.id)?.title || x.id)}: ${esc(x.note)}`);
    L.push('', '흔적은 "그럴 수 있다"는 뜻이에요. 설계를 바꿨다면 결정을 다시 기록하고, 아니면 코드를 설계에 맞춰요.', '');
  }
  for (const g of DESIGN_GROUPS) {
    L.push(`## ${g.name}`, '', g.lead, '', '| 항목 | 결정 |', '|---|---|');
    for (const i of items.filter(x => x.group === g.id)) L.push(`| ${esc(i.title)} | ${i.decision ? esc(i.decision.label + (i.decision.reason ? `: ${i.decision.reason}` : '')) : '아직'} |`);
    L.push('');
    for (const i of items.filter(x => x.group === g.id)) {
      L.push(`### ${i.title}`, '', `- 항목 번호: \`${i.id}\``, `- 왜 정하나요: ${i.why}`, `- 선생님께 묻는 것: ${i.ask}`,
        `- 고를 수 있는 것: ${Object.entries(i.choices).map(([k, c]) => `\`${k}\` ${c.label}`).join(' · ')}`);
      if (i.source) L.push(`- 근거: ${i.source}`);
      if (i.next) L.push(`- 이어서: \`${i.next}\``);
      L.push(`- 결정: ${i.decision ? i.decision.label : '아직 정하지 않음'}`, '');
    }
  }
  L.push('> 이 결정표는 점검 마크 조건이 아니고 법률 판단을 대신하지 않아요. 만든 뒤에는 dcheck scan 으로 보안을, dcheck cost 로 서버 사용량을 확인해요.');
  return L.join('\n') + '\n';
}
