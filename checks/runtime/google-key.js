// A Google API key in public scripts is normal for Firebase and Maps. It is a problem only when the same key
// also opens a paid AI API to anyone. The key's shape cannot tell the two apart, so this probe asks Google once:
// "list models" (read-only, free, no generation) with the key a visitor already receives, sent the way that
// visitor's browser would send it. 200 = anyone holding the page can spend this key. The key never enters
// evidence, logs or URLs.
import { normalizeUrl } from '../../core/http.js';
import { createScanRequest } from '../request.js';
import { collectBundle } from '../bundle.js';

const GOOGLE_KEY_RE = /\bAIza[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-])/g;
const MODELS_URL = 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1';
const MAX_KEYS = 3;
const ID = 'code.google-key.open';

export async function googleKeyProbe(rawUrl, opts = {}) {
  const url = normalizeUrl(rawUrl);
  const req = createScanRequest(opts);
  const bundle = await collectBundle(url, req);
  const keys = [...new Set(bundle.texts.join('\n').match(GOOGLE_KEY_RE) || [])];
  if (!keys.length) {
    return [{ id: ID, status: bundle.incomplete ? 'unknown' : 'na',
      observed: bundle.incomplete ? '공개 스크립트를 모두 읽지 못해 구글 키가 있는지 확인하지 못했습니다.' : '공개 화면에서 구글 API 키가 발견되지 않았습니다.',
      evidence: { keysFound: 0, notApplicable: !bundle.incomplete, incomplete: bundle.incomplete } }];
  }
  let referer = '';
  try { referer = new URL(bundle.main.finalUrl || url).origin + '/'; } catch { /* Sent without a referer. */ }
  let open = 0;
  let closed = 0;
  let unverified = 0;
  for (const key of keys.slice(0, MAX_KEYS)) {
    const r = await req(MODELS_URL, {
      method: 'GET', redirect: 'manual', maxBody: 64 * 1024,
      headers: { 'x-goog-api-key': key, ...(referer ? { Referer: referer } : {}) },
    });
    let parsed = null;
    try { parsed = JSON.parse(r.body); } catch { /* Not a JSON answer. */ }
    if (r.status === 200 && parsed && Array.isArray(parsed.models)) open++;
    else if ((r.status === 400 || r.status === 401 || r.status === 403) && parsed && parsed.error) closed++;
    else unverified++;
  }
  const untested = Math.max(0, keys.length - MAX_KEYS);
  let status;
  let observed;
  if (open) {
    status = 'fail';
    observed = '공개 화면에 든 구글 키로 누구나 Gemini(생성형 AI) API를 쓸 수 있는 것을 확인했습니다. 다른 사람이 이 키로 요금·사용량을 쓸 수 있습니다.';
  } else if (unverified || untested || bundle.incomplete) {
    status = 'unknown';
    observed = '공개 화면의 구글 키가 AI API에 열려 있는지 확인하지 못했습니다.';
  } else {
    status = 'pass';
    observed = '공개 화면의 구글 키는 생성형 AI API에 쓸 수 없게 막혀 있습니다(Firebase·지도용 공개 키는 정상입니다).';
  }
  return [{ id: ID, status, observed,
    evidence: { keysFound: keys.length, keysTested: Math.min(keys.length, MAX_KEYS), open, closed, unverified, incomplete: bundle.incomplete,
      confirmedSensitiveExposure: open > 0, kind: open ? 'open-ai-api-key' : undefined,
      method: '공개 키로 모델 목록 1회 조회(읽기 전용, 생성 요청 없음)' } }];
}
