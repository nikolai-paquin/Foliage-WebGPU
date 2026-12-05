// T-1018: a clipped bush's interior leaves left out on a ground (shellLeaves) and which bushes count as clipped.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { grow, normalise, type Recipe } from '@foliage/core';
import { growGameLeaf } from '@foliage/core/game';
import { clippedBush, GROUND_SHELL, shellLeaves } from '../src/ground-cover';

const recipe = (id: string) => normalise(JSON.parse(readFileSync(new URL(`../../../plants/bush/${id}/recipe.json`, import.meta.url), 'utf8')) as Recipe);

describe('T-1018 shellLeaves', () => {
  const r = recipe('tea-bush'), full = grow({ ...r, detail: 1 } as Recipe), near = growGameLeaf(r, { budget: 8000, from: full, petalMaxScale: 2 });
  const a = shellLeaves(near, GROUND_SHELL), b = shellLeaves(near, GROUND_SHELL);
  it('is deterministic', () => {
    expect(Buffer.from(a.parts.leaves!.indices.buffer).equals(Buffer.from(b.parts.leaves!.indices.buffer))).toBe(true);
  });
  it('drops only leaf triangles, keeps the bark and the vertices, and counts what it dropped', () => {
    const before = near.parts.leaves!.indices.length / 3, after = a.parts.leaves!.indices.length / 3;
    expect(after).toBeLessThan(before);
    expect(after).toBeGreaterThan(before * 0.8);
    expect(a.parts.bark).toBe(near.parts.bark);
    expect(a.parts.leaves!.positions).toBe(near.parts.leaves!.positions);
    expect(a.stats.triangles).toBe(near.stats.triangles - (before - after));
  });
  it('keeps the crown\'s outline: the kept leaves reach the same box', () => {
    const box = (m: { positions: Float32Array; indices: Uint32Array }) => {
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (const i of m.indices) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], m.positions[i * 3 + k]); hi[k] = Math.max(hi[k], m.positions[i * 3 + k]); }
      return [...lo, ...hi];
    };
    box(a.parts.leaves!).forEach((v, k) => expect(v).toBeCloseTo(box(near.parts.leaves!)[k], 2));
  });
  it('0 keeps every leaf', () => expect(shellLeaves(near, 0)).toBe(near));
});

describe('T-1018 clippedBush', () => {
  it('takes sheared bushes only', () => {
    expect(clippedBush(recipe('tea-bush'))).toBe(true);
    expect(clippedBush(recipe('lavender'))).toBe(false);
    expect(clippedBush(recipe('heather'))).toBe(false);
  });
});
