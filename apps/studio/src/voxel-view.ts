// voxel.html (T-1122, T-1129): the voxel far level beside the grown tree or the cluster renderer, on three.js's
// WebGPURenderer.
//
//   voxel.html?plant=oak&res=96&px=160     the grown tree (left) and its voxels (right), each `px` pixels tall
//   ...&cmp                                  also the cluster renderer's tree (createClusterForest, built in the forest's
//                                            worker, whose voxeliseExact then gives the voxels): show 'clu', 'cluvox'
//   ...&look=0                               the voxels keep core's flat colours (no near look)
//   ...&tilt=<deg>&sx=<x scale>              the voxel tree tilted about z and stretched along x (and the grown tree
//                                            tilted the same, for comparison)
//   ...&bench=1000                          N far trees filling the view; GPU ms by timestamp queries in window.__bench
//   ...&bench=1&forest=300                  the forest-like case: 300 trees of four species at 60-300 m from the eye
//   ...&bench=1000&tri                      the same field as the grown trees, for comparison
//   ...&lod=<px>&depth=hit|box|face&levels=<n>&shading=standard|lambert&dither=0&shadow=off   renderer options
//   ...&match=0                              the voxels' colour without the cluster leaf terms (before T-1148)
//   ...&cmp&row=9&far=1.5                  the hand-over: a row of the species from near to far, each tree drawn by the
//                                            cluster renderer where a voxel cell covers more than `far` pixels, else by
//                                            voxels (a hard switch, no cross-fade, so a step in light or hue shows)
// window.__set(show, px) ('tri' | 'vox' | 'both' | 'clu' | 'cluvox' | 'none') moves the camera so the tree is px tall
// and returns the tree's box on the screen (CSS pixels); window.__tone(r, g, b) sets the voxels' colour factor
// (&tone=r,g,b too). Without WebGPU the page says so.
import * as THREE from 'three';
import { MeshLambertNodeMaterial, WebGPURenderer } from 'three/webgpu';
import { grow, normalise, type Recipe } from '@foliage/core';
import { solidLeaves, voxeliseSolid, type ClusteredPlant, type VoxelBricksExact } from '@foliage/core/cluster';
import { createPlant, leafTextures } from '@foliage/three';
import { adoptPlain, ownOutput, registerGPU, withOutput } from '@foliage/three/gpu';
import { createClusterForest, createVoxelForest, type ClusterForest } from '@foliage/three/forest';
import { voxelLook } from '../../../packages/three/src/forest/voxel-colour';
import { SLABS } from '../../../packages/three/src/forest/voxel-pack';
import { forestShading, forestSun } from '../../../packages/three/src/forest/material';

const params = new URLSearchParams(location.search);
// (&shading=lambert: the cluster forest's cheaper model too, so both levels are compared under the same one)
if (params.get('shading') === 'lambert') forestShading.model = 'lambert';
const id = params.get('plant') ?? 'oak', res = Number(params.get('res') ?? 96), bench = Number(params.get('bench') ?? 0);
const files = import.meta.glob('../../../plants/*/*/recipe.json', { query: '?raw', import: 'default' }) as Record<string, () => Promise<string>>;
const W = window as unknown as Record<string, unknown>;
const hud = document.getElementById('hud')!, el = document.getElementById('stage')!;
const say = (s: string) => { hud.textContent = s; };
const recipeOf = async (sid: string) => {
  const k = Object.keys(files).find((f) => f.endsWith(`/${sid}/recipe.json`));
  return k ? normalise(JSON.parse(await files[k]()) as Recipe) : null;
};
/** The species' near look (voxel-colour.ts), unless &look=0. */
const lookOf = (r: Recipe, sid = id) => {
  if (params.get('look') === '0') return null;
  return voxelLook({ ...speciesLook(r, sid, 1), match: params.get('match') !== '0' });
};
// (the conifers forest-view.ts draws with needle leaves; the same set, so both pages give a species the same look)
const CONIFER = new Set(['norway-spruce', 'scots-pine', 'larch', 'douglas-fir', 'juniper']);
/** A species' look for the cluster renderer, read from the recipe as forest-view.ts reads it (leaf variation, gloss,
 * thickness, underside, needles), without wind, so the clusters and the voxels here are coloured as in the forest. */
function speciesLook(r: Recipe, sid: string, height: number) {
  const su = r.surface as { bark?: string; barkDeep?: string; leaf?: string; leafVariation?: number };
  const fo = (r.foliage ?? {}) as { blossom?: number; gloss?: number; thickness?: number; underside?: string };
  return { atlas: leafTextures(r) as [THREE.Texture, THREE.Texture], blossom: fo.blossom ?? 0, leaf: su.leaf, bark: su.bark ?? '#5b4636', barkDeep: su.barkDeep ?? '#2a211b', height, sway: 0, flutter: 0,
    variation: su.leafVariation ?? 0.35, gloss: fo.gloss, thickness: fo.thickness, underside: fo.underside && fo.underside !== '#000000' ? fo.underside : undefined, needles: CONIFER.has(sid) };
}
/** Renderer options from the address. */
function voxelOptions(looks: ReturnType<typeof lookOf>[]) {
  const o: Record<string, unknown> = { looks };
  if (params.has('lod')) o.lodPx = Number(params.get('lod'));
  if (params.has('depth')) o.depth = params.get('depth');
  if (params.has('levels')) o.levels = Number(params.get('levels'));
  if (params.has('shading')) o.shading = params.get('shading');
  if (params.get('dither') === '0') o.dither = false;
  if (params.get('match') === '0') o.match = false;
  return o;
}

async function main() {
  if (!('gpu' in navigator) || !(await (navigator as unknown as { gpu: { requestAdapter(): Promise<unknown> } }).gpu.requestAdapter().catch(() => null))) {
    say('WebGPU is not available in this browser: the voxel far level needs it.'); Object.assign(W, { __gpu: false, __ready: true }); return;
  }
  const renderer = new WebGPURenderer({ antialias: true, powerPreference: 'high-performance', trackTimestamp: true });
  await renderer.init();
  if (!(renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend) { say('WebGPU is not available (three.js fell back to WebGL 2).'); Object.assign(W, { __gpu: false, __ready: true }); return; }
  ownOutput(renderer);
  registerGPU();
  renderer.setPixelRatio(1);
  renderer.setSize(el.clientWidth, el.clientHeight);
  renderer.shadowMap.enabled = true;
  el.appendChild(renderer.domElement);
  W.__gpu = true;

  const recipe = await recipeOf(id);
  if (!recipe) { say(`no plant ${id}`); W.__ready = true; return; }
  let t0 = performance.now();
  const geometry = grow(recipe), tGrow = performance.now() - t0;

  // (the scene: a pale sky, a hemisphere light and a sun with a shadow map, a plain ground; the sky colour is given in
  // sRGB numbers, as the port's notes say a plain background reaches the canvas unconverted)
  const scene = new THREE.Scene();
  scene.background = new THREE.Color().setRGB(0.62, 0.71, 0.8, THREE.LinearSRGBColorSpace);
  scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x5a5040, 1.3));
  const sun = new THREE.DirectionalLight(0xfff0d8, 2.4);
  sun.castShadow = !params.has('noshadow'); sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.04;
  scene.add(sun, sun.target);
  // (the light through a crown, unshadowed, that the cluster forest sets from its sun each update; set here for the
  // pages that draw voxels without a cluster forest)
  forestSun.value.copy(sun.color).multiplyScalar(sun.intensity);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000).rotateX(-Math.PI / 2), withOutput(new MeshLambertNodeMaterial({ color: 0x6f6a55 })));
  ground.receiveShadow = true;
  scene.add(ground);
  const camera = new THREE.PerspectiveCamera(30, el.clientWidth / el.clientHeight, 0.5, 5000);
  const b = geometry.bounds, Ht = b.max[1] - b.min[1], Wd = Math.max(b.max[0] - b.min[0], b.max[2] - b.min[2]);
  const projScale = () => el.clientHeight / (2 * Math.tan((camera.fov * Math.PI) / 360));
  const m = new THREE.Matrix4();

  // (the voxels: from the cluster worker's voxeliseExact with &cmp, else from voxeliseSolid here)
  let vox: VoxelBricksExact, clustered: ClusteredPlant | null = null, tVox = 0;
  if (params.has('cmp')) {
    t0 = performance.now();
    const built = await new Promise<{ plant: ClusteredPlant; voxel: VoxelBricksExact }>((ok, fail) => {
      const w = new Worker(new URL('../../../packages/three/src/forest/build-worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e: MessageEvent) => {
        const d = e.data as { stage: string; plant?: ClusteredPlant; voxel?: VoxelBricksExact; message?: string };
        say(`building ${id}: ${d.stage}`);
        if (d.stage === 'done') { w.terminate(); ok({ plant: d.plant!, voxel: d.voxel! }); }
        if (d.stage === 'failed') { w.terminate(); fail(new Error(d.message)); }
      };
      // (the forest's default since T-1134: leaves as instanced records (T-1136); &inst=0 for the old triangle leaves)
      w.postMessage({ recipe, leafTriangles: Number(params.get('leaf') ?? 400000), voxelRes: res, instanced: params.get('inst') !== '0' });
    });
    vox = built.voxel; clustered = built.plant; tVox = performance.now() - t0;
  } else {
    t0 = performance.now();
    const solid = solidLeaves(recipe, geometry);
    vox = voxeliseSolid(solid, res, recipe); tVox = performance.now() - t0;
  }
  const look = lookOf(recipe);
  const info = `${id}: grow ${tGrow.toFixed(0)} ms, ${clustered ? 'clusters + exact voxels (worker)' : 'solid + voxels'} @${res} ${tVox.toFixed(0)} ms: ${vox.stats.bricks} bricks, ${vox.stats.cells} cells, ${(vox.stats.bytes / 1024).toFixed(0)} KB`;

  if (bench) return runBench();
  if (params.has('row') && clustered) return runRow(clustered);

  const far = createVoxelForest([vox], 4, voxelOptions([look]) as never);
  if (params.get('shadow') === 'off') far.mesh.castShadow = false;
  const plant = createPlant(geometry, recipe);
  adoptPlain(renderer, plant);
  plant.traverse((o) => { o.castShadow = true; o.receiveShadow = true; });
  plant.update(0, 0);
  scene.add(plant, far.mesh);
  let cf: ClusterForest | null = null;
  if (clustered) {
    cf = createClusterForest(renderer, {
      plants: [clustered], instances: [{ count: 1, positions: new Float32Array(3), yaw: new Float32Array(1), scale: new Float32Array([1]) }],
      looks: [speciesLook(recipe, id, clustered.bounds.max[1])],
      occlusion: false, sun: sun.castShadow ? sun : undefined, threshold: Number(params.get('cut') ?? 1),
    });
    scene.add(cf.group);
  }
  const tilt = Number(params.get('tilt') ?? 0) * Math.PI / 180, sx = Number(params.get('sx') ?? 1);
  const gap = Wd * 0.75;
  let camX = 0;
  const place = (show: string) => {
    plant.visible = show === 'tri' || show === 'both'; far.mesh.visible = show === 'vox' || show === 'both' || show === 'cluvox';
    if (cf) cf.group.visible = show === 'clu' || show === 'cluvox';
    plant.position.x = show === 'both' ? -gap : 0;
    plant.rotation.z = tilt;
    // (cluvox: the clusters stand at the origin (their placement is fixed), the voxels 2 gaps to the right)
    const vx = show === 'both' ? gap : show === 'cluvox' ? 2 * gap : 0;
    camX = show === 'cluvox' ? gap : 0;
    m.makeRotationZ(tilt).multiply(new THREE.Matrix4().makeScale(sx, 1, 1)).setPosition(vx, 0, 0);
    far.setInstances(m.elements, [0], [1]);
  };
  const draw = async () => { cf?.update(camera); await renderer.renderAsync(scene, camera); };
  // (the camera straight on at mid-height, as far away as makes the tree px pixels tall; the sun from the front left,
  // high, its shadow camera fitted round the trees)
  const set = async (show: string, px: number) => {
    place(show);
    const D = (Ht * projScale()) / px;
    camera.position.set(camX, b.min[1] + Ht / 2, D); camera.lookAt(camX, b.min[1] + Ht / 2, 0); camera.updateMatrixWorld();
    sun.position.set(camX - 0.5 * D - 20, 60 + D, 40 + 0.4 * D); sun.target.position.set(camX, 0, 0);
    const r = Math.max(Ht, Wd * 2.5);
    Object.assign(sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 1, far: 4 * (D + 200) });
    sun.shadow.camera.updateProjectionMatrix();
    await draw(); await draw();
    // (the tree's box on the screen, CSS pixels, for the strip's crops)
    const half = (Wd / 2 / D) * projScale() * 1.15 + 2, top = el.clientHeight / 2 - px / 2 - 4;
    return { x: el.clientWidth / 2 - half, y: top, width: 2 * half, height: px + 8, pxPerCell: px / vox.dims[1], distance: D };
  };
  W.__set = set;
  W.__tone = (r: number, g: number, bl: number) => far.setTone(0, r, g, bl);
  const tone = params.get('tone')?.split(',').map(Number);
  if (tone?.length === 3) far.setTone(0, tone[0], tone[1], tone[2]);
  const px = Number(params.get('px') ?? 160);
  await set(params.get('show') ?? 'both', px);
  say(`${info}\nleft: the ${params.get('show')?.startsWith('clu') ? 'cluster renderer\'s' : 'grown'} tree; right: its voxels (${SLABS} boxes, ${SLABS * 12} triangles, 1 draw; the shadow caster 1 more)\n${px} px tall, ${(px / vox.dims[1]).toFixed(2)} px per cell${look ? `; near look leaf ${look.leaf.map((x) => x.toFixed(3))} bark ${look.bark.map((x) => x.toFixed(3))}` : ''}`);
  renderer.setAnimationLoop(() => { cf?.update(camera); renderer.render(scene, camera); });
  W.__ready = true;

  /** The hand-over row (&row=N): N trees of this species, each 1.25 times as far as the one before, the middle one
   * where a voxel cell covers `far` pixels; spread across the view so none hides another. */
  async function runRow(plant: ClusteredPlant) {
    const n = Math.max(2, Number(params.get('row')) || 9), farPx = Number(params.get('far') ?? 1.5);
    // (&band=lo,hi (T-1148): the forest's own cross-fade instead of a hard switch: the cluster forest is given the
    // voxels, a tree is wholly voxels at or below lo px a cell and wholly clusters at or above hi, faded between, so the
    // row shows the hand-over band as the forest draws it (fade = (hi - px) / (hi - lo)))
    const band = params.get('band')?.split(',').map(Number) ?? null;
    const fov = camera.fov, proj = projScale(), aspect = el.clientWidth / el.clientHeight;
    const dMid = (vox.cell * proj) / Number(params.get('mid') ?? farPx), cut: number[] = [], vxM: number[] = [];
    const near = { pos: [] as number[], yaw: [] as number[], scale: [] as number[] };
    const tanH = Math.tan((fov * Math.PI) / 360) * aspect;
    for (let i = 0; i < n; i++) {
      const D = dMid * Math.pow(1.25, i - (n - 1) / 2), x = D * tanH * ((i / (n - 1)) * 1.7 - 0.85) - (b.min[0] + b.max[0]) / 2;
      const pxCell = (vox.cell * proj) / D;
      cut.push(pxCell);
      // (&band: every tree goes to the cluster forest, which hands it to its own voxels by its own fade)
      if (pxCell > farPx || band) { near.pos.push(x, 0, -D); near.yaw.push(0); near.scale.push(1); } else vxM.push(...new THREE.Matrix4().makeTranslation(x, 0, -D).elements);
    }
    const rowCf = createClusterForest(renderer!, {
      plants: [plant], instances: [{ count: near.yaw.length, positions: new Float32Array(near.pos), yaw: new Float32Array(near.yaw), scale: new Float32Array(near.scale) }],
      looks: [speciesLook(recipe!, id, plant.bounds.max[1])],
      occlusion: false, sun: sun.castShadow ? sun : undefined, threshold: Number(params.get('cut') ?? 1),
      ...(band ? { voxels: [vox], farPx: band[0], farBand: band[1] / band[0] - 1, voxelDepth: 'box' as const } : {}),
    });
    const far = createVoxelForest([vox], n, voxelOptions([look]) as never);
    if (params.get('shadow') === 'off') far.mesh.castShadow = false;
    far.setInstances(vxM, new Array(vxM.length / 16).fill(0));
    scene.add(rowCf.group, far.mesh);
    const Dn = dMid * Math.pow(1.25, -(n - 1) / 2), Df = dMid * Math.pow(1.25, (n - 1) / 2);
    camera.position.set(0, b.min[1] + Ht / 2, 0); camera.lookAt(0, b.min[1] + Ht / 2, -1); camera.updateMatrixWorld();
    sun.position.set(-0.5 * Df - 20, 60 + Df, 40 - Dn); sun.target.position.set(0, 0, -dMid);
    const r = Df * tanH + Wd;
    Object.assign(sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 1, far: 4 * (Df + 200) });
    sun.shadow.camera.updateProjectionMatrix();
    for (let f = 0; f < 3; f++) { rowCf.update(camera); await renderer!.renderAsync(scene, camera); }
    say(`${info}\nhand-over row: ${n} trees, left to right ${cut.map((c) => c.toFixed(2)).join(' / ')} px a cell; clusters above ${farPx}, voxels at or below (${vxM.length / 16} trees)`);
    // (each tree's box on the screen, CSS pixels, for the shoot script's per-tree means)
    W.__rowBoxes = Array.from({ length: n }, (_, i) => {
      const D = dMid * Math.pow(1.25, i - (n - 1) / 2), x = D * tanH * ((i / (n - 1)) * 1.7 - 0.85) - (b.min[0] + b.max[0]) / 2;
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (let c = 0; c < 8; c++) {
        const v = new THREE.Vector3(x + (c & 1 ? b.max[0] : b.min[0]), c & 2 ? b.max[1] : b.min[1], -D + (c & 4 ? b.max[2] : b.min[2])).project(camera);
        const sx = (v.x * 0.5 + 0.5) * el.clientWidth, sy = (0.5 - v.y * 0.5) * el.clientHeight;
        x0 = Math.min(x0, sx); x1 = Math.max(x1, sx); y0 = Math.min(y0, sy); y1 = Math.max(y1, sy);
      }
      return { x: x0, y: y0, width: x1 - x0, height: y1 - y0, pxPerCell: cut[i] };
    });
    renderer!.setAnimationLoop(() => { rowCf.update(camera); renderer!.render(scene, camera); });
    W.__ready = true;
  }

  /** N far trees on a square grid in front of a camera that looks across them from above; with &forest, the
   * forest-like case instead (forestBench). */
  async function runBench() {
    if (params.has('forest')) return forestBench();
    const n = bench, side = Math.ceil(Math.sqrt(n)), step = Wd * 1.1;
    const mats = new Float32Array(n * 16), sp = new Uint32Array(n);
    let k = 0;
    for (let i = 0; i < side && k < n; i++) for (let j = 0; j < side && k < n; j++, k++) {
      // (each turned and scaled a little by its place, so copies do not line up)
      const a = ((i * 7 + j * 13) % 17) / 17 * Math.PI * 2, s = 0.85 + ((i * 5 + j * 3) % 7) / 20;
      m.makeRotationY(a).scale(new THREE.Vector3(s, s, s)).setPosition((j - side / 2) * step, 0, -i * step);
      m.toArray(mats, k * 16);
    }
    const tri = params.has('tri');
    if (tri) {
      const proto = createPlant(geometry, recipe!);
      adoptPlain(renderer, proto);
      // (Plant cannot be cloned (its constructor grows); each copy is a group of meshes sharing the grown tree's geometry
      // and materials, so this is n x the grown tree's draws: no instancing, the naive cost)
      const parts: THREE.Mesh[] = [];
      proto.traverse((o) => { if ((o as THREE.Mesh).isMesh) parts.push(o as THREE.Mesh); });
      for (let q = 0; q < n; q++) { const c = new THREE.Group(); for (const p of parts) c.add(new THREE.Mesh(p.geometry, p.material)); c.matrixAutoUpdate = false; c.matrix.fromArray(mats, q * 16); c.traverse((o) => { o.castShadow = true; }); scene.add(c); }
    } else {
      const far = createVoxelForest([vox], n, voxelOptions([look]) as never);
      if (params.get('shadow') === 'off') far.mesh.castShadow = false;
      far.setInstances(mats, sp);
      scene.add(far.mesh);
    }
    const depth = side * step;
    camera.position.set(0, Ht * 2 + depth * 0.12, step * 2); camera.lookAt(0, 0, -depth * 0.45); camera.updateMatrixWorld();
    sun.position.set(-depth * 0.3, depth * 0.6, depth * 0.1); sun.target.position.set(0, 0, -depth / 2);
    Object.assign(sun.shadow.camera, { left: -depth * 0.8, right: depth * 0.8, top: depth * 0.8, bottom: -depth * 0.8, near: 1, far: depth * 3 });
    sun.shadow.camera.updateProjectionMatrix();
    await measure(n, tri);
    W.__ready = true;
  }

  /** GPU ms by timestamp queries, median of 30 frames after 5 to warm up (shaders compile on the first ones). */
  async function measure(n: number, tri: boolean) {
    for (let f = 0; f < 5; f++) { await renderer.renderAsync(scene, camera); await renderer.resolveTimestampsAsync('render'); }
    const times: number[] = [];
    for (let f = 0; f < 30; f++) { await renderer.renderAsync(scene, camera); const ms = await renderer.resolveTimestampsAsync('render'); if (typeof ms === 'number') times.push(ms); }
    times.sort((x, y) => x - y);
    const med = times[Math.floor(times.length / 2)] ?? NaN;
    W.__bench = { n, tri, forest: params.has('forest'), shadow: sun.castShadow, medianMs: med, minMs: times[0], frames: times.length, viewport: [el.clientWidth, el.clientHeight], calls: renderer.info.render.drawCalls, triangles: renderer.info.render.triangles };
    say(`${info}\nbench: ${n} far trees as ${tri ? 'grown trees' : 'voxels'}${sun.castShadow ? ' with shadows' : ''}: GPU ${med.toFixed(2)} ms median of ${times.length} frames (min ${times[0]?.toFixed(2)})`);
  }

  /** The forest-like case (what cost 8 ms in the cluster forest): &forest=N trees (default 300) of four species (oak,
   * birch, norway-spruce, scots-pine, or &species=a,b,...) at 60 to 300 m in front of an eye 1.7 m up with a 50° view,
   * so crowns overlap many deep; each turned and scaled by a hash of its number (no Math.random). */
  async function forestBench() {
    const n = Number(params.get('forest')) || 300;
    const ids = (params.get('species') ?? 'oak,birch,norway-spruce,scots-pine').split(',');
    const list = [], heights: number[] = [], looks = [];
    for (const sid of ids) {
      const rc = await recipeOf(sid);
      if (!rc) continue;
      const g = grow(rc);
      say(`forest-like: voxelising ${sid}`);
      list.push(voxeliseSolid(solidLeaves(rc, g, { leafTriangles: 400000 }), res, rc)); heights.push(g.bounds.max[1]); looks.push(lookOf(rc, sid));
    }
    const forest = createVoxelForest(list, n, voxelOptions(looks) as never);
    if (params.get('shadow') === 'off') forest.mesh.castShadow = false;
    const hash = (i: number, k: number) => { let h = (i * 374761393 + k * 668265263) >>> 0; h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0; return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
    const mats = new Float32Array(n * 16), sp = new Uint32Array(n), r0 = 60, r1 = 300;
    for (let i = 0; i < n; i++) {
      const r = Math.sqrt(r0 * r0 + (r1 * r1 - r0 * r0) * hash(i, 1)), a = (hash(i, 2) - 0.5) * 1.3, s = 0.85 + 0.3 * hash(i, 3);
      sp[i] = i % list.length;
      m.makeRotationY(hash(i, 4) * Math.PI * 2).scale(new THREE.Vector3(s, s, s)).setPosition(Math.sin(a) * r, 0, -Math.cos(a) * r);
      m.toArray(mats, i * 16);
    }
    forest.setInstances(mats, sp);
    scene.add(forest.mesh);
    camera.fov = 50; camera.near = 0.5; camera.far = 2000; camera.updateProjectionMatrix();
    camera.position.set(0, 1.7, 0); camera.lookAt(0, 6, -100); camera.updateMatrixWorld();
    sun.position.set(-150, 260, -60); sun.target.position.set(0, 0, -180);
    Object.assign(sun.shadow.camera, { left: -260, right: 260, top: 260, bottom: -260, near: 1, far: 1200 });
    sun.shadow.camera.updateProjectionMatrix();
    W.__forest = forest;
    await measure(n, false);
    say(`${hud.textContent}\nforest-like: ${list.length} species, heights ${heights.map((h) => h.toFixed(0)).join('/')} m, packed ${(forest.pack.bytes / 1048576).toFixed(1)} MB`);
    W.__ready = true;
  }
}

main().catch((e) => { say(`failed: ${(e as Error).message}`); console.error(e); Object.assign(W, { __ready: true }); });
