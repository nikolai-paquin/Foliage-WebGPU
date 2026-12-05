import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createScene } from '../src/scene';
import { fillBiome, validateBiome, type Biome, type PlantCost } from '../src/biome';
import { shoreOf } from '../src/shore';
// (biomes name add-on kinds and ponds)
import '../src/extras';

// The biome packs in biomes/ against the plants in plants/, and fillBiome: valid, deterministic, scaled by area,
// inside the gate's scene budgets (30 draw calls, 300,000 triangles), the season passed through.
const ROOT = join(__dirname, '../../..');
const plants = new Map<string, unknown>();
for (const kind of readdirSync(join(ROOT, 'plants'))) for (const id of readdirSync(join(ROOT, 'plants', kind))) {
  const f = join(ROOT, 'plants', kind, id, 'recipe.json');
  if (existsSync(f)) plants.set(id, JSON.parse(readFileSync(f, 'utf8')));
}
const resolve = (id: string) => plants.get(id);
const files = readdirSync(join(ROOT, 'biomes')).filter((f) => f.endsWith('.json')).sort();
const biomes = files.map((f) => ({ f, text: readFileSync(join(ROOT, 'biomes', f), 'utf8') }));
const parse = (t: string) => JSON.parse(t) as Biome;

// (the browser draws a soil disc the Node build leaves out: one draw call and 48 triangles, added back here)
const SOIL = { calls: 1, triangles: 48 };

describe('biome packs', () => {
  it('has the twelve first packs', () => {
    expect(files.map((f) => f.replace('.json', ''))).toEqual(expect.arrayContaining(['temperate-forest', 'boreal-forest', 'meadow', 'wetland', 'desert', 'savanna', 'tropical', 'mediterranean', 'alpine', 'heath', 'woodland-floor', 'coast-dunes']));
  });
  for (const { f, text } of biomes) {
    it(`${f}: valid, small, and every plant it names is in plants/`, () => {
      const b = parse(text);
      expect(validateBiome(b, (id) => plants.has(id))).toEqual([]);
      expect(b.id).toBe(f.replace('.json', ''));
      expect(text.length).toBeLessThanOrEqual(4096);
    });
  }
  it('has the seven later packs, none of them naming a plant that was removed', () => {
    expect(files.map((f) => f.replace('.json', ''))).toEqual(expect.arrayContaining(['tundra', 'farmland', 'swamp', 'burnt-forest', 'seabed', 'coral-reef', 'fantasy-grove']));
    // (sea-lettuce was removed in the T-891 to T-914 review and rebuilt as an aquatic weed, `variant: lettuce`, in T-977
    // and T-979: it is a plant again, so a pack may name it; T-984)
    for (const { text } of biomes) for (const gone of ['burnt-pine', 'crowberry']) expect(text).not.toContain(`"${gone}"`);
  });
  it('keeps fantasy plants out of the realistic packs, and the wall-bound vines out of every pack', () => {
    const fancy = ['mushroom-tree', 'giant-toadstool', 'giant-bolete', 'glow-cap', 'lantern-fungus', 'ghost-fungus'];
    for (const { f, text } of biomes) {
      if (f !== 'fantasy-grove.json') for (const p of fancy) expect(text).not.toContain(`"${p}"`);
      for (const p of ['ivy-wall', 'creeper-wall', 'ivy-curtain', 'wisteria-curtain', 'hanging-moss-curtain', 'liana-curtain']) expect(text).not.toContain(`"${p}"`);
    }
  });
  it('reports what is wrong with a pack', () => {
    const bad = { id: 'Bad Id', name: '', kind: 'scene', layers: { canopy: { plants: [{ plant: 'no-such-tree', density: -1 }] }, roof: { plants: [] } } };
    const p = validateBiome(bad, (id) => plants.has(id));
    for (const w of ['id:', 'name:', 'kind:', 'layers.roof', 'no plant "no-such-tree"', '.density']) expect(p.some((s) => s.includes(w))).toBe(true);
    expect(validateBiome({ ...parse(biomes[0].text), layers: { ground: { plants: [{ plant: 'reeds', inWater: true }] } } }).some((s) => s.includes('no water'))).toBe(true);
  });
});

describe('fillBiome', () => {
  const forest = parse(readFileSync(join(ROOT, 'biomes/temperate-forest.json'), 'utf8'));
  it('is deterministic: the same biome and options give the same recipe, byte for byte', () => {
    const a = JSON.stringify(fillBiome(forest, { radius: 12, seed: 7, resolve }));
    expect(JSON.stringify(fillBiome(forest, { radius: 12, seed: 7, resolve }))).toBe(a);
    expect(JSON.stringify(fillBiome(forest, { radius: 12, seed: 8, resolve }))).not.toBe(a);
  });
  it('names only plants that exist, and says what it chose', () => {
    for (const { text } of biomes) {
      const s = fillBiome(parse(text), { radius: 12, seed: 3, resolve });
      expect(s.items.length).toBeGreaterThan(0);
      // (an item with structure fields of its own names its plant inline, `from` its id)
      const id = (i: { plant: unknown }) => (typeof i.plant === 'string' ? i.plant : (i.plant as { from: string }).from);
      for (const it of s.items) expect(plants.has(id(it))).toBe(true);
      if (s.ground && typeof s.ground.plant === 'string') expect(plants.has(s.ground.plant)).toBe(true);
      // (a row crop is one item a plant: the items of one plant together are its choice, in the same order)
      const per = new Map<string, number>();
      for (const i of s.items) per.set(id(i), (per.get(id(i)) ?? 0) + i.count);
      expect(s.fill.chosen.filter((c) => c.count > 0 || per.has(c.plant)).map((c) => c.plant)).toEqual([...per.keys()]);
      expect(s.fill.chosen.every((c) => (per.get(c.plant) ?? 0) === c.count)).toBe(true);
    }
  });
  it('scales the counts with the area', () => {
    // (unbounded, so the budget does not thin them: four times the area, about four times the plants)
    const budget = { calls: 1000, triangles: 1e9 };
    for (const { text } of biomes) {
      const b = parse(text);
      const n = (radius: number) => fillBiome(b, { radius, seed: 5, resolve, budget }).items.reduce((s, i) => s + i.count, 0);
      const small = n(6), big = n(12);
      expect(big / small).toBeGreaterThan(3);
      expect(big / small).toBeLessThan(5.5);
    }
    // (and with the density option, which thins the plants and leaves the floor whole)
    const plantsIn = (x: ReturnType<typeof fillBiome>) => x.items.filter((i) => i.plant !== forest.floor?.plant).reduce((s, i) => s + i.count, 0);
    const half = plantsIn(fillBiome(forest, { radius: 12, seed: 5, resolve, budget, density: 0.5 }));
    const full = plantsIn(fillBiome(forest, { radius: 12, seed: 5, resolve, budget }));
    expect(half / full).toBeGreaterThan(0.35);
    expect(half / full).toBeLessThan(0.65);
  });
  // The budget, measured: each fill built by createScene (every chosen plant grown), its figures read off the scene.
  for (const { f, text } of biomes) {
    it(`${f}: inside 30 draw calls and 300,000 triangles at radius 6, 12 and 25 m, as built`, () => {
      const b = parse(text);
      for (const radius of [6, 12, 25]) {
        const s = fillBiome(b, { radius, seed: 11, resolve });
        const sc = createScene(s, { resolve, textures: false });
        const calls = sc.stats.calls + SOIL.calls, tris = sc.stats.triangles + SOIL.triangles;
        expect(calls).toBeLessThanOrEqual(30);
        expect(tris).toBeLessThanOrEqual(300000);
        // (the fill's own figures are what the scene draws, or a little more where the layout found no room)
        expect(s.fill.calls).toBeGreaterThanOrEqual(calls);
        expect(s.fill.calls).toBeLessThanOrEqual(30);
        expect(s.fill.triangles).toBeGreaterThanOrEqual(tris);
        expect(s.fill.triangles).toBeLessThanOrEqual(300000);
        // (a pinned detail is a floor: over budget the fill thins the plant, never draws it coarser than that)
        for (const it of s.items) {
          const p = Object.values(b.layers).flatMap((L) => L!.plants).find((q) => q.plant === it.plant);
          const min = p?.minDetail ?? p?.detail;
          if (min !== undefined) expect(it.detail, `${it.plant} at ${radius} m`).toBeGreaterThanOrEqual(min);
        }
        sc.dispose();
      }
    });
  }
  it('passes the season through, and measures the plants in it', () => {
    const seen: (number | undefined)[] = [];
    const cost = (_p: string, _d: number, season: number | undefined): PlantCost => { seen.push(season); return { calls: 2, triangles: 1000 }; };
    const s = fillBiome(forest, { radius: 12, seed: 7, resolve, season: 0.6, cost });
    expect(s.season).toBe(0.6);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((x) => x === 0.6)).toBe(true);
    expect(fillBiome({ ...forest, season: 0.9 }, { radius: 12, seed: 7, resolve, cost }).season).toBe(0.9);
    expect(fillBiome(forest, { radius: 12, seed: 7, resolve, cost }).season).toBeUndefined();
    // (winter's bare trees cost fewer triangles than summer's, so the fill measures them as such)
    const summer = fillBiome(forest, { radius: 12, seed: 7, resolve }), winter = fillBiome(forest, { radius: 12, seed: 7, resolve, season: 1 });
    const canopy = (x: typeof summer) => x.fill.chosen.filter((c) => c.layer === 'canopy').reduce((t, c) => t + c.triangles, 0);
    expect(canopy(winter)).toBeLessThan(canopy(summer));
  });
  it('keeps to a smaller budget it is given, and leaves out what does not fit', () => {
    const s = fillBiome(forest, { radius: 12, seed: 7, resolve, budget: { calls: 10, triangles: 60000 } });
    expect(s.fill.calls).toBeLessThanOrEqual(10);
    expect(s.fill.triangles).toBeLessThanOrEqual(60000);
    expect(s.fill.left.length).toBeGreaterThan(0);
  });
  it('lays a floor of mat patches that covers the disc, never thinned, inside the edge, larger patches on a larger disc', () => {
    const meadow = parse(readFileSync(join(ROOT, 'biomes/meadow.json'), 'utf8'));
    for (const radius of [6, 12, 25]) {
      const s = fillBiome(meadow, { radius, seed: 2, resolve });
      const f = s.items.find((i) => i.plant === meadow.floor!.plant)!;
      const r0 = (plants.get(f.plant as string) as { structure: { radius: number } }).structure.radius, s0 = (f.minScale! + f.maxScale!) / 2;
      // (the patches' circles add up to at least `cover` × 0.8 of the disc, one clump each, kept inside the edge)
      expect((f.count * Math.PI * (r0 * s0) ** 2 * 0.8) / (Math.PI * radius * radius)).toBeGreaterThanOrEqual((meadow.floor!.cover ?? 1.8) * 0.97);
      expect(f.clumps).toBe(f.count);
      expect(f.ring![1]).toBeLessThan(1);
      expect(s.fill.chosen.find((c) => c.layer === 'floor')!.count).toBe(f.count);
    }
    expect(validateBiome({ ...meadow, floor: { plant: 'no-such-mat', cover: 9 } }, (id) => plants.has(id)).length).toBe(2);
  });
  it('drills row crops in straight rows, one crop to a strip, each plant an item of one', () => {
    const farm = parse(readFileSync(join(ROOT, 'biomes/farmland.json'), 'utf8'));
    const s = fillBiome(farm, { radius: 12, seed: 1, resolve });
    const rowIds = new Set(Object.values(farm.layers).flatMap((L) => L!.plants.filter((p) => p.rows).map((p) => p.plant)));
    const crops = [...new Set(s.items.filter((i) => rowIds.has(i.plant as string)).map((i) => i.plant as string))];
    expect(crops.length).toBeGreaterThan(1);
    for (const c of crops) {
      const at = s.items.filter((i) => i.plant === c).map((i) => { expect(i.count).toBe(1); expect(i.variants).toBe(1); return i.at!; });
      // (a trellised vine stands a whole trellis, 3.6 m, to a piece, so its strip holds fewer)
      expect(at.length).toBeGreaterThan((plants.get(c) as { kind: string }).kind === 'vine' ? 3 : 10);
      for (const [x, z] of at) expect(Math.hypot(x, z)).toBeLessThan(1);
    }
    // (the same pack and options give the same rows)
    expect(JSON.stringify(fillBiome(farm, { radius: 12, seed: 1, resolve }))).toBe(JSON.stringify(s));
    expect(validateBiome({ ...farm, layers: { ground: { plants: [{ plant: 'wheat', rows: [0.1, 40] }] } } }).some((w) => w.includes('rows'))).toBe(true);
  });
  it('names a plant with structure fields of its own inline, all its items sharing one plant', () => {
    const farm = parse(readFileSync(join(ROOT, 'biomes/farmland.json'), 'utf8'));
    const structure = { width: 0.4, strands: 1, posts: 1, wires: 0 };
    const pack: Biome = { ...farm, layers: { ground: { pick: 1, plants: [{ plant: 'grape-vine', rows: [2, 1.2], structure }] } } };
    const s = fillBiome(pack, { radius: 12, seed: 2, resolve });
    const vines = s.items.filter((i) => typeof i.plant === 'object');
    expect(vines.length).toBeGreaterThan(10);
    for (const v of vines) expect(v.plant).toEqual({ from: 'grape-vine', structure: { width: 0.4, strands: 1, posts: 1, wires: 0 } });
    expect(s.fill.chosen.find((c) => c.plant === 'grape-vine')!.count).toBe(vines.length);
    // (one inline recipe, the same for every vine: createScene keys a plant by its recipe, so they share draw calls)
    expect(new Set(vines.map((v) => JSON.stringify(v.plant))).size).toBe(1);
    expect(validateBiome({ ...farm, layers: { ground: { plants: [{ plant: 'wheat', structure: [1] as unknown as Record<string, unknown> }] } } }).some((w) => w.includes('structure'))).toBe(true);
  });
  it('turns a trellised row crop (a vine) to run along its row, every piece the same; other crops keep a random turn', () => {
    const farm = parse(readFileSync(join(ROOT, 'biomes/farmland.json'), 'utf8'));
    const pack: Biome = { ...farm, layers: { ground: { pick: 2, plants: [{ plant: 'grape-vine', rows: [2.2, 3.6] }, { plant: 'wheat', rows: [1.3, 0.45] }] } } };
    for (const seed of [1, 2, 3]) {
      const s = fillBiome(pack, { radius: 12, seed, resolve });
      const vines = s.items.filter((i) => i.plant === 'grape-vine'), wheat = s.items.filter((i) => i.plant === 'wheat');
      expect(vines.length).toBeGreaterThan(3);
      expect(new Set(vines.map((v) => v.heading)).size).toBe(1);
      expect(wheat.every((w) => w.heading === undefined)).toBe(true);
      // (the trellis's own x, turned by the heading, runs along the rows: across that line the pieces fall into a few
      // rows, each row one offset)
      const h = (vines[0].heading! * Math.PI) / 180;
      const rows = new Set(vines.map((v) => Math.round((v.at![0] * Math.sin(h) + v.at![1] * Math.cos(h)) * 12 * 10)));
      expect(rows.size).toBeLessThanOrEqual(Math.ceil(vines.length / 2));
    }
  });
  it('scales the pond with the radius', () => {
    const wet = parse(readFileSync(join(ROOT, 'biomes/wetland.json'), 'utf8'));
    const a = fillBiome(wet, { radius: 10, seed: 1, resolve }), b = fillBiome(wet, { radius: 20, seed: 1, resolve });
    expect(a.water!.radius).toEqual([5.6, 4.7]);
    expect(b.water!.radius).toEqual([11.2, 9.4]);
    expect(a.items.some((i) => i.inWater)).toBe(true);
  });
  it('keeps the floor off the pond: each patch an item at its place, its centre beyond the bank', () => {
    for (const id of ['wetland', 'swamp']) {
      const wet = parse(readFileSync(join(ROOT, `biomes/${id}.json`), 'utf8'));
      for (const radius of [6, 12, 25]) {
        const s = fillBiome(wet, { radius, seed: 3, resolve });
        const sh = shoreOf(3, radius, s.water!), patches = s.items.filter((i) => i.plant === wet.floor!.plant);
        expect(patches.length).toBeGreaterThan(20);
        for (const f of patches) { expect(f.count).toBe(1); expect(sh.at(f.at![0] * radius, f.at![1] * radius)).toBeGreaterThan(1.12); }
        expect(s.fill.chosen.find((c) => c.layer === 'floor')!.count).toBe(patches.length);
      }
    }
  });
  it('holds a pinned detail or minDetail when over budget, thinning the plant instead', () => {
    const pack: Biome = { id: 'pins', name: 'Pins', kind: 'biome', ground: false, layers: { ground: { pick: 2, plants: [
      { plant: 'bluebell', density: 400, detail: 0.2 }, { plant: 'lady-fern', density: 400, detail: 0.4, minDetail: 0.1 },
    ] } } };
    const s = fillBiome(pack, { radius: 12, seed: 1, resolve, budget: { triangles: 100000 } });
    const at = (id: string) => s.items.find((i) => i.plant === id)!;
    expect(at('bluebell').detail).toBe(0.2);
    expect(at('lady-fern').detail).toBeGreaterThanOrEqual(0.1);
    expect(at('bluebell').count).toBeLessThan(Math.PI * 144 * 4);
    expect(s.fill.triangles).toBeLessThanOrEqual(100000);
    expect(validateBiome({ ...pack, layers: { ground: { plants: [{ plant: 'bluebell', minDetail: 2 }] } } }).some((w) => w.includes('minDetail'))).toBe(true);
  });
});
