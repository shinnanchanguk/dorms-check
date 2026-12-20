// 사진 속 촬영 위치(GPS) 흔적 점검(checks/static/photo-location.js)의 양성·음성 시험. 임시 폴더, 네트워크 없음.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkPhotoLocation } from '../checks/static/photo-location.js';
import { runStaticScan } from '../checks/static/index.js';
import { catalogItem } from '../core/tracks.js';

let pass = 0, fail = 0;
function ok(name, cond) { if (cond) { pass++; console.log('  v', name); } else { fail++; console.error('  x', name); } }
function project(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dcheck-photo-'));
  for (const [rel, body] of Object.entries(files)) {
    const p = path.join(root, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, body);
  }
  return root;
}
const status = (files) => checkPhotoLocation(project(files))[0].status;
const picker = `<input type="file" accept="image/*" onChange={pick} />`;
const upload = `await supabase.storage.from('photos').upload(path, file);`;

console.log('\n[사진 위치] 카탈로그');
ok('privacy.photo-location 이 보안 트랙에 있음', catalogItem('privacy.photo-location')?.track === 'security');
ok('마크를 막지 않는 권고 항목', catalogItem('privacy.photo-location')?.gate === false);

console.log('\n[사진 위치] 판정');
ok('사진을 고르고 그대로 올리면 info', status({ 'src/Upload.tsx': `${picker}\n${upload}` }) === 'info');
ok('Firebase 로 그대로 올려도 info', status({ 'src/a.jsx': `${picker}\nuploadBytes(ref(storage, p), file)` }) === 'info');
ok('캔버스로 다시 그려 올리면 pass', status({ 'src/Upload.tsx': `${picker}\ncanvas.toBlob(cb, 'image/jpeg', 0.9)\n${upload}` }) === 'pass');
ok('browser-image-compression 을 쓰면 pass', status({ 'src/u.ts': `import imageCompression from 'browser-image-compression';\n${picker}\n${upload}` }) === 'pass');
ok('서버에서 sharp 로 다시 저장하면 pass', status({ 'app/api/up.ts': `${upload}\nawait sharp(buf).rotate().jpeg().toBuffer()`, 'src/p.tsx': picker }) === 'pass');
ok('sharp 로 메타데이터를 남기면 info', status({ 'app/api/up.ts': `${upload}\nawait sharp(buf).withMetadata().toBuffer()`, 'src/p.tsx': picker }) === 'info');
ok('preserveExif: true 면 info', status({ 'src/u.ts': `import imageCompression from 'browser-image-compression';\nimageCompression(f, { preserveExif: true })\n${picker}\n${upload}` }) === 'info');
ok('차트 그림만 다른 파일에서 다시 그리면 info', status({ 'src/Upload.tsx': `${picker}\n${upload}`, 'src/Chart.tsx': `chart.canvas.toBlob(save, 'image/png')` }) === 'info');
ok('썸네일 sharp 만 다른 파일에 있으면 info', status({ 'src/Upload.tsx': `${picker}\n${upload}`, 'scripts/thumb.mjs': `await sharp(src).resize(200).toFile(out)` }) === 'info');
ok('위치 지우기 함수는 다른 파일에 있어도 pass', status({ 'src/Upload.tsx': `${picker}\nconst clean = await stripPhotoLocation(file)\n${upload}`, 'src/lib/photo.ts': `export function stripPhotoLocation(f) {}` }) === 'pass');
ok('사진을 고르는 곳이 없으면 na', status({ 'src/a.ts': upload }) === 'na');
ok('올리는 곳이 없으면 na', status({ 'src/a.tsx': picker }) === 'na');

console.log('\n[사진 위치] 전체 정적 검사에 들어감');
{
  const items = runStaticScan(project({ 'src/Upload.tsx': `${picker}\n${upload}` })).items;
  const item = items.find(i => i.id === 'privacy.photo-location');
  ok('정적 검사 결과에 항목이 있음', !!item);
  ok('정적 검사에서도 info(실패로 막지 않음)', item?.status === 'info');
}

console.log(`\n${pass} pass, ${fail} fail`);
if (fail) process.exit(1);
