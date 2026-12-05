// T-1014: floor.drift (validated, defaults), each litter piece's rank (shared with its wrapped copies, from its own
// stream so the layout is unchanged by it), and the larger clumps above floor.clump 0.6.
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { floorLayout, validateGround, GROUND_DEFAULTS, type GroundRecipe } from '../src/ground';

const ROOT = join(__dirname, '../../..');
const ground = (id: string) => JSON.parse(readFileSync(join(ROOT, 'grounds', id, 'ground.json'), 'utf8')) as GroundRecipe;

describe('floor.drift (T-1014)', () => {
  it('validates its fields and has defaults on', () => {
    const g = ground('moor');
    expect(validateGround({ ...g, floor: { ...g.floor, drift: { amount: 0.5, hue: 0.1, colours: ['#112233', '#445566'] } } })).toEqual([]);
    expect(validateGround({ ...g, floor: { ...g.floor, drift: { amount: 2 } } }).join()).toContain('floor.drift.amount');
    expect(validateGround({ ...g, floor: { ...g.floor, drift: { colours: ['#1', '#2', '#3'] } } }).join()).toContain('floor.drift.colours');
    expect(GROUND_DEFAULTS.driftAmount).toBeGreaterThan(0); expect(GROUND_DEFAULTS.driftHue).toBeGreaterThan(0);
  });

  it('every ground still validates', () => {
    for (const id of readdirSync(join(ROOT, 'grounds'))) expect(validateGround(ground(id)), id).toEqual([]);
  });
});

describe('piece ranks (T-1014)', () => {
  it('every litter piece has a rank in 0..1, its wrapped copies the same, deterministic', () => {
    const g = ground('savanna'), a = floorLayout(g, () => 0.3), b = floorLayout(g, () => 0.3);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    const byTone = new Map<string, number>();
    for (const p of a) {
      if (p.kind !== 'litter') continue;
      expect(p.rank).toBeGreaterThanOrEqual(0); expect(p.rank).toBeLessThan(1);
      const k = `${p.tone}`;
      if (byTone.has(k)) expect(byTone.get(k)).toBe(p.rank); else byTone.set(k, p.rank!);
    }
  });

  it('above clump 0.6 a minor litter gathers in fewer, larger clumps', () => {
    const g = ground('conifer-forest'), at = (c: number) => floorLayout({ ...g, floor: { ...g.floor, clump: c } }, () => 0.3).filter((p) => p.kind === 'litter' && p.index === 2 && p.x >= 0 && p.x < g.span && p.z >= 0 && p.z < g.span);
    // (the mean distance to the nearest piece of the same litter shrinks as the pieces gather)
    const nn = (ps: ReturnType<typeof at>) => ps.reduce((s, p) => s + Math.min(...ps.filter((q) => q !== p).map((q) => Math.hypot(Math.min(Math.abs(p.x - q.x), g.span - Math.abs(p.x - q.x)), Math.min(Math.abs(p.z - q.z), g.span - Math.abs(p.z - q.z))))), 0) / ps.length;
    expect(nn(at(1))).toBeLessThan(nn(at(0)));
  });
});
