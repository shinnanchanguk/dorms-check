// The public page and the same-origin scripts it loads: what any visitor's browser downloads.
// Probes read this one bounded collection instead of each fetching its own partial copy.
const SCRIPT_RE = /<script\b[^>]{0,2000}?\bsrc=["']([^"']{1,2000})["']/gi;
const PRELOAD_RE = /<link\b[^>]{0,2000}?>/gi;
export const MAX_BUNDLE_SCRIPTS = 20;
const MAX_SCRIPT_BYTES = 4 * 1024 * 1024;
const MAX_TOTAL_BYTES = 24 * 1024 * 1024;

export function scriptUrls(body, base, { sameOriginOnly = false, limit = MAX_BUNDLE_SCRIPTS } = {}) {
  const html = String(body || '').slice(0, 4 * 1024 * 1024);
  const found = [];
  const seen = new Set();
  const push = (raw) => {
    let u;
    try { u = new URL(raw, base); } catch { return; }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return;
    if (sameOriginOnly && u.origin !== base.origin) return;
    u.hash = '';
    if (seen.has(u.href) || found.length >= 400) return;
    seen.add(u.href);
    found.push(u);
  };
  for (const m of html.matchAll(SCRIPT_RE)) push(m[1]);
  for (const m of html.matchAll(PRELOAD_RE)) {
    const tag = m[0];
    if (!/\brel=["'](?:modulepreload|preload)["']/i.test(tag)) continue;
    if (/\brel=["']preload["']/i.test(tag) && !/\bas=["']script["']/i.test(tag)) continue;
    const href = /\bhref=["']([^"']{1,2000})["']/i.exec(tag);
    if (href) push(href[1]);
  }
  // The app's own scripts first: when the cap cuts the list, third-party libraries are what gets left out.
  const ordered = [...found.filter(u => u.origin === base.origin), ...found.filter(u => u.origin !== base.origin)];
  const kept = ordered.slice(0, limit);
  kept.skipped = ordered.length - kept.length;
  return kept;
}

// Returns the texts a visitor receives. `incomplete` is true when any listed script could not be read,
// so callers report "unknown" instead of a pass over code they did not see.
export async function collectBundle(url, req, { sameOriginOnly = false, limit = MAX_BUNDLE_SCRIPTS, mainRes = null } = {}) {
  const main = mainRes || await req(url, { method: 'GET', redirect: 'follow' });
  const body = main.body || '';
  let base;
  try { base = new URL(main.finalUrl || url); } catch { return { main, base: null, body, scripts: [], texts: [body], incomplete: true }; }
  const urls = scriptUrls(body, base, { sameOriginOnly, limit });
  const scripts = [];
  let total = body.length;
  // Scripts left out by the cap were not read: callers must not report a pass over them.
  let incomplete = urls.skipped > 0;
  for (let i = 0; i < urls.length; i += 4) {
    const batch = await Promise.all(urls.slice(i, i + 4).map(async (u) => {
      if (total >= MAX_TOTAL_BYTES) return { url: u, status: 0, body: '', checked: false };
      const r = await req(u.href, { method: 'GET', redirect: 'follow', maxBody: MAX_SCRIPT_BYTES });
      const checked = r.status >= 200 && r.status < 300 && typeof r.body === 'string';
      return { url: u, status: r.status, body: checked ? r.body : '', checked, truncated: r.bodyTruncated === true };
    }));
    for (const s of batch) {
      total += s.body.length;
      if (!s.checked || s.truncated) incomplete = true;
      scripts.push(s);
    }
  }
  return { main, base, body, scripts, texts: [body, ...scripts.filter(s => s.checked).map(s => s.body)], incomplete };
}
