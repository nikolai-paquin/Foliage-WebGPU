import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { LEAF_SHAPES, paintLeafAtlas } from '../src/atlas';

// The split leaf (foliage.leafShape 'split', T-908): a heart blade with slots cut in from the margin between the side
// veins, and with foliage.leaflets rows of holes along the midrib (Monstera deliciosa); deeper slots by serration.
const opts = (o: Record<string, unknown> = {}) => ({ size: 256, seed: 5, shape: 'split', aspect: 0.8, serration: 0.55, lobes: 7, colour: '#2a5a2a', variation: 0.3, look: { leaflets: 1 }, ...o });
// (alpha of single cell 0, at cell units x, y; the atlas rows run from v = 0)
const alphaAt = (a: { colour: Uint8Array }, x: number, y: number, C = 64) => a.colour[(Math.floor(y * C) * 256 + Math.floor(x * C)) * 4 + 3];

describe('split leaf', () => {
  it('is in the shape list, deterministic, and paints only from its own options', () => {
    expect(LEAF_SHAPES).toContain('split');
    const a = paintLeafAtlas(opts()), b = paintLeafAtlas(opts());
    expect(Buffer.from(a.colour).equals(Buffer.from(b.colour))).toBe(true);
    expect(Buffer.from(a.normal).equals(Buffer.from(b.normal))).toBe(true);
  });

  it('has slots: a line up the blade beside the midrib crosses the margin many times', () => {
    const a = paintLeafAtlas(opts({ look: {} }));
    for (const x of [0.3, 0.7]) {
      let flips = 0, prev = alphaAt(a, x, 0.2) > 127;
      for (let y = 0.2; y < 0.9; y += 1 / 64) { const on = alphaAt(a, x, y) > 127; if (on !== prev) flips++; prev = on; }
      expect(flips).toBeGreaterThanOrEqual(8); // (at least four slots crossed on this side)
    }
  });

  it('has holes near the midrib with leaflets, none without', () => {
    const count = (a: { colour: Uint8Array }) => { let n = 0; for (let y = 0.3; y < 0.75; y += 1 / 64) for (let x = 0.4; x < 0.6; x += 1 / 64) if (Math.abs(x - 0.5) > 0.03 && alphaAt(a, x, y) < 64) n++; return n; };
    expect(count(paintLeafAtlas(opts({ look: {} })))).toBe(0);
    expect(count(paintLeafAtlas(opts()))).toBeGreaterThan(10);
  });

  it('leaves every other shape\'s atlas as it was', () => {
    // (pinned from the painter before the split leaf was added, git HEAD 9160b60; leaflets passed too, which a simple leaf ignores)
    const h = createHash('sha1');
    for (let s = 0; s < 21; s++) for (const lobes of [0, 7]) { const a = paintLeafAtlas({ size: 64, seed: 3 + s, shape: s, aspect: 0.7, serration: 0.4, lobes, colour: '#4f7a32', variation: 0.4, look: { edge: 'serrate', blemish: 0.5, leaflets: 2 } }); h.update(a.colour).update(a.normal); }
    expect(h.digest('hex').slice(0, 12)).toBe('080d94cf2257');
  }, 60000);
});
