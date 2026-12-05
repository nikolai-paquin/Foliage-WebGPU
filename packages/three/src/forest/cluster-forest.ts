// createClusterForest: many instances of a few clustered plants (@foliage/core/cluster) drawn on a WebGPURenderer, the
// cut and the culling done on the graphics card each frame (cull.ts), the clusters drawn by vertex pulling with one
// indirect draw a species (material.ts), the far trees handed to the voxel level (voxel.ts). WebGPU only.
//
//   const forest = createClusterForest(renderer, { plants, looks, instances, voxels, sun });
//   scene.add(forest.group);
//   // each frame, before rendering:
//   forest.update(camera, seconds);
//   // after rendering, with the frame's depth (occlusion culling for the next frame):
//   forest.afterRender(depthTexture, width, height);
//
// Three parts a frame:
//  - The camera's pass: the cut for the eye, culled by the camera's frustum, the normal cone and last frame's depth
//    pyramid (hzb.ts). One draw a species.
//  - The sun's pass: its own, coarser cut (an error allowed in shadow-map texels, orthographic: no distance), culled by
//    the LIGHT's frustum, so trees out of the eye's view but between the sun and it still cast. One draw a species,
//    on layer 1 only (the sun's shadow camera sees layer 1, the eye does not), so it is drawn in the shadow pass alone.
//  - The voxel level: an instance whose voxel cells would cover no more than `farPx` pixels goes to the voxels; over a
//    band above that (farPx to farPx × (1 + band)) both draw, dithered against each other by the same screen noise
//    (voxelFadeNoise), so the hand-over has no pop. The fade is worked out here on the CPU each frame (a loop over the
//    instances, about 0.1 ms for 2,000) and written into the instances' buffer, which the card's cut reads: an
//    instance at fade 1 is skipped there (in the camera's pass; the sun's pass draws it by clusters). One draw for
//    every voxel tree; they cast no shadow of their own. The voxels write their
//    own depth, so the card cannot drop their hidden pixels early: the voxel list is therefore tested on the CPU
//    against a coarse level of the depth pyramid read back from the card (occlusion-cpu.ts), a frame or two late.
// Draw calls: species × 2 + the voxels' 2.
import { BufferAttribute, BufferGeometry, Frustum, Group, Matrix4, Mesh, PerspectiveCamera, Sphere, Vector2, Vector3, type DirectionalLight } from 'three';
import { StorageBufferAttribute, type ComputeNode, type DepthTexture, type WebGPURenderer } from 'three/webgpu';
import { cullPass, SLOT_VERTICES, type CullPass } from './cull';
import { createHzb, type Hzb } from './hzb';
import { expandPass, type ExpandPass } from './expand';
import { debugView, forestProbe, forestSun, forestWind, speciesMaterial, type ForestTarget, type ForestWind, type SpeciesLook } from './material';
import { createVisPath, VIS_LAYER, type VisPath } from './vis';
import { packForest, type ClusteredPlant, type PackedForest } from './pack';
import { createVoxelForest, type VoxelForest } from './voxel';
import { voxelLook } from './voxel-colour';
import { sphereHidden, type DepthGrid } from './occlusion-cpu';
import { Fn, If, Return, instanceIndex, storage, uint } from 'three/tsl';
import type { VoxelSpecies } from './voxel-pack';

/** One species' instances: positions x, y, z, yaw (radians) and scale, as @foliage/core/world's scatter gives them. */
export interface ForestPlacement { count: number; positions: Float32Array; yaw: Float32Array; scale: Float32Array }

export interface ClusterForestOptions {
  /** The species' clustered plants (buildClusters), in species order. */
  plants: ClusteredPlant[];
  /** How each species looks (leaf atlas, bark colours, wind settings). */
  looks: SpeciesLook[];
  /** Per species, where its instances stand. */
  instances: ForestPlacement[];
  /** Entries a species' visible list holds in the camera's pass (default 600,000 clusters; overflow is counted and
   * dropped); the sun's pass holds a third of it. */
  capacity?: number;
  /** Pixels of error allowed (default 1). */
  threshold?: number;
  /** Beyond this distance (metres, to the plant's sphere centre) an instance is not drawn by clusters (default none). */
  far?: number;
  /** Per species, its voxels (core's voxeliseExact): the far level. Without them every tree is drawn by clusters. */
  voxels?: VoxelSpecies[];
  /** Pixels a voxel cell covers at which a tree is wholly voxels (default 1.5), and the band above it, as a fraction,
   * over which it fades from clusters (default 0.4). */
  farPx?: number; farBand?: number;
  /** The sun whose shadow the forest casts (its shadow camera is given layer 1); without it the clusters cast none. */
  sun?: DirectionalLight;
  /** Shadow-map texels of error allowed in the sun's pass (default 16: at the page's 17 texels a metre, about 1 m;
   * 4 drew 7 times the triangles into the shadow map for a shadow that differs little). */
  shadowThreshold?: number;
  /** Cull against last frame's depth (default on; needs afterRender every frame). */
  occlusion?: boolean;
  /** Draw through an index buffer written by compute each frame (expand.ts; default on) rather than pulling every
   * corner; and how many clusters that buffer holds, all species together (camera pass; the sun's takes 40 %). */
  indexed?: boolean; indexBudget?: number;
  /** The voxels' depth (voxel.ts): 'hit' (default) or 'box' (front faces, sorted near to far; cheaper). */
  voxelDepth?: 'hit' | 'box';
  /** The voxels cast the shadow of the trees wholly theirs (default false since T-1136: the caster, a march writing
   * its own depth into the 2048 shadow map with no early depth test, cost 13 ms of 24 at the overview and 2.5 ms at the
   * world eye; with it off the sun's cluster pass casts for every tree in the light's box, at its own coarse cut). */
  voxelShadow?: boolean;
  /** The most clusters the index budget may grow to (default: what one buffer may hold on the device). */
  indexBudgetMax?: number;
  /** Triangles a frame the camera's pass may draw, and the sun's (default 0: no limit). Over it, the cut is made
   * coarser until under (see `cut`); the counters it steers by come back a few frames late. */
  triangleBudget?: number; shadowTriangleBudget?: number;
  /** Leaf records drawn as instances of their template (T-1134; default on for plants with records): one indexed
   * instanced indirect draw a species' leaf kind, the instance list written by the culling pass, instead of an index
   * buffer expanded for every corner. `recordBudget` entries (8 bytes each) the camera's lists hold, all groups
   * together (default 12,000,000: the overview at cut 4 wanted 8.4 M); `shadowRecordBudget` the sun's (default 5,000,000). */
  instancedLeaves?: boolean; recordBudget?: number; shadowRecordBudget?: number;
  /** The visibility path (vis.ts, T-1138): the camera's forest drawn unlit into a G-buffer and lit once a pixel by a
   * full-screen resolve, instead of lit in place (default off; switchable later through `setVisibility`), and the
   * surface pass's multisampling (default 4, as the page's pass). */
  visibility?: boolean; visSamples?: number;
}

export interface ClusterForestCounters {
  tested: number; clusters: number; triangles: number; instances: number; far: number; overflow: number;
  /** Clusters and whole plants found hidden behind last frame's depth. */
  hiddenClusters: number; hiddenPlants: number;
  /** The sun's pass: clusters and triangles drawn into the shadow map, plants. */
  shadowClusters: number; shadowTriangles: number; shadowPlants: number;
  /** Plants drawn (wholly or fading) by voxels, and voxel plants dropped as hidden (CPU test). */
  voxels: number; hiddenVoxels: number;
}

export interface ClusterForest {
  group: Group;
  meshes: Mesh[];
  /** The sun's pass meshes (layer 1). */
  shadowMeshes: Mesh[];
  voxels: VoxelForest | null;
  wind: ForestWind;
  packed: PackedForest;
  /** Chooses this frame's cuts (camera and sun) and the voxel list. Call before rendering. */
  update(camera: PerspectiveCamera, seconds?: number): void;
  /** Builds the depth pyramid from the frame just drawn (its depth texture and size); the next update culls by it. */
  afterRender(depth: DepthTexture, width: number, height: number): void;
  /** Pixels of error allowed; texels in the sun's pass. */
  threshold: number; shadowThreshold: number;
  /** The triangle budgets (0 none) and the cuts actually used this frame: the threshold, raised while over budget. */
  triangleBudget: number; shadowTriangleBudget: number; cut: number; shadowCut: number;
  /** Voxel switch: pixels a cell, band. */
  farPx: number; farBand: number;
  /** Switches: frustum culling, normal-cone culling, occlusion (on), show what occlusion removed (off). */
  culling: { frustum: boolean; cone: boolean; occlusion: boolean; show: boolean };
  /** 0 shaded, 1 colour by level, 2 colour by cluster. */
  setDebug(view: number): void;
  /** Reads the card's counters back (from the last update's passes; awaits the device). */
  readCounters(): Promise<ClusterForestCounters>;
  counters: ClusterForestCounters;
  /** Instances wholly or partly handed to the voxels in the last update: global instance numbers and their fades. */
  farList(): { instances: Uint32Array; distances: Float32Array; count: number };
  /** Records each leaf group (pack.ts leafGroups) wanted at the last counter read, camera's pass and sun's. */
  leafRecords: { camera: number[]; sun: number[] };
  /** The last counter read found a record list too small and made the cut coarser for it (T-1136). */
  recordCut: boolean;
  /** The visibility path (vis.ts): on or off (the camera's materials swapped, built on first use), and whether it is. */
  setVisibility(on: boolean, samples?: number): void; visibility: boolean;
  /** Measuring aid (T-1138): the camera's materials as forestProbe's modes ('' the forest's own, 'flat' a constant
   * colour with the cross-fade's discard, 'flatnomask' without it), on the lit path. */
  setCameraProbe(mode: string): void;
  /** The forest's own draw calls a frame, camera's pass and sun's (three's counter misses indirect draws). */
  drawCalls(): { camera: number; sun: number };
  stats: { instances: number; species: number; clusters: number; bytes: number; capacity: number; indexBudget: number; shadowIndexBudget: number; indexCeiling: number };
  pass: CullPass;
  shadowPass: CullPass | null;
  dispose(): void;
}

export function createClusterForest(renderer: WebGPURenderer, o: ClusterForestOptions): ClusterForest {
  const packed = packForest(o.plants);
  const S = o.plants.length, capacity = o.capacity ?? 600000, shadowCap = Math.ceil(capacity / 3);
  const total = o.instances.reduce((n, p) => n + p.count, 0), NI = Math.max(1, total);
  // instances: 8 floats each (x, y, z, yaw, scale, species, fade to voxels, 0), species after species
  const instArr = new Float32Array(NI * 8), speciesOf = new Uint32Array(NI);
  let at = 0;
  o.instances.forEach((p, s) => {
    for (let i = 0; i < p.count; i++, at++) {
      instArr.set([p.positions[i * 3], p.positions[i * 3 + 1], p.positions[i * 3 + 2], p.yaw[i], p.scale[i], s, 0, 0], at * 8);
      speciesOf[at] = s;
    }
  });
  const instances = new StorageBufferAttribute(instArr, 4);
  const occlusion = o.occlusion ?? true;
  const LG = packed.leafGroups, inst = (o.instancedLeaves ?? true) && LG.groups.length > 0;
  const recBudget = o.recordBudget ?? 12000000, shadowRecBudget = o.shadowRecordBudget ?? 5000000;
  const pass = cullPass(packed, instances, NI, capacity, { occlusion, records: inst ? { ...LG, budget: recBudget } : undefined });
  const voxelsCast = !!o.voxels && o.voxels.length === o.plants.length && (o.voxelShadow ?? false);
  const shadowPass = o.sun ? cullPass(packed, instances, NI, shadowCap, { ortho: true, skipVoxels: voxelsCast, records: inst ? { ...LG, budget: shadowRecBudget, kites: true } : undefined }) : null;

  const base = {
    vertices: new StorageBufferAttribute(packed.vertices, 1), indices: new StorageBufferAttribute(packed.indices, 1),
    info: new StorageBufferAttribute(packed.info, 4), instances,
    leafRegions: packed.leafRegions, boxes: packed.speciesBox,
  };
  const counts = (cap: number) => ({ vertices: packed.vertices.length / 8, indices: packed.indices.length, clusters: packed.info.length / 4, instances: NI, visible: S * cap });
  const wind = forestWind();
  const group = new Group();
  group.name = 'cluster-forest';
  const indexed = o.indexed ?? true;
  const mesh = indexed ? { meshVerts: new StorageBufferAttribute(packed.meshVerts, 1), meshBase: new StorageBufferAttribute(packed.meshBase, 1), meshVertCount: packed.meshVerts.length } : {};
  // The index budget sizes itself: it starts at `indexBudget` (default 160,000 clusters, 236 MB) and, when a frame's
  // cut wants more than it holds, grows to 1.25 × what was wanted, up to the most one buffer may hold on this device
  // (or `indexBudgetMax`). Until it has grown (one read-back, a few frames) and past the ceiling, every species gives up
  // the same share (expand.ts) and the drop is counted (counters.overflow; the page shows it in red).
  const lim = (renderer as unknown as { backend: { device?: GPUDevice } }).backend.device?.limits;
  const ceiling = Math.floor(Math.min(o.indexBudgetMax ?? Infinity, lim ? Math.min(lim.maxBufferSize, lim.maxStorageBufferBindingSize) / (SLOT_VERTICES * 4) : 160000));
  // (with the leaves instanced the index buffer holds bark and thinned-leaf clusters alone: it starts smaller)
  let budget = Math.min(ceiling, o.indexBudget ?? (inst ? 24000 : 160000)), shadowBudget = Math.ceil(budget * 0.4);
  let expand: ReturnType<typeof expandPass> | null = null, shadowExpand: ReturnType<typeof expandPass> | null = null;
  const attrs = (renderer as unknown as { _attributes: { update(a: unknown, t: number): void; delete(a: unknown): void } })._attributes;
  const geometryOf = (p: CullPass, cap: number, shadow: boolean, s: number) => {
    const g = new BufferGeometry();
    const e = shadow ? shadowExpand : expand;
    if (e) {
      g.setIndex(e.index as never);
      g.setDrawRange(0, e.budget * SLOT_VERTICES);
      g.setIndirect(e.args as never, s * 20);
    } else {
      g.setDrawRange(0, cap * SLOT_VERTICES);
      g.setIndirect(p.args as never, s * 16);
    }
    return g;
  };
  const makeExpand = () => {
    for (const e of [expand, shadowExpand]) if (e) { attrs.delete(e.index); attrs.delete(e.args); attrs.delete(e.dropped); }
    expand = indexed ? expandPass(packed, pass.args, pass.visible, capacity, budget, base.vertices) : null;
    shadowExpand = indexed && shadowPass ? expandPass(packed, shadowPass.args, shadowPass.visible, shadowCap, shadowBudget, base.vertices) : null;
    // (the index buffers are written by compute before the first draw; made here with the index usage as well, which
    // three gives a buffer only when it first meets it as an index)
    for (const e of [expand, shadowExpand]) if (e) attrs.update(e.index, 2);
  };
  makeExpand();
  // (the camera's meshes keep how their material is made, so the visibility path and the measuring probes can swap it:
  // each variant made once, on first use; key = probe mode + target)
  const camMade = new Map<Mesh, { make: (t: ForestTarget) => ReturnType<typeof speciesMaterial>; cache: Map<string, ReturnType<typeof speciesMaterial>> }>();
  const variant = (make: (t: ForestTarget) => ReturnType<typeof speciesMaterial>) => (probe: string, t: ForestTarget) => {
    const prev = forestProbe.mode; forestProbe.mode = probe;
    try { return make(t); } finally { forestProbe.mode = prev; }
  };
  const remember = (m: Mesh, make: (t: ForestTarget) => ReturnType<typeof speciesMaterial>) => { camMade.set(m, { make, cache: new Map([[`${forestProbe.mode}|lit`, m.material as ReturnType<typeof speciesMaterial>]]) }); return m; };
  const makeMeshes = (p: CullPass, cap: number, shadow: boolean) => o.plants.map((_, s) => {
    const g = geometryOf(p, cap, shadow, s);
    const make = (t: ForestTarget) => speciesMaterial({ ...base, ...mesh, visible: p.visible, counts: counts(cap) }, s, cap, o.looks[s], wind, !shadow, false, t);
    const m = new Mesh(g, make('lit'));
    if (!shadow) remember(m, make);
    m.frustumCulled = false;
    m.castShadow = shadow; m.receiveShadow = !shadow;
    if (shadow) m.layers.set(1);
    m.name = `cluster-species-${s}${shadow ? '-shadow' : ''}`;
    group.add(m);
    return m;
  });
  const meshes = makeMeshes(pass, capacity, false);
  // (the occlusion overlay: the camera's geometry again, hidden clusters only, no depth test; shown with culling.show)
  const overlayMeshes = occlusion ? o.plants.map((_, s) => {
    const m = new Mesh(meshes[s].geometry, speciesMaterial({ ...base, ...mesh, visible: pass.visible, counts: counts(capacity) }, s, capacity, o.looks[s], wind, true, true));
    m.frustumCulled = false; m.renderOrder = 10; m.visible = false; m.name = `cluster-species-${s}-overlay`;
    group.add(m);
    return m;
  }) : [];
  const shadowMeshes = shadowPass ? makeMeshes(shadowPass, shadowCap, true) : [];
  // The instanced leaf draws (T-1134): per leaf group (pack.ts leafGroups: a species' leaf kind) one mesh whose index
  // buffer is the template's own few dozen indices, drawn with the group's instance count from the culling pass. The
  // sun's pass draws the kite groups alone (every record goes there as a kite: cull.ts records.kites).
  const recordMeshes = (p: CullPass | null, cap: number, shadow: boolean) => (!inst || !p?.records ? [] : LG.groups.flatMap((gr, g) => {
    if (shadow && gr.kite !== g) return [];
    const R = p.records!, geo = new BufferGeometry();
    geo.setIndex(new BufferAttribute(gr.index, 1));
    geo.setDrawRange(0, gr.index.length);
    geo.setIndirect(R.args as never, g * 20);
    const make = (t: ForestTarget) => speciesMaterial({ ...base, visible: p.visible, counts: counts(cap), recordDraw: { list: R.list, base: R.base[g], entries: R.budget, tpl: gr.tpl, count: R.count, groups: LG.groups.length, group: g, nV: gr.nV, copies: gr.copies, coarse: gr.kite === g || !!o.looks[gr.species].needles } }, gr.species, cap, o.looks[gr.species], wind, !shadow, false, t);
    const m = new Mesh(geo, make('lit'));
    if (!shadow) remember(m, make);
    m.frustumCulled = false; m.castShadow = shadow; m.receiveShadow = !shadow;
    if (shadow) m.layers.set(1);
    m.name = `cluster-leaves-${gr.species}-${gr.kind}${shadow ? '-shadow' : ''}`;
    group.add(m);
    return [m];
  }));
  const leafMeshes = recordMeshes(pass, capacity, false), leafShadowMeshes = recordMeshes(shadowPass, shadowCap, true);
  // (the occlusion overlay for the leaf records too (T-1136): each camera leaf mesh drawn again, hidden records only)
  const leafOverlays = occlusion ? leafMeshes.map((lm) => {
    const g = LG.groups.findIndex((gr) => lm.name === `cluster-leaves-${gr.species}-${gr.kind}`), gr = LG.groups[g], R = pass.records!;
    const m = new Mesh(lm.geometry, speciesMaterial({ ...base, visible: pass.visible, counts: counts(capacity), recordDraw: { list: R.list, base: R.base[g], entries: R.budget, tpl: gr.tpl, count: R.count, groups: LG.groups.length, group: g, nV: gr.nV, copies: gr.copies } }, gr.species, capacity, o.looks[gr.species], wind, true, true));
    m.frustumCulled = false; m.renderOrder = 10; m.visible = false; m.name = `${lm.name}-overlay`;
    group.add(m);
    return m;
  }) : [];
  if (o.sun) o.sun.shadow.camera.layers.enable(1);
  // The visibility path (vis.ts): made on first use; its resolve sits in the group on layer 0.
  let vis: VisPath | null = null, visOn = false, probeMode = '', visSamples = o.visSamples ?? 4;
  const applyCamera = () => {
    for (const [mesh, c] of camMade) {
      const t: ForestTarget = visOn ? 'gbuffer' : 'lit', p = visOn ? '' : probeMode, key = `${p}|${t}`;
      let mat = c.cache.get(key);
      if (!mat) { mat = variant(c.make)(p, t); c.cache.set(key, mat); }
      mesh.material = mat;
      mesh.layers.set(visOn ? VIS_LAYER : 0);
    }
    if (visOn && !vis) { vis = createVisPath(visSamples); group.add(vis.resolve); }
    if (vis) vis.resolve.visible = visOn;
  };

  // (the voxels coloured from each species' painted atlas (voxel-colour.ts), flowers included)
  const voxels = o.voxels?.length === S ? createVoxelForest(o.voxels, NI, { depth: o.voxelDepth, looks: o.looks.map((l) => voxelLook({ ...l, blossom: l.blossom ?? 0 })) }) : null;
  // (the voxels cast their own shadow now, through their coarse caster child (voxel.ts, T-1129: about 0.2 ms for 300
  // trees), and the sun's cluster pass leaves the trees wholly theirs out, so nothing casts twice; voxelShadow: false
  // goes back to the clusters casting for every tree)
  if (voxels) { voxels.mesh.castShadow = voxelsCast; group.add(voxels.mesh); }
  const cellOf = o.voxels?.map((v) => v.cell) ?? [];

  const zero: ClusterForestCounters = { tested: 0, clusters: 0, triangles: 0, instances: 0, far: 0, overflow: 0, hiddenClusters: 0, hiddenPlants: 0, shadowClusters: 0, shadowTriangles: 0, shadowPlants: 0, voxels: 0, hiddenVoxels: 0 };
  const farI = new Uint32Array(NI), farD = new Float32Array(NI);
  const vxT = new Float32Array(NI * 16), vxS = new Float32Array(NI), vxF = new Float32Array(NI);
  let farN = 0, frames = 0, reading = false, hzb: Hzb | null = null, pyramid = false;
  const frustum = new Frustum(), lightFrustum = new Frustum(), pv = new Matrix4(), eye = new Vector3(), buf2 = new Vector2(), ball = new Sphere();
  const sph = packed.species;
  const nextView = new Matrix4(), nextProj = new Matrix4();
  // (the coarse pyramid level read back for the voxels' test: the first level at most PROBE_W wide)
  const PROBE_W = 96, PROBE = 8192;
  const probe = new StorageBufferAttribute(new Float32Array(PROBE), 1);
  let probeCopy: ComputeNode | null = null, probeLevel = { at: 0, w: 1, h: 1, block: 4 }, reading2 = false;
  let grid: DepthGrid | null = null;
  const gridView = new Float32Array(16), gridProj = new Float32Array(16), ctr = [0, 0, 0];
  const setPlanes = (u: CullPass['uniforms'], f: Frustum) => f.planes.forEach((p, i) => u.planes[i].set(p.normal.x, p.normal.y, p.normal.z, p.constant));

  // The triangle budget (T-1133, steering T-1137). Real leaves made near and mid trees many times dearer than the cut
  // alone allows for, and a frame's time goes with the triangles drawn, not with the shader (forest4). So the cut has a
  // safety net: a feedback loop on the triangles drawn, as dynamic resolution steers by frame time. It is a plain
  // proportional step on log(cut) toward a target of BUDGET_AIM x the budget: the triangles fall about as the cut's
  // -1/1.4 power (forest4's strip), so log(cut) moves by GAIN x 1.4 x log(drawn / target), each step clamped to
  // /1.5 .. x2, and nothing moves while drawn is within BUDGET_BAND of the target (the hysteresis that stops it hunting
  // between reads). Before T-1137 it only eased back once under 80 % of the budget, so it settled anywhere in a
  // 0.8-1.0 dead zone, at different cuts with and without voxels. Never finer than the threshold asked for (under
  // budget it rests there), never coarser than 16 times it.
  const BUDGET_AIM = 0.9, BUDGET_BAND = 0.05, GAIN = 0.6;
  // (the voxel level's cost in cluster triangles: at 3x, 1,928 voxel trees cost 0.6 ms more than the clusters alone at
  // equal triangles, and 6.4 M triangles took 13.6 ms, so a voxel tree is about 150 triangles' worth)
  const VOXEL_TRIANGLES = 150;
  const budgetStep = (drawn: number, want: number) => {
    const l = Math.log(drawn / (want * BUDGET_AIM));
    return Math.abs(l) < BUDGET_BAND ? 1 : Math.exp(Math.min(Math.log(2), Math.max(-Math.log(1.5), GAIN * 1.4 * l)));
  };
  const steer = (cut: number, base: number, want: number) => (want > 0 ? Math.min(base * 16, Math.max(base, cut)) : base);
  const api: ClusterForest = {
    group, meshes, shadowMeshes, voxels, wind, packed, pass, shadowPass,
    threshold: o.threshold ?? 1, shadowThreshold: o.shadowThreshold ?? 16,
    triangleBudget: o.triangleBudget ?? 0, shadowTriangleBudget: o.shadowTriangleBudget ?? 0, cut: o.threshold ?? 1, shadowCut: o.shadowThreshold ?? 16, farPx: o.farPx ?? 1.5, farBand: o.farBand ?? 0.4,
    culling: { frustum: true, cone: true, occlusion, show: false }, counters: { ...zero },
    stats: { instances: total, species: S, clusters: packed.info.length / 4, bytes: packed.vertices.byteLength + packed.indices.byteLength + packed.clusters.byteLength + packed.info.byteLength + instArr.byteLength + S * (capacity + shadowCap) * 8 + (voxels?.pack.bytes ?? 0) + (inst ? (recBudget + (shadowPass ? shadowRecBudget : 0)) * 8 : 0), capacity, indexBudget: budget, shadowIndexBudget: shadowBudget, indexCeiling: ceiling },
    setDebug(v) { debugView.value = v; },
    update(camera, seconds = 0) {
      wind.time.value = seconds;
      if (o.sun) forestSun.value.copy(o.sun.color).multiplyScalar(o.sun.intensity);
      camera.updateMatrixWorld();
      eye.setFromMatrixPosition(camera.matrixWorld);
      const size = renderer.getDrawingBufferSize(buf2);
      const projScale = size.y / (2 * Math.tan((camera.fov * Math.PI) / 360));
      pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      frustum.setFromProjectionMatrix(pv, camera.coordinateSystem);
      if (o.sun) {
        o.sun.shadow.updateMatrices(o.sun);
        const sc = o.sun.shadow.camera;
        lightFrustum.setFromProjectionMatrix(pv.multiplyMatrices(sc.projectionMatrix, sc.matrixWorldInverse), sc.coordinateSystem);
      }
      // the fade to the voxels, per instance: pixels a voxel cell covers from here, against the switch and its band
      farN = 0;
      let nv = 0, hv = 0;
      const far = o.far ?? Infinity, lo = api.farPx, hi = api.farPx * (1 + api.farBand);
      for (let k = 0; k < total; k++) {
        const s = speciesOf[k], b = k * 8, sc = instArr[b + 4], yw = instArr[b + 3], c = Math.cos(yw), sn = Math.sin(yw);
        const lx = sph[s * 8 + 4], ly = sph[s * 8 + 5], lz = sph[s * 8 + 6];
        ball.center.set(instArr[b] + (lx * c + lz * sn) * sc, instArr[b + 1] + ly * sc, instArr[b + 2] + (-lx * sn + lz * c) * sc);
        ball.radius = sph[s * 8 + 7] * sc;
        const d = ball.center.distanceTo(eye);
        let fade = 0;
        if (voxels && lo > 0) {
          const px = (cellOf[s] * sc * projScale) / Math.max(d, 1e-3);
          fade = px <= lo ? 1 : px >= hi ? 0 : (hi - px) / (hi - lo);
        }
        if (d > far) fade = Math.max(fade, 1.0001);
        instArr[b + 6] = fade;
        if (fade > 0) {
          farI[farN] = k; farD[farN++] = fade;
          // (the voxel list: plants in the eye's view, or in the sun's, so they still cast)
          // (in the light's box too when the voxels cast, so a tree out of view still casts its shadow into it)
          const seen = frustum.intersectsSphere(ball) || (voxelsCast && fade >= 1 && !!o.sun && lightFrustum.intersectsSphere(ball));
          ctr[0] = ball.center.x; ctr[1] = ball.center.y; ctr[2] = ball.center.z;
          const hiddenV = seen && grid && api.culling.occlusion && !api.culling.show && sphereHidden(ctr, ball.radius + 0.3, gridView, gridProj, grid);
          if (hiddenV) hv++;
          if (voxels && fade <= 1 && seen && !hiddenV) {
            const m = nv * 16;
            vxT.fill(0, m, m + 16);
            vxT[m] = c * sc; vxT[m + 2] = -sn * sc; vxT[m + 5] = sc; vxT[m + 8] = sn * sc; vxT[m + 10] = c * sc;
            vxT[m + 12] = instArr[b]; vxT[m + 13] = instArr[b + 1]; vxT[m + 14] = instArr[b + 2]; vxT[m + 15] = 1;
            vxS[nv] = s; vxF[nv++] = fade;
          }
        }
      }
      instances.needsUpdate = true;
      if (voxels) voxels.setInstances(vxT.subarray(0, nv * 16), vxS.subarray(0, nv), vxF.subarray(0, nv));
      api.counters.voxels = nv; api.counters.hiddenVoxels = hv;

      const u = pass.uniforms;
      u.eye.value.copy(eye); u.projScale.value = projScale; u.threshold.value = (api.cut = steer(api.cut, api.threshold, api.triangleBudget)); u.far.value = 1e9;
      u.cone.value = api.culling.cone ? 1 : 0; u.frustum.value = api.culling.frustum ? 1 : 0; u.instances.value = total;
      u.occl.value = api.culling.occlusion && pyramid ? 1 : 0; u.show.value = api.culling.show ? 1 : 0;
      for (const m of [...overlayMeshes, ...leafOverlays]) m.visible = api.culling.show;
      setPlanes(u, frustum);
      // (this frame's view and projection, kept for the pyramid built after it is drawn)
      nextView.copy(camera.matrixWorldInverse); nextProj.copy(camera.projectionMatrix);
      const work: ComputeNode[] = [pass.reset, pass.cull, ...(pass.records ? [pass.records.finish] : []), ...((expand as ExpandPass | null)?.passes ?? [])];
      if (shadowPass && o.sun) {
        const v = shadowPass.uniforms, sc = o.sun.shadow.camera;
        v.eye.value.copy(eye); v.projScale.value = o.sun.shadow.mapSize.y / Math.max(1e-6, sc.top - sc.bottom);
        v.threshold.value = (api.shadowCut = steer(api.shadowCut, api.shadowThreshold, api.shadowTriangleBudget)); v.far.value = 1e9; v.cone.value = 0; v.frustum.value = 1; v.instances.value = total;
        setPlanes(v, lightFrustum);
        work.push(shadowPass.reset, shadowPass.cull, ...(shadowPass.records ? [shadowPass.records.finish] : []), ...((shadowExpand as ExpandPass | null)?.passes ?? []));
      }
      renderer.compute(work);
      // (the visibility path's surface pass, after the culling that fills its lists, before the page's own pass)
      if (visOn && vis) (vis as VisPath).render(renderer, group, camera);
      if (++frames % 10 === 0 && !reading) { reading = true; api.readCounters().finally(() => { reading = false; }); }
    },
    afterRender(depth, width, height) {
      if (!pass.hzb || !api.culling.occlusion) { pyramid = false; return; }
      if (!hzb || hzb.width !== width || hzb.height !== height) {
        hzb = createHzb(depth, width, height, pass.hzb);
        let l = 0;
        while (l < hzb.count - 1 && (hzb.levels[l].y > PROBE_W || hzb.levels[l].y * hzb.levels[l].z > PROBE)) l++;
        const r = hzb.levels[l], n = r.y * r.z, src = storage(pass.hzb, 'float', pass.hzb.array.length).toReadOnly() as never as { element(i: unknown): unknown };
        const dst = storage(probe, 'float', PROBE) as never as { element(i: unknown): { assign(v: unknown): void } };
        probeLevel = { at: r.x, w: r.y, h: r.z, block: 4 * 2 ** l };
        probeCopy = Fn(() => {
          const i = instanceIndex as never as { greaterThanEqual(v: unknown): { not(): unknown }; add(v: unknown): unknown };
          If(i.greaterThanEqual(uint(n)) as never, () => { Return(); });
          dst.element(i).assign(src.element(uint(r.x).add(i as never)));
        })().compute(n, [64]) as never;
      }
      renderer.compute([...hzb.passes, probeCopy!]);
      if (voxels && !reading2) {
        // (read the coarse level back without waiting; it is used once it arrives, with the view it was drawn from)
        reading2 = true;
        const v = nextView.elements.slice(), p = nextProj.elements.slice(), lv = { ...probeLevel };
        renderer.getArrayBufferAsync(probe as never).then((b) => {
          grid = { data: new Float32Array(b as ArrayBuffer).slice(0, lv.w * lv.h), width: lv.w, height: lv.h, block: lv.block, depthWidth: width, depthHeight: height };
          gridView.set(v); gridProj.set(p);
        }).finally(() => { reading2 = false; });
      }
      const u = pass.uniforms;
      u.prevView.value.copy(nextView); u.prevProj.value.copy(nextProj);
      hzb.levels.forEach((r, i) => u.hzbLevels[i].copy(r));
      u.hzbCount.value = hzb.count; u.depthSize.value.set(width, height);
      pyramid = true;
    },
    async readCounters() {
      const a = new Uint32Array(await renderer.getArrayBufferAsync(pass.counters as never));
      const b = shadowPass ? new Uint32Array(await renderer.getArrayBufferAsync(shadowPass.counters as never)) : new Uint32Array(8);
      // (clusters the index budget could not take: added to the overflow)
      const e = expand;
      const dr = e ? new Uint32Array(await renderer.getArrayBufferAsync(e.dropped as never)) : null;
      const lost = dr ? dr[0] : 0;
      // (the budget grows when the cut wanted more than it held; new buffers and geometries, the materials unchanged)
      const se = shadowExpand as ExpandPass | null;
      const sr = se ? new Uint32Array(await renderer.getArrayBufferAsync(se.dropped as never)) : null;
      const sLost = sr ? sr[0] : 0;
      // (each pass's budget grows on its own when its cut wanted more than it held; new buffers and geometries, the
      // materials unchanged)
      const growCam = dr && lost > 0 && budget < ceiling, growSun = sr && sLost > 0 && shadowBudget < ceiling;
      if ((growCam || growSun) && e === expand && se === shadowExpand) {
        if (growCam) budget = Math.min(ceiling, Math.ceil((dr![1] + lost) * 1.25));
        if (growSun) shadowBudget = Math.min(ceiling, Math.ceil((sr![1] + sLost) * 1.25));
        makeExpand();
        const grow = (list: Mesh[], p: CullPass | null, cap: number, shadow: boolean) => list.forEach((m, s) => { const old = m.geometry; m.geometry = geometryOf(p!, cap, shadow, s); old.dispose(); });
        grow(meshes, pass, capacity, false); grow(shadowMeshes, shadowPass, shadowCap, true);
        overlayMeshes.forEach((m, s) => { m.geometry = meshes[s].geometry; });
        api.stats.indexBudget = budget; api.stats.shadowIndexBudget = shadowBudget;
      }
      // (the record lists' regions shared out again by what each group wanted this time)
      const recordLoad = [0, 0];
      for (const p of [pass, shadowPass]) {
        if (!p?.records) continue;
        const want = Array.from(new Uint32Array(await renderer.getArrayBufferAsync(p.records.wanted as never)));
        p.records.setShares(want);
        api.leafRecords[p === pass ? 'camera' : 'sun'] = want.slice(0, LG.groups.length);
        recordLoad[p === pass ? 0 : 1] = want.slice(0, LG.groups.length).reduce((x, y) => x + y, 0) / p.records.budget;
      }
      // (T-1136: the record lists do not grow (that would mean the passes and materials made again); when the cut
      // wants more records than a pass's list holds, its cut is made coarser by the same step as the triangle budget,
      // so every species thins together by the error instead of the last-appended records being dropped at random;
      // api.recordCut says it happened, the page shows it)
      api.recordCut = recordLoad[0] > 1 || recordLoad[1] > 1;
      if (recordLoad[0] > 1) api.cut = Math.min(api.threshold * 16, api.cut * budgetStep(recordLoad[0], 1));
      if (recordLoad[1] > 1) api.shadowCut = Math.min(api.shadowThreshold * 16, api.shadowCut * budgetStep(recordLoad[1], 1));
      // (the triangle budget: the cut steered by what this read says it drew, see steer)
      // (T-1137: a voxel tree is counted as VOXEL_TRIANGLES triangles, what its draw cost against the clusters' triangles
      // at 6,000 trees, so voxels on and &far=0 settle at the same time a frame rather than the same triangles)
      if (api.triangleBudget > 0 && a[2] > 0) api.cut = steer(api.cut * budgetStep(a[2] + VOXEL_TRIANGLES * (api.counters.voxels ?? 0), api.triangleBudget), api.threshold, api.triangleBudget);
      if (api.shadowTriangleBudget > 0 && b[2] > 0) api.shadowCut = steer(api.shadowCut * budgetStep(b[2], api.shadowTriangleBudget), api.shadowThreshold, api.shadowTriangleBudget);
      api.counters = {
        tested: a[0], clusters: a[1], triangles: a[2], instances: a[3], far: a[4], overflow: a[5] + b[5] + lost + sLost, hiddenClusters: a[6], hiddenPlants: a[7],
        shadowClusters: b[1], shadowTriangles: b[2], shadowPlants: b[3], voxels: api.counters.voxels, hiddenVoxels: api.counters.hiddenVoxels,
      };
      return api.counters;
    },
    leafRecords: { camera: [], sun: [] }, recordCut: false,
    visibility: false,
    setVisibility(on, samples) {
      // (a different multisampling makes the surface pass again)
      if (samples !== undefined && vis && (vis as VisPath).target.samples !== samples) { (vis as VisPath).dispose(); vis = null; }
      if (samples !== undefined) visSamples = samples;
      visOn = on; api.visibility = on; applyCamera();
    },
    setCameraProbe(mode) { probeMode = mode; applyCamera(); },
    drawCalls() {
      // (the real count, T-1136: three's own counter misses indirect draws. Camera: a triangle draw a species, a leaf
      // record group each, the voxels and their caster (drawn collapsed to a point where it does not cast); sun: the same with the kite groups only, plus the voxel caster when it casts)
      const cam = meshes.length + leafMeshes.length + (voxels ? 2 : 0) + (visOn ? 1 : 0) + (api.culling.show ? overlayMeshes.length + leafOverlays.length : 0);
      const sun = o.sun ? shadowMeshes.length + leafShadowMeshes.length + (voxels && voxelsCast ? 2 : 0) : 0;
      return { camera: cam, sun };
    },
    farList: () => ({ instances: farI.subarray(0, farN), distances: farD.subarray(0, farN), count: farN }),
    dispose() {
      for (const m of [...meshes, ...shadowMeshes, ...overlayMeshes, ...leafMeshes, ...leafShadowMeshes, ...leafOverlays]) { m.geometry.dispose(); (m.material as { dispose(): void }).dispose(); }
      for (const c of camMade.values()) for (const mat of c.cache.values()) mat.dispose();
      (vis as VisPath | null)?.dispose();
      voxels?.dispose();
      group.removeFromParent();
    },
  };
  if (o.visibility) api.setVisibility(true);
  return api;
}
