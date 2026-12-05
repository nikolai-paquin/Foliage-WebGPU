// The game tier (T-938, @foliage/core/game): golden-aspen as a few hundred triangles that stand where the detailed
// tree stands. Deterministic, within its triangle ceilings, carrying the wind and the baked crown shading, and the
// base entry never loading it.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { grow, normalise, type Recipe } from '../src/index';
import { growGame, type GameGeometry } from '../src/game';

const aspen = JSON.parse(readFileSync(fileURLToPath(new URL('../../../plants/tree/golden-aspen/recipe.json', import.meta.url)), 'utf8')) as Recipe;
const full = grow({ ...normalise(aspen), detail: 1 });
const near = growGame(aspen, { level: 'near', from: full }), far = growGame(aspen, { level: 'far', from: full });
const arrays = (g: GameGeometry) => Object.values(g.parts).flatMap((m) => Object.values(m).filter((a) => a?.buffer)) as Float32Array[];

describe('game tier (T-938)', () => {
  it('grows byte-identical geometry from the same recipe, with or without the detailed tree handed in', () => {
    const again = growGame(aspen, { level: 'near' });
    const a = arrays(near), b = arrays(again);
    expect(a.length).toBe(b.length);
    a.forEach((x, i) => expect(Buffer.from(x.buffer).equals(Buffer.from(b[i].buffer))).toBe(true));
  });

  it('keeps near within 600 triangles and far under 100, two parts each', () => {
    expect(near.stats.triangles).toBeLessThanOrEqual(600);
    expect(near.stats.triangles).toBeGreaterThan(350);
    expect(far.stats.triangles).toBeLessThan(100);
    for (const g of [near, far]) expect(Object.keys(g.parts)).toEqual(['bark', 'leaves']);
  });

  it('carries the wind (4 a vertex), vertex colours (3), and card centres and corners on the leaves', () => {
    for (const g of [near, far]) for (const m of Object.values(g.parts)) {
      const n = m.positions.length / 3;
      expect(m.wind.length).toBe(n * 4);
      expect(m.colour.length).toBe(n * 3);
      expect([...m.wind].every(Number.isFinite)).toBe(true);
    }
    const l = near.parts.leaves, n = l.positions.length / 3;
    expect(l.centre!.length).toBe(n * 3);
    expect(l.corner!.length).toBe(n * 2);
    // (flutter on every card corner, none on the bark)
    expect(Math.min(...[...l.wind].filter((_, i) => i % 4 === 3))).toBeGreaterThan(0.5);
    expect([...near.parts.bark.wind].filter((_, i) => i % 4 === 3).every((w) => w === 0)).toBe(true);
  });

  it('bakes the crown brighter at the top and outside than inside and low', () => {
    const l = near.parts.leaves, { base, top, radius } = near.crown;
    let hi = 0, nh = 0, lo = 0, nl = 0;
    for (let i = 0; i < l.positions.length / 3; i++) {
      const y = (l.positions[i * 3 + 1] - base) / (top - base), out = Math.hypot(l.positions[i * 3], l.positions[i * 3 + 2]) / radius;
      if (y > 0.75 && out > 0.4) { hi += l.colour[i * 3]; nh++; }
      if (y < 0.35 && out < 0.4) { lo += l.colour[i * 3]; nl++; }
    }
    expect(nh).toBeGreaterThan(0);
    expect(nl).toBeGreaterThan(0);
    expect(hi / nh).toBeGreaterThan(lo / nl + 0.15);
  });

  // (the box takes in each card's bare corners at rest, so it runs a little wider than the drawn crown; the drawn
  // silhouettes, measured in a browser at 60 m and 120 m, agree within 1% in width, T-938's report)
  it('stands where the detailed tree stands and is its size: height within 4%, box width within 12%', () => {
    const H = full.bounds.max[1], W = (b: GameGeometry['bounds']) => [b.max[0] - b.min[0], b.max[2] - b.min[2]];
    for (const g of [near, far]) {
      expect(Math.abs(g.bounds.max[1] - H) / H).toBeLessThan(0.04);
      expect(g.bounds.min[1]).toBeLessThan(0.05);
      const [wx, wz] = W(g.bounds), [fx, fz] = W(full.bounds);
      expect(Math.abs(wx - fx) / fx).toBeLessThan(0.12);
      expect(Math.abs(wz - fz) / fz).toBeLessThan(0.12);
    }
    // (the bare trunk stays bare: no card reaches below the detailed tree's lowest leaves)
    const lowest = Math.min(...[...full.parts.leaves!.positions].filter((_, i) => i % 3 === 1));
    expect(Math.min(...[...near.parts.leaves.positions].filter((_, i) => i % 3 === 1))).toBeGreaterThan(lowest - 1);
  });

  it('reads an autumn tree as turned: golden-aspen\'s leaves are mostly through their turn', () => {
    expect(near.season.turn).toBeGreaterThan(0.3);
  });

  it('is not loaded by the base entry', () => {
    const src = (f: string) => readFileSync(fileURLToPath(new URL(`../src/${f}`, import.meta.url)), 'utf8');
    for (const f of ['index.ts', 'grow.ts', 'tree.ts', 'extras.ts']) expect(src(f)).not.toMatch(/from '\.\/game'/);
  });
});

describe('game bark (T-938)', () => {
  it('winds the trunk counter-clockwise seen from outside (its faces point the way its normals do)', () => {
    const m = near.parts.bark, P = m.positions, N = m.normals;
    let agree = 0;
    for (let t = 0; t < m.indices.length; t += 3) {
      const [a, b, c] = [m.indices[t], m.indices[t + 1], m.indices[t + 2]];
      const u = [0, 1, 2].map((k) => P[b * 3 + k] - P[a * 3 + k]), v = [0, 1, 2].map((k) => P[c * 3 + k] - P[a * 3 + k]);
      const f = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      if (f[0] * N[a * 3] + f[1] * N[a * 3 + 1] + f[2] * N[a * 3 + 2] > 0) agree++;
    }
    expect(agree / (m.indices.length / 3)).toBeGreaterThan(0.95);
  });
});

// T-939: the 'high' quality, a test on golden-aspen: near about 5,000 triangles, far about 500, the 'low' forms above
// kept as they were.
describe('game tier, high quality (T-939)', () => {
  const hn = growGame(aspen, { level: 'near', quality: 'high', from: full }), hf = growGame(aspen, { level: 'far', quality: 'high', from: full });

  it('is deterministic and within its ceilings: near 4,500..5,500, far 400..550, two parts each', () => {
    const again = growGame(aspen, { level: 'far', quality: 'high' });
    arrays(hf).forEach((x, i) => expect(Buffer.from(x.buffer).equals(Buffer.from(arrays(again)[i].buffer))).toBe(true));
    expect(hn.stats.triangles).toBeGreaterThan(4500);
    expect(hn.stats.triangles).toBeLessThanOrEqual(5500);
    expect(hf.stats.triangles).toBeGreaterThan(400);
    expect(hf.stats.triangles).toBeLessThanOrEqual(550);
    for (const g of [hn, hf]) expect(Object.keys(g.parts)).toEqual(['bark', 'leaves']);
  });

  it('leaves the low forms unchanged by asking for them by default', () => {
    expect(near.quality).toBeUndefined();
    expect(near.stats.triangles).toBe(500);
    expect(far.stats.triangles).toBe(96);
  });

  it('carries wind, colour and cards, a branch scar for each limb, and stands where the detailed tree stands', () => {
    for (const g of [hn, hf]) for (const m of Object.values(g.parts)) {
      expect(m.wind.length).toBe(m.positions.length / 3 * 4);
      expect(m.colour.length).toBe(m.positions.length);
    }
    // (T-940: a scar where each drawn limb leaves the trunk, the limbs now the detailed tree's own)
    expect(hn.scars!.length).toBeGreaterThan(3);
    expect(hf.scars!.length).toBeLessThanOrEqual(hn.scars!.length);
    expect(hn.scars!.every(([u, v]) => u >= 0 && u < 1 && v > 0 && v < 1)).toBe(true);
    const H = full.bounds.max[1];
    for (const g of [hn, hf]) {
      expect(Math.abs(g.bounds.max[1] - H) / H).toBeLessThan(0.04);
      expect(Math.abs((g.bounds.max[0] - g.bounds.min[0]) - (full.bounds.max[0] - full.bounds.min[0])) / (full.bounds.max[0] - full.bounds.min[0])).toBeLessThan(0.15);
    }
  });

  // (T-940: the shade is now the detailed tier's own occlusion, carried per card and applied by the adapter)
  it('carries the detailed occlusion: deep and low cards more shut in than the top and outside', () => {
    const l = hn.parts.leaves, { base, top, radius } = hn.crown;
    let hi = 0, nh = 0, lo = 0, nl = 0;
    for (let i = 0; i < l.positions.length / 3; i++) {
      const y = (l.centre![i * 3 + 1] - base) / (top - base), out = Math.hypot(l.centre![i * 3], l.centre![i * 3 + 2]) / radius;
      if (y > 0.75 && out > 0.4) { hi += l.occlusion[i]; nh++; }
      if (y < 0.35 && out < 0.4) { lo += l.occlusion[i]; nl++; }
    }
    expect(nl).toBeGreaterThan(0);
    expect(lo / nl).toBeLessThan(hi / nh);
  });

  it('winds its bark outward', () => {
    const m = hn.parts.bark, P = m.positions, N = m.normals;
    let agree = 0;
    for (let t = 0; t < m.indices.length; t += 3) {
      const [a, b, c] = [m.indices[t], m.indices[t + 1], m.indices[t + 2]];
      const u = [0, 1, 2].map((k) => P[b * 3 + k] - P[a * 3 + k]), v = [0, 1, 2].map((k) => P[c * 3 + k] - P[a * 3 + k]);
      const f = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      if (f[0] * N[a * 3] + f[1] * N[a * 3 + 1] + f[2] * N[a * 3 + 2] > 0) agree++;
    }
    expect(agree / (m.indices.length / 3)).toBeGreaterThan(0.95);
  });
});
