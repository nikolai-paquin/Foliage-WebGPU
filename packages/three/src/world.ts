// @foliage/three/world: forests on terrain. Plants laid out by @foliage/core/world's scatter (or any positions, yaws
// and scales) are drawn as instanced copies of a few levels of detail each, over a land of any size, at a cost per
// frame that does not grow with the number of plants:
//  - the land is cut into square cells; a cell's box (its plants' feet and crowns, so the land's height is in it) is
//    culled against the camera's frustum on the CPU, and a cell out of sight is not looked at again that frame;
//  - each plant's level comes from its distance to the eye, with hysteresis (a backlash, or "play", operator:
//    Krasnosel'skii and Pokrovskii, "Systems with Hysteresis", 1989) so that a plant standing at a hand-over does not
//    flicker between two levels. A whole cell that lies inside one level's span, hysteresis and all, is given that
//    level at once; only the cells a hand-over runs through are looked at plant by plant;
//  - around each hand-over both levels are drawn for a band of distance with complementary screen-door dither
//    (world-fade.ts), so a level never pops in, and nothing is blended;
//  - one InstancedMesh a species, level and part, filled cell by cell with whole runs of matrices (each cell's plants
//    of a species lie together in one array), so the draw calls are fixed by the species and levels, not the plants;
//  - plants out of sight that stand inside the sun's shadow box still cast: a second cull against the light's frustum
//    puts them into shadow-only meshes at the cheapest level, drawn only by the shadow pass (a layer only the sun's
//    shadow camera sees), so shadows do not come and go as the walker turns. In sight, only the plants in the light's
//    box cast (each level's instances are ordered casters first, and its shadow pass draws just those).
// Written for this project; the owner's island projects did this outside the library (see MISSING.md there).
import * as THREE from 'three';
import { gpuHooks, motionOff, onMotionChange } from './index';
import { FADE_ATTRIBUTE, fadedDepthMaterial, withFade, withoutFade } from './world-fade';
import { bakeObjectImpostor, bakeObjectImpostorAsync, createImpostorMaterials, impostorGeometry, impostorTextures, type ImpostorBake } from './impostor';
import type { WindUniforms } from './index';

export { withFade, withoutFade, isFaded, fadedDepthMaterial, fadeGlsl, FADE_ATTRIBUTE } from './world-fade';

/** One level of detail of a species. */
export interface ForestLevel {
  /** What is drawn: every Mesh inside it is a part (a Plant, a GamePlant, a Group, one Mesh). Each part is drawn as
   * one InstancedMesh with the part's geometry, material and customDepthMaterial (the materials are faded in place by
   * withFade, so give the forest objects of its own). Parts are drawn at the instance's place: their own transforms
   * inside the object are ignored. */
  object: THREE.Object3D;
  /** Drawn out to this distance from the eye, metres (the last level: Infinity, or where plants stop being drawn). */
  until: number;
  /** Casts shadows (default true). */
  castShadow?: boolean;
}

export interface ForestSpecies {
  levels: ForestLevel[];
  name?: string;
}

/** Where a species' plants stand: scatter's result, or anything shaped like it. y is the ground; `sink` lowers them. */
export interface ForestPlacement {
  count: number;
  positions: ArrayLike<number>;
  yaw?: ArrayLike<number>;
  scale?: ArrayLike<number>;
}

export interface ForestOptions {
  /** A cell's side, metres (default 40). */
  cellSize?: number;
  /** false: a hard swap at each hand-over (with the hysteresis), for comparing. Default true: the dithered fade. */
  fade?: boolean;
  /** A hand-over's band, as a share of its distance (default 0.12): from until·(1 − band) to until both levels draw. */
  band?: number;
  /** Fade steps across a band (default 32): an instance's fade moves in these steps, so its buffers change only when
   * a step is crossed. */
  steps?: number;
  /** The hysteresis, metres (default 1): a plant moves on to the next level (or a fade step) only once the eye is
   * this much past the point, and back only this much before it. */
  hysteresis?: number;
  /** Metres added round each cell's box when culling (default 2): wind sway, and a quick turn. */
  margin?: number;
  /** The sun whose shadow box decides which plants cast, and whose shadow camera draws the out-of-sight casters. */
  sun?: THREE.DirectionalLight;
  /** The level the out-of-sight casters are drawn at (default: the last level that casts). */
  shadowLevel?: number;
  /** The layer the out-of-sight casters live on (default 30); it is enabled on the sun's shadow camera. */
  shadowLayer?: number;
  /** Lowers each plant by this many metres (default 0.04), so a foot on a slope does not float. */
  sink?: number;
  /** Thinning by distance: beyond `from` metres a share of each species' plants is left out, falling linearly to
   * `keep` at `to` and staying there (which plants go is fixed by a hash of each plant, so the same ones always go,
   * nearest last). A cell wholly past `from` is thinned at its nearest distance. Default: none. */
  thin?: { from: number; to: number; keep: number };
  /** Let three call update(camera) itself while it gathers the scene (default true); false: call it before each
   * render yourself (several cameras, say). */
  auto?: boolean;
}

export interface ForestStats {
  cells: number; visibleCells: number; boundaryCells: number; shadowCells: number;
  /** Instances drawn at each level (one in a band counts at both) and out of sight in the shadow only. */
  instances: number[]; shadowOnly: number;
  /** Main-pass draw calls and triangles. */
  calls: number; triangles: number;
  /** Shadow-pass draw calls and triangles (an estimate: what this forest hands the shadow pass). */
  shadowCalls: number; shadowTriangles: number;
  /** CPU milliseconds of the last update. */
  ms: number;
}

export interface Forest {
  readonly group: THREE.Group;
  readonly stats: ForestStats;
  /** Chooses every plant's level for this camera and fills the instanced meshes. Called by three itself unless
   * `auto: false`. */
  update(camera: THREE.Camera): void;
  /** The wind clock for every level's object (their own update(time, strength)); still under reduced motion. */
  tick(time: number, strength: number): void;
  /** Turns the dithered fade on or off (off: a hard swap with the hysteresis, and the materials' fade patch taken
   * off, so they draw with exactly their own programs; for comparing). */
  setFade(on: boolean): void;
  /** Whether out-of-sight plants in the sun's box cast (default true; for comparing). */
  offscreenShadows: boolean;
  /** Moves level k's far end (its hand-over to level k + 1), for every species that has a level k + 1: Infinity
   * leaves the later levels out (for comparing with and without an impostor level, say). */
  setLevelDistance(k: number, until: number): void;
  /** Sets or clears the thinning by distance (see ForestOptions.thin). */
  setThin(t: ForestOptions['thin'] | null): void;
  /** Each species' levels' meshes, for inspecting: [species][level][part]. */
  readonly meshes: THREE.InstancedMesh[][][];
  dispose(): void;
}

// ---- the pure part: levels by distance, with a backlash ----

/** A forest's hand-overs: `until` of each level but the last, the band and steps. Q(d) is the continuous level
 * position: k·steps on level k's own span, rising to (k + 1)·steps across the band before its until. */
export interface Handovers { until: number[]; band: number; steps: number; fade: boolean }

/** The level position of a distance (not rounded): k·steps inside level k, between across a band. */
export function levelPosition(h: Handovers, d: number): number {
  const S = h.steps;
  for (let k = 0; k < h.until.length; k++) {
    const B = h.until[k];
    if (!h.fade || !Number.isFinite(B)) { if (d < B) return k * S; continue; }
    const w = B * h.band, a = B - w;
    if (d < a) return k * S;
    if (d < B) return k * S + (S * (d - a)) / w;
  }
  return h.until.length * S;
}

/** The backlash step: the eye at d, hysteresis hy metres, the plant's last position prev (or -1: none). */
export function stepLevel(h: Handovers, d: number, hy: number, prev: number): number {
  const up = Math.round(levelPosition(h, d - hy)), down = Math.round(levelPosition(h, d + hy));
  if (prev < 0) return Math.round(levelPosition(h, d));
  if (prev < up) return up;
  if (prev > down) return down;
  return prev;
}

/** The level a whole range of distances [dmin, dmax] is at for every plant in it whatever their past, or -1 when the
 * range runs through a band or a hand-over (then plants are looked at one by one). */
export function uniformLevel(h: Handovers, dmin: number, dmax: number, hy: number): number {
  const lo = Math.round(levelPosition(h, dmin - hy)), hi = Math.round(levelPosition(h, dmax + hy));
  return lo === hi && lo % h.steps === 0 ? lo : -1;
}

/** The share of the thinning's slope (to − from) over which a thinned plant fades out before it goes. */
const THIN_FADE = 0.08;

/** A plant's rank in [0, 1) for the thinning: MurmurHash3's finaliser (Appleby, 2011) of its species and index. */
export function hashRank(species: number, i: number): number {
  let h = (Math.imul(species + 1, 0x9e3779b1) ^ Math.imul(i + 1, 0x85ebca6b)) >>> 0;
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** T-963: an impostor as a forest level: the object (best the level it follows, the game tier's far form) baked into an octahedral impostor
 * (impostor.ts, bakeObjectImpostor: drawn, not grown), shown as one quad a plant. `bytes` is its texture memory (two
 * RGBA8 atlases with mipmaps). The forest fades into it as into any level.
 * T-971: by default it is baked two samples a texel each way (`supersample`, so a texel's coverage is a share, not a
 * yes or no), cut by a hashed threshold (`cut: 'hash'`, impostor.ts impostorHashCut) and seen in perspective
 * (`perspective`, impostor.ts perspectiveImpostor): T-963's impostor (one sample, a cut at a half, one view direction)
 * came out 4 to 8% smaller than the far form and 5 to 25% short of its covered pixels. The tagged addImpostors path
 * keeps the old rule; it would gain the same. */
export function impostorLevel(renderer: THREE.WebGLRenderer, object: THREE.Object3D, options: { until?: number; size?: number; frames?: number; wind?: WindUniforms; castShadow?: boolean; trans?: number; supersample?: number; nearest?: boolean; perspective?: boolean; alphaToCoverage?: boolean; cut?: 'half' | 'hash' } = {}): ForestLevel & { bake: ImpostorBake; bytes: number } {
  (object as unknown as { update?: (t: number, s: number) => void }).update?.(0, 0);
  const bake = bakeObjectImpostor(renderer, object, { size: options.size ?? 512, frames: options.frames, supersample: options.supersample ?? 2 });
  return impostorLevelOf(bake, options);
}

type ImpostorLevelOptions = NonNullable<Parameters<typeof impostorLevel>[2]>;

/** impostorLevel's twin for a WebGPU page (three.js's WebGPURenderer, after registerGPU and registerWorldGPU): the
 * same level, its bake read back asynchronously (impostor.ts bakeObjectImpostorAsync), its material the node one. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function impostorLevelAsync(renderer: any, object: THREE.Object3D, options: ImpostorLevelOptions = {}): Promise<ForestLevel & { bake: ImpostorBake; bytes: number }> {
  (object as unknown as { update?: (t: number, s: number) => void }).update?.(0, 0);
  const bake = await bakeObjectImpostorAsync(renderer, object, { size: options.size ?? 512, frames: options.frames, supersample: options.supersample ?? 2 });
  return impostorLevelOf(bake, options);
}

function impostorLevelOf(bake: ImpostorBake, options: ImpostorLevelOptions): ForestLevel & { bake: ImpostorBake; bytes: number } {
  const { material, depth } = createImpostorMaterials(bake, impostorTextures(bake), { ...(options.wind ? { wind: options.wind } : {}), nearest: options.nearest, perspective: options.perspective !== false, cut: options.cut ?? 'hash' });
  // (the light through its leaves: the impostor's own default, 0.6, was set against the detailed leaf; against the game
  // tier's far form, backlit, it came out about 30% darker (T-963: mean RGB 26, 40, 18 against 35, 56, 21 on a maple
  // at 150 m), and 1.2 brings it within a few units; front-lit the two already agreed)
  (material.userData.wind as { uImpTrans: { value: number } }).uImpTrans.value = options.trans ?? 1.2;
  // (T-971: soft edges on a multisampled canvas, as addImpostors gives its impostors)
  material.alphaToCoverage = options.alphaToCoverage ?? false;
  const mesh = new THREE.Mesh(impostorGeometry(bake), material);
  mesh.customDepthMaterial = depth; mesh.name = 'impostor';
  return { object: mesh, until: options.until ?? Infinity, castShadow: options.castShadow ?? false, bake, bytes: Math.round(2 * bake.size * bake.size * 4 * 4 / 3) };
}

// ---- the three.js part ----

interface Part { mesh: THREE.InstancedMesh; tris: number }
interface LevelSet {
  parts: Part[]; matrix: THREE.InstancedBufferAttribute; fade: THREE.InstancedBufferAttribute;
  drawn: number; casters: number; cast: boolean; tris: number;
}
interface Species {
  n: number; levels: LevelSet[]; shadow: LevelSet | null; mats: Float32Array; px: Float32Array; py: Float32Array; pz: Float32Array;
  state: Int32Array; rank: Float32Array; objects: THREE.Object3D[]; height: number; reach: number;
}
interface Cell { box: THREE.Box3; foot: THREE.Box3; runs: Int32Array; seen: boolean }

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);

/** The meshes of a level's object (not instanced ones), in traversal order. */
function partsOf(o: THREE.Object3D): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  o.traverse((c) => { const m = c as THREE.Mesh; if (m.isMesh && !(m as THREE.InstancedMesh).isInstancedMesh && m.geometry) out.push(m); });
  return out;
}

/** A geometry that shares every buffer of `g` but has its own attribute list (so a fade attribute can be added
 * without touching `g`). */
function shareGeometry(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const s = new THREE.BufferGeometry();
  s.index = g.index;
  for (const [name, a] of Object.entries(g.attributes)) s.setAttribute(name, a);
  for (const gr of g.groups) s.addGroup(gr.start, gr.count, gr.materialIndex);
  s.drawRange = { ...g.drawRange };
  if (!g.boundingBox) g.computeBoundingBox();
  if (!g.boundingSphere) g.computeBoundingSphere();
  s.boundingBox = g.boundingBox; s.boundingSphere = g.boundingSphere;
  s.name = g.name;
  return s;
}

const trisOf = (g: THREE.BufferGeometry) => (g.index ? g.index.count : (g.attributes.position?.count ?? 0)) / 3;

/** Lays a forest out over a scene: species (each a list of levels) and where each one's plants stand (one placement
 * a species, in the same order). Returns null when there is no WebGL renderer. See the head of this file. */
export function createForest(scene: THREE.Object3D, renderer: THREE.WebGLRenderer | null | undefined | { shadowMap: { enabled: boolean }; isWebGPURenderer?: boolean }, species: ForestSpecies[], placement: ForestPlacement[], options: ForestOptions = {}): Forest | null {
  // (a WebGPU renderer once registerWorldGPU has filled the fade hooks; WebGL as before)
  const gpu = !!(renderer as { isWebGPURenderer?: boolean } | null)?.isWebGPURenderer && !!gpuHooks.fade;
  if (!renderer || (!gpu && !(renderer as THREE.WebGLRenderer).getContext?.())) return null;
  const C = options.cellSize ?? 40, S = Math.max(1, Math.round(options.steps ?? 32)), hy = options.hysteresis ?? 1, margin = options.margin ?? 2, sink = options.sink ?? 0.04;
  const layer = options.shadowLayer ?? 30, sun = options.sun;
  const L = Math.max(...species.map((s) => s.levels.length));
  const group = new THREE.Group();
  group.name = 'forest';
  // (every species' hand-overs: its own levels' distances; species with fewer levels end sooner)
  const handovers = species.map((s): Handovers => ({ until: s.levels.slice(0, -1).map((l) => l.until), band: options.band ?? 0.12, steps: S, fade: options.fade !== false }));
  const lastUntil = species.map((s) => s.levels[s.levels.length - 1].until);
  let fadeOn = options.fade !== false;
  const faded = new Set<THREE.InstancedMesh>();

  const makeSet = (geoms: THREE.Mesh[], n: number, cast: boolean, shadowOnly: boolean): LevelSet => {
    const matrix = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, n) * 16), 16).setUsage(THREE.DynamicDrawUsage);
    // (padded to a whole number of vec4s: under WebGPU the fade is read as a uniform buffer of vec4s, tsl/world.ts)
    const fade = new THREE.InstancedBufferAttribute(new Float32Array(Math.ceil(Math.max(1, n) / 4) * 4), 1).setUsage(THREE.DynamicDrawUsage);
    const set: LevelSet = { parts: [], matrix, fade, drawn: 0, casters: 0, cast, tris: 0 };
    for (const src of geoms) {
      const geometry = shareGeometry(src.geometry);
      geometry.setAttribute(FADE_ATTRIBUTE, fade);
      const material = fadeOn ? (Array.isArray(src.material) ? src.material.map((m) => withFade(m)) : withFade(src.material)) : src.material;
      const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, n));
      mesh.instanceMatrix = matrix;
      mesh.customDepthMaterial = fadeOn ? fadedDepthMaterial(src) : src.customDepthMaterial;
      faded.add(mesh);
      mesh.frustumCulled = false; mesh.castShadow = cast; mesh.receiveShadow = !shadowOnly && src.receiveShadow !== false; mesh.count = 0; mesh.name = src.name;
      if (shadowOnly) mesh.layers.set(layer);
      else {
        // (its shadow pass draws only the casters, listed first)
        mesh.onBeforeShadow = () => { mesh.count = set.casters; };
        mesh.onAfterShadow = () => { mesh.count = set.drawn; };
      }
      const tris = trisOf(geometry);
      set.tris += tris;
      set.parts.push({ mesh, tris });
      group.add(mesh);
    }
    return set;
  };

  const box = new THREE.Box3();
  const sp: Species[] = species.map((s, k) => {
    const pl = placement[k] ?? { count: 0, positions: [] }, n = pl.count;
    // (the species' reach and height over all its levels, for the cells' boxes)
    let height = 0, reach = 0;
    for (const l of s.levels) for (const m of partsOf(l.object)) {
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      box.copy(m.geometry.boundingBox!);
      height = Math.max(height, box.max.y); reach = Math.max(reach, -box.min.x, box.max.x, -box.min.z, box.max.z);
    }
    const levels = s.levels.map((l) => makeSet(partsOf(l.object), n, l.castShadow !== false, false));
    let shadowAt = options.shadowLevel ?? -1;
    if (shadowAt < 0) for (let j = s.levels.length - 1; j >= 0; j--) if (s.levels[j].castShadow !== false) { shadowAt = j; break; }
    const shadow = sun && shadowAt >= 0 && shadowAt < s.levels.length ? makeSet(partsOf(s.levels[shadowAt].object), n, true, true) : null;
    const px = new Float32Array(n), py = new Float32Array(n), pz = new Float32Array(n), mats = new Float32Array(n * 16), state = new Int32Array(n).fill(-1), rank = new Float32Array(n);
    return { n, levels, shadow, mats, px, py, pz, state, rank, objects: s.levels.map((l) => l.object), height, reach };
  });
  if (sun && sp.some((s) => s.shadow)) sun.shadow.camera.layers.enable(layer);

  // Cells: every species' plants sorted by the cell they stand in, so a cell's plants of one species are one run.
  const keyOf = (x: number, z: number) => `${Math.floor(x / C)},${Math.floor(z / C)}`;
  const cellIndex = new Map<string, number>(), cells: Cell[] = [];
  const NS = species.length;
  const at: number[][] = sp.map(() => []);
  placement.forEach((pl, k) => {
    if (k >= NS) return;
    for (let i = 0; i < pl.count; i++) {
      const key = keyOf(pl.positions[i * 3], pl.positions[i * 3 + 2]);
      let c = cellIndex.get(key);
      if (c === undefined) { cellIndex.set(key, (c = cells.length)); cells.push({ box: new THREE.Box3(), foot: new THREE.Box3(), runs: new Int32Array(NS * 2), seen: false }); }
      at[k].push(c);
    }
  });
  sp.forEach((s, k) => {
    // (each plant's rank for the thinning, a hash of its species and index: within a cell the plants lie in rank
    // order, so the plants a thinned cell keeps are the front of its run)
    const pl = placement[k], cellOf = at[k], rk = Array.from({ length: s.n }, (_, i) => hashRank(k, i));
    const order = Array.from({ length: s.n }, (_, i) => i).sort((a, b) => cellOf[a] - cellOf[b] || rk[a] - rk[b] || a - b);
    let last = -1;
    order.forEach((i, j) => {
      const x = pl.positions[i * 3], y = pl.positions[i * 3 + 1] - sink, z = pl.positions[i * 3 + 2], sc = pl.scale?.[i] ?? 1, yaw = pl.yaw?.[i] ?? 0;
      s.px[j] = x; s.py[j] = y; s.pz[j] = z; s.rank[j] = rk[i];
      _m.compose(_p.set(x, y, z), _q.setFromAxisAngle(UP, yaw), _s.setScalar(sc)).toArray(s.mats, j * 16);
      const c = cells[cellOf[i]];
      if (cellOf[i] !== last) { c.runs[k * 2] = j; last = cellOf[i]; }
      c.runs[k * 2 + 1]++;
      c.foot.expandByPoint(_p.set(x, y, z));
      c.box.expandByPoint(_p.set(x - s.reach * sc, y, z - s.reach * sc)).expandByPoint(_p.set(x + s.reach * sc, y + s.height * sc, z + s.reach * sc));
    });
  });
  for (const c of cells) c.box.expandByScalar(margin);

  const stats: ForestStats = { cells: cells.length, visibleCells: 0, boundaryCells: 0, shadowCells: 0, instances: new Array(L).fill(0), shadowOnly: 0, calls: 0, triangles: 0, shadowCalls: 0, shadowTriangles: 0, ms: 0 };
  const frustum = new THREE.Frustum(), light = new THREE.Frustum(), pv = new THREE.Matrix4(), eye = new THREE.Vector3();

  // (one instance into a level, at the end of what it holds; the cells in the sun's box are filled first, so a
  // level's casters are the front of its buffers)
  const put = (set: LevelSet, mats: Float32Array, j: number, fade: number) => {
    const o = set.drawn++;
    (set.matrix.array as Float32Array).set(mats.subarray(j * 16, j * 16 + 16), o * 16);
    (set.fade.array as Float32Array)[o] = fade;
  };
  // (a whole run of a cell's instances into a level, unfaded: one copy)
  const putRun = (set: LevelSet, mats: Float32Array, a: number, n: number) => {
    (set.matrix.array as Float32Array).set(mats.subarray(a * 16, (a + n) * 16), set.drawn * 16);
    (set.fade.array as Float32Array).fill(0, set.drawn, set.drawn + n);
    set.drawn += n;
  };
  const finish = (set: LevelSet) => {
    if (set.drawn) {
      set.matrix.clearUpdateRanges(); set.matrix.addUpdateRange(0, set.drawn * 16); set.matrix.needsUpdate = true;
      set.fade.clearUpdateRanges(); set.fade.addUpdateRange(0, set.drawn); set.fade.needsUpdate = true;
    }
    for (const p of set.parts) { p.mesh.count = set.drawn; p.mesh.visible = set.drawn > 0; }
  };

  // (a seen cell's plants into their levels: whole runs where one level holds the cell, else plant by plant)
  const fill = (c: Cell) => {
    const f = c.foot, dx = Math.max(f.min.x - eye.x, 0, eye.x - f.max.x), dy = Math.max(f.min.y - eye.y, 0, eye.y - f.max.y), dz = Math.max(f.min.z - eye.z, 0, eye.z - f.max.z);
    // (the distances the cell's feet span from the eye)
    const dmin = Math.hypot(dx, dy, dz), dmax = Math.hypot(Math.max(Math.abs(f.min.x - eye.x), Math.abs(f.max.x - eye.x)), Math.max(Math.abs(f.min.y - eye.y), Math.abs(f.max.y - eye.y)), Math.max(Math.abs(f.min.z - eye.z), Math.abs(f.max.z - eye.z)));
    let each = false;
    for (let k = 0; k < NS; k++) {
      const n = c.runs[k * 2 + 1];
      if (!n) continue;
      const s = sp[k], a = c.runs[k * 2], h = handovers[k], top = h.until.length;
      // (beyond the species' last distance: not drawn)
      if (dmin - hy > lastUntil[k]) continue;
      // (a cell the thinning's slope runs through is done plant by plant too, so plants fade out rather than pop)
      const thinning = !!thin && dmax > thin.from && dmin < thin.to;
      const u = dmax + hy < lastUntil[k] && !thinning ? uniformLevel(h, dmin, dmax, hy) : -1;
      if (u >= 0) {
        // (thinned at the cell's nearest distance: the front of the run, by rank)
        let m = n;
        if (thin && dmin > thin.from) { const sh = share(dmin); m = 0; while (m < n && s.rank[a + m] < sh) m++; }
        if (m) putRun(s.levels[u / S], s.mats, a, m);
        // (the backlash's state, so a plant that comes into a band later starts from where it is)
        s.state.fill(u, a, a + n);
        continue;
      }
      each = true;
      for (let j = a; j < a + n; j++) {
        const ex = s.px[j] - eye.x, ey = s.py[j] - eye.y, ez = s.pz[j] - eye.z, d = Math.sqrt(ex * ex + ey * ey + ez * ez);
        // (thinned: gone once the share kept here falls to its rank, fading out by dither just before)
        const sh = thin && d > thin.from ? share(d) : 2;
        if (d > lastUntil[k] || s.rank[j] >= sh) { s.state[j] = -1; continue; }
        const q = (s.state[j] = stepLevel(h, d, hy, c.seen ? s.state[j] : -1)), lv = Math.floor(q / S), sg = q - lv * S;
        // (the distance this plant goes at, where the share falls to its rank; it fades over THIN_FADE of the slope before)
        let tf = 0;
        if (thin && s.rank[j] >= thin.keep && d > thin.from) {
          const span = thin.to - thin.from, gone = thin.from + ((1 - s.rank[j]) / Math.max(1e-6, 1 - thin.keep)) * span, w = THIN_FADE * span;
          tf = Math.ceil(Math.min(1, Math.max(0, (d - (gone - w)) / w)) * S) / S;
        }
        if (lv >= top || sg === 0) { put(s.levels[Math.min(lv, top)], s.mats, j, Math.min(tf, (S - 1) / S)); continue; }
        const t = sg / S;
        put(s.levels[lv], s.mats, j, t);
        put(s.levels[lv + 1], s.mats, j, -t);
      }
    }
    c.seen = true;
    return each;
  };
  const litCells: Cell[] = [], darkCells: Cell[] = [];
  let thin = options.thin;
  const share = (d: number) => (thin ? 1 - (1 - thin.keep) * Math.min(1, Math.max(0, (d - thin.from) / Math.max(1e-6, thin.to - thin.from))) : 1);

  const update = (camera: THREE.Camera) => {
    // (WebGPU's shadow pass gathers the scene again through the sun's camera and so calls this with it: the levels
    // stay those chosen for the eye; WebGL's shadow pass does not call it)
    if (sun && camera === sun.shadow.camera) return;
    const t0 = performance.now();
    camera.updateMatrixWorld();
    eye.setFromMatrixPosition(camera.matrixWorld);
    frustum.setFromProjectionMatrix(pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const shadows = !!sun && sun.castShadow && renderer.shadowMap.enabled;
    if (shadows) {
      sun!.updateMatrixWorld(); sun!.target.updateMatrixWorld();
      sun!.shadow.updateMatrices(sun!);
      light.setFromProjectionMatrix(pv.multiplyMatrices(sun!.shadow.camera.projectionMatrix, sun!.shadow.camera.matrixWorldInverse));
    }
    for (const s of sp) { for (const l of s.levels) l.drawn = 0; if (s.shadow) s.shadow.drawn = 0; }
    litCells.length = 0; darkCells.length = 0;
    let boundary = 0, shadowCells = 0;
    for (const c of cells) {
      const seen = frustum.intersectsBox(c.box), lit = shadows && light.intersectsBox(c.box);
      if (seen) { (lit ? litCells : darkCells).push(c); continue; }
      c.seen = false;
      if (lit && forest.offscreenShadows) {
        shadowCells++;
        for (let k = 0; k < NS; k++) { const n = c.runs[k * 2 + 1], sh = sp[k].shadow; if (n && sh) putRun(sh, sp[k].mats, c.runs[k * 2], n); }
      }
    }
    for (const c of litCells) if (fill(c)) boundary++;
    for (const s of sp) for (const l of s.levels) l.casters = l.cast ? l.drawn : 0;
    for (const c of darkCells) if (fill(c)) boundary++;
    const visible = litCells.length + darkCells.length;
    let calls = 0, tris = 0, scalls = 0, stris = 0, shadowOnly = 0;
    stats.instances.fill(0);
    for (const s of sp) {
      s.levels.forEach((l, j) => {
        finish(l);
        stats.instances[j] += l.drawn;
        if (l.drawn) { calls += l.parts.length; tris += l.drawn * l.tris; }
        for (const p of l.parts) p.mesh.castShadow = l.cast && l.casters > 0;
        if (l.casters && shadows) { scalls += l.parts.length; stris += l.casters * l.tris; }
      });
      if (s.shadow) { s.shadow.casters = s.shadow.drawn; finish(s.shadow); shadowOnly += s.shadow.drawn; if (s.shadow.drawn && shadows) { scalls += s.shadow.parts.length; stris += s.shadow.drawn * s.shadow.tris; } }
    }
    Object.assign(stats, { visibleCells: visible, boundaryCells: boundary, shadowCells, shadowOnly, calls, triangles: tris, shadowCalls: scalls, shadowTriangles: stris, ms: performance.now() - t0 });
  };

  // (three calls an LOD's update(camera) while it gathers what to draw, before the shadow pass and the draw: the
  // forest's chooser is the group's first child, so the counts are set before its meshes are gathered)
  if (options.auto !== false) {
    const chooser = Object.assign(new THREE.Object3D(), { isLOD: true, autoUpdate: true, update });
    chooser.name = 'forest-chooser';
    group.add(chooser);
    group.children.unshift(group.children.pop()!);
  }
  scene.add(group);

  // (the wind: every level's object's own update; held still under reduced motion)
  let still = motionOff();
  const stopListening = onMotionChange((off) => { still = off; });
  const tick = (time: number, strength: number) => {
    for (const s of sp) for (const o of s.objects) (o as unknown as { update?: (t: number, s: number) => void }).update?.(still ? 0 : time, still ? 0 : strength);
  };

  const forest: Forest = {
    group, stats, update, tick, offscreenShadows: true,
    setThin(t) { thin = t ?? undefined; },
    setLevelDistance(k: number, until: number) {
      handovers.forEach((h, i) => { if (k < h.until.length) { h.until[k] = until; sp[i].state.fill(-1); } });
      for (const c of cells) c.seen = false;
    },
    setFade(on: boolean) {
      if (on === fadeOn) return;
      fadeOn = on;
      for (const h of handovers) h.fade = on;
      for (const s of sp) s.state.fill(-1);
      for (const c of cells) c.seen = false;
      for (const mesh of faded) {
        for (const m of [mesh.material].flat()) (on ? withFade : withoutFade)(m);
        if (mesh.customDepthMaterial) {
          if (on) mesh.customDepthMaterial = withFade(mesh.customDepthMaterial);
          else withoutFade(mesh.customDepthMaterial);
        }
      }
    },
    meshes: sp.map((s) => s.levels.map((l) => l.parts.map((p) => p.mesh))),
    dispose() {
      stopListening();
      scene.remove(group);
      for (const s of sp) for (const set of [...s.levels, ...(s.shadow ? [s.shadow] : [])]) for (const p of set.parts) { p.mesh.geometry.dispose(); p.mesh.dispose(); }
      if (sun) sun.shadow.camera.layers.disable(layer);
    },
  };
  return forest;
}
