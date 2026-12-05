// forest.html: the WebGPU cluster forest (stage 4 of the port, T-1121). Plants made of real-triangle leaves in clusters
// (@foliage/core/cluster), the clusters for each frame chosen by pixel error and culled on the graphics card
// (@foliage/three/forest), many instances of a few species laid out as world.html lays them out.
//   /forest.html                     2,000 plants of oak, birch, Norway spruce and hazel on a 300 m square (as
//                                    world.html?ids=oak,birch,norway-spruce,hazel&n=2000 places them)
//   &ids=a,b&n=&size=                the species, the count and the square's side (metres)
//   &one                             one oak at the origin, nothing else (slice 1)
//   (&cpu, the first slice's CPU cut, is gone; window.__forest.cpuCount() still checks the card's cut against core's
//   selectCut: take it with &nofrustum&nocone&occl=off&far=0)
//   &cut=<px>                        the pixels of error allowed (default 4: T-1131's strip of cuts 1, 2, 4 and 8 at two
//                                    eyes; 4 was the coarsest not told from 1 at normal size; 8 was)
//   &level / &rows                   colour the clusters by level / one colour a cluster
//   &far=<px>                        the voxel far level: a tree is wholly voxels where one voxel cell covers this many
//                                    pixels or fewer (default 1.5; 0 = no voxels), fading from clusters over 40 % above
//   &res=<cells>                     voxel cells along the plant's longest side (default 96)
//   &vdepth=hit                      the voxels' exact depth (default 'box': front faces, sorted near to far; voxel.ts;
//                                    T-1131 measured 11.6 -> 5.1 ms at the world eye, cut 4, for a mean 0.0-0.3 of 255)
//   &vshadow=on                      the voxels cast their own shadow (default off since T-1136: their caster cost 13 ms
//                                    of 24 at the overview; off, the sun's cluster pass casts for every tree instead)
//   &aa=<samples>                    the multisampling of the occlusion path's target (default 4; 0 = none)
//   &occl=off|show                   occlusion culling off, or on and what it removed drawn red (default on)
//   &scut=<texels>                   shadow-map texels of error allowed in the sun's pass (default 16)
//   &shadow=off                      no sun shadow (to time the shadow pass by difference)
//   &leaf=<n>                        solidLeaves' leafTriangles budget a species (default 400,000), with &inst=0 only
//   &leafpx=<px>                     the longest a thinned (enlarged) leaf may be drawn at the page's cut, in pixels
//                                    (core's leafPx = this / &cut; default core's LEAF_PX_PER_CUT (3) x the cut, 12 px; T-1137)
//   &inst=0                          the old triangle leaves (fewer, enlarged; default: instanced leaf records, every
//                                    leaf at life size, T-1132)
// The species are built in Web Workers, one a species (packages/three/src/forest/build-worker.ts): grown, clustered and
// voxelised side by side; the HUD shows each one's stage. Nothing is cached.
//   &eye=world                       the eye world.html stands at by default (0, -0.6 × half the side), looking at (0, 6, 0)
//   &at=x,y,z&look=x,y,z             an eye of one's own
//   &nofrustum &nocone               switch a culling test off
//   &budget=<clusters>               the index buffer's clusters, all species (default 160,000; the sun's 40 % of it)
//   &index=0                         the old non-indexed draw (every corner pulled; no vertex reuse); it draws triangle
//                                    leaves only, so it needs &inst=0 (with leaf records the page says so and draws bark)
//   &probe=basic                     measuring aid: the clusters drawn unlit in a flat colour (vertex side alone)
//   &probe=overdraw                  measuring aid: fragments the depth test passes, 4 levels of 255 each (additive)
//   &light=lambert                   three's Lambert model under the leaf terms instead of the physical one (no specular)
//   &bench                           fly a fixed path (120 frames), each frame waited for; medians in window.__bench
//   &w=&h=&pr=                       the canvas (default the window; the pixel ratio capped at 2)
//   &tris=<M>&stris=<M>              triangle budgets a frame, millions, camera and sun (default 7 and 3 since T-1137,
//                                    a safety net that does not act at 2,000 trees; 0 = none): over budget the cut is
//                                    steered coarser toward 0.9 of it (the cut used is on the HUD)
//   &vis=1|0                         the visibility path (T-1138, packages/three/src/forest/vis.ts): the forest drawn unlit
//                                    into a G-buffer and lit once a pixel by a full-screen resolve (1), or lit in place (0)
//   &coarse=<mode>                   the thinned leaves' (kites, needles) shading, any CoarseMode (forest/material.ts):
//                                    lod = the atlas read once a vertex at a coarse mip, no texture read or derivative
//                                    normal in their fragments (T-1138); lean = fewer vertex outputs (T-1148); pack,
//                                    kite, lodn, lodi = T-1143's trials; default full
//   &fade=pixel                      the voxel cross-fade by a screen dither discarding in every leaf fragment (the old
//                                    way); default since T-1138 'vertex': decided per leaf in the vertex stage, no discard
//   &bark=plain                      the old stand-in bark; default each species' detailed bark baked once at load into
//                                    the game tier's 512 tile (@foliage/three/game) and read by the clusters
// window.__gpu (WebGPU drew it), window.__ready, window.__forest (the forest, bench(), benchAt(), counters).
import * as THREE from 'three';
import { grow, normalise, type Recipe } from '@foliage/core';
import { scatter, type ScatterSpecies } from '@foliage/core/world';
import { selectCut, type ClusteredPlant, type VoxelBricksExact } from '@foliage/core/cluster';
import { createPlant, leafTextures, loadBarkPack, type BarkTextures } from '@foliage/three';
import { createClusterForest, forestLeaf, forestProbe, forestShading, COARSE_MODES, type CoarseMode, type ClusterForest } from '@foliage/three/forest';
import { pass } from 'three/tsl';

const params = new URLSearchParams(location.search);
const W = window as unknown as Record<string, unknown>;
const files = import.meta.glob('../../../plants/*/*/recipe.json', { query: '?raw', import: 'default' }) as Record<string, () => Promise<string>>;
const ONE = params.has('one');
const IDS = ONE ? ['oak'] : (params.get('ids') ?? 'oak,birch,norway-spruce,hazel').split(',');
const N = Number(params.get('n') ?? 2000), SIZE = Number(params.get('size') ?? 300), HALF = SIZE / 2;

// The land and the woods, the same functions as world-view.ts, so the same species and count stand in the same places.
const height = (x: number, z: number) => 6 * Math.sin(x * 0.011 + 1.3) * Math.cos(z * 0.013) + 3.5 * Math.sin((x * 0.6 + z) * 0.021) + 1.5 * Math.cos(x * 0.043 - z * 0.037) + 0.8 * Math.sin(z * 0.09 + x * 0.02);
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const wood = (x: number, z: number) => smooth(-0.3, 0.35, Math.sin(x / 53 + 0.7) * Math.cos(z / 61) + 0.5 * Math.sin((x + z) / 29));
const packOf = (r: Recipe): Promise<BarkTextures | null> => {
  const name = r.surface.barkPack;
  return !name || name === 'none' ? Promise.resolve(null) : loadBarkPack(`${import.meta.env.BASE_URL}bark`, name).catch(() => null);
};
const CONIFER = new Set(['norway-spruce', 'scots-pine', 'larch', 'douglas-fir', 'juniper']);

async function recipeOf(id: string) {
  const key = Object.keys(files).find((f) => f.endsWith(`/${id}/recipe.json`));
  if (!key) throw new Error(`no plant ${id}`);
  return normalise(JSON.parse(await files[key]()) as Recipe);
}

async function main() {
  const hud = document.getElementById('hud')!;
  // (a drop of clusters, the index budget overflowing, is shown in red between @@ marks)
  const say = (s: string) => { hud.textContent = ''; s.split('@@').forEach((part, i) => { const e = document.createElement('span'); e.textContent = part; if (i % 2) e.style.color = '#ff5a4a'; hud.appendChild(e); }); };
  const gpuMod = await import('@foliage/three/gpu');
  const { WebGPURenderer, MeshStandardNodeMaterial, RenderPipeline } = await import('three/webgpu');
  const bench = params.has('bench');
  let renderer: InstanceType<typeof WebGPURenderer> | null = null;
  try {
    if (await gpuMod.webgpuAvailable()) {
      // (the species' vertices can pass WebGPU's default 256 MB buffer and 128 MB binding: ask for what the adapter has)
      const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
      const lim = adapter?.limits;
      const requiredLimits = lim ? { maxBufferSize: lim.maxBufferSize, maxStorageBufferBindingSize: lim.maxStorageBufferBindingSize, maxStorageBuffersPerShaderStage: lim.maxStorageBuffersPerShaderStage } : undefined;
      renderer = new WebGPURenderer({ antialias: true, powerPreference: 'high-performance', trackTimestamp: true, ...(requiredLimits ? { requiredLimits } : {}) } as ConstructorParameters<typeof WebGPURenderer>[0]);
      await renderer.init();
      if (!(renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend) { renderer.dispose(); renderer = null; }
    }
  } catch { renderer = null; }
  if (!renderer) { say('This browser cannot draw WebGPU, so the cluster forest is not shown.'); W.__gpu = false; W.__ready = true; return; }
  gpuMod.ownOutput(renderer);
  W.__gpu = true;
  const w0 = Number(params.get('w') ?? innerWidth), h0 = Number(params.get('h') ?? innerHeight);
  renderer.setPixelRatio(Math.min(2, Number(params.get('pr') ?? devicePixelRatio)));
  renderer.setSize(w0, h0);
  renderer.shadowMap.enabled = true;
  document.getElementById('stage')!.appendChild(renderer.domElement);

  const scene = new THREE.Scene(), sky = new THREE.Color(0xa9bfd3);
  // (a plain colour background reaches the canvas unconverted under WebGPU: given in sRGB numbers)
  scene.background = sky.clone().convertLinearToSRGB();
  scene.fog = new THREE.Fog(sky, 120, Math.max(500, SIZE * 0.9));
  scene.add(new THREE.HemisphereLight(0xd4e3ff, 0x5a5040, 1.25));
  const sun = new THREE.DirectionalLight(0xfff0d8, 2.6);
  sun.castShadow = params.get('shadow') !== 'off';
  const SR = 60;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -SR, right: SR, top: SR, bottom: -SR, near: 1, far: 400 });
  sun.shadow.bias = -0.0005;
  scene.add(sun, sun.target);
  const camera = new THREE.PerspectiveCamera(60, w0 / h0, 0.1, 3000);

  // the ground: the height function on a grid, plain colour
  const plane = new THREE.PlaneGeometry(SIZE * 1.4, SIZE * 1.4, 160, 160).rotateX(-Math.PI / 2);
  const pp = plane.attributes.position;
  for (let i = 0; i < pp.count; i++) pp.setY(i, height(pp.getX(i), pp.getZ(i)));
  plane.computeVertexNormals();
  const groundMat = gpuMod.withOutput(new MeshStandardNodeMaterial({ color: 0x4f5a34, roughness: 1 }));
  const ground = new THREE.Mesh(plane, groundMat);
  ground.receiveShadow = true;
  scene.add(ground);

  // ---- the species: grown, made solid, clustered and voxelised, one Web Worker a species, side by side ----
  const plants: ClusteredPlant[] = [], voxels: VoxelBricksExact[] = [], looks = [], rules: ScatterSpecies[] = [], kinds: string[] = [];
  // (core's default leaf budget, 1,500,000 triangles, costs 137-402 MB a species; 400,000 is the cluster engineer's
  // recommendation for a forest)
  const leafTris = Number(params.get('leaf') ?? 400000);
  const RES = Number(params.get('res') ?? 96);
  const t0 = performance.now(), buildMs: Record<string, { cluster: number; voxel: number; wall: number }> = {};
  const recipes = await Promise.all(IDS.map(recipeOf));
  const stage = IDS.map(() => 'waiting');
  const progress = () => say(`Building the species in ${IDS.length} workers (${((performance.now() - t0) / 1000).toFixed(0)} s)\n${IDS.map((id, i) => `${id}: ${stage[i]}`).join('\n')}`);
  const tick = setInterval(progress, 500);
  const built = await Promise.all(recipes.map((recipe, i) => new Promise<{ plant: ClusteredPlant; voxel: VoxelBricksExact }>((ok, fail) => {
    const w = new Worker(new URL('../../../packages/three/src/forest/build-worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent) => {
      const m = e.data as { stage: string; plant?: ClusteredPlant; voxel?: VoxelBricksExact; ms?: { cluster: number; voxel: number }; message?: string };
      stage[i] = m.stage; progress();
      if (m.stage === 'done') { buildMs[IDS[i]] = { ...m.ms!, wall: Math.round(performance.now() - t0) }; w.terminate(); ok({ plant: m.plant!, voxel: m.voxel! }); }
      if (m.stage === 'failed') { w.terminate(); fail(new Error(`${IDS[i]}: ${m.message}`)); }
    };
    w.onerror = (e) => { w.terminate(); fail(new Error(`${IDS[i]}: the worker failed (${e.message})`)); };
    w.postMessage({ recipe, leafTriangles: leafTris, voxelRes: RES, instanced: params.get('inst') !== '0', thinError: Number(params.get('thin') ?? 0) || undefined, kiteFloor: Number(params.get('kite') ?? 0) || undefined, leafPx: params.has('leafpx') ? Number(params.get('leafpx')) / Number(params.get('cut') ?? 4) : undefined });
  })));
  clearInterval(tick);
  // The bark (T-1133): each species' detailed bark baked once into the game tier's tile, before the first frame. The
  // plant is grown and made with barkQuality 'baked' (as world.html does), so the tile is baked from the real trunk's
  // girth and the same bark pack; prepareGameBark awaits the bake, which puts the renderer's target back before each
  // read-back it awaits. The plant itself is then dropped; its tile textures are kept.
  const tiles: ({ colour: THREE.Texture; surface: THREE.Texture; metres: number } | null)[] = recipes.map(() => null);
  let barkMs = 0;
  if (params.get('bark') !== 'plain') {
    const tb = performance.now();
    gpuMod.registerGPU(); gpuMod.registerGameGPU();
    const game = await import('@foliage/three/game');
    game.useGameBark();
    for (let i = 0; i < recipes.length; i++) {
      stage[i] = 'baking its bark'; progress();
      const recipe = recipes[i], plant = createPlant(grow({ ...recipe, detail: 1 }), recipe, { bark: await packOf(recipe), barkQuality: 'baked' });
      await game.prepareGameBark(renderer as never, plant);
      let t: { colour: THREE.Texture; surface: THREE.Texture; metres: number } | null = null;
      plant.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; const bt = m && !Array.isArray(m) ? (m.userData.barkTile as typeof t) : null; if (bt && !t) t = bt; });
      tiles[i] = t;
    }
    barkMs = Math.round(performance.now() - tb);
  }
  for (let i = 0; i < IDS.length; i++) {
    const id = IDS[i], recipe = recipes[i], plant = built[i].plant;
    plants.push(plant); voxels.push(built[i].voxel);
    const su = recipe.surface as { bark?: string; barkDeep?: string; leaf?: string };
    const mo = (recipe as { motion?: { sway?: number; flutter?: number } }).motion ?? {};
    const fo = (recipe.foliage ?? {}) as { blossom?: number; gloss?: number; thickness?: number; underside?: string };
    looks.push({ atlas: leafTextures(recipe) as [THREE.Texture, THREE.Texture], blossom: fo.blossom ?? 0, leaf: su.leaf, bark: su.bark ?? '#5b4636', barkDeep: su.barkDeep ?? '#2a211b', height: plant.bounds.max[1], sway: mo.sway ?? 0.5, flutter: mo.flutter ?? 0.5,
      variation: (recipe.surface as { leafVariation?: number }).leafVariation ?? 0.35, gloss: fo.gloss, thickness: fo.thickness, underside: fo.underside && fo.underside !== '#000000' ? fo.underside : undefined, needles: CONIFER.has(id),
      barkTile: tiles[i] });
    const bush = recipe.kind === 'bush', con = CONIFER.has(id);
    kinds.push(recipe.kind);
    rules.push(bush
      ? { density: 1, spacing: 2, scale: [0.8, 1.25], mask: (x, z) => 0.35 + 0.65 * (1 - wood(x, z)), slope: [0, 32] }
      : { density: 1, spacing: 3.5, scale: [0.85, 1.15], mask: (x, z) => wood(x, z) * (con ? smooth(-4, 4, height(x, z)) : 1 - 0.7 * smooth(0, 8, height(x, z))), slope: [0, 28] });
  }
  const clusterMs = Math.round(performance.now() - t0);

  // ---- the layout: world.html's scatter call, so the same plants stand in the same places ----
  const area: [number, number, number, number] = [-HALF, -HALF, HALF, HALF];
  const share = N / (SIZE * SIZE) / IDS.length;
  const placed = ONE
    ? [{ count: 1, positions: new Float32Array([0, height(0, 0), 0]), yaw: new Float32Array([0.4]), scale: new Float32Array([1]), seed: new Uint32Array([1]) }]
    : scatter({ area, height, seed: 963, count: N, species: rules.map((r, i) => ({ ...r, density: share * 1.6 * (kinds[i] === 'bush' ? 0.5 : 1) })) });

  const CPU = params.has('cpu');
  const OCCL = params.get('occl') ?? 'on', FAR = Number(params.get('far') ?? 1.5);
  const VIS = params.get('vis') === '1';
  if (CPU) say('The CPU cut (&cpu) was the first slice; it is gone. Showing the card cut.');
  forestProbe.mode = params.get('probe') ?? '';
  forestShading.model = params.get('light') === 'lambert' ? 'lambert' : 'standard';
  // (any of the thinned leaves' shading modes, CoarseMode in forest/material.ts; an unknown name falls back to 'full')
  if (params.has('coarse')) { const c = params.get('coarse') as CoarseMode; forestLeaf.coarse = COARSE_MODES.includes(c) ? c : 'full'; }
  if (params.has('fade')) forestLeaf.fade = params.get('fade') === 'vertex' ? 'vertex' : 'pixel';
  const forest: ClusterForest = createClusterForest(renderer, {
    plants, looks, instances: placed, threshold: Number(params.get('cut') ?? 4), shadowThreshold: Number(params.get('scut') ?? 16),
    triangleBudget: Number(params.get('tris') ?? 7) * 1e6, shadowTriangleBudget: Number(params.get('stris') ?? 3) * 1e6,
    voxels: FAR > 0 ? voxels : undefined, farPx: FAR, sun: sun.castShadow ? sun : undefined, occlusion: OCCL !== 'off',
    indexed: params.get('index') !== '0', voxelDepth: params.get('vdepth') === 'hit' ? 'hit' : 'box', voxelShadow: params.get('vshadow') === 'on', indexBudget: params.has('budget') ? Number(params.get('budget')) : undefined,
    recordBudget: params.has('recs') ? Number(params.get('recs')) * 1e6 : undefined, shadowRecordBudget: params.has('srecs') ? Number(params.get('srecs')) * 1e6 : undefined, instancedLeaves: params.get('leafdraw') !== 'expand',
    visibility: VIS, visSamples: Number(params.get('aa') ?? 4),
  });
  forest.culling.show = OCCL === 'show';
  forest.culling.frustum = !params.has('nofrustum');
  forest.culling.cone = !params.has('nocone');
  forest.setDebug(params.has('rows') ? 2 : params.has('level') ? 1 : 0);
  scene.add(forest.group);

  // ---- the eye ----
  const { OrbitControls } = await import('three/addons/controls/OrbitControls.js');
  const controls = new OrbitControls(camera, renderer.domElement);
  const v3 = (s: string | null, d: number[]) => new THREE.Vector3(...((s ? s.split(',').map(Number) : d) as [number, number, number]));
  const top = plants[0].bounds.max[1];
  if (params.get('eye') === 'world') {
    camera.position.set(0, height(0, -HALF * 0.6) + 1.7, -HALF * 0.6);
    controls.target.set(0, 6, 0);
  } else if (ONE) {
    camera.position.copy(v3(params.get('at'), [top * 1.1, top * 0.6, top * 1.3]));
    controls.target.copy(v3(params.get('look'), [0, top * 0.5, 0]));
  } else {
    camera.position.copy(v3(params.get('at'), [0, 30, -HALF * 0.75]));
    controls.target.copy(v3(params.get('look'), [0, 4, 0]));
  }
  controls.update();
  const follow = () => {
    const sunDir = new THREE.Vector3(-0.45, 0.62, -0.35).normalize(), c = controls.target;
    sun.target.position.copy(c); sun.position.copy(c).addScaledVector(sunDir, 200);
    sun.updateMatrixWorld(); sun.target.updateMatrixWorld();
  };

  // ---- frames, counters, timing ----
  const r = renderer as unknown as { backend: { device: GPUDevice }; hasFeature(f: string): boolean; resolveTimestampsAsync(t?: string): Promise<number | undefined> };
  const timed = r.hasFeature('timestamp-query');
  let fps = 0, frameMs = 0, gpuCull = 0, gpuDraw = 0;
  // (the real count, T-1136: the forest's own (camera, sun), the ground in each pass, the copy to the screen)
  const drawCalls = () => { const d = forest.drawCalls(); return d.camera + d.sun + (sun.castShadow ? 2 : 1) + (OCCL !== 'off' ? 1 : 0); };
  const noRecords = params.get('index') === '0' && params.get('inst') !== '0';
  const show = () => {
    const c = forest.counters, s = forest.stats;
    say(`cluster forest · WebGPU · ${s.instances} plants (${IDS.join(', ')}) · ${s.clusters} clusters in the table · ${(s.bytes / 1048576).toFixed(0)} MB on the card
cut ${forest.threshold} px (used ${forest.cut.toFixed(1)}; budget ${(forest.triangleBudget / 1e6).toFixed(1)} M) · sun's cut ${forest.shadowThreshold} texels (used ${forest.shadowCut.toFixed(1)}; budget ${(forest.shadowTriangleBudget / 1e6).toFixed(1)} M) · bark ${tiles.some(Boolean) ? `baked tiles (${barkMs} ms)` : 'plain'} · voxels at ${forest.farPx} px a cell${FAR > 0 ? '' : ' (off)'} · frustum ${forest.culling.frustum ? 'on' : 'off'} · cone ${forest.culling.cone ? 'on' : 'off'} · occlusion ${OCCL} · shading ${forest.visibility ? 'once a pixel (vis)' : 'in place'}${params.has('level') ? ' · colour by level' : ''}
plants: clusters ${c.instances} · voxels ${c.voxels} (wholly or fading; ${c.hiddenVoxels} more hidden) · hidden ${c.hiddenPlants} · clusters tested ${c.tested} · drawn ${c.clusters} · hidden ${c.hiddenClusters} · triangles ${(c.triangles / 1e6).toFixed(2)} M · index budget ${s.indexBudget} + sun ${s.shadowIndexBudget} clusters (${(((s.indexBudget + s.shadowIndexBudget) * 384 * 4) / 1048576).toFixed(0)} MB, ceiling ${s.indexCeiling})${c.overflow ? ` · @@DROPPED ${c.overflow} clusters this frame@@` : ''}
sun's pass: plants ${c.shadowPlants} · clusters ${c.shadowClusters} · triangles ${(c.shadowTriangles / 1e6).toFixed(2)} M · draw calls ${drawCalls()} (forest ${forest.drawCalls().camera} + sun ${forest.drawCalls().sun}, ground ${sun.castShadow ? 2 : 1}${scenePass ? ', copy 1' : ''}; three's counter misses indirect draws: it says ${calls})${forest.recordCut ? ' · @@record lists full: cut made coarser@@' : ''}${noRecords ? '\n@@&index=0 draws triangle leaves only: add &inst=0 (leaf records are not drawn here)@@' : ''}
${fps ? `${fps.toFixed(0)} fps · ${frameMs.toFixed(1)} ms a frame · ` : ''}${timed ? `GPU compute (cuts, pyramid) ${gpuCull.toFixed(2)} ms · render (sun's shadow, colour${scenePass ? ', copy' : ''}) ${gpuDraw.toFixed(2)} ms` : ''}`);
  };
  let calls = 0;
  // With occlusion the frame is drawn into a target with a depth texture (three's pass node), copied to the screen,
  // and its depth made into the pyramid the next frame culls by. The copy is one full-screen draw. The target is
  // multisampled (`&aa=<samples>`, default 4; 0 = none); the pyramid's compute pass still reads its depth texture
  // (T-1131: no error, and 35,238 clusters found hidden with 4 samples against 35,219 with none; how three resolves the
  // depth was not looked into). Cost: +0.4 ms at the world eye at a 4-px cut, +1.8 ms at 1 px.
  const scenePass = OCCL !== 'off' ? pass(scene, camera, { samples: Number(params.get('aa') ?? 4) }) : null;
  const pipeline = scenePass ? new RenderPipeline(renderer) : null;
  if (pipeline && scenePass) { pipeline.outputNode = scenePass; pipeline.outputColorTransform = false; }
  const depthTex = scenePass ? (scenePass.getTexture('depth') as unknown as import('three/webgpu').DepthTexture) : null;
  // (three advances its node frame only in its own animation loop; a pass node renders once a node frame, so frames
  // drawn by a script outside that loop (the benches) would draw the scene once and then only copy it: advanced here)
  const nodeFrame = (renderer as unknown as { _nodes: { nodeFrame: { update(): void } } })._nodes.nodeFrame;
  const frame = (t: number) => {
    nodeFrame.update();
    follow(); forest.update(camera, t);
    if (pipeline && depthTex) {
      pipeline.render();
      const sz = renderer!.getDrawingBufferSize(new THREE.Vector2());
      forest.afterRender(depthTex, sz.x, sz.y);
    } else renderer!.render(scene, camera);
    calls = (renderer!.info.render as { drawCalls?: number }).drawCalls ?? 0;
  };
  const queue = r.backend.device.queue;
  const med = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length ? +s[Math.floor(s.length / 2)].toFixed(3) : null; };
  /** Frames back to back, each waited for; GPU ms of the culling (compute) and the drawing (render, shadow included). */
  const benchFrames = async (frames: number, place: (i: number) => void) => {
    const cpu: number[] = [], cull: number[] = [], draw: number[] = [], tris: number[] = [], cl: number[] = [], tested: number[] = [], inst: number[] = [];
    const hid: number[] = [], hidP: number[] = [], vox: number[] = [], hidV: number[] = [], stri: number[] = [];
    for (let i = -10; i < frames; i++) {
      place(Math.max(0, i));
      const a = performance.now();
      frame(Math.max(0, i) / 60);
      await queue.onSubmittedWorkDone();
      const ms = performance.now() - a;
      const cm = timed ? await r.resolveTimestampsAsync('compute') : 0, dm = timed ? await r.resolveTimestampsAsync('render') : 0;
      if (i < 0) continue;
      const c = await forest.readCounters();
      cpu.push(ms); if (cm) cull.push(cm); if (dm) draw.push(dm);
      tris.push(c.triangles); cl.push(c.clusters); tested.push(c.tested); inst.push(c.instances);
      hid.push(c.hiddenClusters); hidP.push(c.hiddenPlants); vox.push(c.voxels); hidV.push(c.hiddenVoxels); stri.push(c.shadowTriangles);
    }
    return { frames, frame: med(cpu), gpuCull: med(cull), gpuDraw: med(draw), gpu: med(cull.map((x, i) => x + (draw[i] ?? 0))), triangles: med(tris), clusters: med(cl), tested: med(tested), plantsDrawn: med(inst), hiddenClusters: med(hid), hiddenPlants: med(hidP), voxelPlants: med(vox), hiddenVoxelPlants: med(hidV), shadowTriangles: med(stri), drawCalls: drawCalls(), occlusion: OCCL, farPx: FAR, plants: forest.stats.instances, species: IDS, size: [renderer!.domElement.width, renderer!.domElement.height], threshold: forest.threshold };
  };
  const path = (i: number, frames: number) => {
    // (a fixed flight: in over the woods from the south-west edge at 12 m over the ground, looking ahead and down a little)
    const u = i / Math.max(1, frames - 1), x = -HALF * 0.7 + u * HALF * 1.2, z = -HALF * 0.7 + u * HALF * 0.9;
    camera.position.set(x, height(x, z) + 12, z);
    camera.lookAt(x + 40, height(x + 40, z + 30) + 2, z + 30);
  };
  W.__forest = {
    forest, camera, renderer, scene, placed, plants, height, show,
    stats: () => ({ ...forest.stats, counters: forest.counters, buildMs, clusterMs }),
    bench: (frames = 120) => { controls.enabled = false; return benchFrames(frames, (i) => path(i, frames)); },
    benchAt: (frames = 120) => benchFrames(frames, () => {}),
    /** A second measure where timestamps cannot be trusted: wall time a frame over `frames` frames, each waited for by
     * mapping a buffer back (a map waits for all the work submitted before it), `place(i)` moving the eye or not. */
    async wall(frames = 200, fly = false) {
      const go = (i: number) => { if (fly) path(i % 120, 120); frame(i / 60); };
      for (let i = 0; i < 10; i++) { go(i); await forest.readCounters(); }
      const t: number[] = [];
      for (let i = 0; i < frames; i++) { const a = performance.now(); go(i); await forest.readCounters(); t.push(performance.now() - a); }
      return { median: med(t), mean: +(t.reduce((x, y) => x + y, 0) / t.length).toFixed(2) };
    },
    frame,
    /** The cut core's selectCut gives for every instance from this eye (no culling): clusters and triangles, to set
     * against the card's counters taken with &nofrustum&nocone. */
    cpuCount() {
      const e = camera.position, ps = renderer!.getDrawingBufferSize(new THREE.Vector2()).y / (2 * Math.tan((camera.fov * Math.PI) / 360));
      let clusters = 0, triangles = 0;
      placed.forEach((p, s) => {
        for (let i = 0; i < p.count; i++) {
          const sc = p.scale[i], c = Math.cos(p.yaw[i]), sn = Math.sin(p.yaw[i]);
          const dx = (e.x - p.positions[i * 3]) / sc, dy = (e.y - p.positions[i * 3 + 1]) / sc, dz = (e.z - p.positions[i * 3 + 2]) / sc;
          for (const r of selectCut(plants[s], [dx * c - dz * sn, dy, dx * sn + dz * c], ps, forest.threshold)) { clusters++; triangles += plants[s].clusterInfo[r * 8 + 1]; }
        }
      });
      return { clusters, triangles };
    },
    setEye(at: number[], look: number[]) { camera.position.set(at[0], at[1], at[2]); controls.target.set(look[0], look[1], look[2]); controls.update(); },
  };

  say('Compiling');
  frame(0);
  await queue.onSubmittedWorkDone();
  for (let i = 0; i < 3; i++) { frame(0); await queue.onSubmittedWorkDone(); }
  if (timed) { await r.resolveTimestampsAsync('compute'); await r.resolveTimestampsAsync('render'); }
  await forest.readCounters();
  show();
  W.__load = { clusterMs, buildMs, barkMs };
  if (bench) {
    W.__bench = await (W.__forest as { bench(n?: number): Promise<unknown> }).bench(120);
    show();
  }
  W.__ready = true;
  if (params.has('shot') || bench) return;
  const clock = new THREE.Clock();
  let last = performance.now(), n = 0, acc = 0;
  renderer.setAnimationLoop(() => {
    const a = performance.now();
    controls.update();
    frame(clock.getElapsedTime());
    frameMs = performance.now() - a;
    n++; acc += a - last; last = a;
    if (acc > 500) {
      fps = (n * 1000) / acc; n = 0; acc = 0;
      if (timed) { r.resolveTimestampsAsync('compute').then((v) => { gpuCull = v ?? 0; }); r.resolveTimestampsAsync('render').then((v) => { gpuDraw = v ?? 0; }); }
      show();
    }
  });
}

main().catch((e) => {
  document.getElementById('hud')!.textContent = `The forest failed: ${(e as Error).message}`;
  console.error(e);
  Object.assign(window, { __ready: true });
});
