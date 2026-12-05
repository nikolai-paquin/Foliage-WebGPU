// @foliage/core/ground: grown ground (T-974). A ground recipe (grounds/<id>/ground.json, docs/GROUNDS.md) names
// what a stretch of land is covered with, all of it the repo's own plants: the floor (litter and ground mats baked
// into four pictures that repeat without a seam, in the same format as Crag's "stone ground"), the cover (grass
// recipes drawn by the grass field, mixed by share and patches) and the plants stood on it (ferns, flowers, seedlings,
// litter pieces) round the camera. This file is the part that needs no renderer: the recipe's type, its validator and
// defaults, where the floor's pieces lie in the baked square, where the stood plants stand cell by cell, the patch
// noise both use, the JSON file that goes beside the pictures, a stored .zip writer and the seam measure. Pure and
// deterministic: every random number comes from core's seeded generator or a hash of a cell's coordinates.
import { createRandom, type Random } from './random';
import { scatter, type ScatterSpecies } from './world';

// ---------------------------------------------------------------------------------------------------------------
// The recipe

/** A plant named by id with its share of what it is mixed with. */
export interface GroundShare { id: string; share: number }

/** The floor: what the baked square is made of. */
export interface GroundFloor {
  /** Litter and ground-mat recipes (kind `litter`, by id) laid over the square, each over its share of it in patches. */
  litter: GroundShare[];
  /** The bare ground between them (`#rrggbb`): soil, sand, mud. */
  soil: string;
  /** How much of the soil shows through, 0 (litter wall to wall) to 1 (bare); default 0.15. */
  bare?: number;
  /** Small stones on the soil, drawn by colour only: their share of the ground, colours and widths (m). */
  stones?: { share: number; colours: string[]; size: [number, number] };
  /** How large the floor's patches of one litter or another are, metres (default a third of the span). */
  patch?: number;
  /** How much of the cover's grass is baked into the picture from above, 0..1 (default 0): the floor seen far off,
   * where the field has thinned away, then reads as the sward does. */
  cover?: number;
  /** Patches painted over the floor (T-975): moss, dark soil, snow, ash, wet mud, flower flecks. Up to 6. */
  paint?: GroundPaint[];
  /** The bare ground's own relief (T-975): crumbs and lumps, wind ripples. */
  relief?: GroundRelief;
  /** T-975: the litter's colour graded after it is drawn: `saturation` (0..2, default 1) and a `tint` multiplied in
   * (default white) and a `gain` (0.3..2, default 1), so one leaf recipe can be a wet dark floor or a pale dry one. */
  tone?: { saturation?: number; tint?: string; gain?: number };
  /** T-975: how much the laid floor is lightened and darkened over tens of metres (0..0.4, default 0.08), so the
   * repeat of the square does not show from afar; the variety that must not repeat goes here, not in the square. */
  macro?: number;
  /** T-975: patches laid in world space over the laid floor, so they never repeat with the square (up to 4): bare
   * soil, moss, paler or darker litter. Each takes its `colours` (1 or 2, mixed by a fine noise) with the square's own
   * fine texture kept in it, over `share` of the ground in patches about `scale` metres across, edges `soft` (0..1,
   * default 0.3) wide; `rough` its roughness, `flat` (0..1) how much it smooths the square's relief (moss, mud). */
  world?: GroundWorldPatch[];
  /** T-982: the floor's colour seen at a grazing angle (`colour`, sRGB), toward which it goes, by up to `amount` (0..1,
   * default 1), as the view falls from about 7 degrees above the ground to under 2: beyond a field's reach the floor
   * then reads as the sward does seen side-on (its lit blades and heads), not as the sward seen from above. */
  graze?: { colour: string; amount?: number };
  /** T-986: the most each patch of the laid square is turned, degrees (0..180; default 180, or 12 where the relief has
   * ripples or the cover has rows, whose direction must hold): with a turn as well as an offset a feature of the square
   * is not seen again the same way round, so its repeat is not counted from above. */
  turn?: number;
  /** T-1001: how wide the soft rim of each laid piece is, 0..1 of its reach (default 0.6): over the rim the piece's own
   * mean colour and height go over to the ground's round it, along an edge ragged by noise, so no mat's outline is
   * stamped across the square. 0 keeps the hard outlines of before. */
  edge?: number;
  /** T-1001: how much each litter's pieces gather in clumps, 0..1 (default 0.6): 0 spreads them by share alone, 1 lays
   * a minor litter only in its clumps (a Thomas cluster process). */
  clump?: number;
  /** T-1014: the floor's second scale, laid in world space at draw time so it never repeats with the square. Over
   * drifts some 10 to 40 m across, up to `amount` (0..1, default 0.7; 0 off) of the square's pieces, the highest of a
   * random rank first, take a fill colour with their own light and dark kept: in some drifts the ground is nearly
   * free of its mats, in others as baked. The fill goes between two `colours` (sRGB; default the means of the two
   * layers, soil or litter, that cover most of the square, the second only if it covers a fifth) by a second noise.
   * `hue` (0..0.2, default 0.05): how far the floor's colour is warmed and cooled over the same drifts. */
  drift?: { amount?: number; colours?: string[]; hue?: number };
}

export interface GroundWorldPatch { colours: string[]; share: number; scale: number; soft?: number; rough?: number; flat?: number }

/** A patch of the floor painted by noise (T-975): `share` of the square in patches about `scale` metres across with
 * soft, ragged edges, in a mix of `colours` grain by grain, raised `height` metres. With `dot` (metres) only round
 * dots that wide are painted, scattered through the patches (flowers seen from afar, shells, pebbles, snow flecks).
 * `under`: painted on bare soil only, under the litter (moss between leaves) rather than over everything. */
export interface GroundPaint { colours: string[]; share: number; scale?: number; height?: number; dot?: number; rough?: number; under?: boolean; soft?: number }

/** The bare ground's relief (T-975): `bumps` metres of lumps about `bumpScale` metres across (soil crumbs, sand
 * hummocks), and wind ripples `length` metres apart and `height` high, their crests across the wind (`angle`, degrees
 * from +x), wandering by `wander` (0..1). */
export interface GroundRelief { bumps?: number; bumpScale?: number; ripples?: { length: number; height: number; angle?: number; wander?: number } }

/** The cover: grass recipes drawn by the grass field round the camera. */
export interface GroundCover {
  grass: GroundShare[];
  /** Tufts a square metre, a multiple of the field's default (default 1). */
  density?: number;
  /** 0: the grasses mixed tuft by tuft; 1: each in patches of its own (default 0.6). */
  patchiness?: number;
  /** The patches' size, metres (default 6). */
  scale?: number;
  /** The share of the ground under grass at all, 0.02..1 (default 1): below 1 the grass grows in patches (by the same
   * patch noise and patchiness) with bare floor between, as an empty share beside the grasses' own. */
  amount?: number;
  /** How far out the field reaches (m, default 60). */
  radius?: number;
  /** T-978: a sown crop's rows: `spacing` metres apart, running at `angle` degrees from +x (for furrows under them,
   * the floor's relief ripples at the same spacing and at angle + 90). */
  rows?: { spacing: number; angle: number; width?: number };
  /** T-993: the grass field starts this far from the eye (m), its blades coming in over the third inside it: a crop
   * stood as plants near the eye (a maize field's stalks, `stood[].reach` the same) and drawn by the field beyond. */
  from?: number;
  /** T-980: the share of the grasses' seed heads drawn as cards, 0..1 (default 1); the rest show as a haze of their
   * colour on the blades' tips. A dense crop's ears are most of its cost near the eye. */
  heads?: number;
  /** T-980: how far the grass's far layers go over to the floor's colour seen steeply from above, 0..1 (default 0.8),
   * so from a height the far sward reads as the floor's even nap and not as coarse blades. */
  topFade?: number;
}

/** T-980: a tree the ground grows under, by id, for a page or a host that wants the ground seen in its own wood: trees
 * a hectare. Not part of the floor or the exported maps. */
export interface GroundTree { id: string; density: number }

/** Where a stood plant grows, beyond the ground's own extent. */
export interface GroundWhere {
  /** A mask the game names and gives (`wet`, `dry`, `shade`, `shore`, …): 0..1 at a place. */
  mask?: string;
  /** Only where the ground's slope, degrees, is in [min, max]. */
  slope?: [number, number];
  /** Only in patches covering this share of the ground (0..1, default 1: everywhere), `scale` metres across. */
  patches?: number;
  scale?: number;
}

/** A plant stood on the ground: a fern, a flower, a seedling, a low shrub, a twig or a cone, by id. */
export interface GroundStood {
  id: string;
  /** Plants a square metre where it grows. */
  density: number;
  /** Its scale, drawn uniformly in [min, max] (default [0.8, 1.2]). */
  size?: [number, number];
  /** 0: spread evenly; 1: in tight clumps (default 0.3). */
  clump?: number;
  where?: GroundWhere;
  /** How far from the eye it is drawn, metres (default by its size, see standReach). */
  reach?: number;
  /** T-975: how it is drawn beyond its middle ring: `fleck` (its flowers as coloured flecks, the default for a flower)
   * or `none`. */
  far?: 'fleck' | 'none';
  /** T-991: stood along lines in place of over the ground: wrack along a strand line, a crop in drilled rows. With it
   * `density` is plants a metre of line, not a square metre. See GroundLine. */
  line?: GroundLine;
}

/** T-991: lines across the land in world space that a stood plant follows. A set of `lines` lines `gap` metres apart,
 * running at `angle` degrees from +x through `offset` metres across, repeated every `every` metres (0: one set only);
 * each line wanders side to side by up to `wander` metres over about `length` metres; the plants lie within `width`
 * metres across it and are turned along it, by up to `turn` degrees either way and end for end at random. */
export interface GroundLine {
  angle?: number; offset?: number; every?: number; lines?: number; gap?: number;
  wander?: number; length?: number; width: number; turn?: number;
}

export interface GroundRecipe {
  version: 1;
  id: string;
  name: string;
  /** The side of the baked square, metres (0.5..32). */
  span: number;
  seed?: number;
  floor: GroundFloor;
  cover?: GroundCover;
  stood?: GroundStood[];
  /** The bake's picture side in pixels, 1024 or 2048 (default 1024). */
  size?: 1024 | 2048;
  /** A sky colour for the studio's page only. */
  sky?: string;
  /** Under water: metres of water over it (the studio's page only). */
  deep?: number;
  /** T-975: the environment it belongs to, for grouping in a list (`Fields`, `Woods`, `Shore` …). */
  group?: string;
  /** T-980: the trees it lies under (up to 4), for a page or host that stands them; optional. */
  trees?: GroundTree[];
}

/** The most a ground recipe may be, in bytes of JSON (as a plant recipe). */
export const GROUND_BYTES = 2048;

export const GROUND_DEFAULTS = {
  seed: 1, size: 1024 as 1024 | 2048, bare: 0.15, floorCover: 0, density: 1, patchiness: 0.6, scale: 6, radius: 60,
  stoodSize: [0.8, 1.2] as [number, number], clump: 0.3,
  /** T-1001: floor.edge and floor.clump. */
  floorEdge: 0.6, floorClump: 0.6,
  /** T-1014: floor.drift's amount and hue. */
  driftAmount: 0.7, driftHue: 0.05,
};

/** T-986: the most a patch of the laid square is turned, degrees: the recipe's `floor.turn`, else 12 for a floor with
 * a direction (ripples, furrows, a sown crop's rows) and 180 for any other. */
export function floorTurn(g: GroundRecipe): number {
  return g.floor.turn ?? (g.floor.relief?.ripples || g.cover?.rows ? 12 : 180);
}

/** A string's UTF-8 bytes (core runs without the DOM's TextEncoder in its type library). */
export function utf8(text: string): Uint8Array {
  const out: number[] = [];
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return Uint8Array.from(out);
}

const ID = /^[a-z0-9][a-z0-9-]*$/, COLOUR = /^#[0-9a-fA-F]{6}$/;

/** Checks a ground recipe: the errors (empty when it is sound), each with the field's path. */
export function validateGround(g: unknown): string[] {
  const err: string[] = [];
  const o = g as Record<string, unknown>;
  if (!o || typeof o !== 'object') return ['not an object'];
  const num = (v: unknown, path: string, lo: number, hi: number, need = true) => {
    if (v === undefined) { if (need) err.push(`${path}: missing`); return; }
    if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) err.push(`${path}: a number in ${lo}..${hi}`);
  };
  const range = (v: unknown, path: string, lo: number, hi: number) => {
    if (v === undefined) return;
    if (!Array.isArray(v) || v.length !== 2) { err.push(`${path}: [min, max]`); return; }
    num(v[0], `${path}[0]`, lo, hi); num(v[1], `${path}[1]`, lo, hi);
    if (typeof v[0] === 'number' && typeof v[1] === 'number' && v[0] > v[1]) err.push(`${path}: min above max`);
  };
  const id = (v: unknown, path: string) => { if (typeof v !== 'string' || !ID.test(v)) err.push(`${path}: an id (a-z, 0-9, -)`); };
  const colour = (v: unknown, path: string) => { if (typeof v !== 'string' || !COLOUR.test(v)) err.push(`${path}: a colour #rrggbb`); };
  const shares = (v: unknown, path: string, least: number) => {
    if (!Array.isArray(v) || v.length < least || v.length > 6) { err.push(`${path}: a list of ${least} to 6 { id, share }`); return; }
    v.forEach((s, i) => { id(s?.id, `${path}[${i}].id`); num(s?.share, `${path}[${i}].share`, 0.001, 1000); });
  };
  if (o.version !== 1) err.push('version: 1');
  id(o.id, 'id');
  if (typeof o.name !== 'string' || !o.name) err.push('name: a string');
  num(o.span, 'span', 0.5, 32);
  num(o.seed, 'seed', 0, 2 ** 32 - 1, false);
  if (o.size !== undefined && o.size !== 1024 && o.size !== 2048) err.push('size: 1024 or 2048');
  if (o.sky !== undefined) colour(o.sky, 'sky');
  num(o.deep, 'deep', 0, 200, false);
  if (o.group !== undefined && (typeof o.group !== 'string' || !o.group || o.group.length > 40)) err.push('group: a short string');
  const f = o.floor as Record<string, unknown> | undefined;
  if (!f || typeof f !== 'object') err.push('floor: missing');
  else {
    shares(f.litter, 'floor.litter', 0);
    colour(f.soil, 'floor.soil');
    num(f.bare, 'floor.bare', 0, 1, false);
    num(f.patch, 'floor.patch', 0.05, 64, false);
    num(f.cover, 'floor.cover', 0, 1, false);
    num(f.macro, 'floor.macro', 0, 0.4, false);
    num(f.turn, 'floor.turn', 0, 180, false);
    num(f.edge, 'floor.edge', 0, 1, false);
    num(f.clump, 'floor.clump', 0, 1, false);
    const dr = f.drift as Record<string, unknown> | undefined;
    if (dr !== undefined) {
      if (typeof dr !== 'object' || !dr) err.push('floor.drift: an object');
      else {
        num(dr.amount, 'floor.drift.amount', 0, 1, false); num(dr.hue, 'floor.drift.hue', 0, 0.2, false);
        if (dr.colours !== undefined) { if (!Array.isArray(dr.colours) || !dr.colours.length || dr.colours.length > 2) err.push('floor.drift.colours: 1 or 2 colours'); else dr.colours.forEach((c, k) => colour(c, `floor.drift.colours[${k}]`)); }
      }
    }
    if (f.world !== undefined) {
      if (!Array.isArray(f.world) || f.world.length > 4) err.push('floor.world: a list of up to 4 patches');
      else f.world.forEach((q: Record<string, unknown>, i: number) => {
        const p = `floor.world[${i}]`;
        if (!Array.isArray(q?.colours) || !q.colours.length || q.colours.length > 2) err.push(`${p}.colours: 1 or 2 colours`);
        else q.colours.forEach((c, k) => colour(c, `${p}.colours[${k}]`));
        num(q?.share, `${p}.share`, 0, 1); num(q?.scale, `${p}.scale`, 0.2, 200);
        num(q?.soft, `${p}.soft`, 0, 1, false); num(q?.rough, `${p}.rough`, 0, 1, false); num(q?.flat, `${p}.flat`, 0, 1, false);
      });
    }
    const gz = f.graze as Record<string, unknown> | undefined;
    if (gz !== undefined) { if (typeof gz !== 'object' || !gz) err.push('floor.graze: an object'); else { colour(gz.colour, 'floor.graze.colour'); num(gz.amount, 'floor.graze.amount', 0, 1, false); } }
    const s = f.stones as Record<string, unknown> | undefined;
    if (s !== undefined) {
      num(s.share, 'floor.stones.share', 0, 1);
      if (!Array.isArray(s.colours) || !s.colours.length || s.colours.length > 6) err.push('floor.stones.colours: 1 to 6 colours');
      else s.colours.forEach((c, i) => colour(c, `floor.stones.colours[${i}]`));
      if (s.size === undefined) err.push('floor.stones.size: missing'); else range(s.size, 'floor.stones.size', 0.002, 0.5);
    }
    if (f.paint !== undefined) {
      if (!Array.isArray(f.paint) || f.paint.length > 6) err.push('floor.paint: a list of up to 6 paints');
      else f.paint.forEach((q: Record<string, unknown>, i: number) => {
        const p = `floor.paint[${i}]`;
        if (!Array.isArray(q?.colours) || !q.colours.length || q.colours.length > 4) err.push(`${p}.colours: 1 to 4 colours`);
        else q.colours.forEach((c, k) => colour(c, `${p}.colours[${k}]`));
        num(q?.share, `${p}.share`, 0, 1);
        num(q?.scale, `${p}.scale`, 0.05, 64, false);
        num(q?.height, `${p}.height`, 0, 0.3, false);
        num(q?.dot, `${p}.dot`, 0.003, 0.5, false);
        num(q?.rough, `${p}.rough`, 0, 1, false);
        num(q?.soft, `${p}.soft`, 0, 1, false);
        if (q?.under !== undefined && typeof q.under !== 'boolean') err.push(`${p}.under: true or false`);
      });
    }
    const tn = f.tone as Record<string, unknown> | undefined;
    if (tn !== undefined) {
      if (typeof tn !== 'object' || !tn) err.push('floor.tone: an object');
      else { num(tn.saturation, 'floor.tone.saturation', 0, 2, false); num(tn.gain, 'floor.tone.gain', 0.3, 2, false); if (tn.tint !== undefined) colour(tn.tint, 'floor.tone.tint'); }
    }
    const r = f.relief as Record<string, unknown> | undefined;
    if (r !== undefined) {
      if (typeof r !== 'object' || !r) err.push('floor.relief: an object');
      else {
        num(r.bumps, 'floor.relief.bumps', 0, 0.3, false);
        num(r.bumpScale, 'floor.relief.bumpScale', 0.01, 16, false);
        const w = r.ripples as Record<string, unknown> | undefined;
        if (w !== undefined) {
          num(w?.length, 'floor.relief.ripples.length', 0.03, 2);
          num(w?.height, 'floor.relief.ripples.height', 0, 0.1);
          num(w?.angle, 'floor.relief.ripples.angle', -360, 360, false);
          num(w?.wander, 'floor.relief.ripples.wander', 0, 1, false);
        }
      }
    }
  }
  const c = o.cover as Record<string, unknown> | undefined;
  if (c !== undefined) {
    if (typeof c !== 'object' || !c) err.push('cover: an object');
    else {
      shares(c.grass, 'cover.grass', 1);
      num(c.density, 'cover.density', 0.05, 4, false);
      num(c.patchiness, 'cover.patchiness', 0, 1, false);
      num(c.scale, 'cover.scale', 0.5, 200, false);
      num(c.radius, 'cover.radius', 5, 200, false);
      num(c.amount, 'cover.amount', 0.02, 1, false);
      const rw = c.rows as Record<string, unknown> | undefined;
      if (rw !== undefined) { num(rw?.spacing, 'cover.rows.spacing', 0.05, 3); num(rw?.angle, 'cover.rows.angle', -360, 360); num(rw?.width, 'cover.rows.width', 0, 1, false); }
      num(c.from, 'cover.from', 0, 60, false);
      num(c.heads, 'cover.heads', 0, 1, false);
      num(c.topFade, 'cover.topFade', 0, 1, false);
    }
  }
  if (o.stood !== undefined) {
    if (!Array.isArray(o.stood) || o.stood.length > 12) err.push('stood: a list of up to 12 plants');
    else o.stood.forEach((s: Record<string, unknown>, i: number) => {
      const p = `stood[${i}]`;
      id(s?.id, `${p}.id`);
      num(s?.density, `${p}.density`, 0, 50);
      range(s?.size, `${p}.size`, 0.05, 5);
      num(s?.clump, `${p}.clump`, 0, 1, false);
      num(s?.reach, `${p}.reach`, 1, 200, false);
      if (s?.far !== undefined && s.far !== 'fleck' && s.far !== 'none') err.push(`${p}.far: fleck or none`);
      const ln = s?.line as Record<string, unknown> | undefined;
      if (ln !== undefined) {
        if (typeof ln !== 'object' || ln === null) err.push(`${p}.line: an object`);
        else {
          num(ln.width, `${p}.line.width`, 0, 20);
          num(ln.angle, `${p}.line.angle`, -360, 360, false);
          num(ln.offset, `${p}.line.offset`, -10000, 10000, false);
          if (ln.every !== undefined && ln.every !== 0) num(ln.every, `${p}.line.every`, 0.2, 1000);
          num(ln.lines, `${p}.line.lines`, 1, 4, false);
          num(ln.gap, `${p}.line.gap`, 0, 100, false);
          num(ln.wander, `${p}.line.wander`, 0, 50, false);
          num(ln.length, `${p}.line.length`, 1, 1000, false);
          num(ln.turn, `${p}.line.turn`, 0, 180, false);
        }
      }
      const w = s?.where as Record<string, unknown> | undefined;
      if (w !== undefined) {
        if (w.mask !== undefined) id(w.mask, `${p}.where.mask`);
        range(w.slope, `${p}.where.slope`, 0, 90);
        num(w.patches, `${p}.where.patches`, 0, 1, false);
        num(w.scale, `${p}.where.scale`, 0.2, 200, false);
      }
    });
  }
  if (o.trees !== undefined) {
    if (!Array.isArray(o.trees) || o.trees.length > 4) err.push('trees: a list of up to 4 { id, density }');
    else o.trees.forEach((t: Record<string, unknown>, i: number) => { id(t?.id, `trees[${i}].id`); num(t?.density, `trees[${i}].density`, 0, 2000); });
  }
  if (!err.length && utf8(JSON.stringify(g)).length > GROUND_BYTES) err.push(`over ${GROUND_BYTES} bytes`);
  return err;
}

/** Every plant id a ground names, by where it is used (the game loads these recipes; `trees` only if it stands them). */
export function groundPlants(g: GroundRecipe): { litter: string[]; grass: string[]; stood: string[]; trees: string[] } {
  return { litter: g.floor.litter.map((s) => s.id), grass: (g.cover?.grass ?? []).map((s) => s.id), stood: (g.stood ?? []).map((s) => s.id), trees: (g.trees ?? []).map((t) => t.id) };
}

/** T-980: the ids a ground names that `has` does not know, each once, in the recipe's order: the floor, the cover and
 * the stood plants (and the trees with `trees`). A ground draws without them: a missing litter leaves its share to the
 * soil, a missing grass or stood plant is left out. */
export function groundMissing(g: GroundRecipe, has: (id: string) => boolean, trees = false): string[] {
  const p = groundPlants(g), ids = [...p.litter, ...p.grass, ...p.stood, ...(trees ? p.trees : [])];
  return [...new Set(ids.filter((id) => !has(id)))];
}

// ---------------------------------------------------------------------------------------------------------------
// Patch noise: a square of value noise that repeats without a seam, equalised so its values are spread evenly over
// 0..1 (so a band of it covers just its width's share of the ground). Value noise on a lattice that wraps, summed
// over three octaves (Perlin, "An image synthesizer", SIGGRAPH 1985, with a value lattice in place of gradients),
// then each value replaced by its rank (histogram equalisation, as in Gonzalez and Woods, "Digital Image Processing").

/** A tiling patch noise of n × n values (row by row) with `cells` lattice cells across at its coarsest. */
export function tileNoise(seed: number, n = 128, cells = 4): Float32Array {
  const rnd = createRandom(seed, 'ground-noise');
  const octaves = [cells, cells * 2, cells * 4].map((c, o) => ({ c, w: 1 / (1 << o), v: Float32Array.from({ length: c * c }, () => rnd.float()) }));
  const raw = new Float32Array(n * n);
  const s = (t: number) => t * t * (3 - 2 * t);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    let a = 0;
    for (const { c, w, v } of octaves) {
      const x = (i / n) * c, z = (j / n) * c, x0 = Math.floor(x), z0 = Math.floor(z), fx = s(x - x0), fz = s(z - z0);
      const at = (p: number, q: number) => v[(q % c) * c + (p % c)];
      a += w * ((at(x0, z0) * (1 - fx) + at(x0 + 1, z0) * fx) * (1 - fz) + (at(x0, z0 + 1) * (1 - fx) + at(x0 + 1, z0 + 1) * fx) * fz);
    }
    raw[j * n + i] = a;
  }
  const order = Array.from(raw.keys()).sort((p, q) => raw[p] - raw[q] || p - q), out = new Float32Array(n * n);
  order.forEach((p, r) => { out[p] = (r + 0.5) / (n * n); });
  return out;
}

/** Reads a tiling noise (n × n over `period` metres) at a place, bilinear, wrapping. */
export function sampleNoise(noise: Float32Array, n: number, period: number, x: number, z: number): number {
  const u = ((x / period) % 1 + 1) % 1 * n - 0.5, v = ((z / period) % 1 + 1) % 1 * n - 0.5;
  const i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j, w = (p: number) => ((p % n) + n) % n;
  const at = (p: number, q: number) => noise[w(q) * n + w(p)];
  return (at(i, j) * (1 - fu) + at(i + 1, j) * fu) * (1 - fv) + (at(i, j + 1) * (1 - fu) + at(i + 1, j + 1) * fu) * fv;
}

// ---------------------------------------------------------------------------------------------------------------
// Shares in patches. Each of several things mixed (the floor's litters, the cover's grasses) owns a band of the
// patch noise's values, as wide as its share; at a place where the noise is v its weight is
//   w(v) = (1 - p) · share + p · (ramp(v - a) - ramp(v - b)),
// a partition of unity (the weights at any place sum to 1) whose mean over the ground is the share, for any
// patchiness p: 0 mixes them evenly everywhere, 1 gives each its own patches (with an edge `SHARE_RAMP` wide).

export const SHARE_RAMP = 0.06;

/** The cover's grasses as shares of the ground, with an empty share (id '') for the bare floor when `amount` is under 1. */
export function coverShares(cover: GroundCover): GroundShare[] {
  const amount = cover.amount ?? 1, total = cover.grass.reduce((s, x) => s + x.share, 0);
  return amount < 1 ? [...cover.grass, { id: '', share: (total * (1 - amount)) / amount }] : cover.grass;
}

/** Each share's band [a, b] of the noise, its share as a fraction, and the most its weight reaches. */
export function shareBands(shares: GroundShare[], patchiness: number): { a: number; b: number; share: number; most: number }[] {
  const total = shares.reduce((s, x) => s + x.share, 0) || 1;
  let a = 0;
  return shares.map((s, i) => {
    const share = s.share / total, b = i === shares.length - 1 ? 1 : a + share;
    const band = { a: i === 0 ? -1 : a, b: i === shares.length - 1 ? 2 : b, share, most: Math.min(1, (1 - patchiness) * share + patchiness) };
    a = b;
    return band;
  });
}

const ramp = (t: number) => Math.min(1, Math.max(0, 0.5 + t / SHARE_RAMP));
/** The weight of a band at noise value v (see above). */
export function shareWeight(band: { a: number; b: number; share: number }, patchiness: number, v: number): number {
  return (1 - patchiness) * band.share + patchiness * (ramp(v - band.a) - ramp(v - band.b));
}

// ---------------------------------------------------------------------------------------------------------------
// The floor's layout: where each litter piece lies in the baked square, and every piece that reaches over an edge laid
// again one span over on the far side, so the square repeats without a seam (the same idea as a wrapping texture: what
// leaves one side comes back on the other).
// T-1001: the pieces' places are a Poisson-disc set over the square taken as a torus (no two nearer than about the
// piece spacing, distances measured round the wrap, so the set itself tiles), thinned by a density mask at two scales
// so some ground is closed over and some left open; each place is then given to a litter by its share band times the
// intensity of a Thomas cluster process of that litter, so a minor litter (moss among needles, rosettes on soil)
// lies in clumps of a few pieces with open ground between, not one piece every so often at an even spacing. Before it
// (T-974 to T-992) the places were a jittered grid, whose even spacing read from 25 m as a wallpaper of dots.

/** `variant` (T-986): which of a litter's two grown forms the piece is (0 or 1; the second grown from another seed),
 * so the square is not one mat's outline stamped over and over. `tone` (T-1001): the piece's own shade, -1..1, the
 * same for a piece and its wrapped copies, which the bake turns into a small lightening or darkening of its colour. */
export interface FloorPiece { kind: 'litter' | 'grass' | 'stone'; index: number; x: number; z: number; yaw: number; scale: number; variant?: number; tone?: number;
  /** T-1014: a litter piece's rank, 0..1 from its own stream (shared with its wrapped copies): the floor's drifts
   * recolour the highest ranks first. */
  rank?: number }

/** Poisson-disc places over a square `span` across taken as a torus: no two (measured round the wrap) nearer than `r`,
 * found by Bridson's dart throwing ("Fast Poisson Disk Sampling in Arbitrary Dimensions", Robert Bridson, SIGGRAPH 2007
 * sketch): a background grid of cells at most r/√2 across holds at most one place each, every new place is tried up to
 * `k` times in the ring r..2r round an active one, and checked only against the grid cells near it (here wrapping). */
export function poissonTorus(rnd: Random, span: number, r: number, k = 30): Float64Array {
  const n = Math.max(1, Math.floor(span / (r / Math.SQRT2))), cell = span / n, grid = new Int32Array(n * n).fill(-1);
  const pts: number[] = [], active: number[] = [];
  const wrap = (v: number) => ((v % span) + span) % span, ci = (v: number) => Math.min(n - 1, Math.floor(v / cell));
  const near = (x: number, z: number) => {
    const i0 = ci(x), j0 = ci(z), reach = Math.ceil(r / cell);
    for (let dj = -reach; dj <= reach; dj++) for (let di = -reach; di <= reach; di++) {
      const q = grid[(((j0 + dj) % n) + n) % n * n + ((((i0 + di) % n) + n) % n)];
      if (q < 0) continue;
      let dx = Math.abs(pts[q * 2] - x), dz = Math.abs(pts[q * 2 + 1] - z);
      dx = Math.min(dx, span - dx); dz = Math.min(dz, span - dz);
      if (dx * dx + dz * dz < r * r) return true;
    }
    return false;
  };
  const add = (x: number, z: number) => { const q = pts.length / 2; pts.push(x, z); active.push(q); grid[ci(z) * n + ci(x)] = q; };
  add(rnd.float() * span, rnd.float() * span);
  while (active.length) {
    const a = rnd.int(0, active.length - 1), q = active[a];
    let found = false;
    for (let t = 0; t < k; t++) {
      const ang = rnd.float() * Math.PI * 2, d = r * Math.sqrt(1 + 3 * rnd.float());
      const x = wrap(pts[q * 2] + d * Math.cos(ang)), z = wrap(pts[q * 2 + 1] + d * Math.sin(ang));
      if (near(x, z)) continue;
      add(x, z); found = true; break;
    }
    if (!found) { active[a] = active[active.length - 1]; active.pop(); }
  }
  return Float64Array.from(pts);
}

/** The intensity of a Thomas cluster process on the torus (Thomas, "A generalization of Poisson's binomial limit for use
 * in ecology", Biometrika 1949): `parents` centres thrown uniformly, each spreading its children as a round Gaussian of
 * standard deviation `sigma`; the returned function is the expected density of children at a place over its mean, so
 * 1 on average, high in a clump and near 0 between clumps. */
export function thomasField(rnd: Random, span: number, parents: number, sigma: number): (x: number, z: number) => number {
  const c = Float64Array.from({ length: parents * 2 }, () => rnd.float() * span), k = 1 / (2 * sigma * sigma);
  const mean = (parents * 2 * Math.PI * sigma * sigma) / (span * span);
  return (x, z) => {
    let s = 0;
    for (let p = 0; p < parents; p++) {
      let dx = Math.abs(c[p * 2] - x), dz = Math.abs(c[p * 2 + 1] - z);
      dx = Math.min(dx, span - dx); dz = Math.min(dz, span - dz);
      const d2 = dx * dx + dz * dz;
      if (d2 < 9 / k) s += Math.exp(-d2 * k);
    }
    return s / mean;
  };
}

/** The pieces of the floor, with their wrapped copies. `radius(kind, index)` is a piece's reach in metres (a litter
 * mat's radius, a grass patch's). Stones are laid as single points, `scale` their width. */
export function floorLayout(g: GroundRecipe, radius: (kind: 'litter' | 'grass', index: number) => number): FloorPiece[] {
  const span = g.span, seed = g.seed ?? GROUND_DEFAULTS.seed, rnd = createRandom(seed, 'ground-floor');
  const out: FloorPiece[] = [];
  const noise = tileNoise(seed, 64, Math.max(1, Math.round(span / (g.floor.patch ?? span / 3))));
  // (the density mask at two scales, two and five cells across the square, weighted 0.65 and 0.35)
  const mask2 = tileNoise(seed + 5, 32, 2), mask5 = tileNoise(seed + 6, 64, 5);
  const clump = g.floor.clump ?? GROUND_DEFAULTS.floorClump;
  const lay = (kind: 'litter' | 'grass', shares: GroundShare[], keep: number, step: number) => {
    if (!shares.length || keep <= 0) return;
    const r = rnd.fork(`t1001-${kind}`), bands = shareBands(shares, 0.85);
    // (the places: Poisson-disc at 0.83 of the step, which holds about one place a step squared, as the grid did)
    const pts = poissonTorus(r.fork('places'), span, step * 0.83), count = pts.length / 2, total = shares.reduce((s, x) => s + x.share, 0) || 1;
    // (each litter's clumps: a clump of about six pieces, its spread the radius of a disc holding them at the places'
    // density, so a clump is a few pieces touching, and the clumps of a litter as many as its pieces over six)
    // (T-1014: above a clump of 0.6 the clumps hold more pieces, to about twenty at 1, so a minor litter lies in a few
    // large clumps with bare stretches between, not in many small ones evenly spread)
    const per = 6 + Math.max(0, clump - 0.6) * 35;
    const sigma = Math.sqrt((per * span * span) / (count * Math.PI)), cr = r.fork('clumps');
    const field = shares.map((s) => thomasField(cr, span, Math.max(1, Math.round(((s.share / total) * count) / per)), sigma));
    const w = new Float64Array(shares.length);
    for (let q = 0; q < count; q++) {
      const x = pts[q * 2], z = pts[q * 2 + 1], v = sampleNoise(noise, 64, span, x, z);
      // (litter only: the chance a place keeps a piece swings with the mask from none to all, so the floor has open
      // ground and closed ground, not one even spacing everywhere; T-992 had one scale and a narrower swing)
      const m = 0.65 * sampleNoise(mask2, 32, span, x, z) + 0.35 * sampleNoise(mask5, 64, span, x, z);
      const kept = kind === 'litter' ? keep * (1 + 2.4 * (m - 0.5)) : keep;
      const u = r.float(), yaw = r.float() * Math.PI * 2, size = r.float(), tone = r.range(-1, 1), variant = r.float() < 0.5 ? 0 : 1, pick0 = r.float();
      if (u >= kept) continue;
      let sum = 0;
      for (let k = 0; k < shares.length; k++) { w[k] = Math.max(0, shareWeight(bands[k], 0.85, v)) * (kind === 'litter' ? 1 - clump + clump * field[k](x, z) : 1); sum += w[k]; }
      let pick = pick0 * sum, k = 0;
      for (; k < shares.length - 1; k++) { pick -= w[k]; if (pick < 0) break; }
      // (sizes, litter: 0.4 + 2 u⁴ (u uniform), so two pieces in three are under 0.8 of the mat's own size, one in
      // seven over 1.5 and the largest 2.4: a few big mats with many small ones over and between them. Plant patches in
      // open land are many small and few large, near a power law (Kéfi and others, "Spatial vegetation patterns and
      // imminent desertification in Mediterranean arid ecosystems", Nature 2007); T-992 used 0.45 + 1.55 u³, to 2.
      // Grass pieces 0.7 to 1.3, as before.)
      const scale = kind === 'litter' ? 0.4 + 2 * size ** 4 : 0.7 + 0.6 * size;
      out.push({ kind, index: k, x, z, yaw, scale, variant, tone });
    }
  };
  // (litter: the places a little under a mat's radius apart, so the mats overlap to wall-to-wall; fewer kept as `bare`
  // rises)
  const r0 = Math.min(...g.floor.litter.map((_, i) => radius('litter', i)), span);
  lay('litter', g.floor.litter, 1 - 0.6 * (g.floor.bare ?? GROUND_DEFAULTS.bare), Math.max(span / 16, r0 * 0.8));
  const fc = g.floor.cover ?? GROUND_DEFAULTS.floorCover;
  if (fc > 0 && g.cover) {
    const rg = Math.min(...g.cover.grass.map((_, i) => radius('grass', i)), span);
    lay('grass', g.cover.grass, fc, Math.max(span / 32, rg * 0.6));
  }
  const st = g.floor.stones;
  if (st && st.share > 0) {
    // (T-1001: stones in clumps as well, a Thomas process: about a dozen to a clump spread over 0.3 m (or two stones
    // wide), and a quarter of them thrown alone, so stones lie in little screes with single ones between)
    const sr = rnd.fork('stones'), mean = (st.size[0] + st.size[1]) / 2, n = Math.min(20000, Math.round((st.share * span * span) / (mean * mean * 0.6)));
    const sigma = Math.max(0.3, 2 * mean), parents = Math.max(1, Math.round((n * 0.75) / 12));
    const pc = Float64Array.from({ length: parents * 2 }, () => sr.float() * span);
    for (let i = 0; i < n; i++) {
      const alone = sr.float() < 0.25, p = sr.int(0, parents - 1), a = sr.float() * Math.PI * 2, d = sigma * Math.sqrt(-2 * Math.log(1 - sr.float() * 0.999));
      const x = alone ? sr.float() * span : (((pc[p * 2] + d * Math.cos(a)) % span) + span) % span, z = alone ? sr.float() * span : (((pc[p * 2 + 1] + d * Math.sin(a)) % span) + span) % span;
      out.push({ kind: 'stone', index: sr.int(0, st.colours.length - 1), x, z, yaw: sr.float() * Math.PI * 2, scale: sr.range(st.size[0], st.size[1]), tone: sr.range(-1, 1) });
    }
  }
  // (T-1014: each litter piece's rank, from a stream of its own so the layout above is unchanged by it)
  const rr = rnd.fork('t1014-rank');
  for (const p of out) if (p.kind === 'litter') p.rank = rr.float();
  // (the wrapped copies: each piece again one span over wherever its reach crosses an edge, corners included)
  const wrapped: FloorPiece[] = [];
  for (const p of out) {
    const r = (p.kind === 'stone' ? p.scale : radius(p.kind, p.index) * p.scale) * 1.05;
    for (const dx of [-span, 0, span]) for (const dz of [-span, 0, span]) {
      const x = p.x + dx, z = p.z + dz;
      if (x + r < 0 || x - r > span || z + r < 0 || z - r > span) continue;
      wrapped.push({ ...p, x, z });
    }
  }
  return wrapped;
}

// ---------------------------------------------------------------------------------------------------------------
// T-975: the floor's paint and relief, worked out pixel by pixel over the baked square (S × S pixels, row j at
// z = (j + 0.5) · span / S, the first column at x = 0), every noise one that wraps at the span, so they tile as the
// square does. Pure: the bake (three/ground-bake.ts) lays them over what it drew.

const rgbOf = (c: string): [number, number, number] => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
const smooth01 = (t: number) => { const x = Math.min(1, Math.max(0, t)); return x * x * (3 - 2 * x); };

/** The pictures the paint is laid on: colour RGBA sRGB bytes, height and roughness a pixel; `litter` 1 where a litter
 * piece or grass lies (an `under` paint keeps off it). */
export interface FloorPixels { colour: Uint8Array; height: Float32Array; rough: Float32Array; litter?: Uint8Array }

/** Lays the recipe's paints over the floor's pixels, in order, and returns the share of the square they cover.
 * A patch is a band of patch noise (as the shares above) whose edge is ragged by a finer noise added to it, about a
 * sixth of the patch across (the same idea as Perlin's turbulence, "An image synthesizer", 1985, applied to a
 * threshold), and the threshold set at the noise's own quantile so the patches cover the share asked for; within it
 * the colours are mixed grain by grain by a third noise. Dots are laid one to a cell of a jittered grid (Cook,
 * "Stochastic sampling in computer graphics", ACM TOG 1986), each kept with the patch weight at its middle. */
export function paintFloor(g: GroundRecipe, S: number, px: FloorPixels): number {
  const span = g.span, seed = g.seed ?? GROUND_DEFAULTS.seed, size = span / S, paints = g.floor.paint ?? [];
  const covered = new Float32Array(S * S);
  paints.forEach((q, k) => {
    if (q.share <= 0) return;
    const sc = q.scale ?? span / 3, cells = Math.max(1, Math.round(span / sc));
    const patch = tileNoise(cellSeed(seed, 501, k), 128, cells), edge = tileNoise(cellSeed(seed, 502, k), 128, Math.min(24, cells * 6));
    const gcells = Math.min(64, Math.max(4, Math.round(span / 0.04))), grain = tileNoise(cellSeed(seed, 503, k), 256, gcells);
    const value = (x: number, z: number) => 0.82 * sampleNoise(patch, 128, span, x, z) + 0.18 * sampleNoise(edge, 128, span, x, z);
    // (the threshold: the value below which 1 - share of the square lies, from a 64 × 64 sample)
    const sample: number[] = [];
    for (let j = 0; j < 64; j++) for (let i = 0; i < 64; i++) sample.push(value(((i + 0.5) * span) / 64, ((j + 0.5) * span) / 64));
    sample.sort((a, b) => a - b);
    // (T-978: `soft` widens the edge, 0 a crisp one as before, 1 a wide blur of a quarter of the noise's range)
    const t = q.share >= 1 ? -1 : sample[Math.min(4095, Math.floor((1 - q.share) * 4096))], soft = 0.02 + 0.23 * (q.soft ?? 0);
    const weight = (x: number, z: number) => (q.share >= 1 ? 1 : smooth01((value(x, z) - t) / soft + 0.5));
    const cols = q.colours.map(rgbOf), rough = q.rough ?? 0.9, h = q.height ?? 0;
    // (a patch keeps some of the grain of what it lies on: its colour scaled by how much lighter or darker the pixel
    // under it is than the floor's soil, so a patch of damp sand or moss is not a flat cut-out)
    const soil = rgbOf(g.floor.soil), soilLum = Math.max(8, 0.3 * soil[0] + 0.59 * soil[1] + 0.11 * soil[2]);
    const lay = (p: number, w: number, c: [number, number, number], lift: number) => {
      if (q.under && px.litter?.[p]) return;
      if (w <= 0) return;
      const lum = 0.3 * px.colour[p * 4] + 0.59 * px.colour[p * 4 + 1] + 0.11 * px.colour[p * 4 + 2], k = 1 + 0.5 * (Math.min(1.4, Math.max(0.6, lum / soilLum)) - 1);
      for (let ch = 0; ch < 3; ch++) px.colour[p * 4 + ch] = Math.round(Math.min(255, px.colour[p * 4 + ch] * (1 - w) + c[ch] * k * w));
      px.height[p] += w * lift; px.rough[p] = px.rough[p] * (1 - w) + rough * w; covered[p] = Math.max(covered[p], w);
    };
    if (q.dot) {
      const n = Math.max(1, Math.round(span / (q.dot * 3))), c = span / n, rnd = createRandom(cellSeed(seed, 504, k), 'ground-paint');
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const x = (i + rnd.float()) * c, z = (j + rnd.float()) * c, r = (q.dot / 2) * rnd.range(0.7, 1.3), keep = rnd.float(), pick = rnd.int(0, cols.length - 1), shade = rnd.range(0.85, 1.12);
        if (keep >= weight(x, z)) continue;
        const col = cols[pick].map((v) => Math.min(255, v * shade)) as [number, number, number], rp = Math.ceil(r / size) + 1, ci = Math.floor(x / size), cj = Math.floor(z / size);
        for (let dj = -rp; dj <= rp; dj++) for (let di = -rp; di <= rp; di++) {
          const pi = ci + di, pj = cj + dj, d = Math.hypot((pi + 0.5) * size - x, (pj + 0.5) * size - z), a = Math.min(1, Math.max(0, (r - d) / size + 0.5));
          if (a <= 0) continue;
          lay((((pj % S) + S) % S) * S + (((pi % S) + S) % S), a, col, h * Math.sqrt(Math.max(0, 1 - (d / r) ** 2)));
        }
      }
      return;
    }
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
      const x = (i + 0.5) * size, z = (j + 0.5) * size, w = weight(x, z);
      if (w <= 0) continue;
      const gr = sampleNoise(grain, 256, span, x, z), e = sampleNoise(edge, 128, span, x, z), at = gr * (cols.length - 1), a = Math.floor(at), f = at - a, b = Math.min(cols.length - 1, a + 1);
      const shade = 0.92 + 0.16 * e, col = [0, 1, 2].map((ch) => Math.min(255, (cols[a][ch] * (1 - f) + cols[b][ch] * f) * shade)) as [number, number, number];
      // (raised most in the patch's middle, where the weight is full and the edge noise high: a cushion, a drift)
      lay(j * S + i, w, col, h * w * (0.55 + 0.9 * (e - 0.5) + 0.45 * gr));
    }
  });
  let sum = 0;
  for (let p = 0; p < S * S; p++) sum += covered[p];
  return sum / (S * S);
}

/** The bare ground's relief, metres a pixel (S × S, as paintFloor's). Lumps: the tiling noise about `bumpScale`
 * across, centred, times `bumps`. Ripples: aeolian impact ripples, their crests across the wind, `length` apart with a
 * long gentle stoss slope and a short steep lee (about 3 to 1, Sharp, "Wind ripples", J. Geology 71, 1963; the
 * wavelength and a ripple index, length over height, of 15 to 20, Bagnold, "The Physics of Blown Sand and Desert
 * Dunes", 1941), the crest lines bent and broken (where two meet, a defect) by a coarse noise added to their phase and
 * their height. The wave's count across the square is a whole number each way, so it tiles. */
export function floorRelief(g: GroundRecipe, S: number): Float32Array | null {
  const r = g.floor.relief;
  if (!r || (!r.bumps && !r.ripples)) return null;
  const span = g.span, seed = g.seed ?? GROUND_DEFAULTS.seed, size = span / S, out = new Float32Array(S * S);
  if (r.bumps) {
    const cells = Math.min(96, Math.max(1, Math.round(span / (r.bumpScale ?? 0.05)))), n = Math.min(512, Math.max(64, cells * 4)), noise = tileNoise(cellSeed(seed, 601, 0), n, cells);
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) out[j * S + i] += r.bumps * (sampleNoise(noise, n, span, (i + 0.5) * size, (j + 0.5) * size) - 0.5) * 2;
  }
  const w = r.ripples;
  if (w && w.height > 0) {
    const ang = ((w.angle ?? 0) * Math.PI) / 180, per = span / w.length;
    let a = Math.round(per * Math.cos(ang)), b = Math.round(per * Math.sin(ang));
    if (!a && !b) a = 1;
    const wcells = Math.max(1, Math.round(span / (w.length * 6))), bend = tileNoise(cellSeed(seed, 602, 0), 128, wcells), amp = tileNoise(cellSeed(seed, 603, 0), 128, Math.max(1, Math.round(wcells / 2)));
    const wander = w.wander ?? 0.5;
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
      const x = (i + 0.5) * size, z = (j + 0.5) * size, u = x / span, v = z / span;
      const phase = a * u + b * v + wander * 2.2 * (sampleNoise(bend, 128, span, x, z) - 0.5), t = phase - Math.floor(phase);
      const prof = t < 0.75 ? smooth01(t / 0.75) : smooth01((1 - t) / 0.25);
      out[j * S + i] += w.height * (0.45 + 1.1 * sampleNoise(amp, 128, span, x, z)) * prof;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// The stood plants: laid cell by cell over the whole land with core's scatter (Bridson's Poisson disc, see world.ts),
// each cell seeded by a hash of its coordinates, so a plant's place depends only on the cell it is in: the camera can
// walk anywhere and the same plants stand in the same places, and only cells near the eye are ever laid out.

/** The side of a placement cell, metres. */
export const STAND_CELL = 8;

/** A cell's seed: the ground's seed and the cell's coordinates hashed (FNV-1a over the three words, then mixed). */
export function cellSeed(seed: number, cx: number, cz: number): number {
  let h = 0x811c9dc5;
  for (const w of [seed >>> 0, cx | 0, cz | 0]) for (let b = 0; b < 4; b++) { h ^= (w >>> (b * 8)) & 255; h = Math.imul(h, 0x01000193); }
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12;
  return h >>> 0;
}

/** How far from the eye a stood plant of this height is drawn by default, metres (a plant 0.3 m tall to 25 m). */
export const standReach = (height: number) => Math.min(60, Math.max(8, 80 * height));

/** What the game gives for the land: its height, optionally its masks by name. */
export interface GroundLand {
  height?: (x: number, z: number) => number;
  masks?: Record<string, (x: number, z: number) => number>;
}

export interface StandCell { count: number; positions: Float32Array; yaw: Float32Array; scale: Float32Array; seed: Uint32Array }

/** The stood plants of one cell, one result a stood plant of the recipe (in its order). Deterministic: the same ground,
 * cell and land give the same bytes. `density` scales every plant's density (the cover's quality). */
export function standCell(g: GroundRecipe, cx: number, cz: number, land: GroundLand = {}, density = 1, cell = STAND_CELL): StandCell[] {
  const stood = g.stood ?? [], seed = g.seed ?? GROUND_DEFAULTS.seed;
  if (!stood.length) return [];
  const x0 = cx * cell, z0 = cz * cell;
  const species: ScatterSpecies[] = stood.map((s, i) => {
    const clump = s.clump ?? (s.line ? 0 : GROUND_DEFAULTS.clump), w = s.where ?? {}, patches = w.patches ?? 1;
    // (clumps: a fine noise raised to a power, so the plants gather where it is high; patches: a coarse noise over
    // a threshold. Both noises are of the world, sampled by place, so clumps run on across cells.)
    const fine = tileNoise(cellSeed(seed, i, 101), 32, 8), coarse = tileNoise(cellSeed(seed, i, 202), 32, 4);
    const fs = 2.5 + 3 * (1 - clump), cs = w.scale ?? 12, given = w.mask ? land.masks?.[w.mask] : undefined;
    const mask = (x: number, z: number) => {
      let m = 1;
      if (clump > 0) { const f = sampleNoise(fine, 32, fs * 8, x, z); m *= Math.pow(f, 1 + 6 * clump) * (1 + 6 * clump); }
      if (patches < 1) { const c = sampleNoise(coarse, 32, cs * 4, x, z); m *= Math.min(1, Math.max(0, (c - (1 - patches)) / 0.08 + 0.5)); }
      if (given) m *= given(x, z);
      return Math.min(1, m);
    };
    const d = s.density * density;
    return { density: d, spacing: Math.min(1, 0.6 / Math.sqrt(Math.max(1e-3, d * (1 + 6 * clump)))), mask, slope: w.slope, scale: s.size ?? GROUND_DEFAULTS.stoodSize };
  });
  const height = land.height ?? (() => 0);
  // (line plants are laid by lineCell, not scattered: the scatter is given them at no density, which draws the same
  // random numbers as before for every other plant, so no other plant moves)
  const lined = stood.map((s) => !!s.line);
  const out = scatter({ area: [x0, z0, x0 + cell, z0 + cell], height, species: species.map((sp, i) => (lined[i] ? { ...sp, density: 0, spacing: 1 } : sp)), seed: cellSeed(seed, cx, cz), tries: 12 });
  stood.forEach((s, i) => { if (s.line) out[i] = lineCell(s, i, seed, x0, z0, cell, height, species[i].mask as (x: number, z: number) => number, density); });
  return out;
}

/** T-991: a line's side-to-side offset at `u` metres along it: two sines of seeded phases, the second at 0.37 of the
 * wavelength and a third of the height, so the line wanders without visibly repeating over a field. */
export function lineWander(line: GroundLine, key: number, u: number): number {
  const w = line.wander ?? 0;
  if (!w) return 0;
  const L = line.length ?? 20, p1 = ((key % 997) / 997) * 6.2832, p2 = (((key >>> 10) % 991) / 991) * 6.2832;
  return w * (0.75 * Math.sin((6.2832 * u) / L + p1) + 0.25 * Math.sin((6.2832 * u) / (0.37 * L) + p2));
}

/** T-991: where one cell's plants of a line plant stand. Each line is walked in steps of 1 / density along it, the steps
 * counted from the world's origin so a plant's place depends only on its line and step (each step seeded by a hash of
 * them, its own stream): the same plants stand in the same places whichever cell lays them, and a step lands in exactly
 * one cell. A step is moved along by up to half a step and across within the width, kept with the chance the plant's
 * mask gives (its `where` and clumps), and turned along the line's direction there. */
export function lineCell(s: GroundStood, index: number, seed: number, x0: number, z0: number, cell: number, height: (x: number, z: number) => number, mask: (x: number, z: number) => number, density = 1): StandCell {
  const ln = s.line!, a = ((ln.angle ?? 0) * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
  const per = Math.max(1e-6, s.density * density), step = 1 / per, width = ln.width, turn = ((ln.turn ?? 15) * Math.PI) / 180;
  const lines = Math.round(ln.lines ?? 1), gap = ln.gap ?? 1, every = ln.every ?? 0, wmax = Math.abs(ln.wander ?? 0) + width / 2 + gap * (lines - 1);
  const size = s.size ?? GROUND_DEFAULTS.stoodSize;
  // (the cell's corners in the line's frame: u along, v across)
  const cu = [0, 1, 0, 1].map((i, k) => (x0 + i * cell) * ca + (z0 + (k >> 1) * cell) * sa), cv = [0, 1, 0, 1].map((i, k) => -(x0 + i * cell) * sa + (z0 + (k >> 1) * cell) * ca);
  const u0 = Math.min(...cu), u1 = Math.max(...cu), v0 = Math.min(...cv), v1 = Math.max(...cv), off = ln.offset ?? 0;
  const sets = every > 0 ? [Math.floor((v0 - wmax - off) / every), Math.ceil((v1 + wmax - off) / every)] : [0, 0];
  const P: number[] = [], Y: number[] = [], S: number[] = [], D: number[] = [];
  const raw = s.clump || s.where ? mask : null;
  for (let k = sets[0]; k <= sets[1]; k++) for (let j = 0; j < lines; j++) {
    const base = off + k * every + j * gap, key = cellSeed(seed + 7 * index, k, 1000 + j);
    if (base + wmax < v0 || base - wmax > v1) continue;
    for (let n = Math.floor(u0 / step) - 1; n <= Math.ceil(u1 / step) + 1; n++) {
      const r = createRandom(cellSeed(key, n, 77), 'ground-line');
      const u = (n + 0.5 + (r.float() - 0.5)) * step, v = base + lineWander(ln, key, u) + (r.float() - 0.5) * width;
      const x = u * ca - v * sa, z = u * sa + v * ca;
      const keep = r.float(), flip = r.float() < 0.5 ? Math.PI : 0, tw = (r.float() * 2 - 1) * turn, sc = size[0] + (size[1] - size[0]) * r.float(), sd = r.next();
      if (x < x0 || x >= x0 + cell || z < z0 || z >= z0 + cell) continue;
      if (raw && keep >= Math.min(1, raw(x, z))) continue;
      // (the line's direction here, from its wander's slope, as a turn about y: three.js's yaw turns +x toward -z)
      const e = 0.05, dv = (lineWander(ln, key, u + e) - lineWander(ln, key, u - e)) / (2 * e), dir = a + Math.atan(dv);
      P.push(x, height(x, z), z); Y.push(-dir + flip + tw); S.push(sc); D.push(sd);
    }
  }
  return { count: S.length, positions: new Float32Array(P), yaw: new Float32Array(Y), scale: new Float32Array(S), seed: new Uint32Array(D) };
}

/** T-991: a stood plant's plants a square metre over the land within `reach` of the eye, for sizing its buffers: its
 * density, or for a line plant its plants a metre times the length of line in that disc over the disc's area. */
export function stoodAreaDensity(s: GroundStood, reach: number): number {
  if (!s.line) return s.density;
  const ln = s.line, lines = Math.round(ln.lines ?? 1), every = ln.every ?? 0;
  const perArea = every > 0 ? lines / every : (lines * 2 * reach) / (Math.PI * reach * reach);
  return s.density * Math.max(perArea, (lines * 2 * reach) / (Math.PI * reach * reach)) * 1.15;
}

// ---------------------------------------------------------------------------------------------------------------
// The baked ground's JSON file and its pictures' names, as Crag writes them (Crag docs/EXPORT.md, "Stone ground"):
// `<id>_ground_colour.png`, `_normal.png`, `_orm.png`, `_height.png` and `<id>_ground.json` with `size` (pixels),
// `span` (metres the square covers) and `heightRange` (metres the height picture's red 0..255 spans). Crag's own extra
// keys (`pitch`, `stones`, `cover`) are kept with our meaning or 0, so a reader of Crag's file reads ours.

export const GROUND_READING = 'Tile over any area with texture coordinates of the place in metres over span. colour is sRGB; normal has x right, y down the rows, z up; orm has occlusion in red and roughness in green; height is red, 0 to heightRange metres.';

export function groundFiles(id: string) {
  return { colour: `${id}_ground_colour.png`, normal: `${id}_ground_normal.png`, orm: `${id}_ground_orm.png`, height: `${id}_ground_height.png`, json: `${id}_ground.json` };
}

/** The `<id>_ground.json` beside the four pictures. `cover` is the share of the square under litter or grass;
 * `meanColour` (ours) the picture's mean colour, sRGB, which a game may paint a far terrain with. */
export function groundAbout(g: GroundRecipe, baked: { size: number; heightRange: number; cover: number; meanColour: [number, number, number] }) {
  const f = groundFiles(g.id);
  return {
    generator: 'foliage', kind: 'ground', id: g.id, size: baked.size, span: +g.span.toFixed(4), heightRange: +baked.heightRange.toFixed(4), pitch: 0,
    stones: 0, cover: +baked.cover.toFixed(3), meanColour: baked.meanColour.map((c) => +c.toFixed(4)),
    options: { floor: g.floor, seed: g.seed ?? GROUND_DEFAULTS.seed }, maps: { colour: f.colour, normal: f.normal, orm: f.orm, height: f.height }, reading: GROUND_READING,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// A stored .zip (no compression): local headers, the files, a central directory and its end record, as the format's
// own note sets out (PKWARE, "APPNOTE.TXT - .ZIP File Format Specification", version 6.3.x). CRC-32 by its table.

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC[(c ^ data[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** The files as one stored .zip's bytes. Times are left at the format's zero (1980-01-01), so the bytes depend only on
 * the files. */
export function zipStore(files: { name: string; data: Uint8Array }[]): Uint8Array {
  const parts: Uint8Array[] = [], central: Uint8Array[] = [];
  let at = 0;
  for (const f of files) {
    const name = utf8(f.name), crc = crc32(f.data), n = f.data.length;
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(8, 0, true); h.setUint16(12, 0x21, true);
    h.setUint32(14, crc, true); h.setUint32(18, n, true); h.setUint32(22, n, true); h.setUint16(26, name.length, true);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(14, 0x21, true);
    c.setUint32(16, crc, true); c.setUint32(20, n, true); c.setUint32(24, n, true); c.setUint16(28, name.length, true); c.setUint32(42, at, true);
    parts.push(new Uint8Array(h.buffer), name, f.data);
    central.push(new Uint8Array(c.buffer), name);
    at += 30 + name.length + n;
  }
  const cs = central.reduce((s, p) => s + p.length, 0), end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, cs, true); end.setUint32(16, at, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)], out = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of all) { out.set(p, o); o += p.length; }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Measures of a baked picture (RGBA bytes, size × size, row by row).

/** How much a picture changes across its wrap-around seam against how much it changes between any two neighbouring
 * rows or columns inside it: the mean absolute step across the seam (last column to first, last row to first) over
 * the mean step inside. About 1 for a picture that repeats without a seam; a seam shows as well above 1. */
export function seamRatio(rgba: Uint8Array, size: number): number {
  const at = (i: number, j: number, c: number) => rgba[(j * size + i) * 4 + c];
  let seam = 0, inside = 0, ns = 0, ni = 0;
  for (let j = 0; j < size; j++) for (let c = 0; c < 3; c++) {
    seam += Math.abs(at(size - 1, j, c) - at(0, j, c)) + Math.abs(at(j, size - 1, c) - at(j, 0, c)); ns += 2;
    for (let i = 0; i < size - 1; i += 7) { inside += Math.abs(at(i + 1, j, c) - at(i, j, c)) + Math.abs(at(j, i + 1, c) - at(j, i, c)); ni += 2; }
  }
  return seam / ns / Math.max(1e-6, inside / ni);
}

/** The mean colour of a picture, sRGB 0..1, and the same in linear light. */
export function meanColour(rgba: Uint8Array): { srgb: [number, number, number]; linear: [number, number, number] } {
  const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const s = [0, 0, 0], l = [0, 0, 0], n = rgba.length / 4;
  for (let p = 0; p < rgba.length; p += 4) for (let c = 0; c < 3; c++) { s[c] += rgba[p + c]; l[c] += lin(rgba[p + c] / 255); }
  return { srgb: [s[0] / n / 255, s[1] / n / 255, s[2] / n / 255], linear: [l[0] / n, l[1] / n, l[2] / n] };
}
