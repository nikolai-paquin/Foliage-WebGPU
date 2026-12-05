#!/usr/bin/env node
// Joint shots: the review sheets' machinery (scripts/review-sheets.mjs, same views and sheets for every kind but tree) with the tree views
// replaced by close-ups of the lowest scaffold limb's joint with the trunk, to judge the collar, the crotch and the bark where limb meets trunk.
//   node scripts/joint-shots.mjs --only oak                     all joint views of one tree
//   node scripts/joint-shots.mjs --only oak --views jside,jtop --look wire   two views, as wireframe (--look normal: normal colours)
//   node scripts/joint-shots.mjs --help
// Writes views/<id>-<view>.png and the sheets into loop/shots/joint (git-ignored). The rest of this comment is review-sheets' own.
//
// Review sheets: the same fixed set of views of every plant, round after round, beside its reference photograph, so
// one review can be compared with the next. Run with --help for the options.
// It starts a studio dev server of its own, deaf to file changes so a whole run sees one state of the source (or uses
// the one at --url, which must be a dev server, not a build: see "the hook" below), draws each view with the software
// renderer (as the gate does, so the picture does not depend on the graphics card), and writes into --out:
//   views/<id>-<view>.png        each view at full size, the stage's canvas alone, opaque (flattened on the page colour)
//   views/<id>-museum-fit.png    the museum view cut square to the plant (the sheet shows this one); <id>-scale.png for trees, palms, bamboo
//   views/<id>.json              what was measured: height, size, scale marker, crown coverage
//   review-<kind>-<n>.png        contact sheets, one row per plant: reference photo, then the views, at most --rows rows;
//                                the footer names the git commit the run was made from, and DIRTY if the tree had edits
//   index.json                   which plants, views and files
//   STATE.json                   the commit, whether the tree was dirty, the date and the ids drawn by the last run
//
// THE VIEWS. A "url" view is the studio's own framing. A "cam" view puts the camera where the URL cannot: az degrees
// round the plant (0 = the museum's front, 90 = its right), el degrees above the ground, aimed at a part of the plant
// (its "subject") and backed off until the subject's whole bounding box is in frame with a margin. Nothing is cut off.
// The subject is found in the captured scene by the names of the meshes (bark, leaves, blades, petals), so a close-up
// can be "the middle of the crown" or "the flowers". A log's az is measured from its own length (`along`).
//   every kind     museum     url  the studio's default view, with a scale marker drawn on the sheet: a pale line, 1.8 m
//                             for plants over 1 m (shorter if that would run off the picture), 10 cm for smaller ones, its
//                             label in the emptiest corner with a leader. The row label gives the height in metres.
//   tree, palm,   close      the whole plant, three-quarter, 12 degrees up
//   bamboo, bush  crown      a 3.5 m wide patch (at most 60% of the crown's width) of the crown's surface at mid height,
//                             on the side the key light comes from, 8 degrees up
//                 trunk      the bare trunk up to the lowest foliage (at most 2.5 m), level; where there is no bare
//                             trunk (bushes, low conifers) a foliage close-up from outside instead (noted in the label)
//   tree, palm,   below      the camera on the ground a little off the trunk, looking up at 65 degrees into the crown; where
//   bamboo                    that camera would be inside foliage (or the crown starts in the lowest quarter), or the crown is a thin column, a low three-quarter view
//                             looking up at the crown from outside (noted in the label)
//   bush          side       the whole bush, level
//                 top        the whole bush, from above
//   flower        close      one whole flowering stem (the one under the highest petal), three-quarter
//                 head       the petals' box (for a spike, its upper third), 15 degrees up
//                 side, top  the whole plant, level / from above
//   fungus        close      the biggest (tallest) mushroom, whole, three-quarter, 18 degrees up
//                 underside  its top half from 30 degrees below (the camera held just above the floor, so under the cap rim)
//                 cap-top    its top half from 70 degrees up
//                 side       everything, level
//   log           close      the whole log or pile, three-quarter, 25 degrees up
//                 side       square to its length, 12 degrees up
//                 end-a/b    lying log: each end face, along its length. Upright log (a stump): end-a is the cut face
//                            from above, end-b a three-quarter view from 35 degrees up
//                 top        from above
//   rock          close      a three-quarter view of about a third of the rock (60% of each side), 25 degrees up
//                 side-a/b   two other sides (90 and 180 degrees round), level; 35 degrees up for wide, low rocks (pebbles)
//                 top        from above
//   grass, fern,  close      the whole plant, fitted, three-quarter, 12 degrees up (low, so it differs from raised)
//   succulent,    top        the whole plant from above
//   litter        raised     the whole plant, three-quarter, 35 degrees up
//
// THE COVERAGE FIGURE (trees and bushes, in the row label and index.json). The museum view is drawn again with only the
// leaf mesh visible and no backdrop; in every pixel row that has leaf, the hull is the leaf pixels joined into runs (gaps
// up to 2% of the picture's width are closed), the runs' widths added up; coverage = leaf pixels / hull pixels. Rows
// without leaf (the bare trunk) count for nothing.
//
// THE HOOK. The studio shows nothing of its stage on `window`, and this script may not change it. A dev server hands
// the page three.js as a module of its own, so the page can import the same module and wrap
// Object3D.prototype.onBeforeRender, which three calls with (renderer, scene, camera) for everything it draws. One
// redraw (the stage's box nudged a pixel) then gives the script the stage's renderer, scene and camera. It only reads
// them, moves the camera for a picture, and reads the canvas; the page is thrown away after each plant. (The stage
// scales every plant to a ball of radius 1, so the page divides by that scale to give metres.)
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

// ---- the command line (read first, so --help and a mistyped flag never start a run) ----
const USAGE = `Joint shots: review sheets (see scripts/review-sheets.mjs) with the tree views changed to close-ups of the lowest scaffold limb's joint with the trunk.
Trees only get the trunk view and the joint views (jside: from the side, jthree: three-quarter, jbelow: from underneath, jtop: from above, junction: wider,
at 60 degrees), drawn with the bark alone on a tall frame; other kinds get their usual views. Writes to loop/shots/joint, so it never overwrites the review sheets.
usage: node scripts/joint-shots.mjs [options]
  --only id,id     only these plants            --kind tree,flower   only these kinds
  --out DIR        where to write (default loop/shots/joint; a partial run updates what is there)
  --references DIR where the reference photographs are (default reference; tiles say "no reference" for missing ones)
  --sheets         draw nothing: lay the sheets out again from the views already in --out
  --jobs N         browsers at once (4)         --rows N    plants per sheet (6)       --tile PX   tile size (320)
  --port N         port of the studio server (5187)        --url URL   use a dev server already running
  --views a,b      only these tree views (jside jthree jbelow jtop junction trunk; default all of them)
  --look MODE      normal: the bark painted in its normal colours; wire: its wireframe; anything else: the bark as shaded
  --help           this text
Also drawn: views/<id>-museum-fit.png (the museum view cut square to the plant's own box plus 6%, used on the sheet; the
uncut views/<id>-museum.png stays), a 'scale' view for trees, palms and bamboo (orthographic, one fixed frame of 40 m (the tallest tree, the redwood at 36 m, fits with headroom), or 18 m
for palms and bamboo, so a pixel is the same length in every plant; ground line, 1.8 m figure, ruler with the height), and for
trees and bushes figures under each row and in index.json: fill (silhouette / convex hull), bumps (skyline lobes across the
crown), crown/height, cover (leaf pixels / hull), and for trees only trunk/height (at mid-bole, or 1.3 m on a short bole); all printed as
the model's under each row. reference/<id>-2.jpg, if present, is shown as a second reference tile. A trunk tile where foliage hides the stem says so.`;
const FLAGS = { only: 1, kind: 1, out: 1, references: 1, port: 1, url: 1, jobs: 1, rows: 1, tile: 1, sheets: 0, help: 0, look: 1, views: 1 };
const opts = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i], name = a.replace(/^--/, '');
  if (a === '-h' || a === '--help') { console.log(USAGE); process.exit(0); }
  if (!a.startsWith('--') || !(name in FLAGS)) { console.error(`unknown option ${a}\n${USAGE}`); process.exit(2); }
  if (FLAGS[name]) {
    const value = process.argv[++i];
    if (value === undefined || value.startsWith('--')) { console.error(`--${name} needs a value\n${USAGE}`); process.exit(2); }
    opts[name] = value;
  } else opts[name] = true;
}
if (opts.help) { console.log(USAGE); process.exit(0); }
const arg = (name, fallback) => opts[name] ?? fallback;
const list = (name) => (opts[name] ? opts[name].split(',').filter(Boolean) : null);
const OUT = resolve(ROOT, arg('out', 'loop/shots/joint')), VIEWS_DIR = join(OUT, 'views');
const REFS = resolve(ROOT, arg('references', 'reference'));
const JOBS = Number(arg('jobs', 4)), ROWS = Number(arg('rows', 6)), TILE = Number(arg('tile', 320));
// (a viewport at which the studio's stage comes out near square, so wide things (logs) and tall ones both fit a tile)
const VIEWPORT = { width: 1130, height: 620 };

// ---- which commit this is ----
const git = (...args) => { try { return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; } };
const STATE = { commit: git('rev-parse', 'HEAD') || 'unknown', dirty: git('status', '--porcelain') !== '', date: new Date().toISOString(), ids: [] };

// ---- the views ----
const url = (name, query) => ({ name, query });
const cam = (name, mode, az, el, extra = {}) => ({ name, mode, az, el, ...extra });
const WOODY = [cam('close', 'whole', 35, 12), cam('crown', 'crown', 0, 8), cam('trunk', 'trunk', 0, 3)];
const LOW = [cam('close', 'whole', 35, 12), cam('top', 'whole', 0, 88), cam('raised', 'whole', 35, 35)];
const BY_KIND = {
  tree: [cam('trunk', 'trunk', 0, 3), cam('jside', 'joint', 90, 0, { w: 4 }), cam('jthree', 'joint', 45, 12, { w: 4 }), cam('jbelow', 'joint', 90, -40, { w: 4 }), cam('jtop', 'joint', 90, 50, { w: 4 }), cam('junction', 'joint', 60, 15, { w: 10 })].filter((v) => !opts.views || opts.views.split(',').includes(v.name)), palm: [...WOODY, cam('below', 'below', 0, 65), cam('scale', 'scale', 0, 0, { span: 18 })],
  bamboo: [...WOODY, cam('below', 'below', 0, 65), cam('scale', 'scale', 0, 0, { span: 18 })],
  bush: [...WOODY, cam('side', 'whole', 0, 2), cam('top', 'whole', 0, 88)],
  flower: [cam('close', 'stem', 35, 10), cam('head', 'head', 0, 15), cam('side', 'whole', 0, 0), cam('top', 'whole', 0, 88)],
  fungus: [cam('close', 'mushroom', 35, 18), cam('underside', 'mushroom', 0, -30, { y: [0.5, 1] }), cam('cap-top', 'mushroom', 0, 70, { y: [0.5, 1] }), cam('side', 'whole', 0, 0)],
  log: [cam('close', 'whole', 35, 25), cam('side', 'whole', 90, 12, { along: true }), cam('end-a', 'end', 0, 6, { along: true }), cam('end-b', 'end', 180, 6, { along: true }), cam('top', 'whole', 90, 88, { along: true })],
  rock: [cam('close', 'rock', 35, 25), cam('side-a', 'whole', 90, [10, 35]), cam('side-b', 'whole', 180, [10, 35]), cam('top', 'whole', 0, 88)],
};
const viewsOf = (kind) => [url('museum', ''), ...(BY_KIND[kind] ?? LOW)];

// The plants: plants/<kind>/<id>/recipe.json, narrowed by --kind and --only.
const kinds = readdirSync(join(ROOT, 'plants')).filter((k) => !k.startsWith('.') && (!list('kind') || list('kind').includes(k)));
const plants = kinds.flatMap((kind) => readdirSync(join(ROOT, 'plants', kind)).filter((id) => existsSync(join(ROOT, 'plants', kind, id, 'recipe.json')))
  .filter((id) => !list('only') || list('only').includes(id)).sort().map((id) => ({ kind, id, views: {}, failed: [], meta: {} })));
if (!plants.length) { console.error('no plants match'); process.exit(1); }
for (const id of list('only') ?? []) if (!plants.some((p) => p.id === id)) console.log(`warning: no plant called ${id}`);
mkdirSync(VIEWS_DIR, { recursive: true });
// A full run (no --only, no --kind) starts by removing what it is about to regenerate and no longer can: sheets beyond the
// new count, and view files of views (or plants) that no longer exist. A partial run, or --sheets, leaves the folder alone.
if (!opts.only && !opts.kind && !opts.sheets) {
  const keep = new Set();
  for (const kind of kinds) {
    const mine = plants.filter((p) => p.kind === kind);
    for (let n = 0; n * ROWS < mine.length; n++) keep.add(`review-${kind}-${n + 1}.png`);
  }
  const keepViews = new Set(plants.flatMap((p) => [`${p.id}.json`, `${p.id}-museum-fit.png`, ...viewsOf(p.kind).map((v) => `${p.id}-${v.name}.png`)]));
  const stale = [...readdirSync(OUT).filter((f) => /^review-.*\.(png|html)$/.test(f) && !keep.has(f)).map((f) => join(OUT, f)),
    ...readdirSync(VIEWS_DIR).filter((f) => !keepViews.has(f)).map((f) => join(VIEWS_DIR, f))];
  for (const f of stale) rmSync(f, { force: true });
  if (stale.length) console.log(`removed ${stale.length} stale file${stale.length === 1 ? '' : 's'} from ${relative(ROOT, OUT)}`);
}

// ---- in the page ----
// Installs the hook (see the top) and waits for the stage's own redraw. Returns false where three.js is not a module
// of its own (a built studio), in which case nothing can be drawn and the plant is reported as failed.
const hook = async (stageModule) => {
  // (the address three.js was given is read from the stage module's own import line, as the dev server rewrote it)
  const src = (await (await fetch(stageModule)).text()).match(/from\s+"([^"]*\/three\.js[^"]*)"/)?.[1];
  if (!src) return false;
  const THREE = await import(src);
  THREE.Object3D.prototype.onBeforeRender = function (r, scene, camera) { if (camera.isPerspectiveCamera && camera.fov !== 90) window.__view = { r, scene, camera, THREE }; };
  const stage = document.getElementById('stage');
  const frames = async (n) => { for (let i = 0; i < n; i++) await new Promise((r) => requestAnimationFrame(r)); };
  // (a pixel narrower: the stage redraws, which may take a while for a heavy plant; then back, and its redraw awaited)
  stage.style.width = `${stage.clientWidth - 1}px`;
  for (let i = 0; i < 600 && !window.__view; i++) await frames(1);
  stage.style.width = '';
  await frames(3);
  return !!window.__view;
};

// Draws one view. `v` null: the museum view, the stage's camera as the studio left it. Returns the picture (opaque PNG
// data URL), a note for the label, and for the museum view the measurements.
const draw = (v) => {
  const { r, scene, camera, THREE } = window.__view;
  const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
  const rad = Math.PI / 180;
  // (every picture starts from the stage's own camera)
  const home = (window.__home ??= { fov: camera.fov, near: camera.near, far: camera.far, pos: camera.position.clone(), quat: camera.quaternion.clone() });
  camera.fov = home.fov; camera.near = home.near; camera.far = home.far; camera.position.copy(home.pos); camera.quaternion.copy(home.quat);
  camera.updateProjectionMatrix();
  scene.updateMatrixWorld(true);
  // (the plant: the one thing hanging in the stage's pivot, the only group in the scene with a child)
  let plant = null; scene.traverse((o) => { if (!plant && o.isMesh && ['bark', 'leaves', 'blades', 'petals'].includes(o.name)) plant = o.parent; });
  plant ??= scene.children.find((o) => o.isGroup && o.children.length)?.children[0];
  const k = V3().setFromMatrixScale(plant.matrixWorld).x; // (the stage's fitting scale: world units per metre)
  const shown = (o) => { for (let a = o; a; a = a.parent) if (!a.visible) return false; return true; };
  // (every point of the meshes picked by `pick`: vertices, or for an instanced mesh the corners of each instance's box)
  const eachPoint = (pick, cb) => plant.traverse((o) => {
    if (!o.isMesh || !shown(o) || !pick(o)) return;
    const p = o.geometry.getAttribute('position'), q = V3();
    if (!p) return;
    if (o.isInstancedMesh) {
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      const gb = o.geometry.boundingBox, m = new THREE.Matrix4();
      for (let i = 0; i < o.count; i++) {
        o.getMatrixAt(i, m); m.premultiply(o.matrixWorld);
        for (let c = 0; c < 8; c++) cb(q.set(c & 1 ? gb.max.x : gb.min.x, c & 2 ? gb.max.y : gb.min.y, c & 4 ? gb.max.z : gb.min.z).applyMatrix4(m));
      }
      return;
    }
    for (let i = 0; i < p.count; i++) cb(q.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld));
  });
  const boxOf = (name, keep = () => true) => { const b = new THREE.Box3(); eachPoint((o) => !name || o.name === name, (p) => { if (keep(p)) b.expandByPoint(p); }); return b; };
  const whole = boxOf(), leaves = boxOf('leaves'), bark = boxOf('bark'), petals = boxOf('petals');
  const size = whole.getSize(V3()), mid0 = whole.getCenter(V3());
  const mk = (cx, cy, cz, sx, sy, sz) => new THREE.Box3(V3(cx - sx / 2, cy - sy / 2, cz - sz / 2), V3(cx + sx / 2, cy + sy / 2, cz + sz / 2));
  // (leafTriShare: the leaf mesh's share of the plant's triangles, for the sheet's leafless test)
  const tri = { all: 0, leaves: 0 };
  plant.traverse((o) => { if (!o.isMesh) return; const n = ((o.geometry.index ?? o.geometry.getAttribute('position'))?.count ?? 0) / 3 * (o.isInstancedMesh ? o.count : 1); tri.all += n; if (o.name === 'leaves') tri.leaves += n; });
  const meta = { names: [...new Set((() => { const n = []; plant.traverse((o) => { if (o.isMesh) n.push(o.name); }); return n; })())], heightM: whole.max.y / k, sizeM: [size.x / k, size.y / k, size.z / k], leafTriShare: Math.round(1000 * tri.leaves / Math.max(1, tri.all)) / 1000 };

  // Where the stage's key light stands (round the plant, degrees, held within 50 of the front): the crown's lit side.
  const light = scene.children.find((o) => o.isDirectionalLight);
  const litAz = light ? Math.max(-50, Math.min(50, Math.atan2(light.position.x, light.position.z) / rad)) : 0;

  // THE SCALE VIEW: an orthographic camera level with the plant from the museum's side, `span` metres from the bottom of
  // the picture to the top, the same for every plant of a kind, so one picture pixel is the same length on the ground in
  // all of them. The ground line, a 1.8 m figure standing just beyond the plant's lowest reach, and a ruler with the
  // height are drawn onto the picture itself. The picture is square (the canvas's height each way).
  if (v?.mode === 'scale') {
    const E = v.span, W = r.domElement.width, Hh = r.domElement.height, ppm = Hh / E;
    const a0 = Math.atan2(home.pos.x, home.pos.z), back = V3(Math.sin(a0), 0, Math.cos(a0)), right = V3(Math.cos(a0), 0, -Math.sin(a0));
    const hh = E * k / 2, hw = hh * W / Hh, ctr = V3(mid0.x, 0.45 * E * k, mid0.z);
    const oc = new THREE.OrthographicCamera(-hw, hw, hh, -hh, 0.1, 400);
    oc.position.copy(ctr).addScaledVector(back, 60); oc.up.set(0, 1, 0); oc.lookAt(ctr); oc.updateMatrixWorld(true);
    r.render(scene, oc);
    const bgc = (() => { for (let n = r.domElement; n; n = n.parentElement) { const c = getComputedStyle(n).backgroundColor; if (c && !/^rgba\(.*, 0\)$/.test(c) && c !== 'transparent') return c; } return 'rgb(8,9,10)'; })();
    const c = document.createElement('canvas'); c.width = Hh; c.height = Hh;
    const g = c.getContext('2d'); g.fillStyle = bgc; g.fillRect(0, 0, Hh, Hh); g.drawImage(r.domElement, (Hh - W) / 2, 0);
    // (metres along the picture's right of the plant's centre, for the plant's points: the lowest 1.8 m and all of it)
    let lowRight = 0, allRight = 0;
    eachPoint(() => true, (p) => { const x = p.clone().sub(mid0).dot(right) / k; allRight = Math.max(allRight, x); if (p.y < 1.8 * k) lowRight = Math.max(lowRight, x); });
    const gy = Hh * 0.95, X = (m) => Hh / 2 + m * ppm, Y = (m) => gy - m * ppm;
    const maxX = Hh / 2 / ppm - 2.2 * Math.max(1, 40 / E);
    const figM = Math.min(lowRight + 0.8, maxX - 1.5), rulerM = Math.min(Math.max(allRight + 1.2, figM + 1.6), maxX);
    g.lineWidth = 1.5; g.strokeStyle = '#8a8a80'; g.beginPath(); g.moveTo(0, gy); g.lineTo(Hh, gy); g.stroke();
    // (a 1.8 m figure, pale with a dark edge so it shows on foliage and on the floor: head, torso, two legs, two arms)
    const figure = (X, Y, ppm) => {
      const poly = (pts) => { g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(X(x), Y(y)) : g.moveTo(X(x), Y(y)))); g.closePath(); g.fill(); g.stroke(); };
      g.fillStyle = '#ffffff'; g.strokeStyle = '#000'; g.lineWidth = 2; g.lineJoin = 'round';
      g.beginPath(); g.arc(X(0), Y(1.69), 0.105 * ppm, 0, 7); g.fill(); g.stroke();
      poly([[-0.2, 1.52], [0.2, 1.52], [0.16, 0.92], [-0.16, 0.92]]);
      poly([[-0.16, 0.95], [-0.01, 0.95], [-0.02, 0], [-0.16, 0]]); poly([[0.01, 0.95], [0.16, 0.95], [0.16, 0], [0.02, 0]]);
      poly([[-0.2, 1.5], [-0.27, 1.48], [-0.25, 0.85], [-0.18, 0.86]]); poly([[0.2, 1.5], [0.27, 1.48], [0.25, 0.85], [0.18, 0.86]]);
    };
    figure((x) => X(figM + x), Y, ppm);
    // (trees: an inset, top left, of the lowest 6 m at 4 times the scale, the trunk's foot with the figure beside it,
    // so the trunk's girth against a person can be read; the figure in the main frame is a few pixels tall)
    if (E >= 30) {
      const S = Math.round(24 * ppm), ip = S / 6, base = V3(plant.position.x, 0, plant.position.z), c2 = base.clone().setY(2.7 * k);
      const ic = new THREE.OrthographicCamera(-3 * k * W / Hh, 3 * k * W / Hh, 3 * k, -3 * k, 0.1, 400);
      ic.position.copy(c2).addScaledVector(back, 60); ic.up.set(0, 1, 0); ic.lookAt(c2); ic.updateMatrixWorld(true);
      r.render(scene, ic);
      g.fillStyle = bgc; g.fillRect(4, 4, S, S); g.drawImage(r.domElement, (W - Hh) / 2, 0, Hh, Hh, 4, 4, S, S);
      const iy = 4 + S * (5.7 / 6);
      let foot = 0; eachPoint(() => true, (p) => { if (p.y < 1.8 * k) foot = Math.max(foot, (p.clone().sub(base).dot(right)) / k); });
      g.lineWidth = 1.5; g.strokeStyle = '#8a8a80'; g.beginPath(); g.moveTo(4, iy); g.lineTo(4 + S, iy); g.stroke();
      figure((x) => 4 + S / 2 + (Math.min(foot + 0.5, 2.5) + x) * ip, (m) => iy - m * ip, ip);
      g.strokeStyle = '#ffe9a8'; g.lineWidth = 2; g.strokeRect(4, 4, S, S);
      g.font = `bold ${Math.max(11, Math.round(Hh / 40))}px system-ui, sans-serif`; g.textBaseline = 'top'; g.fillStyle = '#ffe9a8'; g.strokeStyle = '#000'; g.lineWidth = 3;
      g.strokeText('lowest 6 m, ×4', 10, 8); g.fillText('lowest 6 m, ×4', 10, 8);
    }
    // (the ruler: a line from the ground to the plant's height, ticks every 5 m (every 2 m on a short span), the height on top)
    const top = meta.heightM, step = E > 20 ? 5 : 2, fs = Math.max(11, Math.round(Hh / 40));
    g.strokeStyle = '#ffe9a8'; g.fillStyle = '#ffe9a8'; g.lineWidth = 1.5; g.font = `${fs}px system-ui, sans-serif`; g.textBaseline = 'middle';
    g.beginPath(); g.moveTo(X(rulerM), Y(0)); g.lineTo(X(rulerM), Y(top)); g.moveTo(X(rulerM) - 7, Y(top)); g.lineTo(X(rulerM) + 7, Y(top)); g.stroke();
    g.lineWidth = 1; g.font = `${Math.round(fs * 0.85)}px system-ui, sans-serif`;
    for (let m = step; m < top - 0.3 * step; m += step) { g.beginPath(); g.moveTo(X(rulerM) - 4, Y(m)); g.lineTo(X(rulerM) + 4, Y(m)); g.stroke(); g.fillText(`${m}`, X(rulerM) + 7, Y(m)); }
    const tl = top >= 10 ? `${top.toFixed(0)} m` : top >= 1 ? `${top.toFixed(1)} m` : `${(top * 100).toFixed(0)} cm`;
    g.font = `bold ${fs}px system-ui, sans-serif`; g.textBaseline = 'bottom'; g.strokeStyle = '#000'; g.lineWidth = 3; g.strokeText(tl, X(rulerM) - 6, Y(top) - 3); g.fillText(tl, X(rulerM) - 6, Y(top) - 3);
    g.textBaseline = 'top'; g.font = `${Math.round(fs * 0.85)}px system-ui, sans-serif`; g.font = `bold ${Math.round(fs * 0.95)}px system-ui, sans-serif`; g.fillStyle = '#fff'; g.strokeStyle = '#000'; g.lineWidth = 3; g.lineJoin = 'round'; g.strokeText('1.8 m', X(figM) + 0.35 * ppm, gy + 3); g.fillText('1.8 m', X(figM) + 0.35 * ppm, gy + 3);
    return { png: c.toDataURL('image/png'), note: '', width: Hh, height: Hh, meta: { names: meta.names, sizeM: meta.sizeM, scale: { span: E, imagePx: Hh, cmPerPx: E * 100 / Hh } } };
  }

  let box = whole, az = v?.az ?? 0, el = v?.el ?? 0, fov = camera.fov, note = '', spot = null;
  if (v) {
    if (Array.isArray(el)) el = Math.max(size.x, size.z) > 2.2 * size.y ? el[1] : el[0]; // (low and wide: raised)
    const radial = (a, f) => V3(Math.sin(a * rad), 0, Math.cos(a * rad)).multiplyScalar(f);
    const lc = (leaves.isEmpty() ? whole : leaves).getCenter(V3()), ls = (leaves.isEmpty() ? whole : leaves).getSize(V3());
    const L = leaves.isEmpty() ? whole : leaves;
    // (a patch of a crown's surface, `width` wide, `rise` of the crown's height up, on the side facing `a` degrees)
    const patch = (a, width, rise) => {
      const e = radial(a, 0.35 * Math.max(ls.x, ls.z));
      return mk(lc.x + e.x, L.min.y + rise * ls.y, lc.z + e.z, width, width * 0.6, width * 0.3);
    };
    switch (v.mode) {
      case 'whole': break;
      case 'joint': {
        const J = v.J; if (!J) throw new Error('no joint found');
        const c = plant.localToWorld(V3(...J.c)), d = V3(...J.d).transformDirection(plant.matrixWorld), w = v.w * J.r0 * k;
        box = mk(c.x, c.y, c.z, w, w, w);
        const aL = Math.atan2(d.x, d.z) / rad, a0 = Math.atan2(home.pos.x, home.pos.z) / rad;
        const near = (x) => Math.abs(((x - a0) % 360 + 540) % 360 - 180);
        const sg = near(aL + 90) <= near(aL - 90) ? 1 : -1;
        az = aL + sg * v.az; note = `joint r0 ${J.r0.toFixed(3)} m at y ${J.c[1].toFixed(2)}`;
        break;
      }
      case 'crown': box = patch(litAz, Math.min(3.5 * k, 0.6 * Math.max(ls.x, ls.z)), 0.55); az = litAz; break;
      case 'trunk': {
        const clear = leaves.isEmpty() ? whole.max.y : leaves.min.y, bfoot = boxOf('bark', (p) => p.y < 0.03 * whole.max.y).getCenter(V3());
        if (!bark.isEmpty() && clear > 0.2 * whole.max.y) {
          // (the bark below the lowest foliage, to 2.5 m)
          // (only the bark within a metre of the trunk's foot: low limbs reaching out would widen the box into foliage)
          const top = Math.min(clear, 2.5 * k), foot = boxOf('bark', (p) => p.y < 0.03 * whole.max.y).getCenter(V3());
          box = boxOf('bark', (p) => p.y <= top && Math.hypot(p.x - foot.x, p.z - foot.z) < 1 * k);
          // (no bark that close to the foot's centre, a buttressed giant's: the bark of its lowest 1.5 m, at most 3 m across,
          // never the whole tree)
          if (box.isEmpty() || box.getSize(V3()).y > 0.5 * size.y) box = boxOf('bark', (p) => p.y <= 1.5 * k).intersect(mk(foot.x, 0.75 * k, foot.z, 3 * k, 1.5 * k, 3 * k));
          if (box.isEmpty()) box = whole;
          note = 'bare trunk';
        } else {
          // (a crown hanging low round a real trunk, a beech's or a birch's: the bole itself, from the ground to a third
          // of the height (at most 2.5 m), only the bark within a metre of the trunk's foot, so the camera comes in close
          // on the trunk instead of framing the foliage)
          const foot = boxOf('bark', (p) => p.y < 0.03 * whole.max.y).getCenter(V3()), top = Math.min(2.5 * k, 0.35 * whole.max.y);
          const bole = boxOf('bark', (p) => p.y <= top && Math.hypot(p.x - foot.x, p.z - foot.z) < 1 * k);
          // (named by what the frame holds: a crown only round it if a fair number of leaf points lie in the bole's box)
          let inCrown = 0;
          if (!bole.isEmpty()) eachPoint((o) => o.name === 'leaves', (p) => { if (bole.containsPoint(p)) inCrown++; });
          if (!bark.isEmpty() && !bole.isEmpty() && size.y > 2.5 * k) {
            box = bole; note = 'bare trunk';
            if (inCrown > 60) { // (foliage round the bole: the lowest metre of it, and say so)
              const low = boxOf('bark', (p) => p.y <= 1 * k && Math.hypot(p.x - foot.x, p.z - foot.z) < 1 * k);
              if (!low.isEmpty()) box = low;
              note = 'trunk hidden by foliage';
            }
          }
          else {
            // (foliage to the ground: say so, and frame the lowest metre of the stem anyway, the bark within a metre of its foot;
            // only where there is no bark at all, a foliage patch)
            const stem = boxOf('bark', (p) => p.y <= 1 * k && Math.hypot(p.x - foot.x, p.z - foot.z) < 1 * k);
            if (!bark.isEmpty() && !stem.isEmpty()) { box = stem; note = 'trunk hidden by foliage'; }
            else { box = patch(0, Math.min(1.5 * k, 0.3 * Math.max(ls.x, ls.z)), 0.3); note = 'foliage, no bare trunk'; }
          }
        }
        if (note === 'bare trunk' && box !== whole) {
          // (low branches hanging round the stem, a conifer's: leaf points inside the box widened by 1.5 m each way mean the
          // camera would see mostly needles; say so, and keep to the lowest metre of the stem)
          const wide = box.clone().expandByVector(V3(1.5 * k, 0, 1.5 * k));
          let near = 0;
          if (!leaves.isEmpty()) eachPoint((o) => o.name === 'leaves', (p) => { if (wide.containsPoint(p)) near++; });
          if (near > 150) {
            const low = boxOf('bark', (p) => p.y <= 1 * k && Math.hypot(p.x - bfoot.x, p.z - bfoot.z) < 1 * k);
            if (!low.isEmpty()) box = low;
            note = 'trunk hidden by foliage';
          }
        }
        break;
      }
      case 'below': {
        // (on the ground a little off the trunk, looking at the crown's underside; wide lens so the crown fills the frame)
        const camY = 0.15 * k, aim = V3(lc.x, L.min.y + 0.4 * ls.y, lc.z), h = Math.max(0.1 * k, (aim.y - camY) / Math.tan(el * rad));
        const pos = V3(lc.x, camY, lc.z + h);
        // (the camera would be inside the foliage when leaves lie within 12% of the plant's height of it or the crown starts
        // in the plant's lowest quarter, and a thin column
        // (crown under 30% as wide as it is tall) gives a view up a pole: either way a low three-quarter view from outside)
        let near = false;
        const reach = 0.12 * size.y;
        eachPoint((o) => !leaves.isEmpty() ? o.name === 'leaves' : true, (p) => { if (!near && p.distanceTo(pos) < reach) near = true; });
        const thin = Math.max(ls.x, ls.z) < 0.3 * ls.y;
        const low = L.min.y < 0.25 * whole.max.y; // (a crown that starts in the lowest quarter: the ground is inside it)
        if (near || low || thin) {
          box = L; az = 35; el = -15; note = thin && !near && !low ? 'outside, thin' : 'outside, low';
        } else { fov = 60; spot = { pos, aim }; }
        break;
      }
      case 'head': {
        box = petals.isEmpty() ? boxOf('', (p) => p.y > whole.min.y + 0.7 * size.y) : petals.clone();
        const s = box.getSize(V3());
        if (s.y > 1.2 * Math.max(s.x, s.z)) { box.min.y = box.max.y - s.y / 3; note = 'spike: top third of the flowers'; }
        if (petals.isEmpty()) note = 'no petals found: top 30%';
        break;
      }
      case 'stem': {
        // (the plant's points within 40% of its width of the highest petal: one flowering stem and what hangs on it)
        const top = V3(), src = petals.isEmpty() ? '' : 'petals';
        let best = -Infinity;
        eachPoint((o) => !src || o.name === src, (p) => { if (p.y > best) { best = p.y; top.copy(p); } });
        const rho = 0.4 * Math.max(size.x, size.z);
        box = boxOf('', (p) => Math.hypot(p.x - top.x, p.z - top.z) <= rho);
        break;
      }
      case 'mushroom': {
        // (the tallest mushroom: the pieces of the plant joined to the highest point when the floor plan is cut in cells)
        const cell = Math.max(size.x, size.z) / 24 + 1e-6, key = (x, z) => `${x},${z}`, cells = new Map(), top = V3();
        let best = -Infinity;
        eachPoint(() => true, (p) => {
          const cx = Math.floor(p.x / cell), cz = Math.floor(p.z / cell);
          cells.set(key(cx, cz), true);
          if (p.y > best) { best = p.y; top.copy(p); }
        });
        const seen = new Set(), todo = [[Math.floor(top.x / cell), Math.floor(top.z / cell)]];
        while (todo.length) {
          const [x, z] = todo.pop(), id = key(x, z);
          if (seen.has(id) || !cells.has(id)) continue;
          seen.add(id);
          for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) todo.push([x + dx, z + dz]);
        }
        box = boxOf('', (p) => seen.has(key(Math.floor(p.x / cell), Math.floor(p.z / cell))));
        if (v.y) { const lo = box.min.y + (box.max.y - box.min.y) * v.y[0]; box.min.y = lo; }
        break;
      }
      case 'rock': {
        const e = radial(az, 0.2 * Math.max(size.x, size.z));
        box = mk(mid0.x + e.x, mid0.y, mid0.z + e.z, 0.6 * size.x, size.y, 0.6 * size.z);
        break;
      }
      case 'end': {
        // (a stump is upright: its round footprint is about as wide one way as the other)
        const upright = Math.max(size.x, size.z) < 1.5 * Math.min(size.x, size.z) && size.y > 0.2 * Math.max(size.x, size.z);
        meta.upright = upright;
        if (upright) {
          if (v.name === 'end-a') { box = mk(mid0.x, whole.max.y - 0.04 * size.y, mid0.z, size.x, 0.08 * size.y, size.z); az = 0; el = 88; note = 'cut face from above'; }
          else { az = 35; el = 35; note = 'three-quarter, from above'; }
        } else { box = whole; note = ''; }
        break;
      }
    }
  }

  // (a log's az starts at its length: whichever of x and z it is longer in)
  const aim = (box, az, el) => {
    const mid = box.getCenter(V3()), sz = box.getSize(V3());
    const a = (az + (v?.along && size.x >= size.z ? 90 : 0)) * rad, e = el * rad;
    const back = V3(Math.cos(e) * Math.sin(a), Math.sin(e), Math.cos(e) * Math.cos(a)); // (from the aim to the camera)
    const right = V3(Math.cos(a), 0, -Math.sin(a)), up = V3().crossVectors(back, right);
    // (far enough back that all eight corners of the subject's box are inside the frame, with a margin)
    const tanV = Math.tan(camera.fov * Math.PI / 360), tanH = tanV * camera.aspect;
    let d = 0;
    for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) {
      const p = V3(x * sz.x / 2, y * sz.y / 2, z * sz.z / 2), along = p.dot(back);
      d = Math.max(d, Math.abs(p.dot(up)) / tanV + along, Math.abs(p.dot(right)) / tanH + along);
    }
    d *= 1.12;
    camera.position.copy(mid).addScaledVector(back, d);
    camera.position.y = Math.max(camera.position.y, 0.01 * size.y + 0.005); // (never under the floor)
    camera.near = Math.max(0.005, d * 0.02); camera.far = Math.max(80, d * 4);
    camera.up.set(0, 1, 0); camera.lookAt(mid);
  };
  const restore = [];
  if (v?.mode === 'joint') {
    const pr = r.getPixelRatio(), W0 = r.domElement.width, H0 = r.domElement.height, asp = camera.aspect;
    plant.traverse((o) => { if (o.isMesh && o.name !== 'bark' && o.visible) { o.visible = false; restore.push(() => { o.visible = true; }); } });
    r.setPixelRatio(1); r.setSize(756, 1029, false); camera.aspect = 756 / 1029;
    restore.push(() => { r.setPixelRatio(pr); r.setSize(W0 / pr, H0 / pr, false); camera.aspect = asp; camera.updateProjectionMatrix(); });
    if (v.look === 'normal' || v.look === 'wire') {
      const ov = v.look === 'normal' ? new THREE.MeshNormalMaterial() : new THREE.MeshBasicMaterial({ wireframe: true, color: 0xffee88 });
      const bgS = scene.background; scene.overrideMaterial = ov; restore.push(() => { scene.overrideMaterial = null; scene.background = bgS; });
    }
  }
  if (v) {
    camera.fov = fov; camera.updateProjectionMatrix();
    if (spot) { camera.position.copy(spot.pos); camera.near = 0.01; camera.far = 80; camera.up.set(0, 1, 0); camera.lookAt(spot.aim); }
    else aim(box, az, el);
    camera.updateProjectionMatrix();
  }

  // The backdrop: the first opaque colour behind the canvas (the canvas itself is transparent; saved as it is it opens
  // as white or black in a viewer).
  const flat = (src) => {
    let bg = 'rgb(8,9,10)';
    for (let n = r.domElement; n; n = n.parentElement) { const c = getComputedStyle(n).backgroundColor; if (c && !/^rgba\(.*, 0\)$/.test(c) && c !== 'transparent') { bg = c; break; } }
    const c = document.createElement('canvas'); c.width = src.width; c.height = src.height;
    const g = c.getContext('2d'); g.fillStyle = bg; g.fillRect(0, 0, c.width, c.height); g.drawImage(src, 0, 0);
    return c.toDataURL('image/png');
  };
  r.render(scene, camera);
  const out = { png: flat(r.domElement), note, width: r.domElement.width, height: r.domElement.height };
  for (const f of restore.reverse()) f();

  if (!v) {
    // The scale marker: a vertical line at the plant's right on the floor, as fractions of the picture. Its length is the
    // longest of 1.8 m, 1 m, 50 cm, 20 cm, 10 cm, 5 cm that fits inside the picture (a low plant gets a short one, so the
    // line never runs off the top; plants of a metre or less start at 10 cm).
    const heightM = meta.heightM;
    const proj = (y) => { const p = V3(whole.max.x + Math.max(0.12 * size.x, 0.1 * size.y), y, mid0.z).project(camera); return [(p.x + 1) / 2, (1 - p.y) / 2]; };
    const [u0, v0] = proj(0);
    const marks = [[1.8, '1.8 m'], [1, '1 m'], [0.5, '50 cm'], [0.2, '20 cm'], [0.1, '10 cm'], [0.05, '5 cm']].filter(([m]) => heightM > 1 || m <= 0.1);
    const [markM, label] = marks.find(([m]) => proj(m * k)[1] >= 0.06) ?? marks[marks.length - 1];
    const [u1, v1] = proj(markM * k);
    const du = Math.max(0.06 - Math.min(u0, u1), Math.min(0, 0.94 - Math.max(u0, u1)));
    const dv = Math.min(0, 0.97 - v0);
    meta.marker = { x0: u0 + du, y0: v0 + dv, x1: u1 + du, y1: v1 + dv, label };
    // The masks: only the chosen meshes drawn, no backdrop, no floor; alpha says where they are. `mask` is the leaves (the
    // coverage figure), `plantMask` the whole plant (the crop and the shape figures), `barkMask` the bark (trunk width).
    const maskOf = (pick) => {
      const hidden = [], mine = new Set();
      plant.traverse((o) => { if (o.isMesh && shown(o) && pick(o)) mine.add(o); });
      scene.traverse((o) => { if ((o.isMesh || o.isPoints || o.isLine || o.isSprite) && !mine.has(o) && o.visible) { o.visible = false; hidden.push(o); } });
      const bgScene = scene.background; scene.background = null;
      r.render(scene, camera);
      const url = r.domElement.toDataURL('image/png');
      scene.background = bgScene;
      for (const o of hidden) o.visible = true;
      r.render(scene, camera);
      return url;
    };
    if (!leaves.isEmpty()) meta.mask = maskOf((o) => o.name === 'leaves');
    meta.plantMask = maskOf(() => true);
    if (!bark.isEmpty()) meta.barkMask = maskOf((o) => o.name === 'bark');
    out.meta = meta;
  } else out.meta = { names: meta.names, upright: meta.upright, sizeM: meta.sizeM };
  return out;
};

// ---- the run ----
const { chromium } = await import('playwright');
const { PNG } = await import('pngjs').then((m) => m.PNG ? m : m.default);
const SHEETS_ONLY = !!opts.sheets;
let server = null, base = arg('url');
if (!base && !SHEETS_ONLY) {
  const { createServer } = await import('vite');
  server = await createServer({ root: join(ROOT, 'apps/studio'), configFile: join(ROOT, 'apps/studio/vite.config.ts'), server: { port: Number(arg('port', 5187)), strictPort: false, open: false, hmr: false, watch: null }, logLevel: 'silent' });
  await server.listen();
  base = server.resolvedUrls.local[0];
}
// The lowest scaffold limb's joint, in plant metres, from the grown geometry: tree collars are the bark vertices whose
// joint parent figure ends in a half; contiguous runs of them are one collar each; the trunk is the parent with the
// lowest index; the limb ring after a collar gives its centre, radius and direction.
const coreSrv = await (await import('vite')).createServer({ root: ROOT, configFile: false, server: { middlewareMode: true, hmr: false, watch: null }, appType: 'custom', logLevel: 'silent' });
const core = await coreSrv.ssrLoadModule('/packages/core/src/index.ts');
await coreSrv.ssrLoadModule('/packages/core/src/extras.ts').then((m) => m.useExtras?.());
const jointOf = (kind, id) => {
  const r = JSON.parse(readFileSync(join(ROOT, 'plants', kind, id, 'recipe.json'), 'utf8')), b = core.grow({ ...r, detail: 1 }).parts.bark;
  if (!b?.joint) return null;
  const j = b.joint, P = b.positions, U = b.uvs, n = U.length / 2, fl = (k) => j[k * 4 + 3] >= 1 && j[k * 4 + 3] % 1 === 0.5;
  const blocks = [];
  for (let k = 0; k < n; k++) if (fl(k)) { const s = k; while (k + 1 < n && fl(k + 1) && Math.floor(j[(k + 1) * 4 + 3]) === Math.floor(j[s * 4 + 3])) k++; blocks.push([s, k + 1, Math.floor(j[s * 4 + 3]) - 1]); }
  const ringAt = (s) => { let e = s; while (e < n && !(U[e * 2] === 1)) e++; const c = [0, 0, 0]; for (let q = s; q < e; q++) for (let a = 0; a < 3; a++) c[a] += P[q * 3 + a] / (e - s); let rr = 0; for (let q = s; q < e; q++) rr += Math.hypot(P[q * 3] - c[0], P[q * 3 + 1] - c[1], P[q * 3 + 2] - c[2]) / (e - s); return { c, r: rr, end: e + 1 }; };
  const minPar = Math.min(...blocks.map((x) => x[2]));
  const cands = blocks.filter((x) => x[2] === minPar).map(([s, e]) => { const f = ringAt(s), g1 = ringAt(e), g2 = ringAt(g1.end); const d = [0, 1, 2].map((a) => g2.c[a] - g1.c[a]), L = Math.hypot(...d) || 1; return { f, g1, d: d.map((x) => x / L), r0: g1.r }; });
  const big = Math.max(...cands.map((c) => c.r0));
  const pick = cands.filter((c) => c.r0 >= 0.3 * big && c.f.c[1] > 0.3).sort((a, b) => a.f.c[1] - b.f.c[1])[0];
  return pick && { c: [0, 1, 2].map((a) => 0.5 * (pick.f.c[a] + pick.g1.c[a])), d: pick.d, r0: pick.r0 };
};
const flags = { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] };
// (the stage's source as the dev server serves it)
const STAGE_MODULE = `/@fs${encodeURI(join(ROOT, 'packages/three/src/stage.ts').split('\\').join('/'))}`;
const save = (file, dataUrl) => writeFileSync(file, Buffer.from(dataUrl.split(',')[1], 'base64'));

// Coverage from the leaf-only mask: leaf pixels over the silhouette hull of the leaf pixels. The hull is each row's leaf
// pixels joined into runs, a gap of up to 2% of the picture's width inside a run counting as part of it (the space between
// leaves on a twig is part of the crown, the space between two separate spikes is not), the runs' widths added up. Rows
// with under 3 leaf pixels count for nothing (the bare trunk). The mask holds the leaf mesh alone, never flowers or bark.
const coverage = (maskUrl) => {
  const png = PNG.sync.read(Buffer.from(maskUrl.split(',')[1], 'base64'));
  const gap = Math.max(2, Math.round(0.02 * png.width));
  let leaf = 0, hull = 0;
  for (let y = 0; y < png.height; y++) {
    let n = 0, runStart = -1, last = -1, span = 0;
    for (let x = 0; x < png.width; x++) {
      if (png.data[(y * png.width + x) * 4 + 3] < 128) continue;
      n++;
      if (runStart < 0) runStart = x; else if (x - last > gap) { span += last - runStart + 1; runStart = x; }
      last = x;
    }
    if (n >= 3) { leaf += n; hull += span + last - runStart + 1; }
  }
  return hull ? Math.round(1000 * leaf / hull) / 1000 : null;
};

const readUrl = (u) => PNG.sync.read(Buffer.from(u.split(',')[1], 'base64'));

// THE SHAPE FIGURES (trees and bushes), from the museum view's whole-plant mask (alpha >= 128) and its bark mask. The crown
// is the mask's rows from the top down to the bole's top, the lowest row wider than 15% of the crown's widest row (the
// whole plant where foliage reaches the ground).
//   fill      the crown's silhouette area (holes filled by flooding from outside) over the area of its convex hull
//   bumps     local maxima of the crown's upper outline (the top foreground pixel of each column, averaged over 1.2% of the
//             crown's width, a bump counted only if it rises and falls by at least 1% of the crown's width): how many
//             lobes the skyline has across the crown
//   crownWH   the crown's widest row over the plant's height (both in picture pixels, so the view's scale cancels)
//   trunkH    the bark's width at mid-bole (the run of bark pixels in the middle of the bole, median of 5 rows, standing over
//             the lowest bark pixels) over the plant's height; null where there is no bole or no bark
const figuresOf = (plantUrl, barkUrl, leafUrl, heightM) => {
  const m = readUrl(plantUrl), { width: w, height: h } = m, on = (x, y) => m.data[(y * w + x) * 4 + 3] >= 128;
  const first = new Int32Array(h).fill(-1), last = new Int32Array(h).fill(-1), count = new Int32Array(h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (on(x, y)) { count[y]++; if (first[y] < 0) first[y] = x; last[y] = x; }
  const rows = [...count.keys()].filter((y) => count[y] >= 3);
  if (rows.length < 5) return null;
  const top = rows[0], base = rows[rows.length - 1], H = base - top + 1, span = (y) => (count[y] >= 3 ? last[y] - first[y] + 1 : 0);
  const crownW = Math.max(...rows.map(span));
  let boleTop = base;
  for (let y = base; y >= top; y--) if (span(y) > 0.15 * crownW) { boleTop = y; break; }
  // (holes filled: flood the background from the picture's edge; what the flood does not reach is silhouette)
  const outside = new Uint8Array(w * h), st = [];
  for (let x = 0; x < w; x++) st.push(x, (h - 1) * w + x);
  for (let y = 0; y < h; y++) st.push(y * w, y * w + w - 1);
  while (st.length) {
    const i = st.pop();
    if (outside[i] || m.data[i * 4 + 3] >= 128) continue;
    outside[i] = 1;
    const x = i % w, y = (i / w) | 0;
    if (x) st.push(i - 1); if (x < w - 1) st.push(i + 1); if (y) st.push(i - w); if (y < h - 1) st.push(i + w);
  }
  let area = 0; const pts = [];
  for (let y = top; y <= boleTop; y++) {
    for (let x = 0; x < w; x++) if (!outside[y * w + x]) area++;
    if (count[y] >= 3) pts.push([first[y], y], [last[y] + 1, y], [first[y], y + 1], [last[y] + 1, y + 1]);
  }
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const chain = (list) => { const c = []; for (const p of list) { while (c.length >= 2 && cross(c[c.length - 2], c[c.length - 1], p) <= 0) c.pop(); c.push(p); } return c.slice(0, -1); };
  const poly = chain(pts).concat(chain(pts.slice().reverse()));
  let hullArea = 0;
  poly.forEach((p, i) => { const q = poly[(i + 1) % poly.length]; hullArea += p[0] * q[1] - q[0] * p[1]; });
  hullArea = Math.abs(hullArea) / 2;
  // (the upper outline over the crown's columns, as height above the bole's top)
  let x0 = w, x1 = -1;
  for (let y = top; y <= boleTop; y++) if (count[y] >= 3) { x0 = Math.min(x0, first[y]); x1 = Math.max(x1, last[y]); }
  const skyline = [];
  for (let x = x0; x <= x1; x++) { let t = -1; for (let y = top; y <= boleTop; y++) if (on(x, y)) { t = y; break; } skyline.push(t < 0 ? 0 : boleTop - t); }
  const win = Math.max(3, Math.round(0.012 * crownW)) | 1, half = win >> 1;
  const sm = skyline.map((_, i) => { let a = 0, n = 0; for (let j = Math.max(0, i - half); j <= Math.min(skyline.length - 1, i + half); j++) { a += skyline[j]; n++; } return a / n; });
  const prom = Math.max(2, 0.01 * crownW);
  let mode = 0, ext = sm[0], lo = sm[0], hi = sm[0], bumps = 0;
  for (const y of sm) {
    if (mode === 0) { lo = Math.min(lo, y); hi = Math.max(hi, y); if (y - lo >= prom) { mode = 1; ext = y; } else if (hi - y >= prom) { mode = -1; ext = y; } }
    else if (mode === 1) { if (y > ext) ext = y; else if (ext - y >= prom) { bumps++; mode = -1; ext = y; } }
    else if (y < ext) ext = y; else if (y - ext >= prom) { mode = 1; ext = y; }
  }
  let trunkH = null;
  // (where the bole ends: the lowest leaf pixel's row where there are leaves, else the crown's bole top. The width is taken at
  // mid-bole; a bole under 2.6 m (scaled by the plant's height in metres) is measured at 1.3 m; under 0.5 m, foliage to the
  // ground, there is no bole to measure)
  let clear = boleTop;
  if (leafUrl) {
    const l = readUrl(leafUrl);
    for (let y = l.height - 1; y >= 0; y--) { let n = 0; for (let x = 0; x < l.width; x++) if (l.data[(y * l.width + x) * 4 + 3] >= 128) n++; if (n >= 3) { clear = y; break; } }
  }
  const pxM = heightM ? H / heightM : 0;
  if (barkUrl && pxM && base - clear >= 0.5 * pxM) {
    const b = readUrl(barkUrl), bon = (x, y) => y >= 0 && y < b.height && b.data[(y * b.width + x) * 4 + 3] >= 128;
    let foot = -1;
    for (let y = b.height - 1; y >= 0 && foot < 0; y--) for (let x = 0; x < b.width; x++) if (bon(x, y)) { foot = y; break; }
    if (foot >= 0) {
      let fx = 0, fn = 0;
      for (let x = 0; x < b.width; x++) if (bon(x, foot)) { fx += x; fn++; }
      fx = Math.round(fx / fn);
      const boleLen = foot - clear, mid = Math.max(top, Math.round(boleLen >= 2.6 * pxM ? foot - boleLen / 2 : foot - 1.3 * pxM)), widths = [];
      for (let y = mid - 2; y <= mid + 2; y++) {
        // (the run of bark that is nearest the foot's centre, a gap of one pixel not breaking it)
        const runs = []; let s0 = -1, prev = -9;
        for (let x = 0; x < b.width; x++) if (bon(x, y)) { if (s0 < 0) s0 = x; else if (x - prev > 2) { runs.push([s0, prev]); s0 = x; } prev = x; }
        if (s0 >= 0) runs.push([s0, prev]);
        let best = 0, bestD = Infinity;
        for (const [a, c] of runs) { const d = fx < a ? a - fx : fx > c ? fx - c : 0; if (d < bestD) { bestD = d; best = c - a + 1; } }
        widths.push(best);
      }
      widths.sort((a, c) => a - c);
      if (widths[2] > 0) trunkH = widths[2] / H;
    }
  }
  const r3 = (x) => Math.round(1000 * x) / 1000;
  return { fill: r3(area / hullArea), bumps, crownWH: r3(crownW / H), trunkH: trunkH == null ? null : r3(trunkH) };
};

// THE FITTED MUSEUM PICTURE: the museum view cut to a square round the plant's own pixels (the whole-plant mask's box; the
// scale marker is moved into it and held inside the picture when the sheet is drawn) plus 6% of the box's longer side on every side; where the square runs past the picture it is
// padded with the picture's own corner colour. Returns the cut's place (in museum pixels) and the marker moved into it.
const fitMuseum = (file, outFile, plantUrl, marker) => {
  const m = readUrl(plantUrl), { width: w, height: h } = m;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (m.data[(y * w + x) * 4 + 3] >= 24) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return null;
  const side = Math.max(32, Math.round(Math.max(x1 - x0 + 1, y1 - y0 + 1) * 1.12));
  const ox = Math.round((x0 + x1 + 1) / 2 - side / 2), oy = Math.round((y0 + y1 + 1) / 2 - side / 2);
  const src = PNG.sync.read(readFileSync(file)), out = new PNG({ width: side, height: side });
  for (let i = 0; i < side * side; i++) out.data.set(src.data.subarray(0, 4), i * 4); // (the corner's colour)
  for (let y = Math.max(0, oy); y < Math.min(h, oy + side); y++) for (let x = Math.max(0, ox); x < Math.min(w, ox + side); x++) out.data.set(src.data.subarray((y * w + x) * 4, (y * w + x) * 4 + 4), ((y - oy) * side + (x - ox)) * 4);
  writeFileSync(outFile, PNG.sync.write(out));
  const mv = marker && { x0: (marker.x0 * w - ox) / side, y0: (marker.y0 * h - oy) / side, x1: (marker.x1 * w - ox) / side, y1: (marker.y1 * h - oy) / side, label: marker.label };
  return { box: [ox, oy, side], marker: mv };
};

// One plant: a page load for each different URL (the plain one also serves every cam view), each view saved as a PNG.
async function shoot(page, plant) {
  const J = plant.kind === 'tree' ? jointOf(plant.kind, plant.id) : null;
  const views = viewsOf(plant.kind).map((v) => (v.mode === 'joint' ? { ...v, J, look: opts.look } : v));
  const loads = new Map([['', []]]);
  for (const v of views) { const q = v.query ?? ''; loads.set(q, [...(loads.get(q) ?? []), v]); }
  for (const [query, wanted] of loads) {
    try {
      await page.goto(`${base}?plant=${plant.id}&shot${query}`, { timeout: 120000 });
      await page.waitForFunction(() => window.__ready === true, null, { timeout: 90000 });
      if (!(await page.evaluate(hook, STAGE_MODULE))) throw new Error('the stage could not be reached (is this a dev server?)');
      for (const v of wanted) {
        try {
          const got = await page.evaluate(draw, v.query === undefined ? v : null);
          const file = join(VIEWS_DIR, `${plant.id}-${v.name}.png`);
          save(file, got.png);
          plant.views[v.name] = relative(OUT, file);
          if (got.note) (plant.meta.notes ??= {})[v.name] = got.note;
          if (v.name === 'museum') {
            const { mask, plantMask, barkMask, ...m } = got.meta;
            Object.assign(plant.meta, m, { image: [got.width, got.height] });
            if ((plant.kind === 'tree' || plant.kind === 'bush') && mask) plant.meta.coverage = coverage(mask);
            // (the leaf mesh's pixels over the whole plant's: a bare winter crown's few clinging leaves or buds are not a crown)
            if (mask && plantMask) { const px = (u) => { const g = readUrl(u); let n = 0; for (let i = 3; i < g.data.length; i += 4) if (g.data[i] >= 128) n++; return n; }; plant.meta.leafShare = Math.round(1000 * px(mask) / Math.max(1, px(plantMask))) / 1000; }
            // (these two are extras: a failure in them must not lose the museum view itself)
            try {
              if (plantMask) {
                const fit = fitMuseum(file, join(VIEWS_DIR, `${plant.id}-museum-fit.png`), plantMask, m.marker);
                if (fit) { plant.meta.fit = { box: fit.box, marker: fit.marker }; plant.views['museum-fit'] = join('views', `${plant.id}-museum-fit.png`); }
                if (plant.kind === 'tree' || plant.kind === 'bush') plant.meta.figures = figuresOf(plantMask, barkMask, mask, m.heightM);
              }
            } catch (err) { console.log(`note ${plant.id}: fit or figures failed: ${String(err.message).split('\n')[0]}`); }
          } else if (got.meta.upright !== undefined) plant.meta.upright = got.meta.upright;
          if (got.meta.scale) plant.meta.scale = got.meta.scale;
        } catch (err) {
          plant.failed.push(v.name);
          console.log(`FAILED ${plant.id} ${v.name}: ${String(err.message).split('\n')[0]}`);
        }
      }
    } catch (err) {
      for (const v of wanted) if (!plant.failed.includes(v.name)) plant.failed.push(v.name);
      console.log(`FAILED ${plant.id} ${wanted.map((v) => v.name).join(', ')}: ${String(err.message).split('\n')[0]}`);
    }
  }
  writeFileSync(join(VIEWS_DIR, `${plant.id}.json`), JSON.stringify(plant.meta));
}
const queue = SHEETS_ONLY ? [] : [...plants];
if (SHEETS_ONLY) for (const p of plants) {
  for (const v of viewsOf(p.kind)) if (existsSync(join(VIEWS_DIR, `${p.id}-${v.name}.png`))) p.views[v.name] = join('views', `${p.id}-${v.name}.png`); else p.failed.push(v.name);
  try { p.meta = JSON.parse(readFileSync(join(VIEWS_DIR, `${p.id}.json`), 'utf8')); } catch { /* an older run: no measurements */ }
  if (existsSync(join(VIEWS_DIR, `${p.id}-museum-fit.png`))) p.views['museum-fit'] = join('views', `${p.id}-museum-fit.png`);
}
let done = 0;
await Promise.all(Array.from({ length: Math.min(JOBS, plants.length) }, async () => {
  // (a browser each: the software renderer draws one browser's pages one after another)
  const browser = await chromium.launch(flags);
  const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: 1, reducedMotion: 'reduce' });
  for (let p; (p = queue.shift());) { await shoot(page, p); if (++done % 10 === 0) console.log(`${done} of ${plants.length} plants drawn`); }
  await browser.close();
}));
await server?.close(); await coreSrv.close();
if (!opts.sheets) process.exit(0);

// ---- the sheets: an HTML page per sheet (real text for the labels), photographed ----
const esc = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const metres = (m) => (m >= 10 ? m.toFixed(0) : m >= 1 ? m.toFixed(1) : `${(m * 100).toFixed(0)} cm`) + (m >= 1 ? ' m' : '');
// The scale marker as an SVG over the picture, which the tile shows letterboxed (object-fit: contain): a line with ticks,
// and its label right beside the bar (the side with less plant behind it).
const markerSvg = (p, file, fitted) => {
  const m = fitted ? p.meta.fit?.marker : p.meta.marker, [w, h] = fitted ? [p.meta.fit.box[2], p.meta.fit.box[2]] : p.meta.image ?? [];
  if (!m || !w || !file) return '';
  const tw = TILE - 2, s = Math.min(tw / w, TILE / h), ox = (tw - w * s) / 2, oy = (TILE - h * s) / 2;
  const X = (u) => +(ox + u * w * s).toFixed(1), Y = (u) => +(oy + u * h * s).toFixed(1);
  // (how much of a label-sized box in the picture is lighter than the picture's own corner: the plant)
  const png = PNG.sync.read(readFileSync(file)), LW = 38, LH = 15;
  const lum = (x, y) => { const i = (Math.min(png.height - 1, Math.max(0, y)) * png.width + Math.min(png.width - 1, Math.max(0, x))) * 4; return png.data[i] + png.data[i + 1] + png.data[i + 2]; };
  const ink = (bx, by) => {
    const sx = png.width / (w * s) , sy = png.height / (h * s), ref = lum(bx < tw / 2 ? 0 : png.width - 1, by < TILE / 2 ? 0 : png.height - 1);
    let n = 0;
    for (let y = by; y < by + LH; y += 2) for (let x = bx; x < bx + LW; x += 2) if (Math.abs(lum(Math.round((x - ox) * sx), Math.round((y - oy) * sy)) - ref) > 60) n++;
    return n;
  };
  // (the line and its ends held inside the picture itself, not only the tile, so neither runs off it or into the letterbox
  // when the marker stands at the edge; the svg clips anything left over)
  const inX = (x) => Math.min(ox + w * s - 6, Math.max(ox + 6, x)), inY = (y) => Math.min(oy + h * s - 3, Math.max(oy + 3, y));
  const y0 = inY(Y(m.y0)), y1 = inY(Y(m.y1)), my = (y0 + y1) / 2;
  // (the bar where the plant leaves room: at its measured place, or else at the picture's left or right edge, whichever
  // column along the bar's length has the least plant behind it, so it never stands over the plant)
  // (plant: a pixel unlike the picture's own edge on the same row, the backdrop and floor there)
  const col = (x) => { let n = 0; const sx = png.width / (w * s), sy = png.height / (h * s); for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y += 2) { const py = Math.round((y - oy) * sy), ref = lum(x < tw / 2 ? 0 : png.width - 1, py); for (let d = -4; d <= 4; d += 2) if (Math.abs(lum(Math.round((x + d - ox) * sx), py) - ref) > 45) n++; } return n; };
  const mx = [inX(X(m.x0)), ox + 8, ox + w * s - 8].map((x) => ({ x, n: col(x) })).reduce((a, c) => (c.n < a.n - 2 ? c : a)).x;
  // (the label sits right beside the bar's middle, on whichever side has the less plant behind it; no leader)
  const ly = Math.min(oy + h * s - LH - 2, Math.max(oy + 2, my - LH / 2));
  const sides = [{ x: mx + 7, a: 'start' }, { x: mx - 7 - LW, a: 'end' }].map((c) => ({ ...c, n: ink(c.x, ly) + (c.x < ox + 2 || c.x + LW > ox + w * s - 2 ? 1e6 : 0) }));
  let c = sides.reduce((a, b) => (b.n < a.n ? b : a)), lyy = ly;
  // (both sides over the plant: the label above the bar's top, or below its foot, flush with the bar)
  if (c.n > 0) {
    const top = Math.min(y0, y1) - LH - 3, foot = Math.max(y0, y1) + 3, right = mx > ox + w * s / 2;
    lyy = top >= oy + 2 ? top : Math.min(oy + h * s - LH, foot);
    c = right ? { x: mx + 4 - LW, a: 'end' } : { x: mx - 4, a: 'start' };
  }
  const tx = c.a === 'start' ? c.x : c.x + LW;
  return `<svg width="${tw}" height="${TILE}" viewBox="0 0 ${tw} ${TILE}" overflow="hidden"><g stroke="#ffe9a8" stroke-width="1.5" fill="none"><path d="M${mx} ${y0}V${y1}M${mx - 4} ${y0}h8M${mx - 4} ${y1}h8"/></g>`
    + `<text x="${tx}" y="${lyy + 11.5}" text-anchor="${c.a}" fill="#ffe9a8" stroke="#000" stroke-width="2.5" paint-order="stroke" font-size="11">${m.label}</text></svg>`;
};
const tile = (label, file, missing, overlay = '') => `<figure><figcaption>${esc(label)}</figcaption>${file ? `<div class="box"><img src="${pathToFileURL(file).href}">${overlay}</div>` : `<div class="none">${esc(missing)}</div>`}</figure>`;
const browser = await chromium.launch();
const index = { made: 'scripts/joint-shots.mjs', out: relative(ROOT, OUT), commit: STATE.commit, dirty: STATE.dirty, kinds: {} };
for (const kind of kinds) {
  const mine = plants.filter((p) => p.kind === kind), names = viewsOf(kind).map((v) => v.name), sheets = [];
  if (!mine.length) continue;
  for (let n = 0; n * ROWS < mine.length; n++) {
    // (a second reference, reference/<id>-2.jpg, gets a tile of its own beside the first; a sheet has the column when any of its plants has one)
    const second = (p) => { const f = join(REFS, `${p.id}-2.jpg`); return existsSync(f) ? f : null; };
    const hasSecond = mine.slice(n * ROWS, (n + 1) * ROWS).some(second);
    const rows = mine.slice(n * ROWS, (n + 1) * ROWS).map((p) => {
      const ref = join(REFS, `${p.id}.jpg`);
      p.reference = existsSync(ref) ? relative(ROOT, ref) : null; p.reference2 = second(p) ? relative(ROOT, second(p)) : null;
      const facts = p.meta.heightM ? metres(p.meta.heightM) : '';
      // (leafless: no leaf mesh, or leaves under a twentieth of the plant's triangles, a winter crown's few clinging ones:
      // fill and cover then say n/a. By triangles, not pixels: a joshua tree's or lavender's thin leaves cover few pixels)
      const f = p.meta.figures, leafless = (!!p.meta.names && !p.meta.names.includes('leaves')) || (p.meta.leafTriShare ?? p.meta.leafShare ?? 1) < 0.05;
      // (the model's own figures, under the row: never on the reference tile, where they would read as the photo's)
      const figs = f ? `<div class="figs">model: ${p.id}: fill ${leafless ? 'n/a (leafless)' : f.fill.toFixed(2)} · bumps ${f.bumps} · crown/height ${f.crownWH.toFixed(2)}${p.kind === 'tree' ? ` · trunk/height ${f.trunkH == null ? 'n/a' : f.trunkH.toFixed(3)}` : ''}${leafless ? ' · cover n/a (leafless)' : p.meta.coverage != null ? ` · cover ${Math.round(p.meta.coverage * 100)}% (model's leaf pixels over its hull)` : ''}</div>` : '';
      return `<div class="row">${tile(`${p.id} · reference${facts ? ` · ${facts}` : ''}`, p.reference && ref, 'no reference')}${hasSecond ? tile(`${p.id} · reference 2`, second(p), 'no second reference') : ''}${names.map((v) => {
        const note = p.meta.notes?.[v];
        if (v === 'museum') {
          // (the fitted picture where the run made one, with the marker moved into it; the uncut one otherwise)
          const fit = p.views['museum-fit'] && p.meta.fit?.marker !== undefined ? join(OUT, p.views['museum-fit']) : null, file = fit ?? (p.views[v] && join(OUT, p.views[v]));
          return tile(`${p.id} · museum${fit ? ' (cropped)' : ''}`, file, 'failed', file ? markerSvg(p, file, !!fit) : '');
        }
        if (v === 'scale') return tile(`${p.id} · scale${p.meta.scale ? ` (1 px = ${(p.meta.scale.span * 100 / (TILE - 2)).toFixed(1)} cm)` : ''}`, p.views[v] && join(OUT, p.views[v]), 'failed');
        return tile(`${p.id} · ${v}${note ? ` (${note})` : ''}`, p.views[v] && join(OUT, p.views[v]), 'failed');
      }).join('')}</div>${figs}`;
    }).join('\n');
    const css = `body{margin:0;background:#0c0c0c;font:13px/20px system-ui,sans-serif;color:#eee}.row{display:flex}figure{margin:0;width:${TILE}px;border:1px solid #333;box-sizing:border-box}`
      + `figcaption{padding:0 6px;background:#222;white-space:nowrap;overflow:hidden}.box{position:relative;height:${TILE}px}img,.none{display:block;width:100%;height:${TILE}px;object-fit:contain;background:#161616}svg{position:absolute;left:0;top:0}`
      + `.figs{padding:0 6px;background:#1b1b1b;font-size:12px;line-height:18px;color:#cfc6a0;border-bottom:1px solid #333}header{padding:2px 8px;background:#222;font-size:11px;line-height:16px;color:#aaa}`
      + `.none{background:#555;text-align:center;line-height:${TILE}px}footer{padding:2px 8px;background:#222;font-size:12px;color:#aaa}footer b{color:#ff6b5a}`;
    const footer = `<footer>${kind} ${n + 1}/${Math.ceil(mine.length / ROWS)} · commit ${esc(STATE.commit.slice(0, 8))}${STATE.dirty ? ' <b>DIRTY</b>' : ''} · ${STATE.date.slice(0, 16).replace('T', ' ')}</footer>`;
    const html = join(OUT, `review-${kind}-${n + 1}.html`), png = html.replace(/html$/, 'png');
    const spans = [...new Set(viewsOf(kind).filter((v) => v.span).map((v) => v.span))];
    const header = `<header>museum tiles are cropped to the plant; ${spans.length ? `the scale column is 1 px = ${(spans[0] * 100 / (TILE - 2)).toFixed(1)} cm for every ${kind} (a ${spans[0]} m frame, ruler = the plant's own height, figure 1.8 m); ` : ''}figures (trees, bushes): fill = silhouette ÷ hull, bumps = skyline lobes across the crown, crown/height, trunk at mid-bole ÷ height (trees only), cover = the model's leaf pixels over its hull; all figures are the model's, not the photo's</header>`;
    writeFileSync(html, `<!doctype html><meta charset="utf-8"><style>${css}</style>\n${header}\n${rows}\n${footer}`);
    const page = await browser.newPage({ viewport: { width: TILE * (names.length + 1 + (hasSecond ? 1 : 0)), height: 100 }, deviceScaleFactor: 1 });
    await page.goto(pathToFileURL(html).href);
    await page.screenshot({ path: png, fullPage: true });
    await page.close();
    rmSync(html);
    sheets.push(relative(OUT, png));
  }
  index.kinds[kind] = { views: names, sheets, plants: mine.map(({ id, reference, reference2, views, failed, meta }) => ({ id, reference, ...(reference2 ? { reference2 } : {}), views, failed, heightM: meta.heightM ?? null, coverage: meta.coverage ?? null, figures: meta.figures ?? null, scale: meta.scale ?? null, notes: meta.notes ?? null })) };
  console.log(`${kind}: ${mine.length} plants, views ${names.join(', ')} -> ${sheets.join(', ')}`);
}
await browser.close();
STATE.ids = plants.map((p) => p.id);
writeFileSync(join(OUT, 'index.json'), JSON.stringify(index, null, 1));
writeFileSync(join(OUT, 'STATE.json'), JSON.stringify(STATE, null, 1));
const failed = plants.filter((p) => p.failed.length);
console.log(failed.length ? `views failed for: ${failed.map((p) => `${p.id} (${p.failed.join(', ')})`).join('; ')}` : `all views drawn for ${plants.length} plants`);
