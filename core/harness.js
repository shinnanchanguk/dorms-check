// AI 보안 하네스(dcheck harness): 고른 항목을 이 프로젝트 안(.claude/ · AGENTS.md)에만 넣고 뺀다.
// 전역 에이전트 설정(~/.claude 등)은 읽지도 쓰지도 않는다. 선생님이 고친 파일은 덮지 않는다.
// 쓰기는 safeWrite(링크 · 폴더 밖 거절)로만 하고, 넣은 파일의 지문을 .claude/dcheck/harness.json 에 남겨 다음에 구분한다.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HARNESS_ITEMS, HARNESS_GROUPS, HARNESS_PHASES } from '../catalog/harness.js';
import { safeWrite, safeUnlink, assertSafeTarget, sha256 } from './util.js';

const TEMPLATE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'templates', 'harness');
export const HARNESS_MANIFEST = '.claude/dcheck/harness.json';
export const SETTINGS_FILE = '.claude/settings.json';
export const AGENTS_FILE = 'AGENTS.md';
export const AGENTS_START = '<!-- dcheck-harness:start -->';
export const AGENTS_END = '<!-- dcheck-harness:end -->';
const MAX_BYTES = 1024 * 1024;
const BY_ID = new Map(HARNESS_ITEMS.map(i => [i.id, i]));

export function templateText(src, version) {
  return fs.readFileSync(path.join(TEMPLATE_DIR, src), 'utf8').replaceAll('__DCHECK_VERSION__', version);
}

// 링크는 따라가지 않고, 큰 파일은 읽지 않는다. 없으면 null, 읽을 수 없으면 false.
function readPlain(root, rel) {
  const abs = path.join(root, rel);
  let st;
  try { st = fs.lstatSync(abs); } catch (e) { return e.code === 'ENOENT' ? null : false; }
  if (!st.isFile() || st.size > MAX_BYTES) return false;
  try { assertSafeTarget(root, abs); return fs.readFileSync(abs, 'utf8'); } catch { return false; }
}

function readManifest(root) {
  const text = readPlain(root, HARNESS_MANIFEST);
  if (typeof text !== 'string') return { version: '', files: {}, created: [] };
  try {
    const j = JSON.parse(text);
    const files = {};
    if (j && typeof j.files === 'object' && j.files) for (const [k, v] of Object.entries(j.files)) if (typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)) files[k] = v;
    // created: 하네스가 새로 만든 공용 파일(빼고 나서 비면 지운다). 이 두 이름 말고는 받지 않는다.
    const created = Array.isArray(j.created) ? j.created.filter(c => c === SETTINGS_FILE || c === AGENTS_FILE) : [];
    return { version: typeof j.version === 'string' ? j.version.slice(0, 40) : '', files, created };
  } catch { return { version: '', files: {}, created: [] }; }
}

export function hookCommand(file) { return `node "$CLAUDE_PROJECT_DIR/${file}"`; }
// 우리가 넣은 명령과 글자까지 같은 것만 우리 훅으로 본다(경로가 주석 등에 들어 있기만 한 다른 명령을 우리 것으로 세지 않는다).
const isOurHook = (h, file) => h && typeof h.command === 'string' && h.command.trim() === hookCommand(file);

// settings.json: 없으면 {}, 깨졌거나 읽을 수 없으면 null(건드리지 않는다).
function readSettings(root) {
  const text = readPlain(root, SETTINGS_FILE);
  if (text === null) return {};
  if (text === false) return null;
  try { const j = JSON.parse(text); return j && typeof j === 'object' && !Array.isArray(j) ? j : null; } catch { return null; }
}
function hookRegistered(settings, hook) {
  const groups = settings?.hooks?.[hook.event];
  return Array.isArray(groups) && groups.some(g => Array.isArray(g?.hooks) && g.hooks.some(h => isOurHook(h, hook.file)));
}

// 파일 하나의 상태: absent(없음) · same(지금 판 그대로) · stale(우리가 넣은 옛 판) · changed(선생님이 고침) · blocked(링크 · 너무 큼)
function fileState(root, f, version, manifest) {
  const cur = readPlain(root, f.dest);
  if (cur === null) return 'absent';
  if (cur === false) return 'blocked';
  if (cur === templateText(f.src, version)) return 'same';
  return manifest.files[f.dest] === sha256(cur) ? 'stale' : 'changed';
}

const STATE_LABEL = { on: '들어 있음', off: '없음', partial: '일부만', update: '새 판 있음', changed: '고쳐 씀' };

export function harnessState(root, version) {
  const manifest = readManifest(root);
  const settings = readSettings(root);
  return HARNESS_ITEMS.map(item => {
    const files = item.files.map(f => ({ ...f, state: fileState(root, f, version, manifest) }));
    const hooks = (item.hooks || []).map(h => ({ ...h, registered: settings ? hookRegistered(settings, h) : false }));
    const present = files.filter(f => f.state !== 'absent').length;
    let state = 'off';
    if (present === files.length && hooks.every(h => h.registered)) state = files.some(f => f.state === 'changed' || f.state === 'blocked') ? 'changed' : files.some(f => f.state === 'stale') ? 'update' : 'on';
    else if (present > 0 || hooks.some(h => h.registered)) state = 'partial';
    const changedHookLive = hooks.some(h => h.registered && files.some(f => f.dest === h.file && f.state === 'changed'));
    return { changedHookLive, id: item.id, group: item.group, title: item.title, what: item.what, why: item.why, side: item.side, recommended: item.recommended, requires: item.requires, state, stateLabel: STATE_LABEL[state], files, hooks };
  });
}

// 고른 항목 이름을 확인하고, 필요한 항목(requires)을 앞에 붙인다.
export function resolveSelection(spec) {
  const raw = String(spec || '').trim();
  if (!raw) return { ok: false, reason: '항목을 골라 주세요: --items <이름,이름> 또는 --items recommended 또는 --items all' };
  let ids = raw === 'all' ? HARNESS_ITEMS.map(i => i.id) : raw === 'recommended' ? HARNESS_ITEMS.filter(i => i.recommended).map(i => i.id) : raw.split(',').map(s => s.trim()).filter(Boolean);
  const unknown = ids.filter(id => !BY_ID.has(id));
  if (unknown.length) return { ok: false, reason: `없는 항목이에요: ${unknown.map(s => s.replace(/[^\w-]/g, '?').slice(0, 40)).join(', ')}. dcheck harness 로 이름을 확인하세요.` };
  const out = [];
  const add = id => { if (out.includes(id)) return; for (const r of BY_ID.get(id).requires) add(r); out.push(id); };
  ids.forEach(add);
  return { ok: true, ids: out, added: out.filter(id => !ids.includes(id)) };
}

function agentsBlock(ids) {
  const lines = HARNESS_ITEMS.filter(i => ids.includes(i.id) && i.agents).map(i => `- ${i.agents}`);
  if (!lines.length) return '';
  return [AGENTS_START, '## 보안 하네스 (도름스체크)', '', '이 저장소에서 코드를 만드는 AI 도구는 아래를 지킨다. `dcheck harness` 가 관리하는 구역이라 표식 사이는 다시 만들어진다.', '', ...lines, AGENTS_END].join('\n');
}
function withAgentsBlock(current, block) {
  const text = current || '';
  const s = text.indexOf(AGENTS_START), e = text.indexOf(AGENTS_END);
  if (s >= 0 && e > s) {
    const before = text.slice(0, s).replace(/\n+$/, ''), after = text.slice(e + AGENTS_END.length).replace(/^\n+/, '');
    return [before, block, after].filter(Boolean).join('\n\n').replace(/\n*$/, '\n');
  }
  if (s >= 0 || e >= 0) return null; // 표식이 한쪽만 있으면 손대지 않는다
  if (!block) return text;
  return (text.trim() ? text.replace(/\n*$/, '\n\n') : '') + block + '\n';
}

function withHooks(settings, wanted, unwanted) {
  const next = structuredClone(settings);
  const hooks = next.hooks && typeof next.hooks === 'object' && !Array.isArray(next.hooks) ? next.hooks : (next.hooks = {});
  for (const h of unwanted) {
    if (!Array.isArray(hooks[h.event])) continue;
    hooks[h.event] = hooks[h.event].map(g => (g && Array.isArray(g.hooks) ? { ...g, hooks: g.hooks.filter(x => !isOurHook(x, h.file)) } : g)).filter(g => !(g && Array.isArray(g.hooks) && g.hooks.length === 0));
    if (!hooks[h.event].length) delete hooks[h.event];
  }
  for (const h of wanted) {
    if (hookRegistered(next, h)) continue;
    if (!Array.isArray(hooks[h.event])) hooks[h.event] = [];
    const entry = { hooks: [{ type: 'command', command: hookCommand(h.file) }] };
    if (h.matcher) entry.matcher = h.matcher;
    hooks[h.event].push(entry);
  }
  if (!Object.keys(hooks).length) delete next.hooks;
  return next;
}

// 지금 들어 있는(일부라도) 항목. AGENTS.md 구역과 지문 기록을 다시 만들 때 쓴다.
function installedIds(root, version) { return harnessState(root, version).filter(i => i.state !== 'off' && i.files.some(f => f.state !== 'absent')).map(i => i.id); }

// 넣기 계획. 실제로 쓰지 않는다. force 가 아니면 선생님이 고친 파일은 그대로 둔다.
export function planHarness(root, ids, { version, force = false } = {}) {
  const manifest = readManifest(root);
  const writes = [];
  for (const id of ids) for (const f of BY_ID.get(id).files) {
    const state = fileState(root, f, version, manifest);
    const action = state === 'absent' ? 'create' : state === 'same' ? 'keep' : state === 'stale' ? 'update' : state === 'blocked' ? 'blocked' : force ? 'overwrite' : 'keep-changed';
    writes.push({ item: id, dest: f.dest, src: f.src, action });
  }
  const hooks = ids.flatMap(id => BY_ID.get(id).hooks || []);
  const settings = readSettings(root);
  // 이번에 지금 판으로 쓰이지 않는(내용이 다른 채 남는) 훅 파일은 등록하지 않는다.
  const hooksHeld = hooks.filter(h => writes.some(w => w.dest === h.file && ['keep-changed', 'blocked'].includes(w.action))).map(h => h.file);
  const wanted = hooks.filter(h => !hooksHeld.includes(h.file));
  // 내용이 다른데 이미 훅으로 걸려 있는 파일. 선생님이 고친 것일 수 있어 등록을 풀지는 않고, 눈에 띄게 알린다.
  const hooksHeldRegistered = settings ? hooks.filter(h => hooksHeld.includes(h.file) && hookRegistered(settings, h)).map(h => h.file) : [];
  const settingsAction = !wanted.length ? (hooks.length ? 'held' : 'none') : settings === null ? 'blocked' : wanted.every(h => hookRegistered(settings, h)) ? 'keep' : readPlain(root, SETTINGS_FILE) === null ? 'create' : 'update';
  const after = [...new Set([...installedIds(root, version), ...ids])];
  const agentsCur = readPlain(root, AGENTS_FILE);
  const agentsNext = agentsCur === false ? null : withAgentsBlock(agentsCur, agentsBlock(after));
  const agentsAction = agentsNext === null ? 'blocked' : agentsNext === (agentsCur || '') ? 'keep' : agentsCur === null ? 'create' : 'update';
  return { ids, writes, hooks, hooksHeld, hooksHeldRegistered, settingsAction, agentsAction, changes: writes.filter(w => ['create', 'update', 'overwrite'].includes(w.action)).length + (['create', 'update'].includes(settingsAction) ? 1 : 0) + (['create', 'update'].includes(agentsAction) ? 1 : 0) };
}

function writeManifest(root, version, drop = [], created = null) {
  const manifest = readManifest(root);
  if (created) manifest.created = [...new Set(created)];
  for (const d of drop) delete manifest.files[d];
  for (const item of HARNESS_ITEMS) for (const f of item.files) {
    const cur = readPlain(root, f.dest);
    if (typeof cur === 'string' && cur === templateText(f.src, version)) manifest.files[f.dest] = sha256(cur);
  }
  if (!Object.keys(manifest.files).length) { try { safeUnlink(root, path.join(root, HARNESS_MANIFEST)); } catch { /* 없음 */ } return; }
  safeWrite(root, path.join(root, HARNESS_MANIFEST), JSON.stringify({ $comment: 'dcheck harness 가 넣은 파일의 지문. 선생님이 고친 파일을 덮지 않으려고 둔다.', version, files: manifest.files, created: manifest.created }, null, 2) + '\n');
}

export function applyHarness(root, ids, { version, force = false } = {}) {
  const plan = planHarness(root, ids, { version, force });
  const done = [];
  const created = readManifest(root).created;
  for (const w of plan.writes) {
    if (!['create', 'update', 'overwrite'].includes(w.action)) continue;
    safeWrite(root, path.join(root, w.dest), templateText(w.src, version));
    done.push(w.dest);
  }
  if (['create', 'update'].includes(plan.settingsAction)) {
    // 지금 판 그대로인 훅 파일만 등록한다. 내용이 다른 파일(선생님이 고쳤거나, 남이 준 저장소에 미리 있던 것)은 --force 일 때만.
    const present = plan.hooks.filter(h => !plan.hooksHeld.includes(h.file));
    if (plan.settingsAction === 'create') created.push(SETTINGS_FILE);
    safeWrite(root, path.join(root, SETTINGS_FILE), JSON.stringify(withHooks(readSettings(root), present, []), null, 2) + '\n');
    done.push(SETTINGS_FILE);
  }
  if (['create', 'update'].includes(plan.agentsAction)) {
    const cur = readPlain(root, AGENTS_FILE);
    if (plan.agentsAction === 'create') created.push(AGENTS_FILE);
    safeWrite(root, path.join(root, AGENTS_FILE), withAgentsBlock(cur, agentsBlock([...new Set([...installedIds(root, version), ...ids])])));
    done.push(AGENTS_FILE);
  }
  writeManifest(root, version, [], created);
  return { plan, written: done };
}

// 빼기 계획. 우리가 넣은 그대로인 파일만 지운다(고친 파일은 force 일 때만).
export function planRemove(root, ids, { version, force = false } = {}) {
  const manifest = readManifest(root);
  // 다른 항목이 기대는 항목은 그 항목도 함께 골랐을 때만 뺀다.
  const state = harnessState(root, version);
  const dependents = ids.flatMap(id => state.filter(i => i.state !== 'off' && i.requires.includes(id) && !ids.includes(i.id)).map(i => `${i.id} → ${id}`));
  const deletes = [];
  for (const id of ids) for (const f of BY_ID.get(id).files) {
    const st = fileState(root, f, version, manifest);
    deletes.push({ item: id, dest: f.dest, action: st === 'absent' ? 'none' : st === 'blocked' ? 'blocked' : st === 'changed' && !force ? 'keep-changed' : 'delete' });
  }
  const hooks = ids.flatMap(id => BY_ID.get(id).hooks || []);
  const settings = readSettings(root);
  const settingsAction = !hooks.length ? 'none' : settings === null ? 'blocked' : hooks.some(h => hookRegistered(settings, h)) ? 'update' : 'keep';
  return { ids, dependents, deletes, hooks, settingsAction, changes: deletes.filter(d => d.action === 'delete').length + (settingsAction === 'update' ? 1 : 0) };
}

export function removeHarness(root, ids, { version, force = false } = {}) {
  const plan = planRemove(root, ids, { version, force });
  if (plan.dependents.length) return { plan, removed: [], blocked: true };
  const removed = [];
  const created = readManifest(root).created;
  // 빈 폴더만 지운다(링크 · 폴더 밖 · 내용이 남은 폴더는 그대로).
  const tidyDir = rel => { try { const abs = path.join(root, rel); assertSafeTarget(root, path.join(abs, '_')); if (fs.lstatSync(abs).isDirectory()) fs.rmdirSync(abs); } catch { /* 비어 있지 않음 */ } };
  // 훅 등록부터 푼다(파일이 먼저 사라지면 그 사이 훅이 없는 파일을 부른다).
  if (plan.settingsAction === 'update') {
    const next = withHooks(readSettings(root), [], plan.hooks);
    // 하네스가 만든 설정 파일이고 남은 것이 없으면 파일째 지운다.
    if (created.includes(SETTINGS_FILE) && !Object.keys(next).length) { safeUnlink(root, path.join(root, SETTINGS_FILE)); removed.push(SETTINGS_FILE); }
    else { safeWrite(root, path.join(root, SETTINGS_FILE), JSON.stringify(next, null, 2) + '\n'); removed.push(SETTINGS_FILE + ' (훅 등록)'); }
  }
  for (const d of plan.deletes) if (d.action === 'delete') {
    safeUnlink(root, path.join(root, d.dest)); removed.push(d.dest);
    for (let dir = path.posix.dirname(d.dest); dir && dir !== '.' && dir !== '.claude'; dir = path.posix.dirname(dir)) tidyDir(dir);
  }
  const cur = readPlain(root, AGENTS_FILE);
  if (typeof cur === 'string') {
    const next = withAgentsBlock(cur, agentsBlock(installedIds(root, version)));
    if (next !== null && next !== cur) {
      if (created.includes(AGENTS_FILE) && !next.trim()) { safeUnlink(root, path.join(root, AGENTS_FILE)); removed.push(AGENTS_FILE); }
      else { safeWrite(root, path.join(root, AGENTS_FILE), next); removed.push(AGENTS_FILE + ' (구역 갱신)'); }
    }
  }
  writeManifest(root, version, plan.deletes.filter(d => d.action === 'delete').map(d => d.dest), created.filter(c => readPlain(root, c) !== null));
  tidyDir('.claude/dcheck');
  tidyDir('.claude');
  return { plan, removed, blocked: false };
}

const ACTION_LABEL = { create: '새로 만듦', update: '새 판으로 바꿈', overwrite: '고친 내용을 덮어씀', keep: '그대로(이미 같음)', 'keep-changed': '그대로 둠(선생님이 고친 파일)', blocked: '건드리지 않음(링크이거나 읽을 수 없음)', none: '없음', delete: '지움' };
export const actionLabel = a => ACTION_LABEL[a] || a;

// 선생님과 AI 가 함께 읽는 안내(.dorms-check/HARNESS.md).
export function renderHarnessMd(items, { version }) {
  const out = ['# AI 보안 하네스 안내', '', `도름스체크 ${version} · 이 안내는 점검 마크 조건이 아니에요. 고른 것만 이 프로젝트 안(.claude/ · AGENTS.md)에 들어가고, 컴퓨터 전체 설정은 바뀌지 않아요.`, '', '## 보안은 세 때로 나눠 챙겨요', ''];
  for (const p of HARNESS_PHASES) out.push(`- **${p.name}**(${p.lead}): ${p.does} 명령: ${p.commands.map(c => '`dcheck ' + c + '`').join(' · ')}${p.id === 'during' ? ' ← 이 안내가 맡는 때' : ''}`);
  out.push('', '하네스는 가운데(만드는 중)를 맡아요. 만든 뒤의 점검(scan · audit)을 대신하지 않아요.', '');
  for (const g of HARNESS_GROUPS) {
    out.push(`## ${g.name}: ${g.lead}`, '');
    for (const i of items.filter(x => x.group === g.id)) {
      out.push(`### ${i.title} (\`${i.id}\`) · ${i.stateLabel}${i.recommended ? ' · 추천' : ''}`, '', `- 무엇을 하나요: ${i.what}`, `- 왜 필요한가요: ${i.why}`, `- 넣으면 생기는 일: ${i.side}`, `- 들어가는 파일: ${i.files.map(f => '`' + f.dest + '`').join(' · ')}${i.hooks.length ? ' + `.claude/settings.json` 훅 등록' : ''}`);
      if (i.requires.length) out.push(`- 함께 필요한 항목: ${i.requires.map(r => '`' + r + '`').join(' · ')}`);
      out.push('');
    }
  }
  out.push('## 넣고 빼는 법', '', '- 계획 보기: `dcheck harness add --items <이름,이름>` (recommended · all 도 돼요)', '- 넣기: 같은 명령 끝에 `--confirm-apply`', '- 빼기: `dcheck harness remove --items <이름,이름> --confirm-apply`', '- 선생님이 고친 파일은 덮거나 지우지 않아요(`--force` 를 붙였을 때만).', '- Claude Code 가 아닌 도구(Codex · Gemini · Cursor 등)는 `AGENTS.md` 의 "보안 하네스" 구역을 읽고 같은 파일을 따라요. 지킴이(훅)는 Claude Code 에서만 저절로 돌아요.', '');
  return out.join('\n');
}
