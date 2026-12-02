// 기능 메뉴 화면(dcheck menu): docs/features.ko.json 으로 한 파일 HTML 을 만든다.
// 다섯 단계 지도 + 기능 카드(이럴 때 써요 · 걸리는 시간 · 프롬프트 복사) + 이 앱이 어디까지 했는지.
// 바깥 요청을 하나도 하지 않는다(CSP default-src 'none'). 글은 전부 이스케이프한다.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const FEATURES_FILE = path.join(HERE, '..', 'docs', 'features.ko.json');

export function loadFeatures() {
  return JSON.parse(fs.readFileSync(FEATURES_FILE, 'utf8'));
}

// 기능마다 "해 봤다"는 흔적이 되는 .dorms-check 파일 이름.
const DONE_MARKERS = {
  design: ['design-decisions.json'],
  cost: ['COST.md', 'cost-decisions.json'],
  'ai-harness': ['harness-applied.json'],
  'security-scan': ['scan.json'],
  'security-audit': ['AUDIT.md'],
  'school-ops': ['OPS.md'],
  'edzip-docs': ['edzip-plan.json'],
  'edzip-council': ['06-council-agenda-draft.hwpx'],
  'protect-secrets': ['protection-plan.json'],
  provenance: ['rights-profile.json'],
  'usage-page': ['rights-profile.json'],
  compare: ['compare.json'],
  evidence: ['manifest.json'],
};

function listNames(dir, depth = 3, out = new Set()) {
  if (depth < 0) return out;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (e.isSymbolicLink()) continue;
    if (e.isFile()) out.add(e.name);
    else if (e.isDirectory()) listNames(path.join(dir, e.name), depth - 1, out);
  }
  return out;
}

export function featureProgress(stateDir) {
  const names = listNames(stateDir);
  const done = {};
  for (const [id, files] of Object.entries(DONE_MARKERS)) done[id] = files.some(f => names.has(f));
  // 버튼 화면에서 '끝났어요'로 표시한 기능도 해 본 것으로 센다.
  try {
    const read = f => { const p = path.join(stateDir, f); const st = fs.lstatSync(p); return st.isFile() && st.size < 256 * 1024 ? JSON.parse(fs.readFileSync(p, 'utf8')) : null; };
    const picks = read('menu-picks.json'), status = read('menu-status.json') || {};
    if (Array.isArray(picks)) for (const p of picks) if (p && typeof p.id === 'string' && Object.hasOwn(DONE_MARKERS, p.id) && status[String(p.n)]?.status === 'done') done[p.id] = true;
  } catch { /* 기록 없음 */ }
  return done;
}

export function runCommandFor(version) {
  return `npx -y https://github.com/shinnanchanguk/dorms-check/archive/refs/tags/v${version}.tar.gz`;
}

export function fillPrompt(prompt, run) {
  return String(prompt).replaceAll('npx -y https://github.com/shinnanchanguk/dorms-check/archive/<SHA>.tar.gz', run);
}

const ICONS = {
  compass: '<circle cx="12" cy="12" r="9"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/>',
  gauge: '<path d="M4 16a8 8 0 1 1 16 0"/><path d="M12 16l4-5"/><path d="M4 16h2M18 16h2M12 8v2"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  shield: '<path d="M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z"/><path d="M9 12l2 2 4-4"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>',
  tag: '<path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
  clipboard: '<rect x="6" y="5" width="12" height="16" rx="2"/><path d="M9 5V3h6v2M9 11h6M9 15h4"/>',
  file: '<path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5M10 13h6M10 17h6"/>',
  stamp: '<path d="M9 4h6l-1 7h-4z"/><path d="M5 15h14v3H5zM7 21h10"/>',
  compare: '<rect x="3" y="5" width="7" height="14" rx="1"/><rect x="14" y="5" width="7" height="14" rx="1"/><path d="M10 12h4"/>',
  archive: '<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v11h14V9M10 13h4"/>',
  broom: '<path d="M14 3l-4 9"/><path d="M6 13h8l2 8H4z"/>',
  check: '<path d="M5 12l4 4 10-10"/>',
  play: '<path d="M8 5v14l11-7z"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
};
const svg = (name, size = 22) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ICONS.info}</svg>`;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// 버튼 화면 전용 스크립트: 주소 끝 #열쇠 를 이 탭에만 기억하고 주소창에서 지운 뒤, 눌린 기능을 서버에 알리고 진행 상태를 2초마다 받는다(탭이 가려지면 쉼).
const SERVE_SCRIPT = `<script>
(()=>{const k='dcheck-menu-token';if(location.hash.length>8){sessionStorage.setItem(k,location.hash.slice(1));history.replaceState(null,'',location.pathname);}
const t=sessionStorage.getItem(k)||'';const L={waiting:'AI 가 받기를 기다려요',running:'AI 가 하는 중이에요',done:'끝났어요',skipped:'건너뛰었어요'};
const live=document.getElementById('live');
function paint(st){if(!st||!st.ok){live.dataset.on='0';live.querySelector('span').textContent=t?'화면 서버와 연결이 끊겼어요. AI 에게 다시 띄워 달라고 하세요.':'이 주소에는 열쇠가 없어요. AI 가 알려 준 주소로 다시 열어 주세요.';return;}
live.dataset.on=st.listening?'1':'0';live.querySelector('span').textContent=st.listening?'AI 세션이 기다리고 있어요. 버튼을 누르면 바로 시작해요.':'AI 세션이 아직 기다리지 않아요. 눌러 두면 AI 가 다음에 확인할 때 시작해요.';
const last={};for(const p of st.picks)last[p.id]=p.status;document.querySelectorAll('[data-chip]').forEach(c=>{const s=last[c.dataset.chip];c.dataset.s=s||'';c.textContent=s?L[s]:'';});}
async function get(){try{const r=await fetch('/state',{headers:{'X-Dcheck-Token':t},cache:'no-store'});paint(await r.json());}catch(_){paint(null);}}
document.addEventListener('click',async e=>{const b=e.target.closest('button.run');if(!b)return;b.disabled=true;try{const r=await fetch('/pick',{method:'POST',headers:{'Content-Type':'application/json','X-Dcheck-Token':t},body:JSON.stringify({id:b.dataset.run})});paint(await r.json());}catch(_){paint(null);}setTimeout(()=>{b.disabled=false},1500);});
get();setInterval(()=>{if(!document.hidden)get();},2000);document.addEventListener('visibilitychange',()=>{if(!document.hidden)get();});})();
</script>`;

export function renderMenuHtml({ features, version, done = {}, appName = '', serve = false }) {
  const run = runCommandFor(version);
  const stages = features.stages || [];
  const doneCount = features.features.filter(f => done[f.id]).length;
  const stageNav = stages.map((s, i) => {
    const list = features.features.filter(f => f.stage === s.id);
    const n = list.filter(f => done[f.id]).length;
    return `<li><a href="#stage-${esc(s.id)}"><span class="step-no">${i + 1}</span><span class="step-name">${esc(s.name)}</span><span class="step-count">${n}/${list.length}</span></a></li>`;
  }).join('');
  const sections = stages.map((s, i) => {
    const cards = features.features.filter(f => f.stage === s.id).map(f => {
      const prompt = fillPrompt(f.prompt, run);
      return `<article class="card${done[f.id] ? ' is-done' : ''}" id="f-${esc(f.id)}">
  <div class="card-head"><span class="icon">${svg(f.icon)}</span><h3>${esc(f.name)}</h3>${done[f.id] ? `<span class="done">${svg('check', 14)}해 봤어요</span>` : ''}</div>
  <p class="when"><b>이럴 때 써요</b> ${esc(f.when)}</p>
  <p class="meta">대략 ${esc(f.minutes)}분 · 명령 ${esc(f.commands.slice(0, 3).join(' · '))}</p>
  <div class="actions">${serve ? `<button type="button" class="run" data-run="${esc(f.id)}">${svg('play', 16)}<span>지금 하기</span></button><span class="chip" data-chip="${esc(f.id)}" aria-live="polite"></span>` : ''}<button type="button" class="copy${serve ? ' quiet' : ''}" data-copy="${esc(f.id)}">${svg('copy', 16)}<span>프롬프트 복사</span></button></div>
  <details><summary>프롬프트 보기</summary><pre id="p-${esc(f.id)}">${esc(prompt)}</pre></details>
</article>`;
    }).join('\n');
    return `<section class="stage" id="stage-${esc(s.id)}"><h2><span class="step-no">${i + 1}</span>${esc(s.name)}<small>${esc(s.lead)}</small></h2><div class="grid">${cards}</div></section>`;
  }).join('\n');
  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:${serve ? "; connect-src 'self'" : ''}">
<title>도름스체크 기능 메뉴${appName ? ' · ' + esc(appName) : ''}</title>
<style>
:root{--bg:#f2ede4;--card:#fbf8f1;--ink:#2b2622;--sub:#5f574f;--line:#d9d0c2;--point:#b5561c;--ok:#2f6b3a;color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{--bg:#1d1b19;--card:#292624;--ink:#efe9e1;--sub:#bdb4a8;--line:#45403b;--point:#f2a46f;--ok:#8fd19c}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.6 system-ui,-apple-system,"Apple SD Gothic Neo","Noto Sans KR",sans-serif;word-break:keep-all;overflow-wrap:anywhere}
main{max-width:1080px;margin:0 auto;padding:28px 20px 60px}h1{font-size:28px;margin:0 0 6px}.lede{color:var(--sub);margin:0 0 20px}
.map{list-style:none;display:grid;grid-template-columns:repeat(5,1fr);gap:8px;padding:0;margin:0 0 28px}
.map li{display:flex}.map a{flex:1}
.map a{display:flex;flex-direction:column;align-items:center;gap:4px;padding:12px 8px;border:1px solid var(--line);border-radius:12px;background:var(--card);color:var(--ink);text-decoration:none;min-height:44px;text-align:center}
.step-no{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;border-radius:50%;background:var(--point);color:var(--card);font-weight:700;font-size:14px}
.step-name{font-weight:700}.step-count{color:var(--sub);font-size:13px}
.stage{margin:0 0 32px}.stage h2{display:flex;align-items:center;gap:10px;flex-wrap:wrap;font-size:21px;margin:0 0 12px}.stage h2 small{color:var(--sub);font-weight:400;font-size:15px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:12px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px;display:flex;flex-direction:column;gap:8px}
.card-head{display:flex;align-items:center;gap:10px}.card-head h3{margin:0;font-size:18px;flex:1}.icon{color:var(--point);display:flex}
.done{display:inline-flex;align-items:center;gap:4px;color:var(--ok);font-size:13px;font-weight:700;white-space:nowrap}
.when{margin:0}.when b{display:block;font-size:13px;color:var(--sub)}.meta{margin:0;color:var(--sub);font-size:14px}
.actions{margin-top:auto;display:flex;flex-wrap:wrap;align-items:center;gap:8px}.run{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:44px;padding:0 16px;border-radius:8px;border:0;background:var(--point);color:var(--card);font:inherit;font-weight:700;cursor:pointer}.copy.quiet{background:transparent;color:var(--ink);border:1px solid var(--line)}.chip{font-size:13px;font-weight:700;color:var(--sub)}.chip[data-s=running]{color:var(--point)}.chip[data-s=done]{color:var(--ok)}.live{display:flex;align-items:center;gap:8px;padding:12px 14px;border:1px solid var(--line);border-radius:12px;background:var(--card);margin:0 0 20px;font-weight:700}.live i{width:10px;height:10px;border-radius:50%;background:var(--sub);flex:none}.live[data-on="1"] i{background:var(--ok)}.copy{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:44px;padding:0 16px;border-radius:8px;border:0;background:var(--point);color:var(--card);font:inherit;font-weight:700;cursor:pointer}
details summary{cursor:pointer;color:var(--sub);font-size:14px;min-height:44px;display:flex;align-items:center}pre{white-space:pre-wrap;background:var(--bg);border:1px solid var(--line);border-radius:8px;padding:10px;font-size:13px;margin:6px 0 0}
.foot{color:var(--sub);font-size:14px;border-top:1px solid var(--line);padding-top:16px}
@media (max-width:640px){.map{grid-template-columns:repeat(5,minmax(0,1fr));gap:4px}.map a{padding:8px 2px}.step-count{display:none}.step-name{font-size:13px}}
</style></head><body><main>
<h1>도름스체크 기능 메뉴</h1>
${serve ? '<p class="live" id="live" data-on="0" role="status"><i></i><span>AI 세션 연결을 확인하는 중이에요</span></p>' : ''}<p class="lede">${appName ? `<b>${esc(appName)}</b> · ` : ''}만들기 전부터 올린 뒤까지, ${serve ? "'지금 하기'를 누르면 이 화면을 띄운 AI 세션이 그 기능을 바로 시작해요." : '지금 필요한 기능을 골라 프롬프트를 복사해 AI 코딩 도구에 붙여 넣으세요.'} 해 본 기능 ${doneCount}/${features.features.length}개 · 도름스체크 ${esc(version)}</p>
<nav aria-label="단계"><ol class="map">${stageNav}</ol></nav>
${sections}
<p class="foot">이 화면은 선생님 컴퓨터에서만 열려요(인터넷으로 보내는 것 없음). ${serve ? '버튼이 반응하지 않으면 AI 에게 dcheck menu serve 로 다시 띄워 달라고 하세요.' : '다시 만들려면 dcheck menu.'} 도름스체크는 점검을 돕는 도구이고, 앱 전체가 안전하다는 보증이나 공식 인증이 아니에요.</p>
</main>
<script>
document.addEventListener('click',async e=>{const b=e.target.closest('button.copy');if(!b)return;const p=document.getElementById('p-'+b.dataset.copy);const label=b.querySelector('span');try{await navigator.clipboard.writeText(p.textContent);label.textContent='복사했어요';}catch(_){const d=p.closest('details');d.open=true;const r=document.createRange();r.selectNodeContents(p);const s=getSelection();s.removeAllRanges();s.addRange(r);label.textContent=/Mac|iPhone|iPad/.test(navigator.userAgent)?'선택했어요. Cmd+C 를 누르세요':'선택했어요. Ctrl+C 를 누르세요';}setTimeout(()=>{label.textContent='프롬프트 복사'},2500);});
</script>${serve ? SERVE_SCRIPT : ''}</body></html>
`;
}

// 번호 메뉴(터미널·AI 용). 단계별로 번호를 매긴다.
export function textMenu(features, done = {}) {
  const lines = [];
  let n = 0;
  for (const s of features.stages || []) {
    lines.push(`[${s.name}] ${s.lead}`);
    for (const f of features.features.filter(x => x.stage === s.id)) {
      n++;
      lines.push(`  ${String(n).padStart(2)}. ${f.name}${done[f.id] ? ' (해 봤어요)' : ''} : ${f.when}`);
    }
  }
  return lines;
}
