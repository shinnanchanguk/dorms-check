import { request } from '../core/http.js';

// All probes share one deadline. Optional checks may stop without losing the main page observation.
// With options.responseCache (a Map), plain GETs of the same URL are fetched once per scan,
// so several probes reading the same public bundle do not multiply load on the inspected app.
export function createScanRequest(options = {}) {
  const deadlineAt = options.deadlineAt ?? Date.now() + (options.totalTimeout || 45000);
  const cache = options.responseCache instanceof Map ? options.responseCache : null;
  const send = (url, requestOptions) => {
    const remaining = deadlineAt - Date.now();
    if (remaining <= 0) return Promise.resolve({ ok: false, status: 0, headers: {}, body: '', finalUrl: url, error: '점검 시간 내에 확인하지 못했습니다.', aborted: true });
    return request(url, {
      ...requestOptions,
      fetchImpl: options.fetchImpl || globalThis.fetch,
      timeout: Math.min(remaining, requestOptions.timeout || 8000, options.timeout || 8000),
    });
  };
  return (url, requestOptions = {}) => {
    const method = requestOptions.method || 'GET';
    const cacheable = cache && method === 'GET' && requestOptions.captureBody !== false
      && (!requestOptions.headers || !Object.keys(requestOptions.headers).length);
    if (!cacheable) return send(url, requestOptions);
    const key = `${requestOptions.redirect || 'follow'}|${url}`;
    const wanted = requestOptions.maxBody || 2 * 1024 * 1024;
    const hit = cache.get(key);
    if (hit && hit.maxBody >= wanted) return hit.promise;
    const promise = send(url, requestOptions).then(res => {
      // A failed attempt is not a reusable observation, except a timeout: asking a slow app for the same file
      // again within one scan only multiplies its load. Never drop a newer entry that replaced this one.
      const failed = !res.ok || !res.status || res.status >= 500 || res.status === 429;
      if (failed && !res.aborted && cache.get(key)?.promise === promise) cache.delete(key);
      return res;
    });
    cache.set(key, { promise, maxBody: wanted });
    return promise;
  };
}
