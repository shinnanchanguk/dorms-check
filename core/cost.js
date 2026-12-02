// 서버 사용량(dcheck cost): 요금을 헛쓰는 코드 무늬 찾기 · 한 달 요청 어림셈 · 비용 한도 켜는 곳 · 오픈소스 도구.
// 읽기 전용이고 네트워크를 쓰지 않는다(knip 실행만 선생님이 --run 으로 고를 때 npx 로 받는다).
// 무늬 판정은 ~/.claude/scripts/cost-audit.mjs(도름스 운영 하네스)에서 옮겼다. 고치면 두 곳을 함께 맞춘다.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { COST_PATTERNS, COST_GUARDS, COST_TOOLS, COST_BENCHMARK, COST_CHOICES, GUARD_CHOICES, COST_SERVICE_LIMITS } from '../catalog/cost.js';
import { walk, assertSafeSource } from './util.js';
import { redactString } from './redact.js';
import { cleanReason } from './school-ops.js';
import { GIT_SAFE, GIT_ENV } from '../audit/run.js';

export const COST_DECISIONS_FILE = 'cost-decisions.json';
const CODE = /\.(jsx?|tsx?|mjs|cjs|vue|svelte|astro|html?)$/i;
const SKIP = /(^|\/)(node_modules|\.next[^/]*|dist|build|out|coverage|vendor|public|tests?|__tests__|e2e|scripts|docs|\.claude|\.dorms-check|\.git)\//;
const STOPS = /visibilityState|document\.hidden|visibilitychange|useVisiblePolling|usePageVisible|pageVisible/;
const CALLS = /\bfetch\s*\(|\.from\s*\(\s*['"`]|\.rpc\s*\(|\brefetch\s*\(|axios\./;
const PERSONAL = /cookie|headers\s*\(|\buser\b|\bviewer\b|session|\bauth|token|supabase|\badmin|secret|signature|request\.(json|formData|text)\s*\(|export\s+(async\s+)?function\s+(POST|PUT|PATCH|DELETE)\b|export\s+const\s+(POST|PUT|PATCH|DELETE)\b/i;
const POLLS = /\bfetch\s*\(|\.rpc\s*\(|\.from\s*\(|\b(load|reload|refresh|refetch|read|poll|sync|pull|check|update|tick|beat|ping)\w*\s*\(/i;
const IMG = /\.(png|jpe?g|gif|webp|avif|bmp|tiff?)$/i;
const BIG_IMAGE = 500 * 1024;
const DOWNLOAD = /\.(pdf|zip|7z|rar|hwp|hwpx|pptx?|docx?|xlsx?|mp4|mov|m4v|webm|mp3|wav|m4a|dmg|exe|msi|apk)$/i;
const BIG_DOWNLOAD = 2 * 1024 * 1024;
const SHEET_DB = /sheets\.googleapis\.com|script\.google\.com\/macros|google\.sheets\(|from\s+['"](google-spreadsheet|lowdb[^'"]*|better-sqlite3|sqlite3|node-json-db)['"]|require\(\s*['"](google-spreadsheet|lowdb|better-sqlite3|sqlite3|node-json-db)['"]\s*\)/;
const MAX_BUILD_FILE = 20 * 1024 * 1024;

// ── 운영 기록에서 온 무늬(0.7.0) ──
const STYLE = /\.(css|scss|sass|less)$/i;
const GATE_FILE = /(^|\/)(middleware|proxy)\.(js|ts|mjs)$/;
const GATE_ROOT = /^(src\/)?(middleware|proxy)\.(js|ts|mjs)$/;
const GATE_CALL = /\bawait\s+fetch\s*\(|\.auth\.(getUser|getSession|getClaims)\s*\(|\.from\s*\(\s*['"`]|\.rpc\s*\(/;
const HAS_LIMIT = /AbortSignal\.timeout|AbortController|Promise\.race|\bsetTimeout\s{0,4}\(|\bwithTimeout\s{0,4}\(|\btimeout\s{0,4}:/;
const LOOP_HEAD = /\bfor\s*(?:await\s*)?\(\s*(?:const|let|var)\s[^()=;]{1,120}\s(?:of|in)\s|\.(?:forEach|map)\(\s*async\b/;
// 읽기만 본다(쓰기 · 저장소 · 함수 호출을 차례로 하는 반복문은 흔하고 정당하다).
const LOOP_CALL = /\bfetch\s*\(|\.from\s*\(\s*['"`][\w-]+['"`]\s*\)\s*\.select\s*\(|\bgetDocs?\s*\(|\baxios\.get\s*\(/;
const LOOP_BATCH = /\b(chunk|batch|page|slice)\w*\b|\sof\s+\[/i;
// 쪽 나누기(.range · offset · cursor)와 바깥 주소로 보내는 요청(푸시 · 메일처럼 묶을 수 없는 것)은 뺀다.
const LOOP_PAGED = /\.range\s{0,4}\(|\boffset\b|\bcursor\b|\bfetch\s{0,4}\(\s{0,4}['"`]https?:/i;
const READS_USER = /\bcookies\(\s{0,8}\)|\.cookies\b|\bheaders\(\s{0,8}\)\s{0,8}\)?\s{0,8}\.get\(\s{0,8}['"](?:authorization|Authorization|cookie|Cookie)['"]|\.headers\.(?:get\(\s{0,8}['"](?:authorization|Authorization|cookie|Cookie)['"]|authorization\b|cookie\b)|auth\.(?:getUser|getSession|getClaims)\s{0,8}\(|getServerSession\s{0,8}\(|currentUser\s{0,8}\(/;
const HEAVY_LATE = new Set(['xlsx', 'exceljs', 'jspdf', 'html2canvas', 'html2pdf.js', 'pdf-lib', 'docx', 'jszip', 'pptxgenjs', 'tesseract.js', '@ffmpeg/ffmpeg']);
const HEAVY_CORE = new Set(['three', '@react-three/fiber', 'chart.js', 'echarts', 'plotly.js', 'plotly.js-dist', 'mermaid', 'monaco-editor', '@monaco-editor/react', 'pdfjs-dist']);
const ENTRY = /^(src\/)?((main|index|App)|app\/layout|pages\/_app|routes\/\+layout)\.(jsx?|tsx?|svelte)$/;
const SEARCH_SCAN = /\.(ilike|like)\(\s*['"`][\w.]+['"`]\s*,\s*['"`]%|\.or\(\s*['"`][^)]*\.ilike\.%|\bilike\s+'%'\s*\|\||\bilike\s+'%\$\{/i;
const DATA_URL = /\.toDataURL\s*\(|\breadAsDataURL\s*\(/;
const DB_WRITE = /\.(insert|upsert)\s*\(|\.from\(\s*['"`][\w-]+['"`]\s*\)\s*\.update\s*\(|\b(setDoc|addDoc|updateDoc)\s*\(/;
const TO_STORAGE = /\.upload\s*\(|\buploadBytes\w*\s*\(|\buploadString\s*\(/;
const SHARED_IP_API = /https:\/\/api\.github\.com\//;
const DEPLOY_CMD = /\b(?:vercel|netlify)\s[^"'\n]{0,160}--prod\b|amondnet\/vercel-action|netlify\/actions\/cli/;
const CHEAP_ANIM = new Set(['transform', 'opacity', 'translate', 'rotate', 'scale', 'offset-distance', 'animation-timing-function']);
// 부른 쪽을 비밀값으로 확인하는 흔적. x-vercel-cron 헤더만 보는 것 · require( 는 확인으로 치지 않는다.
const CRON_GUARD = /CRON_SECRET|authorization|\b\w{0,40}(?:auth|secret|verif|guard|assert)\w{0,40}\s{0,4}\(/i;
const BUNDLED = /^(public|static|resources|src-tauri\/(resources|assets|icons))\//;
const BIG_INSTALLER = 50 * 1024 * 1024;

const cut = t => (t.length > 2000 ? t.slice(0, 2000) : t);
const pkgBase = name => (name.startsWith('@') ? name.split('/').slice(0, 2).join('/') : name.split('/')[0]);

// 끝없이 도는 애니메이션 가운데 위치·투명도 밖의 속성을 바꾸는 것. [{ index, name, props }]
// 남이 준 파일을 읽으므로 일의 양에 상한을 둔다(키프레임 300개 · 본문 4000자 · 선언 2000개 · 걸린 곳 50개).
export function busyAnimations(text) {
  if (!text.includes('@keyframes')) return [];
  const frames = new Map();
  const re = /@keyframes\s+([\w-]{1,80})\s*\{/g;
  let m, seen = 0;
  while ((m = re.exec(text)) && seen++ < 300) {
    let depth = 1, k = re.lastIndex;
    const stop = Math.min(text.length, re.lastIndex + 4000);
    for (; k < stop && depth > 0; k++) { const c = text[k]; if (c === '{') depth++; else if (c === '}') depth--; }
    const props = [...text.slice(re.lastIndex, k).matchAll(/(?:^|[;{\s])([a-z][a-z-]{0,40})\s*:/g)].map(x => x[1]).filter(q => !CHEAP_ANIM.has(q));
    if (props.length) frames.set(m[1], [...new Set(props)].slice(0, 4)); else frames.delete(m[1]);
    re.lastIndex = k;
  }
  if (!frames.size) return [];
  const nl = []; for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) nl.push(i);
  const lineAt = pos => { let lo = 0, hi = nl.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (nl[mid] < pos) lo = mid + 1; else hi = mid; } return lo; };
  const hits = [];
  let decls = 0;
  for (const d of text.matchAll(/animation(-name)?\s*:\s*([^;{}]{1,300})/g)) {
    if (decls++ >= 2000 || hits.length >= 50) break;
    let forever = /\binfinite\b/.test(d[2]);
    // animation-name 과 iteration-count 를 따로 적은 경우: 같은 규칙 안(앞뒤 600자)에서만 찾는다.
    if (!forever && d[1]) forever = /animation-iteration-count\s*:\s*infinite/.test(text.slice(Math.max(0, d.index - 600), d.index + 600));
    if (!forever) continue;
    for (const word of d[2].split(/[\s,]+/)) { const props = frames.get(word); if (props) { hits.push({ index: lineAt(d.index), name: word, props }); break; } }
  }
  return hits;
}

// 폴더가 저장소 안이고 그 길에 링크가 없는지.
function assertSafeDir(root, dir) {
  const st = fs.lstatSync(dir);
  if (!st.isDirectory()) throw new Error('notdir');
  const rel = path.relative(root, dir).split(path.sep).filter(Boolean);
  let cur = root;
  for (const part of rel) { cur = path.join(cur, part); if (fs.lstatSync(cur).isSymbolicLink()) throw new Error('symlink'); }
  const real = fs.realpathSync(dir), realRoot = fs.realpathSync(root);
  if (!(real === realRoot || real.startsWith(realRoot + path.sep))) throw new Error('outside');
}

// 결정 파일은 남이 심어 둘 수 있으니 크기를 먼저 본다.
export function readJsonCapped(p, max = 256 * 1024) {
  try { const st = fs.lstatSync(p); if (!st.isFile() || st.size > max) return null; return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; }
}

export function allowed(lines, index) {
  for (let i = Math.max(0, index - 2); i <= index; i++) if (/cost-ok/.test(lines[i] ?? '')) return true;
  return false;
}

// useEffect( 의 괄호가 닫히는 줄과, 두 번째 값(의존 배열) 없이 닫혔는지. 40줄 안에 못 닫히면 판정하지 않는다.
function effectEnd(lines, start) {
  let depth = 0, seen = false, last = '';
  for (let i = start; i < Math.min(lines.length, start + 40); i++) {
    const l = lines[i].slice(0, 2000).replace(/(['"`])(?:\\.|(?!\1|\\).)*\1/g, '""');
    for (let k = i === start ? l.indexOf('useEffect') : 0; k < l.length; k++) {
      const c = l[k];
      if (c === '(' || c === '{' || c === '[') { depth++; seen = true; }
      else if (c === ')' || c === '}' || c === ']') { depth--; if (seen && depth === 0) return { line: i, noDeps: last === '}' }; }
      if (!/\s/.test(c)) last = c;
    }
  }
  return null;
}

// 파일 하나에서 무늬를 찾는다. file 은 저장소 기준 상대 경로(슬래시).
export function scanCostFile(file, text) {
  const out = [], lines = text.split('\n');
  const push = (id, index, note) => { if (!allowed(lines, index)) out.push({ id, file, line: index + 1, note: cleanReason(redactString(String(note))).slice(0, 90) }); };
  const base = path.basename(file);
  if (base === 'vercel.json') {
    lines.forEach((l, i) => { const m = l.match(/"schedule"\s*:\s*"([^"]+)"/); if (!m) return; const minute = m[1].trim().split(/\s+/)[0]; if (minute === '*' || /^\*\/[1-4]$/.test(minute)) push('cost.cron-frequent', i, m[1]); });
    return out;
  }
  if (/\.github\/workflows\/[^/]+\.ya?ml$/.test(file)) {
    lines.forEach((l, i) => { const m = l.match(/cron:\s*['"]([^'"]+)['"]/); if (m) { const minute = m[1].trim().split(/\s+/)[0]; if (minute === '*' || /^\*\/([1-9]|1[0-4])$/.test(minute)) push('cost.cron-frequent', i, m[1]); } if (DEPLOY_CMD.test(cut(l))) push('cost.double-deploy', i, cut(l).trim()); });
    return out;
  }
  if (file === 'package.json') {
    lines.forEach((l, i) => { l = cut(l); if (/"\s*:\s*"/.test(l) && DEPLOY_CMD.test(l)) push('cost.double-deploy', i, l.trim()); });
    return out;
  }
  if (STYLE.test(file)) {
    if (!SKIP.test(file)) for (const a of busyAnimations(text)) push('cost.anim-busy', a.index, `${a.name}: ${a.props.join(', ')}`);
    return out;
  }
  if (!CODE.test(file) || SKIP.test(file)) return out;
  const callsServer = CALLS.test(text), stops = STOPS.test(text);
  const loopSeen = new Set();
  // Next.js app 폴더의 화면 파일은 'use client' 가 없으면 서버에서만 돈다.
  const serverComponent = /(^|\/)app\//.test(file) && /\.[jt]sx?$/.test(file) && !/^\s*['"]use client['"]/m.test(text);
  const usesLink = /from\s+['"]next\/link['"]/.test(text);
  const isRoute = /\/(route|\+server)\.[jt]s$/.test(file) || /(^|\/)api\//.test(file);
  const isServer = /^\s*['"]use server['"]/m.test(text) || /\.server\.[jt]sx?$/.test(file);
  const usesSupabase = /supabase/i.test(text);
  // 브라우저에서 도는 코드로 보이는 파일만(서버 함수 · 설정 · 명령줄 도구는 뺀다).
  const inBrowser = !isRoute && !isServer && !/\.config\.[cm]?[jt]s$|\.[cm]js$|(^|\/)supabase\/functions\//.test(file) && !/process\.env\.(?!NEXT_PUBLIC_|REACT_APP_|VITE_)|\bDeno\.|from\s+['"]node:|\brequire\(|['"]server-only['"]/.test(text);
  lines.forEach((l, i) => {
    if (/\bsetInterval\s*\(/.test(l) && callsServer && !stops && POLLS.test(lines.slice(i, i + 4).join('\n').replace(/setInterval\s*\(/, '')) && !/set(Now|Tick|Time|Clock|Elapsed|Seconds|Remaining)\s*\(/.test(lines.slice(i, i + 2).join(' '))) push('cost.poll-no-stop', i, l.trim());
    if (/refreshWhenHidden\s*:\s*true|refetchIntervalInBackground\s*:\s*true/.test(l)) push('cost.poll-hidden', i, l.trim());
    const iv = l.match(/(?:refreshInterval|refetchInterval|pollInterval)\s*[:=]\s*(\d[\d_]*)/);
    if (iv) { const ms = Number(iv[1].replace(/_/g, '')); if (ms > 0 && ms < 10_000) push('cost.poll-fast', i, l.trim()); }
    if (/new\s+(?:Next)?Response\s*\(\s*[\w.]+\.body\b/.test(l)) push('cost.proxy-body', i, l.trim());
    // 표 전체 불러오기: select 다음 몇 줄 안에 쪽 나누기 · 한 줄 고르기 · 거르기가 없을 때(Supabase · Firestore).
    if (/\.from\(\s*['"`][\w-]+['"`]\s*\)\s*\.select\(/.test(l) || /\.select\(/.test(l) && /\.from\(\s*['"`]/.test(lines[i - 1] || '')) {
      const near = lines.slice(i, i + 6).join(' ');
      if (!/\.(limit|range|single|maybeSingle|eq|in|match|filter|neq|gt|gte|lt|lte|like|ilike|is|textSearch|or|contains)\s*\(|head\s*:\s*true|count\s*:/.test(near)) push('cost.load-all', i, l.trim());
    }
    if (/getDocs\(\s*collection\(/.test(l)) push('cost.load-all', i, l.trim());
    const raw = l; l = cut(l);
    if (LOOP_HEAD.test(l) && !LOOP_BATCH.test(l)) {
      const hit = (j, b) => { if (!loopSeen.has(j)) { loopSeen.add(j); push('cost.one-by-one', j, b.trim()); } };
      if (/\bawait\b/.test(l) && !/\.storage\b/.test(l) && !LOOP_PAGED.test(l) && LOOP_CALL.test(l)) hit(i, l);
      else {
        const indent = l.match(/^\s*/)[0].length;
        for (let j = i + 1; j < Math.min(lines.length, i + 14); j++) {
          const b = cut(lines[j]); if (!b.trim()) continue;
          if (b.match(/^\s*/)[0].length <= indent) break;
          if (LOOP_HEAD.test(b)) break; // 안쪽 반복문은 그 줄에서 따로 본다
          if (!/\bawait\b/.test(b) || /\.storage\b/.test(b)) continue;
          // 다음 줄로 이어지는 체인(.from(...) 다음 줄의 .select)만 붙여 본다.
          const next = cut(lines[j + 1] || '').trim();
          const whole = next.startsWith('.') ? `${b}${next}` : b;
          if (LOOP_PAGED.test(whole) || LOOP_PAGED.test(cut(lines[j + 2] || ''))) break;
          if (LOOP_CALL.test(whole)) { hit(j, b); break; }
        }
      }
    }
    if (SEARCH_SCAN.test(l) && !/\.(limit|range|single|maybeSingle)\s{0,4}\(/.test(`${l} ${cut(lines[i + 1] || '')} ${cut(lines[i + 2] || '')}`)) push('cost.search-scan', i, l.trim());
    if (usesSupabase) {
      const cap = l.match(/\.limit\(\s*(\d[\d_]*)\s*\)/) || l.match(/\.range\(\s*0\s*,\s*(\d[\d_]*)\s*\)/);
      if (cap && Number(cap[1].replace(/_/g, '')) > 1000) push('cost.row-cap', i, l.trim());
    }
    if (inBrowser && SHARED_IP_API.test(l) && !/^\s*(\/\/|\*)/.test(l)) push('cost.shared-ip-api', i, l.trim());
    if (inBrowser && !serverComponent) {
      const im = l.match(/^\s*import\s+(?!type\b)[^'"]*?from\s+['"]([^'"./][^'"]*)['"]/) || l.match(/^\s*import\s+['"]([^'"./][^'"]*)['"]/);
      if (im) { const name = pkgBase(im[1]); if (HEAVY_LATE.has(name) || (HEAVY_CORE.has(name) && ENTRY.test(file))) push('cost.heavy-import', i, name); }
    }
    l = raw;
    if (/\buseEffect\s*\(/.test(l)) { const end = effectEnd(lines, i); if (end && end.noDeps && CALLS.test(lines.slice(i, end.line + 1).join('\n'))) push('cost.effect-loop', i, l.trim()); }
  });
  { const i = lines.findIndex(l => SHEET_DB.test(l)); if (i >= 0) push('cost.sheet-db', i, lines[i].trim()); }
  if (isRoute && !PERSONAL.test(text) && !/s-maxage|max-age=[1-9]|revalidate\s*=\s*[1-9]/.test(text)) { const i = lines.findIndex(l => /no-store|force-dynamic/.test(l)); if (i >= 0) push('cost.no-cache', i, lines[i].trim()); }
  if (GATE_FILE.test(file)) {
    if (GATE_ROOT.test(file)) {
      const wide = lines.findIndex(l => /matcher\s{0,20}:\s{0,20}\[?\s{0,20}['"`]\/(?:\(\.\*\)|:path\*)['"`]/.test(cut(l)));
      if (!/\bmatcher\b/.test(text)) push('cost.gate-all', Math.max(0, lines.findIndex(l => /\bexport\b/.test(l))), 'matcher 없음');
      else if (wide >= 0) push('cost.gate-all', wide, lines[wide].trim());
    }
    if (!lines.some(l => !/^\s*(\/\/|\*|\/\*)/.test(l) && HAS_LIMIT.test(cut(l)))) { const i = lines.findIndex(l => GATE_CALL.test(cut(l))); if (i >= 0) push('cost.gate-no-timeout', i, lines[i].trim()); }
  }
  if (isRoute && !/\bprivate\b/.test(text) && lines.some(l => READS_USER.test(cut(l)))) { const i = lines.findIndex(l => /s-maxage\s*=\s*[1-9$]/.test(l)); if (i >= 0) push('cost.cache-personal', i, lines[i].trim()); }
  if (DATA_URL.test(text) && !TO_STORAGE.test(text) && !/qrcode/i.test(text)) { const i = lines.findIndex(l => DB_WRITE.test(l)); if (i >= 0) push('cost.data-url-db', i, lines[i].trim()); }
  for (const a of busyAnimations(text)) push('cost.anim-busy', a.index, `${a.name}: ${a.props.join(', ')}`);
  if (usesLink) {
    for (const m of text.matchAll(/<Link\b([^>]{0,2000})>/g)) {
      if (/\bprefetch\b/.test(m[1]) || /\{\s*\.\.\./.test(m[1])) continue;
      push('cost.link-prefetch', text.slice(0, m.index).split('\n').length - 1, m[0].replace(/\s+/g, ' '));
    }
  }
  return out;
}

export function scanCost(root) {
  const found = [];
  const rel = f => path.relative(root, f).split(path.sep).join('/');
  const read = f => { try { const st = fs.lstatSync(f); if (!st.isFile() || st.size > 1_500_000) return null; return fs.readFileSync(f, 'utf8'); } catch { return null; } };
  // git 저장소면 git 이 아는 파일만(빌드·내려받은 폴더를 건너뛰고 큰 저장소에서도 빠르게). 아니면 폴더를 훑는다.
  let files = [];
  try {
    const out = execFileSync('git', ['-C', root, ...GIT_SAFE, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: GIT_ENV, maxBuffer: 64 * 1024 * 1024 });
    files = [...new Set(out.split('\0').filter(Boolean))].map(f => path.join(root, f));
  } catch { files = []; }
  if (!files.length) files = walk(root, { maxFiles: 60000 });
  let codeFiles = 0;
  const codePaths = [];
  const rels = new Set(files.map(rel));
  const rootPkg = readJsonCapped(path.join(root, 'package.json'), 1024 * 1024) || {};
  const rootDeps = { ...(rootPkg.dependencies || {}), ...(rootPkg.devDependencies || {}) };
  const desktop = rels.has('src-tauri/tauri.conf.json') || Boolean(rootDeps.electron || rootDeps['electron-builder'] || rootDeps['@tauri-apps/cli']);
  let bundled = 0, gitDeployOff = false;
  const cronPaths = [];
  for (const f of files) {
    const r = rel(f);
    if (desktop && BUNDLED.test(r)) { try { assertSafeSource(root, root, f); bundled += fs.statSync(f).size; } catch { /* 건너뜀 */ } }
    // 중간 폴더까지 링크가 아니고 저장소 안인 파일만 읽는다(받아 온 저장소가 src 를 바깥으로 이어 둘 수 있다).
    try { assertSafeSource(root, root, f); } catch { continue; }
    if (DOWNLOAD.test(r) && !/(^|\/)(node_modules|\.next[^/]*|dist|build|out|\.git|\.dorms-check|coverage)\//.test(r)) {
      try { const size = fs.statSync(f).size; if (size > BIG_DOWNLOAD) found.push({ id: 'cost.big-download', file: r, line: 0, note: `${(size / 1048576).toFixed(1)}MB` }); } catch { /* 건너뜀 */ }
      continue;
    }
    if (IMG.test(r) && !/(^|\/)(node_modules|\.next[^/]*|dist|build|out|\.git|\.dorms-check|coverage)\//.test(r)) {
      try { const size = fs.statSync(f).size; if (size > BIG_IMAGE) found.push({ id: 'cost.big-image', file: r, line: 0, note: `${Math.round(size / 1024)}KB` }); } catch { /* 건너뜀 */ }
      continue;
    }
    const extra = r === 'package.json' || (STYLE.test(r) && !SKIP.test(r));
    if (!(extra || path.basename(r) === 'vercel.json' || /\.github\/workflows\//.test(r) || (CODE.test(r) && !SKIP.test(r)))) continue;
    const text = read(f); if (text == null) continue;
    if (r === 'vercel.json') { try { const de = JSON.parse(text)?.git?.deploymentEnabled; if (de === false || (de && typeof de === 'object' && ['main', 'master', '*', '**'].some(b => de[b] === false))) gitDeployOff = true; } catch { /* 건너뜀 */ } }
    if (r === 'vercel.json') { try { for (const c of JSON.parse(text).crons || []) { const cp = typeof c?.path === 'string' ? c.path.split('?')[0].replace(/\/+$/, '') : ''; if (/^\/[\w\-./\[\]]{1,200}$/.test(cp) && !cp.includes('..')) cronPaths.push(cp); } } catch { /* 건너뜀 */ } }
    if (!extra) { codeFiles++; if (codePaths.length < 4000) codePaths.push(r); }
    found.push(...scanCostFile(r, text));
  }
  // 예약 작업 경로 파일에 부른 쪽을 확인하는 흔적이 없는지(없으면 아무나 부를 수 있다).
  for (const p of [...new Set(cronPaths)].slice(0, 50)) {
    const stem = p.slice(1);
    const cands = ['', 'src/'].flatMap(pre => ['ts', 'js', 'mjs', 'tsx'].flatMap(e => [`${pre}app/${stem}/route.${e}`, `${pre}pages/${stem}.${e}`, `${stem}.${e}`]));
    const hit = cands.find(c => rels.has(c)); if (!hit) continue;
    const full = path.join(root, hit);
    try { assertSafeSource(root, root, full); } catch { continue; }
    const text = read(full); if (text == null || /cost-ok/.test(text)) continue;
    const tl = text.split('\n');
    if (!tl.some(l => CRON_GUARD.test(cut(l)))) found.push({ id: 'cost.cron-open', file: hit, line: Math.max(0, tl.findIndex(l => /export\s+(default|async|function|const)/.test(cut(l)))) + 1, note: cleanReason(redactString(p)).slice(0, 90) });
  }
  if (desktop && bundled > BIG_INSTALLER) found.push({ id: 'cost.installer-bulk', file: 'public · resources', line: 0, note: `${Math.round(bundled / 1048576)}MB` });
  // 깃 연동 자동 배포를 꺼 둔 저장소는 명령줄 배포가 유일한 길이라 겹치지 않는다.
  return { found: gitDeployOff ? found.filter(h => h.id !== 'cost.double-deploy') : found, codeFiles, codePaths };
}

// 배포하는 곳 짐작(설정 파일·패키지 기준).
export function detectHosts(root) {
  const pkg = readJsonCapped(path.join(root, 'package.json'), 1024 * 1024) || {};
  const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
  const has = f => fs.existsSync(path.join(root, f));
  const hosts = new Set();
  if (has('vercel.json') || has('.vercel') || deps.next) hosts.add('vercel');
  if (has('supabase') || deps['@supabase/supabase-js'] || deps['@supabase/ssr']) hosts.add('supabase');
  if (has('wrangler.toml') || has('wrangler.json') || has('wrangler.jsonc') || deps.wrangler) hosts.add('cloudflare');
  if (has('netlify.toml') || has('.netlify')) hosts.add('netlify');
  return [...hosts];
}

// 한 달 요청 어림셈: 동시 사용자 × (열어 두는 분 ÷ 간격 분) × 화면당 요청 × 하루 × 날 수.
export const ESTIMATE_LIMITS = { users: 100000, views: 100, perView: 500, minutes: 1440, intervalSec: 86400, days: 31 };

export function estimateMonthly({ users = 30, minutes = 40, intervalSec = 0, perView = 5, views = 3, days = 20 } = {}) {
  const n = v => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : 0);
  const u = n(users), m = n(minutes), iv = n(intervalSec), pv = n(perView), vw = n(views), d = n(days);
  const viewRequests = u * vw * pv * d;
  const pollRequests = iv > 0 ? u * Math.floor((m * 60) / iv) * d : 0;
  const total = viewRequests + pollRequests;
  return { inputs: { users: u, minutes: m, intervalSec: iv, perView: pv, views: vw, days: d }, viewRequests, pollRequests, total, over: total > COST_BENCHMARK.monthlyRequestsWarn };
}

// 빌드 결과 크기(압축 기준). 다운로드 없음.
export function measureBuild(root) {
  const dirs = ['.next/static', 'dist', 'out', 'build'].map(d => path.join(root, d)).filter(d => { try { assertSafeDir(root, d); return true; } catch { return false; } });
  const rows = [];
  for (const d of dirs) for (const f of walk(d, { exts: ['.js', '.css', '.mjs'], ignore: new Set(['node_modules', 'cache']), maxFiles: 5000 })) {
    try { assertSafeSource(root, root, f); if (fs.statSync(f).size > MAX_BUILD_FILE) continue; const buf = fs.readFileSync(f); rows.push({ file: path.relative(root, f).split(path.sep).join('/'), raw: buf.length, gzip: zlib.gzipSync(buf).length }); } catch { /* 건너뜀 */ }
  }
  rows.sort((a, b) => b.gzip - a.gzip);
  return { dirs: dirs.map(d => path.relative(root, d)), total: rows.reduce((s, r) => s + r.gzip, 0), top: rows.slice(0, 15), count: rows.length };
}

export function readCostDecisions(stateDir) {
  const j = readJsonCapped(path.join(stateDir, COST_DECISIONS_FILE));
  return j && typeof j === 'object' && !Array.isArray(j) ? j : {};
}

const DECIDABLE = new Set([...COST_PATTERNS.map(p => p.id), ...COST_GUARDS.map(g => g.id)]);
export function makeCostDecision({ id, choice, reason }) {
  if (!DECIDABLE.has(id)) return { ok: false, reason: `알 수 없는 항목: ${cleanReason(id)} (dcheck cost 로 목록 확인)` };
  if (!Object.hasOwn(COST_CHOICES, choice)) return { ok: false, reason: `--choice 는 ${Object.keys(COST_CHOICES).join('|')} 중 하나` };
  const r = cleanReason(reason);
  if (choice === 'skip' && r.length < 4) return { ok: false, reason: '그대로 두기로 할 때는 이유(--reason)를 적어 주세요.' };
  return { ok: true, value: { choice, reason: r, at: new Date().toISOString() } };
}
function validDecision(d, labels = COST_CHOICES) {
  if (!d || typeof d !== 'object' || !Object.hasOwn(COST_CHOICES, d.choice)) return null;
  const reason = typeof d.reason === 'string' ? cleanReason(d.reason) : '';
  if (d.choice === 'skip' && reason.length < 4) return null;
  return { choice: d.choice, reason, label: labels[d.choice] };
}

export function buildCostState({ scan, hosts = [], decisions = {} }) {
  const byId = new Map();
  for (const h of scan.found) byId.set(h.id, [...(byId.get(h.id) || []), h]);
  const patterns = COST_PATTERNS.map(p => ({ ...p, hits: byId.get(p.id) || [], decision: validDecision(decisions[p.id]) }));
  const guards = COST_GUARDS.filter(g => hosts.includes(g.host)).map(g => ({ ...g, decision: validDecision(decisions[g.id], GUARD_CHOICES) }));
  return { patterns, guards, hosts, codeFiles: scan.codeFiles };
}

const esc = t => cleanReason(t).replace(/\|/g, '\\|').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/`/g, "'");

export function renderCostMd(state, { estimate = null, build = null } = {}) {
  const hit = state.patterns.filter(p => p.hits.length);
  const L = ['# 서버 사용량 점검', '',
    '요금을 헛쓰는 설계를 코드에서 찾고, 비용 한도를 켜는 곳을 정리했어요. 점검 마크 조건이 아니고 강제 항목도 아니에요. 일부러 그렇게 둔 자리는 그 줄 가까이에 `cost-ok: <이유>` 주석을 달면 다음부터 빼요.', '',
    `- 살펴본 코드 파일: ${state.codeFiles}개`, `- 걸린 무늬: ${hit.length} / ${state.patterns.length}`,
    `- 배포하는 곳(짐작): ${state.hosts.length ? state.hosts.join(', ') : '찾지 못함'}`,
    '- 결정 기록: `dcheck cost decide --id <항목> --choice do|skip|later|done [--reason "<이유>"]`', '',
    '| 무늬 | 걸린 곳 | 선생님 결정 |', '|---|---|---|'];
  for (const p of state.patterns) L.push(`| ${esc(p.title)} | ${p.hits.length} | ${p.decision ? esc(p.decision.label + (p.decision.reason ? `: ${p.decision.reason}` : '')) : p.hits.length ? '아직' : '해당 없음'} |`);
  L.push('');
  for (const p of hit) {
    L.push(`## ${p.title}`, '', `- 항목 번호: \`${p.id}\``, `- 왜 문제인가요: ${p.why}`, `- 실제로 있었던 일: ${p.case}`, `- 고치는 법: ${p.how}`, '- 걸린 곳:');
    for (const h of p.hits.slice(0, 12)) L.push(`  - \`${esc(h.file)}${h.line ? ':' + h.line : ''}\` ${esc(h.note)}`);
    if (p.hits.length > 12) L.push(`  - 그 밖 ${p.hits.length - 12}곳`);
    L.push('');
  }
  if (estimate) {
    const e = estimate;
    L.push('## 한 달 요청 어림셈', '',
      `- 넣은 값: 사용자 ${e.inputs.users}명 · 하루 ${e.inputs.views}번 열기 · 열 때 요청 ${e.inputs.perView}번 · 열어 두는 ${e.inputs.minutes}분 · 주기 조회 ${e.inputs.intervalSec ? e.inputs.intervalSec + '초마다' : '없음'} · 한 달 ${e.inputs.days}일`,
      `- 화면 열기: ${e.viewRequests.toLocaleString('ko-KR')}번 · 주기 조회: ${e.pollRequests.toLocaleString('ko-KR')}번 · 합계 약 ${e.total.toLocaleString('ko-KR')}번`,
      e.over ? '- 100만 번을 넘어요. 주기 조회 간격을 늘리거나, 같은 답은 CDN 에 보관하는 쪽을 먼저 봐요.' : '- 100만 번 아래예요. 지금 설계로 무료·기본 요금 안에 들 가능성이 높아요.', '');
  }
  if (build) {
    L.push('## 첫 화면 파일 크기(압축 기준)', '', build.count ? `- ${build.dirs.join(', ')} 의 파일 ${build.count}개, 합계 ${Math.round(build.total / 1024)}KB` : '- 빌드한 폴더(dist · .next · out · build)를 찾지 못했어요. 먼저 빌드해 주세요.');
    for (const r of build.top) L.push(`  - \`${esc(r.file)}\` ${Math.round(r.gzip / 1024)}KB`);
    L.push('');
  }
  if (state.guards.length) {
    L.push('## 비용 한도·알림 켜기', '');
    for (const g of state.guards) {
      L.push(`### ${g.name}`, '', ...g.steps.map((s, i) => `${i + 1}. ${s}`), '', `- 공식 문서: ${g.docs} (확인한 날: ${g.checked}, 화면 이름은 바뀔 수 있어요)`, `- 결정: ${g.decision ? g.decision.label : '아직'} (항목 번호 \`${g.id}\`)`, '');
    }
  }
  L.push('## 함께 쓰면 좋은 오픈소스 도구', '', '| 도구 | 하는 일 | 라이선스 | 쓰는 법 |', '|---|---|---|---|');
  for (const t of COST_TOOLS) L.push(`| ${esc(t.name)} | ${esc(t.what)} | ${t.license} | ${esc(t.run)} |`);
  L.push('', '## 저장소 · 서비스 한도(동시에 많이 쓸 때 먼저 보는 것)', '', '| 서비스 | 한도 | 이런 앱에 | 공식 문서 |', '|---|---|---|---|');
  for (const x of COST_SERVICE_LIMITS) L.push(`| ${esc(x.service)} | ${esc(x.limit)} | ${esc(x.fit)} | ${x.docs} |`);
  L.push('', '## 기준(바뀔 수 있어요)', '', ...COST_BENCHMARK.notes.map(n => `- ${n}`), `- 확인한 날: ${COST_BENCHMARK.checked}`, '',
    '> 어림셈은 대략이에요. 실제 요금은 각 서비스의 사용량 화면이 정답이에요. 한 달에 한 번은 그 화면을 직접 봐요.');
  return L.join('\n') + '\n';
}
