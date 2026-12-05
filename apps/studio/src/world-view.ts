// T-963: forests on terrain, the studio's page for @foliage/three/world. Rolling land from an analytic height function,
// twelve species laid out by @foliage/core/world's scatter (density masks, altitudes, slopes), drawn by createForest at
// three levels (the detailed plant, game near, game far) with the dithered cross-fade, a sun whose shadow box follows
// the eye, and out-of-sight trees still casting.
//   /world.html                      3,000 plants on a 300 m square
//   &n=30000&size=1000               30,000 on a square kilometre
//   &at=x,z&look=x,y,z               where the eye stands (1.7 m over the ground) and looks
//   &eyey=<m>                        the eye's height over the ground (default 1.7; the overview: &at=0,-112.5&look=0,4,0
//                                    &eyey=<30 − the ground's height there>)
//   &path=<m/s>                      the eye walks toward the look point
//   &fade=0                          a hard swap (the hysteresis kept)
//   &w=&h=&pr=                       the canvas (default 1024 × 768 @1.5; the pixel ratio is capped at 2)
//   &cell=<m>                        the forest's cell size (default 40)
//   &ids=a,b,...                     the species (default the twelve below)
//   &one=x,z                         one plant of the first species there, nothing else (the shadow picture)
//   &imp=<m>&impsize=<px>            the impostor level beyond imp metres (default 150, 0: none), its atlas (default 512)
//   &band=<share>&thin=from,to,keep  the hand-overs' band; thinning by distance
//   &impfrom=far|near|detailed       what the impostor is baked from (default far: the level it follows)
//   &measure                         no animation loop: the page waits for window.__world's calls (timing, frames)
// T-971, the parts an owner would use together (each can be switched off, so their costs can be told apart):
//   &grass=<id>|0                    the grass field (@foliage/three/field, default meadow, radius 60) on the same
//                                    height function, cleared round the 8 trunks nearest the eye; 0: none
//   &bark=baked|detailed             the detailed level's bark (default baked: barkQuality 'baked', T-962)
//   &demo                            a 30 s walk at a steady pace through open ground, a stand and onto a ridge (the
//                                    same path every time), with a readout of fps, frame ms, draw calls and triangles
//                                    a level; &shot=N: N frames of it kept in window.__shots (the driver saves them)
//   &impss=&impcut=half|hash&imppersp=0&impnear&impa2c=1   the impostor's bake and cut (T-971; see world.ts)
// T-1117b, WebGPU:
//   &gpu                             drawn by three.js's WebGPURenderer with the TSL materials (tsl/register.ts, and the
//                                    forest's fade and the impostor from tsl/world.ts); where WebGPU is missing, a
//                                    message and nothing drawn. window.__gpu says which renderer drew.
//   &until=a,b                       the detailed and near levels' far ends (default 15, 60 (30 bushes))
//   &sameframe                       under &gpu, &measure's bench and the demo's kept frames drawn back to back in one
//                                    animation frame, the old way (most then draw no shadow map; T-1147), for comparing
//   &tier=game|grown                 the middle levels: the game tier's baked near and far forms (default, both
//                                    renderers), or the plant grown at detail 0.4 and 0.12
import * as THREE from 'three';
import { grow, normalise, type Recipe } from '@foliage/core';
import { scatter, type ScatterSpecies } from '@foliage/core/world';
import { createPlant, loadBarkPack, type BarkTextures } from '@foliage/three';
import { createForest, impostorLevel, impostorLevelAsync, type ForestSpecies } from '@foliage/three/world';
import { bakeHeight, createGrassField, type GrassField } from '@foliage/three/field';

const params = new URLSearchParams(location.search);
const GPU = params.has('gpu');
const W = window as unknown as Record<string, unknown>;
const files = import.meta.glob('../../../plants/*/*/recipe.json', { query: '?raw', import: 'default' }) as Record<string, () => Promise<string>>;

const IDS = (params.get('ids') ?? 'golden-aspen,oak,norway-spruce,scots-pine,birch,beech,maple,larch,douglas-fir,hazel,azalea,juniper').split(',');
// (&until=a,b: the detailed and near levels' far ends, metres (default 15 and 60, 30 for bushes); with a small &imp,
// a near view of the impostor level)
const UNTIL = (params.get('until') ?? '').split(',').filter(Boolean).map(Number);
const IMP = Number(params.get('imp') ?? 150), IMPSIZE = Number(params.get('impsize') ?? 512);
const N = Number(params.get('n') ?? 3000), SIZE = Number(params.get('size') ?? 300), HALF = SIZE / 2;

/** The land: a few long sines, rolling over tens of metres, about 20 m from the lowest to the highest. */
export const height = (x: number, z: number) => 6 * Math.sin(x * 0.011 + 1.3) * Math.cos(z * 0.013) + 3.5 * Math.sin((x * 0.6 + z) * 0.021) + 1.5 * Math.cos(x * 0.043 - z * 0.037) + 0.8 * Math.sin(z * 0.09 + x * 0.02);
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** Where woods stand: patches some 50 m across, with clearings between. */
const wood = (x: number, z: number) => smooth(-0.3, 0.35, Math.sin(x / 53 + 0.7) * Math.cos(z / 61) + 0.5 * Math.sin((x + z) / 29));
const CONIFER = new Set(['norway-spruce', 'scots-pine', 'larch', 'douglas-fir', 'juniper']);

async function recipeOf(id: string) {
  const key = Object.keys(files).find((f) => f.endsWith(`/${id}/recipe.json`));
  if (!key) throw new Error(`no plant ${id}`);
  return normalise(JSON.parse(await files[key]()) as Recipe);
}
const packOf = (r: Recipe): Promise<BarkTextures | null> => {
  const name = r.surface.barkPack;
  return !name || name === 'none' || params.has('nopacks') ? Promise.resolve(null) : loadBarkPack(`${import.meta.env.BASE_URL}bark`, name).catch(() => null);
};

async function main() {
  const hud = document.getElementById('hud')!;
  const say = (s: string) => { hud.textContent = s; };
  // (T-1135: under &gpu each loading step's name is written to the console as it starts, with the time the step
  // before it took, so a page that stops answering names the step it stopped in: the console lines have already
  // reached a driver or the devtools by then. One in six `?demo` runs hung once, with no step known)
  const t00 = performance.now();
  let stepName = '', stepAt = t00;
  const step = (name: string) => {
    if (!GPU) return;
    const now = performance.now();
    console.info(`[load] ${name} (at ${Math.round(now - t00)} ms${stepName ? `; ${stepName} took ${Math.round(now - stepAt)} ms` : ''})`);
    stepName = name; stepAt = now;
  };
  // (T-1147: a heartbeat every 5 s under &gpu while the page loads or walks, naming the step it is in. A page whose
  // heartbeat goes on is waiting on a promise; one whose heartbeat stops has a main thread that no longer runs)
  const beat = GPU ? setInterval(() => console.info(`[watch] in ${stepName || 'start'} for ${Math.round((performance.now() - stepAt) / 1000)} s`), 5000) : 0;
  /** Under &gpu, a GPU promise given at most `ms` to settle: one that never does (a queue's work-done, a compile) is
   * logged and let go, so the page still reaches its first frame and the driver hears why it is late. */
  const bounded = async <T,>(what: string, p: Promise<T>, ms: number): Promise<T | undefined> => {
    let timer = 0;
    const late = new Promise<undefined>((ok) => { timer = window.setTimeout(() => { console.warn(`[gpu] ${what} did not settle in ${ms} ms; going on`); ok(undefined); }, ms); });
    try { return await Promise.race([p, late]); } finally { clearTimeout(timer); }
  };
  step('renderer');
  const w0 = Number(params.get('w') ?? 1024), h0 = Number(params.get('h') ?? 768), pr = Math.min(2, Number(params.get('pr') ?? 1.5));
  // (&gpu: three.js's WebGPURenderer, loaded only then; the TSL materials registered before anything is made. Typed as
  // the WebGL renderer, as the library's functions take it; the two share what this page calls)
  const gpuMod = GPU ? await import('@foliage/three/gpu') : null;
  let renderer: THREE.WebGLRenderer;
  if (gpuMod) {
    const { WebGPURenderer } = await import('three/webgpu');
    let r: InstanceType<typeof WebGPURenderer> | null = null;
    try {
      if (await gpuMod.webgpuAvailable()) {
        // (&measure: the GPU's own time a frame, from timestamp queries, as WebGL's timer query gives it)
        r = new WebGPURenderer({ antialias: true, powerPreference: 'high-performance', trackTimestamp: params.has('measure') });
        await r.init();
        if (!(r.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend) { r.dispose(); r = null; }
      }
    } catch { r = null; }
    if (!r) { say('This browser cannot draw WebGPU, so the forest is not shown.'); W.__gpu = false; W.__ready = true; return; }
    gpuMod.ownOutput(r, THREE.NoToneMapping); // (this page has no tone mapping on WebGL either)
    // (T-1147: a lost device or an error no one caught is said on the console, on the page and in window.__gpuLost /
    // __gpuErrors, rather than leaving a page that waits for ever on work the GPU will not finish)
    const device = (r.backend as unknown as { device?: GPUDevice }).device;
    W.__gpuErrors = [];
    device?.lost.then((info) => {
      const why = `${info.reason}: ${info.message}`;
      console.error(`[gpu] device lost (${why}) during ${stepName}`);
      W.__gpuLost = why;
      say(`The graphics device was lost (${why}) during ${stepName}. Reload the page.`);
      W.__ready = true;
    });
    device?.addEventListener('uncapturederror', (e) => {
      const m = (e as GPUUncapturedErrorEvent).error.message;
      console.error(`[gpu] uncaptured error during ${stepName}: ${m.slice(0, 300)}`);
      (W.__gpuErrors as string[]).push(m.slice(0, 300));
    });
    step('registerGPU');
    gpuMod.registerGPU();
    // (the forest's fade and the impostor under WebGPU: not part of @foliage/three/gpu; loaded and registered here)
    (await import('@foliage/three/gpu')).registerWorldGPU();
    W.__gpu = true;
    renderer = r as unknown as THREE.WebGLRenderer;
  } else renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(pr); renderer.setSize(w0, h0);
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
  document.getElementById('stage')!.appendChild(renderer.domElement);
  const scene = new THREE.Scene(), sky = new THREE.Color(0xa9bfd3);
  // (under &gpu a plain colour background reaches the canvas unconverted: given in sRGB numbers there)
  scene.background = gpuMod ? sky.clone().convertLinearToSRGB() : sky;
  scene.fog = new THREE.Fog(sky, 120, Math.max(500, SIZE * 0.9));
  scene.add(new THREE.HemisphereLight(0xd4e3ff, 0x5a5040, 1.25));
  const sun = new THREE.DirectionalLight(0xfff0d8, 2.6);
  sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02;
  const SR = Number(params.get('shadow') ?? 60), sc = sun.shadow.camera;
  sc.left = sc.bottom = -SR; sc.right = sc.top = SR; sc.near = 1; sc.far = 400; sc.updateProjectionMatrix();
  scene.add(sun, sun.target);
  const camera = new THREE.PerspectiveCamera(60, w0 / h0, 0.1, 3000);

  // (the ground: the height function on a grid, a little wider than the planting, tinted by height)
  const G = Math.min(400, Math.round(SIZE / 2.5)), plane = new THREE.PlaneGeometry(SIZE + 80, SIZE + 80, G, G).rotateX(-Math.PI / 2), pos = plane.attributes.position;
  const col = new Float32Array(pos.count * 3), lo = new THREE.Color(0x5d6a36), hi = new THREE.Color(0x857a52), c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) { const y = height(pos.getX(i), pos.getZ(i)); pos.setY(i, y); c.copy(lo).lerp(hi, smooth(-8, 10, y)); col.set([c.r, c.g, c.b], i * 3); }
  plane.setAttribute('color', new THREE.BufferAttribute(col, 3));
  plane.computeVertexNormals();
  const ground = new THREE.Mesh(plane, new THREE.MeshLambertMaterial({ vertexColors: true }));
  ground.receiveShadow = true;
  scene.add(ground);
  if (gpuMod) gpuMod.adoptPlain(renderer as never, ground);

  // ---- the species: each the detailed plant and the game tier's baked near and far ----
  // (some of the twelve use add-on tree features: loaded as the game page loads them)
  step('extras');
  await import('@foliage/three/extras');
  // (bakeGamePlant awaits its own bakes on a WebGPU renderer once registerGPU has filled the game hooks)
  const { bakeGamePlant, prepareGameBark } = await import('@foliage/three/game');
  const TIER = params.get('tier') ?? 'game';
  // (the baked bark is the game tier's, on both renderers since it was ported to WebGPU (tsl/game-bark-tile.ts). Until
  // T-1135 the default was the detailed bark under &gpu, so a &gpu walk was set beside a WebGL walk wearing another
  // bark: the "grey-green blotches on the near birch" were the detailed bark's lichen against the baked tile's)
  const BARK = params.get('bark') ?? 'baked', details: THREE.Object3D[] = [];
  const impBytes: number[] = [];
  const species: ForestSpecies[] = [], rules: ScatterSpecies[] = [], kinds: string[] = [], bakeMs: number[] = [], texBytes: number[] = [];
  for (const [i, id] of IDS.entries()) {
    say(`Baking ${id} (${i + 1} of ${IDS.length})`);
    step(`${id}: grow`);
    const recipe = await recipeOf(id), full = grow({ ...recipe, detail: 1 }), bark = await packOf(recipe);
    step(`${id}: bakeGamePlant`);
    const t0 = performance.now();
    // (&tier=grown: the plant grown at lower detail in place of the game tier's forms)
    const bake = TIER === 'grown' ? null : await bakeGamePlant(renderer, recipe, { from: full, plant: { bark } });
    bakeMs.push(Math.round(performance.now() - t0)); texBytes.push(bake ? bake.formBytes('near') + bake.formBytes('far') : 0);
    step(`${id}: createPlant`);
    const detailed = createPlant(full, recipe, { bark, barkRelief: {}, ...(BARK === 'baked' ? { barkQuality: 'baked' as const } : {}) });
    details.push(detailed);
    const nearForm: THREE.Object3D = bake ? bake.near : createPlant(grow({ ...recipe, detail: 0.4 }), recipe, { bark });
    const far: THREE.Object3D = bake ? (bake.farForm === 'leaf' && bake.farLeaf ? bake.farLeaf : bake.far) : createPlant(grow({ ...recipe, detail: 0.12 }), recipe, { bark }), bush = recipe.kind === 'bush';
    // (under &gpu every material the TSL pieces do not make yet is swapped for its plain node stand-in)
    if (gpuMod) for (const o of [detailed, nearForm, far]) gpuMod.adoptPlain(renderer as never, o);
    // (T-963 stage 3: the impostor, baked from the detailed plant, beyond &imp metres (default 150; 0: none))
    step(`${id}: impostor`);
    const from = params.get('impfrom') ?? 'far', src = from === 'far' ? far : from === 'near' ? nearForm : detailed;
    const imp = IMP > 0 ? await (gpuMod ? impostorLevelAsync : impostorLevel)(renderer, src, { size: IMPSIZE, wind: detailed.wind, ...(params.get('impss') ? { supersample: Number(params.get('impss')) } : {}), ...(params.get('impframes') ? { frames: Number(params.get('impframes')) } : {}), nearest: params.has('impnear'), perspective: params.get('imppersp') !== '0', ...(params.get('impa2c') ? { alphaToCoverage: params.get('impa2c') === '1' } : {}), ...(params.get('impcut') ? { cut: params.get('impcut') as 'half' | 'hash' } : {}) }) : null;
    impBytes.push(imp?.bytes ?? 0);
    species.push({ name: id, levels: [{ object: detailed, until: UNTIL[0] ?? 15 }, { object: nearForm, until: UNTIL[1] ?? (bush ? 30 : 60) }, { object: far, until: imp ? IMP : Infinity }, ...(imp ? [imp] : [])] });
    kinds.push(recipe.kind);
    const con = CONIFER.has(id);
    // (conifers on the higher ground, broadleaves lower, bushes at the woods' edges and in the clearings)
    rules.push(bush
      ? { density: 1, spacing: 2, scale: [0.8, 1.25], mask: (x, z) => 0.35 + 0.65 * (1 - wood(x, z)), slope: [0, 32] }
      : { density: 1, spacing: 3.5, scale: [0.85, 1.15], mask: (x, z) => wood(x, z) * (con ? smooth(-4, 4, height(x, z)) : 1 - 0.7 * smooth(0, 8, height(x, z))), slope: [0, 28] });
  }
  // (densities so the whole comes to about N: tried once at a guess, then scaled by what came out)
  const area: [number, number, number, number] = [-HALF, -HALF, HALF, HALF];
  const share = N / (SIZE * SIZE) / IDS.length;
  const lay = (k: number) => scatter({ area, height, seed: 963, species: rules.map((r, i) => ({ ...r, density: share * k * (kinds[i] === 'bush' ? 0.5 : 1) })) });
  say('Laying out'); step('scatter');
  const ts = performance.now();
  // (T-971: scatter's count mode, N within 1%)
  let placed = scatter({ area, height, seed: 963, count: N, species: rules.map((r, i) => ({ ...r, density: share * 1.6 * (kinds[i] === 'bush' ? 0.5 : 1) })) });
  void lay;
  const scatterMs = Math.round(performance.now() - ts);
  // (&one=x,z: a single plant of the first species there and nothing else, for the shadow picture)
  const one = params.get('one')?.split(',').map(Number);
  if (one) placed = placed.map((_p, i) => (i ? { count: 0, positions: new Float32Array(0), yaw: new Float32Array(0), scale: new Float32Array(0), seed: new Uint32Array(0) } : { count: 1, positions: new Float32Array([one[0], height(one[0], one[1]), one[1]]), yaw: new Float32Array([Number(params.get('oneyaw') ?? 0.4)]), scale: new Float32Array([1]), seed: new Uint32Array([1]) }));
  // (&thin=from,to,keep: thinning by distance)
  const thin = params.get('thin')?.split(',').map(Number);
  step('createForest');
  const forest = createForest(scene, renderer, species, placed, { sun, cellSize: Number(params.get('cell') ?? 40), fade: params.get('fade') !== '0', ...(params.get('band') ? { band: Number(params.get('band')) } : {}), ...(thin ? { thin: { from: thin[0], to: thin[1], keep: thin[2] } } : {}) })!;

  // ---- the eye ----
  const at = (params.get('at') ?? `0,${-HALF * 0.6}`).split(',').map(Number), look = new THREE.Vector3(...((params.get('look') ?? '0,6,0').split(',').map(Number) as [number, number, number]));
  const start = new THREE.Vector3(at[0], 0, at[1]), dir = look.clone().sub(start).setY(0).normalize(), speed = Number(params.get('path') ?? 0);
  let lookY = look.y, eyeY = Number(params.get('eyey') ?? 1.7);
  /** Puts the eye at time t (seconds) on its path: 1.7 m over the ground, looking along the path. */
  const place = (t: number) => {
    const p = start.clone().addScaledVector(dir, speed * t);
    camera.position.set(p.x, height(p.x, p.z) + eyeY, p.z);
    const l = speed ? p.clone().addScaledVector(dir, 50) : look;
    camera.lookAt(l.x, speed ? height(l.x, l.z) + lookY : l.y, l.z);
    camera.updateMatrixWorld();
    follow();
  };
  // (the sun's shadow box centred on the eye, its centre snapped to the shadow map's texels so shadows do not crawl)
  const sunDir = new THREE.Vector3(-0.45, 0.62, -0.35).normalize();
  const follow = () => {
    const texel = (2 * SR) / sun.shadow.mapSize.x, m = new THREE.Matrix4().lookAt(new THREE.Vector3(), sunDir.clone().negate(), new THREE.Vector3(0, 1, 0)), inv = m.clone().invert();
    const p = camera.position.clone().applyMatrix4(inv);
    p.x = Math.round(p.x / texel) * texel; p.y = Math.round(p.y / texel) * texel;
    p.applyMatrix4(m);
    sun.target.position.copy(p); sun.position.copy(p).addScaledVector(sunDir, 200);
    sun.updateMatrixWorld(); sun.target.updateMatrixWorld();
  };
  place(0);

  // ---- T-971: the grass field on the same land, cleared round the trunks nearest the eye ----
  const GRASS = params.get('grass') ?? 'meadow';
  let field: GrassField | null = null;
  if (GRASS !== '0') {
    say('Grass'); step('grass');
    const grassRecipe = await recipeOf(GRASS);
    field = createGrassField(grassRecipe, { renderer, radius: 60, height: bakeHeight(height, [-HALF - 40, -HALF - 40], [SIZE + 80, SIZE + 80], 512) });
    if (field) scene.add(field.object);
  }
  // (trunk feet, every species' plants together, for the field's clearings)
  const feet: number[] = [];
  placed.forEach((p, k) => { if (kinds[k] !== 'bush') for (let i = 0; i < p.count; i++) feet.push(p.positions[i * 3], p.positions[i * 3 + 2], p.scale[i]); });
  let clearedAt = new THREE.Vector3(1e9, 0, 0);
  const clearNear = () => {
    if (!field || camera.position.distanceToSquared(clearedAt) < 1) return;
    clearedAt = camera.position.clone();
    const ex = camera.position.x, ez = camera.position.z, best: [number, number][] = [];
    for (let i = 0; i < feet.length; i += 3) {
      const d = (feet[i] - ex) ** 2 + (feet[i + 1] - ez) ** 2;
      if (best.length < 8 || d < best[7][0]) { best.push([d, i]); best.sort((a, b) => a[0] - b[0]); if (best.length > 8) best.pop(); }
    }
    field.setClear(best.map(([, i]) => ({ x: feet[i], z: feet[i + 1], radius: 0.35 * feet[i + 2], soft: 0.4 })));
  };
  // (the detailed level's baked bark tiles made now, not one a frame as the walker meets them)
  if (BARK === 'baked') { say('Baking bark'); step('prepareGameBark'); await prepareGameBark(renderer, details); }
  if (gpuMod) gpuMod.adoptPlain(renderer as never, scene);

  // ---- T-971: the demo walk: open ground, then a stand, then up onto a ridge, at a steady pace ----
  const pick = (score: (x: number, z: number) => number) => {
    let bx = 0, bz = 0, bs = -Infinity;
    for (let j = -12; j <= 12; j++) for (let i = -12; i <= 12; i++) { const x = (i / 12) * HALF * 0.7, z = (j / 12) * HALF * 0.7, v = score(x, z); if (v > bs) { bs = v; bx = x; bz = z; } }
    return new THREE.Vector3(bx, 0, bz);
  };
  const open = pick((x, z) => -wood(x, z) - Math.hypot(x, z + HALF * 0.5) / SIZE), stand = pick((x, z) => wood(x, z) * 2 - Math.hypot(x - open.x, z - open.z) / 60);
  const ridge = pick((x, z) => height(x, z) - Math.hypot(x - stand.x, z - stand.z) / 25);
  const route = [open, stand, ridge], legs = [open.distanceTo(stand), stand.distanceTo(ridge)], routeLen = legs[0] + legs[1];
  const DEMO = 30;
  /** The eye at time t of the demo: along the route at routeLen / 30 s, looking 25 m ahead along it. */
  const along = (s: number) => { s = Math.min(routeLen, Math.max(0, s)); const a = s <= legs[0] ? 0 : 1, f = (s - (a ? legs[0] : 0)) / legs[a]; return route[a].clone().lerp(route[a + 1], f); };
  const demoPlace = (t: number) => {
    const s = (routeLen * Math.min(t, DEMO)) / DEMO, p = along(s), l = along(s + 25);
    if (l.distanceTo(p) < 1) l.copy(p).add(new THREE.Vector3(0, 0, 25));
    camera.position.set(p.x, height(p.x, p.z) + 1.7, p.z);
    camera.lookAt(l.x, height(l.x, l.z) + 1.7, l.z);
    camera.updateMatrixWorld();
    follow();
  };
  // (the frame's draw calls: WebGPU's info.render.calls counts since the start; its drawCalls is this frame's)
  // (what the last frame drew, kept when it is drawn: WebGPU's own clock resets renderer.info between frames)
  const drawn = { calls: 0, triangles: 0 };
  const drawCalls = () => { const r = renderer.info.render as { calls: number; drawCalls?: number }; return gpuMod ? (r.drawCalls ?? 0) : r.calls; };
  const levelTris = () => forest.meshes.reduce((acc, sp) => { sp.forEach((lv, j) => { for (const m of lv) acc[j] = (acc[j] ?? 0) + (m.visible ? m.count * (m.geometry.index ? m.geometry.index.count / 3 : 0) : 0); }); return acc; }, [] as number[]);
  let fps = 0, lastMs = 0;

  const stats = () => {
    const s = forest.stats;
    return { ...s, instances: [...s.instances], placed: placed.map((p) => p.count), total: placed.reduce((a, p) => a + p.count, 0), renderCalls: drawn.calls, renderTriangles: drawn.triangles, size: [renderer.domElement.width, renderer.domElement.height] };
  };
  const show = () => {
    const s = forest.stats;
    hud.textContent = `${stats().total} plants, ${IDS.length} species, ${SIZE} m square · cells ${s.visibleCells}/${s.cells} seen, ${s.boundaryCells} by plant, ${s.shadowCells} shadow only
${gpuMod ? 'WebGPU' : 'WebGL'} · tier ${TIER} · levels ${s.instances.join(' / ')} · triangles a level ${levelTris().map((v) => (v / 1e6).toFixed(2)).join(' / ')} M · grass ${field ? `${field.stats.drawn.drawCalls} calls ${(field.stats.drawn.triangles / 1e6).toFixed(2)} M` : 'off'} · bark ${BARK}
${fps ? `${fps.toFixed(0)} fps · ${lastMs.toFixed(1)} ms a frame · ` : ''}renderer ${drawn.calls} calls ${(drawn.triangles / 1e6).toFixed(2)} M triangles · shadow only ${s.shadowOnly} · calls ${s.calls} (+${s.shadowCalls} shadow) · triangles ${(s.triangles / 1e6).toFixed(2)} M (+${(s.shadowTriangles / 1e6).toFixed(2)} M shadow) · update ${s.ms.toFixed(2)} ms`;
  };
  const demo = params.has('demo');
  const frame = (t: number) => { (demo ? demoPlace : place)(t); forest.tick(t, 0.35); clearNear(); field?.update(camera, t, 0.35); renderer.render(scene, camera); drawn.calls = drawCalls(); drawn.triangles = renderer.info.render.triangles; show(); };

  // (T-1147: under &gpu, a frame drawn by script waits for the next animation frame first. three's WebGPU renderer
  // draws a light's shadow map at most once an animation frame (ShadowNode.updateBefore keys it by the node frame,
  // which its own requestAnimationFrame loop moves on), so frames drawn back to back in one animation frame reused
  // the first one's shadow map: the bench timed frames most of which had no shadow pass, and the demo's kept frames
  // wore a shadow drawn for another place on the walk. A browser that holds back animation frames (a hidden page)
  // is not waited on for more than 100 ms.)
  const gpuTick = () => new Promise<void>((ok) => { const t = window.setTimeout(ok, 100); requestAnimationFrame(() => { clearTimeout(t); ok(); }); });
  const gpuQueue = gpuMod ? (renderer as unknown as { backend: { device: { queue: { onSubmittedWorkDone(): Promise<void> } } } }).backend.device.queue : null;
  /** The device's work done (under &gpu), waited for at most 20 s. */
  const gpuDone = (what: string) => (gpuQueue ? bounded(`${what}: queue work done`, gpuQueue.onSubmittedWorkDone(), 20000) : Promise.resolve());

  // ---- measuring (window.__world) ----
  const gl = (gpuMod ? null : renderer.getContext()) as WebGL2RenderingContext, px = new Uint8Array(4);
  const timer = gl ? gl.getExtension('EXT_disjoint_timer_query_webgl2') as { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null : null;
  const med = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length ? +s[Math.floor(s.length / 2)].toFixed(3) : null; };
  /** Under &gpu: frames timed back to back, each waited for (the device queue's submitted work done); GPU time from
   * WebGPU timestamp queries (three's trackTimestamp: the summed time of the frame's render passes, shadow map
   * included, resolved after each frame and outside its CPU time), where the adapter offers them. */
  const benchGpu = async (frames = 120, t0 = 0) => {
    const r = renderer as unknown as { backend: { device: { queue: { onSubmittedWorkDone(): Promise<void> } } }; hasFeature(f: string): boolean; resolveTimestampsAsync(t?: string): Promise<number | undefined> };
    const queue = r.backend.device.queue, timed = r.hasFeature('timestamp-query') && params.has('measure');
    // (&sameframe: the old way, frames back to back inside one animation frame, so most draw no shadow map; for
    // comparing. The demo's kept frames read it too)
    const tick = params.has('sameframe') ? () => Promise.resolve() : gpuTick;
    for (let i = 0; i < 20; i++) { await tick(); frame(t0 + i / 60); await queue.onSubmittedWorkDone(); if (timed) await r.resolveTimestampsAsync('render'); }
    const cpu: number[] = [], upd: number[] = [], gpu: number[] = [];
    for (let i = 0; i < frames; i++) {
      await tick();
      const a = performance.now();
      frame(t0 + (20 + i) / 60);
      await queue.onSubmittedWorkDone();
      cpu.push(performance.now() - a); upd.push(forest.stats.ms);
      if (timed) { const ms = await r.resolveTimestampsAsync('render'); if (typeof ms === 'number' && ms > 0) gpu.push(ms); }
    }
    const worst = (a: number[]) => (a.length ? +Math.max(...a).toFixed(3) : null);
    return { frame: med(cpu), gpu: med(gpu), gpuWorst: worst(gpu), update: med(upd), updateMean: +(upd.reduce((x, y) => x + y, 0) / upd.length).toFixed(3), updateWorst: worst(upd), renderer: 'webgpu', ...stats() };
  };
  /** Frames timed back to back, each waited for (a 1-pixel read); GPU time by the timer query where offered. */
  const bench = async (frames = 120, t0 = 0) => {
    if (gpuMod) return benchGpu(frames, t0);
    for (let i = 0; i < 20; i++) { frame(t0 + i / 60); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); }
    const cpu: number[] = [], upd: number[] = [], qs: WebGLQuery[] = [];
    for (let i = 0; i < frames; i++) {
      const q = timer ? gl.createQuery() : null, a = performance.now();
      if (q) gl.beginQuery(timer!.TIME_ELAPSED_EXT, q);
      frame(t0 + (20 + i) / 60);
      if (q) { gl.endQuery(timer!.TIME_ELAPSED_EXT); qs.push(q); }
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      cpu.push(performance.now() - a); upd.push(forest.stats.ms);
    }
    for (let w = 0; w < 50 && qs.length && !gl.getQueryParameter(qs[qs.length - 1], gl.QUERY_RESULT_AVAILABLE); w++) await new Promise((ok) => setTimeout(ok, 20));
    const disjoint = timer ? gl.getParameter(timer.GPU_DISJOINT_EXT) : true, gpu: number[] = [];
    for (const q of qs) { if (!disjoint && gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) gpu.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6); gl.deleteQuery(q); }
    const worst = (a: number[]) => (a.length ? +Math.max(...a).toFixed(3) : null);
    return { frame: med(cpu), gpu: med(gpu), gpuWorst: worst(gpu), update: med(upd), updateMean: +(upd.reduce((a, b) => a + b, 0) / upd.length).toFixed(3), updateWorst: worst(upd), ...stats() };
  };
  W.__world = {
    stats, bench, frame, place, forest, camera, renderer, scene, sun, height, placed, species: IDS, levels: species,
    setSize(w: number, h: number, p: number) { renderer.setPixelRatio(Math.min(2, p)); renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); },
    // (y: the eye's height over the ground, default 1.7 m; the overview the cluster forest is measured from is
    // setEye(0, -0.75 × half the side, 0, 4, 0, 30 − the ground's height there))
    setEye(x: number, z: number, lx: number, ly: number, lz: number, y = 1.7) { start.set(x, 0, z); look.set(lx, ly, lz); dir.copy(look).sub(start).setY(0).normalize(); lookY = ly; eyeY = y; place(0); },
    setImpostors(on: boolean) { if (IMP > 0) forest.setLevelDistance(2, on ? IMP : Infinity); },
    setSun(x: number, y: number, z: number) { sunDir.set(x, y, z).normalize(); follow(); },
    setGrass(on: boolean) { if (field) field.object.visible = on; },
    demoPlace, route: route.map((p) => [+p.x.toFixed(1), +p.z.toFixed(1)]), routeLen, levelTris, field,
  };
  // (compiled before anything is timed or shown)
  say('Compiling'); step('forest.update');
  forest.update(camera);
  // (every level's meshes shown for the compile, empty ones too; the next update sets them again)
  forest.group.traverse((o) => { o.visible = true; });
  step('compileAsync');
  // (bounded under &gpu: a compile that never settles is let go, and the first frame compiles what is left)
  if (gpuMod) await bounded('compileAsync', renderer.compileAsync(scene, camera), 60000);
  else await renderer.compileAsync(scene, camera);
  step('first frame');
  frame(0);
  W.__load = { bakeMs, textureBytes: texBytes, impostorBytes: impBytes, scatterMs };
  show();
  // (under &gpu, the first frames drawn and the device's work done before the page says it is ready)
  if (gpuMod) {
    for (let i = 0; i < 3; i++) { step(`warm frame ${i + 1} of 3`); await gpuTick(); frame(0); await gpuDone(`warm frame ${i + 1}`); }
  }
  step('ready');
  W.__ready = true;
  // (&shot=N with &demo: N frames of the walk, evenly spaced, kept for the driver, a fixed 1/60 s step between frames)
  const shots = Number(params.get('shot') ?? 0);
  if (demo && shots > 0) {
    const out: { t: number; url: string; hud: string }[] = [];
    for (let i = 0, f = 0; f <= DEMO * 60; f++) {
      const t = f / 60, a = performance.now(), keep = f >= Math.round((i * DEMO * 60) / Math.max(1, shots - 1)) && i < shots;
      // (under &gpu only the kept frames are drawn; the others only walk the eye and choose the levels, so the
      // hysteresis has the same history: waiting out 1,800 drawn frames took minutes there)
      if (gpuQueue && !keep) { demoPlace(t); forest.update(camera); continue; }
      if (gpuQueue && !params.has('sameframe')) await gpuTick();
      frame(t);
      lastMs = performance.now() - a;
      if (f >= Math.round((i * DEMO * 60) / Math.max(1, shots - 1)) && i < shots) { step(`demo shot ${i + 1} of ${shots}`); show(); out.push({ t, url: renderer.domElement.toDataURL('image/jpeg', 0.85), hud: hud.textContent ?? '' }); i++; }
      // (under &gpu each frame's work is waited for: 1,800 frames handed over in one go, with nothing to hold them back,
      // never finished. The picture above is read in the same task as its draw, before the canvas is presented)
      if (gpuQueue && keep) await gpuDone(`demo frame ${f}`);
    }
    step('demo done');
    clearInterval(beat);
    W.__shots = out;
    W.__shotsDone = true;
    return;
  }
  clearInterval(beat);
  if (params.has('measure')) return;
  const clock = new THREE.Clock();
  let t = 0;
  let ema = 0;
  const loop = () => {
    const dt = clock.getDelta();
    t += Math.min(0.05, dt);
    ema = ema ? ema * 0.95 + dt * 0.05 : dt; fps = 1 / Math.max(1e-6, ema); lastMs = ema * 1000;
    // (the demo walks once and then starts again)
    frame(demo ? t % (DEMO + 2) : t); show(); requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

/** &impcheck=<module url>: the tagged impostor bake (bakeImpostor) from this impostor.ts and from the given copy (the
 * file as it was before T-963), compared byte for byte; and the object bake of a detailed plant, for its cover. */
async function impCheck(url: string) {
  const [now, before] = await Promise.all([import('@foliage/three/impostor'), import(/* @vite-ignore */ url)]);
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(256, 256);
  const out: Record<string, unknown> = {};
  for (const id of ['broadleaf', 'golden-aspen', 'norway-spruce']) {
    const recipe = await recipeOf(id), geometry = grow({ ...recipe, detail: 0.3 });
    const a = now.bakeImpostor(renderer, recipe, { geometry }), b = before.bakeImpostor(renderer, recipe, { geometry });
    const same = (x: ArrayLike<number>, y: ArrayLike<number>) => x.length === y.length && Array.prototype.every.call(x, (v: number, i: number) => v === y[i]);
    const o = now.bakeObjectImpostor(renderer, createPlant(geometry, recipe), {});
    out[id] = { colour: same(a.colour, b.colour), normal: same(a.normal, b.normal), rects: same(a.rects, b.rects), radius: a.radius === b.radius, coverage: [a.coverage, b.coverage], objectCoverage: o.coverage, objectRadius: [o.radius, a.radius] };
  }
  W.__imp = out;
  W.__ready = true;
}

if (params.get('impcheck')) impCheck(params.get('impcheck')!).catch((e) => { W.__error = String(e?.stack ?? e); });
else main().catch((e) => { W.__error = String(e?.stack ?? e); W.__ready = true; document.getElementById('hud')!.textContent = `Error: ${e}`; });
