// Biome packs (biomes/<id>.json, the format in docs/BIOMES.md) and fillBiome, which turns one into a scene recipe
// for a disc of any radius: pure and seeded (core's createRandom), so the same biome and options give the same scene.
//
// A pack lists plants in layers (canopy, understory, ground, litter and deadwood, accents), each with a density per
// 100 m². A fill picks a few plants from each layer, works out their counts from the disc's area and fits the whole
// within the scene budgets (draw calls and triangles), then hands layoutScene the placing.
// - Which plants: weighted sampling without replacement, after Efraimidis and Spirakis, "Weighted random sampling
//   with a reservoir", Information Processing Letters 97(5), 2006 (each plant draws the key u^(1/weight) and the
//   largest keys win). The layers then take turns, one plant each, so every layer is seen before any has a second.
// - How many: the expected count, density × area / 100, rounded up or down at random in proportion to its fraction
//   (unbiased rounding), so a sparse layer still appears on a small disc as often as it should on average.
// - The budget: each chosen plant's draw calls (one a part) and triangles a plant times its count; if the triangles
//   pass the budget, every count is scaled by the same share (the mix keeps its proportions), then the last plants
//   admitted go until it fits. The lawn's tufts are spaced out first if they alone would take more than a third.
// Lives in @foliage/three/extras: it costs the base runtime nothing.
import { createRandom, grow, PART_NAMES } from '@foliage/core';
import { groundTufts, type SceneItem, type SceneRecipe } from './layout';
import { resolvePlant } from './scene';
import { shoreOf, type SceneWater } from './shore';

/** The layers of a biome, in the order a fill admits them. */
export const BIOME_LAYERS = ['canopy', 'understory', 'grass', 'ground', 'litter', 'accents'] as const;
export type BiomeLayerName = (typeof BIOME_LAYERS)[number];

/** One plant of a biome layer. */
export interface BiomePlant {
  /** A plant id from plants/. */
  plant: string;
  /** Plants per 100 m² when chosen (default 1). */
  density?: number;
  /** Its chance of being chosen against the layer's others (default 1). */
  weight?: number;
  /** Its size range [min, max] (default [1, 1]). */
  scale?: [number, number];
  /** Level of detail (default the layer's). */
  detail?: number;
  /** The lowest detail a fill over budget may draw it at (default its own `detail` when given, so a pin holds; else
   * 0.02): past it the fill thins its count instead. */
  minDetail?: number;
  /** Clumps per 100 m² (at least one when given), each `spread` metres across. */
  clumps?: number;
  spread?: number;
  /** As a scene item's: the ring of the disc (shares of the radius), standing in or floating on the water, tipped up
   * to `tilt` degrees, sunk `sink` metres. */
  ring?: [number, number];
  /** As a scene item's: the arc of the disc it keeps to, [from, to] in degrees (90 is toward the default camera). */
  arc?: [number, number];
  inWater?: boolean | 'float';
  tilt?: number;
  sink?: number;
  /** A row crop: drilled in straight rows in a strip of its own, `[between, along]` metres (rows apart, plants apart
   * in a row); its count then comes from the rows, not `density`. */
  rows?: [number, number];
  /** Fields over the plant's own `structure`, as an inline scene item's (`{ from, structure }`), all its items one
   * plant still. */
  structure?: Record<string, unknown>;
}

/** One layer: how many of its plants a fill takes, at what detail, from which. */
export interface BiomeLayer {
  /** How many different plants of it a fill takes at most (default 2). */
  pick?: number;
  /** Their level of detail (default by layer: canopy 0.2, understory 0.25, grass 0.05, ground 0.2, litter 0.4, accents 0.4). */
  detail?: number;
  plants: BiomePlant[];
}

/** A biome pack (biomes/<id>.json). */
export interface Biome {
  version?: number;
  id: string;
  name: string;
  kind: 'biome';
  /** Optional: what it is, in a line. */
  about?: string;
  layers: Partial<Record<BiomeLayerName, BiomeLayer>>;
  /** As a scene's `ground` (lawn plant, detail, spacing in metres, ground pack), or false for none. */
  ground?: SceneRecipe['ground'];
  /** A pond, as a scene's `water`, but its `radius` and `offset` are shares of the fill's radius. */
  water?: SceneWater;
  /** The time of year (0..1) when the fill gives none. */
  season?: number;
  /** The floor: overlapping patches of a ground mat (a litter `form: "mat"`), `cover` times the area (default 1.8). */
  floor?: BiomeFloor;
  /** Under water, as a scene's `medium` (T-937): passed to the fill as it is. */
  medium?: SceneRecipe['medium'];
}

/** A biome's floor: which mat, at what detail, how many times over the ground is covered. */
export interface BiomeFloor { plant: string; detail?: number; cover?: number }

/** What one distinct plant costs in a scene: draw calls (one a part) and triangles for one instance. */
export interface PlantCost { calls: number; triangles: number }

export interface FillOptions {
  /** The disc's radius, metres. */
  radius: number;
  seed: number;
  /** A plant recipe by id, as createScene's. */
  resolve(id: string): unknown;
  /** The time of year (0..1), default the biome's. */
  season?: number;
  /** Times every density (default 1). */
  density?: number;
  /** The scene budgets to stay inside (default the gate's: 30 draw calls, 300,000 triangles). */
  budget?: { calls?: number; triangles?: number };
  /** A plant's cost at a detail (season applied). Default: the plant grown once at that detail and counted, which is
   * exact for the scene createScene builds (variant 0, one variant an item); give recorded figures to skip it. */
  cost?(plant: string | Record<string, unknown>, detail: number, season: number | undefined): PlantCost;
}

/** One plant the fill took, and what it costs. */
export interface FillChoice { plant: string; layer: BiomeLayerName | 'floor'; count: number; calls: number; triangles: number }

/** A scene recipe, with what the fill chose: the plants and their costs, those it left out, and the totals. */
export type BiomeFill = SceneRecipe & {
  fill: { biome: string; chosen: FillChoice[]; left: string[]; calls: number; triangles: number };
};

const DETAIL: Record<BiomeLayerName, number> = { canopy: 0.2, understory: 0.25, grass: 0.05, ground: 0.2, litter: 0.4, accents: 0.4 };
const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const num = (v: unknown, lo: number, hi: number) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
const pair = (v: unknown, lo: number, hi: number) => Array.isArray(v) && v.length === 2 && num(v[0], lo, hi) && num(v[1], lo, hi) && v[0] <= v[1];

/** What is wrong with a biome pack, in plain words (empty when it is valid). `has`, if given, says whether a plant
 * id exists. */
export function validateBiome(raw: unknown, has?: (id: string) => boolean): string[] {
  const out: string[] = [];
  const b = raw as Partial<Biome> | null;
  if (!b || typeof b !== 'object') return ['a biome is a JSON object'];
  if (typeof b.id !== 'string' || !ID.test(b.id)) out.push('id: lower-case letters and digits joined by hyphens');
  if (typeof b.name !== 'string' || !b.name || b.name.length > 60) out.push('name: 1 to 60 characters');
  if (b.kind !== 'biome') out.push('kind: must be "biome"');
  if (b.season !== undefined && !num(b.season, 0, 1)) out.push('season: 0 to 1');
  if (!b.layers || typeof b.layers !== 'object') return [...out, 'layers: an object of canopy, understory, ground, litter, accents'];
  let plants = 0;
  const seen = new Set<string>();
  for (const [name, layer] of Object.entries(b.layers)) {
    const at = `layers.${name}`;
    if (!(BIOME_LAYERS as readonly string[]).includes(name)) { out.push(`${at}: not a layer (${BIOME_LAYERS.join(', ')})`); continue; }
    if (!layer || !Array.isArray(layer.plants) || !layer.plants.length) { out.push(`${at}.plants: a list of at least one plant`); continue; }
    if (layer.pick !== undefined && !(Number.isInteger(layer.pick) && layer.pick >= 1 && layer.pick <= 10)) out.push(`${at}.pick: a whole number 1 to 10`);
    if (layer.detail !== undefined && !num(layer.detail, 0, 1)) out.push(`${at}.detail: 0 to 1`);
    layer.plants.forEach((p, i) => {
      const w = `${at}.plants[${i}]`;
      if (!p || typeof p.plant !== 'string' || !ID.test(p.plant)) { out.push(`${w}.plant: a plant id`); return; }
      if (has && !has(p.plant)) out.push(`${w}.plant: no plant "${p.plant}" in plants/`);
      if (seen.has(p.plant)) out.push(`${w}.plant: "${p.plant}" is named twice`);
      seen.add(p.plant);
      plants++;
      if (p.density !== undefined && !num(p.density, 0, 1000)) out.push(`${w}.density: 0 to 1000 a 100 m²`);
      if (p.weight !== undefined && !num(p.weight, 0.001, 100)) out.push(`${w}.weight: 0.001 to 100`);
      if (p.scale !== undefined && !pair(p.scale, 0.05, 10)) out.push(`${w}.scale: [min, max], 0.05 to 10`);
      if (p.detail !== undefined && !num(p.detail, 0, 1)) out.push(`${w}.detail: 0 to 1`);
      if (p.minDetail !== undefined && !num(p.minDetail, 0, 1)) out.push(`${w}.minDetail: 0 to 1`);
      if (p.clumps !== undefined && !num(p.clumps, 0, 100)) out.push(`${w}.clumps: 0 to 100 a 100 m²`);
      if (p.spread !== undefined && !num(p.spread, 0.05, 20)) out.push(`${w}.spread: 0.05 to 20 m`);
      if (p.ring !== undefined && !pair(p.ring, 0, 1)) out.push(`${w}.ring: [inner, outer], 0 to 1`);
      if (p.arc !== undefined && !(Array.isArray(p.arc) && p.arc.length === 2 && p.arc.every((v) => num(v, 0, 360)))) out.push(`${w}.arc: [from, to], 0 to 360 degrees`);
      if (p.tilt !== undefined && !num(p.tilt, 0, 90)) out.push(`${w}.tilt: 0 to 90 degrees`);
      if (p.sink !== undefined && !num(p.sink, 0, 2)) out.push(`${w}.sink: 0 to 2 m`);
      if (p.rows !== undefined && !(Array.isArray(p.rows) && p.rows.length === 2 && num(p.rows[0], 0.2, 10) && num(p.rows[1], 0.2, 10))) out.push(`${w}.rows: [between, along], 0.2 to 10 m`);
      if (p.inWater !== undefined && p.inWater !== true && p.inWater !== false && p.inWater !== 'float') out.push(`${w}.inWater: true, false or "float"`);
      if (p.inWater && !b.water) out.push(`${w}.inWater: the biome has no water`);
      if (p.structure !== undefined && (!p.structure || typeof p.structure !== 'object' || Array.isArray(p.structure))) out.push(`${w}.structure: an object of structure fields`);
    });
  }
  if (!plants) out.push('layers: at least one plant');
  const wr = b.water?.radius, wo = b.water?.offset;
  if (b.water !== undefined && (!b.water || typeof b.water !== 'object')) out.push('water: an object');
  if (wr !== undefined && !num(wr, 0.05, 0.9) && !(Array.isArray(wr) && wr.length === 2 && wr.every((r) => num(r, 0.05, 0.9))))
    out.push('water.radius: a share of the radius, 0.05 to 0.9, or two of them [x, z]');
  if (wo !== undefined && !(Array.isArray(wo) && wo.length === 2 && wo.every((r) => num(r, -0.9, 0.9)))) out.push('water.offset: [x, z], shares of the radius, -0.9 to 0.9');
  const fl = b.floor;
  if (fl !== undefined) {
    if (!fl || typeof fl.plant !== 'string' || !ID.test(fl.plant)) out.push('floor.plant: a plant id');
    else if (has && !has(fl.plant)) out.push(`floor.plant: no plant "${fl.plant}" in plants/`);
    if (fl?.detail !== undefined && !num(fl.detail, 0, 1)) out.push('floor.detail: 0 to 1');
    if (fl?.cover !== undefined && !num(fl.cover, 0.2, 5)) out.push('floor.cover: 0.2 to 5');
  }
  const g = b.ground;
  if (g !== undefined && g !== false) {
    if (typeof g !== 'object') out.push('ground: an object or false');
    else {
      if (g.plant !== undefined && g.plant !== false && (typeof g.plant !== 'string' || !ID.test(g.plant))) out.push('ground.plant: a plant id or false');
      else if (typeof g.plant === 'string' && has && !has(g.plant)) out.push(`ground.plant: no plant "${g.plant}" in plants/`);
      if (g.spacing !== undefined && !num(g.spacing, 0.15, 10)) out.push('ground.spacing: 0.15 to 10 m');
      if (g.detail !== undefined && !num(g.detail, 0, 1)) out.push('ground.detail: 0 to 1');
    }
  }
  return out;
}

/** A plant's cost by growing it: the parts it has (one draw call each) and their triangles. */
function grownCost(resolve: (id: string) => unknown) {
  const memo = new Map<string, PlantCost>();
  return (plant: string | Record<string, unknown>, detail: number, season: number | undefined): PlantCost => {
    const key = `${JSON.stringify(plant)}@${detail}@${season}`;
    let c = memo.get(key);
    if (!c) {
      const r = resolvePlant(plant, season === undefined ? resolve : (id) => { const x = resolve(id); return x && { ...(x as object), season }; });
      const g = grow({ ...r, detail });
      c = { calls: 0, triangles: 0 };
      for (const p of PART_NAMES) if (g.parts[p]) { c.calls++; c.triangles += g.parts[p]!.indices.length / 3; }
      memo.set(key, c);
    }
    return c;
  };
}

// (what a scene costs besides its plants: the soil disc is one draw call of 48 triangles; a pond one of 1,728, its
// 72 segments by 12 rings, two triangles each)
const SOIL: PlantCost = { calls: 1, triangles: 48 };
const POND: PlantCost = { calls: 1, triangles: 1728 };

/** A scene recipe for a disc of `radius` metres filled with a biome: a seeded choice of its plants, their counts from
 * the area and density, inside the scene budgets. Pure: the same biome and options give the same recipe. */
export function fillBiome(biome: Biome, options: FillOptions): BiomeFill {
  const R = Math.max(0.5, options.radius), seed = options.seed >>> 0;
  const area = Math.PI * R * R, mult = Math.max(0, options.density ?? 1);
  const maxCalls = options.budget?.calls ?? 30, maxTris = options.budget?.triangles ?? 300000;
  const season = options.season ?? biome.season;
  const cost = options.cost ?? grownCost(options.resolve);
  const rng = createRandom(seed).fork(`biome:${biome.id}`);
  // (a plant with structure fields of its own is named inline, from its id)
  const plantOf = (p: BiomePlant) => (p.structure ? { from: p.plant, structure: p.structure } : p.plant);

  // The pond, its radius and offset from shares of the disc's to metres.
  let water: SceneWater | undefined;
  if (biome.water) {
    const w = biome.water, share = (v: number) => +(v * R).toFixed(3);
    water = { ...w, radius: w.radius === undefined ? undefined : Array.isArray(w.radius) ? [share(w.radius[0]), share(w.radius[1])] : share(w.radius), offset: w.offset && [share(w.offset[0]), share(w.offset[1])] };
    if (water.radius === undefined) delete water.radius;
    if (water.offset === undefined) delete water.offset;
  }

  // The fixed part: soil, pond, and the lawn's tufts (spaced out if they would take over a third of the triangles).
  let calls = SOIL.calls, tris = SOIL.triangles;
  if (biome.water) { calls += POND.calls; tris += POND.triangles; }
  let ground: SceneRecipe['ground'] = biome.ground === false ? false : { ...(biome.ground ?? {}) };
  if (ground && ground.plant !== false) {
    const gp = typeof ground.plant === 'string' ? ground.plant : 'lawn', gd = ground.detail ?? 0.1;
    const c = cost(gp, gd, season);
    let spacing = ground.spacing ?? 0.9;
    for (let t = 0; t < 8; t++) {
      const n = groundTufts(seed, R, spacing).length;
      if (n * c.triangles <= maxTris / 3) break;
      // (rounded as it is written into the recipe, so the tufts counted are the tufts grown)
      spacing = +(spacing * Math.sqrt((n * c.triangles) / (maxTris / 3)) * 1.02).toFixed(3);
    }
    ground = { ...ground, spacing };
    calls += c.calls;
    tris += groundTufts(seed, R, spacing).length * c.triangles;
  }

  // The floor: patches of a mat, enough of them that their outlines (a mat's lobed outline covers about 0.8 of its
  // circle) cover the disc `cover` times over. Their centres are best-candidate samples (Mitchell, "Spectrally optimal
  // sampling for distribution ray tracing", SIGGRAPH 1991: of a few random points, the one farthest from those already
  // taken), which layoutScene's clumps already are; one patch to a clump, so they spread evenly and leave no gap a
  // random scatter would. The floor is never thinned: past a fifth of the triangles its patches grow larger instead,
  // fewer of them covering the same ground.
  let floor: SceneItem[] = [], fc: PlantCost | undefined;
  const fl = biome.floor;
  if (fl) {
    const fd = fl.detail ?? 0.03, r0 = (resolvePlant(fl.plant, options.resolve) as { structure?: { radius?: number } }).structure?.radius ?? 1;
    fc = cost(fl.plant, fd, season);
    let n = ((fl.cover ?? 1.8) * area) / (Math.PI * r0 * r0 * 0.8), s = 1;
    if (n * fc.triangles > maxTris / 5) { s = Math.sqrt((n * fc.triangles) / (maxTris / 5)); n /= s * s; }
    n = Math.ceil(n);
    s = +s.toFixed(3);
    // (centres kept a patch's reach inside the edge, so the floor ends with the soil disc, not in a scalloped rim)
    const out = +Math.max(0.5, 1 - (r0 * s * 0.9) / R).toFixed(3), patch: SceneItem = { plant: fl.plant, count: n, minScale: +(s * 0.85).toFixed(3), maxScale: +(s * 1.15).toFixed(3), variants: 1, detail: fd };
    floor = [{ ...patch, clumps: n, spread: 0.05, ring: [0, out] }];
    // (with a pond the fill places the patches itself, the same best-candidate way, keeping each centre 0.7 of a
    // patch's reach off the water: the pond stays open, its bank overlapped a little by the patches' ragged edges;
    // each patch an item at its place, all sharing one draw call)
    if (water) {
      const sh = shoreOf(seed, R, water), fr = createRandom(seed).fork('biome-floor'), pts: number[][] = [];
      for (let i = 0; i < n; i++) {
        let best: number[] | undefined, bestD = -1;
        for (let t = 0; t < 8; t++) {
          const a = fr.float() * 6.2832, r = out * R * Math.sqrt(fr.float()), x = r * Math.cos(a), z = r * Math.sin(a);
          const e = sh.edge(Math.atan2(z - sh.cz, x - sh.cx)), d = pts.reduce((m, q) => Math.min(m, Math.hypot(x - q[0], z - q[1])), 1e9);
          if (Math.hypot(x - sh.cx, z - sh.cz) > Math.max(e * 1.13, e + r0 * s * 0.7) && d > bestD) { best = [x, z]; bestD = d; }
        }
        if (best) pts.push(best);
      }
      floor = pts.map(([x, z]) => ({ ...patch, count: 1, at: [+(x / R).toFixed(4), +(z / R).toFixed(4)] }));
    }
    calls += fc.calls;
    tris += n * fc.triangles;
  }

  // The choice: up to `pick` plants of each layer by weight, then the layers in turn while the draw calls allow.
  type Pick = { p: BiomePlant; layer: BiomeLayerName; detail: number; min: number; count: number; c: PlantCost };
  const queues: Pick[][] = [];
  for (const layer of BIOME_LAYERS) {
    const L = biome.layers[layer];
    if (!L?.plants.length) continue;
    const pr = rng.fork(layer);
    const keyed = L.plants.map((p) => ({ p, k: pr.float() ** (1 / (p.weight ?? 1)) }));
    keyed.sort((a, b) => b.k - a.k);
    queues.push(keyed.slice(0, L.pick ?? 2).map(({ p }) => {
      const expect = (p.density ?? 1) * mult * area / 100;
      const count = p.rows ? 1 : Math.floor(expect + pr.float());
      const detail = p.detail ?? L.detail ?? DETAIL[layer];
      return { p, layer, detail, min: p.minDetail ?? p.detail ?? 0.02, count, c: { calls: 0, triangles: 0 } };
    }));
  }
  const taken: Pick[] = [], left: string[] = [];
  for (let round = 0; queues.some((q) => round < q.length); round++) {
    for (const q of queues) {
      const k = q[round];
      if (!k) continue;
      if (k.count <= 0) { left.push(k.p.plant); continue; }
      k.c = cost(plantOf(k.p), k.detail, season);
      if (calls + k.c.calls > maxCalls) { left.push(k.p.plant); continue; }
      calls += k.c.calls;
      taken.push(k);
    }
  }

  // Row crops: the disc cut into parallel strips across a seeded heading, one to each row crop taken, a headland of
  // a fifteenth of the radius between them (0.8 m on a 12 m disc), kept inside the edge; each strip drilled in rows along its length, `between` metres apart, a plant every `along`.
  // (a field drilled in rows is how a farm reads from above: one crop to a strip, the rows straight)
  const rowCrops = taken.filter((k) => k.p.rows);
  const heading = rowCrops.length ? rng.fork('rows').float() * Math.PI : 0;
  const rowPoints = (i: number, along: number) => {
    const [between] = rowCrops[i].p.rows!, W = (2 * R) / rowCrops.length, v0 = -R + i * W + R / 30, v1 = v0 + W - R / 15, edge = R * 0.95;
    const c = Math.cos(heading), s = Math.sin(heading), pts: [number, number][] = [];
    for (let v = v0 + between / 2; v <= v1 - between / 2 + 1e-6; v += between) {
      const half = Math.sqrt(Math.max(0, edge * edge - v * v)), n = Math.floor((2 * half) / along);
      for (let j = 0; j < n; j++) { const u = -half + (j + 0.5) * ((2 * half) / n); pts.push([u * c - v * s, u * s + v * c]); }
    }
    return pts;
  };
  rowCrops.forEach((k, i) => { k.count = Math.round(rowPoints(i, k.p.rows![1]).length * mult); });
  // (a trellised crop (a vine) is turned to run along its row, so its pieces stand end to end; a vine's trellis runs
  // along its own x, and a turn y about the vertical carries x to (cos y, -sin y), hence minus the rows' heading)
  const along = +((((-heading * 180) / Math.PI) % 360 + 360) % 360).toFixed(2);

  // The triangles: if they pass the budget, the small plants (ground, litter, accents) are grown at a lower detail
  // first, then thinned, by one share, down to a quarter; then every count by one share; then the last admitted dropped until it fits.
  const sum = (ks: Pick[]) => ks.reduce((s, k) => s + k.count * k.c.triangles, 0);
  const plantTris = () => sum(taken);
  const room = maxTris - tris;
  const thin = (ks: Pick[], f: number) => { for (const k of ks) k.count = Math.max(1, Math.floor(k.count * f)); };
  const small = taken.filter((k) => k.layer !== 'canopy' && k.layer !== 'understory');
  // (first the detail of the small plant that costs most, halved down to its minDetail, again while they pass: the more of a
  // plant there are, the lower its detail, as they are seen from afar)
  for (let t = 0; t < 12 && plantTris() > room; t++) {
    // (a plant under a twentieth of the plants' triangles is not worth drawing coarser: thinning saves more)
    const k = small.filter((q) => q.detail > q.min && q.count * q.c.triangles > plantTris() / 20).sort((a, b) => b.count * b.c.triangles - a.count * a.c.triangles)[0];
    if (!k) break;
    calls -= k.c.calls;
    k.detail = +Math.max(k.min, k.detail / 2).toFixed(3);
    k.c = cost(plantOf(k.p), k.detail, season);
    calls += k.c.calls;
  }
  if (plantTris() > room && sum(small) > 0) thin(small, Math.min(1, Math.max(0.25, (room - (plantTris() - sum(small))) / sum(small))));
  if (plantTris() > room) thin(taken, Math.max(0, room) / plantTris());
  while (taken.length && plantTris() > room) {
    const k = taken.pop()!;
    calls -= k.c.calls;
    left.push(k.p.plant);
  }
  tris += plantTris();

  const items: SceneItem[] = taken.flatMap(({ p, detail, count }) => {
    const [s0, s1] = p.scale ?? [1, 1];
    // (a row crop: one item a plant, each at its place; thinned, its plants spaced wider along the rows)
    if (p.rows) {
      const i = rowCrops.findIndex((k) => k.p === p), full = rowPoints(i, p.rows[1]).length;
      return rowPoints(i, p.rows[1] * Math.max(1, full / Math.max(1, count))).slice(0, count)
        .map(([x, z]): SceneItem => ({ plant: plantOf(p), count: 1, at: [+(x / R).toFixed(4), +(z / R).toFixed(4)], minScale: s0, maxScale: s1, variants: 1, detail,
          ...((options.resolve(p.plant) as { kind?: string } | undefined)?.kind === 'vine' ? { heading: along } : {}) }));
    }
    const it: SceneItem = { plant: plantOf(p), count, minScale: s0, maxScale: s1, variants: 1, detail };
    if (p.clumps) { it.clumps = Math.max(1, Math.round(p.clumps * area / 100)); it.spread = p.spread ?? 1; }
    if (p.ring) it.ring = p.ring;
    if (p.arc) it.arc = p.arc;
    if (p.inWater) it.inWater = p.inWater;
    if (p.tilt) it.tilt = p.tilt;
    if (p.sink) it.sink = p.sink;
    return it;
  });
  // (a thinned row crop may come out a plant or two short of its count, its rows being whole: count what was drilled)
  const chosen: FillChoice[] = taken.map((k) => ({ plant: k.p.plant, layer: k.layer, count: k.p.rows ? items.filter((i) => (typeof i.plant === 'string' ? i.plant : i.plant.from) === k.p.plant).length : k.count, calls: k.c.calls, triangles: k.c.triangles }));
  if (fl && fc) { items.push(...floor); chosen.push({ plant: fl.plant, layer: 'floor', count: floor.reduce((c, f) => c + f.count, 0), ...fc }); }
  const scene: BiomeFill = {
    version: 1, id: `${biome.id}-fill`, name: biome.name, kind: 'scene', seed, radius: R, items, ground, ...(biome.medium && { medium: biome.medium }),
    fill: { biome: biome.id, chosen, left, calls, triangles: tris },
  };
  if (season !== undefined) scene.season = season;
  if (water) scene.water = water;
  return scene;
}
