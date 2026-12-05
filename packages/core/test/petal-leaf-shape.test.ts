// The shaped petals of every flower (flower.ts: cupped, channelled, tip-rounded strips) and the plump rosette leaves
// of the succulents (succulent.ts): finite, unit normals that run smoothly across each surface and face the way its
// triangles do, the same bytes twice, within their kinds' caps, and the rosette leaves' tip coordinate in the skin's tint.
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import type { Recipe } from '../src/recipe';
import type { MeshData } from '../src/geometry';
// (this file grows the add-on kinds or epiphytes too)
import '../src/extras';

const PLANTS = join(__dirname, '../../../plants');
const load = (kind: string) => readdirSync(join(PLANTS, kind)).map((id) => ({ id, recipe: JSON.parse(readFileSync(join(PLANTS, kind, id, 'recipe.json'), 'utf8')) as Recipe }));
const raw = (m: MeshData) => Buffer.concat([m.positions, m.normals, m.uvs, m.indices, m.wind, m.occlusion, ...(m.tint ? [m.tint] : [])].map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength)));

/** Over the triangles `keep` picks: the share whose three vertex normals all lie within 60° of each other, and the
 * share whose vertex normals agree with the triangle's own facing. */
function smoothness(m: MeshData, keep: (a: number, b: number, c: number) => boolean) {
  const N = m.normals, P = m.positions;
  const nd = (a: number, b: number) => N[a * 3] * N[b * 3] + N[a * 3 + 1] * N[b * 3 + 1] + N[a * 3 + 2] * N[b * 3 + 2];
  let n = 0, smooth = 0, agree = 0;
  for (let t = 0; t < m.indices.length; t += 3) {
    const [a, b, c] = [m.indices[t], m.indices[t + 1], m.indices[t + 2]];
    if (!keep(a, b, c)) continue;
    n++;
    if (Math.min(nd(a, b), nd(b, c), nd(a, c)) > 0.5) smooth++;
    const e1 = [0, 1, 2].map((k) => P[b * 3 + k] - P[a * 3 + k]), e2 = [0, 1, 2].map((k) => P[c * 3 + k] - P[a * 3 + k]);
    const f = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    if (f[0] * N[a * 3] + f[1] * N[a * 3 + 1] + f[2] * N[a * 3 + 2] >= 0) agree++;
  }
  return { n, smooth: smooth / Math.max(1, n), agree: agree / Math.max(1, n) };
}

function finiteUnit(m: MeshData) {
  for (const x of m.positions) expect(Number.isFinite(x)).toBe(true);
  for (let i = 0; i < m.normals.length; i += 3) expect(Math.abs(Math.hypot(m.normals[i], m.normals[i + 1], m.normals[i + 2]) - 1)).toBeLessThan(1e-3);
}

describe.each(load('flower'))('flower $id: petals', ({ recipe }) => {
  const g = grow(recipe), p = g.parts.petals!;
  it('are finite with unit normals, the same bytes twice, within the cap at every detail', () => {
    finiteUnit(p);
    expect(raw(grow(recipe).parts.petals!).equals(raw(p))).toBe(true);
    expect(g.stats.triangles).toBeLessThanOrEqual(20000);
    expect(grow({ ...recipe, detail: 0.4 }).stats.triangles).toBeLessThan(g.stats.triangles);
  });
  it('shade smoothly across each petal, their normals on the side the triangles face', () => {
    const tint = p.tint!, s = smoothness(p, (a, b, c) => tint[a] < 0.5 && tint[b] < 0.5 && tint[c] < 0.5);
    expect(s.n).toBeGreaterThan(0);
    expect(s.smooth).toBeGreaterThan(0.95);
    expect(s.agree).toBeGreaterThan(0.95);
  });
});

it('daisy rays and tulip tepals have several segments along and across', () => {
  const rays = grow(load('flower').find((r) => r.id === 'daisy')!.recipe).parts.petals!, cups = grow(load('flower').find((r) => r.id === 'tulip')!.recipe).parts.petals!;
  // (distinct v values on the petals: rows along)
  const rowsOf = (m: MeshData) => new Set(Array.from({ length: m.tint!.length }, (_, i) => i).filter((i) => m.tint![i] < 0.5).map((i) => m.uvs[i * 2 + 1].toFixed(3))).size;
  const colsOf = (m: MeshData) => new Set(Array.from({ length: m.tint!.length }, (_, i) => i).filter((i) => m.tint![i] < 0.5).map((i) => m.uvs[i * 2].toFixed(3))).size;
  expect(rowsOf(rays)).toBeGreaterThanOrEqual(7);
  expect(colsOf(rays)).toBeGreaterThanOrEqual(5);
  expect(rowsOf(cups)).toBeGreaterThanOrEqual(8);
  expect(colsOf(cups)).toBeGreaterThanOrEqual(9);
});

describe.each(load('succulent').filter(({ recipe }) => (recipe.structure as { form?: string }).form === 'rosette'))('succulent $id: rosette leaves', ({ recipe }) => {
  const g = grow(recipe), skin = g.parts.bark!;
  it('are finite, smooth round their plump section, the same bytes twice, within the cap', () => {
    finiteUnit(skin);
    expect(raw(grow(recipe).parts.bark!).equals(raw(skin))).toBe(true);
    expect(g.stats.triangles).toBeLessThanOrEqual(20000);
    // (the sides of the leaves, not the fans that close their tips and feet: tint 1 and 0.02 at those end points)
    const t = skin.tint!, side = (i: number) => t[i] !== 1 && t[i] !== Math.fround(0.02);
    const s = smoothness(skin, (a, b, c) => side(a) && side(b) && side(c));
    expect(s.smooth).toBeGreaterThan(0.85);
    expect(s.agree).toBeGreaterThan(0.95);
  });
  it('carry their tip coordinate, 0 at the foot to 1 at the tip, in the tint', () => {
    const t = skin.tint!;
    expect(t).toBeDefined();
    expect(Math.min(...t)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...t)).toBeCloseTo(1, 5);
  });
});
