// 사진 속 촬영 위치(GPS) 흔적 점검(로컬, 2026-12-20).
// 사진을 올리는 앱이 올리기 전에 찍은 곳 정보를 지우는지 코드 흔적으로 본다. 결정이 아니라 권고(info)다.
// 휴대폰 사진(JPEG · HEIC)에는 위도 · 경도가 들어 있고, 원본을 그대로 공개 저장소에 올리면 누구나 내려받아 볼 수 있다.
import path from 'node:path';
import { walk, readTextSafe } from '../../core/util.js';

const CODE_EXT = ['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.vue', '.svelte', '.html'];
const MAX_BYTES = 2 * 1024 * 1024;
// 시험 · 예제 파일은 실제로 올리는 길이 아니므로 뺀다.
const TEST_PATH = /(?:^|[\\/])(?:tests?|__tests__|spec|specs|e2e|fixtures?|verify|examples?)[\\/]|\.(?:test|spec)\.[cm]?[jt]sx?$/i;

// 사진을 고르는 자리(파일 고르기에서 그림을 받거나 카메라를 여는 곳)
const PHOTO_PICK = /accept\s*[:=]\s*\{?\s*["'`][^"'`]*(?:image\/|\.jpe?g|\.heic)|capture\s*=\s*["'{]/i;
// 파일을 바깥 저장소로 올리는 곳
const UPLOADS = [
  { name: 'Supabase 저장소 올리기', re: /\.storage\s*\.from\([^)]*\)\s*\.(?:upload|uploadToSignedUrl|update)\s*\(/ },
  { name: '서명 주소 받기', re: /\bcreateSignedUploadUrl\s*\(/ },
  { name: 'Firebase 저장소 올리기', re: /\buploadBytes(?:Resumable)?\s*\(|\buploadString\s*\(/ },
  { name: 'Vercel Blob 올리기', re: /from\s+['"]@vercel\/blob(?:\/client)?['"]/ },
  { name: 'Cloudinary · S3 올리기', re: /\bPutObjectCommand\b|cloudinary\.(?:v2\.)?uploader\.upload/ },
];
// 위치를 지우는 흔적: 캔버스로 다시 그리기, 메타데이터를 지우는 모듈, 기본값이 지우는 sharp
// generic 은 사진 말고도(차트 · 미리보기 그림) 흔히 쓰는 흔적이라, 사진을 고르거나 올리는 파일 안에 있을 때만 센다.
const STRIPS = [
  { name: '캔버스로 다시 그려 새 파일 만들기', generic: true, re: /\.(?:toBlob|convertToBlob)\s*\(|\.toDataURL\s*\(\s*["'`]image\/(?:jpe?g|webp|png)/ },
  { name: 'browser-image-compression', re: /from\s+['"]browser-image-compression['"]|require\(\s*['"]browser-image-compression['"]\s*\)/ },
  { name: 'compressorjs', re: /from\s+['"]compressorjs['"]|new\s+Compressor\s*\(/ },
  { name: 'piexifjs 지우기', re: /piexif\.remove\s*\(/ },
  { name: 'sharp 다시 저장', generic: true, re: /\bsharp\s*\(/ },
  { name: '위치 정보 지우기 함수', re: /\b(?:strip|remove|clear|scrub)[A-Za-z]*(?:Exif|Gps|GPS|Metadata|Location)\s*\(/ },
];
// 지우지 않게 하는 설정: 이것이 보이면 '지운다'로 보지 않는다
const KEEPS = [
  { name: 'sharp 메타데이터 남기기', re: /\.(?:withMetadata|keepMetadata|keepExif|withExif)\s*\(/ },
  { name: '압축 모듈 EXIF 남기기', re: /\b(?:preserveExif|retainExif)\s*:\s*true/ },
];

export function checkPhotoLocation(root) {
  const files = walk(root, { exts: CODE_EXT, maxFiles: 6000 });
  const picks = [];
  const uploads = [];
  const strips = [];
  const keeps = [];
  for (const f of files) {
    const text = readTextSafe(f);
    if (!text || text.length > MAX_BYTES) continue;
    const rel = path.relative(root, f);
    if (TEST_PATH.test(rel)) continue;
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (PHOTO_PICK.test(line)) picks.push({ file: rel, line: i + 1, kind: '사진 고르기' });
      for (const p of UPLOADS) if (p.re.test(line)) uploads.push({ file: rel, line: i + 1, kind: p.name });
      for (const p of STRIPS) if (p.re.test(line)) strips.push({ file: rel, line: i + 1, kind: p.name, generic: !!p.generic });
      for (const p of KEEPS) if (p.re.test(line)) keeps.push({ file: rel, line: i + 1, kind: p.name });
    }
  }
  if (!picks.length || !uploads.length) {
    return [{ id: 'privacy.photo-location', status: 'na', observed: '사진을 골라 저장소에 올리는 코드를 찾지 못해 생략', evidence: { notApplicable: true } }];
  }
  if (keeps.length) {
    return [{
      id: 'privacy.photo-location',
      status: 'info',
      observed: `사진 메타데이터를 일부러 남기는 설정 ${keeps.length}곳이 있어 촬영 위치가 함께 올라갈 수 있음`,
      evidence: { hits: [...keeps, ...uploads].slice(0, 40) },
    }];
  }
  const photoFiles = new Set([...picks, ...uploads].map(h => h.file));
  const counted = strips.filter(h => !h.generic || photoFiles.has(h.file)).map(({ generic, ...h }) => h);
  if (!counted.length && strips.length) {
    return [{
      id: 'privacy.photo-location',
      status: 'info',
      observed: `그림을 다시 그리는 코드 ${strips.length}곳이 있지만 사진을 고르거나 올리는 파일 밖에 있어, 원본 사진이 그대로 올라가지 않는지 확인 필요`,
      evidence: { hits: [...uploads, ...strips.map(({ generic, ...h }) => h)].slice(0, 40) },
    }];
  }
  if (!strips.length) {
    return [{
      id: 'privacy.photo-location',
      status: 'info',
      observed: `사진을 올리는 곳 ${uploads.length}곳에서 올리기 전에 촬영 위치를 지우는 흔적을 찾지 못함`,
      evidence: { hits: [...uploads, ...picks].slice(0, 40) },
    }];
  }
  return [{
    id: 'privacy.photo-location',
    status: 'pass',
    observed: `올리기 전에 사진을 다시 그리거나 메타데이터를 지우는 흔적 ${counted.length}곳(모든 올리기 길이 그곳을 지나는지는 직접 확인)`,
    evidence: { hits: [...counted, ...uploads].slice(0, 40) },
  }];
}
