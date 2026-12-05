// The view-dependent mask (cluster-inner.ts directionMasks, T-1142): deterministic, 24 bits a word (exact in a float),
// bins covering the sphere, and the safe rule never stricter than the unsafe one.
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { grow, type Recipe } from '../src/index';
import { buildClusters } from '../src/cluster';
import { directionMasks, MASK_BINS, MASK_WORD_BITS, maskBin, maskHas, sphereDirections } from '../src/cluster-inner';

const recipe = (id: string) => JSON.parse(readFileSync(new URL(`../../../plants/${id}/recipe.json`, import.meta.url), 'utf8')) as Recipe;

describe('direction masks', () => {
  const r = recipe('bush/hazel'), plant = buildClusters(r, grow({ ...r, detail: 1 }), { instanced: true });

  test('every bin is reached and bins stay in range', () => {
    const d = sphereDirections(4000), hit = new Set<number>();
    for (let i = 0; i < 4000; i++) { const b = maskBin(d[i * 3], d[i * 3 + 1], d[i * 3 + 2]); expect(b).toBeGreaterThanOrEqual(0); expect(b).toBeLessThan(MASK_BINS); hit.add(b); }
    expect(hit.size).toBe(MASK_BINS);
    expect(maskBin(0, 1, 0)).toBe(MASK_BINS - MASK_BINS / 4); // (straight up: the top band, sector 0)
  });

  test('deterministic, and each word fits 24 bits', () => {
    const a = directionMasks(plant), b = directionMasks(plant);
    expect(Buffer.from(a.buffer).equals(Buffer.from(b.buffer))).toBe(true);
    for (const w of a) expect(w).toBeLessThan(2 ** MASK_WORD_BITS);
  });

  test('the safe rule sets every bit the unsafe one does', () => {
    const safe = directionMasks(plant), raw = directionMasks(plant, { rho: 0 });
    for (let i = 0; i < safe.length; i++) expect((safe[i] & raw[i]) >>> 0).toBe(raw[i]);
    // (and a cluster on the crown's outside is seen from somewhere)
    let any = 0;
    for (let c = 0; c < safe.length / 2; c++) for (let k = 0; k < MASK_BINS; k++) if (maskHas(safe[c * 2], safe[c * 2 + 1], k)) { any++; break; }
    expect(any).toBe(safe.length / 2);
  });
}, 60000);
