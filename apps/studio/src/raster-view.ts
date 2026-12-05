// raster.html: the cluster forest drawn partly by a compute rasteriser, beside the hardware path, on the same forest
// forest.html shows (the same species, scatter and land), to measure which is faster where.
//
// Default (T-1140): the forest's LEAF RECORDS (forest.html's default path): the forest itself (createClusterForest)
// culls and draws, and the record rasteriser (raster-records.ts) takes the records whose leaf spans at most N pixels
// from the forest's own lists, in place, and draws them by compute. Bark and the rest stay on the hardware.
//   /raster.html                 oak, birch, Norway spruce and hazel, 2,000 plants on a 300 m square, cut 4
//   &ids=a,b&n=&size=&leaf=      as forest.html (leaf triangle budget default 400,000 as forest.html)
//   &mode=hw|sw|split            all hardware (the forest as it is) / all compute (but records nearer than 1.5 m to the
//                                eye's plane) / split by leaf size (default)
//   &split=<px>                  records whose leaf reaches at most this many pixels go to compute (4)
//   &eye=world|overview          forest8's eyes: (0, h + 1.7, -90) to (0, 6, 0); (0, 30, -112.5) to (0, 4, 0) (default)
//   &cut=<px>&recs=<millions>    the cut (4) and the camera's record list (12)
//   &tint                        the compute-drawn pixels magenta
//   &noshadow  &aa=0             no sun shadow; no antialiasing (default on, as forest.html)
// Differences from forest.html, the same in every mode: no voxel far level (every tree by clusters and records), no
// occlusion culling (the compute pixels would have to reach the depth pyramid), no triangle budgets (the cut stays
// fixed), plain bark (no baked tile). The sun's shadow is the forest's own sun pass (hardware) in every mode.
// window.__raster: set(mode, px), view(eye), draw(), bench(frames), counters(), show().
//
// &inst=0 (T-1126): the OLD triangle-leaf clusters (forest.html?inst=0) and the cluster rasteriser of raster.ts:
//   &mode=hw|sw|split&split=<px>&view=near|mid|far&cut=<px> (default 1)&tint&noshadow&w=&h=&pr=&aa=0
// The shadow there too is drawn, in every mode, from the full visible list by the hardware.
import * as THREE from 'three';
import { grow, normalise, type Recipe } from '@foliage/core';
import { scatter, type ScatterSpecies } from '@foliage/core/world';
import { buildClusters, type ClusteredPlant } from '@foliage/core/cluster';
import { leafTextures } from '@foliage/three';
import { cullPass, forestWind, packForest, speciesMaterial, SLOT_VERTICES, type SpeciesLook } from '@foliage/three/forest';
import { createClusterRaster } from '../../../packages/three/src/forest/raster';
import { createRecordRaster } from '../../../packages/three/src/forest/raster-records';
import { createClusterForest } from '@foliage/three/forest';

const params = new URLSearchParams(location.search);
const W = window as unknown as Record<string, unknown>;
const files = import.meta.glob('../../../plants/*/*/recipe.json', { query: '?raw', import: 'default' }) as Record<string, () => Promise<string>>;
const IDS = (params.get('ids') ?? 'oak,birch,norway-spruce,hazel').split(',');
const N = Number(params.get('n') ?? 2000), SIZE = Number(params.get('size') ?? 300), HALF = SIZE / 2;
// (forest-view.ts's land and woods, so the same plants stand in the same places)
const height = (x: number, z: number) => 6 * Math.sin(x * 0.011 + 1.3) * Math.cos(z * 0.013) + 3.5 * Math.sin((x * 0.6 + z) * 0.021) + 1.5 * Math.cos(x * 0.043 - z * 0.037) + 0.8 * Math.sin(z * 0.09 + x * 0.02);
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const wood = (x: number, z: number) => smooth(-0.3, 0.35, Math.sin(x / 53 + 0.7) * Math.cos(z / 61) + 0.5 * Math.sin((x + z) / 29));
const CONIFER = new Set(['norway-spruce', 'scots-pine', 'larch', 'douglas-fir', 'juniper']);
const VIEWS: Record<string, { at: [number, number, number]; look: [number, number, number] }> = {
  near: { at: [0, height(0, -HALF * 0.6) + 1.7, -HALF * 0.6], look: [0, 6, 0] },
  mid: { at: [0, 30, -HALF * 0.75], look: [0, 4, 0] },
  far: { at: [-HALF * 0.3, 45, -HALF * 2.4], look: [0, 0, 0] },
};

async function recipeOf(id: string) {
  const key = Object.keys(files).find((f) => f.endsWith(`/${id}/recipe.json`));
  if (!key) throw new Error(`no plant ${id}`);
  return normalise(JSON.parse(await files[key]()) as Recipe);
}

async function mainTriangles() {
  const hud = document.getElementById('hud')!;
  const say = (s: string) => { hud.textContent = s; };
  const gpuMod = await import('@foliage/three/gpu');
  const { WebGPURenderer, MeshStandardNodeMaterial, StorageBufferAttribute } = await import('three/webgpu');
  let renderer: InstanceType<typeof WebGPURenderer> | null = null;
  try {
    if (await gpuMod.webgpuAvailable()) {
      renderer = new WebGPURenderer({ antialias: params.get('aa') !== '0', powerPreference: 'high-performance', trackTimestamp: true });
      await renderer.init();
      if (!(renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend) { renderer.dispose(); renderer = null; }
    }
  } catch { renderer = null; }
  if (!renderer) { say('This browser cannot draw WebGPU, so the compute rasteriser is not shown.'); W.__gpu = false; W.__ready = true; return; }
  gpuMod.ownOutput(renderer);
  W.__gpu = true;
  const w0 = Number(params.get('w') ?? innerWidth), h0 = Number(params.get('h') ?? innerHeight);
  renderer.setPixelRatio(Math.min(2, Number(params.get('pr') ?? 1)));
  renderer.setSize(w0, h0);
  renderer.shadowMap.enabled = !params.has('noshadow');
  document.getElementById('stage')!.appendChild(renderer.domElement);

  const scene = new THREE.Scene(), sky = new THREE.Color(0xa9bfd3);
  scene.background = sky.clone().convertLinearToSRGB();
  scene.fog = new THREE.Fog(sky, 120, Math.max(500, SIZE * 0.9));
  scene.add(new THREE.HemisphereLight(0xd4e3ff, 0x5a5040, 1.25));
  const sun = new THREE.DirectionalLight(0xfff0d8, 2.6);
  sun.castShadow = !params.has('noshadow');
  const SR = 60;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -SR, right: SR, top: SR, bottom: -SR, near: 1, far: 400 });
  sun.shadow.bias = -0.0005;
  // (the shadow pass sees layer 1 only: the full-list hardware meshes, the same in every mode)
  sun.shadow.camera.layers.set(1);
  scene.add(sun, sun.target);
  const camera = new THREE.PerspectiveCamera(60, w0 / h0, 0.1, 3000);

  const plane = new THREE.PlaneGeometry(SIZE * 1.4, SIZE * 1.4, 160, 160).rotateX(-Math.PI / 2);
  const pp = plane.attributes.position;
  for (let i = 0; i < pp.count; i++) pp.setY(i, height(pp.getX(i), pp.getZ(i)));
  plane.computeVertexNormals();
  const ground = new THREE.Mesh(plane, gpuMod.withOutput(new MeshStandardNodeMaterial({ color: 0x4f5a34, roughness: 1 })));
  ground.receiveShadow = true;
  scene.add(ground);

  // ---- species, as forest-view.ts ----
  const plants: ClusteredPlant[] = [], looks: SpeciesLook[] = [], rules: ScatterSpecies[] = [], kinds: string[] = [];
  const leafTris = params.get('leaf') ? Number(params.get('leaf')) : undefined;
  for (const id of IDS) {
    say(`Clustering ${id}`);
    await new Promise((ok) => setTimeout(ok, 0));
    const recipe = await recipeOf(id);
    const plant = buildClusters(recipe, grow({ ...recipe, detail: 1 }), leafTris ? { leafTriangles: leafTris } : {});
    plants.push(plant);
    const su = recipe.surface as { bark?: string; barkDeep?: string };
    const mo = (recipe as { motion?: { sway?: number; flutter?: number } }).motion ?? {};
    looks.push({ atlas: leafTextures(recipe) as [THREE.Texture, THREE.Texture], bark: su.bark ?? '#5b4636', barkDeep: su.barkDeep ?? '#2a211b', height: plant.bounds.max[1], sway: mo.sway ?? 0.5, flutter: mo.flutter ?? 0.5 });
    const bush = recipe.kind === 'bush', con = CONIFER.has(id);
    kinds.push(recipe.kind);
    rules.push(bush
      ? { density: 1, spacing: 2, scale: [0.8, 1.25], mask: (x, z) => 0.35 + 0.65 * (1 - wood(x, z)), slope: [0, 32] }
      : { density: 1, spacing: 3.5, scale: [0.85, 1.15], mask: (x, z) => wood(x, z) * (con ? smooth(-4, 4, height(x, z)) : 1 - 0.7 * smooth(0, 8, height(x, z))), slope: [0, 28] });
  }
  const area: [number, number, number, number] = [-HALF, -HALF, HALF, HALF];
  const share = N / (SIZE * SIZE) / IDS.length;
  const placed = scatter({ area, height, seed: 963, count: N, species: rules.map((r, i) => ({ ...r, density: share * 1.6 * (kinds[i] === 'bush' ? 0.5 : 1) })) });

  // ---- the forest's buffers and culling pass, built here (as cluster-forest.ts does) so the raster can share them ----
  const packed = packForest(plants);
  const S = plants.length, capacity = 600000;
  const total = placed.reduce((n, p) => n + p.count, 0);
  const instArr = new Float32Array(Math.max(1, total) * 8);
  let at = 0;
  placed.forEach((p, s) => { for (let i = 0; i < p.count; i++, at++) instArr.set([p.positions[i * 3], p.positions[i * 3 + 1], p.positions[i * 3 + 2], p.yaw[i], p.scale[i], s, 0, 0], at * 8); });
  const instances = new StorageBufferAttribute(instArr, 4);
  const pass = cullPass(packed, instances, Math.max(1, total), capacity);
  const buffers = {
    vertices: new StorageBufferAttribute(packed.vertices, 1), indices: new StorageBufferAttribute(packed.indices, 1),
    info: new StorageBufferAttribute(packed.info, 4), instances,
  };
  const wind = forestWind();
  // (a) the forest as it is: every visible cluster by the hardware
  const allMeshes = looks.map((look, s) => {
    const g = new THREE.BufferGeometry();
    g.setDrawRange(0, capacity * SLOT_VERTICES);
    g.setIndirect(pass.args as never, s * 16);
    const m = new THREE.Mesh(g, speciesMaterial({ ...buffers, visible: pass.visible, counts: { vertices: packed.vertices.length / 8, indices: packed.indices.length, clusters: packed.info.length / 4, instances: Math.max(1, total), visible: S * capacity } }, s, capacity, look, wind));
    m.frustumCulled = false; m.castShadow = true; m.receiveShadow = true;
    scene.add(m);
    return m;
  });
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  const raster = createClusterRaster(renderer, { packed, buffers, pass, looks, wind, instances: Math.max(1, total), width: size.x, height: size.y, splitPx: Number(params.get('split') ?? 4) });
  for (const m of raster.hwMeshes) scene.add(m);
  scene.add(raster.resolveMesh);
  raster.tint.value = params.has('tint') ? 0.85 : 0;

  let mode = params.get('mode') ?? 'split';
  const setMode = (m: string, px?: number) => {
    mode = m;
    if (px !== undefined) raster.splitPx = px;
    if (m === 'sw') raster.splitPx = Infinity;
    const hw = m === 'hw';
    // (the full-list meshes: seen in hw mode, always cast the shadow from layer 1)
    for (const a of allMeshes) { a.layers.set(1); if (hw) a.layers.enable(0); }
    for (const b of raster.hwMeshes) b.visible = !hw;
    raster.resolveMesh.visible = !hw;
  };
  setMode(mode, mode === 'sw' ? Infinity : undefined);

  const { OrbitControls } = await import('three/addons/controls/OrbitControls.js');
  const controls = new OrbitControls(camera, renderer.domElement);
  const setView = (v: string) => { const e = VIEWS[v] ?? VIEWS.mid; camera.position.set(...e.at); controls.target.set(...e.look); controls.update(); };
  setView(params.get('view') ?? 'mid');
  const follow = () => {
    const sunDir = new THREE.Vector3(-0.45, 0.62, -0.35).normalize(), c = controls.target;
    sun.target.position.copy(c); sun.position.copy(c).addScaledVector(sunDir, 200);
    sun.updateMatrixWorld(); sun.target.updateMatrixWorld();
  };
  const projScale = () => size.y / (2 * Math.tan((camera.fov * Math.PI) / 360));
  const cullSteps = () => {
    camera.updateMatrixWorld();
    const eye = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld), u = pass.uniforms;
    u.eye.value.copy(eye); u.projScale.value = projScale(); u.threshold.value = Number(params.get('cut') ?? 1); u.far.value = 1e9;
    u.cone.value = 1; u.frustum.value = 1; u.instances.value = total;
    const pv = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), fr = new THREE.Frustum().setFromProjectionMatrix(pv, camera.coordinateSystem);
    fr.planes.forEach((p, i) => u.planes[i].set(p.normal.x, p.normal.y, p.normal.z, p.constant));
    return () => renderer!.compute([pass.reset, pass.cull]);
  };
  const frame = (t: number) => {
    follow(); wind.time.value = t;
    cullSteps()();
    if (mode !== 'hw') raster.update(camera);
    renderer!.render(scene, camera);
  };

  // ---- bench: frames back to back, each waited for, GPU ms by step from timestamp queries ----
  const r = renderer as unknown as { backend: { device: GPUDevice }; hasFeature(f: string): boolean; resolveTimestampsAsync(t?: string): Promise<number | undefined> };
  const timed = r.hasFeature('timestamp-query'), queue = r.backend.device.queue;
  const med = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length ? +s[Math.floor(s.length / 2)].toFixed(3) : null; };
  const counters = async () => {
    const f = new Uint32Array(await renderer!.getArrayBufferAsync(pass.counters as never));
    return { forest: { tested: f[0], clusters: f[1], triangles: f[2], plants: f[3], overflow: f[5] }, raster: mode === 'hw' ? null : await raster.readCounters() };
  };
  // (one resolve of the compute timestamps and one of the render timestamps a frame: resolving between the compute
  // steps of one frame gave the same figure for every step, so the raster's own cost is read as the frame's compute
  // total less the culling pass's, measured alone in the hw mode at the same view)
  const bench = async (frames = 30) => {
    const ms: Record<string, number[]> = { compute: [], render: [], gpu: [], wall: [] };
    for (let i = -5; i < frames; i++) {
      follow(); wind.time.value = 0;
      const a = performance.now();
      cullSteps()();
      if (mode !== 'hw') raster.update(camera);
      renderer!.render(scene, camera);
      await queue.onSubmittedWorkDone();
      const wall = performance.now() - a;
      const c = timed ? (await r.resolveTimestampsAsync('compute')) ?? 0 : 0, d = timed ? (await r.resolveTimestampsAsync('render')) ?? 0 : 0;
      if (i < 0) continue;
      ms.compute.push(c); ms.render.push(d); ms.gpu.push(c + d); ms.wall.push(wall);
    }
    const out: Record<string, unknown> = { mode, split: mode === 'split' ? raster.splitPx : mode === 'sw' ? 'all' : null, frames, size: [size.x, size.y] };
    for (const k of Object.keys(ms)) if (ms[k].length) out[k] = med(ms[k]);
    out.counters = await counters();
    return out;
  };
  W.__raster = {
    raster, renderer, camera, scene, pass, counters, bench,
    set: (m: string, px?: number) => setMode(m, px),
    view: (v: string) => setView(v),
    draw: async () => { frame(0); await queue.onSubmittedWorkDone(); },
    show: async () => {
      const c = await counters();
      const f = c.forest, ra = c.raster;
      say(`triangle leaves only (as forest.html?inst=0): leaf records are not rasterised here, so this is not the forest's default path
cluster forest · compute rasteriser · ${total} plants (${IDS.join(', ')}) · ${size.x}×${size.y}
mode ${mode}${mode === 'split' ? ` at ${raster.splitPx} px` : ''} · cut ${params.get('cut') ?? 1} px · forest visible: ${f.clusters} clusters, ${(f.triangles / 1e6).toFixed(2)} M triangles
${ra ? `compute: ${ra.small} clusters, ${(ra.smallTriangles / 1e6).toFixed(2)} M triangles (${ra.big} too big to rasterise, ${ra.behind} behind the eye) · hardware: ${ra.hw} clusters, ${(ra.hwTriangles / 1e6).toFixed(2)} M triangles${ra.near ? ` (${ra.near} near the eye)` : ''}${ra.overflow ? ` · OVERFLOW ${ra.overflow}` : ''}` : 'all by the hardware'}`);
    },
  };

  say('Compiling');
  for (let i = 0; i < 4; i++) { frame(0); await queue.onSubmittedWorkDone(); }
  if (timed) { await r.resolveTimestampsAsync('compute'); await r.resolveTimestampsAsync('render'); }
  await (W.__raster as { show(): Promise<void> }).show();
  W.__ready = true;
  if (params.has('shot')) return;
  const clock = new THREE.Clock();
  renderer.setAnimationLoop(() => { controls.update(); frame(clock.getElapsedTime()); });
}

// ---- the leaf-record path (T-1140) ----
async function mainRecords() {
  const hud = document.getElementById('hud')!;
  const say = (s: string) => { hud.textContent = s; };
  const gpuMod = await import('@foliage/three/gpu');
  const { WebGPURenderer, MeshStandardNodeMaterial } = await import('three/webgpu');
  let renderer: InstanceType<typeof WebGPURenderer> | null = null;
  try {
    if (await gpuMod.webgpuAvailable()) {
      // (as forest.html: the species' buffers can pass WebGPU's default limits)
      const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
      const lim = adapter?.limits;
      const requiredLimits = lim ? { maxBufferSize: lim.maxBufferSize, maxStorageBufferBindingSize: lim.maxStorageBufferBindingSize, maxStorageBuffersPerShaderStage: lim.maxStorageBuffersPerShaderStage } : undefined;
      renderer = new WebGPURenderer({ antialias: params.get('aa') !== '0', powerPreference: 'high-performance', trackTimestamp: true, ...(requiredLimits ? { requiredLimits } : {}) } as ConstructorParameters<typeof WebGPURenderer>[0]);
      await renderer.init();
      if (!(renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend) { renderer.dispose(); renderer = null; }
    }
  } catch { renderer = null; }
  if (!renderer) { say('This browser cannot draw WebGPU, so the compute rasteriser is not shown.'); W.__gpu = false; W.__ready = true; return; }
  gpuMod.ownOutput(renderer);
  W.__gpu = true;
  const w0 = Number(params.get('w') ?? innerWidth), h0 = Number(params.get('h') ?? innerHeight);
  renderer.setPixelRatio(Math.min(2, Number(params.get('pr') ?? 1)));
  renderer.setSize(w0, h0);
  const SHADOW = !params.has('noshadow');
  renderer.shadowMap.enabled = SHADOW;
  document.getElementById('stage')!.appendChild(renderer.domElement);

  // (forest-view.ts's scene: sky, fog, lights, ground)
  const scene = new THREE.Scene(), sky = new THREE.Color(0xa9bfd3);
  scene.background = sky.clone().convertLinearToSRGB();
  scene.fog = new THREE.Fog(sky, 120, Math.max(500, SIZE * 0.9));
  scene.add(new THREE.HemisphereLight(0xd4e3ff, 0x5a5040, 1.25));
  const sun = new THREE.DirectionalLight(0xfff0d8, 2.6);
  sun.castShadow = SHADOW;
  const SR = 60;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -SR, right: SR, top: SR, bottom: -SR, near: 1, far: 400 });
  sun.shadow.bias = -0.0005;
  scene.add(sun, sun.target);
  const camera = new THREE.PerspectiveCamera(60, w0 / h0, 0.1, 3000);
  const plane = new THREE.PlaneGeometry(SIZE * 1.4, SIZE * 1.4, 160, 160).rotateX(-Math.PI / 2);
  const pp = plane.attributes.position;
  for (let i = 0; i < pp.count; i++) pp.setY(i, height(pp.getX(i), pp.getZ(i)));
  plane.computeVertexNormals();
  const ground = new THREE.Mesh(plane, gpuMod.withOutput(new MeshStandardNodeMaterial({ color: 0x4f5a34, roughness: 1 })));
  ground.receiveShadow = true;
  scene.add(ground);

  // ---- the species, built in forest.html's workers (leaf records; the voxels are built too, small, and not used) ----
  const recipes = await Promise.all(IDS.map(recipeOf));
  const leafTris = Number(params.get('leaf') ?? 400000);
  const stage = IDS.map(() => 'waiting');
  const built = await Promise.all(recipes.map((recipe, i) => new Promise<ClusteredPlant>((ok, fail) => {
    const w = new Worker(new URL('../../../packages/three/src/forest/build-worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent) => {
      const m = e.data as { stage: string; plant?: ClusteredPlant; message?: string };
      stage[i] = m.stage; say(`Building the species\n${IDS.map((id, j) => `${id}: ${stage[j]}`).join('\n')}`);
      if (m.stage === 'done') { w.terminate(); ok(m.plant!); }
      if (m.stage === 'failed') { w.terminate(); fail(new Error(`${IDS[i]}: ${m.message}`)); }
    };
    w.onerror = (e) => { w.terminate(); fail(new Error(`${IDS[i]}: the worker failed (${e.message})`)); };
    w.postMessage({ recipe, leafTriangles: leafTris, voxelRes: 8, instanced: true });
  })));
  const looks: SpeciesLook[] = [], rules: ScatterSpecies[] = [], kinds: string[] = [];
  recipes.forEach((recipe, i) => {
    const id = IDS[i], plant = built[i];
    const su = recipe.surface as { bark?: string; barkDeep?: string; leaf?: string };
    const mo = (recipe as { motion?: { sway?: number; flutter?: number } }).motion ?? {};
    const fo = (recipe.foliage ?? {}) as { blossom?: number; gloss?: number; thickness?: number; underside?: string };
    looks.push({ atlas: leafTextures(recipe) as [THREE.Texture, THREE.Texture], blossom: fo.blossom ?? 0, leaf: su.leaf, bark: su.bark ?? '#5b4636', barkDeep: su.barkDeep ?? '#2a211b', height: plant.bounds.max[1], sway: mo.sway ?? 0.5, flutter: mo.flutter ?? 0.5,
      variation: (recipe.surface as { leafVariation?: number }).leafVariation ?? 0.35, gloss: fo.gloss, thickness: fo.thickness, underside: fo.underside && fo.underside !== '#000000' ? fo.underside : undefined, needles: CONIFER.has(id) });
    const bush = recipe.kind === 'bush', con = CONIFER.has(id);
    kinds.push(recipe.kind);
    rules.push(bush
      ? { density: 1, spacing: 2, scale: [0.8, 1.25], mask: (x, z) => 0.35 + 0.65 * (1 - wood(x, z)), slope: [0, 32] }
      : { density: 1, spacing: 3.5, scale: [0.85, 1.15], mask: (x, z) => wood(x, z) * (con ? smooth(-4, 4, height(x, z)) : 1 - 0.7 * smooth(0, 8, height(x, z))), slope: [0, 28] });
  });
  const area: [number, number, number, number] = [-HALF, -HALF, HALF, HALF];
  const share = N / (SIZE * SIZE) / IDS.length;
  const placed = scatter({ area, height, seed: 963, count: N, species: rules.map((r, i) => ({ ...r, density: share * 1.6 * (kinds[i] === 'bush' ? 0.5 : 1) })) });
  const CUT = Number(params.get('cut') ?? 4);
  const forest = createClusterForest(renderer, {
    plants: built, looks, instances: placed, threshold: CUT, shadowThreshold: 16, triangleBudget: 0, shadowTriangleBudget: 0,
    sun: SHADOW ? sun : undefined, occlusion: false, recordBudget: Number(params.get('recs') ?? 12) * 1e6,
  });
  scene.add(forest.group);
  // (the forest's instances as it holds them, for the raster's own copy: the fade stays 0 without voxels)
  const total = placed.reduce((n, p) => n + p.count, 0), instArr = new Float32Array(Math.max(1, total) * 8);
  let at = 0;
  placed.forEach((p, s) => { for (let i = 0; i < p.count; i++, at++) instArr.set([p.positions[i * 3], p.positions[i * 3 + 1], p.positions[i * 3 + 2], p.yaw[i], p.scale[i], s, 0, 0], at * 8); });
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  const raster = createRecordRaster(renderer, { packed: forest.packed, pass: forest.pass, looks, wind: forest.wind, instances: instArr, width: size.x, height: size.y, splitPx: Number(params.get('split') ?? 4) });
  scene.add(raster.resolveMesh);
  raster.tint.value = params.has('tint') ? 0.85 : 0;

  let mode = params.get('mode') ?? 'split';
  const setMode = (m: string, px?: number) => {
    mode = m;
    if (px !== undefined && px !== null) raster.splitPx = px;
    if (m === 'sw') raster.splitPx = Infinity;
    raster.resolveMesh.visible = m !== 'hw';
  };
  setMode(mode, mode === 'sw' ? Infinity : undefined);
  const EYES: Record<string, { at: [number, number, number]; look: [number, number, number] }> = {
    world: { at: [0, height(0, -HALF * 0.6) + 1.7, -HALF * 0.6], look: [0, 6, 0] },
    overview: { at: [0, 30, -HALF * 0.75], look: [0, 4, 0] },
  };
  const target = new THREE.Vector3();
  const setView = (v: string) => {
    const e = EYES[v] ?? (v.includes(';') ? { at: v.split(';')[0].split(',').map(Number) as [number, number, number], look: v.split(';')[1].split(',').map(Number) as [number, number, number] } : EYES.overview);
    camera.position.set(...e.at); target.set(...e.look); camera.lookAt(target); camera.updateMatrixWorld();
  };
  setView(params.get('eye') ?? 'overview');
  const follow = () => {
    const sunDir = new THREE.Vector3(-0.45, 0.62, -0.35).normalize();
    sun.target.position.copy(target); sun.position.copy(target).addScaledVector(sunDir, 200);
    sun.updateMatrixWorld(); sun.target.updateMatrixWorld();
  };
  const frame = (t: number) => {
    follow();
    forest.update(camera, t);
    if (mode !== 'hw') raster.update(camera);
    renderer!.render(scene, camera);
  };
  const r = renderer as unknown as { backend: { device: GPUDevice }; hasFeature(f: string): boolean; resolveTimestampsAsync(t?: string): Promise<number | undefined> };
  const timed = r.hasFeature('timestamp-query'), queue = r.backend.device.queue;
  const med = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length ? +s[Math.floor(s.length / 2)].toFixed(3) : null; };
  const counters = async () => {
    const f = await forest.readCounters();
    const rc = mode === 'hw' ? null : await raster.readCounters();
    const recs = forest.leafRecords.camera.reduce((a, b) => a + b, 0), sunRecs = forest.leafRecords.sun.reduce((a, b) => a + b, 0);
    return { triangles: f.triangles, records: recs, shadowTriangles: f.shadowTriangles, shadowRecords: sunRecs, clusters: f.clusters, plants: f.instances, overflow: f.overflow, raster: rc };
  };
  /** Frames back to back, each submitted and waited for; GPU ms of the compute passes and of the render. */
  const bench = async (frames = 60) => {
    const ms: Record<string, number[]> = { compute: [], render: [], gpu: [], wall: [] };
    for (let i = -10; i < frames; i++) {
      const a = performance.now();
      frame(Math.max(0, i) / 60);
      await queue.onSubmittedWorkDone();
      const wall = performance.now() - a;
      const c = timed ? (await r.resolveTimestampsAsync('compute')) ?? 0 : 0, d = timed ? (await r.resolveTimestampsAsync('render')) ?? 0 : 0;
      if (i < 0) continue;
      ms.compute.push(c); ms.render.push(d); ms.gpu.push(c + d); ms.wall.push(wall);
    }
    const out: Record<string, unknown> = { mode, split: mode === 'split' ? raster.splitPx : mode === 'sw' ? 'all' : null, frames, size: [size.x, size.y] };
    for (const k of Object.keys(ms)) if (ms[k].length) out[k] = med(ms[k]);
    out.counters = await counters();
    out.drawCalls = forest.drawCalls().camera + forest.drawCalls().sun + (SHADOW ? 2 : 1) + (mode === 'hw' ? 0 : 1);
    return out;
  };
  // (the record lists' regions are shared out from what each group wanted, read back every few frames: settled first)
  const settle = async () => { for (let i = 0; i < 3; i++) { frame(0); await queue.onSubmittedWorkDone(); await forest.readCounters(); } };
  W.__raster = {
    raster, forest, renderer, camera, scene, counters, bench, settle,
    set: (m: string, px?: number) => setMode(m, px),
    view: (v: string) => setView(v),
    draw: async () => { frame(0); await queue.onSubmittedWorkDone(); },
    show: async () => {
      const c = await counters(), ra = c.raster;
      say(`cluster forest, leaf records · compute rasteriser · ${total} plants (${IDS.join(', ')}) · ${size.x}×${size.y} · cut ${CUT} px
mode ${mode}${mode === 'split' ? ` at ${raster.splitPx} px` : ''} · records ${(c.records / 1e6).toFixed(2)} M · triangles ${(c.triangles / 1e6).toFixed(2)} M (+ sun ${(c.shadowTriangles / 1e6).toFixed(2)} M) · raster ${(raster.bytes / 1048576).toFixed(0)} MB${c.overflow ? ` · OVERFLOW ${c.overflow}` : ''}
${ra ? `compute: ${(ra.compute / 1e6).toFixed(2)} M records, ${(ra.computeTriangles / 1e6).toFixed(2)} M triangles (${ra.big} too big, ${ra.behind} behind the eye) · hardware: ${(ra.hardware / 1e6).toFixed(2)} M records, ${(ra.hardwareTriangles / 1e6).toFixed(2)} M triangles (${ra.near} near the eye)` : 'all by the hardware'}`);
    },
  };
  say('Compiling');
  await (W.__raster as { settle(): Promise<void> }).settle();
  for (let i = 0; i < 3; i++) { frame(0); await queue.onSubmittedWorkDone(); }
  if (timed) { await r.resolveTimestampsAsync('compute'); await r.resolveTimestampsAsync('render'); }
  await (W.__raster as { show(): Promise<void> }).show();
  W.__ready = true;
  if (params.has('shot')) return;
  const clock = new THREE.Clock();
  renderer.setAnimationLoop(() => frame(clock.getElapsedTime()));
}

(params.get('inst') === '0' ? mainTriangles() : mainRecords()).catch((e) => {
  document.getElementById('hud')!.textContent = `The raster page failed: ${(e as Error).message}`;
  console.error(e);
  Object.assign(window, { __ready: true });
});
