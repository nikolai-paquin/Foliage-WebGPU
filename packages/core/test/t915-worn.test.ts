// T-915: driftwood's worn ends and the charred and weathered bark kinds. A worn end narrows to a closed point (the last
// ring's vertices all at one place), the same recipe grows the same bytes, the two new bark kinds validate, and a log
// without `worn` ends grows as it did (the geometry hash over every plant is the wider proof).
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import { validate, type Recipe } from '../src/recipe';
import '../src/extras';

const read = (id: string) => JSON.parse(readFileSync(join(__dirname, '../../../plants/log', id, 'recipe.json'), 'utf8')) as Recipe;

describe('worn log ends (T-915)', () => {
  // (the worn-ended log as plants/log/driftwood was at T-915; that plant is now the driftwood form, T-917)
  const drift = {"version":1,"id":"driftwood","name":"Driftwood","kind":"log","seed":194,"structure":{"length":2.6,"radius":0.14,"taper":0.3,"bend":1,"endA":"worn","endB":"worn","stubs":3,"sink":0.1,"crook":0.8,"hollow":0},"surface":{"barkType":"weathered","bark":"#928e86","barkDeep":"#a09a90","barkAccent":"#b8a488","barkScale":0.5,"barkRough":0.8,"barkTwist":0.15,"wood":"#a9a59c","woodDark":"#6e6a62","heart":0.1}} as unknown as Recipe;
  it('validates, with the new bark kinds and end type', () => {
    expect(validate(drift)).toEqual([]);
    expect(validate(read('charred-log'))).toEqual([]);
    expect(drift.surface.barkType).toBe('weathered');
    expect(read('charred-log').surface.barkType).toBe('charred');
  });
  it('closes each end in a point: no end-grain face, the first ring all at one place', () => {
    const g = grow(drift), b = g.parts.bark!, p = b.positions;
    // (the first ring: u from 0 up to 1, v 0)
    let k = 1;
    while (b.uvs[k * 2] !== 1) k++;
    for (let j = 1; j <= k; j++) for (let c = 0; c < 3; c++) expect(Math.abs(p[j * 3 + c] - p[c])).toBeLessThan(1e-6);
    // (no sawn face: the wood part holds no end grain, tint 0)
    const t = g.parts.petals?.tint;
    if (t) expect(Array.from(t).some((x) => x === 0)).toBe(false);
  });
  it('is deterministic and stands on the ground', () => {
    const a = grow(drift).parts.bark!, b = grow(drift).parts.bark!;
    expect(Buffer.from(a.positions.buffer).equals(Buffer.from(b.positions.buffer))).toBe(true);
    let lo = Infinity;
    for (let i = 1; i < a.positions.length; i += 3) lo = Math.min(lo, a.positions[i]);
    expect(lo).toBeGreaterThan(-0.05);
    expect(lo).toBeLessThan(0.05);
  });
  it('a sawn end on the same log keeps its face', () => {
    const r = { ...drift, structure: { ...drift.structure, endA: 'sawn', endB: 'sawn' } } as Recipe;
    expect(Array.from(grow(r).parts.petals?.tint ?? []).some((x) => x === 0)).toBe(true);
  });
});
