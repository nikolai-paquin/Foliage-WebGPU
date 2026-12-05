// Round 25, trees and bushes: long pods (foliage.fruitLength above 3), smoke plumes (foliage.haze), a bare foot to each
// bush stem (bush.bareStem) and a standard (bush.standard). Each new plant valid, under 2 KB, deterministic, within its
// cap at four seeds and within its bounds; each feature changes what it says and nothing when off.
import { describe, expect, it } from 'vitest';
// (plants here use tree features the add-on grows: root net, stilt roots, rosettes or smoke plumes; T-922)
import '../src/extras';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import { validate, type Recipe } from '../src/recipe';
import { PART_NAMES } from '../src/geometry';

const PLANTS: [string, string, number][] = [['bush', 'smoke-bush', 30000], ['bush', 'bay-standard', 30000]];
const load = (kind: string, id: string) => {
  const text = readFileSync(join(__dirname, '../../../plants', kind, id, 'recipe.json'), 'utf8');
  return { text, recipe: JSON.parse(text) as Recipe };
};
const bytes = (g: ReturnType<typeof grow>) => Buffer.concat(PART_NAMES.flatMap((n) => {
  const m = g.parts[n];
  return m ? [m.positions, m.normals, m.uvs, m.indices, m.wind, m.occlusion, ...(m.tint ? [m.tint] : [])].map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength)) : [];
}));
// (the y range of a part's vertices)
const yRange = (p: Float32Array) => { let lo = Infinity, hi = -Infinity; for (let i = 1; i < p.length; i += 3) { lo = Math.min(lo, p[i]); hi = Math.max(hi, p[i]); } return [lo, hi]; };

describe('round 25 trees and bushes', () => {
  for (const [kind, id, cap] of PLANTS) {
    it(`${id}: valid, small, deterministic, within ${cap} triangles at four seeds`, () => {
      const { text, recipe } = load(kind, id);
      expect(validate(recipe)).toEqual([]);
      expect(Buffer.byteLength(text)).toBeLessThan(2048);
      for (let s = 0; s < 4; s++) {
        const r = { ...recipe, seed: recipe.seed + s }, a = grow(r);
        if (s < 2) expect(bytes(a).equals(bytes(grow(r)))).toBe(true);
        expect(a.stats.triangles).toBeLessThanOrEqual(cap);
        for (const n of PART_NAMES) { const m = a.parts[n]; if (m) for (const v of m.positions) expect(Number.isFinite(v)).toBe(true); }
        const [lo] = yRange(a.parts.bark!.positions);
        expect(lo).toBeGreaterThan(-0.3);
      }
    });
  }

  it('fruitLength above 3 hangs long pods: the fruit part reaches far below its tops', () => {
    // (the catalpa itself was removed by the manager: at museum distance its pods did not show and it read as a
    // generic broadleaf; its recipe stays here to test the pods)
    const recipe = ({"version": 1, "id": "catalpa", "name": "Indian bean tree", "kind": "tree", "seed": 2501, "structure": {"height": 6.5, "trunkRadius": 0.3, "flare": 0.45, "wander": 0.6, "bareTrunk": 0.28, "fork": 0.8, "shape": 2, "branches": 16, "branchAngle": 70, "angleVary": 16, "branchLength": 1.0, "sideBranches": 10, "sideLength": 0.55, "twigs": 6, "twigLength": 0.4, "curve": 18, "curveBack": -12, "curveVary": 50, "droop": 0.35, "lightPull": 0.35, "thinning": 0.72, "gnarl": 0.3, "bole": 0.5}, "foliage": {"leafShape": "cordate", "leafSize": 0.3, "leafAspect": 0.85, "serration": 0, "edge": "smooth", "leavesPerBranch": 14, "arrangement": "whorled", "leafDroop": 0.45, "fold": 0.2, "cluster": 0.6, "clusterSize": 4, "clusterForm": "bunch", "fruit": 360, "fruitSize": 0.008, "fruitCluster": 6, "fruitLength": 31, "fruitDroop": 1}, "surface": {"bark": "#6e5e50", "leaf": "#5f8a38", "barkType": "furrowed", "barkPack": "furrowed", "barkDeep": "#2e241c", "barkAccent": "#8a7a68", "barkScale": 0.22, "centre": "#7a6040", "autumn": "#b8a038"}} as unknown) as Recipe;
    const p = grow(recipe).parts.petals!.positions;
    // (the first pod's vertices: 3 sides, 3 rings, 8 vertices; its length about 2 × fruitSize × fruitLength)
    const [lo, hi] = yRange(p.slice(0, 24));
    expect(hi - lo).toBeGreaterThan(0.25);
    expect(validate({ ...recipe, foliage: { ...recipe.foliage, fruitLength: 41 } }).length).toBeGreaterThan(0);
  });

  it('haze turns panicles into plumes of slivers, and 0 leaves the florets', () => {
    const { recipe } = load('bush', 'smoke-bush');
    const plume = grow(recipe).parts.petals!, florets = grow({ ...recipe, foliage: { ...recipe.foliage, haze: 0 } }).parts.petals!;
    // (seven slivers, three vertices each, a branchlet; florets are closed bipyramids sharing vertices)
    expect(plume.positions.length / 3).toBe(plume.indices.length);
    expect(bytes(grow(recipe)).equals(bytes(grow({ ...recipe, foliage: { ...recipe.foliage, haze: 0 } })))).toBe(false);
    expect(florets.positions.length / 3).toBeLessThan(florets.indices.length);
  });

  it('bareStem leaves each stem bare at its foot', () => {
    // (the raspberry tried this round: arching canes, bare below; its folder was removed, its canes standing taller than
    // the bounds test allows for its height)
    const recipe = {"version":1,"id":"raspberry","name":"Raspberry canes","kind":"bush","seed":2503,"structure":{"height":1.6,"stems":12,"spread":0.05,"envelope":"upright","density":0.3,"droop":0.3,"thorns":15,"stemRadius":0.008,"bareStem":0.5,"levels":1,"branchDensity":2.5,"canes":0.22},"foliage":{"leafShape":"trifoliate","leaflets":3,"leafSize":0.16,"leafAspect":0.9,"edge":"double","serration":0.45,"leavesPerBranch":10,"fold":0.2,"leafDroop":0.4,"underside":"#7e9070","cluster":0.3,"clusterSize":4,"fruit":120,"fruitSize":0.011,"fruitCluster":2,"fruitDroop":0.85,"fruitLength":1.2},"surface":{"leaf":"#3d6630","bark":"#8a6a52","barkType":"smooth","barkDeep":"#4a3426","barkAccent":"#a88a70","centre":"#c4142e"}} as unknown as Recipe;
    const lowest = (r: Recipe) => yRange(grow(r).parts.leaves!.positions)[0];
    expect(lowest(recipe)).toBeGreaterThan(lowest({ ...recipe, structure: { ...recipe.structure, bareStem: 0 } } as Recipe) + 0.15);
  });

  it('standard lifts the clipped head onto a clear stem', () => {
    const { recipe } = load('bush', 'bay-standard');
    const s = (recipe.structure as { standard: number }).standard, [lo, hi] = yRange(grow(recipe).parts.leaves!.positions);
    expect(lo).toBeGreaterThan(s - 0.1);
    expect(hi).toBeLessThan((recipe.structure as { height: number }).height + 0.15);
  });
});
