// T-940: the game tier's 'high' quality for every tree and bush recipe, from the recipe alone. A deterministic sample
// (every sixth plant by id, trees and bushes, plus the hard kinds named below) grows without throwing, within its
// ceilings (gameBudget), in two parts, and stands where the detailed plant stands: height within 8 % or 5 cm, width
// within 12 % or 10 cm. The full sweep of all 214 is a script (see the T-940 note); this keeps the unit phase fast.
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { grow, normalise, type Recipe } from '../src/index';
import '../src/extras';
import { gameBudget, growGame, type GameGeometry } from '../src/game';

const root = fileURLToPath(new URL('../../../plants/', import.meta.url));
const all = ['tree', 'bush'].flatMap((k) => readdirSync(root + k).sort().map((id) => [k, id] as const));
const hard = ['norway-spruce', 'winter-beech', 'dead-snag', 'willow', 'fallen-oak', 'privet-hedge', 'cherry-blossom', 'banyan'];
const sample = all.filter(([, id], i) => i % 6 === 0 || hard.includes(id));
// (a fallen tree's detailed box takes in its upturned root plate, a solid the game form leaves out; stag-oak's far form
// keeps fewer of its dead limbs)
const wide = (id: string, level: string) => id.startsWith('fallen-') || id === 'windthrown-spruce' || (id === 'stag-oak' && level === 'far');
const box = (b: GameGeometry['bounds']) => ({ h: b.max[1] - b.min[1], w: Math.max(b.max[0] - b.min[0], b.max[2] - b.min[2]) });
const arrays = (g: GameGeometry) => Object.values(g.parts).flatMap((m) => Object.values(m).filter((a) => (a as Float32Array)?.buffer)) as Float32Array[];

describe('game tier, high, every tree and bush (T-940)', () => {
  it.each(sample)('%s %s: no throw, ceilings, two parts, bounds', (kind, id) => {
    const r = normalise(JSON.parse(readFileSync(`${root}${kind}/${id}/recipe.json`, 'utf8')) as Recipe);
    const full = grow({ ...r, detail: 1 }), d = box(full.bounds), cap = gameBudget(r);
    for (const level of ['near', 'far'] as const) {
      const g = growGame(r, { level, quality: 'high', from: full }), b = box(g.bounds);
      expect(g.stats.triangles).toBeLessThanOrEqual(cap[level]);
      expect(Object.keys(g.parts).length).toBeLessThanOrEqual(2);
      expect(Math.abs(b.h - d.h)).toBeLessThanOrEqual(Math.max(0.08 * d.h, 0.05) * (wide(id, level) ? 2 : 1));
      if (!wide(id, level)) expect(Math.abs(b.w - d.w)).toBeLessThanOrEqual(Math.max(0.12 * d.w, 0.1));
      for (const m of Object.values(g.parts)) expect([...m.positions].every(Number.isFinite)).toBe(true);
    }
  });

  it('is deterministic on a conifer and a bare tree', () => {
    for (const id of ['norway-spruce', 'winter-beech']) {
      const r = JSON.parse(readFileSync(`${root}tree/${id}/recipe.json`, 'utf8')) as Recipe;
      const a = arrays(growGame(r, { level: 'far', quality: 'high' })), b = arrays(growGame(r, { level: 'far', quality: 'high' }));
      a.forEach((x, i) => expect(Buffer.from(x.buffer).equals(Buffer.from(b[i].buffer))).toBe(true));
    }
  });

  it('budgets bushes below trees, small and sheared bushes lower still', () => {
    expect(gameBudget({ kind: 'tree' } as Recipe)).toEqual({ near: 5500, far: 550 });
    expect(gameBudget({ kind: 'bush', structure: { height: 2 } } as unknown as Recipe)).toEqual({ near: 2500, far: 300 });
    expect(gameBudget({ kind: 'bush', structure: { height: 2, envelope: 'hedge' } } as unknown as Recipe)).toEqual({ near: 1500, far: 200 });
  });
});
