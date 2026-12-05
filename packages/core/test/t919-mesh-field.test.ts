// T-919: a log recipe's `structure.mesh` names a shipped model (assets/mesh/<pack>/<id>.glb). Core only validates the
// name and carries it: grow() still returns the procedural driftwood, byte-identical to the same recipe without the
// field, and plants that name no mesh are untouched.
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import { normalise, validate } from '../src/recipe';
import { MESHES } from '../src/recipe-extras';
import '../src/extras';

const PLANTS = join(__dirname, '../../../plants/log');
const read = (id: string) => JSON.parse(readFileSync(join(PLANTS, id, 'recipe.json'), 'utf8'));
const same = (a: ReturnType<typeof grow>, b: ReturnType<typeof grow>) => {
  for (const k of ['bark', 'leaves', 'blades', 'petals'] as const) {
    const x = a.parts[k], y = b.parts[k];
    expect(!!x).toBe(!!y);
    if (x && y) for (const f of ['positions', 'normals', 'uvs', 'indices'] as const) expect(Buffer.from(x[f].buffer).equals(Buffer.from(y[f].buffer))).toBe(true);
  }
};

describe('structure.mesh', () => {
  it('accepts a shipped name and none, rejects anything else', () => {
    const r = read('driftwood-root');
    expect(validate(r)).toEqual([]);
    expect(validate({ ...r, structure: { ...r.structure, mesh: 'none' } })).toEqual([]);
    expect(validate({ ...r, structure: { ...r.structure, mesh: 'driftwood/nothing' } }).length).toBeGreaterThan(0);
    expect(validate({ ...r, structure: { ...r.structure, mesh: 3 } }).length).toBeGreaterThan(0);
  });
  it('defaults to none', () => {
    const r = read('driftwood-root');
    delete r.structure.mesh;
    expect((normalise(r).structure as { mesh?: string }).mesh).toBe('none');
  });
  it('every recipe that names a mesh names a shipped file', () => {
    for (const id of readdirSync(PLANTS)) {
      if (!existsSync(join(PLANTS, id, 'recipe.json'))) continue;
      const m = read(id).structure?.mesh;
      if (m && m !== 'none') {
        expect(MESHES).toContain(m);
        expect(existsSync(join(__dirname, '../../../assets/mesh', `${m}.glb`))).toBe(true);
      }
    }
  });
  it('the grown fallback is the same with or without the field', () => {
    for (const id of ['driftwood', 'driftwood-root', 'driftwood-branch']) {
      const r = read(id), bare = { ...r, structure: { ...r.structure } };
      delete bare.structure.mesh;
      same(grow(normalise(r)), grow(normalise(bare)));
    }
  });
  it('a log naming no mesh grows as before (the field left at none)', () => {
    const r = read('driftwood-root'), bare = { ...r, structure: { ...r.structure } };
    delete bare.structure.mesh;
    same(grow(normalise(bare)), grow(normalise({ ...bare, structure: { ...bare.structure, mesh: 'none' } })));
  });
});
