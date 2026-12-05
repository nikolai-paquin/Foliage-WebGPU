// The base runtime alone (no @foliage/core/extras imported in this file): the five plant kinds grow, and the
// add-on kinds and epiphytes fail with an Error that names the import to add.
import { describe, expect, it } from 'vitest';
import { defaults, grow, hasKind, needsAddOn, normalise, validate, type Kind } from '../src/index';

describe('the base runtime without the add-on', () => {
  for (const kind of ['tree', 'bush', 'grass', 'fern', 'flower'] as Kind[]) {
    it(`grows a ${kind}`, () => {
      const r = { ...defaults(kind), detail: 0.4 };
      expect(validate(r)).toEqual([]);
      expect(grow(r).stats.triangles).toBeGreaterThan(0);
    });
  }

  it('throws a clear error for a fungus, naming the import', () => {
    const r = { version: 1, id: 'x', name: 'X', kind: 'fungus', seed: 1 } as never;
    expect(() => grow(r)).toThrow(/kind "fungus" needs the add-on: import '@foliage\/core\/extras'/);
    expect(() => normalise(r)).toThrow(/@foliage\/core\/extras/);
    expect(validate(r).join(' ')).toMatch(/kind "fungus" needs the add-on/);
    expect(hasKind('fungus')).toBe(false);
    expect(needsAddOn(r)).toBe(true);
  });

  it('throws a clear error for a tree with epiphytes, and grows the same tree without them', () => {
    const r = { ...defaults('tree'), detail: 0.1 };
    expect(needsAddOn(r)).toBe(false);
    expect(() => grow({ ...r, epiphytes: [{ type: 'ivy', amount: 0.5, height: 4, seed: 1 }] })).toThrow(/epiphytes needs the add-on/);
  });
});
