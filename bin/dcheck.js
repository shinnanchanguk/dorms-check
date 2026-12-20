#!/usr/bin/env node
// dorms-check CLI, 교사의 AI(코치)가 부르는 오케스트레이터.
// 이 도구는 앱을 고치지도, 인증을 발급하지도 않는다. 평가·안내·증빙만.
import { LEGAL_QUESTIONS, LEGAL_NOTES } from '../catalog/school-legal.js';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { readFileSync, lstatSync, unlinkSync } from 'node:fs';
import { color, log, exists, readJsonSafe, writeText, ensureDir } from '../core/util.js';
import { detectStack } from '../core/detect.js';
import { loadConfig, writeConfig, defaultConfig, unknownTracks, trackMenu, parseTrackSelection } from '../core/config.js';
import { runExternalScan } from '../checks/external/index.js';
import { runRuntimeProbe } from '../checks/runtime/index.js';
import { runStaticScan } from '../checks/static/index.js';
import { renderReportMd, printSummary } from '../core/report.js';
import { buildPayload } from '../core/payload.js';
import { loadState, saveState, recordRound } from '../core/session.js';
import { catalogItem, TRACKS } from '../core/tracks.js';
import { INTERVIEW_QUESTIONS, buildRightsProfileFromAnswers, writeRightsProfile, permissionsFilledFromDefault } from '../core/rights-profile.js';
import { buildProtectionPlan, writePlan, loadPlan, planPath, checkPlanApproval } from '../core/protection-plan.js';
import { runProtectSteps, runProtectVerify, resolveBuildDir, saveProtectState, loadProtectState } from '../protect/apply.js';
import { restoreBackup, verifiedBackups, assertStateDirSafe, safeWrite, withinRoot, lexists } from '../core/util.js';
import { verifyBuild } from '../protect/verify-static.js';
import { compareSuspect } from '../protect/compare.js';
import { fetchLiveProvenance } from '../protect/live.js';
import { provenanceFacts } from '../core/usage-policy.js';
import { loadRightsProfile } from '../core/rights-profile.js';
import { t } from '../core/copy.js';
import { applyEdzipPlan, buildEdzipPlan, prepareCouncilDocuments, writeEdzipPlan } from '../core/edzip-autopilot.js';
import { ALL_AGENTS, hookStatus, uninstallHooks } from '../core/hooks.js';
import { planRun, resolveRunDir, huntPrompt, verifierPrompt, criticPrompt, mergeResult, recordDecision, promoteArtifact, checkRun, reportRun, latestAuditSummary, readInput } from '../audit/run.js';
import { SEVERITY_LABEL } from '../audit/findings.js';
import { opsCodeSignals, buildOpsState, readOpsDecisions, makeDecision, sheetRows, renderOpsMd, renderSelfcheckMd, OPS_DECISIONS_FILE, cleanReason } from '../core/school-ops.js';
import { detectSupabaseRef, readSupabaseConfig, mapSupabaseConfig } from '../checks/runtime/supabase-config.js';
import { readDesignIdea, buildDesignState, readDesignDecisions, makeDesignDecision, designSignals, designDrift, renderDesignMd, DESIGN_DECISIONS_FILE } from '../core/design.js';
import { DESIGN_GROUPS } from '../catalog/design.js';
import { scanCost, detectHosts, estimateMonthly, ESTIMATE_LIMITS, measureBuild, readCostDecisions, makeCostDecision, buildCostState, renderCostMd, COST_DECISIONS_FILE } from '../core/cost.js';
import { COST_TOOLS } from '../catalog/cost.js';
import { readGuideAnswers, mergeGuideAnswers, guideSignals, collectGuideFiles, buildGuideContext, rankGuide, missingQuestions, guideOpenTargets, renderGuideMd, GUIDE_ANSWERS_FILE } from '../core/cost-guide.js';
import { GUIDE_LADDER } from '../catalog/cost-guide.js';
import { startMenuServer, nextWaiting, pickBrief, setStatus, touchListen, readPicks, stateFor, claimPick } from '../core/menu-serve.js';
import { loadFeatures, featureProgress, renderMenuHtml, textMenu } from '../core/menu.js';
import { harnessState, resolveSelection, planHarness, applyHarness, planRemove, removeHarness, renderHarnessMd, actionLabel } from '../core/harness.js';
import { HARNESS_GROUPS, HARNESS_PHASES } from '../catalog/harness.js';
import { spawn } from 'node:child_process';

// DCHECK_ROOT: 점검할 폴더를 따로 정한다(절대 경로의 실제 폴더일 때만). 하네스의 기계 검사가 대상 저장소의 npm 설정(.npmrc)을
// 읽지 않으려고 빈 폴더에서 이 도구를 띄울 때 쓴다. 없으면 지금 폴더.
const root = (() => {
  const r = process.env.DCHECK_ROOT;
  try { if (r && path.isAbsolute(r) && !r.includes('\0') && lstatSync(r).isDirectory()) return path.resolve(r); } catch { /* 지금 폴더로 */ }
  return process.cwd();
})();
const [, , cmd, ...args] = process.argv;
const flag = n => args.includes('--' + n);
const opt = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : d; };

const PKG = readJsonSafe(path.join(fileURLToPath(new URL('../package.json', import.meta.url)))) || { version: '0.1.0' };
const STATE_DIR = path.join(root, '.dorms-check');
const REVIEW = path.join(STATE_DIR, 'review.json');

function honesty() {
  log.plain(color.dim('  보안 점검은 공개 응답과 확인 가능한 코드를 살펴보는 최소 점검입니다.'));
  log.plain(color.dim('  확인하지 못한 항목은 미확인으로 남깁니다. 전체 안전을 보장하거나 앱 등록을 막지 않습니다.'));
  log.plain(color.dim('  도름스 마크는 서버가 공개 주소를 다시 검사해 발급합니다.'));
}

function help() {
  log.title('dorms-check ' + PKG.version + ' · 만들기 전부터 올린 뒤까지 돕는 교사 앱 코치');
  log.plain('  처음이면: dcheck menu 로 단계별 기능 메뉴를 브라우저에서 열어 보세요(--text 는 터미널 번호 메뉴).');
  log.plain('  dcheck menu serve                          기능 버튼 화면을 띄우고, 누르면 AI 세션이 바로 시작(AI 는 dcheck menu wait 로 기다림)');
  log.plain('');
  log.plain('  만들기 전');
  log.plain('  dcheck design [--idea "<앱 한 줄 설명>"]    사전 설계: 데이터·로그인·서버 사용량·학교 도입을 미리 정하기');
  log.plain('  dcheck design decide --id <항목> --choice <값> [--reason "<이유>"]');
  log.plain('  만드는 중');
  log.plain('  dcheck cost guide [--scale ..] [--ai ..] [--login ..] [--event ..]   사용량 길잡이: 이 앱에서 먼저 볼 것부터(설계 → 무료 → 요금제)');
  log.plain('  dcheck cost open <항목> [--step <번호>]       길잡이 단계의 화면(설정 · 한도 페이지)을 브라우저로 열기');
  log.plain('  dcheck legal [--json]                      코드로는 알 수 없는 법률 물음(운영 주체 · 공개 범위 · 교과서 · 학생 작품 · 만 14세 미만 · 학교 자료)');
  log.plain('  dcheck cost                                서버 사용량: 요금을 헛쓰는 코드 무늬 찾기');
  log.plain('  dcheck cost estimate --users <명> [--interval <초>]   한 달 요청 어림셈');
  log.plain('  dcheck cost guard                          비용 한도·알림 켜는 곳(Vercel·Supabase·Cloudflare·Netlify)');
  log.plain('  dcheck cost tools [--run size|knip]        오픈소스 도구 소개·실행');
  log.plain('  dcheck harness                             AI 보안 하네스: 코드를 바꿀 때마다 도는 맥락 없는 보안 점검 봇 · 약속 · 지킴이(고른 것만, 이 프로젝트 안에만)');
  log.plain('  dcheck harness add --items <이름,이름|recommended|all> [--confirm-apply]   계획 보기 · 넣기');
  log.plain('  dcheck harness remove --items <이름,이름> [--confirm-apply]              빼기');
  log.plain('  dcheck cost decide --id <항목> --choice do|skip|later|done [--reason "<이유>"]');
  log.plain('');
  log.plain('  올리기 전 · 학교에서 쓰기 · 올린 뒤');
  log.plain('  dcheck detect                              프로젝트 구성 확인');
  log.plain('  dcheck init --name <앱> --url <주소>         점검 설정 생성');
  log.plain('  dcheck scan --url <주소> [--json]           공개 응답·로컬 코드 검사와 결과 저장');
  log.plain('  dcheck scan --code-only [--json]            로컬 코드만 검사');
  log.plain('  dcheck status                              확인한 위험·권고·미확인 항목 보기');
  log.plain('  dcheck report                              저장한 점검 보고서 보기');
  log.plain('  dcheck submit                              보관용 증빙팩 생성');
  log.plain('');
  log.plain('  필요한 경우 --track security,edzip,protection 중 원하는 항목을 고르세요.');
  log.plain('  기본값은 security입니다. 서류와 앱 보호 기능은 별도로 선택합니다.');
  log.plain('  dcheck judge --in <JSON>                    직접 확인한 추가 근거 기록');
  log.plain('  dcheck edzip prepare                       에듀집 서류 작성 계획 저장');
  log.plain('  dcheck edzip prepare --apply --plan-sha256 <값> --confirm-apply --answers <JSON>');
  log.plain('  dcheck edzip council --approved-url <주소> --confirm-apply');
  log.plain('  dcheck interview [--answers <JSON>]         권리·이용 범위·도름스 앱 주소 질문 또는 답변 저장');
  log.plain('  dcheck protect plan                        앱 보호 변경 계획 저장(출처 안내·이용 안내 화면 포함)');
  log.plain('  dcheck protect apply --plan-sha256 <값> --confirm-apply');
  log.plain('  dcheck protect restore [--from <경로>|--all] [--force]  적용 전 백업 복원');
  log.plain('  dcheck protect compare --url <의심 주소>      복제 의심 주소에서 내 출처 표식·빌드 지문 찾기(기록 저장)');
  log.plain('  dcheck verify [--url <운영 주소>]           앱 보호 적용 전후 산출물 비교(+운영 주소에서 안내 확인)');
  log.plain('');
  log.plain('  심층 점검(정밀 보안 감사, 요청할 때만):');
  log.plain('  dcheck audit plan [--profile quick|standard|deep] [--scope <경로,경로>] [--budget <N>]');
  log.plain('  dcheck audit prompt --role hunter|verifier|critic --agent <ID> [--group <N>|--units <ID,..>|--fingerprint <지문>]');
  log.plain('  dcheck audit lint --agent <ID> --in <JSON>       돌려주기 전 형식만 확인(바꾸지 않음)');
  log.plain('  dcheck audit merge --agent <ID> --in <JSON>      찾은 결과·범위 비평을 범위표에 넣기');
  log.plain('  dcheck audit record --agent <ID> --in <JSON>     반박 검증·최종 확인 기록');
  log.plain('  dcheck audit promote --agent <ID> --file <경로>   작업 폴더의 결과물을 증거로 옮기기');
  log.plain('  dcheck audit check | report [--run <폴더>]');
  log.plain('');
  log.plain('  학교 운영 보안 절차(강제 아님, 하나씩 고르기):');
  log.plain('  dcheck ops [--supabase-config [--supabase-ref <번호>]] [--json]   지금 상태·켜면 생기는 일·학교 서류 초안');
  log.plain('  dcheck ops decide --id <항목> --choice do|skip|later|done --reason "<사유>"');
  log.plain('');
  log.plain('  이전 버전 정리: dcheck hooks status|uninstall [--agents ' + ALL_AGENTS.join(',') + '] [--json]');
  log.plain('  status는 기존 설정을 읽고, uninstall은 백업 후 도름스가 넣은 항목만 제거합니다.');
  log.plain('  init은 설정 파일, scan은 .dorms-check의 검사 결과·보고서·이력을 저장합니다.');
  log.plain('  서류 생성과 앱 보호 적용은 각 명령의 승인 절차를 따릅니다.');
  honesty();
}

function printDetect() {
  const d = detectStack(root);
  log.title('스택 감지');
  log.plain(`  프레임워크: ${color.bold(d.framework)}`);
  log.plain(`  Supabase : ${d.hasSupabase ? color.green('예') + ', RLS 실측 프로브 대상' : '아니오'}`);
  log.plain(`  적용 태그: ${d.applies.join(', ') || '(없음)'}`);
  if (d.buildDir) log.plain(`  빌드 산출물: ${d.buildDir} ${color.dim('(protection 트랙 검사 대상)')}`);
  return d;
}

// .dorms-check 가 심볼릭 링크면(예: public 을 가리킴) 점검 결과를 쓰지 않는다.
// .dorms-check 트리 어디에든 링크·이상한 항목이 있으면(남의 저장소가 심어 둔 경우) 결과를 쓰지 않는다.
function stateDirIsSafe() {
  try { assertStateDirSafe(root); return true; } catch { return false; }
}

async function runScan() {
  const json = flag('json');
  if (!stateDirIsSafe()) { outputMachineResult({ ok: false, code: 'UNSAFE_STATE_DIR', exitCode: 2, reason: t('cli.unsafeStateDir') }, { json }); return; }
  const cfg = loadConfig(root);
  if (cfg._parseError) {
    outputMachineResult({ ok: false, code: 'INVALID_CONFIG', exitCode: 2, reason: 'dorms-check.config.json을 읽지 못했습니다. JSON 형식을 확인하세요.' }, { json });
    return;
  }
  const url = opt('url', cfg.app?.url || '');
  const codeOnly = flag('code-only') || !url;
  const stack = cfg.app?.stack || detectStack(root).framework;
  const trackArg = opt('track', '');
  const tracks = trackArg ? trackArg.split(',').map(item => item.trim()).filter(Boolean) : (cfg.tracks?.length ? cfg.tracks : ['security']);
  const invalid = tracks.filter(id => !TRACKS.some(track => track.id === id));
  if (invalid.length) {
    outputMachineResult({ ok: false, code: 'INVALID_TRACK', exitCode: 2, reason: '알 수 없는 점검 종류: ' + invalid.join(', ') }, { json });
    return;
  }
  if (!cfg.ownershipConfirmed && !json) log.warn('본인이 만들고 운영하는 앱만 점검하세요.');

  let results = [];
  let raw = {};
  let bonus = [];
  let reachable = false;
  const scanOptions = { timeout: 5000, totalTimeout: 45000, deadlineAt: Date.now() + 45000 };
  if (!codeOnly) {
    if (!json) log.step('공개 응답 점검: ' + url);
    let external;
    try { external = await runExternalScan(url, scanOptions); }
    catch (error) {
      external = { reachable: false, items: [], raw: {}, error: String(error?.message || error) };
    }
    results.push(...external.items);
    raw = external.raw || {};
    bonus = external.bonus || [];
    reachable = external.reachable === true;
    if (reachable) {
      if (!json) log.step('공개된 데이터 접근 설정 점검');
      try { results.push(...(await runRuntimeProbe(url, scanOptions)).items); }
      catch (error) {
        results.push({ id: 'meta.runtime-probe', status: 'unknown', observed: '데이터 접근 설정을 확인하지 못했습니다.', evidence: { error: String(error?.message || error) } });
      }
    } else {
      results.push({ id: 'meta.public-surface', status: 'unknown', observed: '공개 응답 검사를 완료하지 못했습니다.', evidence: { error: external.error || 'unavailable' } });
      if (!json) log.warn('주소를 확인하지 못한 항목은 미확인으로 남기고 로컬 코드 검사를 계속합니다.');
    }
  } else if (!json) log.step('로컬 코드만 점검합니다. 공개 주소 검사는 미확인으로 남습니다.');

  results.push(...runStaticScan(root).items);
  const review = readJsonSafe(REVIEW) || {};
  for (const [id, value] of Object.entries(review)) {
    const existing = results.find(item => item.id === id);
    const catalog = catalogItem(id);
    const reviewable = ['ai', 'hybrid', 'declared'].includes(catalog?.method);
    if (existing && reviewable) {
      existing.status = value.status;
      existing.observed = value.evidence || existing.observed;
      existing.evidence = { ...existing.evidence, aiJudgment: value };
    } else if (!existing && reviewable) {
      results.push({ id, status: value.status, observed: value.evidence || '(AI 판단)', evidence: { aiJudgment: value } });
    }
  }
  // 0.5.2: 보호 점검은 주소가 있으면 운영 사이트에서 출처 안내가 실제로 보이는지 직접 확인한다.
  let live = null;
  if (tracks.includes('protection') && !codeOnly) {
    if (!json) log.step('운영 주소에서 출처 안내 확인');
    try { live = await fetchLiveProvenance(url, { allowLocal: flag('allow-local'), provenanceId: provenanceFacts(loadRightsProfile(root)).provenanceId }); }
    catch (error) { live = { ok: false, reason: String(error?.message || error) }; }
  }
  for (const track of TRACKS) {
    if (tracks.includes(track.id) && track.collect) results.push(...track.collect({ results, review, config: cfg, root, live }));
  }

  const scan = { reachable, items: results, raw };
  const trackResults = {};
  for (const track of TRACKS) {
    if (tracks.includes(track.id)) trackResults[track.id] = track.score(results, { bonus, config: cfg, root, scan });
  }
  const normalized = new Map((trackResults.security?.items || []).map(item => [item.id, item]));
  results = results.map(item => normalized.get(item.id) || (item.status === 'pending' ? { ...item, status: 'unknown' } : item));

  const state = loadState(root);
  recordRound(state, { trackResults, results });
  saveState(root, state);
  const config = { ...cfg, app: { ...cfg.app, stack }, tracks };
  const md = renderReportMd({ config, results, trackResults, bonus });
  safeWrite(root, path.join(STATE_DIR, 'REPORT.md'), md);
  const saved = { at: new Date().toISOString(), url, reachable, results, bonus, raw, trackResults };
  safeWrite(root, path.join(STATE_DIR, 'scan.json'), JSON.stringify(saved, null, 2));
  if (json) {
    console.log(JSON.stringify({ ok: true, command: 'scan', ...saved }, null, 2));
    return;
  }
  printSummary({ trackResults, results, config });
  log.plain(color.dim('  리포트: .dorms-check/REPORT.md'));
  const designDecisions = readDesignDecisions(STATE_DIR);
  if (Object.keys(designDecisions).length) {
    const drift = designDrift(designDecisions, designSignals(root));
    if (drift.length) log.plain(color.dim(`  사전 설계와 다른 곳 ${drift.length}곳이 보여요. dcheck design 으로 확인하세요(권고, 마크 조건 아님).`));
  }
  log.plain(color.dim('  미확인은 실패도 통과도 아닙니다. 필요한 근거가 있으면 judge로 추가할 수 있습니다.'));
  honesty();
}

// 사람이 터미널에서 직접 실행할 때(TTY) 세 축 중 원하는 것만 고르게 물어본다.
// AI 가 파이프로 실행할 때(비대화형)는 호출하지 않는다, 그때는 --track 플래그/기본값을 쓴다.
const AXIS_LABELS = {
  security: '보안',
  edzip: '학운위·개인정보',
  protection: '내 앱 비법·저작권 보호',
};
async function promptTracks() {
  const menu = trackMenu();
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const ask = q => new Promise(res => rl.question(q, a => res(a)));
  try {
    log.title('어떤 축을 점검할까요? (쉼표로 여러 개)');
    for (const m of menu) log.plain(`  ${m.n}) ${AXIS_LABELS[m.id] || m.id}`);
    log.plain(color.dim('  보안 마크만 원하면 1 · 보안과 보호면 1,3 · 그냥 Enter 면 보안(1)만.'));
    for (let attempt = 0; attempt < 3; attempt++) {
      const ans = (await ask('선택> ')).trim();
      if (!ans) return ['security'];
      const ids = parseTrackSelection(ans, menu);
      if (ids.length) {
        const chosen = new Set(ids);
        const tokens = ans.split(/[\s,]+/).filter(Boolean).length;
        if (tokens > chosen.size) log.warn('알아듣지 못한 항목은 넘겼어요.');
        return ids;
      }
      log.warn('숫자(1~3) 또는 축 이름을 쉼표로 골라주세요.');
    }
    log.warn('입력을 알아듣지 못해 보안(security)만 점검합니다.');
    return ['security'];
  } finally {
    rl.close();
  }
}

async function runInit() {
  const existing = loadConfig(root);
  if (existing._exists && !flag('force')) { log.warn('dorms-check.config.json 이미 존재(덮어쓰려면 --force).'); return; }
  const d = detectStack(root);
  const cfg = defaultConfig();
  cfg.app.name = opt('name', cfg.app.name);
  cfg.app.url = opt('url', cfg.app.url);
  cfg.app.stack = opt('stack', d.framework);
  // 트랙 선택 우선순위: ① --track 플래그가 있으면 그대로(비대화형 회귀 없음)
  //   ② 플래그 없고 사람이 터미널에서 실행 중(TTY)이면 물어본다
  //   ③ 플래그 없고 비대화형(파이프)이면 기존 기본값(security) 유지
  let tracks;
  if (args.includes('--track')) {
    tracks = opt('track', 'security').split(',').map(s => s.trim()).filter(Boolean);
  } else if (process.stdin.isTTY) {
    tracks = await promptTracks();
  } else {
    tracks = defaultConfig().tracks; // ['security'], 기존 비대화형 동작 그대로
  }
  cfg.tracks = tracks.length ? tracks : ['security'];
  cfg.teacher.dormsHandle = opt('handle', '');
  if (flag('confirm-ownership')) cfg.ownershipConfirmed = true;
  const p = writeConfig(root, cfg);
  log.ok(`설정 생성: ${path.relative(root, p) || 'dorms-check.config.json'}`);
  log.plain('  app.url(배포 주소)·tracks·ownershipConfirmed 를 확인해주세요.');
  const unknown = unknownTracks(cfg);
  if (unknown.length) log.warn(`알 수 없는 트랙: ${unknown.join(', ')} (사용 가능: ${TRACKS.map(t => t.id).join(', ')})`);
  for (const t of TRACKS) {
    if (cfg.tracks.includes(t.id) && t.initNotes) t.initNotes(cfg);
  }
}

function runJudge() {
  if (!stateDirIsSafe()) { log.err('.dorms-check 가 심볼릭 링크라 쓰지 않습니다.'); process.exitCode = 2; return; }
  const inFile = opt('in', '');
  if (!inFile || !exists(path.resolve(root, inFile))) { log.err('--in <answers.json> 필요'); process.exitCode = 1; return; }
  const answers = readJsonSafe(path.resolve(root, inFile));
  if (!answers || typeof answers !== 'object') { log.err('answers.json 파싱 실패'); process.exitCode = 1; return; }
  const review = readJsonSafe(REVIEW) || {};
  let accepted = 0, rejected = 0;
  // answers: { "<id>": { status:"pass|fail|na", evidence:"파일:라인 or 실측요약" } }
  for (const [id, v] of Object.entries(answers)) {
    if (!v || !['pass', 'fail', 'na'].includes(v.status)) { rejected++; continue; }
    const cat = catalogItem(id);
    if (cat && (cat.method === 'deterministic' || (cat.track === 'security' && cat.method !== 'ai'))) {
      log.warn(`거부: ${id}, 결정적 검사 결과는 judge로 덮어쓸 수 없습니다.`);
      rejected++; continue;
    }
    // 증거 없는 pass 는 거부(할루시네이션 방지: 서술만으로 통과 못 함)
    if (v.status === 'pass' && (!v.evidence || String(v.evidence).trim().length < 4)) {
      log.warn(`거부: ${id}, pass 에는 증거(파일:라인 또는 실측 요약)가 필요합니다.`);
      rejected++; continue;
    }
    review[id] = { status: v.status, evidence: v.evidence || '', by: v.by || 'teacher-assistant', at: new Date().toISOString() };
    accepted++;
  }
  safeWrite(root, REVIEW, JSON.stringify(review, null, 2) + '\n');
  log.ok(`판정 병합: ${accepted}건 수용, ${rejected}건 거부. 다시 scan 하세요.`);
}

function runStatus() {
  const file = path.join(STATE_DIR, 'scan.json');
  if (!exists(file)) { log.warn('먼저 scan을 실행하세요.'); printAuditSummary(); return; }
  const scan = readJsonSafe(file);
  const cfg = loadConfig(root);
  const stack = cfg.app?.stack || '내';
  const items = (scan?.results || []).filter(item => ['fail', 'info', 'unknown', 'pending'].includes(item.status));
  log.title('확인한 위험·권고·미확인 ' + items.length + '건');
  for (const item of items) {
    const catalog = catalogItem(item.id);
    const label = item.status === 'fail' ? '확인한 문제' : item.status === 'info' ? '권고' : '미확인';
    log.plain('  [' + label + '] ' + (catalog?.title || item.id));
    if (item.observed) log.plain('      ' + item.observed);
    if (item.status === 'fail' && catalog?.aiFix) log.plain('      AI에게: ' + catalog.aiFix.replaceAll('{stack}', stack));
  }
  printAuditSummary();
  honesty();
}

function printAuditSummary() {
  let summary = null;
  try { summary = latestAuditSummary(root); } catch { summary = null; }
  if (!summary) return;
  log.title(`심층 점검(${summary.profile}, ${summary.run_status === 'complete' ? '완료' : '미완료'})`);
  // 에이전트가 쓴 제목은 터미널 제어 문자를 지운 한 줄로만 찍는다.
  const one = t => String(t ?? '').replace(/[\u0000-\u001F\u007F-\u009F\u061C\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]+/gu, ' ').slice(0, 200);
  for (const f of summary.confirmed) log.plain(`  [확인한 위험 · ${SEVERITY_LABEL[f.severity] || f.severity}${f.final ? '' : ' · 최종 확인 전'}] ${one(f.title)}`);
  for (const t of summary.needs_validation) log.plain(`  [미확인] ${one(t)}`);
  if (!summary.confirmed.length && !summary.needs_validation.length) log.plain('  기록된 위험·미확인이 없습니다. 범위와 빈칸은 보고서에서 확인하세요.');
  log.plain(color.dim('  보고서: ' + path.join(summary.runDir, 'AUDIT.md')));
}

function runReport() {
  const p = path.join(STATE_DIR, 'REPORT.md');
  if (!exists(p)) { log.warn('먼저 scan 하세요.'); return; }
  log.plain(readFileSync(p, 'utf8'));
}

function runSubmit() {
  const scanFile = path.join(STATE_DIR, 'scan.json');
  if (!exists(scanFile)) { log.warn('먼저 scan 하세요.'); return; }
  const cfg = loadConfig(root);
  const scan = readJsonSafe(scanFile);
  const stack = cfg.app?.stack || '';
  const results = scan.results || [];
  const bonus = Array.isArray(scan.bonus) ? scan.bonus : [];
  const trackResults = {};
  for (const t of TRACKS) {
    if (!cfg.tracks?.includes(t.id)) continue;
    trackResults[t.id] = t.score(results, { bonus, config: cfg, root, scan: { reachable: scan.reachable, items: results, raw: scan.raw || {} } });
  }
  const payload = buildPayload({ config: { ...cfg, app: { ...cfg.app, stack } }, results, trackResults, bonus, toolVersion: PKG.version });

  const outDir = path.resolve(root, opt('out', '.dorms-check/evidence'));
  // 프로젝트 안이면 프로젝트 기준으로, 선생님이 --out 으로 밖을 고르면 그 폴더 기준으로 링크를 막는다.
  const outBase = withinRoot(root, path.relative(root, outDir)) ? root : outDir;
  safeWrite(outBase, path.join(outDir, 'report.json'), JSON.stringify(payload, null, 2));
  safeWrite(outBase, path.join(outDir, 'REPORT.md'), readFileSync(path.join(STATE_DIR, 'REPORT.md'), 'utf8'));
  log.ok(`증빙팩 생성: ${path.relative(root, outDir)}/ (report.json · REPORT.md)`);

  log.title('도름스 마크 신청');
  log.plain('  도름스 앱 공유 화면에서 공개 주소의 최소 점검을 신청할 수 있습니다.');
  log.plain('  도름스 서버가 공개 응답을 직접 확인하며, 이 파일만으로 마크를 발급하지 않습니다.');
  log.plain('  미확인 항목이나 아직 받지 못한 마크 때문에 앱 등록을 중단할 필요는 없습니다.');
  for (const t of TRACKS) {
    if (cfg.tracks?.includes(t.id) && t.submitNotes) t.submitNotes({ config: cfg, root, outDir });
  }
  honesty();
}

// ── protection 트랙 명령 ──

// interview: 문항 JSON 출력(AI 가 교사에게 쉬운 선택지로 묻는다) / --answers 로 권리 프로필 생성.
function runInterview() {
  const answersFile = opt('answers', '');
  if (!answersFile) {
    // AI 코치가 파싱해 쓰도록 문항을 JSON 으로 출력한다.
    const out = {
      note: '아래 문항을 교사에게 쉬운 말로, 1~3문항씩 나눠 물어보세요. 답을 모아 {"owner":"sole", ...} 형식의 JSON 파일로 저장한 뒤 dcheck interview --answers <파일> 을 실행하면 권리 프로필이 생성됩니다. 보호할 자산(protectedAssets)에는 비밀 원문·파일 경로가 아니라 이름만 적으세요.',
      sections: INTERVIEW_QUESTIONS,
      answersTemplate: {
        owner: 'sole | joint | unconfirmed',
        schoolInvolved: 'no | yes_reviewed | yes_unreviewed',
        displayName: '권리자 표시 이름',
        existingLicense: 'none | open | unsure',
        thirdPartyAssets: 'none | licensed | unverified',
        aiContribution: 'distinguishable | mostly_ai | unsure',
        protectedAssets: [{ label: '채점 지시문(예시)', kind: 'prompt', location: 'unknown' }],
        audience: 'anyone | dorms_members | verified_teachers | invited',
        shareLevel: 'open | ask_first | strict',
        aiTraining: 'prohibited | permission_required | allowed',
        appName: '앱 이름',
        dormsAppUrl: 'https://dorms.school/apps/<앱 번호> (도름스에 올렸을 때만)',
        preset: 'edu_share | restricted | open_collab | custom',
        permissions: { modify: '허용 | 먼저 허락 | 허용 안 함 (도름스 앱 페이지 이용·보호 안내 표를 그대로 옮겨 적기)' },
        attributionRequired: 'yes | no',
        attributionMethod: '출처 표시 방법(비우면 기본 문구)',
        customClauses: ['덧붙이는 조건 한 줄(선택)'],
        visibleFooter: 'yes | no',
        userFetchers: 'allow | block (사용자가 부탁해 페이지를 읽는 AI 도우미를 robots.txt 에서 열어 둘지)',
      },
      dormsNote: '도름스 사이트를 긁어 오지 않습니다. 선생님이 자기 도름스 앱 페이지의 이용·보호 안내 값을 보고 옮겨 적습니다. 도름스 앱 주소는 https://dorms.school/apps/<번호> 또는 /arcade/<번호> 만 받습니다.',
    };
    log.plain(JSON.stringify(out, null, 2));
    return;
  }
  const p = path.resolve(root, answersFile);
  if (!exists(p)) { log.err(`답 파일이 없습니다: ${answersFile}`); process.exitCode = 1; return; }
  const answers = readJsonSafe(p);
  if (!answers) { log.err('답 파일(JSON) 파싱 실패'); process.exitCode = 1; return; }
  let profile;
  try { profile = buildRightsProfileFromAnswers(answers); }
  catch (e) { log.err(String(e.message || e)); process.exitCode = 1; return; }
  let written;
  try { written = writeRightsProfile(root, profile); }
  catch (e) { log.err(String(e.message || e)); process.exitCode = 1; return; }
  log.ok(`권리 프로필 생성: ${path.relative(root, written)}`);
  const filled = permissionsFilledFromDefault(answers);
  if (filled.length) log.warn('  ' + t('cli.permissionsFilledDefault', { n: filled.length, keys: filled.map(k => t('permissionActions.' + k)).join(', ') }));

  // 설문에서 곧장 갈리는 declared 항목을 review 에 기록(증거 = 설문 답. 결정적 검사 항목은 덮지 못한다).
  const review = readJsonSafe(REVIEW) || {};
  const put = (id, status, evidence) => { review[id] = { status, evidence, by: 'interview', at: new Date().toISOString() }; };
  if (answers.thirdPartyAssets === 'none' || answers.thirdPartyAssets === 'licensed') {
    put('protection.rights.third-party', 'pass', `설문: 외부 재료 ${answers.thirdPartyAssets === 'none' ? '없음(또는 자유 이용만)' : '있음 · 이용 조건 확인함'}`);
  } else if (answers.thirdPartyAssets) {
    put('protection.rights.third-party', 'pending', '설문: 외부 재료 조건 미확인(확인 후 judge 로 기록)');
  }
  if (answers.aiContribution === 'distinguishable') {
    put('protection.rights.ai-contribution', 'pass', '설문: 직접 설계·작성한 부분이 구분됨');
  } else if (answers.aiContribution) {
    put('protection.rights.ai-contribution', 'pending', '설문: AI 기여 구분 필요(코드·기획 기록으로 확인 후 judge)');
  }
  if (answers.existingLicense === 'none') {
    put('protection.rights.license-consistency', 'pass', '설문: 기존 공개 라이선스 없음');
  } else if (answers.existingLicense) {
    put('protection.rights.license-consistency', 'pending', '설문: 기존 공개 이력 있음 또는 불확실(충돌 검토 후 judge 로 기록)');
  }
  safeWrite(root, REVIEW, JSON.stringify(review, null, 2) + '\n');
  log.plain('  설문에서 갈린 권리 항목을 기록했어요. 다시 scan 하면 반영됩니다.');
  log.plain(color.dim('  프로필에는 비밀 원문·민감 파일명이 들어가지 않아요(이름만).'));
}

// protect plan: 무엇을 바꿀지 계획 생성(파일 안 바꿈) + 계획 해시 출력.
async function runProtectPlan() {
  const cfg = loadConfig(root);
  const { plan, error } = await buildProtectionPlan(root, { config: cfg });
  if (error) { log.err(error); process.exitCode = 1; return; }
  const p = writePlan(root, plan);
  log.title('보호 계획 생성(아직 아무것도 바꾸지 않았어요)');
  log.plain(`  계획 파일: ${path.relative(root, p)}`);
  log.plain(`  빌드 산출물: ${plan.buildDir}`);
  for (const s of plan.steps) {
    log.plain(`  - ${s.title}: 변경 ${s.willChange.length}개 · 생성 ${s.willCreate.length}개`);
  }
  if (plan.serverMoveCandidates.length) {
    log.title(`서버 이전 후보 ${plan.serverMoveCandidates.length}건 (이 계획은 코드를 옮기지 않아요, 교사 AI 가 별도 동의로)`);
    for (const c of plan.serverMoveCandidates.slice(0, 8)) log.plain(`  ! ${c.kind} @ ${c.file}`);
  }
  log.title('위험·복원');
  for (const r of plan.risks) log.plain(`  · ${r}`);
  log.plain(`  · 복원: ${plan.restore.method}`);
  log.title('계획 해시(동의 표식)');
  log.plain(`  ${color.bold(plan.planSha256)}`);
  log.plain('');
  log.plain('  계획을 읽고 동의하면 이렇게 적용하세요(이때만 파일이 바뀝니다):');
  log.plain(`  ${color.bold(`dcheck protect apply --plan-sha256 ${plan.planSha256} --confirm-apply`)}`);
}

// protect apply: 승인한 계획 해시 + --confirm-apply 가 있을 때만 파일 변경(백업 후, 실패 시 복원).
async function runProtectApply() {
  const cfg = loadConfig(root);
  const plan = loadPlan(root);
  const approval = checkPlanApproval(plan, opt('plan-sha256', ''));
  if (!approval.ok) { log.err(approval.reason); process.exitCode = 1; return; }
  if (!flag('confirm-apply')) {
    log.err('--confirm-apply 플래그가 필요합니다. 사용자가 계획에 동의했을 때만 적용하세요.');
    process.exitCode = 1; return;
  }
  const buildDir = plan.buildDir;
  if (!exists(path.join(root, buildDir))) { log.err(`계획의 빌드 산출물(${buildDir})이 없습니다. 다시 빌드 후 protect plan 부터.`); process.exitCode = 1; return; }

  // 적용 전 기준선(비교용): 지금 산출물의 정적 검사 결과를 기록해 둔다.
  const baseline = verifyBuild(root, path.join(root, buildDir));
  saveProtectState(root, { baseline: { at: new Date().toISOString(), buildDir, errors: baseline.issues.filter(i => i.sev === 'error').length, warnings: baseline.issues.filter(i => i.sev === 'warn').length } });

  log.title(`보호 적용  ${color.dim('buildDir=' + buildDir + ' · plan=' + approval.sha.slice(0, 12) + '…')}`);
  let res;
  try { res = await runProtectSteps(root, { buildDir, config: cfg, dry: false }); }
  catch (e) { log.err(e.message); process.exitCode = 1; return; }
  if (!res.ok) { process.exitCode = 1; return; }
  saveProtectState(root, { lastApply: { ...loadProtectState(root).lastApply, planSha256: approval.sha } });

  log.title('적용 후 검증');
  const v = runProtectVerify(root, buildDir);
  if (v.errors) {
    log.err(`손상 ${v.errors}건 감지, dcheck protect restore 로 되돌린 뒤 원인을 확인하세요.`);
    process.exitCode = 1;
  } else {
    log.ok(`산출물 정적 검증 통과${v.warnings ? color.dim(` (주의 ${v.warnings}건)`) : ''}. 다시 scan 하면 보호 상태에 반영됩니다.`);
  }
  log.plain(color.dim('  이 도구는 배포하지 않습니다. 배포는 사용자가 따로 승인해 진행하세요.'));
}

// protect restore: 마지막(또는 지정) 백업으로 복원.
// --all: 적용 백업을 최근 것부터 모두 되돌린다(다시 빌드하고 여러 번 적용했을 때 처음 상태로).
// --force: 적용 뒤 직접 고친 파일도 적용 전 원본으로 덮는다(기본은 고친 파일을 그대로 둔다).
function runProtectRestore() {
  try { assertStateDirSafe(root); } catch (e) { log.err(e.message); process.exitCode = 1; return; }
  const from = opt('from', '');
  const all = flag('all');
  const force = flag('force');
  // 이 컴퓨터의 dorms-check 가 서명한 백업만 기본 대상으로 고른다(저장소에 심어 둔 가짜 백업은 고르지 않는다).
  const { ok: verified, other } = verifiedBackups(root);
  const list = from ? [path.resolve(root, from)] : all ? [...verified].reverse() : verified.slice(-1);
  if (!list.length) {
    log.err('복원할 백업이 없습니다.');
    if (other.length) log.warn('  ' + t('cli.restore.ignoredUnverified', { n: other.length }));
    process.exitCode = 1; return;
  }
  if (!from && other.length) log.warn('  ' + t('cli.restore.ignoredUnverified', { n: other.length }));
  const kept = new Set(), blockRestored = new Set(), rejected = new Set();
  for (const b of list) {
    let r;
    try { r = restoreBackup(root, b, { force }); } catch (e) { log.err(e.message); process.exitCode = 1; return; }
    if (r.noManifest) { log.err(`백업 매니페스트를 찾을 수 없습니다: ${path.relative(root, b)}`); process.exitCode = 1; return; }
    if (r.refused) { log.err(t('cli.restore.refused.' + r.refused, { from: path.relative(root, b) })); process.exitCode = 1; return; }
    log.ok(t('cli.restore.done', { restored: r.restored, removed: r.removed, from: path.relative(root, b) }));
    if (r.skipped) log.warn('  ' + t('cli.restore.skipped', { n: r.skipped }));
    r.kept.forEach(x => kept.add(x));
    r.blockRestored.forEach(x => blockRestored.add(x));
    (r.rejected || []).forEach(x => rejected.add(x));
  }
  for (const x of blockRestored) kept.delete(x);
  if (blockRestored.size) log.plain('  ' + t('cli.restore.blockRestored', { files: [...blockRestored].join(', ') }));
  if (kept.size) log.warn('  ' + t('cli.restore.kept', { n: kept.size, files: [...kept].slice(0, 8).join(', ') }));
  if (rejected.size) log.warn('  ' + t('cli.restore.rejectedTargets', { n: rejected.size, files: [...rejected].slice(0, 8).join(', ') }));
  if (all) log.plain('  ' + t('cli.restore.all', { n: list.length }));
  else if (!from) {
    const older = verified.length - 1;
    if (older > 0) log.plain(color.dim('  ' + t('cli.restore.older', { n: older })));
  }
}

// verify: 적용 전후 산출물 정적 검사 비교.
async function runVerify() {
  const cfg = loadConfig(root);
  const plan = loadPlan(root);
  const buildDir = resolveBuildDir(root, (plan && plan.buildDir) || cfg?.protection?.buildDir);
  if (!buildDir) { log.err('빌드 산출물 디렉토리를 찾지 못했습니다. 먼저 빌드하세요.'); process.exitCode = 1; return; }
  log.title(`기능 무손상 검증  ${color.dim('buildDir=' + buildDir)}`);
  const v = runProtectVerify(root, buildDir);
  const st = loadProtectState(root);
  if (st.baseline && st.baseline.buildDir === buildDir) {
    const delta = v.errors - st.baseline.errors;
    log.plain(`  적용 전 기준선: 오류 ${st.baseline.errors}건 → 지금 ${v.errors}건${delta > 0 ? color.red(` (+${delta}, 적용으로 생긴 손상 의심)`) : delta < 0 ? color.green(` (${delta})`) : color.dim(' (변화 없음)')}`);
  }
  if (v.errors) {
    log.err(`검증 실패: 오류 ${v.errors}건. dcheck protect restore 로 되돌릴 수 있습니다.`);
    process.exitCode = 1;
  } else {
    log.ok(`정적 검증 통과${v.warnings ? color.dim(` (주의 ${v.warnings}건)`) : ''}.`);
  }
  // 0.5.2: --url 이 있으면 운영 주소에서 안내가 실제로 보이는지도 확인한다(서버가 다시 빌드하면 사라질 수 있다).
  const url = opt('url', '');
  if (url) await printLiveProvenance(url);
  else log.plain(color.dim('  ' + t('cli.verifyLiveHint')));
}

async function printLiveProvenance(url) {
  log.title(t('cli.liveTitle', { url }));
  let r;
  try { r = await fetchLiveProvenance(url, { allowLocal: flag('allow-local'), provenanceId: provenanceFacts(loadRightsProfile(root)).provenanceId }); }
  catch (error) { r = { ok: false, reason: String(error?.message || error) }; }
  if (!r.ok) { log.warn('  ' + t('cli.liveUnreachable', { reason: r.reason || 'network' })); return r; }
  const rows = [
    ['llms', r.llms], ['robots', r.robotsBlock], ['tdm', r.tdm], ['dormsJson', r.dormsJson],
    ['usage', r.usage], ['html', r.html], ['footer', r.footer], ['jsHeader', r.jsHeader],
  ];
  for (const [k, v] of rows) (v ? log.ok : log.warn)('  ' + t('cli.liveItem.' + k) + ': ' + (v ? t('cli.liveYes') : t('cli.liveNo')));
  if (!r.llms || !r.usage || !r.robotsBlock) log.warn('  ' + t('cli.liveMissingHint'));
  if (!r.jsHeader) log.plain(color.dim('  ' + t('cli.liveJsHint')));
  return r;
}

// protect compare: 복제 의심 주소의 공개 파일에서 내 출처 표식·빌드 지문을 찾아 기록한다(그 주소를 바꾸지 않음).
async function runProtectCompare() {
  const url = opt('url', '');
  if (!url) { log.err('--url <의심 주소> 가 필요합니다.'); process.exitCode = 1; return; }
  const cfg = loadConfig(root);
  const plan = loadPlan(root);
  const buildDir = resolveBuildDir(root, (plan && plan.buildDir) || cfg?.protection?.buildDir);
  log.info(t('cli.compareStart', { url }));
  const r = await compareSuspect(root, {
    url, buildFull: buildDir ? path.join(root, buildDir) : null,
    rightsProfile: loadRightsProfile(root), allowLocal: flag('allow-local'),
  });
  if (!r.ok) { log.err(r.reason); process.exitCode = 1; return; }
  if (r.record.signals.length) {
    log.ok(t('cli.compareFound', { n: r.record.signals.length }));
    for (const sg of r.record.signals) log.plain(`  - ${sg.label}: ${color.dim(sg.where)}`);
  } else {
    log.warn(t('cli.compareNone'));
  }
  if ((r.record.genericMarkers || []).length) log.plain(color.dim('  ' + t('cli.compareGenericOnly', { n: r.record.genericMarkers.length })));
  log.plain('  ' + t('cli.compareSaved', { file: path.relative(root, r.file) }));
  log.plain(color.dim('  ' + t('compare.honest')));
}

async function runProtectCmd() {
  const sub = args[0];
  const subArgs = args.slice(1);
  // opt/flag 는 args 전역을 보므로 서브커맨드 이름만 건너뛰면 그대로 쓸 수 있다.
  void subArgs;
  switch (sub) {
    case 'plan': await runProtectPlan(); break;
    case 'apply': await runProtectApply(); break;
    case 'restore': runProtectRestore(); break;
    case 'compare': await runProtectCompare(); break;
    default:
      log.err('사용법: dcheck protect plan | dcheck protect apply --plan-sha256 <값> --confirm-apply | dcheck protect restore [--from <경로>] | dcheck protect compare --url <의심 주소>');
      process.exitCode = 1;
  }
}

async function runEdzipCmd() {
  const sub = args[0];
  if (!['prepare', 'council'].includes(sub)) {
    log.err('사용법: dcheck edzip prepare [...] | dcheck edzip council --approved-url <에듀집 주소> --confirm-apply [--source-dir <폴더>]');
    process.exitCode = 1;
    return;
  }
  if (sub === 'council') {
    try {
      const result = await prepareCouncilDocuments(root, {
        approvedUrl: opt('approved-url', ''), confirmApply: flag('confirm-apply'), sourceDir: opt('source-dir', ''),
      });
      log.ok(`내부 기안문·학운위 안건 초안 생성: ${path.relative(root, result.outDir)}`);
      log.plain(`  에듀집 확인 완료: ${result.approval.productName}  ${result.approval.normalizedUrl}`);
      log.plain('  05·06·07 HWPX의 Ctrl+F 안내로 학교명·기안자·결재선·일정을 직접 채우세요. 개인정보는 저장하지 않았습니다.');
      log.plain('  한글에서 표 글자가 겹쳐 보이면 문서 전체를 드래그해 복사한 다음, 전체가 선택된 그 상태에서 바로 붙여넣으면 해결됩니다.');
      log.plain('  내부 결재와 학운위 제출은 자동으로 하지 않았습니다. 학교 규정에 맞게 검토한 뒤 제출하세요.');
    } catch (error) {
      log.err(String(error?.message || error));
      process.exitCode = 1;
    }
    return;
  }
  if (!flag('apply')) {
    const plan = buildEdzipPlan(root);
    const file = writeEdzipPlan(root, plan);
    log.ok(`에듀집 제출·통과 준비 계획: ${path.relative(root, file)}`);
    log.plain(`  계획 SHA-256: ${plan.sha256}`);
    log.title(`개인정보를 받지 않는 ${plan.questions.length}가지 확인`);
    for (const q of plan.questions) log.plain(`  - ${q.id}: ${q.ask} (${q.values.join('|')})`);
    log.plain(color.dim('  답은 JSON 파일에 저장하세요. 이름·학교·연락처·서명은 넣지 마세요.'));
    log.plain(color.dim('  계획을 확인한 뒤 --apply --plan-sha256 <값> --confirm-apply --answers <JSON>로 생성합니다.'));
    return;
  }
  let result;
  try {
    result = await applyEdzipPlan(root, {
      planSha256: opt('plan-sha256', ''),
      confirmApply: flag('confirm-apply'),
      answersFile: opt('answers', ''),
      continueOutOfScope: flag('continue-out-of-scope'),
    });
  } catch (error) {
    log.err(String(error?.message || error));
    process.exitCode = 1;
    return;
  }
  if (result.needsContinueConfirmation) {
    log.warn(`현재 답변으로는 선정 기준 적용 대상이 아닐 가능성이 큽니다: ${result.scope.reason}`);
    for (const source of result.sources) log.plain(`  - ${source.title}: ${source.url}`);
    log.plain('  그래도 자료를 준비하려면 같은 명령에 --continue-out-of-scope를 추가하세요.');
    return;
  }
  log.ok(`에듀집 제출용 HWPX·PDF 서류 생성: ${path.relative(root, result.outDir)}`);
  log.plain(`  적용 판정: ${result.scope.status}  ${result.scope.reason}`);
  log.plain('  이름·소속·연락처·서명·인영은 빈칸으로 남겼습니다. 04-submission-guide.hwpx의 Ctrl+F 검색어로 찾아 직접 채우세요.');
  log.plain('  구글폼 제출 뒤 며칠이 지나도 결과나 연락이 없으면 KERIS 교수학습지원부(053-714-0357, 053-714-0308)로 문의해 보세요.');
  log.plain('  한글에서 표 글자가 겹쳐 보이면 문서 전체를 드래그해 복사한 다음, 전체가 선택된 그 상태에서 바로 붙여넣으면 해결됩니다.');
  log.plain('  에듀집 제출은 하지 않았습니다. 확인 완료 뒤 edzip council에 공식 주소를 넣으면 내부 기안문과 학운위 안건 초안을 만듭니다.');
}

// 에이전트 글이 섞인 오류 문장은 터미널 제어 문자를 지운 한 줄로만 찍는다.
function safeLine(t) { return String(t ?? '').replace(/[\u0000-\u001F\u007F-\u009F\u061C\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]+/gu, ' ').slice(0, 400); }

function auditScanSummary() {
  const scan = readJsonSafe(path.join(STATE_DIR, 'scan.json'));
  if (!scan?.results) return null;
  const pick = st => scan.results.filter(r => r.status === st).map(r => r.id);
  return { fail: pick('fail'), unknown: pick('unknown'), at: scan.at || scan.scannedAt || null };
}

function readAuditInput() {
  const file = opt('in', '');
  if (!file) throw new Error('--in <JSON 파일> 이 필요합니다.');
  return readInput(path.resolve(root, file));
}

async function runAuditCmd() {
  const sub = args[0];
  const runOpt = opt('run', '');
  try {
    if (sub === 'plan') {
      const budgetRaw = opt('budget', '');
      const budget = budgetRaw ? Number(budgetRaw) : null;
      if (budgetRaw && (!Number.isInteger(budget) || budget < 1)) throw new Error('--budget 은 1 이상의 정수입니다.');
      const scope = opt('scope', '') ? opt('scope', '').split(',').map(x => x.trim()).filter(Boolean) : [];
      const { runDir, meta, ledger } = planRun(root, { profile: opt('profile', 'standard'), scope, out: opt('out', '') || null, budget, scanSummary: auditScanSummary() });
      const planned = ledger.filter(u => u.status === 'planned').length;
      log.ok(`심층 점검 계획을 만들었습니다: ${runDir}`);
      log.plain(`  ${meta.output_reason}`);
      log.plain(`  범위표 ${ledger.length}단위(예정 ${planned}) · 찾기 묶음 ${meta.hunter_groups.length}개 · 예상 에이전트 ${meta.budget_estimate.planned}회`);
      if (meta.prior.prior_run) log.plain(`  이전 회차 ${meta.prior.prior_run} 이어받음: 그대로인 확인 ${meta.prior.carried.length}건, 다시 볼 것 ${meta.prior.revalidate.length}건`);
      if (meta.run_status === 'incomplete') log.warn('  예산이 정찰과 필수 비평·검증도 못 채웁니다. 범위를 좁히거나 깊이를 낮추세요.');
      else if (meta.budget != null && meta.budget_estimate.planned > meta.budget) log.warn(`  예상 ${meta.budget_estimate.planned}회가 예산 ${meta.budget}회를 넘습니다. 찾는 에이전트는 ${meta.budget_estimate.hunter_allowance}개까지만 맡길 수 있습니다.`);
      log.plain('  다음: architecture.md 를 채우고 AUDIT-PLAN.md 의 순서를 따르세요.');
      return;
    }
    if (sub === 'prompt') {
      const runDir = resolveRunDir(root, runOpt);
      const role = opt('role', '');
      const agentId = opt('agent', '');
      let text;
      if (role === 'hunter') text = huntPrompt(runDir, { agentId, group: opt('group', '') || null, unitIds: opt('units', '') ? opt('units', '').split(',').map(x => x.trim()).filter(Boolean) : [] });
      else if (role === 'verifier') text = verifierPrompt(runDir, { agentId, fingerprint: opt('fingerprint', '') });
      else if (role === 'critic') text = criticPrompt(runDir, { agentId });
      else throw new Error('--role 은 hunter·verifier·critic 중 하나입니다.');
      process.stdout.write(text);
      return;
    }
    if (sub === 'merge') {
      const r = mergeResult(resolveRunDir(root, runOpt), { agentId: opt('agent', ''), input: readAuditInput() });
      if (r.kind === 'critic') log.ok(`범위 비평 반영: 새 단위 ${r.added}개, 다시 맡김 ${r.reassigned}개`);
      else if (!r.accepted.length && r.errors.length) log.warn(`받아들인 단위가 없습니다. 아래 오류를 고쳐 다시 넣어 주세요.`);
      else log.ok(`찾기 결과 반영: 받아들인 단위 ${r.accepted.length}개, 다시 맡길 단위 ${r.reopened.length}개, 후보 ${r.candidates}건, 새 경계 ${r.uncovered}개${r.normalized ? `, 읽은 경로를 확인 기록 기준으로 맞춘 단위 ${r.normalized}개` : ''}`);
      for (const e of r.errors.slice(0, 20)) log.warn('  ' + safeLine(e));
      if (r.errors.length) process.exitCode = 2;
      return;
    }
    if (sub === 'lint') {
      // 찾는 사람이 돌려주기 전에 스스로 형식을 확인한다. 범위표·결과는 바꾸지 않는다.
      const r = mergeResult(resolveRunDir(root, runOpt), { agentId: opt('agent', ''), input: readAuditInput(), dryRun: true });
      if (r.errors.length) { log.err(`형식 오류 ${r.errors.length}건`); for (const e of r.errors.slice(0, 40)) log.plain('  - ' + safeLine(e)); process.exitCode = 2; }
      else log.ok(`형식이 맞습니다. 받아들일 단위 ${r.accepted?.length ?? 0}개, 후보 ${r.candidates ?? 0}건`);
      return;
    }
    if (sub === 'record') {
      const r = recordDecision(resolveRunDir(root, runOpt), { agentId: opt('agent', ''), input: readAuditInput() });
      if (!r.applied.length && !r.pending.length && r.errors.length) log.warn('반영한 기록이 없습니다. 아래 오류를 확인하세요.');
      else log.ok(`검증 기록: 반영 ${r.applied.length}건, 새 담당자 확인 대기 ${r.pending.length}건`);
      for (const e of r.errors.slice(0, 20)) log.warn('  ' + safeLine(e));
      if (r.errors.length) process.exitCode = 2;
      return;
    }
    if (sub === 'promote') {
      const rel = promoteArtifact(resolveRunDir(root, runOpt), { agentId: opt('agent', ''), file: opt('file', '') });
      log.ok(`산출물 승격: ${rel}`);
      return;
    }
    if (sub === 'check') {
      const r = checkRun(resolveRunDir(root, runOpt));
      if (r.errors.length) { log.err(`형식 오류 ${r.errors.length}건`); for (const e of r.errors.slice(0, 30)) log.plain('  - ' + safeLine(e)); process.exitCode = 1; }
      else log.ok('범위표와 결과 기록의 형식이 맞습니다.');
      if (r.reasons.length) {
        log.warn('아직 완료가 아닙니다:'); for (const x of r.reasons) log.plain('  - ' + safeLine(x));
        // 형식 오류(1)와 구분되게 미완료는 3 으로 끝낸다.
        if (!process.exitCode) process.exitCode = 3;
      }
      return;
    }
    if (sub === 'report') {
      const runDir = resolveRunDir(root, runOpt);
      const { chk } = reportRun(root, runDir);
      log.ok(`보고서: ${path.join(runDir, 'AUDIT.md')} (${chk.complete ? '완료' : '미완료'})`);
      if (chk.errors.length) { log.err(`형식 오류 ${chk.errors.length}건이 있어 보고서를 믿기 어렵습니다. dcheck audit check 로 확인하세요.`); process.exitCode = 1; }
      printAuditSummary();
      return;
    }
    log.err('사용법: dcheck audit plan|prompt|lint|merge|record|promote|check|report (dcheck help 참고)');
    process.exitCode = 1;
  } catch (error) {
    log.err(safeLine(error?.message || error));
    process.exitCode = 1;
  }
}

function outputMachineResult(result, { json = false, success = '' } = {}) {
  process.exitCode = result.exitCode ?? (result.ok ? 0 : 2);
  if (json) console.log(JSON.stringify(result, null, 2));
  else if (result.ok) log.ok(success || '요청을 완료했습니다.');
  else log.err((result.code ? result.code + ': ' : '') + (result.reason || '요청을 완료하지 못했습니다.'));
}

// 학교 운영 보안 절차(강제 아님): 지금 상태를 보여 주고 선생님 결정을 기록한다.
async function runOpsCmd() {
  const sub = args[0] && !args[0].startsWith('--') ? args[0] : 'list';
  const json = flag('json');
  if (!stateDirIsSafe()) { outputMachineResult({ ok: false, code: 'UNSAFE_STATE_DIR', exitCode: 2, reason: t('cli.unsafeStateDir') }, { json }); return; }
  const decisions = readOpsDecisions(STATE_DIR);
  if (sub === 'decide') {
    const made = makeDecision({ id: opt('id', ''), choice: opt('choice', ''), reason: opt('reason', '') });
    if (!made.ok) { outputMachineResult({ ok: false, code: 'INVALID_DECISION', exitCode: 1, reason: made.reason }, { json }); return; }
    decisions[opt('id', '')] = made.value;
    safeWrite(root, path.join(STATE_DIR, OPS_DECISIONS_FILE), JSON.stringify(decisions, null, 2) + '\n');
    outputMachineResult({ ok: true, id: opt('id', ''), ...made.value }, { json, success: `기록했어요: ${opt('id', '')} → ${made.value.choice}. dcheck ops 로 안내와 학교 서류 초안을 다시 만드세요.` });
    return;
  }
  if (sub !== 'list') { outputMachineResult({ ok: false, code: 'INVALID_SUBCOMMAND', exitCode: 2, reason: 'dcheck ops [list|decide]' }, { json }); return; }

  const signals = opsCodeSignals(root);
  let config = {};
  let configRead = null;
  let configNote = '';
  if (flag('supabase-config')) {
    const found = detectSupabaseRef(root);
    const explicit = opt('supabase-ref', '');
    if (!explicit && found.conflict) {
      outputMachineResult({ ok: false, code: 'SUPABASE_REF_CONFLICT', exitCode: 2, reason: `프로젝트 번호가 여러 곳에 서로 다르게 적혀 있어요(${found.candidates.map(c => `${c.from}: ${c.ref}`).join(', ')}). 점검할 프로젝트를 --supabase-ref <번호> 로 골라 주세요.` }, { json });
      return;
    }
    const ref = explicit || found.ref || '';
    const token = process.env.SUPABASE_ACCESS_TOKEN || '';
    const got = await readSupabaseConfig({ ref, token });
    configRead = got.ok;
    if (got.ok) { config = mapSupabaseConfig(got.raw); configNote = `Supabase 프로젝트 ${ref} 의 설정 ${Object.keys(got.raw).length}종을 읽었어요(읽기만 함${!explicit && found.from ? `, 번호는 ${found.from} 에서` : ''})`; }
    else configNote = got.reason + (token ? '' : ' 대시보드 Account > Access Tokens 에서 만든 토큰을 SUPABASE_ACCESS_TOKEN 환경 변수로 넣고 다시 실행하세요. 토큰 값은 저장·출력하지 않아요.');
  }
  const scan = readJsonSafe(path.join(STATE_DIR, 'scan.json'));
  const items = buildOpsState({ signals, config, decisions, scan });
  const sheets = sheetRows(items, scan, signals);
  const cfg = loadConfig(root);
  safeWrite(root, path.join(STATE_DIR, 'OPS.md'), renderOpsMd(items, { configRead }));
  safeWrite(root, path.join(STATE_DIR, 'SCHOOL-SELFCHECK.md'), renderSelfcheckMd(sheets, { appName: cfg.app?.name || '' }));
  if (json) {
    console.log(JSON.stringify({ ok: true, command: 'ops', configRead, configNote, items: items.map(i => ({ id: i.id, title: i.title, state: i.state, notes: i.notes, ask: i.ask, decision: i.decision })), sheets }, null, 2));
    return;
  }
  log.title('학교 운영 보안 절차(강제 아님, 하나씩 골라요)');
  if (configNote) log.plain('  ' + configNote);
  for (const i of items) {
    log.plain(`  [${i.stateLabel}] ${i.title} ${color.dim('(' + i.id + ')')}${i.decision ? ' · 결정: ' + i.decision.label : ''}`);
    if (!i.decision && i.state !== 'on') log.plain(color.dim('      ' + i.ask));
  }
  log.plain(color.dim('  안내: .dorms-check/OPS.md · 학교 서류 초안: .dorms-check/SCHOOL-SELFCHECK.md'));
  log.plain(color.dim('  결정 기록: dcheck ops decide --id <항목> --choice do|skip|later|done --reason "<사유>"'));
  log.plain(color.dim('  이 안내는 점검 마크 조건이 아니고 앱 소스를 바꾸지 않아요.'));
}

// AI 보안 하네스(강제 아님): 만드는 중에 AI 가 지킬 점검 봇 · 약속 · 지킴이를 이 프로젝트 안에만 넣고 뺀다.
function runHarnessCmd() {
  const sub = args[0] && !args[0].startsWith('--') ? args[0] : 'list';
  const json = flag('json');
  const version = PKG.version;
  if (!['list', 'add', 'remove'].includes(sub)) { outputMachineResult({ ok: false, code: 'INVALID_SUBCOMMAND', exitCode: 2, reason: 'dcheck harness [list|add|remove] [--items <이름,이름|recommended|all>] [--confirm-apply] [--force]' }, { json }); return; }
  if (sub === 'list') {
    const items = harnessState(root, version);
    if (stateDirIsSafe()) safeWrite(root, path.join(STATE_DIR, 'HARNESS.md'), renderHarnessMd(items, { version }));
    if (json) { console.log(JSON.stringify({ ok: true, command: 'harness', phases: HARNESS_PHASES, groups: HARNESS_GROUPS, items: items.map(i => ({ id: i.id, group: i.group, title: i.title, state: i.state, changedHookLive: i.changedHookLive, recommended: i.recommended, requires: i.requires, what: i.what, why: i.why, side: i.side, files: i.files.map(f => f.dest), hooks: i.hooks.length })) }, null, 2)); return; }
    log.title('AI 보안 하네스(강제 아님, 하나씩 골라요)');
    log.plain('  보안은 세 때로 나눠 챙겨요:');
    for (const p of HARNESS_PHASES) log.plain(`    ${p.id === 'during' ? '▸' : ' '} ${p.name}: ${p.commands.map(c => 'dcheck ' + c).join(' · ')}${p.id === 'during' ? '  (지금 보는 기능)' : ''}`);
    for (const g of HARNESS_GROUPS) {
      log.plain('');
      log.plain(`  ${g.name} · ${g.lead}`);
      for (const i of items.filter(x => x.group === g.id)) {
        log.plain(`    [${i.stateLabel}] ${i.title} ${color.dim('(' + i.id + ')')}${i.recommended ? color.dim(' 추천') : ''}`);
        if (i.state === 'changed' && !i.changedHookLive) log.warn('      도름스체크가 넣은 내용과 다른 파일이 있어요. 직접 고친 것이 아니라면(받은 저장소에 원래 있었다면) 내용을 확인하세요.');
        if (i.changedHookLive) log.warn('      이 훅 파일은 도름스체크가 넣은 내용과 다른데 훅으로 걸려 있어요. 직접 고친 것이 아니라면 내용을 확인하세요.');
      }
    }
    log.plain('');
    log.plain(color.dim('  안내: .dorms-check/HARNESS.md (항목마다 무엇을 하고 왜 필요한지)'));
    log.plain(color.dim('  계획 보기: dcheck harness add --items recommended   넣기: 끝에 --confirm-apply'));
    log.plain(color.dim('  이 프로젝트 안(.claude/ · AGENTS.md)에만 들어가요. 컴퓨터 전체 설정과 점검 마크는 바뀌지 않아요.'));
    return;
  }
  // Claude Code 는 저장소 맨 위 폴더의 .claude/ 를 읽는다. 하위 폴더에서 넣으면 읽히지 않으니 먼저 알린다.
  if (sub === 'add' && !flag('here') && !lexists(path.join(root, '.git'))) {
    let up = path.dirname(root), top = '';
    for (let i = 0; i < 40 && up !== path.dirname(up); i++, up = path.dirname(up)) if (lexists(path.join(up, '.git'))) { top = up; break; }
    if (top) { outputMachineResult({ ok: false, code: 'NOT_PROJECT_ROOT', exitCode: 2, reason: `여기는 저장소의 하위 폴더예요. AI 도구는 저장소 맨 위 폴더(${safeLine(top)})의 .claude/ 를 읽으니 그 폴더에서 다시 실행하세요. 이 폴더에 넣는 것이 맞다면 --here 를 붙이세요.` }, { json }); return; }
  }
  const picked = resolveSelection(opt('items', ''));
  if (!picked.ok) { outputMachineResult({ ok: false, code: 'INVALID_OPTION', exitCode: 2, reason: picked.reason }, { json }); return; }
  const force = flag('force'), confirm = flag('confirm-apply');
  try {
    if (sub === 'add') {
      const plan = planHarness(root, picked.ids, { version, force });
      const blocked = plan.writes.filter(w => w.action === 'blocked').map(w => w.dest).concat(plan.settingsAction === 'blocked' ? ['.claude/settings.json'] : [], plan.agentsAction === 'blocked' ? ['AGENTS.md'] : []);
      const result = confirm ? applyHarness(root, picked.ids, { version, force }) : null;
      const wrote = !!result && result.written.length > 0;
      if (result && stateDirIsSafe()) safeWrite(root, path.join(STATE_DIR, 'harness-applied.json'), JSON.stringify({ version, items: picked.ids, at: new Date().toISOString() }, null, 2) + '\n');
      if (json) { console.log(JSON.stringify({ ok: true, command: 'harness add', applied: !!result, items: picked.ids, addedRequired: picked.added, writes: plan.writes.map(w => ({ dest: w.dest, action: w.action })), settings: plan.settingsAction, hooksHeld: plan.hooksHeld, hooksHeldRegistered: plan.hooksHeldRegistered, agentsMd: plan.agentsAction, blocked, written: result ? result.written : [] }, null, 2)); return; }
      log.title(!confirm ? 'AI 보안 하네스 넣기 계획(아직 아무것도 바꾸지 않았어요)' : wrote ? 'AI 보안 하네스를 넣었어요' : '이미 들어 있어서 바꾼 것이 없어요');
      log.plain(color.dim(`  넣는 곳: ${safeLine(root)}`));
      if (picked.added.length) log.plain(`  함께 필요한 항목을 더했어요: ${picked.added.join(', ')}`);
      for (const w of plan.writes) log.plain(`  ${actionLabel(w.action)}: ${w.dest}`);
      if (plan.settingsAction !== 'none') log.plain(`  ${{ create: '새로 만듦', update: '훅 등록을 더함', keep: '그대로(이미 등록됨)', blocked: '건드리지 않음', held: '등록하지 않음' }[plan.settingsAction]}: .claude/settings.json (훅 ${plan.hooks.length - plan.hooksHeld.length}개. 다른 설정 내용은 그대로이고 줄 모양만 다시 정리될 수 있어요)`);
      if (plan.settingsAction === 'blocked') log.warn('  .claude/settings.json 을 읽을 수 없어 지킴이(훅)를 등록하지 못했어요. 이 상태로는 지킴이가 돌지 않아요. 그 파일을 고친 뒤 다시 실행하세요.');
      const heldNew = plan.hooksHeld.filter(f => !plan.hooksHeldRegistered.includes(f));
      if (heldNew.length) log.warn(`  훅으로 등록하지 않은 파일: ${heldNew.join(', ')} (도름스체크가 넣은 내용과 달라요. 내용을 확인한 뒤 --force 로 덮어 넣을 수 있어요)`);
      if (plan.hooksHeldRegistered.length) log.warn(`  이미 훅으로 걸려 있는데 내용이 도름스체크 것과 다른 파일: ${plan.hooksHeldRegistered.join(', ')} (직접 고친 것이 아니라면 내용을 확인하세요. --force 로 원래 내용으로 되돌릴 수 있어요)`);
      log.plain(`  ${{ create: '새로 만듦', update: '구역을 고침', keep: '그대로', blocked: '건드리지 않음' }[plan.agentsAction]}: AGENTS.md ("보안 하네스" 구역만, 다른 내용은 그대로)`);
      if (blocked.length) log.warn(`  건드리지 않은 곳: ${blocked.join(', ')} (링크이거나 형식을 읽을 수 없어요. 직접 확인해 주세요)`);
      if (!confirm) log.plain(color.dim(plan.changes ? '  이대로 넣으려면 같은 명령 끝에 --confirm-apply 를 붙이세요.' : '  바꿀 것이 없어요. 이미 들어 있어요.'));
      else log.plain(color.dim('  Claude Code 는 새 대화부터 읽어요. 뺄 때는 dcheck harness remove --items <이름> --confirm-apply'));
      return;
    }
    const plan = planRemove(root, picked.ids.filter(id => opt('items', '') === 'all' || opt('items', '') === 'recommended' || opt('items', '').split(',').map(s => s.trim()).includes(id)), { version, force });
    if (plan.dependents.length) { outputMachineResult({ ok: false, code: 'HARNESS_DEPENDENT', exitCode: 2, reason: `다른 항목이 기대고 있어요(${plan.dependents.join(', ')}). 그 항목도 함께 골라 주세요.` }, { json }); return; }
    const result = confirm ? removeHarness(root, plan.ids, { version, force }) : null;
    if (result && stateDirIsSafe() && harnessState(root, version).every(i => i.state === 'off')) { try { unlinkSync(path.join(STATE_DIR, 'harness-applied.json')); } catch { /* 없음 */ } }
    if (json) { console.log(JSON.stringify({ ok: true, command: 'harness remove', applied: !!result, items: plan.ids, deletes: plan.deletes.map(d => ({ dest: d.dest, action: d.action })), settings: plan.settingsAction, removed: result ? result.removed : [] }, null, 2)); return; }
    log.title(confirm ? 'AI 보안 하네스를 뺐어요' : 'AI 보안 하네스 빼기 계획(아직 아무것도 바꾸지 않았어요)');
    for (const d of plan.deletes) log.plain(`  ${actionLabel(d.action)}: ${d.dest}`);
    if (plan.settingsAction === 'update') log.plain('  훅 등록 지움: .claude/settings.json (다른 설정은 그대로)');
    log.plain('  구역 갱신: AGENTS.md ("보안 하네스" 구역만, 남은 항목이 없으면 구역을 지워요)');
    if (!confirm) log.plain(color.dim(plan.changes ? '  이대로 빼려면 같은 명령 끝에 --confirm-apply 를 붙이세요.' : '  뺄 것이 없어요.'));
  } catch (error) {
    outputMachineResult({ ok: false, code: 'HARNESS_FAILED', exitCode: 2, reason: safeLine(error?.message || error) }, { json });
  }
}

// 숫자 옵션: 없으면 기본값, 있는데 0 이상 유한한 수(상한 안)가 아니면 null(호출한 쪽이 멈춘다).
function numOpt(name, d, max = Infinity) {
  if (!args.includes('--' + name)) return d;
  const raw = opt(name, '');
  const v = Number(raw);
  return raw !== '' && Number.isFinite(v) && v >= 0 && v <= max ? v : null;
}

function runDesignCmd() {
  const sub = args[0] && !args[0].startsWith('--') ? args[0] : 'list';
  const json = flag('json');
  if (!stateDirIsSafe()) { outputMachineResult({ ok: false, code: 'UNSAFE_STATE_DIR', exitCode: 2, reason: t('cli.unsafeStateDir') }, { json }); return; }
  const decisions = readDesignDecisions(STATE_DIR);
  if (sub === 'decide') {
    const id = opt('id', '');
    const made = makeDesignDecision({ id, choice: opt('choice', ''), reason: opt('reason', '') });
    if (!made.ok) { outputMachineResult({ ok: false, code: 'INVALID_DECISION', exitCode: 1, reason: made.reason }, { json }); return; }
    decisions[id] = made.value;
    safeWrite(root, path.join(STATE_DIR, DESIGN_DECISIONS_FILE), JSON.stringify(decisions, null, 2) + '\n');
  } else if (!['list', 'report'].includes(sub)) { outputMachineResult({ ok: false, code: 'INVALID_SUBCOMMAND', exitCode: 2, reason: 'dcheck design [list|decide|report]' }, { json }); return; }
  const ideaFile = path.join(STATE_DIR, 'design-idea.txt');
  const ideaArg = opt('idea', '');
  if (ideaArg) safeWrite(root, ideaFile, ideaArg.replace(/[\u0000-\u001F\u007F]+/g, ' ').slice(0, 300) + '\n');
  const appIdea = readDesignIdea(ideaFile);
  const items = buildDesignState({ decisions });
  const drift = designDrift(decisions, designSignals(root));
  safeWrite(root, path.join(STATE_DIR, 'DESIGN.md'), renderDesignMd(items, { drift, appIdea }));
  if (sub === 'decide') { outputMachineResult({ ok: true, id: opt('id', ''), ...decisions[opt('id', '')] }, { json, success: `기록했어요: ${opt('id', '')} → ${items.find(i => i.id === opt('id', ''))?.decision?.label}. .dorms-check/DESIGN.md 를 다시 만들었어요.` }); return; }
  if (json) { console.log(JSON.stringify({ ok: true, command: 'design', appIdea, items: items.map(i => ({ id: i.id, group: i.group, title: i.title, why: i.why, ask: i.ask, choices: Object.fromEntries(Object.entries(i.choices).map(([k, c]) => [k, c.label])), decision: i.decision && { choice: i.decision.choice, label: i.decision.label, keep: i.decision.keep } })), drift }, null, 2)); return; }
  log.title('사전 설계(강제 아님, 하나씩 골라요)');
  if (appIdea) log.plain('  앱: ' + appIdea);
  for (const g of DESIGN_GROUPS) {
    log.plain(`  [${g.name}]`);
    for (const i of items.filter(x => x.group === g.id)) {
      log.plain(`    ${i.decision ? '정함' : '아직'} · ${i.title} ${color.dim('(' + i.id + ')')}${i.decision ? ' → ' + i.decision.label : ''}`);
      if (!i.decision) log.plain(color.dim(`        ${i.ask}  고르기: ${Object.entries(i.choices).map(([k, c]) => k + '=' + c.label).join(' · ')}`));
    }
  }
  if (drift.length) { log.plain('  설계와 다른 곳(코드에서 찾음, 권고):'); for (const d of drift) log.plain('    - ' + d.note); }
  log.plain(color.dim('  결정표·만들면서 지킬 것: .dorms-check/DESIGN.md'));
  log.plain(color.dim('  결정 기록: dcheck design decide --id <항목> --choice <값> [--reason "<이유>"]'));
  log.plain(color.dim('  이 안내는 점검 마크 조건이 아니고 앱 소스를 바꾸지 않아요.'));
}

// 코드만 봐서는 알 수 없는 법률 물음과 자주 헷갈리는 설명. 답을 받거나 저장하지 않는다.
function runLegalCmd() {
  if (flag('json')) { console.log(JSON.stringify({ ok: true, command: 'legal', questions: LEGAL_QUESTIONS, notes: LEGAL_NOTES }, null, 2)); return; }
  log.title('코드로는 알 수 없는 법률 물음');
  log.plain('  답에 따라 할 일이 달라져요. 금지보다 "이렇게 하면 된다"를 먼저 적었어요.');
  for (const q of LEGAL_QUESTIONS) {
    log.plain('');
    log.plain(`  ${q.ask}`);
    log.plain(color.dim(`    왜 묻나요: ${q.why}`));
    for (const a of q.answers) log.plain(`    - ${a.when}: ${a.then}`);
    log.plain(color.dim(`    근거: ${q.basis}`));
  }
  log.title('자주 헷갈리는 것');
  for (const n of LEGAL_NOTES) {
    log.plain('');
    log.plain(`  ${n.title}`);
    log.plain(`    ${n.body}`);
    log.plain(color.dim(`    근거: ${n.basis}`));
  }
  log.plain('');
  log.plain(color.dim('  코드에서 찾을 수 있는 법령 흔적(학교 도면 · 학생 기록 · AI 알림 등)은 dcheck scan 결과의 보안 축에 성격 꼬리표와 함께 나와요.'));
}

function runCostCmd() {
  const sub = args[0] && !args[0].startsWith('--') ? args[0] : 'scan';
  const json = flag('json');
  if (sub === 'open') { runCostOpen(json); return; }
  if (!stateDirIsSafe()) { outputMachineResult({ ok: false, code: 'UNSAFE_STATE_DIR', exitCode: 2, reason: t('cli.unsafeStateDir') }, { json }); return; }
  const decisions = readCostDecisions(STATE_DIR);
  if (sub === 'decide') {
    const id = opt('id', '');
    const made = makeCostDecision({ id, choice: opt('choice', ''), reason: opt('reason', '') });
    if (!made.ok) { outputMachineResult({ ok: false, code: 'INVALID_DECISION', exitCode: 1, reason: made.reason }, { json }); return; }
    decisions[id] = made.value;
    safeWrite(root, path.join(STATE_DIR, COST_DECISIONS_FILE), JSON.stringify(decisions, null, 2) + '\n');
    safeWrite(root, path.join(STATE_DIR, 'COST.md'), renderCostMd(buildCostState({ scan: scanCost(root), hosts: detectHosts(root), decisions })));
    outputMachineResult({ ok: true, id, ...made.value }, { json, success: `기록했어요: ${id} → ${made.value.choice}. .dorms-check/COST.md 를 다시 만들었어요.` });
    return;
  }
  if (sub === 'open') { runCostOpen(json); return; }
  if (!['scan', 'estimate', 'guard', 'tools', 'guide'].includes(sub)) { outputMachineResult({ ok: false, code: 'INVALID_SUBCOMMAND', exitCode: 2, reason: 'dcheck cost [guide|open|scan|estimate|guard|tools|decide]' }, { json }); return; }
  const hosts = detectHosts(root);
  if (sub === 'guide') { runCostGuide(json, hosts); return; }
  if (sub === 'tools') {
    const which = opt('run', '');
    if (!which) {
      if (json) { console.log(JSON.stringify({ ok: true, command: 'cost tools', tools: COST_TOOLS }, null, 2)); return; }
      log.title('함께 쓰면 좋은 오픈소스 도구');
      for (const tool of COST_TOOLS) { log.plain(`  ${tool.name} (${tool.license}) : ${tool.what}`); log.plain(color.dim('      ' + tool.run)); }
      return;
    }
    if (which === 'size') {
      const build = measureBuild(root);
      if (json) { console.log(JSON.stringify({ ok: true, command: 'cost tools size', build }, null, 2)); return; }
      log.title('빌드한 파일 크기(압축 기준, 큰 것부터)');
      if (!build.count) { log.plain('  빌드한 폴더(dist · .next · out · build)를 찾지 못했어요. 먼저 빌드해 주세요.'); return; }
      log.plain(`  ${build.dirs.join(', ')} · 파일 ${build.count}개 · 합계 ${Math.round(build.total / 1024)}KB`);
      for (const r of build.top) log.plain(`    ${String(Math.round(r.gzip / 1024)).padStart(5)}KB  ${r.file}`);
      log.plain(color.dim('  상한을 정해 두려면 size-limit 을 쓰세요(dcheck cost tools 참고).'));
      return;
    }
    if (which === 'knip') {
      log.plain('  knip 5.88.1 을 내려받아 실행해요(처음 한 번). 앱 소스는 바꾸지 않지만, knip 은 이 프로젝트의 설정 파일(next.config 등)을 불러 실행해요. 남에게 받은 저장소라면 돌리지 마세요.');
      // 인자는 고정값뿐이다. 윈도우는 .cmd 를 셸 없이 띄울 수 없어 셸을 쓴다(넘기는 값 없음).
      const child = spawn('npx', ['-y', 'knip@5.88.1', '--no-progress', '--no-exit-code'], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
      child.on('error', e => { log.err('knip 을 실행하지 못했어요: ' + cleanReason(e.message)); process.exitCode = 1; });
      child.on('exit', code => { process.exitCode = code || 0; });
      return;
    }
    outputMachineResult({ ok: false, code: 'UNKNOWN_TOOL', exitCode: 2, reason: '--run 은 size 또는 knip' }, { json });
    return;
  }
  const scan = scanCost(root);
  const state = buildCostState({ scan, hosts, decisions });
  let estimate = null;
  if (sub === 'estimate') {
    const L = ESTIMATE_LIMITS;
    const vals = { users: numOpt('users', 30, L.users), views: numOpt('views', 3, L.views), perView: numOpt('per-view', 5, L.perView), minutes: numOpt('minutes', 40, L.minutes), intervalSec: numOpt('interval', 0, L.intervalSec), days: numOpt('days', 20, L.days) };
    const bad = Object.entries(vals).filter(([, v]) => v === null).map(([k]) => ({ users: '--users', views: '--views', perView: '--per-view', minutes: '--minutes', intervalSec: '--interval', days: '--days' })[k]);
    if (bad.length) { outputMachineResult({ ok: false, code: 'INVALID_OPTION', exitCode: 2, reason: `${bad.join(', ')} 에는 0 이상 숫자를 넣어 주세요(분은 1440, 날은 31 까지).` }, { json }); return; }
    estimate = estimateMonthly(vals);
  }
  safeWrite(root, path.join(STATE_DIR, 'COST.md'), renderCostMd(state, { estimate }));
  if (json) { console.log(JSON.stringify({ ok: true, command: 'cost ' + sub, hosts, codeFiles: state.codeFiles, patterns: state.patterns.map(p => ({ id: p.id, title: p.title, hits: p.hits, decision: p.decision })), guards: state.guards.map(g => ({ id: g.id, name: g.name, steps: g.steps, docs: g.docs, checked: g.checked })), estimate }, null, 2)); return; }
  if (sub === 'estimate') {
    const e = estimate;
    log.title('한 달 요청 어림셈');
    log.plain(`  넣은 값: 사용자 ${e.inputs.users}명 · 하루 ${e.inputs.views}번 열기 · 열 때 요청 ${e.inputs.perView}번 · 열어 두는 ${e.inputs.minutes}분 · 주기 조회 ${e.inputs.intervalSec ? e.inputs.intervalSec + '초마다' : '없음'} · 한 달 ${e.inputs.days}일`);
    log.plain(`  화면 열기 ${e.viewRequests.toLocaleString('ko-KR')}번 + 주기 조회 ${e.pollRequests.toLocaleString('ko-KR')}번 = 약 ${e.total.toLocaleString('ko-KR')}번`);
    log.plain(e.over ? '  100만 번을 넘어요. 주기 조회 간격을 늘리거나 같은 답은 보관하는 쪽을 먼저 봐요.' : '  100만 번 아래예요. 지금 설계로 무료·기본 요금 안에 들 가능성이 높아요.');
    log.plain(color.dim('  대략이에요. 실제 요금은 각 서비스의 사용량 화면이 정답이에요.'));
    return;
  }
  if (sub === 'guard') {
    log.title('비용 한도·알림 켜기');
    if (!state.guards.length) log.plain('  배포하는 곳을 찾지 못했어요. Vercel·Supabase·Cloudflare·Netlify 중 쓰는 곳을 AI 에게 알려 주세요. 안내는 .dorms-check/COST.md 에 있어요.');
    for (const g of state.guards) { log.plain(`  ${g.name}`); g.steps.forEach((st, i) => log.plain(`    ${i + 1}. ${st}`)); log.plain(color.dim(`    공식 문서: ${g.docs} (확인한 날 ${g.checked})`)); }
    return;
  }
  const hit = state.patterns.filter(p => p.hits.length);
  log.title('서버 사용량 점검(강제 아님)');
  log.plain(`  코드 파일 ${state.codeFiles}개 · 배포하는 곳(짐작) ${hosts.join(', ') || '찾지 못함'}`);
  if (!state.codeFiles) log.plain('  살펴볼 코드 파일을 찾지 못했어요. 앱 폴더에서 실행했는지 확인해 주세요.');
  else if (!hit.length) log.plain('  요금을 헛쓰는 무늬를 찾지 못했어요.');
  for (const p of hit) {
    log.plain(`  [${p.hits.length}곳] ${p.title} ${color.dim('(' + p.id + ')')}${p.decision ? ' · 결정: ' + p.decision.label : ''}`);
    for (const h of p.hits.slice(0, 3)) log.plain(color.dim(`      ${cleanReason(h.file)}${h.line ? ':' + h.line : ''}`));
  }
  log.plain(color.dim('  자세한 설명·고치는 법·비용 한도 켜기: .dorms-check/COST.md'));
  log.plain(color.dim('  일부러 둔 자리는 그 줄 가까이에 cost-ok: <이유> 주석을 달면 빠져요.'));
}

function runCostGuide(json, hosts) {
  const prev = readGuideAnswers(STATE_DIR);
  const { next: answers, bad } = mergeGuideAnswers(prev, { scale: opt('scale', ''), ai: opt('ai', ''), login: opt('login', ''), event: opt('event', '') });
  if (bad.length) { outputMachineResult({ ok: false, code: 'INVALID_OPTION', exitCode: 2, reason: bad.join(' · ') }, { json }); return; }
  if (JSON.stringify(answers) !== JSON.stringify(prev)) safeWrite(root, path.join(STATE_DIR, GUIDE_ANSWERS_FILE), JSON.stringify(answers, null, 2) + '\n');
  const scan = scanCost(root);
  const findings = {};
  for (const h of scan.found) findings[h.id] = (findings[h.id] || 0) + 1;
  const signals = guideSignals(root, collectGuideFiles(root, scan.codePaths || []));
  const ctx = buildGuideContext({ answers, signals, findings, hosts, designDecisions: readDesignDecisions(STATE_DIR) });
  const ranked = rankGuide(ctx);
  const missing = missingQuestions(answers);
  safeWrite(root, path.join(STATE_DIR, 'COST-GUIDE.md'), renderGuideMd({ ranked, ctx, answers, missing }));
  if (json) { console.log(JSON.stringify({ ok: true, command: 'cost guide', ladder: GUIDE_LADDER, answers, missing, context: { scale: ctx.scale, store: ctx.store, hosts, aiVendors: ctx.aiVendors, realtime: ctx.realtime, uploads: ctx.uploads, publicSecretAi: ctx.publicSecretAi }, items: ranked }, null, 2)); return; }
  log.title('사용량 길잡이(중요한 것부터)');
  log.plain('  돈을 쓰기 전 순서: ' + GUIDE_LADDER.map(s => `${s.step} ${s.name}`).join(' → '));
  if (missing.length) { log.plain('  먼저 답해 주세요(답하면 순서가 더 정확해져요):'); for (const q of missing) log.plain(color.dim(`    ${q.ask}  --${q.key} ${Object.entries(q.choices).map(([k, v]) => k + '=' + v).join(' · ')}`)); }
  if (!ranked.length) log.plain('  지금 정보로는 걱정할 사용량 문제를 찾지 못했어요.');
  for (const r of ranked) log.plain(`  ${r.rank}. [${r.level}] ${r.title} ${color.dim('(' + r.id + ')')}`);
  log.plain(color.dim('  항목마다 따라 할 단계 · 무료 다른 길 · 요금제가 불가피한 때: .dorms-check/COST-GUIDE.md'));
  log.plain(color.dim('  화면 열기: dcheck cost open <항목> [--step 번호]'));
}

function runCostOpen(json) {
  const id = args[1] && !args[1].startsWith('--') ? args[1] : opt('id', '');
  const stepNo = opt('step', '') ? Number(opt('step', '')) : 0;
  if (opt('step', '') && !(Number.isInteger(stepNo) && stepNo > 0)) { outputMachineResult({ ok: false, code: 'INVALID_OPTION', exitCode: 2, reason: '--step 에는 1 이상 정수를 넣어 주세요.' }, { json }); return; }
  const r = guideOpenTargets(id, stepNo, guideSignals(root, { files: [], envFiles: [] }).aiVendors);
  if (!r.ok) { outputMachineResult({ ok: false, code: 'NO_TARGET', exitCode: 1, reason: r.reason }, { json }); return; }
  if (json) { console.log(JSON.stringify({ ok: true, command: 'cost open', id, targets: r.targets.map(t => ({ step: t.no, url: t.open, label: t.label, button: t.button || '' })) }, null, 2)); if (flag('no-open')) return; }
  for (const t of r.targets) {
    if (!json) { log.plain(`  ${t.no}. ${t.label}: ${t.open}`); if (t.button) log.plain(color.dim('     누를 곳: ' + t.button)); }
    if (flag('no-open')) continue;
    const opener = process.platform === 'darwin' ? ['open', [t.open]] : process.platform === 'win32' ? ['explorer.exe', [t.open]] : ['xdg-open', [t.open]];
    try { const c = spawn(opener[0], opener[1], { stdio: 'ignore', detached: true }); c.on('error', () => log.plain('  브라우저를 열지 못했어요. 위 주소를 직접 열어 주세요.')); c.unref(); }
    catch { log.plain('  브라우저를 열지 못했어요. 위 주소를 직접 열어 주세요.'); }
  }
  if (!json && /supabase\.com\/dashboard\/(project|org)\/_/.test(r.targets.map(t => t.open).join(' '))) log.plain(color.dim('  Supabase 화면이 프로젝트를 고르라고 하면 이 앱의 프로젝트를 누르면 돼요.'));
}

function openUrl(target) {
  const opener = process.platform === 'darwin' ? ['open', [target]] : process.platform === 'win32' ? ['explorer.exe', [target]] : ['xdg-open', [target]];
  try { const c = spawn(opener[0], opener[1], { stdio: 'ignore', detached: true }); c.on('error', () => log.plain('  브라우저를 열지 못했어요. 위 주소를 직접 열어 주세요.')); c.unref(); }
  catch { log.plain('  브라우저를 열지 못했어요. 위 주소를 직접 열어 주세요.'); }
}

async function runMenuServe(features, done, json) {
  const cfg = loadConfig(root);
  const port = opt('port', '') ? Number(opt('port', '')) : 0;
  if (opt('port', '') && !(Number.isInteger(port) && port >= 1024 && port <= 65535)) { outputMachineResult({ ok: false, code: 'INVALID_OPTION', exitCode: 2, reason: '--port 는 1024~65535' }, { json }); return; }
  let srv;
  try { srv = await startMenuServer({ root, stateDir: STATE_DIR, features, version: PKG.version, appName: cfg.app?.name || '', done, port, onLog: m => log.plain('  ' + m) }); }
  catch (e) { outputMachineResult({ ok: false, code: 'SERVE_FAILED', exitCode: 1, reason: '화면 서버를 띄우지 못했어요: ' + cleanReason(e.message) }, { json }); return; }
  log.ok('기능 버튼 화면을 띄웠어요(이 컴퓨터에서만 열려요).');
  log.plain('  주소: ' + srv.url);
  log.plain(color.dim('  AI 세션은 dcheck menu wait 로 버튼이 눌리기를 기다려요. 끄려면 Ctrl+C.'));
  if (!flag('no-open')) openUrl(srv.url);
  await new Promise(resolve => { srv.server.on('close', resolve); process.on('SIGINT', () => { srv.close(); resolve(); }); process.on('SIGTERM', () => { srv.close(); resolve(); }); });
}

async function runMenuWait(features, json) {
  const sec = opt('timeout', '') ? Number(opt('timeout', '')) : 45;
  if (!(Number.isFinite(sec) && sec >= 1 && sec <= 600)) { outputMachineResult({ ok: false, code: 'INVALID_OPTION', exitCode: 2, reason: '--timeout 은 1~600초' }, { json }); return; }
  const until = Date.now() + sec * 1000;
  for (;;) {
    touchListen(root, STATE_DIR);
    const pick = nextWaiting(STATE_DIR);
    if (pick && claimPick(root, STATE_DIR, pick.n)) {
      const brief = pickBrief(features, PKG.version, pick);
      setStatus(root, STATE_DIR, pick.n, brief ? 'running' : 'skipped');
      if (!brief) continue;
      if (json) { console.log(JSON.stringify({ ok: true, command: 'menu wait', picked: brief }, null, 2)); return; }
      log.title(`버튼이 눌렸어요: ${brief.n}. ${brief.name}`);
      log.plain('  아래 요청을 지금 바로 해 주세요. 끝나면 dcheck menu done ' + brief.n + ' 로 알리고, 다시 dcheck menu wait 로 기다려요.');
      log.plain('');
      log.plain(brief.prompt);
      return;
    }
    if (Date.now() >= until) {
      if (json) { console.log(JSON.stringify({ ok: true, command: 'menu wait', picked: null }, null, 2)); return; }
      log.plain('  아직 눌린 버튼이 없어요. 다시 dcheck menu wait 로 기다려요.');
      return;
    }
    await new Promise(r => setTimeout(r, 1000));
  }
}

function runMenuDone(json) {
  const n = Number(args[1]);
  const status = flag('skip') ? 'skipped' : 'done';
  if (!Number.isInteger(n) || !readPicks(STATE_DIR).some(p => p.n === n)) { outputMachineResult({ ok: false, code: 'INVALID_OPTION', exitCode: 2, reason: 'dcheck menu done <번호> (wait 가 알려 준 번호)' }, { json }); return; }
  setStatus(root, STATE_DIR, n, status);
  outputMachineResult({ ok: true, n, status }, { json, success: `${n}번을 ${status === 'done' ? '끝남' : '건너뜀'}으로 표시했어요. 화면에도 보여요.` });
}

async function runMenu() {
  const json = flag('json');
  if (!stateDirIsSafe()) { outputMachineResult({ ok: false, code: 'UNSAFE_STATE_DIR', exitCode: 2, reason: t('cli.unsafeStateDir') }, { json }); return; }
  const features = loadFeatures();
  const done = featureProgress(STATE_DIR);
  const sub = args[0] && !args[0].startsWith('--') ? args[0] : '';
  if (sub === 'serve') return runMenuServe(features, done, json);
  if (sub === 'wait') return runMenuWait(features, json);
  if (sub === 'done') return runMenuDone(json);
  if (sub === 'state') { console.log(JSON.stringify({ ok: true, command: 'menu state', ...stateFor(STATE_DIR) }, null, 2)); return; }
  if (sub) { outputMachineResult({ ok: false, code: 'INVALID_SUBCOMMAND', exitCode: 2, reason: 'dcheck menu [serve|wait|done|state] [--text|--no-open|--json]' }, { json }); return; }
  if (json) { console.log(JSON.stringify({ ok: true, command: 'menu', version: PKG.version, stages: features.stages, features: features.features.map(f => ({ id: f.id, name: f.name, stage: f.stage, when: f.when, minutes: f.minutes, done: !!done[f.id] })) }, null, 2)); return; }
  if (flag('text')) {
    log.title('도름스체크 기능 메뉴(번호를 골라 AI 에게 말해 주세요)');
    for (const l of textMenu(features, done)) log.plain('  ' + l);
    return;
  }
  const cfg = loadConfig(root);
  const file = path.join(STATE_DIR, 'menu.html');
  safeWrite(root, file, renderMenuHtml({ features, version: PKG.version, done, appName: cfg.app?.name || '' }));
  log.ok('기능 메뉴를 만들었어요: .dorms-check/menu.html');
  if (flag('no-open')) return;
  openUrl(file);
}

function removedFeature() {
  const removedOptions = new Set(['--strict', '--git-sha', '--vercel-deployment', '--require-canonical-git-source', '--provider', '--security-only', '--receipt', '--receipt-file']);
  const option = [cmd, ...args].find(value => typeof value === 'string' && removedOptions.has(value.split('=')[0]));
  if (!option && !['gate', 'receipt', 'proxy'].includes(cmd) && !(cmd === 'hooks' && args[0] === 'install')) return false;
  outputMachineResult({
    ok: false, code: 'FEATURE_REMOVED', exitCode: 2,
    reason: '전역 훅 설치와 배포 차단 기능은 제거됐습니다. 점검은 scan으로 새로 요청하고, 이전 설치는 hooks status와 hooks uninstall로 정리하세요.',
  }, { json: flag('json') });
  return true;
}

function runHooksCmd() {
  const sub = args[0];
  const json = flag('json');
  if (!['status', 'uninstall'].includes(sub)) {
    outputMachineResult({ ok: false, code: 'INVALID_COMMAND', exitCode: 2, reason: '사용법: dcheck hooks status|uninstall [--agents codex,claude,gemini,antigravity] [--json]' }, { json });
    return;
  }
  try {
    const selected = opt('agents', ALL_AGENTS.join(','));
    const result = sub === 'status' ? hookStatus({ agents: selected }) : uninstallHooks({ agents: selected });
    outputMachineResult({ ...result, ok: result.ok, exitCode: result.ok ? 0 : 2 }, { json, success: sub === 'status' ? '이전 설치 상태를 확인했습니다.' : '선택한 에이전트의 도름스 훅을 정리했습니다.' });
    if (!json) {
      const status = sub === 'status' ? result : result.status;
      for (const [agent, info] of Object.entries(status.agents)) log.plain('  ' + agent + ': ' + (info.error || (info.managedPresent ? '이전 도름스 훅이 남아 있습니다.' : '도름스 훅이 없습니다.')));
      for (const change of result.changes || []) if (change.backup) log.plain('  원본 백업: ' + change.backup);
      if (result.retainedFiles?.length) log.plain('  참조가 남거나 소유 여부를 확인하지 못한 공용 파일은 보존했습니다.');
    }
  } catch (error) {
    outputMachineResult({ ok: false, code: 'CLEANUP_FAILED', exitCode: 2, reason: error.message }, { json });
  }
}

async function main() {
  if (removedFeature()) return;
  // .dorms-check 가 심볼릭 링크(예: public 을 가리킴)면 결과를 쓰는 명령은 모두 멈춘다.
  if (!['help', '--help', '-h', undefined, 'detect', 'hooks', 'status', 'audit'].includes(cmd) && !stateDirIsSafe()) {
    outputMachineResult({ ok: false, code: 'UNSAFE_STATE_DIR', exitCode: 2, reason: t('cli.unsafeStateDir') }, { json: flag('json') });
    return;
  }
  switch (cmd) {
    case 'detect': printDetect(); break;
    case 'init': await runInit(); break;
    case 'scan': await runScan(); break;
    case 'judge': runJudge(); break;
    case 'interview': runInterview(); break;
    case 'protect': await runProtectCmd(); break;
    case 'edzip': await runEdzipCmd(); break;
    case 'audit': await runAuditCmd(); break;
    case 'ops': await runOpsCmd(); break;
    case 'design': runDesignCmd(); break;
    case 'cost': runCostCmd(); break;
    case 'legal': runLegalCmd(); break;
    case 'menu': await runMenu(); break;
    case 'harness': runHarnessCmd(); break;
    case 'hooks': runHooksCmd(); break;
    case 'verify': await runVerify(); break;
    case 'status': runStatus(); break;
    case 'report': runReport(); break;
    case 'submit': runSubmit(); break;
    case 'help': case '--help': case '-h': case undefined: help(); break;
    default: log.err(`알 수 없는 명령: ${cmd}`); help(); process.exitCode = 1;
  }
}
main().catch(error => {
  outputMachineResult({ ok: false, code: 'COMMAND_FAILED', exitCode: 1, reason: String(error?.message || error) }, { json: flag('json') });
});
