// 사용량 길잡이(dcheck cost guide · cost open): 앱 상황 질문 + 코드 흔적으로 사용량 문제를 중요도순으로 정리하고,
// 항목마다 따라 하면 끝나는 단계(열 주소 · 누를 단추)를 준다. 돈을 쓰는 순서는 GUIDE_LADDER(설계 → 무료 → 요금제)다.
// 읽기 전용이고 네트워크를 쓰지 않는다. 주소 열기는 카탈로그에 적힌 주소만(GUIDE_OPEN_URLS).
import fs from 'node:fs';
import path from 'node:path';
import { GUIDE_ITEMS, GUIDE_QUESTIONS, GUIDE_LADDER, GUIDE_OPEN_URLS, GUIDE_CHECKED } from '../catalog/cost-guide.js';
import { readJsonSafe } from './util.js';
import { readJsonCapped } from './cost.js';

export const GUIDE_ANSWERS_FILE = 'cost-guide.json';
const AI_DEPS = { openai: 'openai', '@anthropic-ai/sdk': 'anthropic', '@google/generative-ai': 'gemini', '@google/genai': 'gemini', ai: 'ai-sdk', '@ai-sdk/openai': 'openai', '@ai-sdk/anthropic': 'anthropic', '@ai-sdk/google': 'gemini' };
const PUBLIC_AI_KEY = /\b(NEXT_PUBLIC_|VITE_|REACT_APP_|EXPO_PUBLIC_|PUBLIC_)[A-Z0-9_]*(OPENAI|ANTHROPIC|CLAUDE|GEMINI|GOOGLE_AI|GENAI)[A-Z0-9_]*(KEY|TOKEN|SECRET)\b/;

export function readGuideAnswers(stateDir) {
  const raw = readJsonCapped(path.join(stateDir, GUIDE_ANSWERS_FILE)) || {};
  const out = {};
  for (const q of GUIDE_QUESTIONS) if (typeof raw[q.key] === 'string' && q.choices[raw[q.key]]) out[q.key] = raw[q.key];
  return out;
}

// --scale class 같은 값만 받는다(질문 선택지에 없으면 거절).
export function mergeGuideAnswers(prev, given) {
  const next = { ...prev }, bad = [];
  for (const q of GUIDE_QUESTIONS) {
    const v = given[q.key];
    if (v == null || v === '') continue;
    if (q.choices[v]) next[q.key] = v; else bad.push(`--${q.key} 은 ${Object.keys(q.choices).join(' | ')}`);
  }
  return { next, bad };
}

// 코드 흔적: 패키지 · 소스에서 AI · 저장소 · 실시간 · 업로드 · 이메일 가입 · 공개된 AI 열쇠 이름.
export function guideSignals(root, scan) {
  const pkg = readJsonSafe(path.join(root, 'package.json')) || {};
  const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
  const aiVendors = [...new Set(Object.keys(deps).filter(d => AI_DEPS[d]).map(d => AI_DEPS[d]))];
  let store = '';
  if (deps['@supabase/supabase-js'] || deps['@supabase/ssr']) store = 'supabase';
  else if (deps.firebase || deps['firebase-admin']) store = 'firestore';
  const sig = { realtime: false, uploads: false, emailSignup: false, publicSecretAi: false };
  for (const f of scan.files || []) {
    const text = f.text;
    if (!store && /sheets\.googleapis\.com|script\.google\.com\/macros|google-spreadsheet/.test(text)) store = 'sheets';
    if (/\.channel\(|postgres_changes|onSnapshot\(/.test(text)) sig.realtime = true;
    if (/storage\s*\.from\([^)]*\)\s*\.upload\(|type=["']file["']|uploadBytes\(/.test(text)) sig.uploads = true;
    if (/auth\.signUp\(|signInWithOtp\(|createUserWithEmailAndPassword\(/.test(text)) sig.emailSignup = true;
    if (/fetch\(\s*['"`]https:\/\/api\.(openai|anthropic)\.com|generativelanguage\.googleapis\.com/.test(text)) aiVendors.push(/openai/.test(text) ? 'openai' : /anthropic/.test(text) ? 'anthropic' : 'gemini');
  }
  for (const f of scan.envFiles || []) if (PUBLIC_AI_KEY.test(f.text)) sig.publicSecretAi = true;
  for (const f of scan.files || []) if (PUBLIC_AI_KEY.test(f.text)) sig.publicSecretAi = true;
  return { aiVendors: [...new Set(aiVendors)], store, ...sig };
}

// 저장소 안 코드 · 환경 예시 파일 글을 모은다(scanCost 가 이미 고른 코드 파일 목록을 다시 쓴다).
export function collectGuideFiles(root, codeHits) {
  const files = [], envFiles = [];
  const read = f => { try { const st = fs.lstatSync(f); if (!st.isFile() || st.size > 1_500_000) return null; return fs.readFileSync(f, 'utf8'); } catch { return null; } };
  for (const r of codeHits) { const t = read(path.join(root, r)); if (t != null) files.push({ file: r, text: t }); }
  for (const name of ['.env.example', '.env.sample', '.env.local.example', '.env.production', '.env']) {
    const t = read(path.join(root, name)); if (t != null) envFiles.push({ file: name, text: t });
  }
  return { files, envFiles };
}

export function buildGuideContext({ answers = {}, signals, findings = {}, hosts = [], designDecisions = {} }) {
  const peak = designDecisions['cost.peak']?.choice;
  const scale = answers.scale || ({ class: 'class', grade: 'grade', school: 'school' })[peak] || '';
  return {
    scale, ai: answers.ai || (signals.aiVendors.length ? '' : 'no'), aiVendors: signals.aiVendors,
    login: answers.login || '', emailSignup: signals.emailSignup, store: signals.store || (hosts.includes('supabase') ? 'supabase' : ''),
    hosts, realtime: signals.realtime, uploads: signals.uploads, event: answers.event || '', findings, publicSecretAi: signals.publicSecretAi,
  };
}

// 점수를 매겨 0 보다 큰 것만 큰 순서로. 같은 점수면 카탈로그 순서.
export function rankGuide(ctx) {
  return GUIDE_ITEMS.map((item, order) => ({ item, order, score: Math.max(0, Math.round(item.score(ctx) || 0)) }))
    .filter(r => r.score > 0)
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .map((r, i) => ({ rank: i + 1, level: r.score >= 80 ? '먼저' : r.score >= 50 ? '다음' : '여유 있을 때', score: r.score, ...pick(r.item, ctx) }));
}

// 쓰는 AI 회사가 정해져 있으면 그 회사 단계만 남긴다.
function pick(item, ctx) {
  const vendors = ctx.aiVendors || [];
  const steps = item.steps.filter(s => !s.vendor || !vendors.length || vendors.includes(s.vendor));
  return { id: item.id, title: item.title, why: item.why, steps, free: item.free || [], paid: item.paid || '', docs: item.docs || '' };
}

export function missingQuestions(answers) {
  return GUIDE_QUESTIONS.filter(q => !answers[q.key]).map(q => ({ key: q.key, ask: q.ask, choices: q.choices }));
}

// dcheck cost open <id> [--step n]: 그 항목의 열 주소. 카탈로그에 적힌 https 주소만.
export function guideOpenTargets(id, stepNo, aiVendors = []) {
  const item = GUIDE_ITEMS.find(i => i.id === id);
  if (!item) return { ok: false, reason: '그런 항목이 없어요. dcheck cost guide 목록의 항목 이름(guide.…)을 넣어 주세요.' };
  // COST-GUIDE.md 와 같은 번호: 쓰는 AI 회사 단계만 남긴 뒤 1부터 센다.
  const opens = pick(item, { aiVendors }).steps.map((s, i) => ({ ...s, no: i + 1 })).filter(s => s.open && GUIDE_OPEN_URLS.has(s.open) && /^https:\/\//.test(s.open));
  const chosen = stepNo ? opens.filter(s => s.no === stepNo) : opens;
  if (!chosen.length) return { ok: false, reason: stepNo ? `${stepNo}번 단계에는 열 주소가 없어요.` : '이 항목에는 열 주소가 없어요. 단계 글을 그대로 따라 하면 돼요.' };
  return { ok: true, item, targets: chosen };
}

// 표 칸 · HTML · 코드 표시만 막는다. '>' 는 줄 맨 앞(인용)만 아니면 그대로 둔다(메모장으로 열어도 읽히게).
const md = s => String(s).replace(/[|<`]/g, c => ({ '|': '\\|', '<': '&lt;', '`': "'" })[c]).replace(/^\s*>/gm, '›');
// 받침이 있으면 '을', 없으면 '를'(영문 · 숫자로 끝나면 '를' 쪽이 덜 어색하다).
const eulReul = w => { const c = String(w).trim().slice(-1).charCodeAt(0); return c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 ? '을' : '를'; };

export function renderGuideMd({ ranked, ctx, answers, missing }) {
  const L = [];
  L.push('# 사용량 길잡이 (dorms-check)', '');
  L.push('중요한 것부터 하나씩 따라 하면 돼요. 돈을 쓰기 전에는 늘 이 순서예요.', '');
  for (const s of GUIDE_LADDER) L.push(`${s.step}. **${s.name}**: ${s.say}`);
  L.push('', `앱 상황: 규모 ${md(answers.scale ? GQ('scale', answers.scale) : '아직 모름')} · AI ${md(answers.ai ? GQ('ai', answers.ai) : (ctx.aiVendors.join(', ') || '안 씀(짐작)'))} · 로그인 ${md(answers.login ? GQ('login', answers.login) : '아직 모름')} · 저장소 ${md(ctx.store || '찾지 못함')} · 배포 ${md(ctx.hosts.join(', ') || '찾지 못함')}`, '');
  if (missing.length) { L.push('> 아직 답하지 않은 질문이 있어요. 답하면 순서가 더 정확해져요:'); for (const q of missing) L.push(`> - ${md(q.ask)} (\`--${q.key}\` ${Object.keys(q.choices).join(' | ')})`); L.push(''); }
  if (!ranked.length) L.push('지금 정보로는 걱정할 사용량 문제를 찾지 못했어요.', '');
  for (const r of ranked) {
    const hasOpen = r.steps.some(s => s.open);
    L.push(`## ${r.rank}. ${md(r.title)} · ${r.level}`, '', md(r.why), '', `**1단계 설계로 줄이기**${hasOpen ? ` (화면은 \`dcheck cost open ${r.id} --step <번호>\` 로 열어요)` : ''}`);
    r.steps.forEach((s, i) => L.push(s.open ? `${i + 1}. [${md(s.label)}](${s.open})${eulReul(s.label)} 열고 ${md(s.button || '')}` : `${i + 1}. ${md(s.say)}`));
    if (r.free.length) { L.push('', '**2단계 무료로 다른 길**'); for (const f of r.free) L.push(`- ${md(f)}`); }
    if (r.paid) L.push('', `**3단계 요금제는 마지막**: ${md(r.paid)}`);
    if (r.docs) L.push('', `공식 문서: ${r.docs}`);
    L.push('');
  }
  L.push(`바깥 화면의 단추 이름은 바뀔 수 있어요(확인한 날 ${GUIDE_CHECKED}). 다르면 공식 문서를 함께 열어요.`);
  L.push('이 길잡이는 실제 사용량을 읽지 않아요. 실제 요금은 각 서비스의 사용량 화면이 정답이에요.');
  return L.join('\n') + '\n';
}

function GQ(key, v) { return GUIDE_QUESTIONS.find(q => q.key === key)?.choices[v] || v; }
