// T-1008: the club-rush's head (`clusterHead`): round brown spikelets on a round stem, rigid, small at every detail
// the ground cover grows it at, deterministic and within its triangle count; other grasses unchanged by the field at 0.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import { normalise, validate, type Recipe } from '../src/recipe';

const ROOT = join(__dirname, '../../..');
const plant = (id: string) => JSON.parse(readFileSync(join(ROOT, 'plants/grass', id, 'recipe.json'), 'utf8')) as Recipe;
const at = (id: string, detail: number, more: Record<string, unknown> = {}) => { const r = plant(id); return normalise({ ...r, detail, structure: { ...(r as { structure: object }).structure, ...more } } as unknown as Recipe); };
const bytes = (r: Recipe) => Object.values(grow(r).parts).map((p) => (p ? Buffer.from(p.positions.buffer).toString('base64') + Buffer.from(p.wind.buffer).toString('base64') : '')).join('|');

describe('club-rush head (T-1008)', () => {
  it('valid and the same every time', () => {
    expect(validate(plant('club-rush'))).toEqual([]);
    expect(bytes(at('club-rush', 1))).toBe(bytes(at('club-rush', 1)));
  });
  for (const d of [1, 0.6, 0.3, 0.1]) it(`detail ${d}: the head round, small, rigid and within the triangle budget`, () => {
    const p = grow(at('club-rush', d)).parts.blades!;
    expect(p.indices.length / 3).toBeLessThanOrEqual(d === 1 ? 12000 : 8000);
    // (the spikelets: runs of 20 vertices (5 sides × 4 rows; 15 under detail 0.45), u 2.5; each closed, under 3 cm across)
    const V = d >= 0.45 ? 20 : 15;
    const head: number[] = [];
    for (let i = 0; i < p.uvs.length / 2; i++) if (p.uvs[2 * i] === 2.5) head.push(i);
    expect(head.length).toBeGreaterThan(0);
    expect(head.length % V).toBe(0);
    for (const i of head) expect(p.wind[4 * i + 3]).toBe(0);
    for (let k = 0; k < head.length; k += V) {
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (let j = head[k]; j < head[k] + V; j++) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], p.positions[3 * j + a]); hi[a] = Math.max(hi[a], p.positions[3 * j + a]); }
      for (let a = 0; a < 3; a++) expect(hi[a] - lo[a]).toBeLessThan(0.03);
    }
  });
  it('the field at 0 leaves the cattail and reeds byte-identical', () => {
    for (const id of ['cattail', 'reeds']) expect(bytes(at(id, 1, { clusterHead: 0 }))).toBe(bytes(at(id, 1)));
  });
});
