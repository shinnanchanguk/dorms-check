#!/usr/bin/env node
// 도름스체크 하네스: 기계 보안 검사 묶음. 보안 점검 봇이 판단하기 전에 먼저 돌린다.
//   node .claude/dcheck/security-scan.mjs baseline   바뀐 파일 중심(빠름): dcheck scan + semgrep + gitleaks
//   node .claude/dcheck/security-scan.mjs deep       저장소 전체: + trufflehog + osv-scanner + 실재하지 않는 패키지 확인
// 원칙: 읽기만 한다(앱 파일을 바꾸지 않는다). 깔리지 않은 도구는 건너뛰고 무엇을 건너뛰었는지 적는다.
// 이 출력은 첫 근거일 뿐이다. 위험 판정은 보안 점검 봇이 코드를 읽고 한다.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const MODE = process.argv[2] || 'baseline';
if (!['baseline', 'deep'].includes(MODE)) { console.log('사용법: node .claude/dcheck/security-scan.mjs <baseline|deep>'); process.exit(2); }
const ROOT = process.cwd();
const CAP = Math.min(Math.max(parseInt(process.env.DCHECK_SCAN_CAP || '40', 10) || 40, 5), 400);
const DCHECK_URL = 'https://github.com/shinnanchanguk/dorms-check/archive/refs/tags/v__DCHECK_VERSION__.tar.gz';
const WIN = process.platform === 'win32';
const skipped = [];

const head = t => console.log(`\n========== ${t} ==========`);
const note = t => console.log('  ' + t);
// 제어 문자를 지운다(검사 대상에서 온 글이 터미널이나 AI 맥락을 흐리지 않게).
const clean = s => String(s || '').replace(/[\u0000-\u0008\u000b-\u001f\u007f​-‏‪-‮⁦-⁩]/g, '');
function show(text) {
  const lines = clean(text).split('\n').filter(l => l.trim());
  for (const l of lines.slice(0, CAP)) console.log('  ' + l.slice(0, 400));
  if (lines.length > CAP) note(`(${lines.length - CAP}줄 더 있음. DCHECK_SCAN_CAP 으로 늘릴 수 있어요)`);
  return lines.length;
}
// 실행 파일은 PATH 에서 절대 경로로 찾는다. 이 저장소 안에 있는 것 · 상대 경로 항목은 쓰지 않는다
// (윈도우는 현재 폴더의 git.exe 같은 파일을 먼저 실행한다. 남이 준 저장소가 그 자리에 파일을 심어 둘 수 있다).
const ROOT_REAL = (() => { try { return fs.realpathSync(ROOT); } catch { return ROOT; } })();
const inside = p => { const a = WIN ? p.toLowerCase() : p, b = WIN ? ROOT_REAL.toLowerCase() : ROOT_REAL; return a === b || a.startsWith(b + path.sep); };
const exeCache = new Map();
function resolveExe(name) {
  if (exeCache.has(name)) return exeCache.get(name);
  let found = null;
  const exts = WIN ? ['.exe', '.com'] : [''];
  for (const dir of String(process.env.PATH || process.env.Path || '').split(path.delimiter)) {
    if (!dir || !path.isAbsolute(dir)) continue;
    for (const ext of exts) {
      const cand = path.join(dir, name + ext);
      try { const real = fs.realpathSync(cand); if (fs.statSync(real).isFile() && !inside(real) && !inside(cand)) { found = cand; break; } } catch { /* 없음 */ }
    }
    if (found) break;
  }
  exeCache.set(name, found);
  return found;
}
// 프로젝트의 .npmrc 가 받는 곳(registry)을 바꾸지 못하게 고정하고, git 이 묻거나 시스템 설정을 읽지 않게 한다.
const SAFE_ENV = { ...process.env, NoDefaultCurrentDirectoryInExePath: '1', npm_config_registry: 'https://registry.npmjs.org/', GIT_CONFIG_NOSYSTEM: '1', GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' };
// 인자는 배열로만 넘긴다(셸을 거치지 않는다).
function run(cmd, args, opts = {}) {
  const exe = path.isAbsolute(cmd) ? cmd : resolveExe(cmd);
  if (!exe) return { error: new Error('not found'), status: null, stdout: '', stderr: '' };
  return spawnSync(exe, args, { cwd: opts.cwd || ROOT, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: opts.timeout || 180000, windowsHide: true, env: opts.env || SAFE_ENV, shell: false });
}
const have = cmd => { const r = run(cmd, ['--version'], { timeout: 15000 }); return !r.error && r.status === 0; };
// npx 는 지금 돌고 있는 node 옆의 npm 에서 찾아 node 로 직접 돌린다(셸 · npx.cmd 를 거치지 않는다).
function npxCli() {
  const base = path.dirname(process.execPath);
  for (const rel of [['node_modules', 'npm', 'bin', 'npx-cli.js'], ['..', 'lib', 'node_modules', 'npm', 'bin', 'npx-cli.js']]) {
    const cand = path.join(base, ...rel);
    try { if (fs.statSync(cand).isFile() && !inside(fs.realpathSync(cand))) return cand; } catch { /* 없음 */ }
  }
  return null;
}

// 남이 준 저장소의 .git/config 가 git 을 부를 때 명령을 돌리게 할 수 있다. 훅 · 파일 감시 · 바깥 diff · 페이저 길은 끄고 부른다.
// 필터 드라이버(.gitattributes + filter.*.clean)는 이것으로 못 막는다. 믿을 수 없는 저장소라면 이 검사를 돌리기 전에 .git/config 를 먼저 읽는다.
const GIT_SAFE = ['-c', 'core.fsmonitor=', '-c', `core.hooksPath=${os.devNull}`, '-c', 'diff.external=', '-c', 'core.pager=cat', '-c', 'protocol.ext.allow=never', '-c', 'core.untrackedCache=false', '-c', 'core.sshCommand=false'];
function changedFiles() {
  const out = new Set();
  for (const a of [['diff', '--name-only', 'HEAD'], ['diff', '--name-only', '--staged'], ['ls-files', '--others', '--exclude-standard']]) {
    const r = run('git', [...GIT_SAFE, ...a], { timeout: 30000 });
    if (!r.error && r.status === 0) for (const l of r.stdout.split('\n')) if (l.trim()) out.add(l.trim());
  }
  return [...out].filter(f => {
    if (f.startsWith('-') || f.includes('\0') || f.startsWith('.claude/')) return false;
    try { const st = fs.lstatSync(path.join(ROOT, f)); return st.isFile() && st.size < 2 * 1024 * 1024; } catch { return false; }
  });
}

const changed = changedFiles();
console.log(`도름스체크 하네스 기계 검사  mode=${MODE}  ${new Date().toISOString()}`);
console.log(`바뀐 파일 ${changed.length}개 (baseline 에서 semgrep 은 이 파일만, 나머지 검사는 저장소 전체를 봐요)`);

// 1) dcheck scan: 비밀값 · 브라우저 묶음의 비밀 · 위험한 코드 · Supabase 마이그레이션(RLS) · 헤더 설정
head('도름스체크 scan (코드만)');
{
  const cli = npxCli();
  const scanArgs = ['-y', DCHECK_URL, 'scan', '--code-only', '--json'];
  // npx 는 빈 임시 폴더에서 띄운다. 이 저장소를 현재 폴더로 띄우면 npm 이 저장소의 .npmrc(script-shell · 프록시 등)를 읽어
  // 남이 준 저장소가 내 컴퓨터에서 명령을 돌릴 수 있다. 점검할 폴더는 DCHECK_ROOT 로 넘긴다.
  const blank = fs.mkdtempSync(path.join(os.tmpdir(), 'dcheck-npx-'));
  // 빈 package.json 을 둬서 npm 이 위쪽 폴더(공용 임시 폴더)의 설정을 찾아 올라가지 않게 한다.
  try { fs.chmodSync(blank, 0o700); fs.writeFileSync(path.join(blank, 'package.json'), '{}\n', { flag: 'wx', mode: 0o600 }); } catch { /* 아래에서 실행 실패로 드러난다 */ }
  const r = cli ? run(process.execPath, [cli, ...scanArgs], { timeout: 240000, cwd: blank, env: { ...SAFE_ENV, DCHECK_ROOT: ROOT_REAL } }) : WIN ? { stdout: '' } : run('npx', scanArgs, { timeout: 240000, cwd: blank, env: { ...SAFE_ENV, DCHECK_ROOT: ROOT_REAL } });
  try { fs.rmSync(blank, { recursive: true, force: true }); } catch { /* 빈 폴더 */ }
  let parsed = null;
  try { parsed = JSON.parse(String(r.stdout || '').slice(String(r.stdout || '').indexOf('{'))); } catch { /* 아래에서 처리 */ }
  if (parsed && Array.isArray(parsed.results)) {
    // 통과 · 해당 없음은 빼고, 어디서 걸렸는지(파일:줄)를 함께 보여 준다.
    const items = parsed.results.filter(x => x && !['pass', 'ok', 'skip', 'na'].includes(String(x.status || '').toLowerCase()));
    if (!items.length) note('눈에 띄는 항목 없음');
    else show(items.map(x => {
      const hits = Array.isArray(x.evidence?.hits) ? x.evidence.hits.slice(0, 5).map(h => `${h.file}${h.line ? ':' + h.line : ''}`).join(', ') : '';
      return `[${x.status}] ${x.id} ${String(x.observed || '').slice(0, 160)}${hits ? ' @ ' + hits : ''}`;
    }).join('\n'));
    note(`자세한 보고서: npx -y ${DCHECK_URL} report`);
  } else { skipped.push('dcheck scan'); note('돌리지 못했어요(네트워크 또는 Node 20 이상 필요). 보고에 "dcheck scan 미실행"이라고 적으세요.'); }
  try {
    const gi = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
    if (!/^\/?\.dorms-check\/?\s*$/m.test(gi)) note('주의: .gitignore 에 .dorms-check/ 가 없어요. 점검 결과(약점 설명)가 커밋되지 않게 넣으세요.');
  } catch { note('주의: .gitignore 가 없어요. .dorms-check/ 와 .env* 를 넣어 만드세요.'); }
}

// 2) semgrep: 코드 패턴 검사
head('Semgrep (코드 패턴)');
if (have('semgrep')) {
  const confs = (process.env.DCHECK_SEMGREP_CONFIG || 'p/security-audit p/secrets').split(/\s+/).filter(c => /^[\w./:@-]+$/.test(c)).flatMap(c => ['--config', c]);
  const targets = MODE === 'baseline' ? changed.slice(0, 400) : ['.'];
  if (fs.existsSync(path.join(ROOT, '.semgrepignore'))) note('참고: 저장소에 .semgrepignore 가 있어요. 일부 파일이 검사에서 빠졌을 수 있으니 그 파일을 확인하세요.');
  if (!targets.length) note('바뀐 파일이 없어 건너뜀');
  else {
    const r = run('semgrep', [...confs, '--metrics=off', '--timeout', '60', '--quiet', '--', ...targets], { timeout: 300000 });
    // semgrep 은 0(없음) · 1(걸림)만 정상이다. 그 밖(규칙을 못 받음 등)은 돌리지 못한 것으로 적는다.
    if (r.error || ![0, 1].includes(r.status)) { skipped.push('semgrep(실패)'); note('돌리지 못했어요: ' + clean(String(r.stderr || r.error?.message || '').split('\n').find(l => l.trim()) || '알 수 없는 오류').slice(0, 200)); }
    else if (!show(r.stdout)) note('걸린 것 없음');
  }
} else { skipped.push('semgrep'); note('건너뜀(깔려 있지 않음). 깔려면: brew install semgrep 또는 pipx install semgrep'); }

// 3) gitleaks: 비밀값
head('Gitleaks (비밀값)');
if (have('gitleaks')) {
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dcheck-gl-')), 'r.json');
  const gr = run('gitleaks', ['detect', '--source', '.', '--no-git', '--no-banner', '--redact', '--report-format', 'json', '--report-path', tmp]);
  let found = null;
  try { found = JSON.parse(fs.readFileSync(tmp, 'utf8')); } catch { /* 보고 파일이 없으면 실패 */ }
  try { fs.rmSync(path.dirname(tmp), { recursive: true, force: true }); } catch { /* 남아도 값은 가려져 있다 */ }
  if (gr.error || ![0, 1].includes(gr.status) || !Array.isArray(found)) { skipped.push('gitleaks(실패)'); note('돌리지 못했어요. 보고에 "gitleaks 미실행"이라고 적으세요.'); }
  else {
    if (found.length) show(found.map(f => `[${f.RuleID}] ${f.File}:${f.StartLine}`).join('\n'));
    if (['.gitleaks.toml', '.gitleaksignore'].some(f => fs.existsSync(path.join(ROOT, f)))) note('참고: 저장소에 gitleaks 설정(.gitleaks.toml · .gitleaksignore)이 있어요. 허용 목록으로 빠진 것이 없는지 그 파일을 확인하세요.');
    note(`gitleaks ${found.length}건(값은 가려서 보여요. 시험용 가짜 값인지 파일을 열어 확인하세요)`);
  }
} else { skipped.push('gitleaks'); note('건너뜀(깔려 있지 않음). 깔려면: brew install gitleaks'); }

if (MODE === 'deep') {
  // 4) trufflehog: 비밀값이 실제로 살아 있는지
  head('TruffleHog (살아 있는 비밀값)');
  if (have('trufflehog')) {
    // 확인 모드는 찾은 값을 그 서비스에 보내 살아 있는지 본다. 그래서 기본은 끔이고, 내 저장소에서 원할 때만 DCHECK_TRUFFLEHOG_VERIFY=1.
    const verify = process.env.DCHECK_TRUFFLEHOG_VERIFY === '1';
    const r = run('trufflehog', ['filesystem', '.', verify ? '--results=verified' : '--no-verification', '--no-update', '--json'], { timeout: 300000 });
    const hits = [];
    for (const l of r.stdout.split('\n')) { try { const j = JSON.parse(l); if (j.SourceMetadata) hits.push(`${j.Verified ? '살아 있음' : '미확인'}  ${j.DetectorName}  ${j.SourceMetadata?.Data?.Filesystem?.file || '?'}`); } catch { /* 줄이 아님 */ } }
    if (hits.length) show(hits.join('\n')); else note(verify ? '살아 있는 비밀값 없음' : '후보 없음');
    if (!verify) note('(후보가 실제로 살아 있는지는 확인하지 않았어요. 내 저장소라면 DCHECK_TRUFFLEHOG_VERIFY=1 로 확인할 수 있어요)');
  } else { skipped.push('trufflehog'); note('건너뜀(깔려 있지 않음). 깔려면: brew install trufflehog'); }

  // 5) osv-scanner: 의존성의 알려진 약점
  head('OSV-Scanner (의존성의 알려진 약점)');
  if (have('osv-scanner')) {
    const r = run('osv-scanner', ['scan', 'source', '--recursive', '.'], { timeout: 300000 });
    if (r.status === 0) note('알려진 약점 없음');
    else if (r.status === 1) show(r.stdout);
    else note('읽을 목록 파일이 없거나 처리 오류');
  } else { skipped.push('osv-scanner'); note('건너뜀(깔려 있지 않음). 깔려면: brew install osv-scanner'); }

  // 6) 실재하지 않는 패키지(AI 가 지어낸 이름). 알려진 약점 목록에는 안 잡힌다.
  head('실재하지 않는 패키지');
  await slopsquat();
}

head('요약');
note(skipped.length ? `건너뛴 검사: ${skipped.join(', ')} (보고에 그대로 적으세요)` : '모든 검사를 돌렸어요');
note('이 출력은 첫 근거예요. 보안 점검 봇이 코드를 읽고 점검표와 함께 판정해요.');

async function slopsquat() {
  const names = { npm: new Set(), pypi: new Set() };
  // 따로 받는 곳이 정해진 묶음(@회사/…)은 공개 레지스트리에 이름을 묻지 않는다(비공개 패키지 이름이 새지 않게).
  const privateScopes = new Set();
  try { for (const m of fs.readFileSync(path.join(ROOT, '.npmrc'), 'utf8').matchAll(/^\s*(@[\w.-]+):registry\s*=/gm)) privateScopes.add(m[1]); } catch { /* 없음 */ }
  const skip = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'vendor', '.venv', 'venv']);
  (function walk(dir, depth) {
    if (depth > 2) return;
    let ents = [];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const p = path.join(dir, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) { if (!skip.has(e.name) && !e.name.startsWith('.')) walk(p, depth + 1); continue; }
      let text = '';
      try { if (fs.statSync(p).size > 1024 * 1024) continue; text = fs.readFileSync(p, 'utf8'); } catch { continue; }
      if (e.name === 'package.json') {
        try { const j = JSON.parse(text); for (const k of ['dependencies', 'devDependencies', 'peerDependencies']) for (const n of Object.keys(j[k] || {})) if (/^(@[\w.-]+\/)?[\w.-]+$/.test(n) && !privateScopes.has(n.split('/')[0])) names.npm.add(n); } catch { /* 깨진 파일 */ }
      } else if (/^requirements(-dev)?\.txt$/.test(e.name)) {
        for (const l of text.split('\n')) { const n = l.trim().split(/[<>=!~ \[;#]/)[0].trim(); if (/^[A-Za-z0-9][\w.-]*$/.test(n)) names.pypi.add(n); }
      }
    }
  })(ROOT, 0);
  const checks = [...[...names.npm].map(n => ['npm', n, 'https://registry.npmjs.org/' + n.replace('/', '%2F')]), ...[...names.pypi].map(n => ['pypi', n, 'https://pypi.org/pypi/' + encodeURIComponent(n) + '/json'])].slice(0, 150);
  if (!checks.length) { note('package.json · requirements.txt 가 없어 볼 것이 없어요'); return; }
  const state = await Promise.all(checks.map(async ([eco, name, url]) => {
    try { const r = await fetch(url, { signal: AbortSignal.timeout(6000), headers: { 'user-agent': 'dcheck-harness' } }); return [eco, name, r.status === 404 ? 'missing' : r.ok ? 'ok' : 'unknown']; } catch { return [eco, name, 'unknown']; }
  }));
  const missing = state.filter(s => s[2] === 'missing'), okN = state.filter(s => s[2] === 'ok').length, unknown = state.filter(s => s[2] === 'unknown').length;
  for (const m of missing) note(`레지스트리에 없음: [${m[0]}] ${clean(m[1])} (지어낸 이름일 수 있어요. 설치하지 말고 확인하세요)`);
  if (!missing.length) note(okN ? `확인한 ${okN}개는 모두 실제로 있어요` : '레지스트리에 닿지 못해 판정을 미뤘어요');
  if (unknown) note(`확인하지 못한 것 ${unknown}개(네트워크). 통과로 치지 않아요`);
}
