// Inner leaves (cluster-inner.ts, T-1139): the visibility measure is deterministic, and the drop in buildRecordDag
// leaves levels 0 and 1 alone and is exactly the old thinning when nothing is hidden.
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { grow, type Recipe } from '../src/index';
import { solidLeaves } from '../src/cluster';
import { buildRecordDag } from '../src/cluster-dag';
import { hiddenLeaves, leafVisibility, sphereDirections } from '../src/cluster-inner';

const recipe = (id: string) => JSON.parse(readFileSync(new URL(`../../../plants/${id}/recipe.json`, import.meta.url), 'utf8')) as Recipe;

describe('inner leaves', () => {
  const r = recipe('bush/hazel'), L = solidLeaves(r, grow({ ...r, detail: 1 }), { instanced: true }).leafRecords!, T = L.tpl;
  const tris: [number, number] = [T[3], T[L.variants * 4 + 3]];

  test('directions are unit and spread over both hemispheres', () => {
    const d = sphereDirections(48);
    let up = 0;
    for (let i = 0; i < 48; i++) { expect(Math.hypot(d[i * 3], d[i * 3 + 1], d[i * 3 + 2])).toBeCloseTo(1, 9); if (d[i * 3 + 1] > 0) up++; }
    expect(up).toBe(24);
  });

  test('visibility is deterministic and within 0..1', () => {
    const a = leafVisibility(L), b = leafVisibility(L);
    expect(Buffer.from(a.visible.buffer).equals(Buffer.from(b.visible.buffer))).toBe(true);
    for (const v of a.visible) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
  });

  test('with nothing hidden the drop is the old thinning exactly; with leaves hidden, levels 0 and 1 are untouched', () => {
    const off = buildRecordDag(L, tris, 0);
    const none = buildRecordDag(L, tris, 0, 0, 16, 1, undefined, { hidden: new Uint8Array(L.records.length / 24), from: 2 });
    expect(Buffer.from(none.records.buffer).equals(Buffer.from(off.records.buffer))).toBe(true);
    // (a test mask: every third leaf hidden, so the drop has something to do on a bush that hides almost nothing)
    const hidden = new Uint8Array(L.records.length / 24).map((_, i) => (i % 3 === 0 ? 1 : 0));
    const on = buildRecordDag(L, tris, 0, 0, 16, 1, undefined, { hidden, from: 2 });
    const count = (rd: typeof off, lv: number) => rd.clusters.filter((c) => c.level === lv).reduce((s, c) => s + c.count, 0);
    for (const lv of [0, 1]) expect(count(on, lv)).toBe(count(off, lv));
    const n0 = L.records.length / 24;
    expect(Buffer.from(on.records.buffer, 0, n0 * 96).equals(Buffer.from(off.records.buffer, 0, n0 * 96))).toBe(true);
    // (level 2 keeps half the exposed leaves: about two thirds of the old count; no hidden leaf survives past level 1)
    expect(count(on, 2) / count(off, 2)).toBeGreaterThan(0.6); expect(count(on, 2) / count(off, 2)).toBeLessThan(0.73);
    for (const c of on.clusters) if (c.level >= 2) for (let i = c.first; i < c.first + c.count; i++) expect(hidden[on.source[i]]).toBe(0);
    expect(hiddenLeaves(L).length).toBe(n0);
  });
});
