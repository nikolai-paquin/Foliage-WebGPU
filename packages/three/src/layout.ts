// Where a scene's plants stand: pure and seeded (core's createRandom), no three.js, so it is tested in Node.
//
// Placement is dart throwing with a minimum distance, after Cook, "Stochastic Sampling in Computer Graphics", ACM
// Transactions on Graphics 5(1), 1986 (the Poisson-disc idea: random points, none closer than a set distance). Each
// plant keeps a "core" round its root, by kind (a tree's trunk, a bush's or fern's whole base) that no other plant may
// enter; grass and flowers of different items may mingle, as they do in a meadow. Items can stand in clumps (each
// instance thrown round one of a few clump centres, a Gaussian spread), keep to a ring of the disc and an arc of it
// (a shade side), or put their first plant at a fixed place (a focal tree).
// The ground is a jittered hexagonal grid of low tufts inside an irregular outline: the radius wobbles with angle on
// a few seeded sine waves, so the edge of the lawn is soft and uneven rather than a drawn circle.
import { createRandom, type Kind } from '@foliage/core';
import type { SceneWater } from './shore';
import { need } from './addons';

/** One kind of plant in a scene: which plant, how many, how big, and where. */
export interface SceneItem {
  /** A plant id from plants/, or an inline recipe (`from`: a plant id to start from, then only what differs). */
  plant: string | Record<string, unknown>;
  count: number;
  /** Each plant's size is a random share between these (default 1). */
  minScale?: number;
  maxScale?: number;
  /** The ring of the disc it keeps to, as shares of the radius [inner, outer] (default [0, 1]). */
  ring?: [number, number];
  /** The arc it keeps to, degrees [from, to] round from +x toward +z (default the whole round). */
  arc?: [number, number];
  /** Stands in this many clumps (0, the default: scattered), each `spread` metres across (default 0.5). */
  clumps?: number;
  spread?: number;
  /** The first plant stands here, as shares of the radius [x, z]. */
  at?: [number, number];
  /** Level of detail 0..1 (default 1), and how many seed variants are grown and instanced (default 2). */
  detail?: number;
  variants?: number;
  /** Rocks, logs and the like: each instance tipped up to `tilt` degrees about a random level axis, and sunk `sink`
   * metres (times its scale) into the ground. */
  tilt?: number;
  sink?: number;
  /** With a scene `water`: true stands it in the water (reeds, bases under the surface), 'float' floats it on the
   * surface (water lilies); its `ring` is then a share of the pond's radius. Without it, kept off the water. */
  inWater?: boolean | 'float';
  /** A fixed heading for every plant of the item: its turn about the vertical, degrees (default: each a random one), so a row
   * of trellised crops can line up. The random heading is still drawn, so nothing else in the layout moves. */
  heading?: number;
  /** Rocks on a shore or reef (T-984, needs @foliage/three/extras): every instance of the item's plant dressed with sea
   * life by its tide bands (dress.ts): the tide range and low water's height in metres in the scene's frame, the sea
   * ('cold' shore or 'warm' reef), a triangle budget (default 20,000) and a focus [x, y, z, radius] where the shells
   * are dense. */
  dress?: { tide: number; low: number; sea?: 'cold' | 'warm'; budget?: number; focus?: [number, number, number, number] };
}

/** A scene recipe (scenes/<id>/scene.json). */
export interface SceneRecipe {
  version?: number;
  id: string;
  name: string;
  kind: 'scene';
  seed: number;
  /** The disc's radius, metres. */
  radius: number;
  items: SceneItem[];
  /** The lawn under it all: a low grass recipe as tufts, at a detail and spacing (metres) (`plant: false`: no tufts),
   * or false for none. `pack`: a scanned ground pack (assets/ground/<pack>/, loadGroundPack) for the soil disc under
   * the tufts, `radius` its radius (metres, default 1.05 × the scene's) and `scale` the metres one tile of it covers
   * (default 2). Without a loaded pack the soil is plain dark earth. */
  ground?: { plant?: string | Record<string, unknown> | false; detail?: number; spacing?: number; pack?: string; radius?: number; scale?: number } | false;
  /** Trees and bushes farther than `beyond` metres from the camera drawn as impostors, or, with `behind`, those more
   * than that many metres past the scene's centre as the camera sees it (negative: in front of it), which holds the
   * same share of the scene as meshes whatever the window's shape or the zoom (applied by the studio with
   * addImpostors from @foliage/three/impostor, which bakes them; the runtime itself ignores it). */
  impostors?: { beyond?: number; behind?: number };
  /** The time of year for every plant in it (a recipe's top-level `season`, 0..1): createScene puts it on each. */
  season?: number;
  /** Snow on every plant in it (a recipe's top-level `snow`, 0..1): createScene puts it on each. */
  snow?: number;
  /** A pond (see SceneWater in shore.ts), drawn by @foliage/three's water layer. */
  water?: SceneWater;
  /** Under water (T-937, drawn by @foliage/three/extras): every plant moves in the surge, and the stage fades what is
   * far into the water's `tint` (default #0f4a5a), half hidden `reach` metres into the scene (default 10), lights it cooler and
   * greener and lays moving light patches on the floor. */
  medium?: { tint?: string; reach?: number };
}

export type Tier = 'desktop' | 'phone';

/** What layout needs to know of an item's plant: its kind and its half-width (metres, at scale 1). */
export interface Footprint { kind: Kind; reach: number }

export interface Placement { item: number; variant: number; x: number; z: number; yaw: number; scale: number }

// (the share of a plant's half-width no other plant may enter, by kind)
const CORE: Partial<Record<Kind, number>> = { tree: 0.12, bush: 0.55, fern: 0.45, grass: 0.4, flower: 0.3, palm: 0.1, bamboo: 0.45, succulent: 0.5, rock: 0.6, log: 0.45, fungus: 0.3, aquatic: 0.4, vine: 0.2 };
const soft = (k: Kind) => k === 'grass' || k === 'flower' || k === 'litter';

/** How many of an item a tier and density keep: trees and bushes always all; ferns, grass and flowers fewer on a
 * phone (half the grass and flowers, three quarters of the ferns) and times the density multiplier. */
export function countFor(item: SceneItem, kind: Kind, tier: Tier = 'desktop', density = 1) {
  if (kind === 'tree' || kind === 'bush' || kind === 'rock' || kind === 'log') return Math.max(0, Math.round(item.count));
  const phone = tier === 'phone' ? (kind === 'fern' ? 0.75 : 0.5) : 1;
  return Math.max(0, Math.round(item.count * phone * Math.max(0, density)));
}

/** Detail on a tier: a phone takes 0.6 of it. */
export const detailFor = (item: SceneItem, tier: Tier = 'desktop') => Math.min(1, Math.max(0, item.detail ?? 1)) * (tier === 'phone' ? 0.6 : 1);

const TAU = Math.PI * 2;
const inArc = (a: number, arc?: [number, number]) => {
  if (!arc) return true;
  const from = (arc[0] * Math.PI) / 180, span = (((arc[1] - arc[0]) % 360) + 360) % 360 || 360;
  const d = (((a - from) % TAU) + TAU) % TAU;
  return d <= (span * Math.PI) / 180;
};

/** Every plant's place in a scene. Deterministic: the same scene, footprints, tier and density give the same list. */
export function layoutScene(scene: SceneRecipe, feet: Footprint[], tier: Tier = 'desktop', density = 1): Placement[] {
  const R = Math.max(0.1, scene.radius);
  const out: Placement[] = [];
  const cores: { x: number; z: number; r: number; item: number; soft: boolean }[] = [];
  const fits = (x: number, z: number, r: number, item: number, isSoft: boolean) => {
    for (const c of cores) {
      if (isSoft && c.soft && c.item !== item) continue;
      const dx = c.x - x, dz = c.z - z, min = r + c.r;
      if (dx * dx + dz * dz < min * min) return false;
    }
    return true;
  };
  const shore = scene.water ? need('shoreOf', 'a scene with water')(scene.seed, R, scene.water) : null;
  scene.items.forEach((item, i) => {
    const foot = feet[i];
    // (an item in the water keeps to its ring of the pond; any other keeps off the water and its bank)
    const wet = shore && item.inWater ? shore : null;
    if (!foot) return;
    const rng = createRandom(scene.seed).fork(`item${i}`);
    const n = countFor(item, foot.kind, tier, density);
    const [inner, outer] = item.ring ?? [0, 1];
    const lo = Math.max(0, Math.min(inner, outer)) * R, hi = Math.max(inner, outer) * R;
    const s0 = item.minScale ?? 1, s1 = item.maxScale ?? s0;
    // (a phone grows one variant of each plant: fewer draw calls and less to grow)
    const variants = tier === 'phone' ? 1 : Math.max(1, Math.round(item.variants ?? 2));
    // (a point in the ring and arc, even over the area)
    const inRing = () => {
      for (let t = 0; t < 30; t++) {
        const a = rng.float() * TAU, r = Math.sqrt(lo * lo + (hi * hi - lo * lo) * rng.float());
        if (wet && inArc(a, item.arc)) { const e = wet.edge(a) / R; return [wet.cx + Math.cos(a) * r * e, wet.cz + Math.sin(a) * r * e] as const; }
        if (inArc(a, item.arc)) return [Math.cos(a) * r, Math.sin(a) * r] as const;
      }
      return [0, 0] as const;
    };
    const clumps: (readonly [number, number])[] = [];
    for (let c = 0; c < (item.clumps ?? 0); c++) {
      let best = inRing(), bestD = -1;
      // (of a few tries, the one furthest from the clumps already made: clumps spread over the ring)
      for (let t = 0; t < 6; t++) {
        const p = inRing();
        const d = clumps.reduce((m, q) => Math.min(m, Math.hypot(p[0] - q[0], p[1] - q[1])), Infinity);
        if (d > bestD) { best = p; bestD = d; }
      }
      clumps.push(best);
    }
    const spread = item.spread ?? 0.5;
    for (let k = 0; k < n; k++) {
      const scale = s0 + (s1 - s0) * rng.float(), y0 = rng.float() * TAU, yaw = item.heading == null ? y0 : item.heading * TAU / 360, variant = rng.int(0, variants - 1);
      const r = (CORE[foot.kind] ?? 0.3) * foot.reach * scale;
      let placed = false;
      for (let t = 0; t < 40 && !placed; t++) {
        let x: number, z: number;
        if (k === 0 && item.at && t === 0) { x = item.at[0] * R; z = item.at[1] * R; }
        else if (clumps.length) {
          const c = clumps[(k + t) % clumps.length];
          x = c[0] + rng.gaussian(0, spread * 0.5); z = c[1] + rng.gaussian(0, spread * 0.5);
          if (Math.hypot(x, z) > R) continue;
        } else [x, z] = inRing();
        if (shore) { const s = shore.at(x, z); if (wet ? s > (item.inWater === 'float' ? 0.88 : 1.02) || (item.inWater !== 'float' && s < 0.45) : s < 1.12) continue; }
        // (leaf litter lies under everything: it takes no room and is kept from none)
        if (foot.kind === 'litter') { out.push({ item: i, variant, x, z, yaw, scale }); placed = true; continue; }
        if (!fits(x, z, r, i, soft(foot.kind))) continue;
        cores.push({ x, z, r, item: i, soft: soft(foot.kind) });
        out.push({ item: i, variant, x, z, yaw, scale });
        placed = true;
      }
    }
  });
  return out;
}

/** The lawn's tufts: a jittered hexagonal grid `spacing` apart inside the disc's wobbly edge. */
export function groundTufts(seed: number, radius: number, spacing: number, tier: Tier = 'desktop') {
  const rng = createRandom(seed).fork('ground');
  const gap = Math.max(0.15, spacing) * (tier === 'phone' ? 1.3 : 1);
  // (the edge: three sine waves of random phase on the radius, so the outline is soft and uneven)
  const waves = [2, 3, 5].map((f) => ({ f, p: rng.float() * TAU, a: rng.range(0.04, 0.09) }));
  const edge = (a: number) => radius * (0.92 + waves.reduce((s, w) => s + w.a * Math.sin(w.f * a + w.p), 0));
  const out: { x: number; z: number; yaw: number; scale: number }[] = [];
  const rows = Math.ceil((radius * 1.2) / (gap * 0.866));
  for (let j = -rows; j <= rows; j++) {
    for (let i = -rows; i <= rows; i++) {
      const x = (i + (j & 1) * 0.5) * gap + rng.range(-0.3, 0.3) * gap, z = j * gap * 0.866 + rng.range(-0.3, 0.3) * gap;
      const yaw = rng.float() * TAU, scale = rng.range(0.95, 1.35);
      const d = Math.hypot(x, z);
      // (thinning out over the last stretch before the edge)
      const e = edge(Math.atan2(z, x));
      if (d > e || (d > e - gap * 1.5 && rng.float() < (d - (e - gap * 1.5)) / (gap * 1.5))) continue;
      out.push({ x, z, yaw, scale: d > e - gap ? scale * 0.75 : scale });
    }
  }
  return out;
}
