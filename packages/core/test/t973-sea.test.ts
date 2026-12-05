// T-973, more of the sea: finger and boulder coral, a sea rod, tube and barrel sponges, an anemone, a leather coral, a
// mussel bed and barnacles (aquatic.ts), and turtle grass (a grass recipe). Each grows the same twice, keeps to the
// aquatic budget (20,000 triangles; under 16,000) and one draw call, stands on the ground inside
// its own size, has fewer triangles at lower detail; the firm ones (sponges, shells, stony coral) are still and the
// anemone's tentacles and the sea rod sway; the shells pack their patch; the first nine plants are untouched (their
// own test and scripts/geometry-hash.mjs prove that).
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import { normalise, validate, type Recipe } from '../src/recipe';
import '../src/extras';

const read = (kind: string, id: string) => JSON.parse(readFileSync(join(__dirname, '../../../plants', kind, id, 'recipe.json'), 'utf8')) as Recipe;
const NEW = ['finger-coral', 'boulder-coral', 'sea-rod', 'tube-sponge', 'barrel-sponge', 'sea-anemone', 'leather-coral', 'mussel-bed', 'barnacles'];
// (T-977: the leather coral's polyps now sway, so it left this list)
const STILL = new Set(['finger-coral', 'boulder-coral', 'tube-sponge', 'barrel-sponge', 'mussel-bed', 'barnacles']);
const st = (r: Recipe) => normalise(r).structure as unknown as Record<string, number>;

describe('T-973 sea plants', () => {
  for (const id of NEW) describe(id, () => {
    const r = read('aquatic', id), g = grow(r);
    it('is valid and grows byte-identical twice', () => {
      expect(validate(r)).toEqual([]);
      const h = grow(r);
      for (const [k, m] of Object.entries(g.parts)) for (const f of ['positions', 'normals', 'indices'] as const) expect(Buffer.from(h.parts[k as 'bark']![f].buffer).equals(Buffer.from(m![f].buffer))).toBe(true);
    });
    it('keeps to the budget: under 16,000 triangles, one draw call, finite', () => {
      expect(g.stats.triangles).toBeLessThan(16000);
      expect(Object.keys(g.parts)).toEqual(['bark']);
      for (const v of g.parts.bark!.positions) expect(Number.isFinite(v)).toBe(true);
    });
    it('stands on the ground inside its size', () => {
      const s = st(r), shells = s.form === ('shells' as never);
      expect(g.bounds.min[1]).toBeGreaterThan(-0.05);
      const tall = g.bounds.max[1] - g.bounds.min[1], wide = Math.max(g.bounds.max[0] - g.bounds.min[0], g.bounds.max[2] - g.bounds.min[2]);
      if (shells) { expect(tall).toBeLessThan(s.bladeLength * 2); expect(wide).toBeLessThan(s.spread * 1.15); expect(wide).toBeGreaterThan(s.spread * 0.6); }
      else { expect(tall).toBeGreaterThan(s.height * 0.6); expect(tall).toBeLessThan((s.form === ('anemone' as never) && s.variant !== ('leather' as never) ? s.height + s.bladeLength : s.height) * 1.6); }
    });
    it('sways only if pliant', () => {
      expect(Object.values(g.parts).some((m) => m!.wind.some((w) => w !== 0))).toBe(!STILL.has(id));
    });
    it('has fewer triangles at lower detail', () => {
      expect(grow({ ...r, detail: 0.4 }).stats.triangles).toBeLessThan(g.stats.triangles);
      expect(grow({ ...r, detail: 0.1 }).stats.triangles).toBeLessThan(grow({ ...r, detail: 0.4 }).stats.triangles);
    });
  });

  // (T-976: barnacles now come in many sizes, so the old test of the median width against an even spacing became a
  // test of cover: most 3 mm cells of the patch's inner part hold some barnacle)
  it('packs barnacles: most of the inner patch is covered', () => {
    const r = read('aquatic', 'barnacles'), P = grow(r).parts.bark!.positions, R = st(r).spread * 0.5, c = 0.003, N = Math.ceil((2 * R) / c), hit = new Set<number>();
    for (let i = 0; i < P.length; i += 3) hit.add(Math.floor((P[i] + R) / c) * N + Math.floor((P[i + 2] + R) / c));
    let n = 0, k = 0;
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) { const x = (i + 0.5) * c - R, z = (j + 0.5) * c - R; if (Math.hypot(x, z) < 0.6 * R) { n++; if (hit.has(i * N + j)) k++; } }
    expect(k / n).toBeGreaterThan(0.6);
  });

  it('leaves the brain coral its labyrinth: boulder has none, so it grows far faster', () => {
    const brain = read('aquatic', 'brain-coral'), boulder = read('aquatic', 'boulder-coral');
    const t = (r: Recipe) => { const a = performance.now(); grow(r); return performance.now() - a; };
    expect(t(boulder)).toBeLessThan(t(brain));
  });

  it('turtle grass is a grass recipe (the grass field draws its meadow)', () => {
    const r = read('grass', 'turtle-grass');
    expect(r.kind).toBe('grass');
    expect(validate(r)).toEqual([]);
    expect(grow(r).stats.triangles).toBeGreaterThan(500);
  });
});
