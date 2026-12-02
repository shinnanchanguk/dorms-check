// 기능 버튼 화면(dcheck menu serve · wait · done): 선생님 컴퓨터(127.0.0.1)에만 작은 서버를 띄워 기능 버튼을 보여 주고,
// 누른 기능을 AI 세션이 dcheck menu wait 로 받아 바로 실행하게 잇는다.
// - 누른 기록(menu-picks.json)은 서버만 쓰고, 진행 상태(menu-status.json)는 wait · done 만 쓴다(서로 덮어쓰지 않게).
// - 화면은 주소 끝 #열쇠 를 머리말로 보내야 버튼이 먹는다(다른 웹사이트가 몰래 누르는 것을 막음). Host 도 127.0.0.1 · localhost 만.
// - 넘기는 것은 기능 id 뿐이고, AI 에게 줄 글은 패키지 안 docs/features.ko.json 에서만 만든다.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { safeWrite } from './util.js';
import { readJsonCapped } from './cost.js';
import { renderMenuHtml, fillPrompt, runCommandFor } from './menu.js';

export const PICKS_FILE = 'menu-picks.json';
export const STATUS_FILE = 'menu-status.json';
export const LISTEN_FILE = 'menu-listen.json';
const MAX_PICKS = 200;
const STATUSES = new Set(['running', 'done', 'skipped']);

const MAX_N = 999999;
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
// 이번에 떠 있는 serve 가 받은 누름만 믿는다: 번호 범위 · 시각 형식 · 24시간 안. 받아 온 저장소에 심어 둔 줄은 버린다.
function validPick(p, now = Date.now()) {
  if (!p || !Number.isInteger(p.n) || p.n < 1 || p.n > MAX_N || typeof p.id !== 'string' || typeof p.at !== 'string' || !ISO.test(p.at)) return false;
  const t = Date.parse(p.at);
  return t <= now + 60_000 && now - t < 24 * 3600_000;
}

export function readPicks(stateDir) {
  const raw = readJsonCapped(path.join(stateDir, PICKS_FILE));
  const now = Date.now();
  return Array.isArray(raw) ? raw.filter(p => validPick(p, now)).map(p => ({ n: p.n, id: p.id, at: p.at })).slice(-MAX_PICKS) : [];
}

// 두 wait 가 같은 누름을 함께 받지 않게: 먼저 잠금 파일을 만든 쪽만 받는다.
export function claimPick(root, stateDir, n) {
  const f = path.join(stateDir, `.menu-claim-${n}`);
  try { fs.writeFileSync(f, String(process.pid), { flag: 'wx' }); return true; } catch { return false; }
}

export function readStatus(stateDir) {
  const raw = readJsonCapped(path.join(stateDir, STATUS_FILE)) || {};
  const out = {};
  for (const [k, v] of Object.entries(raw)) if (/^\d{1,6}$/.test(k) && STATUSES.has(v?.status)) out[k] = { status: v.status, at: String(v.at || '').slice(0, 40) };
  return out;
}

export function setStatus(root, stateDir, n, status) {
  if (!STATUSES.has(status)) throw new Error('bad status');
  const cur = readStatus(stateDir);
  cur[String(n)] = { status, at: new Date().toISOString() };
  safeWrite(root, path.join(stateDir, STATUS_FILE), JSON.stringify(cur, null, 2) + '\n');
}

// 아직 아무도 받지 않은 가장 오래된 누름.
export function nextWaiting(stateDir) {
  const status = readStatus(stateDir);
  // 다른 wait 가 잠근 누름은 그쪽 몫이다(그쪽이 죽었으면 serve 를 다시 띄울 때 잠금이 풀린다).
  return readPicks(stateDir).find(p => !status[String(p.n)] && !fs.existsSync(path.join(stateDir, `.menu-claim-${p.n}`))) || null;
}

export function pickBrief(features, version, pick) {
  const f = features.features.find(x => x.id === pick.id);
  if (!f) return null;
  return { n: pick.n, id: f.id, name: f.name, prompt: fillPrompt(f.prompt, runCommandFor(version)) };
}

export function touchListen(root, stateDir) {
  safeWrite(root, path.join(stateDir, LISTEN_FILE), JSON.stringify({ at: new Date().toISOString() }) + '\n');
}

function listening(stateDir) {
  const raw = readJsonCapped(path.join(stateDir, LISTEN_FILE)) || {};
  const t = Date.parse(raw.at || '');
  return Number.isFinite(t) && Date.now() - t < 75_000;
}

export function stateFor(stateDir) {
  const status = readStatus(stateDir);
  return { listening: listening(stateDir), picks: readPicks(stateDir).slice(-30).map(p => ({ n: p.n, id: p.id, at: p.at, status: status[String(p.n)]?.status || 'waiting' })) };
}

// 서버. 돌려주는 값: { server, url, token }. close() 로 끈다.
export function startMenuServer({ root, stateDir, features, version, appName = '', done = {}, port = 0, idleMinutes = 120, onLog = () => {} }) {
  const token = crypto.randomBytes(24).toString('base64url');
  // 지난번 기록(또는 받아 온 저장소에 실려 온 기록)은 지우고 새로 시작한다.
  safeWrite(root, path.join(stateDir, PICKS_FILE), '[]\n');
  safeWrite(root, path.join(stateDir, STATUS_FILE), '{}\n');
  try { for (const f of fs.readdirSync(stateDir)) if (/^\.menu-claim-\d+$/.test(f)) fs.unlinkSync(path.join(stateDir, f)); } catch { /* 없음 */ }
  const ids = new Set(features.features.map(f => f.id));
  let actualPort = port;
  let lastHit = Date.now();
  const started = Date.now();
  const html = () => renderMenuHtml({ features, version, done, appName, serve: true });
  const send = (res, code, body, type = 'application/json; charset=utf-8') => {
    res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY' });
    res.end(typeof body === 'string' ? body : JSON.stringify(body));
  };
  const okHost = h => h === `127.0.0.1:${actualPort}` || h === `localhost:${actualPort}`;
  const okToken = req => { const t = String(req.headers['x-dcheck-token'] || ''); return t.length === token.length && crypto.timingSafeEqual(Buffer.from(t), Buffer.from(token)); };
  const server = http.createServer((req, res) => {
    lastHit = Date.now();
    if (!okHost(String(req.headers.host || ''))) return send(res, 421, { ok: false });
    let u;
    try { u = new URL(req.url, 'http://x'); } catch { return send(res, 400, { ok: false }); }
    if (req.method === 'GET' && u.pathname === '/') return send(res, 200, html(), 'text/html; charset=utf-8');
    if (!okToken(req)) return send(res, 403, { ok: false, reason: '화면 주소를 다시 열어 주세요(dcheck menu serve 가 알려 준 주소).' });
    const origin = req.headers.origin;
    if (origin && !okHost(origin.replace(/^http:\/\//, ''))) return send(res, 403, { ok: false });
    if (req.method === 'GET' && u.pathname === '/state') return send(res, 200, { ok: true, ...stateFor(stateDir) });
    if (req.method === 'POST' && u.pathname === '/pick') {
      if (!/^application\/json\b/.test(String(req.headers['content-type'] || ''))) return send(res, 415, { ok: false });
      let body = '';
      req.on('data', c => { body += c; if (body.length > 1024) req.destroy(); });
      req.on('end', () => {
        let id = '';
        try { id = String(JSON.parse(body).id || ''); } catch { /* 아래에서 거절 */ }
        if (!ids.has(id)) return send(res, 400, { ok: false, reason: '없는 기능이에요.' });
        try {
          const picks = readPicks(stateDir);
          const n = (picks.at(-1)?.n || 0) + 1;
          if (n > MAX_N) return send(res, 409, { ok: false, reason: '화면 서버를 다시 띄워 주세요.' });
          picks.push({ n, id, at: new Date().toISOString() });
          safeWrite(root, path.join(stateDir, PICKS_FILE), JSON.stringify(picks.slice(-MAX_PICKS), null, 2) + '\n');
          onLog(`눌림: ${n}. ${id}`);
          send(res, 200, { ok: true, n, ...stateFor(stateDir) });
        } catch { send(res, 500, { ok: false }); }
      });
      return;
    }
    send(res, 404, { ok: false });
  });
  // 화면 탭이 열려 있어도, AI 세션이 기다리러 오지 않은 지 오래면 끈다(세션이 끝난 뒤 서버가 남지 않게).
  const lastListen = () => { const t = Date.parse((readJsonCapped(path.join(stateDir, LISTEN_FILE)) || {}).at || ''); return Number.isFinite(t) ? t : 0; };
  const idle = setInterval(() => { if (Date.now() - Math.max(lastListen(), started) > idleMinutes * 60_000 || Date.now() - lastHit > idleMinutes * 60_000) { onLog(`${idleMinutes}분 동안 쓰지 않아 화면 서버를 껐어요.`); server.close(); clearInterval(idle); } }, 30_000);
  idle.unref();
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      actualPort = server.address().port;
      resolve({ server, port: actualPort, token, url: `http://127.0.0.1:${actualPort}/#${token}`, close: () => { clearInterval(idle); server.close(); } });
    });
  });
}
