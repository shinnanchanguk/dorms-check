// 능동 Firebase 공개 읽기 프로브(실시간 DB + Firestore).
// 배포된 앱의 공개 스크립트에서 실시간 DB 주소와 Firestore 프로젝트 번호를 찾아, 로그인 없이 실제로 읽히는지 본다.
//  - 실시간 DB: `/.json?shallow=true` 로 맨 위 키만 본 뒤, 열려 있으면 키 몇 개에서 한 건씩만 읽는다.
//  - Firestore: 스크립트에 적힌 컬렉션 이름으로 문서 몇 건만 읽는다.
// 읽은 값은 그 자리에서 종류 판정(classifySensitiveExposure)에만 쓰고 저장·출력하지 않는다. 쓰기 요청은 없다.
// 판정은 관측된 응답으로만: 민감 자료가 확인될 때만 fail, 읽히기만 하면 info(공개 자료일 수 있다).
import { normalizeUrl } from '../../core/http.js';
import { createScanRequest } from '../request.js';
import { classifySensitiveExposure } from '../../core/minimum-policy.js';
import { collectBundle } from '../bundle.js';

const ID = 'code.firebase.public-read';
// RTDB 호스트: <name>.firebaseio.com, <name>-default-rtdb.firebaseio.com, <name>-default-rtdb.<region>.firebasedatabase.app
const FIREBASE_DB_RE = /https:\/\/[a-z0-9.-]{1,120}\.(?:firebaseio\.com|firebasedatabase\.app)/gi;
const PROJECT_ID_RE = /\bprojectId["']?\s*[:=]\s*["']([a-z0-9][a-z0-9-]{4,38}[a-z0-9])["']/g;
const COLLECTION_RES = [
  /\bcollection\(\s*[A-Za-z_$][\w$.]{0,40}\s*,\s*["']([A-Za-z0-9_-]{1,60})["']/g,
  /\.collection\(\s*["']([A-Za-z0-9_-]{1,60})["']\s*\)/g,
  /\bdoc\(\s*[A-Za-z_$][\w$.]{0,40}\s*,\s*["']([A-Za-z0-9_-]{1,60})["']/g,
];
const COMMON_COLLECTIONS = ['users', 'students', 'profiles', 'members', 'teachers', 'submissions', 'messages'];
const MAX_RTDB_KEYS = 3;
const MAX_COLLECTIONS = 8;

// Firestore REST 의 타입 표기({stringValue:…})를 보통 객체로 편다(판정 함수가 읽는 모양).
function plainValue(v, depth = 0) {
  if (!v || typeof v !== 'object' || depth > 5) return null;
  if ('stringValue' in v) return String(v.stringValue);
  if ('integerValue' in v) return String(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('timestampValue' in v) return String(v.timestampValue);
  if (v.mapValue) return plainFields(v.mapValue.fields, depth + 1);
  if (v.arrayValue) return (v.arrayValue.values || []).slice(0, 30).map(x => plainValue(x, depth + 1));
  return null;
}
function plainFields(fields, depth = 0) {
  const out = {};
  for (const [k, v] of Object.entries(fields || {}).slice(0, 80)) out[k] = plainValue(v, depth);
  return out;
}

async function probeRealtime(db, req) {
  const r = await req(`${db}/.json?shallow=true`, { method: 'GET', redirect: 'follow', maxBody: 256 * 1024 });
  let parsed = null;
  try { parsed = JSON.parse(r.body); } catch { /* not json */ }
  const denied = r.status === 401 || r.status === 403 || (parsed && typeof parsed === 'object' && typeof parsed.error === 'string' && /permission/i.test(parsed.error));
  if (denied) return { db, state: 'locked' };
  if (r.status === 200 && (r.body || '').trim() === 'null') return { db, state: 'empty' };
  if (!(r.status === 200 && parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0)) return { db, state: 'unverified' };
  const keys = Object.keys(parsed);
  let leak = null;
  for (const key of keys.slice(0, MAX_RTDB_KEYS)) {
    // 그 키 아래에서 한 건만. 값 하나짜리 키면 Firebase 가 400 을 주고, 그건 민감 자료의 증거가 아니다.
    const v = await req(`${db}/${encodeURIComponent(key)}.json?orderBy=%22%24key%22&limitToFirst=1`, { method: 'GET', redirect: 'follow', maxBody: 256 * 1024 });
    if (v.status !== 200 || !v.body || v.bodyTruncated) continue;
    const sensitive = classifySensitiveExposure(v.body, { path: key });
    if (sensitive.confirmed) { leak = { path: key, kind: sensitive.kind }; break; }
  }
  return { db, state: 'open', keyCount: keys.length, leak };
}

async function probeFirestore(projectId, names, req) {
  const out = { projectId, open: [], empty: [], locked: 0, unverified: 0, leaks: [] };
  for (const name of names.slice(0, MAX_COLLECTIONS)) {
    const r = await req(`https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/${encodeURIComponent(name)}?pageSize=3`,
      { method: 'GET', redirect: 'manual', maxBody: 256 * 1024 });
    let parsed = null;
    try { parsed = JSON.parse(r.body); } catch { /* not json */ }
    if (r.status === 401 || r.status === 403) { out.locked++; continue; }
    if (r.status !== 200 || !parsed || typeof parsed !== 'object' || r.bodyTruncated) { out.unverified++; continue; }
    const docs = Array.isArray(parsed.documents) ? parsed.documents : [];
    if (!docs.length) { out.empty.push(name); continue; }
    out.open.push(name);
    const rows = docs.slice(0, 3).map(d => plainFields(d && d.fields));
    const sensitive = classifySensitiveExposure(JSON.stringify(rows), { path: name });
    if (sensitive.confirmed) out.leaks.push({ path: name, kind: sensitive.kind });
  }
  return out;
}

export async function firebaseProbe(rawUrl, opts = {}) {
  const url = normalizeUrl(rawUrl);
  const req = createScanRequest(opts);

  const bundle = await collectBundle(url, req);
  const joined = bundle.texts.join('\n');
  const dbUrls = [...new Set((joined.match(FIREBASE_DB_RE) || []).map((u) => u.replace(/\/$/, '')))].slice(0, 4);
  const usesFirestore = /firestore/i.test(joined);
  const projectIds = usesFirestore ? [...new Set([...joined.matchAll(PROJECT_ID_RE)].map(m => m[1]))].slice(0, 2) : [];
  if (!dbUrls.length && !projectIds.length) {
    return [{ id: ID, status: 'unknown', observed: '공개 응답에서 Firebase 데이터베이스 주소를 찾지 못했습니다. 내부 접근 권한은 확인하지 않았습니다.', evidence: { providerDetected: false } }];
  }

  const realtime = [];
  for (const db of dbUrls) realtime.push(await probeRealtime(db, req));
  const firestore = [];
  if (projectIds.length) {
    const named = new Set();
    for (const re of COLLECTION_RES) for (const m of joined.matchAll(re)) { if (named.size < 40) named.add(m[1]); }
    const names = named.size ? [...named] : COMMON_COLLECTIONS;
    for (const projectId of projectIds) firestore.push({ ...(await probeFirestore(projectId, names, req)), usedCommonNames: !named.size });
  }

  const publicDbs = realtime.filter(r => r.state === 'open').map(r => ({ db: r.db, keyCount: r.keyCount }));
  const emptyOpen = realtime.filter(r => r.state === 'empty').map(r => r.db);
  const locked = realtime.filter(r => r.state === 'locked').map(r => r.db);
  const unverified = realtime.filter(r => r.state === 'unverified').map(r => r.db);
  const leaks = [
    ...realtime.filter(r => r.leak).map(r => ({ source: 'realtime', ...r.leak })),
    ...firestore.flatMap(f => f.leaks.map(l => ({ source: 'firestore', ...l }))),
  ];
  const firestoreOpen = firestore.flatMap(f => f.open);
  const firestoreEmpty = firestore.flatMap(f => f.empty);
  const firestoreLocked = firestore.reduce((n, f) => n + f.locked, 0);
  const firestoreUnverified = firestore.reduce((n, f) => n + f.unverified, 0);
  const guessedOnly = firestore.length > 0 && firestore.every(f => f.usedCommonNames);

  let status, observed;
  if (leaks.length) {
    status = 'fail';
    observed = `Firebase에서 로그인 없이 비공개 인증정보 또는 민감 자료가 읽히는 것을 확인했습니다: ${leaks.map(l => l.path).join(', ')}`;
  } else if (publicDbs.length || firestoreOpen.length) {
    status = 'info';
    observed = 'Firebase에 로그인 없이 읽히는 경로가 있습니다. 읽어 본 범위에서는 민감 자료가 확인되지 않았습니다. 공개 자료라면 정상입니다.';
  } else if (emptyOpen.length || firestoreEmpty.length) {
    status = 'info';
    observed = '로그인 없는 읽기가 허용돼 있으나 읽힌 자료는 없습니다. 규칙을 확인해 두세요.';
  } else if (bundle.incomplete || unverified.length || firestoreUnverified || (!locked.length && !firestoreLocked) || (guessedOnly && !locked.length)) {
    status = 'unknown';
    observed = 'Firebase 응답을 충분히 확인하지 못해 내부 접근 권한을 판단할 수 없습니다.';
  } else {
    status = 'pass';
    observed = '점검한 Firebase 경로가 인증 없는 요청을 거부했습니다.';
  }
  return [{ id: ID, status, observed, evidence: {
    confirmedSensitiveExposure: leaks.length > 0, leaks,
    dbUrls, publicDbs, emptyOpen, locked, unverified,
    firestore: firestore.map(f => ({ open: f.open, empty: f.empty, locked: f.locked, unverified: f.unverified, usedCommonNames: f.usedCommonNames })),
    method: '로그인 없는 GET 으로 맨 위 키와 문서 몇 건만 조회(쓰기 없음, 읽은 값은 저장하지 않음)',
  } }];
}
