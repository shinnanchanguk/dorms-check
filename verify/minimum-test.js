import assert from 'node:assert/strict';
import { runServerVerification, evaluateMinimumSecurity, normalizeSecurityItems, classifySensitiveExposure, scoreSecurity } from '../core/index.js';
import { checkHeaders } from '../checks/external/headers.js';
import { validateCsp, validateFrameProtection } from '../checks/external/header-policy.js';
import { checkTls } from '../checks/external/tls.js';
import { rlsProbe } from '../checks/runtime/rls-probe.js';
import { firebaseProbe } from '../checks/runtime/firebase-probe.js';
import { googleKeyProbe } from '../checks/runtime/google-key.js';
import { validResidentNumber } from '../core/minimum-policy.js';
import { scriptUrls } from '../checks/bundle.js';
import { renderReportMd } from '../core/report.js';

let passed = 0;
function check(name, fn) { fn(); passed++; console.log(`  v ${name}`); }
const app = 'https://app.example/';
// Generate noncredential fixture bytes locally, without storing key-shaped literals.
const fixtureToken = Buffer.from('minimum inspection fixture 2026').toString('hex');
const privateKey = 'sk-proj-' + fixtureToken;
const anonJwt = 'eyJhbGciOiJIUzI1NiJ9.' + Buffer.from(JSON.stringify({ role: 'anon', iss: 'supabase' })).toString('base64url') + '.abcdef1234567890signature';
function response(url, { status = 200, body = '', headers = {}, finalUrl } = {}) {
  return { status, url: finalUrl || url, headers: new Headers(headers), text: async () => body };
}
function fixture({ body = '<html><div id="root"></div></html>', status = 200, routes = {}, headers = {}, finalUrl } = {}) {
  return async (url, options = {}) => {
    const parsed = new URL(url);
    if (routes[url]) return response(url, routes[url]);
    if (url === app) return response(url, { status, body, headers, finalUrl });
    if (parsed.protocol === 'http:') return response(url, { status: 308, headers: { location: app } });
    return response(url, { status: 404 });
  };
}
async function inspect(options = {}) {
  const scan = await runServerVerification(app, { fetchImpl: fixture(options), timeout: 100, totalTimeout: 1000 });
  return { scan, verdict: evaluateMinimumSecurity(scan) };
}

const basic = await inspect();
check('SPA with missing headers, policy and private DB visibility receives a minimum mark', () => {
  assert.equal(basic.verdict.outcome, 'eligible');
  assert.ok(basic.verdict.coverage.unverified > 0);
  assert.equal(basic.scan.raw.publicSurface.bodyChecked, true);
  assert.equal(basic.verdict.items.find(item => item.id === 'legal.privacy-policy').status, 'unknown');
  assert.equal(basic.verdict.items.find(item => item.id === 'code.rls.anon-read').status, 'unknown');
});
check('legacy scorer uses the same measured public surface and no numeric safety score', () => {
  const score = scoreSecurity(basic.scan.items);
  assert.equal(score.eligible, true);
  assert.equal(score.score, null);
  assert.deepEqual(score.coverage, basic.verdict.coverage);
  const md = renderReportMd({ config: { tracks: ['security'], app: { url: app } }, results: basic.scan.items, security: score });
  assert.ok(md.includes('미확인'));
  assert.ok(!md.includes('/100'));
});
check('empty or code-only results do not claim a live scan or generate missing failures', () => {
  assert.equal(scoreSecurity([]).outcome, 'unavailable');
  const code = scoreSecurity([{ id: 'code.hardcoded-secret', status: 'pass', evidence: {} }]);
  assert.equal(code.outcome, 'unavailable');
  assert.deepEqual(code.blockingFails, []);
});
for (const status of [403, 404, 429, 500, 503]) {
  const result = await inspect({ status });
  check(`HTTP ${status} cannot receive a mark`, () => assert.equal(result.verdict.outcome, 'unavailable'));
}
const login = await inspect({ body: '<html><form>로그인</form></html>' });
check('a public login page with HTTP 200 is a valid limited observation', () => assert.equal(login.verdict.eligible, true));
const unreadable = await runServerVerification(app, { fetchImpl: async url => ({ ...response(url), text: async () => { throw new Error('body failed'); } }) });
check('body read failures do not masquerade as inspected empty pages', () => assert.equal(evaluateMinimumSecurity(unreadable).outcome, 'unavailable'));
const certFailure = await runServerVerification(app, { fetchImpl: async () => { throw Object.assign(new Error('certificate rejected'), { cause: { code: 'CERT_HAS_EXPIRED' } }); } });
check('a verified fetch certificate rejection is an observed transport problem', () => assert.equal(evaluateMinimumSecurity(certFailure).outcome, 'blocked'));
const networkFailure = await runServerVerification(app, { fetchImpl: async () => { throw new Error('network timeout'); } });
check('a generic connection failure remains unavailable rather than an invalid certificate', () => assert.equal(evaluateMinimumSecurity(networkFailure).outcome, 'unavailable'));
const popup = await inspect({ body: '<html><button>개인정보처리방침</button><div id="privacy-dialog"></div></html>' });
check('popup policy and missing /privacy HTML do not block', () => assert.equal(popup.verdict.eligible, true));
const wildcard = await inspect({ headers: { 'access-control-allow-origin': '*' } });
check('public CORS wildcard is advisory', () => {
  assert.equal(wildcard.verdict.eligible, true);
  assert.equal(wildcard.verdict.items.find(item => item.id === 'cors.policy').status, 'info');
});
check('missing, invalid and weak headers stay advisory', () => {
  assert.ok(checkHeaders({ headers: {} }).results.every(item => item.status === 'info'));
  assert.equal(checkHeaders({ headers: { 'content-security-policy': 'garbage' } }).results[0].status, 'info');
  assert.equal(checkHeaders({ headers: { 'strict-transport-security': 'max-age=1' } }).results[1].status, 'info');
  const csp = "default-src 'self'; script-src https://cdn.example; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'";
  assert.equal(validateCsp(csp).valid, true);
  assert.equal(validateFrameProtection('', csp).valid, true);
  assert.equal(validateCsp(csp.replace('https://cdn.example', "'unsafe-eval'")).valid, false);
});
const nominalEnv = await inspect({ routes: { 'https://app.example/.env': { body: 'PUBLIC_THEME=blue\nPUBLIC_SIZE=large' }, 'https://app.example/.git/config': { body: '[core]\nrepositoryformatversion=0' } } });
check('configuration shape alone is not a secret', () => assert.equal(nominalEnv.verdict.eligible, true));
const exposed = await inspect({ routes: { 'https://app.example/.env': { body: `API_KEY=${privateKey}` } } });
check('actual credential exposure blocks and values never enter evidence', () => {
  assert.equal(exposed.verdict.outcome, 'blocked');
  assert.ok(exposed.verdict.blockingFails.some(item => item.id === 'info.secret-exposed'));
  assert.ok(!JSON.stringify(exposed).includes(privateKey));
});
const bundleExposure = await inspect({ body: '<html><script src="/bundle.js"></script></html>', routes: { 'https://app.example/bundle.js': { body: `const key="${privateKey}";` } } });
check('a credential in a fetched public bundle blocks without exposing its value', () => {
  assert.equal(bundleExposure.verdict.outcome, 'blocked');
  assert.ok(!JSON.stringify(bundleExposure).includes(privateKey));
});
const oversizedChunk = await runServerVerification(app, {
  fetchImpl: (url, options) => url === 'https://app.example/.env'
    ? new Response(`API_KEY=${privateKey}\n` + 'x'.repeat(70 * 1024))
    : fixture()(url, options),
});
check('a large first response chunk still has its bounded prefix inspected', () => {
  assert.equal(evaluateMinimumSecurity(oversizedChunk).outcome, 'blocked');
  assert.ok(!JSON.stringify(oversizedChunk).includes(privateKey));
});
check('names and public database values do not become private data', () => {
  for (const text of ['service_role', 'SUPABASE_SERVICE_ROLE_KEY', 'VITE_API_KEY', '[{"name":"덧셈 수업"}]', '{"public_lesson_topics":true}']) {
    assert.equal(classifySensitiveExposure(text, { path: 'lessons' }).confirmed, false);
  }
  assert.equal(classifySensitiveExposure(JSON.stringify([{ name: '김하진', email: 'student@school.kr' }]), { path: 'students' }).confirmed, false);
  assert.equal(normalizeSecurityItems([{ id: 'cors.policy', status: 'info' }, { id: 'code.rls.anon-read', status: 'pending' }])[1].status, 'unknown');
});
check('public student examples and explicitly synthetic records do not block', () => {
  for (const example of [
    { name: '학생', email: 'student@example.test' },
    { name: '홍길동', guardian_phone: '010-9372-6841', birthdate: '2015-05-12' },
    { name: '김하진', email: 'student@example.com', guardian_phone: '010-9372-6841', birthdate: '2015-05-12' },
    { sample: true, students: [{ name: '김하진', guardian_phone: '010-9372-6841', birthdate: '2015-05-12' }] },
  ]) assert.equal(classifySensitiveExposure(JSON.stringify(example), { path: 'students' }).confirmed, false);
});
check('combined student identity, guardian contact and private details remain detectable', () => {
  const body = JSON.stringify([{ name: '김하진', guardian_phone: '010-9372-6841', birthdate: '2015-05-12' }]);
  assert.deepEqual(classifySensitiveExposure(body, { path: 'students' }), { confirmed: true, kind: 'private-student-data' });
  assert.equal(classifySensitiveExposure(body, { path: 'sample/students' }).confirmed, false);
});
check('Stripe private keys are distinguished from publishable keys', () => {
  assert.equal(classifySensitiveExposure('sk_live_' + fixtureToken).confirmed, true);
  assert.equal(classifySensitiveExposure('pk_live_' + fixtureToken).confirmed, false);
});
function dbFixture(rows, { error = false, listed = true } = {}) {
  return async (url) => {
    if (url === app) return response(url, { body: `<script>const u="https://abcdefghijklmno.supabase.co";const k="${anonJwt}";</script>` });
    if (error) throw new Error('network unavailable');
    if (url.endsWith('/rest/v1/')) return response(url, { status: listed ? 200 : 401, body: JSON.stringify({ definitions: { lessons: {} } }) });
    return response(url, { status: 200, body: JSON.stringify(rows) });
  };
}
const publicRows = await rlsProbe(app, { fetchImpl: dbFixture([{ name: '덧셈 수업' }]) });
check('public lesson name is advisory, not a PII leak', () => assert.equal(publicRows[0].status, 'info'));
const failedRls = await rlsProbe(app, { fetchImpl: dbFixture([], { error: true }), timeout: 20, totalTimeout: 100 });
check('RLS request errors never become a pass', () => assert.equal(failedRls[0].status, 'unknown'));
const lockedRls = await rlsProbe(app, { fetchImpl: dbFixture([]) });
check('explicit empty responses are scoped observations', () => assert.equal(lockedRls[0].status, 'pass'));
async function firebaseFixture(status, body) {
  return firebaseProbe(app, { fetchImpl: async url => url === app
    ? response(url, { body: '<script>const db="https://demo.firebaseio.com";</script>' })
    : (status === 0 ? Promise.reject(new Error('offline')) : response(url, { status, body })) });
}
const publicFirebase = await firebaseFixture(200, '{"public_lesson_topics":true}');
check('Firebase shallow public keys do not establish sensitive exposure', () => assert.equal(publicFirebase[0].status, 'info'));
const unavailableFirebase = await firebaseFixture(0, '');
check('Firebase connection errors never become locked/pass', () => assert.equal(unavailableFirebase[0].status, 'unknown'));
const malformedFirebase = await firebaseFixture(200, 'unexpected response');
check('a malformed Firebase response is unknown', () => assert.equal(malformedFirebase[0].status, 'unknown'));
const lockedFirebase = await firebaseFixture(403, '{"error":"Permission denied"}');
check('explicit Firebase denial remains a scoped pass', () => assert.equal(lockedFirebase[0].status, 'pass'));
const tlsOptions = { requestImpl: async () => ({ status: 0, headers: {} }), negotiateImpl: async () => ({ error: 'timeout', protocol: null }) };
const unknownTls = await checkTls({ ok: true, finalUrl: app, headers: {} }, app, tlsOptions);
check('TLS measurement timeout is unknown', () => assert.equal(unknownTls.find(item => item.id === 'sec.transport.ssl-valid').status, 'unknown'));
const badTls = await checkTls({ ok: true, finalUrl: app, headers: {} }, app, { ...tlsOptions, negotiateImpl: async () => ({ protocol: 'TLSv1.3', authorized: false, authError: 'CERT_HAS_EXPIRED' }) });
check('observed invalid TLS stays distinct from a timeout', () => assert.equal(normalizeSecurityItems(badTls).find(item => item.id === 'sec.transport.ssl-valid').status, 'fail'));
check('confirmed malicious service appears in both the verdict and displayed findings', () => {
  const result = evaluateMinimumSecurity(basic.scan, { malicious: true });
  assert.equal(result.outcome, 'blocked');
  assert.ok(result.items.some(item => item.id === 'security.malicious' && item.status === 'fail'));
  assert.ok(result.blockingFails.every(item => typeof item.title === 'string' && typeof item.severity === 'string'));
  assert.equal(result.coverage.checked, basic.verdict.coverage.checked + 1);
  assert.equal(scoreSecurity(result.items).outcome, 'blocked');
});

let startedRequests = 0;
const started = Date.now();
const budgetScan = await runServerVerification(app, {
  timeout: 30, totalTimeout: 80,
  fetchImpl: async (url, options) => {
    startedRequests++;
    if (url === app) return response(url, { body: '<html>앱</html>' });
    return new Promise((resolve, reject) => options.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }));
  },
});
check('optional deadline exhaustion preserves an already inspected public surface', () => {
  assert.ok(Date.now() - started < 500);
  assert.equal(evaluateMinimumSecurity(budgetScan).eligible, true);
  assert.ok(evaluateMinimumSecurity(budgetScan).coverage.unverified > 0);
  assert.ok(startedRequests < 30);
});

// ── Public-surface checks added in minimum-2026-12-02 ──
// Fixture values are assembled at run time so no key-shaped literal is stored in the repository.
const rand = (n) => { let out = ''; const pool = 'aB3dE6gH9jK2mN5pQ8sT1vW4yZ7cF0xR'; for (let i = 0; i < n; i++) out += pool[(i * 7 + 3) % pool.length]; return out; };
check('vendor keys with fixed prefixes are credentials; look-alike words are not', () => {
  for (const key of ['gsk_' + rand(52), 'hf_' + rand(34), 'r8_' + rand(37), 'GOCSPX-' + rand(28), 'npm_' + rand(36), 'xai-' + rand(80), 'pplx-' + rand(48), '1234567890:AA' + rand(33)]) {
    assert.equal(classifySensitiveExposure(`const k="${key}";`).confirmed, true, key.slice(0, 6));
    assert.ok(!JSON.stringify(classifySensitiveExposure(`const k="${key}";`)).includes(key));
  }
  for (const text of ['hf_' + 'a'.repeat(34), 'gsk_' + 'exampleexampleexampleexampleexampleexampleexampleex', 'npm_install_everything_before_running_the_tests',
    'r8_' + 'lowercaseonlylettersandnothingelsehere', 'function hf_transformersPipelineLoaderForBrowsers(){}', '12:AAshort']) {
    assert.equal(classifySensitiveExposure(text).confirmed, false, text.slice(0, 12));
  }
});
check('a service account private key stored as JSON text is a private key', () => {
  const pem = '-----BEGIN PRIVATE KEY-----\\n' + (rand(64) + '\\n').repeat(4) + '-----END PRIVATE KEY-----\\n';
  const json = JSON.stringify({ type: 'service_account', project_id: 'demo' }).replace('}', `,"private_key":"${pem}"}`);
  assert.deepEqual(classifySensitiveExposure(json, { path: '/serviceAccountKey.json' }), { confirmed: true, kind: 'private-key' });
  assert.equal(classifySensitiveExposure('-----BEGIN PRIVATE KEY-----\\n...\\n-----END PRIVATE KEY-----').confirmed, false);
});
check('database addresses count only with a real-looking password and host', () => {
  assert.deepEqual(classifySensitiveExposure(`const u="postgresql://postgres:${rand(18)}@db.abcdefghijklmno.supabase.co:5432/postgres"`), { confirmed: true, kind: 'database-credential' });
  assert.equal(classifySensitiveExposure(`mongodb+srv://app:${rand(16)}@cluster0.ab1cd.mongodb.net/school`).confirmed, true);
  for (const text of ['postgresql://user:password@host:5432/db', 'postgresql://postgres:[YOUR-PASSWORD]@db.xxxx.supabase.co:5432/postgres',
    `postgres://postgres:${rand(18)}@localhost:5432/app`, 'postgres://postgres:${DB_PASSWORD}@db.school.kr/app', `mysql://root:${rand(12)}@db.example.com/app`,
    'mongodb://user:your-password-here@cluster0.ab1cd.mongodb.net/test', 'https://user:' + rand(12) + '@site.school.kr/']) {
    assert.equal(classifySensitiveExposure(text).confirmed, false, text.slice(0, 40));
  }
});
function residentNumber(front, back6) {
  const digits = (front + back6).split('').map(Number);
  const sum = [2, 3, 4, 5, 6, 7, 8, 9, 2, 3, 4, 5].reduce((acc, w, i) => acc + w * digits[i], 0);
  return `${front}-${back6}${(11 - (sum % 11)) % 10}`;
}
check('resident numbers need a valid date, check digit and written form or a named field', () => {
  const valid = residentNumber('900214', '138526');
  assert.equal(validResidentNumber(valid), true);
  const wrong = valid.slice(0, -1) + ((Number(valid.slice(-1)) + 1) % 10);
  assert.equal(validResidentNumber(wrong), false);
  assert.equal(validResidentNumber('901314-1385261'), false);
  assert.deepEqual(classifySensitiveExposure(JSON.stringify([{ '주민등록번호': valid }]), { path: 'records' }), { confirmed: true, kind: 'private-resident-number' });
  for (const key of ['memo', 'order_no', '접수번호', '법인등록번호', 'corp_resident_no']) assert.equal(classifySensitiveExposure(JSON.stringify([{ [key]: valid }]), { path: 'orders' }).confirmed, false, key);
  assert.equal(classifySensitiveExposure(JSON.stringify([{ '주민등록번호': '010101-3234567' }]), { path: 'records' }).confirmed, false);
  assert.equal(classifySensitiveExposure(JSON.stringify([{ jumin: valid.replace('-', '') }]), { path: 'records' }).confirmed, true);
  assert.equal(classifySensitiveExposure(JSON.stringify([{ jumin: wrong }]), { path: 'records' }).confirmed, false);
  assert.equal(classifySensitiveExposure(JSON.stringify([{ created_at_ms: valid.replace('-', '') }]), { path: 'records' }).confirmed, false);
  assert.equal(classifySensitiveExposure(JSON.stringify([{ jumin: valid }]), { path: 'sample/records' }).confirmed, false);
  assert.equal(classifySensitiveExposure(`<html>예: ${valid}</html>`).confirmed, false);
});
check('script discovery covers module preloads, removes duplicates and honours the cap', () => {
  const html = '<script src="/a.js"></script><script type="module" src="/a.js#x"></script><link rel="modulepreload" href="/b.js"><link rel="preload" as="style" href="/c.css"><link rel="preload" as="script" href="/d.js"><script src="https://cdn.example/e.js"></script>';
  const base = new URL(app);
  assert.deepEqual(scriptUrls(html, base, { sameOriginOnly: true }).map(u => u.pathname), ['/a.js', '/b.js', '/d.js']);
  assert.deepEqual(scriptUrls(html, base).map(u => u.pathname), ['/a.js', '/b.js', '/d.js', '/e.js']);
  const many = scriptUrls('<script src="https://cdn.example/lib.js"></script>' + Array.from({ length: 50 }, (_, i) => `<script src="/c${i}.js"></script>`).join(''), base);
  assert.equal(many.length, 20);
  assert.equal(many.skipped, 31);
  assert.ok(many.every(u => u.origin === base.origin));
});
{
  const chunks = Array.from({ length: 12 }, (_, i) => `<script src="/chunk${i}.js"></script>`).join('');
  const routes = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`https://app.example/chunk${i}.js`, { body: i === 10 ? `const key="${privateKey}";` : 'export const x=1;' }]));
  const late = await inspect({ body: `<html>${chunks}</html>`, routes });
  check('a credential in a late chunk is found', () => {
    assert.equal(late.verdict.outcome, 'blocked');
    assert.ok(!JSON.stringify(late).includes(privateKey));
  });
  let fetches = 0;
  const counted = fixture({ body: `<html>${chunks}</html>`, routes });
  await runServerVerification(app, { fetchImpl: (url, options) => { if (/chunk3\.js$/.test(url)) fetches++; return counted(url, options); }, timeout: 100, totalTimeout: 1000 });
  check('each public script is downloaded once per scan and shared by the probes', () => assert.equal(fetches, 1));
}
{
  const chunks = Array.from({ length: 25 }, (_, i) => `<script src="/big${i}.js"></script>`).join('');
  const routes = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`https://app.example/big${i}.js`, { body: i === 22 ? `const key="${privateKey}";` : 'export const x=1;' }]));
  const capped = await inspect({ body: `<html>${chunks}</html>`, routes });
  check('scripts beyond the cap are reported as unread, never as a pass', () => {
    assert.equal(capped.verdict.items.find(item => item.id === 'info.secret-exposed').status, 'unknown');
    assert.equal(capped.verdict.items.find(item => item.id === 'code.google-key.open').status, 'unknown');
    assert.equal(capped.verdict.eligible, true);
  });
}
const googleKey = 'AIza' + rand(35);
function googleFixture(answer) {
  const seen = [];
  const fetchImpl = async (url, options = {}) => {
    if (url === app) return response(url, { body: `<script>const firebaseConfig={apiKey:"${googleKey}"};</script>` });
    if (url.startsWith('https://generativelanguage.googleapis.com/')) { seen.push({ url, headers: options.headers || {} }); return answer(); }
    return response(url, { status: 404 });
  };
  return { fetchImpl, seen };
}
{
  const open = googleFixture(() => response('x', { body: JSON.stringify({ models: [{ name: 'models/demo' }] }) }));
  const result = await googleKeyProbe(app, { fetchImpl: open.fetchImpl });
  check('a public Google key that lists AI models is a confirmed exposure, and the key stays out of URLs and evidence', () => {
    assert.equal(result[0].status, 'fail');
    assert.equal(result[0].evidence.confirmedSensitiveExposure, true);
    assert.ok(!JSON.stringify(result).includes(googleKey));
    assert.equal(open.seen.length, 1);
    assert.ok(!open.seen[0].url.includes(googleKey));
    assert.equal(open.seen[0].headers['x-goog-api-key'], googleKey);
    assert.equal(open.seen[0].headers.Referer, app);
    assert.equal(normalizeSecurityItems(result)[0].status, 'fail');
  });
  const closed = await googleKeyProbe(app, { fetchImpl: googleFixture(() => response('x', { status: 403, body: JSON.stringify({ error: { status: 'PERMISSION_DENIED' } }) })).fetchImpl });
  check('a Firebase-only public key (AI API refused) passes', () => assert.equal(closed[0].status, 'pass'));
  const flaky = await googleKeyProbe(app, { fetchImpl: googleFixture(() => response('x', { status: 503, body: 'busy' })).fetchImpl });
  check('an unanswered key check is unknown, never a finding', () => assert.equal(flaky[0].status, 'unknown'));
  const oddOk = await googleKeyProbe(app, { fetchImpl: googleFixture(() => response('x', { body: '<html>ok</html>' })).fetchImpl });
  check('a 200 that is not a model list is not a finding', () => assert.equal(oddOk[0].status, 'unknown'));
  const none = await googleKeyProbe(app, { fetchImpl: fixture() });
  check('an app without a Google key is not applicable and still earns the mark', () => {
    assert.equal(none[0].status, 'na');
    assert.equal(normalizeSecurityItems(none)[0].status, 'na');
  });
  const whole = await runServerVerification(app, { fetchImpl: open.fetchImpl, timeout: 100, totalTimeout: 1000 });
  check('an open AI key blocks the mark through the shared verdict', () => {
    const verdict = evaluateMinimumSecurity(whole);
    assert.equal(verdict.outcome, 'blocked');
    assert.ok(verdict.blockingFails.some(item => item.id === 'code.google-key.open' && typeof item.title === 'string'));
  });
}
function firestoreFixture(docsFor) {
  return async (url) => {
    if (url === app) return response(url, { body: '<script>const c={projectId:"demo-school-1"};import{getFirestore}from"firebase/firestore";const q=collection(db,"students");collection(db,"lessons")</script>' });
    const m = /firestore\.googleapis\.com\/v1\/projects\/demo-school-1\/databases\/\(default\)\/documents\/([a-z]+)\?pageSize=3$/.exec(url);
    if (!m) return response(url, { status: 404 });
    const answer = docsFor(m[1]);
    return response(url, { status: answer.status || 200, body: JSON.stringify(answer.body ?? {}) });
  };
}
const fsDoc = (fields) => ({ name: 'projects/demo/databases/(default)/documents/x/1', fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, { stringValue: v }])) });
{
  const leak = await firebaseProbe(app, { fetchImpl: firestoreFixture(name => name === 'students'
    ? { body: { documents: [fsDoc({ name: '김하진', guardian_phone: '010-9372-6841', birthdate: '2015-05-12' })] } }
    : { body: { documents: [fsDoc({ title: '덧셈 수업' })] } }) });
  check('Firestore documents readable without sign-in block only when they hold private student data', () => {
    assert.equal(leak[0].status, 'fail');
    assert.deepEqual(leak[0].evidence.leaks, [{ source: 'firestore', path: 'students', kind: 'private-student-data' }]);
    assert.ok(!JSON.stringify(leak).includes('김하진'));
  });
  const publicOnly = await firebaseProbe(app, { fetchImpl: firestoreFixture(() => ({ body: { documents: [fsDoc({ title: '덧셈 수업' })] } })) });
  check('public Firestore lesson data stays advisory', () => assert.equal(publicOnly[0].status, 'info'));
  const locked = await firebaseProbe(app, { fetchImpl: firestoreFixture(() => ({ status: 403, body: { error: { status: 'PERMISSION_DENIED' } } })) });
  check('Firestore that refuses anonymous reads is a scoped pass', () => assert.equal(locked[0].status, 'pass'));
  const down = await firebaseProbe(app, { fetchImpl: firestoreFixture(() => ({ status: 503, body: {} })) });
  check('Firestore errors are unknown', () => assert.equal(down[0].status, 'unknown'));
}
{
  const rtdbLeak = await firebaseProbe(app, { fetchImpl: async url => {
    if (url === app) return response(url, { body: '<script>const db="https://demo.firebaseio.com";</script>' });
    if (url.endsWith('/.json?shallow=true')) return response(url, { body: '{"students":true,"lessons":true}' });
    if (url.includes('/students.json?')) return response(url, { body: JSON.stringify({ s1: { name: '김하진', guardian_phone: '010-9372-6841', birthdate: '2015-05-12' } }) });
    return response(url, { body: '{"l1":{"title":"덧셈"}}' });
  } });
  check('a realtime database value is read one child at a time and judged by the same classifier', () => {
    assert.equal(rtdbLeak[0].status, 'fail');
    assert.ok(!JSON.stringify(rtdbLeak).includes('김하진'));
  });
}
check('long hostile input finishes quickly', () => {
  const startedAt = Date.now();
  for (const text of ['postgres://' + 'a:'.repeat(200000), 'redis://'.repeat(400000), ('redis://' + 'u'.repeat(60) + ':' + 'p'.repeat(120) + ' ').repeat(20000), 'gsk_'.repeat(200000), '-----BEGIN PRIVATE KEY-----' + '\\n'.repeat(400000), '<link '.repeat(100000) + '>', 'hf_' + 'A1b'.repeat(300000)]) {
    classifySensitiveExposure(text);
    scriptUrls(text, new URL(app));
  }
  assert.ok(Date.now() - startedAt < 3000, `took ${Date.now() - startedAt}ms`);
});
console.log(`minimum result: ${passed} pass, 0 fail`);
