// T-954: the far form's fixes and its test budgets. A baked far form carries each bark vertex's detailed ring
// (`source`) for the adapter's bark bake; a leafy crown's far clusters carry no bark; `farBudget` sets the far form's
// triangle count (1,500 and 2,000 tried) and is deterministic and within the detailed plant's box; the painted far
// form (no `bake`) is as it was, with no source.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { grow, normalise, type Recipe } from '../src/index';
import '../src/extras';
import { growGame } from '../src/game';

const root = fileURLToPath(new URL('../../../plants/', import.meta.url));
const recipe = (kind: string, id: string) => normalise(JSON.parse(readFileSync(`${root}${kind}/${id}/recipe.json`, 'utf8')) as Recipe);
const ids = [['tree', 'ancient-oak'], ['tree', 'weeping-spruce'], ['tree', 'copper-beech'], ['tree', 'cork-oak'], ['tree', 'winter-beech'], ['bush', 'azalea']] as const;

describe('game far form (T-954)', () => {
  it.each(ids)('%s %s: sources, no bark riders on a leafy crown, budgets', (kind, id) => {
    const r = recipe(kind, id), full = grow({ ...r, detail: 1 }), nb = full.parts.bark!.positions.length / 3;
    const far = growGame(r, { level: 'far', quality: 'high', from: full, bake: {} });
    const src = far.parts.bark.source!;
    expect(src.length * 3).toBe(far.parts.bark.positions.length);
    for (const s of src) expect(s >= -1 && s < nb).toBe(true);
    if (!far.look!.bare) for (const m of far.bake!.members.bark ?? []) expect(m).toBe(-1);
    expect(growGame(r, { level: 'far', quality: 'high', from: full }).parts.bark.source).toBeUndefined();
    for (const B of [1500, 2000]) {
      const a = growGame(r, { level: 'far', quality: 'high', from: full, bake: {}, farBudget: B }), b = growGame(r, { level: 'far', quality: 'high', from: full, bake: {}, farBudget: B });
      expect(a.stats.triangles).toBeLessThanOrEqual(B);
      expect(a.stats.triangles).toBeGreaterThan(B * 0.95);
      expect(Buffer.from(a.parts.leaves.positions.buffer).equals(Buffer.from(b.parts.leaves.positions.buffer))).toBe(true);
      expect(Buffer.from(a.parts.bark.positions.buffer).equals(Buffer.from(b.parts.bark.positions.buffer))).toBe(true);
      const D = full.bounds, sl = (k: number) => 0.05 * (D.max[k] - D.min[k]) + 0.05;
      for (let k = 0; k < 3; k++) { expect(a.bounds.min[k]).toBeGreaterThanOrEqual(D.min[k] - sl(k)); expect(a.bounds.max[k]).toBeLessThanOrEqual(D.max[k] + sl(k)); }
    }
  });
});
