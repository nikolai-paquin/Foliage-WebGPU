// The detailed bark's cost and its cheap game form (T-962), a bench page beside game.html:
//   /bark.html?trunk=<id>&dist=1.2&bark=full|none|fade|game|game-none|game-fade   one tree's trunk from dist metres at
//          eye height, its leaves hidden (&leaves keeps them); &bench times it; &cost=1 times the bark's pieces each
//          switched off in turn in a patched copy of the detailed material (the detailed program's own text is never
//          touched), every variant drawn in turn within each frame so machine load falls on all alike
//   /bark.html?forest=<id>,<id>,..&n=16&d0=15   a stand of n detailed trees seen from among them; within d0 metres the
//          detailed plant, beyond it the game's leaf near form; &bench times full / none / game bark at d0 15 and 8 in
//          turn (and the game bark drawn before the leaves, to measure the order)
//   &runs=WxH@pr,..  &reps=3  &nopack (no scanned bark packs)  &surface (T-969): dist from the bark, not the axis
//   /bark.html?stall=<id>,<id>,..[&prep] (T-969): a stand of baked-bark trees' first frames (see stallView)
//   &gcost=1 (T-969): the baked bark's per-pixel layers each switched off in turn, timed as &cost
//   &tile=512 &nohex (T-967): the baked tile's size; its plain, repeating read
//   &probe=albedo|cav|normal|direct|indirect|spec (T-967): one term of the bark's shading drawn in place of its lit
//          colour, the same term from the detailed and the baked bark, so the two can be compared pixel for pixel
import * as THREE from 'three';
import { grow, normalise, type Recipe } from '@foliage/core';
import { createPlant, loadBarkPack, type Plant, type BarkRelief, type BarkTextures, type PlantOptions } from '@foliage/three';
import { useGameBark, gameBarkTile, prepareGameBark, type BarkTile } from '../../../packages/three/src/game-detailed-bark';
import { timeStates } from './game-load';

useGameBark();
const params0 = new URLSearchParams(location.search);
// (&tile=512 the baked tile's size; &nohex its plain, repeating read)
if (params0.get('tile')) gameBarkTile.size = Number(params0.get('tile'));
if (params0.has('nohex')) gameBarkTile.hex = false;
const params = new URLSearchParams(location.search);
const files = import.meta.glob('../../../plants/*/*/recipe.json', { query: '?raw', import: 'default' }) as Record<string, () => Promise<string>>;
const W = window as unknown as Record<string, unknown>;

async function recipeOf(id: string) {
  const key = Object.keys(files).find((k) => k.endsWith(`/${id}/recipe.json`));
  if (!key) throw new Error(`no plant ${id}`);
  return normalise(JSON.parse(await files[key]()) as Recipe);
}
const packOf = (r: Recipe): Promise<BarkTextures | null> => {
  const name = r.surface.barkPack;
  return !name || name === 'none' || params.has('nopack') ? Promise.resolve(null) : loadBarkPack(`${import.meta.env.BASE_URL}bark`, name).catch(() => null);
};

function stage(W0 = 1024, H0 = 768, pr = 1.5) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(pr); renderer.setSize(W0, H0);
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
  document.getElementById('stage')!.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x9fb6cc);
  scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x5a5040, 1.3));
  const sun = new THREE.DirectionalLight(0xfff0d8, 2.4);
  sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.04;
  scene.add(sun, sun.target);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: 0x6f6a45 }));
  ground.receiveShadow = true; scene.add(ground);
  const camera = new THREE.PerspectiveCamera(50, W0 / H0, 0.05, 600);
  const gl = renderer.getContext() as WebGL2RenderingContext, dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const gpu = dbg ? `${gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)}` : String(gl.getParameter(gl.RENDERER));
  return { renderer, scene, sun, camera, gl, gpu };
}
type Stage = ReturnType<typeof stage>;
const gpuOn = params.has('gpu');
/** &gpu (T-1117a): the same set-up drawn by three.js's WebGPURenderer, with the port's materials and the game tier's
 * hooks (tsl/game.ts); null where WebGPU is missing. `gl` is null on it: the timings and the mean read need WebGL. */
async function stageGPU(W0 = 1024, H0 = 768, pr = 1.5): Promise<Stage | null> {
  const g = await import('@foliage/three/gpu'), w = await import('three/webgpu');
  if (!(await g.webgpuAvailable())) return null;
  const renderer = new w.WebGPURenderer({ antialias: true, powerPreference: 'high-performance' });
  await renderer.init();
  if (!(renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend) return null;
  g.ownOutput(renderer, THREE.NoToneMapping); /* (no tone mapping on this page, as on WebGL) */ g.registerGPU();
  (await import('@foliage/three/gpu')).registerGameGPU();
  renderer.setPixelRatio(pr); renderer.setSize(W0, H0);
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
  document.getElementById('stage')!.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  // (a plain colour background reaches the canvas unconverted under WebGPU: given as its sRGB numbers)
  scene.background = new THREE.Color().setRGB(0x9f / 255, 0xb6 / 255, 0xcc / 255, THREE.LinearSRGBColorSpace);
  scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x5a5040, 1.3));
  const sun = new THREE.DirectionalLight(0xfff0d8, 2.4);
  sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.04;
  scene.add(sun, sun.target);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200).rotateX(-Math.PI / 2), g.withOutput(new w.MeshLambertNodeMaterial({ color: 0x6f6a45 })) as unknown as THREE.Material);
  ground.receiveShadow = true; scene.add(ground);
  const camera = new THREE.PerspectiveCamera(50, W0 / H0, 0.05, 600);
  // (anything still classic is swapped for its plain stand-in before each draw)
  const render = renderer.render.bind(renderer);
  (renderer as unknown as { render: (s: THREE.Scene, c: THREE.Camera) => void }).render = (s, c) => { g.adoptPlain(renderer, s); render(s, c); };
  W.__gpu = true;
  return { renderer: renderer as unknown as THREE.WebGLRenderer, scene, sun, camera, gl: null as unknown as WebGL2RenderingContext, gpu: 'WebGPU' };
}

const reliefOf = (b: string): { relief?: BarkRelief; quality?: 'baked' } => {
  const [q, r] = b.startsWith('game') ? ['baked' as const, b.slice(5) || 'full'] : [undefined, b];
  return { quality: q, relief: r === 'fade' ? { near: 3, far: 8 } : (r as 'full' | 'none') };
};

/** Variants timed in turn within every frame: `apply(i)` sets variant i up before its draw. GPU time by timer query,
 * per size of &runs, &reps over, each after a 30-frame warm-up of all variants, 60 frames timed. */
async function timeVariants(p: Stage, names: string[], apply: (i: number) => void, onSize?: () => void) {
  const gl = p.gl, px = new Uint8Array(4);
  const timer = gl.getExtension('EXT_disjoint_timer_query_webgl2') as { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
  const configs = (params.get('runs') ?? '1024x768@1.5').split(','), reps = Number(params.get('reps') ?? 3);
  const out: Record<string, unknown>[] = [];
  for (let r = 0; r < reps; r++) for (const c of r % 2 ? [...configs].reverse() : configs) {
    const [wh, pr] = c.split('@'), [w0, h0] = wh.split('x').map(Number);
    p.renderer.setPixelRatio(Number(pr)); p.renderer.setSize(w0, h0); p.camera.aspect = w0 / h0; p.camera.updateProjectionMatrix();
    onSize?.();
    const qs: WebGLQuery[][] = names.map(() => []), cpu: number[][] = names.map(() => []), calls: number[] = [], tris: number[] = [];
    for (let f = 0; f < 90; f++) for (let k = 0; k < names.length; k++) {
      const i = f % 2 ? names.length - 1 - k : k;
      apply(i);
      const q = f >= 30 && timer ? gl.createQuery() : null, t0 = performance.now();
      if (q) gl.beginQuery(timer!.TIME_ELAPSED_EXT, q);
      p.renderer.render(p.scene, p.camera);
      if (q) { gl.endQuery(timer!.TIME_ELAPSED_EXT); qs[i].push(q); }
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      if (f >= 30) cpu[i].push(performance.now() - t0);
      calls[i] = p.renderer.info.render.calls; tris[i] = p.renderer.info.render.triangles;
    }
    for (let wait = 0; wait < 100 && timer && !gl.getQueryParameter(qs[0][qs[0].length - 1], gl.QUERY_RESULT_AVAILABLE); wait++) await new Promise((ok) => setTimeout(ok, 20));
    const disjoint = timer ? gl.getParameter(timer.GPU_DISJOINT_EXT) : true;
    names.forEach((name, i) => {
      const g: number[] = [];
      for (const q of qs[i]) { if (!disjoint && gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) g.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6); gl.deleteQuery(q); }
      g.sort((a, b) => a - b); const cs = cpu[i].sort((a, b) => a - b);
      out.push({ config: c, rep: r, variant: name, gpu: g.length ? +g[g.length >> 1].toFixed(3) : null, cpu: +cs[cs.length >> 1].toFixed(2), calls: calls[i], triangles: tris[i] });
    });
  }
  return out;
}

// The bark's pieces, each switched off in a patched copy of the detailed material (relief none unless named). Each is
// a text replacement in the copy's fragment shader; a patch that finds nothing to replace is reported as such.
const PIECES: Record<string, [string | RegExp, string][]> = {
  base: [],
  shadowtaps: [['l.color *= barkShadow(l.direction);', '']],
  heights: [['hv = barkHt(qq, lod);', 'hv = 0.5;']],
  normal: [[/#define FW_NS \d/, '#define FW_NS 1']],
  octaves: [['float fwF(float f) { return 1.0 - smoothstep(0.3, 0.6, gFp * f); }', 'float fwF(float f) { return 0.0; }']],
  lichen: [['if (gLich > 0.0) {', 'if (false) {'], [/gLich = lichenAt\([^;]*;/g, 'gLich = 0.0;']],
  moss: [['gMossM = mossMask(vBarkRest.xyz, normalize(vBarkObjN), 0.0);', 'gMossM = 0.0;']],
  weather: [['vec3 wt = barkWeather(ang, mw);', 'vec3 wt = vec3(0.5);'], ['if (wc > 0.002) wt = mix(', 'if (false) wt = mix(']],
  foot: [['float ft = fwMn(fq * 0.9) + 0.5 * fwMn(fq * 2.6 + 3.0);', 'float ft = 0.5;'], ['(fwMn(fq * 7.0 + 9.0) - 0.5)', '0.0']],
  lights: [[/for \(int i = 0; i < gLn \+ gZ; i\+\+\) \{[^}]*\}/, '']],
};
function pieceMaterial(base: THREE.Material, name: string, found: Record<string, number>) {
  const c = base.clone(), before = base.onBeforeCompile, key = base.customProgramCacheKey();
  c.onBeforeCompile = (s, r) => {
    before.call(c, s, r);
    let n = 0;
    for (const [a, b] of PIECES[name] ?? []) { const was = s.fragmentShader; s.fragmentShader = s.fragmentShader.replace(a, b); if (was !== s.fragmentShader) n++; }
    found[name] = n;
  };
  c.customProgramCacheKey = () => `${key}-piece-${name}`;
  return c;
}

// The baked bark's per-pixel layers, each switched off in a patched copy of the cheap material (T-969, &gcost=1):
// what each costs is the difference from 'game'.
const GAME_PIECES: Record<string, [string | RegExp, string][]> = {
  hex: [['#define FW_HEX\n', '']],
  shadow: [['l.color *= gameShadow(l.direction);', '']],
  joint: [['if (tw > 0.05 && tw < 0.95) {', 'if (false) {']],
  sun: [['col = mix(col, vec3(dot(col, vec3(0.45, 0.4, 0.15))) * 1.08, 0.25 * sun);', '']],
  weather: [[/vec3 wt = vec3\(fwN[^;]*;/, 'vec3 wt = vec3(0.5, 1.0, 0.0);']],
  skin: [["#ifdef FW_SKIN\n  // (beech's", "#ifdef FW_SKIN_OFF\n  // (beech's"]],
  papery: [['#if FW_BARK == 2\n  // (papery', '#if FW_BARK == 99\n  // (papery']],
  foot: [['float gy = vBarkRest.y / max(vBarkStem.y, 0.004), soil = 1.0 - smoothstep(0.0, 0.5, gy);', 'float gy = 9.0, soil = 0.0;']],
  moss: [['float mM = mossMask(vBarkRest.xyz, on, 0.0);', 'float mM = 0.0;']],
  lichen: [['if (uLichen > 0.0) {\n#ifdef FW_SCAN', 'if (false) {\n#ifdef FW_SCAN']],
};
function gamePieceMaterial(base: THREE.Material, name: string, found: Record<string, number>) {
  const c = base.clone(), before = base.onBeforeCompile, key = base.customProgramCacheKey();
  Object.assign(c.userData, base.userData);
  c.onBeforeRender = base.onBeforeRender;
  c.onBeforeCompile = (s, r) => {
    before.call(c, s, r);
    let n = 0;
    for (const [a, b] of GAME_PIECES[name] ?? []) { const was = s.fragmentShader; s.fragmentShader = s.fragmentShader.replace(a, b); if (was !== s.fragmentShader) n++; }
    found[name] = n;
  };
  c.customProgramCacheKey = () => `${key}-gpiece-${name}`;
  return c;
}

// The shading terms &probe draws (T-967): the detailed bark's expression, then the baked bark's.
const PROBES: Record<string, [string, string]> = {
  albedo: ['diffuseColor.rgb', 'diffuseColor.rgb'], cav: ['vec3(gBarkCav)', 'vec3(gCav)'], normal: ['normal * 0.5 + 0.5', 'normal * 0.5 + 0.5'],
  direct: ['reflectedLight.directDiffuse', 'reflectedLight.directDiffuse'], indirect: ['reflectedLight.indirectDiffuse', 'reflectedLight.indirectDiffuse'],
  spec: ['reflectedLight.directSpecular + reflectedLight.indirectSpecular', 'reflectedLight.directSpecular + reflectedLight.indirectSpecular'],
};
function probeMaterial(m: THREE.Material, name: string) {
  const before = m.onBeforeCompile, key = m.customProgramCacheKey(), e = PROBES[name][m.userData.barkGame ? 1 : 0];
  m.onBeforeCompile = (s, r) => {
    before.call(m, s, r);
    s.fragmentShader = s.fragmentShader.replace('#include <opaque_fragment>', `#include <opaque_fragment>\ngl_FragColor = vec4(${e}, 1.0);`);
  };
  m.customProgramCacheKey = () => `${key}-probe-${name}`;
}

/** One tree's trunk from &dist metres (see the file's head). */
async function trunkView() {
  // (T-1130: with no &trunk, oak, so the bare page (and its &gpu) draws a tree rather than failing on a missing id)
  const id = params.get('trunk') ?? 'oak', recipe = await recipeOf(id);
  // (a tree with growth on it, or a rare tree feature, needs the add-on)
  if (recipe.epiphytes?.length || id.startsWith('mossy')) await import('@foliage/three/extras');
  const p = gpuOn ? await stageGPU(Number(params.get('w') ?? 1024), Number(params.get('h') ?? 768), Number(params.get('pr') ?? 1.5)) : stage(Number(params.get('w') ?? 1024), Number(params.get('h') ?? 768), Number(params.get('pr') ?? 1.5));
  if (!p) { document.getElementById('stage')!.textContent = 'WebGPU is not available.'; W.__gpu = false; W.__ready = true; return; }
  const full = grow({ ...recipe, detail: 1 }), bark = await packOf(recipe), d = Number(params.get('dist') ?? 1.2), eye = Number(params.get('eye') ?? 1.5);
  // (&surface, T-969: dist from the bark, not the trunk's axis; a redwood's trunk is wider than 1.2 m, so from its
  // axis the eye stood inside it and nothing was drawn. The trunk's radius at eye height from the bark mesh)
  let r0 = 0;
  if (params.has('surface')) {
    const pos = full.parts.bark?.positions;
    if (pos) for (let i = 0; i < pos.length; i += 3) { const h = Math.hypot(pos[i], pos[i + 2]); if (Math.abs(pos[i + 1] - eye) < 0.15 && h < 5) r0 = Math.max(r0, h); }
  }
  const make = (b: string) => {
    const { relief, quality } = reliefOf(b), t = createPlant(full, recipe, { bark, barkRelief: relief, barkQuality: quality } as PlantOptions);
    t.position.set(0, 0, -(d + r0)); t.rotation.y = Number(params.get('turn') ?? 0) * Math.PI / 180;
    if (!params.has('leaves')) for (const [k, m] of Object.entries(t.parts)) if (k !== 'bark' && m) m.visible = false;
    return t;
  };
  p.camera.position.set(0, eye, 0); p.camera.lookAt(0, eye, -1);
  p.sun.position.set(-50, 18, 40); p.sun.target.position.set(0, 0, -8);
  const sc = p.sun.shadow.camera; sc.left = sc.bottom = -30; sc.right = sc.top = 30; sc.far = 200; sc.updateProjectionMatrix();
  const step = (t: Plant) => t.update(2, 0.35);
  if (params.has('gcost')) {
    // (the baked bark, and each of its layers switched off in turn, T-969; the uniforms are the base's own objects)
    const t = make('game'), mesh = t.parts.bark!, base = mesh.material as THREE.Material, found: Record<string, number> = {};
    p.scene.add(t);
    const names = ['game', ...Object.keys(GAME_PIECES), 'none'];
    const none1 = make('none').parts.bark!.material as THREE.Material;
    const mats = names.map((n) => (n === 'game' ? base : n === 'none' ? none1 : gamePieceMaterial(base, n, found)));
    const apply = (i: number) => { mesh.material = mats[i]; step(t); };
    for (let i = 0; i < names.length; i++) { apply(i); p.renderer.render(p.scene, p.camera); }
    await p.renderer.compileAsync(p.scene, p.camera);
    const runs = await timeVariants(p, names, apply);
    W.__bench = { mode: 'gcost', id, dist: d, pack: !!bark, found, runs, tile: tileInfo(base), gpu: p.gpu };
  } else if (params.has('cost')) {
    // (every piece, and the cheap forms, on one tree whose bark material is swapped)
    const t = make('none'), mesh = t.parts.bark!, base = mesh.material as THREE.Material, found: Record<string, number> = {};
    p.scene.add(t);
    const names = [...Object.keys(PIECES), 'noshadowmap', 'full', 'game', 'game-none', 'game-fade'];
    const full1 = make('full').parts.bark!.material as THREE.Material;
    const games = ['game', 'game-none', 'game-fade'].map((b) => make(b).parts.bark!.material as THREE.Material);
    const mats = names.map((n) => (n === 'full' ? full1 : n.startsWith('game') ? games[['game', 'game-none', 'game-fade'].indexOf(n)] : pieceMaterial(base, n === 'noshadowmap' ? 'base' : n, found)));
    const apply = (i: number) => { mesh.material = mats[i]; mesh.receiveShadow = names[i] !== 'noshadowmap'; step(t); };
    for (let i = 0; i < names.length; i++) { apply(i); p.renderer.render(p.scene, p.camera); }
    await p.renderer.compileAsync(p.scene, p.camera);
    const runs = await timeVariants(p, names, apply);
    W.__bench = { mode: 'cost', id, dist: d, pack: !!bark, found, runs, tile: tileInfo(games[0]), gpu: p.gpu };
  } else if (params.has('bench')) {
    // (&bench, T-1117a: the detailed bark (full relief, and none) against the baked bark (full, and none), one tree whose
    // bark material is swapped, timed frame by frame under either renderer (WebGL timer queries, WebGPU timestamps))
    const t = make('full'), mesh = t.parts.bark!;
    p.scene.add(t); step(t);
    const names = ['empty', 'full', 'none', 'game', 'game-none'];
    const forms = Object.fromEntries(names.slice(1).map((n) => [n, make(n)]));
    const t0 = performance.now();
    for (const n of ['game', 'game-none']) await prepareGameBark(p.renderer, forms[n]);
    const bakeMs = performance.now() - t0;
    const mats = Object.fromEntries(names.slice(1).map((n) => [n, forms[n].parts.bark!.material as THREE.Material]));
    const apply = (n: string) => { t.visible = n !== 'empty'; if (n !== 'empty') mesh.material = mats[n]; };
    for (const n of names) { apply(n); p.renderer.render(p.scene, p.camera); }
    await p.renderer.compileAsync(p.scene, p.camera);
    const r = await timeStates(p.renderer, names, apply, () => p.renderer.render(p.scene, p.camera), Number(params.get('frames') ?? 40), Number(params.get('reps') ?? 5));
    const e = r.states.empty.gpu?.median ?? 0;
    const c = p.renderer.domElement;
    W.__bench = { mode: 'bench', id, dist: d, pack: !!bark, size: [c.width, c.height], bakeMs: Math.round(bakeMs), tile: tileInfo(mats.game), ...r, net: Object.fromEntries(names.slice(1).map((n) => [n, r.states[n].gpu ? +(r.states[n].gpu!.median - e).toFixed(3) : null])), gpu: p.gpu };
    apply('game'); p.renderer.render(p.scene, p.camera);
  } else {
    const t = make(params.get('bark') ?? 'full');
    if (params.get('probe')) probeMaterial(t.parts.bark!.material as THREE.Material, params.get('probe')!);
    p.scene.add(t); step(t);
    // (WebGPU: the baked bark's tile is baked asynchronously, so it is baked ahead, before the first frame)
    if (gpuOn) await prepareGameBark(p.renderer, t);
    p.renderer.render(p.scene, p.camera);
    await p.renderer.compileAsync(p.scene, p.camera);
    p.renderer.render(p.scene, p.camera);
    W.__bench = { mode: 'trunk', id, dist: d, bark: params.get('bark'), pack: !!bark, tile: tileInfo(t.parts.bark!.material as THREE.Material), mean: p.gl ? meanBark(p, t) : null, gpu: p.gpu };
    // (&tileshow: the baked tile itself, colour left and surface right, each twice across so a seam would show)
    const tile = (t.parts.bark!.material as THREE.Material).userData.barkTile as BarkTile | undefined;
    // (the tile's figures, T-1117a: per channel of each picture its mean and mean distance from the middle, 0..255, to
    // set the two renderers' bakes side by side)
    if (tile) {
      const stat = (d: Uint8Array) => [0, 1, 2, 3].map((c) => { let s = 0, a = 0; for (let i = c; i < d.length; i += 4) { s += d[i]; a += Math.abs(d[i] - 128); } return [+(s / (d.length / 4)).toFixed(1), +(a / (d.length / 4)).toFixed(1)]; });
      W.__tileStats = { colour: stat(tile.colour.image.data as Uint8Array), surface: stat(tile.surface.image.data as Uint8Array) };
    }
    if (params.has('tileshow') && tile) {
      const s2 = new THREE.Scene(), cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2);
      for (const [x, tex] of [[-0.5, tile.colour], [0.5, tile.surface]] as const) {
        const g = new THREE.PlaneGeometry(1, 2), uv = g.getAttribute('uv') as THREE.BufferAttribute;
        for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 2, uv.getY(i) * 4);
        const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: tex }));
        m.position.x = x; s2.add(m);
      }
      p.renderer.render(s2, cam);
    }
  }
  W.__ready = true;
}

const tileInfo = (m: THREE.Material) => {
  const t = m.userData.barkTile as BarkTile | undefined;
  return t ? { size: t.size, cells: t.cells, metres: +t.metres.toFixed(3), density: Math.round(t.density), MB: +(t.bytes / 1048576).toFixed(2), bakeMs: Math.round(t.ms) } : null;
};
/** The bark's mean colour on screen (sRGB 0..255): the frame read back where the bark is, found by drawing it flat
 * magenta once. */
function meanBark(p: Stage, t: Plant) {
  const gl = p.gl, w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, a = new Uint8Array(w * h * 4), b = new Uint8Array(w * h * 4);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, a);
  const mesh = t.parts.bark!, was = mesh.material, bg = p.scene.background;
  mesh.material = new THREE.MeshBasicMaterial({ color: 0xff00ff }); p.scene.background = new THREE.Color(0, 1, 0);
  p.renderer.render(p.scene, p.camera);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, b);
  (mesh.material as THREE.Material).dispose(); mesh.material = was; p.scene.background = bg;
  p.renderer.render(p.scene, p.camera);
  let r = 0, g = 0, bl = 0, n = 0, l2 = 0;
  for (let i = 0; i < w * h; i++) if (b[i * 4] > 200 && b[i * 4 + 1] < 60 && b[i * 4 + 2] > 200) {
    r += a[i * 4]; g += a[i * 4 + 1]; bl += a[i * 4 + 2]; n++;
    const l = 0.2126 * a[i * 4] + 0.7152 * a[i * 4 + 1] + 0.0722 * a[i * 4 + 2]; l2 += l * l;
  }
  // (and the luminance's spread, its standard deviation in sRGB steps: the contrast)
  const lm = (0.2126 * r + 0.7152 * g + 0.0722 * bl) / Math.max(1, n);
  return n ? { px: n, cover: +(n / (w * h)).toFixed(3), rgb: [r / n, g / n, bl / n].map((x) => +x.toFixed(1)), lumSd: +Math.sqrt(Math.max(0, l2 / n - lm * lm)).toFixed(2) } : null;
}

/** A stand of n detailed trees seen from among them (see the file's head). */
/** The page's stage under either renderer (T-1130: every view reads &gpu); null, with a message, where WebGPU is
 * missing. */
async function anyStage(W0: number, H0: number, pr: number): Promise<Stage | null> {
  const p = gpuOn ? await stageGPU(W0, H0, pr) : stage(W0, H0, pr);
  if (!p) { document.getElementById('stage')!.textContent = 'WebGPU is not available.'; W.__gpu = false; W.__ready = true; }
  return p;
}
/** Waits for the frame's work to be done: a one-pixel read on WebGL, the device queue under WebGPU. */
async function finished(p: Stage, px: Uint8Array) {
  if (p.gl) { p.gl.readPixels(0, 0, 1, 1, p.gl.RGBA, p.gl.UNSIGNED_BYTE, px); return; }
  await (p.renderer as unknown as { backend: { device: { queue: { onSubmittedWorkDone(): Promise<void> } } } }).backend.device.queue.onSubmittedWorkDone();
}

async function forestView() {
  const ids = params.get('forest')!.split(','), n = Number(params.get('n') ?? 16), p = await anyStage(1024, 768, 1.5);
  if (!p) return;
  const { createLeafNearPlant } = await import('@foliage/three/game');
  const sp = await Promise.all(ids.map(async (id) => { const r = await recipeOf(id); return { r, full: grow({ ...r, detail: 1 }), bark: await packOf(r) }; }));
  const modes = ['full', 'none', 'game'];
  // (the trees on a jittered 4-wide grid 7 m apart, the eye at its near edge looking in, so they stand from 2 to 30 m)
  const rows: { at: THREE.Vector3; forms: Record<string, Plant>; near: Plant }[] = [];
  for (let i = 0; i < n; i++) {
    const s = sp[i % sp.length], x = (i % 4) * 7 - 10.5 + Math.sin(i * 12.9898) * 2, z = -2.5 - Math.floor(i / 4) * 7 + Math.cos(i * 78.233) * 2;
    const at = new THREE.Vector3(x, 0, z), forms: Record<string, Plant> = {};
    for (const m of modes) {
      const { relief, quality } = reliefOf(m);
      const t = createPlant(s.full, s.r, { bark: s.bark, barkRelief: relief, barkQuality: quality } as PlantOptions);
      t.position.copy(at); t.rotation.y = i * 1.3; t.visible = false; p.scene.add(t); forms[m] = t;
    }
    const near = createLeafNearPlant(s.full, s.r, { plant: { bark: s.bark } } as never) as Plant;
    near.position.copy(at); near.rotation.y = i * 1.3; near.visible = false; p.scene.add(near);
    rows.push({ at, forms, near });
  }
  p.camera.position.set(0, 1.7, 1); p.camera.lookAt(0, 3.5, -12);
  p.sun.position.set(-40, 60, -30); p.sun.target.position.set(0, 0, -10);
  const sc = p.sun.shadow.camera; sc.left = sc.bottom = -40; sc.right = sc.top = 40; sc.far = 250; sc.updateProjectionMatrix();
  const names: string[] = [], set: [string, number, boolean][] = [];
  for (const d0 of [15, 8]) for (const m of modes) { names.push(`${m}@${d0}`); set.push([m, d0, false]); }
  names.push('game@8-barkfirst'); set.push(['game', 8, true]);
  const counts: Record<string, [number, number]> = {};
  const apply = (i: number) => {
    const [m, d0, first] = set[i];
    let det = 0;
    for (const r of rows) {
      const on = r.at.distanceTo(p.camera.position) <= d0;
      for (const k of modes) r.forms[k].visible = on && k === m;
      r.near.visible = !on; det += on ? 1 : 0;
      r.forms[m].parts.bark!.renderOrder = m === 'game' && !first ? 1 : 0;
      r.forms[m].update(2, 0.35); r.near.update(2, 0.35);
    }
    counts[names[i]] = [det, rows.length - det];
  };
  // (WebGPU: the baked bark's tiles are baked asynchronously, so baked ahead, as the trunk view does; else the game
  // bark of the first frames drawn is still flat)
  if (gpuOn) await prepareGameBark(p.renderer, rows.map((r) => r.forms.game));
  for (let i = 0; i < names.length; i++) { apply(i); p.renderer.render(p.scene, p.camera); }
  await p.renderer.compileAsync(p.scene, p.camera);
  const shot = params.get('show');
  if (shot) { apply(Math.max(0, names.indexOf(shot))); p.renderer.render(p.scene, p.camera); }
  // (the variants' timing needs WebGL's timer queries: under &gpu &bench is not run)
  const runs = params.has('bench') && p.gl ? await timeVariants(p, names, apply) : null;
  if (shot) { apply(Math.max(0, names.indexOf(shot))); p.renderer.render(p.scene, p.camera); }
  W.__bench = { mode: 'forest', ids, n, counts, runs, gpu: p.gpu };
  W.__ready = true;
}

/** The first frames of a stand of baked-bark trees, each a different bark recipe (T-969, &stall=id,id,..): with &prep
 * prepareGameBark bakes ahead (its frames timed) before the first frame is drawn; without, each tile is baked the
 * first time its bark is drawn, one a frame. Each frame timed to the GPU's finish (a pixel read back), how many barks
 * are still flat, and the first frames drawn small into a strip under the stage. */
async function stallView() {
  const ids = params.get('stall')!.split(','), p = await anyStage(1024, 768, 1.5), plants: Plant[] = [];
  if (!p) return;
  await import('@foliage/three/extras');
  for (let i = 0; i < ids.length; i++) {
    const r = await recipeOf(ids[i]);
    const t = createPlant(grow({ ...r, detail: 1 }), r, { bark: await packOf(r), barkQuality: 'baked' } as PlantOptions);
    for (const [k, m] of Object.entries(t.parts)) if (k !== 'bark' && m) m.visible = false;
    t.position.set((i % 6) * 4 - 10, 0, -8 - Math.floor(i / 6) * 6); t.update(2, 0.35); p.scene.add(t); plants.push(t);
  }
  p.camera.position.set(0, 2, 6); p.camera.lookAt(0, 2.5, -10);
  await p.renderer.compileAsync(p.scene, p.camera);
  const px = new Uint8Array(4), timed = async (f: () => unknown) => { const t0 = performance.now(); await f(); await finished(p, px); return +(performance.now() - t0).toFixed(1); };
  const flat = () => plants.filter((t) => !(t.parts.bark!.material as THREE.Material).userData.barkTile).length;
  let prep: number[] = [];
  if (params.has('prep')) {
    const { prepareGameBark } = await import('../../../packages/three/src/game-detailed-bark');
    let t0 = performance.now();
    await prepareGameBark(p.renderer, plants, async () => { await finished(p, px); prep.push(+(performance.now() - t0).toFixed(1)); await new Promise((ok) => requestAnimationFrame(ok)); t0 = performance.now(); });
    await finished(p, px); prep.push(+(performance.now() - t0).toFixed(1));
  }
  const strip = document.createElement('canvas'), n = 16, sw = 128, sh = 96;
  strip.width = sw * 8; strip.height = sh * 2; strip.style.cssText = 'position:fixed;left:0;bottom:0;z-index:9';
  document.body.appendChild(strip);
  const ctx = strip.getContext('2d')!, frames: { ms: number; flat: number }[] = [];
  for (let f = 0; f < n; f++) {
    const ms = await timed(() => p.renderer.render(p.scene, p.camera));
    frames.push({ ms, flat: flat() });
    ctx.drawImage(p.renderer.domElement, (f % 8) * sw, Math.floor(f / 8) * sh, sw, sh);
    await new Promise((ok) => requestAnimationFrame(ok));
  }
  W.__bench = { mode: 'stall', ids, prep, frames, gpu: p.gpu };
  W.__ready = true;
}

(params.has('stall') ? stallView() : params.has('forest') ? forestView() : trunkView()).catch((e) => { W.__error = String(e?.stack ?? e); W.__ready = true; });
