// T-983: the plants added for the new grounds (wet, shore, open land, fields, gardens): each valid, under 2 KB,
// inside its kind's triangle budget (scripts/gate.mjs TRIANGLES) and 3 draw calls, grown the same twice, and quick.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow, normalise, validate, PART_NAMES, type Recipe } from '../src/index';
import '../src/extras';

const ROOT = join(__dirname, '../../../plants');
export const T983_PLANTS = [
  'flower/rosebay-willowherb', 'flower/sea-lavender', 'succulent/glasswort', 'flower/sea-kale', 'flower/yellow-horned-poppy', 'litter/shell-scatter',
];
const TRIANGLES: Record<string, number> = { grass: 40000, fern: 30000, flower: 20000, litter: 30000, bush: 30000, succulent: 20000, fungus: 6000, log: 8000 };

describe('T-983 new ground plants', () => {
  for (const path of T983_PLANTS) {
    it(path, () => {
      const text = readFileSync(join(ROOT, path, 'recipe.json'), 'utf8');
      expect(Buffer.byteLength(JSON.stringify(JSON.parse(text)))).toBeLessThanOrEqual(2048);
      const r = JSON.parse(text) as Recipe;
      expect(validate(r)).toEqual([]);
      const n = normalise(r), a = grow({ ...n, detail: 1 }), b = grow({ ...n, detail: 1 });
      expect(a.stats.triangles).toBeGreaterThan(0);
      expect(a.stats.triangles).toBeLessThanOrEqual(TRIANGLES[r.kind]);
      expect(PART_NAMES.filter((p) => a.parts[p]).length).toBeLessThanOrEqual(3);
      for (const p of PART_NAMES) if (a.parts[p]) expect(Buffer.from(a.parts[p]!.positions.buffer).equals(Buffer.from(b.parts[p]!.positions.buffer))).toBe(true);
      let best = Infinity;
      for (let i = 0; i < 5; i++) { const t0 = performance.now(); grow({ ...n, detail: 1 }); best = Math.min(best, performance.now() - t0); }
      expect(best).toBeLessThanOrEqual(150);
    });
  }
});
