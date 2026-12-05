// The game tier's page (game.html, T-938), kept apart from the studio's own page so nothing there changes.
//   /game.html?plant=golden-aspen         the detailed tree, the game tier's near form and its far form side by side
//                                          on the stage at true relative size, each captioned with its triangles and
//                                          draw calls, all in the same wind (drag to turn, scroll to come closer)
//   &solo=detailed|near|far|near-low|far-low &turn=<deg> &measure               one of them alone on the stage (&zoom=<n>, &frame=fill|eye|close, &still)
//   /game.html?sil=near|far|detailed&dist=60   one tree from `dist` metres on a flat background, its silhouette
//                                          measured (window.__sil: bounding box, covered pixels, mean colour)
//   /game.html?bench[=game|detailed]&n=3000   a field of n trees on a 300 m square timed frame by frame (window.__bench)
//          &view=top                       the field from above, for a picture
//          &mix=a,b,c                      (T-940) a mixed field of these species, near within 60 m (bushes 30 m)
//   /game.html?plant=<id>                  (T-940) any tree or bush: detailed, near and far ('high'); golden-aspen also
//                                          shows the 'low' pair. A select and prev / next step through them all.
//   /game.html?sil=all&fit=270&plant=<id>  (T-940) detailed, near and far each alone, the camera set so the plant is
//                                          about 270 px tall; window.__sil an array; &row then shows them side by side
//   (T-942) near and far wear pictures baked from the detailed plant (bakeGamePlant) wherever a renderer is at hand;
//          &painted shows the painted pictures of T-941 instead; &pics=<n>, &farpics=<n>, &cross=thick the bake's
//          picture counts and crossing; the bake's time and texture memory in the caption and window.__bake
//   (T-943) &levels=3 with &mix: three levels, the detailed plant (detail 1, its bark's relief faded by distance: &bark=
//          fade|full|none, &fade=<near>,<far> metres) inside &d0=<m> (15), game near to 60 m (bushes 30 m), game far
//          beyond, chosen per instance every frame from the camera; a hard swap. &at=<x>,<z> &look=<x>,<y>,<z> place the
//          camera; &path=<m/s> walks it forward; &nopacks leaves the bark packs off. Counts a level in the box and __bench
//   /game.html?trunk=<id>&dist=2&bark=full|fade|none   (T-943) one detailed tree's trunk from dist metres, in the plain
//          set-up; &row=2,4,8 the same tree at each of these distances, receding; &bench timed as the field is
//   /game.html?leafsheet&plant=<id>        (T-947) detailed | leaf form at 20k | 15k | 12k | baked near, each alone at
//          15, 30 and 60 m (&dists=), eye height, 60 degree vertical field of view, 700 px tall panels (&pw= wide): the
//          sheet as window.__sheet (a PNG data URL), and per form and distance window.__sil's cover, mean colour, hue,
//          saturation and leaf overdraw (leaf and petal fragments a covered pixel, drawn additively with no depth
//          test), and each form's texture memory. &lbark=picture: the leaf forms' bark as the game tier's picture.
//   /game.html?nearsheet&plant=<id>        (T-951) the final levels as leafsheet draws them: &cols=detailed,near,far
//          (default) and near forms near:<budget>:<baked|detailed|picture>[:lite|detailed]; window.__sil adds the
//          trunk's mean colour, luminance spread and fine contrast per form and distance; &backlit as leafsheet
//   (T-954) &farb=<n> the far form's triangle count (farBudget), &farbark=picture its old bark; nearsheet's cols take
//          farx:budget=<n>,pics=<n>,size=<n>,bark=baked|picture,probe=nobark|noleaf|nomip|nonormal|unlit ('|' between
//          columns) and &dists= takes 'close' (the plant about as tall as the panel)
//   (T-1149) &snow=<0..1> the recipe's snow set to this; &leafpack[=<name>] the recipe's scanned leaf pack (or the one
//          named) worn by the detailed plant and by every form baked from it, so the lite leaves wear its tint
//   &nearsp=a,b,... with &mix (T-947): every near-level instance drawn as one of these species (instance k's species
//          index modulo their count), in the near form a variant's near=cards|12000|15000|20000 names (cards default)
// The game entries are loaded with import() only here.
import * as THREE from 'three';
import { grow, normalise, createRandom, type Recipe, type PlantGeometry } from '@foliage/core';
import { loadGame, tris, calls, timeStates } from './game-load';
import { leafVariant, type VariantSet } from './leaf-cost';
import { addWind, windSettingsOf, createStage, createPlant, loadBarkPack, loadLeafPack, type Plant, type BarkRelief, type BarkTextures } from '@foliage/three';

const params = new URLSearchParams(location.search);
const id = params.get('plant') ?? params.get('trunk') ?? 'golden-aspen';
const files = import.meta.glob('../../../plants/*/*/recipe.json', { query: '?raw', import: 'default' }) as Record<string, () => Promise<string>>;
const W = window as unknown as Record<string, unknown>;
const gpuOn = params.has('gpu');
/** The stage on WebGPU (T-1117a): the port's stage, then the game tier's hooks (tsl/game.ts); null where WebGPU is
 * missing. Loaded only under &gpu. */
async function stageGPU(el: HTMLElement, opts: Parameters<typeof createStage>[1]) {
  const stage = await (await import('@foliage/three/gpu')).createStageGPU(el, opts);
  if (stage) (await import('@foliage/three/gpu')).registerGameGPU();
  return stage;
}

async function load() {
  const key = Object.keys(files).find((k) => k.endsWith(`/${id}/recipe.json`));
  if (!key) throw new Error(`no plant ${id}`);
  const recipe = normalise(JSON.parse(await files[key]()) as Recipe);
  // (&snow, T-1149: the same plant with and without snow, for comparing the two renderers' lite leaves under it)
  if (params.has('snow')) recipe.snow = Math.min(1, Math.max(0, Number(params.get('snow')) || 0));
  return { recipe, ...(await loadGame()) };
}
type Loaded = Awaited<ReturnType<typeof load>>;

/** The five trees, all from one detailed grow: detailed (detail 1), the game tier's 'high' near and far (T-939) and
 * its 'low' near and far (T-938), kept for comparison. */
/** The bake's settings from the page's address (T-942). */
// (T-948: the game page's bakes keep the cards near unless &nearform=leaf)
const bakeOpts = () => ({ near: (params.get('nearform') === 'leaf' ? 'leaf' : 'cards') as 'leaf' | 'cards', pictures: Number(params.get('pics') ?? 64), farPictures: Number(params.get('farpics') ?? 16), cross: (params.get('cross') ?? 'none') as 'none' | 'thick', ...(params.has('vpx') ? { viewPx: params.get('vpx')!.split(',').map(Number) as [number, number] } : {}), ...(params.has('cone') ? { cone: Number(params.get('cone')) } : {}), ...(Number(params.get('farb')) ? { farBudget: Number(params.get('farb')) } : {}), ...(params.get('farbark') === 'picture' ? { farBark: 'picture' as const } : {}), ...(params.get('farform') === 'leaf' || params.get('farform') === 'cards' ? { far: params.get('farform') as 'leaf' | 'cards' } : {}), ...(params.has('tilt') ? { tilt: params.get('tilt')!.split(',').map(Number) as [number, number] } : {}) });
async function trees(l: Loaded, low = true, renderer?: THREE.WebGLRenderer) {
  const full = grow({ ...l.recipe, detail: 1 });
  // (&pack, T-1117a: the recipe's scanned bark pack on the detailed plant and in the bakes, as world.html wears it)
  const bark = params.has('pack') ? await packOf(l.recipe) : null;
  // (&leafpack, T-1149: the scanned leaf pack on the detailed plant and so in the forms baked from it)
  const lp = params.get('leafpack') || l.recipe.foliage?.leafPack;
  const leaf = params.has('leafpack') && lp ? await loadLeafPack(`${import.meta.env.BASE_URL}leaf`, lp).catch(() => null) : null;
  const plantOpts = bark || leaf ? { ...(bark ? { bark } : {}), ...(leaf ? { leaf } : {}) } : undefined;
  const detailed = createPlant(full, l.recipe, plantOpts);
  const game = (level: 'near' | 'far', quality: 'low' | 'high') => l.createGamePlant(l.growGame(l.recipe, { level, quality, from: full }), l.recipe);
  // (T-942: baked from the detailed plant unless &painted)
  const baked = renderer && !params.has('painted') ? await l.bakeGamePlant(renderer, l.recipe, { from: full, ...(plantOpts ? { plant: plantOpts } : {}), ...bakeOpts() }) : null;
  if (baked) W.__bake = { ms: Math.round(baked.ms), textureMB: +(baked.textureBytes / 1048576).toFixed(2), pictures: [baked.atlases.near?.grid, baked.atlases.far?.grid] };
  const high = { full, detailed, near: (baked?.near as ReturnType<typeof game> | undefined) ?? game('near', 'high'), far: baked?.far ?? game('far', 'high'), baked };
  return low ? { ...high, 'near-low': game('near', 'low'), 'far-low': game('far', 'low') } : high as typeof high & { 'near-low'?: THREE.Group; 'far-low'?: THREE.Group };
}
/** Every tree and bush id, for the select and prev / next (T-940). */
const allIds = Object.keys(files).filter((k) => /\/plants\/(tree|bush)\//.test(k)).map((k) => k.split('/').slice(-2)[0]).sort();
function picker() {
  const box = document.createElement('div');
  box.style.cssText = 'position:absolute;right:12px;top:10px;display:flex;gap:6px';
  const sel = document.createElement('select'), at = Math.max(0, allIds.indexOf(id));
  for (const k of allIds) sel.add(new Option(k, k, false, k === id));
  const go = (k: string) => { params.set('plant', k); location.search = params.toString(); };
  sel.onchange = () => go(sel.value);
  const btn = (t: string, d: number) => { const b = document.createElement('button'); b.textContent = t; b.onclick = () => go(allIds[(at + d + allIds.length) % allIds.length]); return b; };
  box.append(btn('prev', -1), sel, btn('next', 1));
  document.body.appendChild(box);
}
type Which = 'detailed' | 'near' | 'far' | 'near-low' | 'far-low';

async function compare() {
  const l = await load();
  const five = id === 'golden-aspen' && !params.has('three');
  const el = document.getElementById('stage')!;
  if (!params.has('nopick')) picker();
  // (&cost, T-1117a: the GPU time of each form alone, timed on the page's own stage under either renderer; it draws
  // on demand only, so the stage's own frames do not fall between the timed ones)
  const cost = params.has('cost');
  const opts = { wind: Number(params.get('wind') ?? 0.35), still: params.has('still') || cost, zoom: Number(params.get('zoom') ?? 1), framing: (params.get('frame') as 'fill' | 'eye' | 'close' | null) ?? undefined };
  // (&gpu, T-1117a: the stage drawn by three.js's WebGPURenderer, the game tier's TSL materials and bakes with it)
  const stage = gpuOn ? await stageGPU(el, opts) : createStage(el, opts);
  W.__gpu = !!stage?.gpu;
  // (T-1130: the stage, for the port's probes)
  W.__stage = stage;
  if (!stage) { el.textContent = `${gpuOn ? 'WebGPU' : 'WebGL'} is not available.`; W.__ready = true; return; }
  // (T-1130: no turning on its own while the trees are grown and baked. The stage starts turning at once, and the bakes
  // take a different number of frames on each renderer (under WebGPU they are awaited), so a ?shot picture stood at a
  // different angle on WebGL and WebGPU (about 5.6 degrees for the oak); a ?shot never turns, a single tree turns once
  // it is shown)
  stage.setIdleTurn(false);
  const tb = performance.now(), t5 = await trees(l, five, stage.renderer), full = t5.full, setupMs = performance.now() - tb;
  const solo = params.get('solo');
  const all = [['detailed', 'Detailed', 'detail 1'], ['near', 'Game near (high)', 'within 60 m'], ['far', 'Game far (high)', 'beyond 60 m'], ['near-low', 'Game near (low, T-938)', 'within 60 m'], ['far-low', 'Game far (low, T-938)', 'beyond 60 m']]
    .map(([k, name, note]) => [name, note, t5[k as Which]]) as [string, string, Plant | THREE.Group][];
  const keys: Which[] = ['detailed', 'near', 'far', 'near-low', 'far-low'];
  const shown = (solo ? all.filter((_, i) => keys[i] === solo) : all).filter(([, , o]) => o);
  // (&cost with &farform=leaf: the leaf far form too, the tree's own leaves thinned, the far level Export GLB writes)
  const farLeaf = (t5.baked as { farLeaf?: THREE.Group } | null)?.farLeaf;
  if (cost && farLeaf) shown.push(['Game far (leaf)', 'beyond 60 m', farLeaf as unknown as Plant]);
  if (!five) shown.forEach((x) => { x[0] = `${id}: ${x[0]}`; });
  // (&turn=<degrees>: each tree turned about its own axis, as if the eye had gone round it)
  for (const [, , o] of shown) o.rotation.y = Number(params.get('turn') ?? 0) * Math.PI / 180;
  const group = new THREE.Group(), gap = (full.bounds.max[0] - full.bounds.min[0]) * 1.45;
  // (&cost: every form at the middle, one shown at a time, so each fills the same part of the picture)
  shown.forEach(([, , o], i) => { o.position.x = cost ? 0 : (i - (shown.length - 1) / 2) * gap; group.add(o); });
  stage.setSpecimen(group);
  if (shown.length === 1 && !params.has('shot')) stage.setIdleTurn(true);
  const caps = shown.map(([name, note, o]) => {
    const d = document.createElement('div');
    d.className = 'cap';
    const bk = t5.baked && (o === t5.near || o === t5.far) ? `<br>baked in ${Math.round(t5.baked.ms)} ms, ${(t5.baked.textureBytes / 1048576).toFixed(1)} MB of textures` : o === t5.near || o === t5.far ? '<br>painted pictures' : '';
    d.innerHTML = `<b>${name}</b>${tris(o).toLocaleString('en')} triangles, ${calls(o)} draw calls<br>${note}${bk}`;
    el.appendChild(d);
    return d;
  });
  const v = new THREE.Vector3();
  stage.onFrame((_dt, t) => {
    for (const [, , o] of shown) (o as Plant).update(t, stage.wind);
    shown.forEach(([, , o], i) => {
      o.getWorldPosition(v).project(stage.camera);
      caps[i].style.left = `${(v.x * 0.5 + 0.5) * el.clientWidth}px`;
      caps[i].style.top = `${(-v.y * 0.5 + 0.5) * el.clientHeight + 14}px`;
    });
  });
  // (&measure, with &solo and &still: the tree's covered pixels and mean colour on the stage, from a frame with it and
  // one without)
  if (params.has('measure') && !gpuOn) {
    const gl = stage.renderer.getContext(), w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const read = () => { stage.render(); const px = new Uint8Array(w * h * 4); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px); return px; };
    // (T-940: without &solo, each shown tree measured alone in turn, from a frame without any)
    const one = (o: THREE.Object3D | null) => {
      shown.forEach(([, , x]) => { x.visible = !o || x === o; });
      group.visible = false; const a = read(); group.visible = true; const b = read();
      let n = 0, r = 0, g = 0, bl = 0, hs = 0, hc = 0, ss = 0;
      for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 24) {
        n++; r += b[i]; g += b[i + 1]; bl += b[i + 2];
        // (T-941: hue and saturation, as in silhouettes())
        const mx = Math.max(b[i], b[i + 1], b[i + 2]), mn = Math.min(b[i], b[i + 1], b[i + 2]), sat = mx ? (mx - mn) / mx : 0;
        if (mx > mn) { const hh = mx === b[i] ? ((b[i + 1] - b[i + 2]) / (mx - mn)) % 6 : mx === b[i + 1] ? (b[i + 2] - b[i]) / (mx - mn) + 2 : (b[i] - b[i + 1]) / (mx - mn) + 4; hs += Math.sin(hh * Math.PI / 3) * sat; hc += Math.cos(hh * Math.PI / 3) * sat; }
        ss += sat;
      }
      return { covered: n, mean: [r / n, g / n, bl / n].map((c) => Math.round(c * 10) / 10), hue: Math.round(((Math.atan2(hs, hc) * 180 / Math.PI) + 360) % 360), sat: Math.round(ss / n * 1000) / 1000, triangles: tris(o ?? group) };
    };
    W.__sil = solo ? { which: solo, ...one(null) } : { forms: shown.map(([name, , o]) => ({ which: name, ...one(o) })) };
    shown.forEach(([, , x]) => { x.visible = true; });
  }
  // (&dump, T-1117a: the bake's pictures as PNG data URLs in window.__dump (rows as stored, bottom first), so the two
  // renderers' bakes can be set side by side pixel for pixel)
  if (params.has('dump') && t5.baked) {
    const png = (data: ArrayLike<number>, size: number) => {
      const c = document.createElement('canvas'); c.width = c.height = size;
      const px = new Uint8ClampedArray(size * size * 4);
      // (float pictures, if any, taken as 0..1)
      const f = !(data instanceof Uint8Array || data instanceof Uint8ClampedArray);
      for (let i = 0; i < px.length; i++) px[i] = f ? Math.round(Math.min(1, Math.max(0, data[i])) * 255) : data[i];
      c.getContext('2d')!.putImageData(new ImageData(px, size, size), 0, 0);
      return c.toDataURL('image/png');
    };
    const a = t5.baked.atlases as Record<string, { size: number; colour: Uint8Array | THREE.DataTexture; normal?: Uint8Array; surface?: THREE.DataTexture } | undefined>, out: Record<string, string> = {};
    for (const k of ['near', 'far', 'nearBark', 'farBark', 'farLeafBark']) {
      const x = a[k];
      if (!x) continue;
      const col = (x.colour as THREE.DataTexture).isDataTexture ? (x.colour as THREE.DataTexture).image.data as Uint8Array : x.colour as Uint8Array;
      out[`${k}-colour`] = png(col, x.size);
      if (x.normal) out[`${k}-normal`] = png(x.normal, x.size);
      if (x.surface) out[`${k}-surface`] = png(x.surface.image.data as Uint8Array, x.size);
    }
    W.__dump = out;
  }
  if (cost) {
    // (states: nothing on the stage, then each form alone; the net cost of a form is its time less the empty frame's)
    caps.forEach((c) => { c.style.display = 'none'; });
    const names = ['empty', ...shown.map(([n]) => n)];
    const apply = (n: string) => { group.visible = n !== 'empty'; shown.forEach(([name, , x]) => { x.visible = name === n; }); };
    const r = await timeStates(stage.renderer, names, apply, () => stage.render(), Number(params.get('frames') ?? 40), Number(params.get('reps') ?? 5));
    const e = r.states.empty.gpu?.median ?? 0;
    const c = stage.renderer.domElement;
    W.__cost = {
      id, gpu: !!stage.gpu, size: [c.width, c.height], setupMs: Math.round(setupMs), bake: W.__bake ?? null, ...r,
      forms: shown.map(([n, , o]) => ({ form: n, triangles: tris(o), calls: calls(o), netGpu: r.states[n].gpu ? +(r.states[n].gpu!.median - e).toFixed(3) : null })),
    };
    apply(shown[0][0]); stage.render();
  }
  W.__ready = true;
}

/** A plain renderer at 1024 × 768 (pixel ratio `pr`) with a sky-coloured background, one sun with a shadow map, a
 * hemisphere light and (`fog`) distance fog: the set-up the silhouettes and the bench are drawn in. */
function plain(pr: number, fog: boolean, W0 = 1024, H0 = 768) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(pr);
  renderer.setSize(W0, H0);
  renderer.shadowMap.enabled = !params.has('noshadow');
  renderer.shadowMap.type = THREE.PCFShadowMap;
  document.getElementById('stage')!.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x9fb6cc);
  if (fog) scene.fog = new THREE.Fog(0x9fb6cc, 60, 320);
  scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x5a5040, 1.3));
  const sun = new THREE.DirectionalLight(0xfff0d8, 2.4);
  sun.position.set(-40, 60, -30);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.04;
  scene.add(sun, sun.target);
  const camera = new THREE.PerspectiveCamera(50, W0 / H0, 0.2, 600);
  const gl = renderer.getContext();
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const gpu = dbg ? `${gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL)} | ${gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)}` : String(gl.getParameter(gl.RENDERER));
  return { renderer, scene, sun, camera, gl, gpu };
}

/** One tree from `dist` metres, level, against the flat background: its silhouette's box, cover and mean colour. */
async function silhouette() {
  const l = await load(), which = (params.get('sil') ?? 'near') as Which, dist = Number(params.get('dist') ?? 60);
  if (params.get('sil') === 'all') return silhouettes(l, dist);
  const p = plain(1, false);
  const t5 = await trees(l, true, p.renderer), full = t5.full, tree = t5[which] ?? t5.near;
  p.scene.add(tree);
  const H = full.bounds.max[1];
  // (the sun high behind the viewer's left shoulder, so the measured colour is the lit crown's)
  p.sun.position.set(-30, 60, 45);
  p.camera.position.set(0, 1.7, dist);
  // (&look=<metres>: the height looked at, for a close look at the trunk)
  p.camera.lookAt(0, Number(params.get('look') ?? H * 0.5), 0);
  p.sun.shadow.camera.left = p.sun.shadow.camera.bottom = -H; p.sun.shadow.camera.right = p.sun.shadow.camera.top = H;
  p.sun.shadow.camera.updateProjectionMatrix();
  (tree as Plant).update(2, 0.35);
  p.renderer.render(p.scene, p.camera);
  const w = p.gl.drawingBufferWidth, h = p.gl.drawingBufferHeight, px = new Uint8Array(w * h * 4);
  p.gl.readPixels(0, 0, w, h, p.gl.RGBA, p.gl.UNSIGNED_BYTE, px);
  const bg = [px[0], px[1], px[2]];
  let n = 0, r = 0, g = 0, b = 0, x0 = w, x1 = -1, y0 = h, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4;
    if (Math.abs(px[o] - bg[0]) + Math.abs(px[o + 1] - bg[1]) + Math.abs(px[o + 2] - bg[2]) < 6) continue;
    n++; r += px[o]; g += px[o + 1]; b += px[o + 2];
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  W.__sil = { which, dist, covered: n, box: [x0, y0, x1, y1], width: x1 - x0 + 1, height: y1 - y0 + 1, mean: [r / n, g / n, b / n].map((c) => Math.round(c * 10) / 10), triangles: tris(tree), gpu: p.gpu };
  W.__ready = true;
}

/** T-940: detailed, near and far each alone in the plain scene, from where the plant is about `fit` px tall (or wide
 * enough, for a lying tree), level at most 1.7 m up; each one's box, covered pixels and mean colour into __sil. */
async function silhouettes(l: Loaded, _dist: number) {
  const p = plain(1, false);
  const t = await trees(l, false, p.renderer), full = t.full, B = full.bounds, fit = Number(params.get('fit') ?? 270);
  const H = B.max[1] - B.min[1], Wd = Math.max(B.max[0] - B.min[0], B.max[2] - B.min[2]), size = Math.max(H, Wd * 0.55);
  const dist = size * 768 / (fit * 2 * Math.tan(25 * Math.PI / 180));
  p.camera.near = Math.max(0.01, dist * 0.05); p.camera.far = dist * 20; p.camera.updateProjectionMatrix();
  p.sun.position.set(-30, 60, 45).normalize().multiplyScalar(Math.max(60, dist * 2));
  const eye = Math.min(1.7, B.min[1] + H * 0.5);
  p.camera.position.set(0, eye, dist + (B.max[2] + B.min[2]) / 2);
  p.camera.lookAt((B.max[0] + B.min[0]) / 2, B.min[1] + H * 0.5, (B.max[2] + B.min[2]) / 2);
  const R = Math.max(H, Wd);
  p.sun.shadow.camera.left = p.sun.shadow.camera.bottom = -R; p.sun.shadow.camera.right = p.sun.shadow.camera.top = R;
  p.sun.shadow.camera.far = Math.max(200, dist * 4); p.sun.shadow.camera.updateProjectionMatrix();
  const out: unknown[] = [];
  const w = p.gl.drawingBufferWidth, h = p.gl.drawingBufferHeight;
  // (T-941: besides cover, box and mean colour, each form's mean hue and saturation (HSV, the hue a mean of angles
  // weighted by saturation), its flower cover (the share of its pixels that change when its flowers are taken away:
  // the detailed petals part, the game's cell-3 cards) and its trunk's mean colour (leaves and flowers taken away))
  const shot = () => { p.renderer.render(p.scene, p.camera); const px = new Uint8Array(w * h * 4); p.gl.readPixels(0, 0, w, h, p.gl.RGBA, p.gl.UNSIGNED_BYTE, px); return px; };
  const bgOf = (px: Uint8Array) => [px[0], px[1], px[2]];
  const isBg = (px: Uint8Array, o: number, bg: number[]) => Math.abs(px[o] - bg[0]) + Math.abs(px[o + 1] - bg[1]) + Math.abs(px[o + 2] - bg[2]) < 6;
  const parts = (o: THREE.Object3D) => (o as unknown as { parts: Record<string, THREE.Mesh | undefined> }).parts;
  // (T-942: flower cover by colour, the same test on all three forms: a plant pixel is petal-coloured when it lies
  // nearer the detailed plant's mean flower colour than its mean leaf colour (each from the detailed frame, flowers
  // told apart by taking them away); baked cards carry flowers inside their pictures, which cannot be taken away)
  let petalMean: number[] | null = null, leafMean: number[] | null = null;
  const chroma = (r: number, g: number, b: number) => { const L = r + g + b + 1; return [r / L, g / L, (r + g + b) / 765 * 0.35]; };
  for (const which of ['detailed', 'near', 'far'] as const) {
    const tree = t[which], pt = parts(tree);
    p.scene.add(tree);
    (tree as Plant).update(2, 0.35);
    const px = shot(), bg = bgOf(px);
    let n = 0, r = 0, g = 0, b = 0, x0 = w, x1 = -1, y0 = h, y1 = -1, hs = 0, hc = 0, ss = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      if (isBg(px, o, bg)) continue;
      n++; r += px[o]; g += px[o + 1]; b += px[o + 2];
      const mx = Math.max(px[o], px[o + 1], px[o + 2]), mn = Math.min(px[o], px[o + 1], px[o + 2]), sat = mx ? (mx - mn) / mx : 0;
      if (mx > mn) { const hh = mx === px[o] ? ((px[o + 1] - px[o + 2]) / (mx - mn)) % 6 : mx === px[o + 1] ? (px[o + 2] - px[o]) / (mx - mn) + 2 : (px[o] - px[o + 1]) / (mx - mn) + 4; hs += Math.sin(hh * Math.PI / 3) * sat; hc += Math.cos(hh * Math.PI / 3) * sat; }
      ss += sat;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    // (flowers away)
    let flower = 0;
    const leafMesh = pt.leaves, petalMesh = pt.petals;
    let restore: (() => void) | null = null;
    if (which === 'detailed' && petalMesh) { petalMesh.visible = false; restore = () => { petalMesh.visible = true; }; }
    else if (which !== 'detailed' && leafMesh) {
      const geo = leafMesh.geometry, idx = geo.index!, uv = geo.getAttribute('uv');
      const keep: number[] = [];
      for (let i = 0; i < idx.count; i += 3) { const a = idx.getX(i); if (!(uv.getX(a) >= 0.5 && uv.getY(a) >= 0.5 && uv.getX(idx.getX(i + 1)) >= 0.5 && uv.getY(idx.getX(i + 2)) >= 0.5)) keep.push(idx.getX(i), idx.getX(i + 1), idx.getX(i + 2)); }
      if (keep.length < idx.count && ((tree.userData.look as { flowerCards?: number } | undefined)?.flowerCards ?? 0) > 0) { geo.setIndex(keep); restore = () => geo.setIndex(idx); }
    }
    if (restore) {
      const q = shot(), pm = [0, 0, 0, 0], lm = [0, 0, 0, 0];
      for (let i = 0; i < q.length; i += 4) {
        if (isBg(px, i, bg)) continue;
        const on = Math.abs(q[i] - px[i]) + Math.abs(q[i + 1] - px[i + 1]) + Math.abs(q[i + 2] - px[i + 2]) > 24;
        if (on) flower++;
        const c = chroma(px[i], px[i + 1], px[i + 2]), acc = on ? pm : lm;
        acc[0] += c[0]; acc[1] += c[1]; acc[2] += c[2]; acc[3]++;
      }
      if (which === 'detailed' && pm[3] > 20 && lm[3]) { petalMean = pm.slice(0, 3).map((v) => v / pm[3]); leafMean = lm.slice(0, 3).map((v) => v / lm[3]); }
      restore();
    }
    let flowerC = 0;
    if (petalMean && leafMean) for (let i = 0; i < px.length; i += 4) {
      if (isBg(px, i, bg)) continue;
      const c = chroma(px[i], px[i + 1], px[i + 2]), dp = c.reduce((s2, v, j) => s2 + (v - petalMean![j]) ** 2, 0), dl = c.reduce((s2, v, j) => s2 + (v - leafMean![j]) ** 2, 0);
      if (dp < dl) flowerC++;
    }
    // (trunk: leaves and flowers away)
    const hidden = [pt.leaves, pt.petals].filter((m): m is THREE.Mesh => !!m && m.visible);
    hidden.forEach((m) => { m.visible = false; });
    const q2 = shot();
    let tn = 0, tr = 0, tg = 0, tb = 0;
    // (the trunk's foot only: the lowest fifth of the plant's box, its middle two fifths across, where the bark is the
    // trunk's and not thin twigs blended with the sky)
    const tx0 = x0 + 0.3 * (x1 - x0), tx1 = x1 - 0.3 * (x1 - x0), ty1 = y0 + 0.2 * (y1 - y0);
    for (let i = 0; i < q2.length; i += 4) { const x = (i / 4) % w, y = Math.floor(i / 4 / w); if (y <= ty1 && x >= tx0 && x <= tx1 && !isBg(q2, i, bg)) { tn++; tr += q2[i]; tg += q2[i + 1]; tb += q2[i + 2]; } }
    hidden.forEach((m) => { m.visible = true; });
    out.push({ which, covered: n, box: [x0, y0, x1, y1], width: x1 - x0 + 1, height: y1 - y0 + 1, mean: [r / n, g / n, b / n].map((c) => Math.round(c * 10) / 10),
      hue: Math.round(((Math.atan2(hs, hc) * 180 / Math.PI) + 360) % 360), sat: Math.round(ss / n * 1000) / 1000, flower: Math.round(flower / Math.max(1, n) * 1000) / 1000, flowerC: Math.round(flowerC / Math.max(1, n) * 1000) / 1000,
      trunk: tn ? [tr / tn, tg / tn, tb / tn].map((c) => Math.round(c * 10) / 10) : null, triangles: tris(tree), calls: calls(tree) });
    p.scene.remove(tree);
  }
  // (&shot=detailed|near|far, T-942: that one alone, for a close-up; &row: the three side by side for a picture, at the same scale)
  const one = params.get('shot') as 'detailed' | 'near' | 'far' | null;
  if (one) { p.scene.add(t[one]); (t[one] as Plant).update(2, 0.35); p.renderer.render(p.scene, p.camera); } else if (params.has('row')) {
    const gap = Wd * 1.15;
    (['detailed', 'near', 'far'] as const).forEach((k, i) => { t[k].position.x = (i - 1) * gap; p.scene.add(t[k]); });
    p.camera.position.z *= 1.4; p.camera.near *= 1.4; p.camera.updateProjectionMatrix();
    p.camera.lookAt((B.max[0] + B.min[0]) / 2, B.min[1] + H * 0.5, (B.max[2] + B.min[2]) / 2);
    p.renderer.render(p.scene, p.camera);
  }
  // (&atlas, T-942: the baked near and far atlases shown on the page in place of the plants, for a look at the pictures)
  if (params.has('atlas') && t.baked) {
    const g = await import('@foliage/three/game');
    document.body.innerHTML = '';
    for (const a of [t.baked.atlases.near, t.baked.atlases.far]) if (a) { const c = document.createElement('canvas'); c.width = c.height = a.size; c.style.cssText = 'background:#7a8a9a;margin:2px;vertical-align:top'; c.getContext('2d')!.putImageData(g.gameAtlasImage(a), 0, 0); document.body.appendChild(c); }
  }
  W.__sil = { id, dist: +dist.toFixed(2), gpu: p.gpu, forms: out, bake: W.__bake };
  W.__ready = true;
}

/** The field: n trees on a 300 m square, seeded, each near (within 60 m) or far by distance, instanced, timed. */
async function bench() {
  const l = await load(), mode = params.get('bench') || 'game', n = Number(params.get('n') ?? 3000), top = params.get('view') === 'top';
  // (&q=high|low, the game tier's quality; &pr, &w, &h the pixel ratio and size, 1.5 at 1024 × 768 by default)
  const quality = (params.get('q') ?? 'high') as 'low' | 'high';
  const p = plain(Number(params.get('pr') ?? 1.5), true, Number(params.get('w') ?? 1024), Number(params.get('h') ?? 768));
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(420, 420).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: 0x6f6a45 }));
  ground.receiveShadow = true;
  p.scene.add(ground);
  // (levels: each a list of [geometry, material, depth material]; the game tier's near and far, or the detailed tree
  // at detail 0.12 for both)
  let levels: { parts: THREE.Mesh[]; update: (t: number) => void }[];
  let full: PlantGeometry;
  if (mode === 'detailed') {
    full = grow({ ...l.recipe, detail: 0.12 });
    const d = createPlant(full, l.recipe);
    levels = [{ parts: d.children as THREE.Mesh[], update: (t) => d.update(t, 0.35) }];
  } else {
    full = grow({ ...l.recipe, detail: 1 });
    const near = l.createGamePlant(l.growGame(l.recipe, { level: 'near', quality, from: full }), l.recipe);
    const far = l.createGamePlant(l.growGame(l.recipe, { level: 'far', quality, from: full }), l.recipe);
    levels = [near, far].map((g) => ({ parts: [g.parts.bark, g.parts.leaves], update: (t: number) => g.update(t, 0.35) }));
  }
  const rng = createRandom(938, 'field');
  const cam = new THREE.Vector3(0, 1.7, -100);
  const spots: THREE.Matrix4[] = [];
  const q = new THREE.Quaternion(), s = new THREE.Vector3(), pos = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  while (spots.length < n) {
    pos.set(rng.range(-150, 150), 0, rng.range(-150, 150));
    if (pos.distanceTo(new THREE.Vector3(cam.x, 0, cam.z)) < 3) continue;
    q.setFromAxisAngle(up, rng.range(0, Math.PI * 2));
    s.setScalar(rng.range(0.85, 1.15));
    spots.push(new THREE.Matrix4().compose(pos.clone(), q.clone(), s.clone()));
  }
  const inst = levels.map((lv) => lv.parts.map((m) => {
    const im = new THREE.InstancedMesh(m.geometry, m.material, n);
    im.customDepthMaterial = m.customDepthMaterial;
    im.castShadow = true;
    im.receiveShadow = m.receiveShadow;
    im.frustumCulled = false;
    p.scene.add(im);
    return im;
  }));
  if (top) { p.scene.fog = null; p.camera.position.set(0, 330, 0.01); p.camera.lookAt(0, 0, 0); p.camera.far = 900; p.camera.updateProjectionMatrix(); } else { p.camera.position.copy(cam); p.camera.lookAt(0, 6, 0); }
  // (the sun's shadow covers the near part of the view, as a game's would: 90 m square ahead of the walker)
  const sc = p.sun.shadow.camera;
  sc.left = sc.bottom = -60; sc.right = sc.top = 60; sc.far = 300; sc.updateProjectionMatrix();
  p.sun.target.position.set(0, 0, -60); p.sun.position.set(-40, 80, -90);
  const frustum = new THREE.Frustum(), pv = new THREE.Matrix4(), sphere = new THREE.Sphere(new THREE.Vector3(), 14), at = new THREE.Vector3();
  const H = full.bounds.max[1];
  const place = () => {
    p.camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(pv.multiplyMatrices(p.camera.projectionMatrix, p.camera.matrixWorldInverse));
    const count = inst.map(() => 0);
    for (const m of spots) {
      at.setFromMatrixPosition(m);
      sphere.center.set(at.x, H * 0.55, at.z);
      sphere.radius = H * 0.6;
      if (!top && !frustum.intersectsSphere(sphere)) continue;
      const k = levels.length > 1 && at.distanceTo(p.camera.position) > 60 ? 1 : 0;
      for (const im of inst[k]) im.setMatrixAt(count[k], m);
      count[k]++;
    }
    inst.forEach((parts, k) => parts.forEach((im) => { im.count = count[k]; im.instanceMatrix.needsUpdate = true; }));
    return count;
  };
  const counts = place();
  const px = new Uint8Array(4);
  const frame = (t: number) => { levels.forEach((lv) => lv.update(t)); p.renderer.render(p.scene, p.camera); p.gl.readPixels(0, 0, 1, 1, p.gl.RGBA, p.gl.UNSIGNED_BYTE, px); };
  // (warm-up: compiles every program, uploads every texture)
  for (let i = 0; i < 30; i++) frame(i / 60);
  const times: number[] = [];
  for (let i = 0; i < 120; i++) { const t0 = performance.now(); frame(0.5 + i / 60); times.push(performance.now() - t0); }
  const sorted = [...times].sort((a, b) => a - b);
  const info = p.renderer.info.render;
  W.__bench = { mode, q: mode === 'detailed' ? '-' : quality, n, nearInstances: counts[0], farInstances: counts[1] ?? 0, median: +sorted[60].toFixed(2), worst: +sorted[119].toFixed(2), best: +sorted[0].toFixed(2), calls: info.calls, triangles: info.triangles, size: [p.gl.drawingBufferWidth, p.gl.drawingBufferHeight], gpu: p.gpu };
  const box = document.createElement('div');
  box.id = 'bench';
  box.textContent = Object.entries(W.__bench as object).map(([k, v]) => `${k}: ${v}`).join('\n');
  if (!params.has('quiet')) document.body.appendChild(box);
  W.__ready = true;
}

/** T-947: the textures a form's materials hold (their own properties and, by running each material's onBeforeCompile
 * on a stand-in shader, the uniforms it would add), and their bytes as RGBA8 with mips (4/3). */
function textureBytes(o: THREE.Object3D) {
  const tex = new Set<THREE.Texture>();
  const take = (v: unknown) => { if ((v as THREE.Texture)?.isTexture) tex.add(v as THREE.Texture); };
  o.traverse((x) => {
    const mesh = x as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (const m of [mesh.material as THREE.Material]) {
      Object.values(m).forEach(take);
      const sh = { uniforms: {} as Record<string, { value: unknown }>, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader, defines: {} };
      try { m.onBeforeCompile(sh as unknown as THREE.WebGLProgramParametersWithUniforms, undefined as unknown as THREE.WebGLRenderer); } catch { /* (a material whose hook needs more than a stand-in) */ }
      Object.values(sh.uniforms).forEach((u) => take(u?.value));
    }
  });
  let bytes = 0;
  for (const t of tex) { const im = t.image as { width: number; height: number } | null; if (im?.width) bytes += im.width * im.height * 4 * (t.generateMipmaps || t.mipmaps?.length ? 4 / 3 : 1); }
  return { textures: tex.size, MB: +(bytes / 1048576).toFixed(2) };
}

/** T-947: the leaf forms' sheet and match numbers (see the head). */
async function leafSheet() {
  const l = await load(), g = await loadGame(), pw = Number(params.get('pw') ?? 480), PH = 700;
  const p = plain(1, false, pw, PH);
  p.camera.fov = 60; p.camera.near = 0.3; p.camera.far = 400; p.camera.updateProjectionMatrix();
  const full = grow({ ...l.recipe, detail: 1 }), bark = await packOf(l.recipe), H = full.bounds.max[1];
  const baked = await g.bakeGamePlant(p.renderer, l.recipe, { from: full, plant: { bark }, near: 'cards' });
  const lb = (params.get('lbark') ?? 'detailed') as 'detailed' | 'picture';
  const leaf = (budget: number, lf: 'lite' | 'detailed' = 'lite') => { const geo = g.growGameLeaf(l.recipe, { budget, from: full }); return { geo, plant: g.createLeafNearPlant(geo, l.recipe, { plant: { bark }, bark: lb, leaf: lf }) }; };
  // (T-948: &t948, the columns detailed | 12k in the lighter leaf material | 12k in the detailed leaf material | cards)
  const t948 = params.has('t948');
  const l20 = t948 ? leaf(12000, 'detailed') : leaf(20000), l15 = t948 ? l20 : leaf(15000), l12 = leaf(12000);
  // (and, for the overdraw only, the detailed generator's own detail 0.4, the exporter's middle level, T-944)
  const d04 = createPlant(grow({ ...l.recipe, detail: 0.4 }), l.recipe, { bark, barkRelief: 'none' });
  const forms: [string, THREE.Object3D, boolean][] = t948 ? [['detailed', createPlant(full, l.recipe, { bark }), true], ['12k lite', l12.plant, true], ['12k detailed leaf', l20.plant, true], ['baked near', baked.near, true]]
    : [['detailed', createPlant(full, l.recipe, { bark }), true], ['20k', l20.plant, true], ['15k', l15.plant, true], ['12k', l12.plant, true], ['baked near', baked.near, true], ['detail 0.4', d04, false]];
  const dists = (params.get('dists') ?? '15,30,60').split(',').map(Number);
  const sheet = document.createElement('canvas'), cols = forms.filter((f) => f[2]).length;
  sheet.width = pw * cols; sheet.height = (PH + 24) * dists.length;
  const ctx = sheet.getContext('2d')!;
  ctx.fillStyle = '#222'; ctx.fillRect(0, 0, sheet.width, sheet.height);
  const w = p.gl.drawingBufferWidth, h = p.gl.drawingBufferHeight;
  // (&backlit, T-948: the sun low behind the plant, toward the eye, so the leaves are seen with light coming through)
  if (params.has('backlit')) p.sun.position.set(20, 25, -60); else p.sun.position.set(-30, 60, 45);
  // (T-953: &sun=x,y,z, the sun from anywhere, as side light for the gloss measure)
  if (params.has('sun')) p.sun.position.set(...(params.get('sun')!.split(',').map(Number) as [number, number, number]));
  const R = Math.max(H, full.bounds.max[0] - full.bounds.min[0]);
  const sc = p.sun.shadow.camera; sc.left = sc.bottom = -R; sc.right = sc.top = R; sc.far = 300; sc.updateProjectionMatrix();
  const shot = () => { p.renderer.render(p.scene, p.camera); const px = new Uint8Array(w * h * 4); p.gl.readPixels(0, 0, w, h, p.gl.RGBA, p.gl.UNSIGNED_BYTE, px); return px; };
  // (overdraw: the leaf and petal materials patched to add 1/255 of red a fragment, no depth test, every other part hidden)
  const overdraw = (o: THREE.Object3D) => {
    const saved: [THREE.Mesh, Partial<THREE.Material>, THREE.Material['onBeforeCompile'], () => string][] = [];
    o.traverse((x) => {
      const mesh = x as THREE.Mesh;
      if (!mesh.isMesh) return;
      const m = mesh.material as THREE.Material, leafy = mesh.name === 'leaves' || mesh.name === 'petals';
      saved.push([mesh, { blending: m.blending, depthTest: m.depthTest, depthWrite: m.depthWrite, transparent: m.transparent }, m.onBeforeCompile, m.customProgramCacheKey]);
      if (!leafy) { mesh.visible = false; return; }
      const ob = m.onBeforeCompile, key = m.customProgramCacheKey.bind(m);
      m.onBeforeCompile = (sh, r) => { ob.call(m, sh, r); sh.fragmentShader = sh.fragmentShader.replace(/\}\s*$/, '  gl_FragColor = vec4(1.0 / 255.0, 0.0, 0.0, 1.0);\n}'); };
      m.customProgramCacheKey = () => `${key()}-overdraw`;
      Object.assign(m, { blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, transparent: true });
      m.needsUpdate = true;
    });
    const bg = p.scene.background; p.scene.background = new THREE.Color(0, 0, 0);
    const px = shot();
    p.scene.background = bg;
    for (const [mesh, props, ob, key] of saved) { const m = mesh.material as THREE.Material; Object.assign(m, props); m.onBeforeCompile = ob; m.customProgramCacheKey = key; m.needsUpdate = true; mesh.visible = true; }
    let n = 0, sum = 0, mx = 0;
    for (let i = 0; i < px.length; i += 4) if (px[i]) { n++; sum += px[i]; mx = Math.max(mx, px[i]); }
    return { pixels: n, fragments: sum, perPixel: n ? +(sum / n).toFixed(2) : 0, max: mx };
  };
  const out: Record<string, unknown>[] = [];
  dists.forEach((dist, row) => {
    p.camera.position.set(0, 1.7, dist); p.camera.lookAt(0, H * 0.5, 0);
    let col = 0;
    for (const [name, o, onSheet] of forms) {
      p.scene.add(o);
      (o as Plant).update(2, 0.35);
      const px = shot(), bgc = [px[0], px[1], px[2]];
      if (onSheet) {
        ctx.drawImage(p.renderer.domElement, col * pw, row * (PH + 24) + 24);
        ctx.fillStyle = '#eee'; ctx.font = '14px sans-serif';
        ctx.fillText(`${name} · ${dist} m · ${tris(o).toLocaleString('en')} tris`, col * pw + 8, row * (PH + 24) + 17);
        col++;
      }
      let n = 0, r = 0, gg = 0, b = 0, hs = 0, hc = 0, ss = 0;
      for (let i = 0; i < px.length; i += 4) {
        if (Math.abs(px[i] - bgc[0]) + Math.abs(px[i + 1] - bgc[1]) + Math.abs(px[i + 2] - bgc[2]) < 6) continue;
        n++; r += px[i]; gg += px[i + 1]; b += px[i + 2];
        const mx = Math.max(px[i], px[i + 1], px[i + 2]), mn = Math.min(px[i], px[i + 1], px[i + 2]), sat = mx ? (mx - mn) / mx : 0;
        if (mx > mn) { const hh = mx === px[i] ? ((px[i + 1] - px[i + 2]) / (mx - mn)) % 6 : mx === px[i + 1] ? (px[i + 2] - px[i]) / (mx - mn) + 2 : (px[i] - px[i + 1]) / (mx - mn) + 4; hs += Math.sin(hh * Math.PI / 3) * sat; hc += Math.cos(hh * Math.PI / 3) * sat; }
        ss += sat;
      }
      out.push({ form: name, dist, covered: n, mean: [r / n, gg / n, b / n].map((c) => Math.round(c * 10) / 10), hue: Math.round(((Math.atan2(hs, hc) * 180 / Math.PI) + 360) % 360), sat: Math.round(ss / n * 1000) / 1000, triangles: tris(o), calls: calls(o), overdraw: overdraw(o) });
      p.scene.remove(o);
    }
  });
  const stats = t948 ? { '12k': l12.geo.leafForm } : { '20k': l20.geo.leafForm, '15k': l15.geo.leafForm, '12k': l12.geo.leafForm };
  W.__sil = { id, lbark: lb, fov: 60, panel: [pw, PH], forms: out, stats, textures: Object.fromEntries(forms.map(([name, o]) => [name, textureBytes(o)])), bakeMB: +(baked.textureBytes / 1048576).toFixed(2), gpu: p.gpu };
  W.__sheet = sheet.toDataURL('image/png');
  W.__ready = true;
}

/** T-951: the final three levels' sheet (see the head): columns from &cols= (detailed, near, far, and near forms
 * 'near:<budget>:<bark>' where bark is baked, detailed or picture, and leaf lite or detailed after another colon), each
 * alone at &dists=; per form and distance the cover, mean colour, hue and saturation of the whole plant, and of its
 * trunk (the lower 40% of the bark's pixels on screen, found by a pass with the bark drawn flat magenta): mean colour,
 * the spread of luminance (sd) and the fine contrast (mean |luminance − its 3×3 mean|). */
/** T-968: the lite leaves' coverage match from the address: 'off', or its pixel size (farx fade=, a near column's sixth
 * field). */
const fadeOf = (v: string) => (v === 'off' ? false : Number(v) || true);
async function nearSheet() {
  const l = await load(), g = await loadGame(), pw = Number(params.get('pw') ?? 480), PH = 700;
  const p = plain(1, false, pw, PH);
  p.camera.fov = 60; p.camera.near = 0.3; p.camera.far = 400; p.camera.updateProjectionMatrix();
  const full = grow({ ...l.recipe, detail: 1 }), bark = await packOf(l.recipe), H = full.bounds.max[1];
  const t0 = performance.now(), baked = await g.bakeGamePlant(p.renderer, l.recipe, { from: full, plant: { bark } });
  const bakeMs = performance.now() - t0;
  const cols = (params.get('cols') ?? 'detailed,near,far').split('|').length > 1 ? params.get('cols')!.split('|') : (params.get('cols') ?? 'detailed,near,far').split(',');
  const farInfo: Record<string, unknown>[] = [];
  const farBakes: (readonly [string, THREE.Object3D & { parts: { bark: THREE.Mesh; leaves: THREE.Mesh } }])[] = [];
  for (const c of cols.filter((x) => x.startsWith('farx'))) {
    const o = Object.fromEntries(c.split(':').slice(1).join(':').split(',').filter(Boolean).map((kv) => kv.split('=')));
    const b = await g.bakeGamePlant(p.renderer, l.recipe, { from: full, plant: { bark }, ...(o.budget ? { farBudget: Number(o.budget) } : {}), ...(o.pics ? { farPictures: Number(o.pics) } : {}), ...(o.size ? { farSize: Number(o.size) } : {}), ...(o.bark ? { farBark: o.bark } : {}), ...(o.leaf ? { far: 'leaf' } : {}), ...(o.maxs ? { farMaxScale: Number(o.maxs) } : {}), ...(o.plane ? { farPlane: true } : {}), ...(o.aim ? { farCoverAim: Number(o.aim) } : {}), ...(o.fade ? { leafFade: fadeOf(o.fade) } : {}), ...(o.fine ? { farFine: true } : {}) } as Parameters<typeof g.bakeGamePlant>[2]);
    // (T-955: leaf=1, the leaf far form; maxs=<n> its largest leaf scale; plane=1 the cards in their clusters' planes)
    if (o.leaf && b.farLeaf) { const fl = b.farLeaf as unknown as THREE.Object3D & { parts: { bark: THREE.Mesh; leaves: THREE.Mesh } }; const fa = b.atlases.farLeafBark; farInfo.push({ col: c, tris: tris(fl), barkAtlas: fa?.size ?? null, barkMB: fa ? +(fa.bytes / 1048576).toFixed(2) : 0, ms: Math.round(b.ms) }); farBakes.push([c, fl] as const); continue; }
    const f = b.far, probe = o.probe ?? '';
    const lm = f.parts.leaves.material as THREE.MeshStandardMaterial;
    if (probe === 'nobark') f.parts.bark.visible = false;
    if (probe === 'noleaf') f.parts.leaves.visible = false;
    if (probe === 'nomip' && lm.map) { lm.map.minFilter = THREE.LinearFilter; lm.map.needsUpdate = true; }
    if (probe === 'nonormal') { lm.normalMap = null; lm.needsUpdate = true; }
    if (probe === 'unlit') f.parts.leaves.material = new THREE.MeshBasicMaterial({ map: lm.map, alphaTest: 0.5, side: THREE.DoubleSide });
    const fa = b.atlases.far, fb = (b.atlases as Record<string, { bytes: number; size: number } | undefined>).farBark;
    farInfo.push({ col: c, stems: f.parts.bark.geometry.index!.count / 3, cards: f.parts.leaves.geometry.index!.count / 3, atlas: fa?.size, atlasMB: fa ? +(fa.bytes / 1048576).toFixed(2) : 0, barkAtlas: fb?.size ?? null, barkMB: fb ? +(fb.bytes / 1048576).toFixed(2) : 0, ms: Math.round(b.ms) });
    farBakes.push([c, f] as const);
  }
  const farVariant = (c: string) => farBakes.find((x) => x[0] === c)![1];
  const forms: [string, THREE.Object3D, number][] = cols.map((c) => {
    if (c === 'detailed') return [c, createPlant(full, l.recipe, { bark, barkRelief: 'none' }), 0];
    // (T-953: 'detailed:nospec', the detailed plant with its leaves' highlight and the room's reflection off, to
    // measure what those two terms add to the crown's colour)
    if (c === 'detailed:nospec') {
      const d = createPlant(full, l.recipe, { bark, barkRelief: 'none' }), lm = (d as Plant).parts?.leaves?.material as THREE.MeshStandardMaterial | undefined;
      if (lm) { lm.envMapIntensity = 0; (lm.userData.wind as Record<string, { value: number }>).uGloss.value = 0; }
      return [c, d, 0];
    }
    if (c === 'near') return [c, baked.near, 0];
    // (T-956: 'far' is the plant's default far form, the leaf form or the cards; 'cards' the card far either way)
    if (c === 'far') return [c, baked.farForm === 'leaf' && baked.farLeaf ? baked.farLeaf : baked.far, 0];
    if (c === 'cards') return [c, baked.far, 0];
    // (T-954: 'farx:<k>=<v>,...', a far form of its own bake: budget (farBudget), pics (farPictures), size (farSize),
    // bark (farBark), and probe=nobark|noleaf|nomip|nonormal|unlit, a far form with one thing taken away, to find
    // what a fault is made of)
    if (c.startsWith('farx')) return [c, farVariant(c), 0];
    const [, b, bk, lf, sp, fd] = c.split(':'), t1 = performance.now();
    const geo = g.growGameLeaf(l.recipe, { budget: Number(b) || g.leafNearBudget(l.recipe), from: full });
    const o = g.createLeafNearPlant(geo, l.recipe, { plant: { bark }, bark: (bk || 'baked') as 'baked', renderer: p.renderer, leaf: (lf === 'detailed' ? 'detailed' : 'lite'), ...(fd ? { fade: fadeOf(fd) } : {}) });
    // (T-953: a fifth field, the lite leaf's highlight strength in place of LITE_SPEC, for matching it; 0 is none)
    const lu = (o.parts.leaves?.material as THREE.Material | undefined)?.userData.lite as Record<string, { value: THREE.Vector3 }> | undefined;
    if (sp && lu?.uLiteSpec) lu.uLiteSpec.value.x = Number(sp);
    return [c, o, performance.now() - t1];
  });
  // (T-954: 'close', the plant about as tall as the panel, as the studio's stage shows it)
  const dists = (params.get('dists') ?? '15,30,60').split(',').map((d) => (d === 'close' ? Math.round(Math.max(H, full.bounds.max[0] - full.bounds.min[0], full.bounds.max[2] - full.bounds.min[2]) * 1.05 * 10) / 10 : Number(d)));
  const sheet = document.createElement('canvas');
  sheet.width = pw * forms.length; sheet.height = (PH + 24) * dists.length;
  const ctx = sheet.getContext('2d')!;
  ctx.fillStyle = '#222'; ctx.fillRect(0, 0, sheet.width, sheet.height);
  const w = p.gl.drawingBufferWidth, h = p.gl.drawingBufferHeight;
  if (params.has('backlit')) p.sun.position.set(20, 25, -60); else p.sun.position.set(-30, 60, 45);
  // (T-953: &sun=x,y,z, the sun from anywhere, as side light for the gloss measure)
  if (params.has('sun')) p.sun.position.set(...(params.get('sun')!.split(',').map(Number) as [number, number, number]));
  const R = Math.max(H, full.bounds.max[0] - full.bounds.min[0]);
  const sc = p.sun.shadow.camera; sc.left = sc.bottom = -R; sc.right = sc.top = R; sc.far = 300; sc.updateProjectionMatrix();
  const shot = () => { p.renderer.render(p.scene, p.camera); const px = new Uint8Array(w * h * 4); p.gl.readPixels(0, 0, w, h, p.gl.RGBA, p.gl.UNSIGNED_BYTE, px); return px; };
  const magenta = new THREE.MeshBasicMaterial({ color: 0xff00ff });
  const mask = (o: THREE.Object3D) => {
    const m = (o as Plant).parts?.bark as THREE.Mesh | undefined;
    if (!m) return null;
    const was = m.material; m.material = magenta;
    const bg = p.scene.background; p.scene.background = new THREE.Color(0, 0, 0);
    const px = shot(); m.material = was; p.scene.background = bg;
    const k = new Uint8Array(w * h); let lo = h, hi = -1;
    for (let i = 0; i < w * h; i++) if (px[i * 4] > 200 && px[i * 4 + 1] < 60 && px[i * 4 + 2] > 200) { k[i] = 1; const y = Math.floor(i / w); lo = Math.min(lo, y); hi = Math.max(hi, y); }
    // (the lower 40% of the bark's rows: the trunk, not the limbs in the crown; readPixels' row 0 is the bottom)
    const top = lo + (hi - lo) * 0.4;
    for (let i = 0; i < w * h; i++) if (k[i] && Math.floor(i / w) > top) k[i] = 0;
    return k;
  };
  const out: Record<string, unknown>[] = [];
  dists.forEach((dist, row) => {
    p.camera.position.set(0, 1.7, dist); p.camera.lookAt(0, H * 0.5, 0);
    forms.forEach(([name, o], col) => {
      p.scene.add(o);
      (o as Plant).update(2, 0.35);
      const k = mask(o), px = shot(), bgc = [px[0], px[1], px[2]];
      ctx.drawImage(p.renderer.domElement, col * pw, row * (PH + 24) + 24);
      ctx.fillStyle = '#eee'; ctx.font = '14px sans-serif';
      ctx.fillText(`${name} · ${dist} m · ${tris(o).toLocaleString('en')} tris`, col * pw + 8, row * (PH + 24) + 17);
      let n = 0, r = 0, gg = 0, b = 0, hs = 0, hc = 0, ss = 0;
      for (let i = 0; i < px.length; i += 4) {
        if (Math.abs(px[i] - bgc[0]) + Math.abs(px[i + 1] - bgc[1]) + Math.abs(px[i + 2] - bgc[2]) < 6) continue;
        n++; r += px[i]; gg += px[i + 1]; b += px[i + 2];
        const mx = Math.max(px[i], px[i + 1], px[i + 2]), mn = Math.min(px[i], px[i + 1], px[i + 2]), sat = mx ? (mx - mn) / mx : 0;
        if (mx > mn) { const hh = mx === px[i] ? ((px[i + 1] - px[i + 2]) / (mx - mn)) % 6 : mx === px[i + 1] ? (px[i + 2] - px[i]) / (mx - mn) + 2 : (px[i] - px[i + 1]) / (mx - mn) + 4; hs += Math.sin(hh * Math.PI / 3) * sat; hc += Math.cos(hh * Math.PI / 3) * sat; }
        ss += sat;
      }
      let trunk: Record<string, unknown> | null = null;
      if (k) {
        const L = (i: number) => 0.2126 * px[i * 4] + 0.7152 * px[i * 4 + 1] + 0.0722 * px[i * 4 + 2];
        let tn = 0, tr = 0, tg = 0, tb = 0, l1 = 0, l2 = 0, fine = 0, fn = 0;
        for (let i = 0; i < w * h; i++) {
          if (!k[i]) continue;
          tn++; tr += px[i * 4]; tg += px[i * 4 + 1]; tb += px[i * 4 + 2]; const li = L(i); l1 += li; l2 += li * li;
          const x = i % w, y = Math.floor(i / w);
          if (x > 0 && y > 0 && x < w - 1 && y < h - 1 && k[i - 1] && k[i + 1] && k[i - w] && k[i + w]) {
            let s = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += L(i + dy * w + dx);
            fine += Math.abs(li - s / 9); fn++;
          }
        }
        if (tn) trunk = { px: tn, mean: [tr / tn, tg / tn, tb / tn].map((c) => Math.round(c * 10) / 10), sd: +Math.sqrt(Math.max(0, l2 / tn - (l1 / tn) ** 2)).toFixed(2), fine: fn ? +(fine / fn).toFixed(2) : null };
      }
      out.push({ form: name, dist, covered: n, mean: [r / n, gg / n, b / n].map((c) => Math.round(c * 10) / 10), hue: Math.round(((Math.atan2(hs, hc) * 180 / Math.PI) + 360) % 360), sat: Math.round(ss / n * 1000) / 1000, triangles: tris(o), calls: calls(o), trunk });
      p.scene.remove(o);
    });
  });
  // (T-968: &time=<m>[,<m>...], each form alone at each distance timed in this page, &reps times in alternating order
  // (timeRuns: its 1024 × 768 at 1.5 unless &runs), to set one variant's cost against another's)
  const timing: Record<string, unknown>[] = [];
  if (params.get('time')) {
    W.__sheet = sheet.toDataURL('image/png');
    const reps = Number(params.get('reps') ?? 3);
    for (const dist of params.get('time')!.split(',').map(Number)) for (let r = 0; r < reps; r++) for (const [name, o] of (r % 2 ? [...forms].reverse() : forms)) {
      p.camera.position.set(0, 1.7, dist); p.camera.lookAt(0, H * 0.5, 0);
      p.scene.add(o);
      await p.renderer.compileAsync(p.scene, p.camera);
      const t = await timeRuns(p, (tt) => (o as Plant).update(2 + tt, 0.35), 1);
      const run = t.runs[0] as { median: number; gpuMedian: number | null };
      timing.push({ form: name, dist, rep: r, median: run.median, gpu: run.gpuMedian });
      p.scene.remove(o);
    }
  }
  const nb = baked.atlases.nearBark;
  W.__sil = { id, fov: 60, panel: [pw, PH], forms: out, farInfo, timing, bake: { ms: Math.round(bakeMs), textureMB: +(baked.textureBytes / 1048576).toFixed(2), nearBark: nb ? { size: nb.size, density: +nb.density.toFixed(1), charts: nb.charts } : null }, extraMs: forms.map((f) => Math.round(f[2])), gpu: p.gpu };
  if (!params.get('time')) W.__sheet = sheet.toDataURL('image/png');
  W.__ready = true;
}

/** T-943: the detailed bark's relief from the address: &bark=full|none|fade (`dflt` without it), &fade=<near>,<far>. */
function reliefOf(dflt: 'full' | 'fade' | 'none'): BarkRelief {
  const b = params.get('bark') ?? dflt, f = params.get('fade')?.split(',').map(Number);
  return b === 'fade' ? (f ? { near: f[0], far: f[1] } : {}) : b === 'none' ? 'none' : 'full';
}
/** The recipe's bark pack, loaded from the studio's assets as its own page does (none with &nopacks). */
const packOf = (r: Recipe): Promise<BarkTextures | null> => {
  const name = r.surface.barkPack;
  return !name || name === 'none' || params.has('nopacks') ? Promise.resolve(null) : loadBarkPack(`${import.meta.env.BASE_URL}bark`, name).catch(() => null);
};

/** T-943: one detailed tree's trunk in the plain set-up, &dist metres away at eye height (or &row=a,b,... the same tree
 * at each distance, receding to the right), its bark by &bark; the sun from behind the eye's left, lighting the faces seen at a slant.
 * &bench times it as the field is (timeRuns). */
async function trunkView() {
  const l = await load(), p = plain(Number(params.get('pr') ?? 1.5), false, Number(params.get('w') ?? 1024), Number(params.get('h') ?? 768));
  const full = grow({ ...l.recipe, detail: 1 }), relief = reliefOf('full'), bark = await packOf(l.recipe);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: 0x6f6a45 }));
  ground.receiveShadow = true;
  p.scene.add(ground);
  const dists = (params.get('row') ?? params.get('dist') ?? '2').split(',').map(Number), eye = Number(params.get('eye') ?? 1.5);
  const trees = dists.map((d, i) => {
    const t = createPlant(full, l.recipe, { barkRelief: relief, bark });
    // (a row spread across the view from left (nearest) to right (farthest), so every trunk is seen beside the nearer ones)
    const a = dists.length > 1 ? -0.45 + 0.9 * i / (dists.length - 1) : 0;
    if (dists.length > 1) t.position.set(Math.sin(a) * d, 0, -Math.cos(a) * d);
    else t.position.set(0, 0, -d);
    t.rotation.y = Number(params.get('turn') ?? 0) * Math.PI / 180 + i * 1.3;
    p.scene.add(t);
    return t;
  });
  p.camera.position.set(0, eye, 0);
  p.camera.near = 0.05; p.camera.updateProjectionMatrix();
  p.camera.lookAt(0, eye, -1);
  p.sun.position.set(-50, 18, 40); p.sun.target.position.set(0, 0, -8);
  const sc = p.sun.shadow.camera;
  sc.left = sc.bottom = -30; sc.right = sc.top = 30; sc.far = 200; sc.updateProjectionMatrix();
  await p.renderer.compileAsync(p.scene, p.camera);
  const step = (t: number) => trees.forEach((x) => x.update(t, 0.35));
  const res = params.has('bench') ? await timeRuns(p, step) : null;
  if (!res) { step(2); p.renderer.render(p.scene, p.camera); }
  W.__bench = { mode: 'trunk', id, relief, pack: !!bark, dists, runs: res?.runs, triangles: tris(trees[0]) * trees.length, calls: p.renderer.info.render.calls, size: [p.gl.drawingBufferWidth, p.gl.drawingBufferHeight], gpu: p.gpu };
  W.__ready = true;
}

/** T-942's steady timing, as a function (T-943). Every program is compiled before (the caller's compileAsync, the
 * shadow pass by the first warm-up frame); each timed frame ends in a 1-pixel read-back, which waits for the GPU to
 * finish; where the GPU timer (EXT_disjoint_timer_query_webgl2) is offered, each frame's GPU time is taken too.
 * &runs=WxH@pr,... times each size in turn, &reps times over in alternating order, in this one page, each after its
 * own 30-frame warm-up, 120 frames timed. `step(t)` moves the world to time t before each frame. */
async function timeRuns(p: ReturnType<typeof plain>, step: (t: number) => void, repsOver?: number, flip = false, onSize?: () => void) {
  const px = new Uint8Array(4), gl2 = p.gl as WebGL2RenderingContext;
  const timer = p.gl.getExtension('EXT_disjoint_timer_query_webgl2') as { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
  const frame = (t: number, q?: WebGLQuery[]) => {
    step(t);
    const query = timer && q ? gl2.createQuery() : null;
    if (query) gl2.beginQuery(timer!.TIME_ELAPSED_EXT, query);
    p.renderer.render(p.scene, p.camera);
    if (query) { gl2.endQuery(timer!.TIME_ELAPSED_EXT); q!.push(query); }
    p.gl.readPixels(0, 0, 1, 1, p.gl.RGBA, p.gl.UNSIGNED_BYTE, px);
  };
  const configs = (params.get('runs') ?? `${params.get('w') ?? 1024}x${params.get('h') ?? 768}@${params.get('pr') ?? 1.5}`).split(','), reps = repsOver ?? Number(params.get('reps') ?? 1);
  const runs: Record<string, unknown>[] = [];
  let times: number[] = [];
  // (T-944: `repsOver` and `flip` let a caller alternate several variants itself, one rep of each at a time)
  for (let r = 0; r < reps; r++) for (const c of ((r % 2 === 1) !== flip ? [...configs].reverse() : configs)) {
    const [wh, pr] = c.split('@'), [w0, h0] = wh.split('x').map(Number);
    p.renderer.setPixelRatio(Number(pr)); p.renderer.setSize(w0, h0); p.camera.aspect = w0 / h0; p.camera.updateProjectionMatrix();
    // (T-944: the caller's instances culled again for this size's view: a wider screen sees more trees)
    onSize?.();
    for (let i = 0; i < 30; i++) frame(i / 60);
    times = [];
    const qs: WebGLQuery[] = [];
    for (let i = 0; i < 120; i++) { const t0 = performance.now(); frame(0.5 + i / 60, qs); times.push(performance.now() - t0); }
    // (the GPU times, once the queries have their answers)
    const gpu: number[] = [];
    for (let wait = 0; wait < 50 && qs.length && !gl2.getQueryParameter(qs[qs.length - 1], gl2.QUERY_RESULT_AVAILABLE); wait++) await new Promise((ok) => setTimeout(ok, 20));
    const disjoint = timer ? p.gl.getParameter(timer.GPU_DISJOINT_EXT) : true;
    for (const q of qs) { if (!disjoint && gl2.getQueryParameter(q, gl2.QUERY_RESULT_AVAILABLE)) gpu.push(gl2.getQueryParameter(q, gl2.QUERY_RESULT) / 1e6); gl2.deleteQuery(q); }
    const so = [...times].sort((a, b) => a - b), go = gpu.sort((a, b) => a - b), mean = times.reduce((a, b) => a + b, 0) / times.length;
    runs.push({ config: c, rep: r, median: +so[60].toFixed(2), worst: +so[119].toFixed(2), sd: +Math.sqrt(times.reduce((a, b) => a + (b - mean) ** 2, 0) / times.length).toFixed(2), gpuMedian: go.length ? +go[Math.floor(go.length / 2)].toFixed(2) : null, gpuWorst: go.length ? +go[go.length - 1].toFixed(2) : null, size: [p.gl.drawingBufferWidth, p.gl.drawingBufferHeight], calls: p.renderer.info.render.calls, triangles: p.renderer.info.render.triangles });
  }
  return { runs, times, timer: !!timer };
}

/** T-940: a mixed field, &mix=a,b,... species, n instances on a 300 m square, each near within 60 m (a bush within 30
 * m) or far, one InstancedMesh a species, level and part; timed as bench() is. Also counts the textures it binds. */
async function benchMix() {
  const ids = params.get('mix')!.split(','), n = Number(params.get('n') ?? 3000);
  const p = plain(Number(params.get('pr') ?? 1.5), true, Number(params.get('w') ?? 1024), Number(params.get('h') ?? 768));
  await import('@foliage/three/extras');
  const [{ growGame }, { createGamePlant, bakeGamePlant }] = await Promise.all([import('@foliage/core/game'), import('@foliage/three/game')]);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(420, 420).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: 0x6f6a45 }));
  ground.receiveShadow = true;
  p.scene.add(ground);
  // (T-943: &levels=3 adds the detailed plant inside d0 metres, its bark's relief by &bark (fade by default) and its
  // bark pack unless &nopacks)
  const three = params.get('levels') === '3', relief = reliefOf('fade');
  let d0 = Number(params.get('d0') ?? 15);
  const sp: { recipe: Recipe; H: number; range: number; near: GP; far: GP; farLeaf?: boolean; cards?: GP; detailed?: Plant; ms: number }[] = [];
  type GP = Awaited<ReturnType<typeof bakeGamePlant>>['far'];
  for (const k of ids) sp.push(await (async () => {
    const key = Object.keys(files).find((f) => f.endsWith(`/${k}/recipe.json`))!;
    const recipe = normalise(JSON.parse(await files[key]()) as Recipe), full = grow({ ...recipe, detail: 1 });
    const t0 = performance.now();
    // (T-942: baked unless &painted; one species after another, as the bake draws with the page's renderer)
    const baked = params.has('painted') ? null : await bakeGamePlant(p.renderer, recipe, { from: full, ...bakeOpts() });
    const near = (baked?.near as GP | undefined) ?? createGamePlant(growGame(recipe, { level: 'near', quality: 'high', from: full }), recipe), far = (baked?.farForm === 'leaf' && baked.farLeaf ? baked.farLeaf as unknown as GP : undefined) ?? baked?.far ?? createGamePlant(growGame(recipe, { level: 'far', quality: 'high', from: full }), recipe);
    // (T-944: &ddetail=<0..1>, the detailed level grown at a lower detail, as the exporter's levels are (1, 0.4, 0.1))
    const dd = Number(params.get('ddetail') ?? 1);
    const detailed = three ? createPlant(dd < 1 ? grow({ ...recipe, detail: dd }) : full, recipe, { barkRelief: relief, bark: await packOf(recipe) }) : undefined;
    // (T-956: &farcards, the card far baked too, for a within-page variant 'far=cards')
    const cards = baked && baked.farForm === 'leaf' && params.has('farcards') ? baked.far : undefined;
    return { recipe, H: full.bounds.max[1], range: recipe.kind === 'bush' ? 30 : 60, near, far, farLeaf: baked?.farForm === 'leaf', ...(cards ? { cards } : {}), detailed, ms: performance.now() - t0 };
  })());
  // (T-947: &nearsp, the near level drawn as these species in the near form a variant names: the baked cards or the
  // leaf form at 12,000, 15,000 or 20,000 triangles; each its own InstancedMesh a part)
  const nearIds = (params.get('nearsp') ?? '').split(',').filter(Boolean), NF = ['cards', '12000', '15000', '20000'];
  let nearForm = 'cards';
  const nearSets: { forms: (GP | Plant)[]; inst: THREE.InstancedMesh[][]; count: number[]; recipe: Recipe; geo12: PlantGeometry; pre: THREE.InstancedMesh; pic?: THREE.InstancedMesh; vars: Map<string, VariantSet & { mesh: THREE.InstancedMesh }>; barks: Map<string, { mesh: THREE.InstancedMesh; bytes: number }>; bark: BarkTextures | null }[] = [];
  let liteOf: ((m: THREE.MeshStandardMaterial) => THREE.Material) | undefined, barkPic: ((r: Recipe) => THREE.Texture) | undefined, gt: typeof import('@foliage/three/game') | undefined;
  if (nearIds.length) {
    const lg = await import('@foliage/core/game'), lt = await import('@foliage/three/game');
    liteOf = lt.createLeafLiteMaterial; barkPic = lt.gameBarkTexture; gt = lt;
    const lb = (params.get('lbark') ?? 'detailed') as 'detailed' | 'picture';
    for (const k of nearIds) {
      const key = Object.keys(files).find((f) => f.endsWith(`/${k}/recipe.json`))!;
      const recipe = normalise(JSON.parse(await files[key]()) as Recipe), full = grow({ ...recipe, detail: 1 }), bark = await packOf(recipe);
      const i = ids.indexOf(k), cards = i >= 0 ? sp[i].near : (await bakeGamePlant(p.renderer, recipe, { from: full, ...bakeOpts() })).near;
      const geos = [12000, 15000, 20000].map((budget) => lg.growGameLeaf(recipe, { budget, from: full }));
      // (T-948: &nlf=lite|detailed, the leaf forms' leaf material; the cost study wears the detailed one and patches it)
      const forms: (GP | Plant)[] = [cards, ...geos.map((geo) => lt.createLeafNearPlant(geo, recipe, { plant: { bark }, bark: lb, leaf: (params.get('nlf') ?? 'lite') as 'lite' | 'detailed' }))];
      const inst = forms.map((g) => (g === cards ? [(g as GP).parts.bark, (g as GP).parts.leaves] : Object.values((g as Plant).parts).filter((m): m is THREE.Mesh => !!m)).map((m) => {
        const im = new THREE.InstancedMesh(m.geometry, m.material, n);
        im.customDepthMaterial = m.customDepthMaterial; im.castShadow = true; im.receiveShadow = m.receiveShadow; im.frustumCulled = false; im.count = 0;
        p.scene.add(im);
        return im;
      }));
      // (T-948: the 12k form's depth pre-pass mesh, drawn first, sharing its leaves' instances; hidden unless asked for)
      const lv12 = inst[1][inst[1].length - 1], pre = new THREE.InstancedMesh(lv12.geometry, lv12.material, n);
      pre.instanceMatrix = lv12.instanceMatrix; pre.renderOrder = -1; pre.castShadow = false; pre.frustumCulled = false; pre.visible = false; pre.count = 0;
      p.scene.add(pre);
      nearSets.push({ forms, inst, count: forms.map(() => 0), recipe, geo12: geos[0], pre, vars: new Map(), barks: new Map(), bark });
    }
  }
  const rng = createRandom(940, 'field');
  // (&at=x,z and &look=x,y,z: where the eye stands, 1.7 m up, and looks; &path=<m/s>: it walks toward the look point)
  const xz = (params.get('at') ?? '0,-100').split(',').map(Number), cam = new THREE.Vector3(xz[0], 1.7, xz[1]), look = new THREE.Vector3(...((params.get('look') ?? '0,6,0').split(',').map(Number) as [number, number, number]));
  const path = Number(params.get('path') ?? 0), fwd = look.clone().sub(cam).setY(0).normalize(), at0 = new THREE.Vector3();
  const q = new THREE.Quaternion(), sc = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const spots = Array.from({ length: n }, () => {
    const pos = new THREE.Vector3(rng.range(-150, 150), 0, rng.range(-150, 150)), k = rng.int(0, sp.length - 1);
    q.setFromAxisAngle(up, rng.range(0, Math.PI * 2)); sc.setScalar(rng.range(0.85, 1.15));
    return { k, m: new THREE.Matrix4().compose(pos, q.clone(), sc.clone()) };
  });
  // (T-944: &spot=dense|conifer, a second place to stand, found from the planting: on a 5 m grid within 90 m of the
  // middle, so there is forest beyond in every direction, the point with the most trees (dense) or the most conifers
  // (conifer) within 15 m, none nearer than 2 m; the eye looks toward their middle)
  const spotKind = params.get('spot');
  if (spotKind) {
    const con = new Set(['norway-spruce', 'scots-pine', 'douglas-fir', 'larch', 'juniper']);
    let best = -1;
    for (let x = -90; x <= 90; x += 5) for (let z = -90; z <= 90; z += 5) {
      let c = 0, near = false, sx = 0, sz = 0;
      for (const { k, m } of spots) {
        const dx = m.elements[12] - x, dz = m.elements[14] - z, d = Math.hypot(dx, dz);
        if (d < 2) near = true;
        if (d <= 15 && (spotKind !== 'conifer' || con.has(ids[k]))) { c++; sx += dx; sz += dz; }
      }
      if (!near && c > best) { best = c; cam.set(x, 1.7, z); look.set(x + (sx || 1), 4, z + (sz || 0)); }
    }
  }
  // (each species' levels, nearest first: [detailed,] near, far; each a list of parts)
  const meshesOf = (g: GP | Plant) => (g instanceof THREE.Group && 'parts' in g ? Object.values((g as unknown as { parts: Record<string, THREE.Mesh | undefined> }).parts).filter((m): m is THREE.Mesh => !!m) : []);
  const inst = sp.map((s) => [...(s.detailed ? [s.detailed] : []), s.near, s.far].map((g) => (s.detailed === g || (g === s.far && s.farLeaf) ? meshesOf(g) : [(g as GP).parts.bark, (g as GP).parts.leaves] as THREE.Mesh[]).map((m) => {
    const im = new THREE.InstancedMesh(m.geometry, m.material, n);
    im.customDepthMaterial = m.customDepthMaterial; im.castShadow = true; im.receiveShadow = m.receiveShadow; im.frustumCulled = false;
    p.scene.add(im);
    return im;
  })));
  // (T-944: for the shadow tests, each species' detailed parts again, casting no shadow (index 3), and its game-near
  // parts on layer 1, which only the sun's shadow camera draws (index 4): a stand-in shadow for detailed trees)
  if (three) {
    p.sun.shadow.camera.layers.enable(1);
    sp.forEach((s, k) => {
      inst[k][3] = inst[k][0].map((d) => { const im = new THREE.InstancedMesh(d.geometry, d.material, n); im.castShadow = false; im.receiveShadow = true; im.frustumCulled = false; im.name = d.name; p.scene.add(im); return im; });
      inst[k][4] = [s.near.parts.bark, s.near.parts.leaves].map((m) => { const im = new THREE.InstancedMesh(m.geometry, m.material, n); im.customDepthMaterial = m.customDepthMaterial; im.castShadow = true; im.frustumCulled = false; im.layers.set(1); p.scene.add(im); return im; });
    });
    // (the detailed parts' names, for &off)
    sp.forEach((s, k) => { const names = Object.entries((s.detailed as unknown as { parts: Record<string, THREE.Mesh | undefined> }).parts).filter(([, m]) => m).map(([nm]) => nm); inst[k][0].forEach((im, i) => { im.name = names[i]; }); inst[k][3].forEach((im, i) => { im.name = names[i]; }); });
  }
  // (T-956: &farcards, each species' card far on its own instances (index 5), drawn in place of its leaf far under a
  // variant with far=cards: the two far forms timed in one page)
  let farAlt = false;
  sp.forEach((s, k) => { if (s.cards) inst[k][5] = [s.cards.parts.bark, s.cards.parts.leaves].map((m) => { const im = new THREE.InstancedMesh(m.geometry, m.material, n); im.customDepthMaterial = m.customDepthMaterial; im.castShadow = true; im.receiveShadow = m.receiveShadow; im.frustumCulled = false; p.scene.add(im); return im; }); });
  p.camera.position.copy(cam); p.camera.lookAt(look);
  const shc = p.sun.shadow.camera;
  shc.left = shc.bottom = -60; shc.right = shc.top = 60; shc.far = 300; shc.updateProjectionMatrix();
  p.sun.target.position.set(0, 0, -60); p.sun.position.set(-40, 80, -90);
  const frustum = new THREE.Frustum(), pv = new THREE.Matrix4(), sphere = new THREE.Sphere(), at = new THREE.Vector3();
  let count = sp.map(() => [0, 0, 0, 0, 0, 0]);
  // (T-944: how detailed trees cast: 'all', 'none', 'proxy' (their game-near form casts for them) or a number N, only
  // those within N metres cast)
  let dshadow: string = params.get('dshadow') ?? 'all';
  // (every instance's level from its distance to the eye, each frame the eye moves: a hard swap, the instance moved from
  // one InstancedMesh to the next the frame it crosses d0 or the game range)
  const place = () => {
    p.camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(pv.multiplyMatrices(p.camera.projectionMatrix, p.camera.matrixWorldInverse));
    count = sp.map(() => [0, 0, 0, 0, 0, 0]);
    for (const ns of nearSets) ns.count.fill(0);
    const fi = NF.indexOf(nearForm);
    for (const { k, m } of spots) {
      at.setFromMatrixPosition(m);
      sphere.center.set(at.x, sp[k].H * 0.55, at.z); sphere.radius = sp[k].H * 0.7 + 1;
      if (!frustum.intersectsSphere(sphere)) continue;
      const d = at.distanceTo(p.camera.position), lv = sp[k].detailed ? (d <= d0 ? 0 : d <= sp[k].range ? 1 : 2) : d > sp[k].range ? 1 : 0;
      const put = (j: number) => { for (const im of inst[k][j]) im.setMatrixAt(count[k][j], m); count[k][j]++; };
      // (T-947: a near instance drawn as a near species' chosen form)
      if (nearSets.length && lv === (sp[k].detailed ? 1 : 0)) { const ns = nearSets[k % nearSets.length]; for (const im of ns.inst[fi]) im.setMatrixAt(ns.count[fi], m); ns.count[fi]++; continue; }
      if (lv === 0 && three && dshadow !== 'all' && (dshadow === 'none' || dshadow === 'proxy' || d > Number(dshadow))) { put(3); if (dshadow === 'proxy') put(4); } else put(farAlt && inst[k][5] && lv === (three ? 2 : 1) ? 5 : lv);
    }
    inst.forEach((s, k) => s.forEach((lv, j) => lv.forEach((im) => { im.count = count[k][j]; im.instanceMatrix.needsUpdate = true; })));
    for (const ns of nearSets) { ns.inst.forEach((parts, f) => parts.forEach((im) => { im.count = ns.count[f]; im.instanceMatrix.needsUpdate = true; })); ns.pre.count = ns.count[1]; if (ns.pic) ns.pic.count = ns.count[1]; for (const b of ns.barks.values()) b.mesh.count = ns.count[1]; for (const v of ns.vars.values()) v.mesh.count = ns.count[1]; }
  };
  place();
  // (empty levels are not drawn: three skips an InstancedMesh of count 0)
  // (T-943: a level's instances, main-pass triangles and draw calls, named nearest first)
  const levelStats = () => (three ? ['detailed', 'near', 'far', 'detailed, casting no shadow', 'shadow stand-in', 'far cards'] : ['near', 'far', '', '', '', 'far cards']).map((name, j) => {
    let instances = 0, triangles = 0, calls = 0;
    inst.forEach((s, k) => { const c = count[k][j]; instances += c; for (const im of s[j] ?? []) if (c && im.visible) { calls++; triangles += c * (im.geometry.index ? im.geometry.index.count / 3 : 0); } });
    if (name === 'near') for (const ns of nearSets) ns.inst.forEach((parts, f) => { const c = ns.count[f]; instances += c; for (const im of parts) if (c && im.visible) { calls++; triangles += c * (im.geometry.index ? im.geometry.index.count / 3 : 0); } });
    return { level: name, instances, triangles, calls };
  }).filter((l, j) => (j < 3 && l.level) || l.instances);
  // (T-944: the detailed instances by species: count and main-pass triangles)
  const speciesStats = () => three ? sp.map((_s, k) => ({ id: ids[k], instances: count[k][0] + count[k][3], triangles: (count[k][0] + count[k][3]) * inst[k][0].reduce((a, im) => a + (im.geometry.index ? im.geometry.index.count / 3 : 0), 0) })).filter((x) => x.instances) : [];
  // (T-944: a variant, from &v=<name>:<key=value>|<key=value>...; keys: only=detailed|near|far|none (the other levels
  // hidden), off=<part>,<part> (detailed parts hidden), d0=<m>, dshadow=all|none|proxy|<m>, flat=1 (detailed leaves in a
  // flat unlit alpha-tested material, no wind), sp=<id> (only that species' detailed trees drawn), freeze=1 (the shadow
  // map drawn once and kept: the shadow pass's cost taken out))
  const flatOf = new Map<THREE.Material, THREE.Material>();
  // (T-956: a lite leaf material with its highlight compiled out: the define its blocks hang on left out)
  const matteOf = new Map<THREE.Material, THREE.Material>();
  const matte = (m: THREE.Material) => {
    if (!matteOf.has(m)) {
      const c = m.clone(), ob = m.onBeforeCompile, key = m.customProgramCacheKey();
      c.onBeforeCompile = (sh, r) => { ob.call(c, sh, r); sh.fragmentShader = sh.fragmentShader.replace('#define FW_LITE_GLOSS\n', ''); };
      c.customProgramCacheKey = () => `${key}-t956matte`;
      c.userData = m.userData;
      matteOf.set(m, c);
    }
    return matteOf.get(m)!;
  };
  const apply = (spec: string) => {
    const o = Object.fromEntries(spec.split('|').filter(Boolean).map((kv) => kv.split('=') as [string, string]));
    d0 = Number(o.d0 ?? params.get('d0') ?? 15); dshadow = o.dshadow ?? params.get('dshadow') ?? 'all';
    nearForm = o.near ?? 'cards';
    farAlt = o.far === 'cards';
    // (T-956: gloss=0, the near leaves of glossy species in the lite material without its highlight, to time it)
    inst.forEach((lv) => { const im = lv[three ? 1 : 0]?.[1]; if (!im) return; const m0 = [...matteOf.entries()].find(([, c]) => c === im.material)?.[0] ?? im.material as THREE.Material; im.material = o.gloss === '0' && (m0.userData.lite as Record<string, unknown> | undefined)?.uLiteSpec ? matte(m0) : m0; });
    for (const ns of nearSets) for (const parts of ns.inst) for (const im of parts) im.visible = !o.only || o.only === 'near';
    // (T-948: lv=<name>, the 12k form's leaves in a variant of the detailed leaf material (leaf-cost.ts); nb=1 its bark hidden)
    for (const ns of nearSets) {
      // (each variant its own InstancedMesh on the 12k leaves' geometry and instances, shown in place of them)
      const name = o.lv ?? 'base', plant = ns.forms[1] as Plant, [bk, lf] = [ns.inst[1][0], ns.inst[1][ns.inst[1].length - 1]];
      if (!ns.vars.has(name)) {
        const v = leafVariant(name, ns.recipe, plant, ns.geo12, liteOf), mesh = new THREE.InstancedMesh(lf.geometry, v.material, n);
        mesh.instanceMatrix = lf.instanceMatrix; mesh.customDepthMaterial = lf.customDepthMaterial; mesh.frustumCulled = false; mesh.count = lf.count;
        mesh.receiveShadow = v.receive; mesh.castShadow = v.cast;
        p.scene.add(mesh);
        ns.vars.set(name, { ...v, mesh });
      }
      const near = lf.visible;
      for (const [k, v] of ns.vars) { v.mesh.visible = near && k === name; v.mesh.renderOrder = o.lo ? -1 : 0; }
      lf.visible = false;
      const v = ns.vars.get(name)!;
      bk.castShadow = v.cast;
      // (pb=1: the bark in the game tier's tiling bark picture, a plain material, on its own mesh over the same instances)
      if (!ns.pic) {
        const m = addWind(new THREE.MeshStandardMaterial({ map: barkPic!(ns.recipe), metalness: 0, roughness: 0.92 }), plant.wind, windSettingsOf(ns.geo12, ns.recipe));
        m.customProgramCacheKey = () => 't948-barkpic';
        ns.pic = new THREE.InstancedMesh(bk.geometry, m, n);
        Object.assign(ns.pic, { instanceMatrix: bk.instanceMatrix, customDepthMaterial: bk.customDepthMaterial, frustumCulled: false, castShadow: true, receiveShadow: true });
        p.scene.add(ns.pic);
      }
      ns.pic.count = bk.count;
      ns.pic.visible = near && !!o.pb && !o.nb && !o.bv;
      if (o.nb || o.pb || o.bv) bk.visible = false;
      // (T-951: bv=<variant>, the 12k form's bark on its own mesh over the same instances: b1024 / b512, baked from the
      // detailed bark at that atlas size; b1024nb, mip bias 0; b1024nn, no surface picture; b1024lam, the atlas's colour
      // alone in a Lambert material; pic, the old tiling picture; det, the detailed bark, relief off)
      if (o.bv && !ns.barks.has(o.bv)) {
        const v = o.bv, base = v.startsWith('b1024') ? 'b1024' : v;
        const make = (bark: 'baked' | 'picture' | 'detailed', barkSize?: number) => gt!.createLeafNearPlant(ns.geo12, ns.recipe, { plant: { bark: ns.bark }, bark, renderer: p.renderer, barkSize });
        if (!ns.barks.has(base)) {
          const pl = base === 'b1024' ? make('baked', 1024) : base === 'b512' ? make('baked', 512) : base === 'pic' ? make('picture') : make('detailed');
          const m = pl.parts.bark!, a = (m.material as THREE.Material).userData.barkAtlas as { bytes: number } | undefined;
          const im = new THREE.InstancedMesh(m.geometry, m.material, n);
          Object.assign(im, { instanceMatrix: bk.instanceMatrix, customDepthMaterial: bk.customDepthMaterial, frustumCulled: false, castShadow: true, receiveShadow: true });
          p.scene.add(im);
          const tb = (m.material as THREE.MeshStandardMaterial).map?.image as { width: number; height: number } | undefined;
          ns.barks.set(base, { mesh: im, bytes: a?.bytes ?? (base === 'pic' && tb ? Math.round(tb.width * tb.height * 4 * 4 / 3) : 0) });
        }
        if (v !== base) {
          const b = ns.barks.get(base)!, a = (b.mesh.material as THREE.Material).userData.barkAtlas;
          const mat = v === 'b1024lam' ? addWind(new THREE.MeshLambertMaterial({ map: a.colour }), plant.wind, windSettingsOf(ns.geo12, ns.recipe))
            : gt!.barkAtlasMaterial(a, plant.wind, windSettingsOf(ns.geo12, ns.recipe), v === 'b1024nb' ? { bias: 0 } : { normal: false });
          if (v === 'b1024lam') mat.customProgramCacheKey = () => 't951-bark-lambert';
          const im = new THREE.InstancedMesh(b.mesh.geometry, mat, n);
          Object.assign(im, { instanceMatrix: bk.instanceMatrix, customDepthMaterial: bk.customDepthMaterial, frustumCulled: false, castShadow: true, receiveShadow: true });
          p.scene.add(im);
          ns.barks.set(v, { mesh: im, bytes: b.bytes });
        }
      }
      for (const [k, b] of ns.barks) { b.mesh.visible = near && k === o.bv && !o.nb; b.mesh.count = bk.count; }
      ns.pre.visible = !!v.prepass && near;
      if (v.prepass) ns.pre.material = v.prepass;
    }
    place();
    const off = new Set((o.off ?? '').split(',').filter(Boolean)), lvOf = (j: number) => (j === 5 ? 'far' : three ? ['detailed', 'near', 'far', 'detailed', 'detailed'][j] : ['near', 'far'][j]);
    inst.forEach((s, k) => s.forEach((lv, j) => lv.forEach((im) => {
      const isD = three && (j === 0 || j === 3);
      im.visible = (!o.only || o.only === lvOf(j)) && !(isD && off.has(im.name)) && !(isD && o.sp && o.sp !== ids[k]);
      if (isD && im.name === 'leaves') {
        const m0 = (flatOf.size && [...flatOf.entries()].find(([, f]) => f === im.material)?.[0]) || im.material as THREE.Material;
        if (o.flat && !flatOf.has(m0)) { const sm = m0 as THREE.MeshStandardMaterial; flatOf.set(m0, new THREE.MeshBasicMaterial({ map: sm.map, alphaTest: 0.5, side: THREE.DoubleSide, color: 0x6a8a4a })); }
        im.material = o.flat ? flatOf.get(m0)! : m0;
      }
    })));
    ground.visible = true;
    p.renderer.shadowMap.autoUpdate = !o.freeze;
    // (frozen: the map last drawn is kept and the shadow pass is not drawn at all)
    p.renderer.shadowMap.needsUpdate = false;
  };
  // (T-943: the timing is timeRuns', T-942's own, shared with the trunk view)
  await p.renderer.compileAsync(p.scene, p.camera);
  const stepT = (t: number) => {
    sp.forEach((s) => { s.near.update(t, 0.35); s.far.update(t, 0.35); s.detailed?.update(t, 0.35); });
    for (const ns of nearSets) for (const g of ns.forms) g.update(t, 0.35);
    if (path) { p.camera.position.copy(cam).addScaledVector(fwd, t * path); p.camera.lookAt(at0.copy(look).addScaledVector(fwd, t * path)); place(); }
  };
  // (T-944: &v=a:...;b:... times each variant in this one page, a rep of each in turn, the order reversed every other
  // rep, so a drift in the machine falls on all of them alike; the last variant is left applied for the picture)
  const variants = (params.get('v') ?? '').split(';').filter(Boolean).map((x) => { const i = x.indexOf(':'); return i < 0 ? { name: x, spec: '' } : { name: x.slice(0, i), spec: x.slice(i + 1) }; });
  const vres: Record<string, unknown>[] = [];
  if (variants.length) {
    // (the variants interleaved frame by frame, T-944: in each timed round every variant draws one frame, the order
    // turned by one each round, so anything else on the machine falls on all of them alike; per size and rep, each
    // variant's 120 frames give its medians, as timeRuns' do. Sizes alternate as in timeRuns.)
    const reps = Number(params.get('reps') ?? 1), gl2 = p.gl as WebGL2RenderingContext, px = new Uint8Array(4);
    const timer = p.gl.getExtension('EXT_disjoint_timer_query_webgl2') as { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
    const configs = (params.get('runs') ?? '1024x768@1.5').split(','), V = variants.length;
    for (let r = 0; r < reps; r++) for (const c of (r % 2 ? [...configs].reverse() : configs)) {
      const [wh, pr] = c.split('@'), [w0, h0] = wh.split('x').map(Number);
      p.renderer.setPixelRatio(Number(pr)); p.renderer.setSize(w0, h0); p.camera.aspect = w0 / h0; p.camera.updateProjectionMatrix();
      for (const v of variants) { apply(v.spec); await p.renderer.compileAsync(p.scene, p.camera); for (let i = 0; i < 10; i++) { stepT(i / 60); p.renderer.render(p.scene, p.camera); p.gl.readPixels(0, 0, 1, 1, p.gl.RGBA, p.gl.UNSIGNED_BYTE, px); } }
      const times = variants.map(() => [] as number[]), qs = variants.map(() => [] as WebGLQuery[]);
      for (let i = 0; i < 120; i++) for (let j = 0; j < V; j++) {
        const vi = (i + j) % V;
        apply(variants[vi].spec);
        const t0 = performance.now();
        stepT(0.5 + i / 60);
        const q = timer ? gl2.createQuery() : null;
        if (q) gl2.beginQuery(timer!.TIME_ELAPSED_EXT, q);
        p.renderer.render(p.scene, p.camera);
        if (q) { gl2.endQuery(timer!.TIME_ELAPSED_EXT); qs[vi].push(q); }
        p.gl.readPixels(0, 0, 1, 1, p.gl.RGBA, p.gl.UNSIGNED_BYTE, px);
        times[vi].push(performance.now() - t0);
      }
      const last = qs[(119 + V - 1) % V];
      for (let wait = 0; wait < 50 && last.length && !gl2.getQueryParameter(last[last.length - 1], gl2.QUERY_RESULT_AVAILABLE); wait++) await new Promise((ok) => setTimeout(ok, 20));
      const disjoint = timer ? p.gl.getParameter(timer.GPU_DISJOINT_EXT) : true;
      variants.forEach((v, vi) => {
        const gpu: number[] = [];
        for (const q of qs[vi]) { if (!disjoint && gl2.getQueryParameter(q, gl2.QUERY_RESULT_AVAILABLE)) gpu.push(gl2.getQueryParameter(q, gl2.QUERY_RESULT) / 1e6); gl2.deleteQuery(q); }
        const so = [...times[vi]].sort((a, b) => a - b), go = gpu.sort((a, b) => a - b), mean = so.reduce((a, b) => a + b, 0) / so.length;
        apply(v.spec);
        p.renderer.render(p.scene, p.camera);
        vres.push({ variant: v.name, rep: r, levels: levelStats(), species: speciesStats(), runs: [{ config: c, rep: r, median: +so[60].toFixed(2), worst: +so[119].toFixed(2), sd: +Math.sqrt(so.reduce((a, b) => a + (b - mean) ** 2, 0) / so.length).toFixed(2), gpuMedian: go.length ? +go[Math.floor(go.length / 2)].toFixed(2) : null, gpuWorst: go.length ? +go[go.length - 1].toFixed(2) : null, calls: p.renderer.info.render.calls, triangles: p.renderer.info.render.triangles }] });
      });
    }
    apply(params.get('show') ? variants.find((v) => v.name === params.get('show'))?.spec ?? '' : variants[variants.length - 1].spec);
  }
  const { runs, times } = variants.length ? { runs: [], times: Array(120).fill(0) as number[] } : await timeRuns(p, stepT, undefined, false, place);
  if (variants.length) { p.renderer.shadowMap.needsUpdate = true; stepT(2); p.renderer.render(p.scene, p.camera); }
  const sorted = [...times].sort((a, b) => a - b), info = p.renderer.info;
  // (the textures the field binds: each species' leaf atlas (shared by near and far) and its two bark pictures)
  const tex = new Set<THREE.Texture>();
  for (const s of sp) for (const g of [s.near, s.far]) for (const m of [(g as unknown as { parts: Record<string, THREE.Mesh> }).parts.bark, (g as unknown as { parts: Record<string, THREE.Mesh> }).parts.leaves]) { if (!m) continue; const mm = m.material as THREE.MeshStandardMaterial; for (const t of [mm.map, mm.normalMap]) if (t) tex.add(t); }
  let bytes = 0;
  for (const t of tex) { const im = t.image as { width: number; height: number }; bytes += im.width * im.height * 4 * (4 / 3); }
  // (T-956: the card far's own textures, where it is a variant beside the leaf far: not in `bytes`, which counts the
  // default far's)
  let cardsBytes = 0;
  for (const s of sp) if (s.cards) for (const m of [s.cards.parts.bark, s.cards.parts.leaves]) { const mm = m?.material as THREE.MeshStandardMaterial | undefined; for (const t of [mm?.map, mm?.normalMap]) if (t && !tex.has(t)) { const im = t.image as { width: number; height: number }; cardsBytes += im.width * im.height * 4 * (4 / 3); } }
  const levels = levelStats();
  // (T-947: each near form's textures, over the near species)
  const nearTex = nearSets.length ? NF.map((f, i) => { const g = new THREE.Group(); for (const ns of nearSets) g.add(...ns.forms[i].children.map((c) => c.clone())); return { form: f, ...textureBytes(g) }; }) : undefined;
  W.__bench = { mode: 'mix', cardsMB: cardsBytes ? +(cardsBytes / 1048576).toFixed(1) : undefined, nearsp: nearIds.length ? nearIds : undefined, nearTex, barkMB: nearSets.map((ns) => Object.fromEntries([...ns.barks].map(([k, b]) => [k, +(b.bytes / 1048576).toFixed(2)]))), variants: vres.length ? vres : undefined, speciesDetailed: speciesStats(), cam: cam.toArray(), look: look.toArray(), species: ids.length, n, near: levels[levels.length - 2].instances, far: levels[levels.length - 1].instances, levels, relief: three ? relief : undefined, d0: three ? d0 : undefined, median: +sorted[60].toFixed(2), worst: +sorted[119].toFixed(2), calls: info.render.calls, triangles: info.render.triangles, textures: tex.size, textureMB: +(bytes / 1048576).toFixed(1), gpuTextures: info.memory.textures, growMs: sp.map((s) => Math.round(s.ms)), runs, timer: !!p.gl.getExtension('EXT_disjoint_timer_query_webgl2'), size: [p.gl.drawingBufferWidth, p.gl.drawingBufferHeight], gpu: p.gpu };
  if (!params.has('quiet')) {
    const box = document.createElement('div');
    box.id = 'bench';
    box.textContent = [...levels.map((l) => `${l.level}: ${l.instances} instances, ${l.triangles.toLocaleString('en')} triangles, ${l.calls} draw calls (main pass)`), `all passes: ${info.render.calls} draw calls, ${info.render.triangles.toLocaleString('en')} triangles`, `frame ${sorted[60].toFixed(2)} ms median`].join('\n');
    document.body.appendChild(box);
  }
  W.__ready = true;
}

(params.has('nearsheet') ? nearSheet() : params.has('leafsheet') ? leafSheet() : params.has('trunk') ? trunkView() : params.has('mix') ? benchMix() : params.has('bench') ? bench() : params.has('sil') ? silhouette() : compare()).catch((e) => { W.__error = String(e?.stack ?? e); W.__ready = true; });
