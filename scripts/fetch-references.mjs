// Developer tool (never called by the library or the gate): downloads the CC0 reference photos listed in
// reference/SOURCES.json from Wikimedia Commons into reference/<id>.jpg, for judging plants by eye.
// Downloads images only and executes nothing. Sequential requests with a pause, backs off on 429, and sends a
// generic User-Agent with no personal details.
//   npm run references                       fetch every photo missing on disk
//   npm run references -- --only a,b         only these ids
//   npm run references -- --force            fetch again even when the file exists
//   npm run references -- --dry-run          list what would be fetched, download nothing
//   npm run references -- --out <dir>        write into <dir> instead of reference/ (for testing)
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, unlinkSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2), has = (f) => argv.includes(f);
const value = (f) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined; };
const OUT = resolve(value('--out') ?? join(ROOT, 'reference'));
const only = has('--only') ? new Set(String(value('--only') ?? '').split(',').map((x) => x.trim()).filter(Boolean)) : null;
const UA = 'reference-fetcher/1.0';
const PAUSE_MS = 2000, WIDTH = 1280;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const sources = JSON.parse(readFileSync(join(ROOT, 'reference/SOURCES.json'), 'utf8'));
if (only) for (const id of only) if (!sources.some((s) => s.id === id)) console.log(`note: ${id} is not in reference/SOURCES.json`);
const todo = sources.filter((s) => (!only || only.has(s.id)) && (has('--force') || !existsSync(join(OUT, s.file))));
console.log(`${todo.length} of ${only ? sources.filter((s) => only.has(s.id)).length : sources.length} photos to fetch into ${OUT}`);
if (has('--dry-run')) { for (const s of todo) console.log(`  would fetch ${s.id}  ${s.title ?? s.page}`); process.exit(0); }

// GET with a polite retry: waits and tries again on 429 and 5xx (up to five times).
const get = async (url) => {
  for (let attempt = 0; attempt < 5; attempt++) {
    const res = await fetch(url, { headers: { 'User-Agent': UA } });
    if (res.status === 429 || res.status >= 500) {
      const wait = Math.max(Number(res.headers.get('retry-after')) * 1000 || 0, 5000 * 2 ** attempt);
      console.log(`  ${res.status}, waiting ${Math.round(wait / 1000)} s`);
      await sleep(wait); continue;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return res;
  }
  throw new Error(`gave up after repeated 429/5xx for ${url}`);
};

// Image size from a JPEG's start-of-frame marker; null when the bytes are not a JPEG.
const jpegSize = (b) => {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) { i++; continue; }
    const m = b[i + 1];
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
    i += 2 + b.readUInt16BE(i + 2);
  }
  return null;
};

// Resolves the file URL of the 1280-px rendition (fitted inside 1280 x 1280) through the Commons API.
const resolveUrl = async (s) => {
  if (s.url) return s.url;
  const title = s.title ?? decodeURIComponent(s.page.split('/wiki/')[1]).replace(/_/g, ' ');
  const q = new URLSearchParams({ action: 'query', format: 'json', titles: title, prop: 'imageinfo', iiprop: 'url|extmetadata', iiurlwidth: String(WIDTH), iiurlheight: String(WIDTH), maxlag: '5' });
  const d = await (await get(`https://commons.wikimedia.org/w/api.php?${q}`)).json();
  const ii = Object.values(d.query?.pages ?? {})[0]?.imageinfo?.[0];
  if (!ii) throw new Error(`no such file on Commons: ${title}`);
  if (ii.extmetadata?.License?.value && ii.extmetadata.License.value !== 'cc0') throw new Error(`licence is now ${ii.extmetadata.License.value}, not CC0; not fetched`);
  return ii.thumburl || ii.url;
};

mkdirSync(OUT, { recursive: true });
let ok = 0, failed = [];
for (const [n, s] of todo.entries()) {
  if (n > 0) await sleep(PAUSE_MS);
  try {
    const url = await resolveUrl(s);
    await sleep(PAUSE_MS / 2);
    let bytes = Buffer.from(await (await get(url)).arrayBuffer());
    if (!jpegSize(bytes)) {
      // (a PNG or other original comes back in its own format; re-encode to JPEG with macOS sips if there)
      const tmp = join(OUT, `${s.id}.download`);
      writeFileSync(tmp, bytes);
      try { execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '80', tmp, '--out', `${tmp}.jpg`], { stdio: 'ignore' }); bytes = readFileSync(`${tmp}.jpg`); unlinkSync(`${tmp}.jpg`); }
      catch { throw new Error('not a JPEG and no converter (sips) available'); }
      finally { unlinkSync(tmp); }
    }
    const size = jpegSize(bytes);
    if (!size) throw new Error('does not decode as a JPEG');
    const want = s.width / s.height, got = size.w / size.h;
    if (Math.abs(got / want - 1) > 0.02) throw new Error(`aspect ${got.toFixed(3)} differs from the recorded ${want.toFixed(3)}`);
    const sha = createHash('sha256').update(bytes).digest('hex');
    const tmpOut = join(OUT, `${s.id}.jpg.part`);
    writeFileSync(tmpOut, bytes); renameSync(tmpOut, join(OUT, s.file));
    console.log(`${s.id}: ${size.w}x${size.h}, ${bytes.length} B, ${sha === s.sha256 ? 'sha256 matches' : `note: sha256 differs (recorded ${s.width}x${s.height}, ${s.bytes} B); Commons renders thumbnails again, accepted as the same picture`}`);
    ok++;
  } catch (err) { console.log(`${s.id}: FAILED, ${err.message}`); failed.push(s.id); }
}
console.log(`${ok} fetched, ${failed.length} failed${failed.length ? `: ${failed.join(', ')}` : ''}`);
process.exitCode = failed.length ? 1 : 0;
