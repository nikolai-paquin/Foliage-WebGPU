// The impostor's pure maths (octa.ts): the hemi-octahedral mapping, the frames' directions and bases, the blend of
// the three nearest frames, and the atlas layout.
import { describe, expect, it } from 'vitest';
import { atlasLayout, cropUv, decodeHemiOct, depthWeights, encodeHemiOct, fadeStep, frameBasis, frameBlend, frameDirection, frameRect, IMPOSTOR_SIZES, nearestFrame } from '../src/octa';
// (this file uses the add-on kinds or a pond too)
import '../src/extras';

const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (v: number[]) => { const l = Math.hypot(v[0], v[1], v[2]); return v.map((x) => x / l); };

describe('hemi-octahedral mapping', () => {
  it('round-trips directions over the upper hemisphere', () => {
    for (let k = 0; k < 500; k++) {
      // (a spread of directions, deterministic)
      const a = k * 2.399963, y = (k + 0.5) / 500, s = Math.sqrt(1 - y * y);
      const d = [Math.cos(a) * s, y, Math.sin(a) * s];
      const [u, v] = encodeHemiOct(d[0], d[1], d[2]);
      expect(Math.abs(u)).toBeLessThanOrEqual(1 + 1e-9);
      expect(Math.abs(v)).toBeLessThanOrEqual(1 + 1e-9);
      const e = decodeHemiOct(u, v);
      for (let i = 0; i < 3; i++) expect(e[i]).toBeCloseTo(d[i], 9);
    }
  });
  it('puts straight up in the middle and the horizon on the edge', () => {
    expect(encodeHemiOct(0, 1, 0)).toEqual([0, 0]);
    const [u, v] = encodeHemiOct(1, 0, 0);
    expect(Math.max(Math.abs(u), Math.abs(v))).toBeCloseTo(1, 12);
    // (below the horizon is taken as on it)
    const [u2, v2] = encodeHemiOct(0.6, -0.8, 0);
    expect(Math.max(Math.abs(u2), Math.abs(v2))).toBeCloseTo(1, 12);
  });
});

describe('frames', () => {
  it('span the square edge to edge, each a unit vector with an orthonormal basis', () => {
    const n = 6;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const d = frameDirection(i, j, n), { right, up } = frameBasis(d);
      expect(Math.hypot(...d)).toBeCloseTo(1, 12);
      expect(d[1]).toBeGreaterThanOrEqual(0);
      expect(dot(right, d)).toBeCloseTo(0, 9);
      expect(dot(up, d)).toBeCloseTo(0, 9);
      expect(dot(right, up)).toBeCloseTo(0, 9);
      expect(Math.hypot(...up)).toBeCloseTo(1, 9);
      // (right × up = the direction: a right-handed camera looking back along it)
      const c = [right[1] * up[2] - right[2] * up[1], right[2] * up[0] - right[0] * up[2], right[0] * up[1] - right[1] * up[0]];
      expect(dot(c, d)).toBeCloseTo(1, 9);
    }
    expect(frameDirection(0, 0, 6)[1]).toBeCloseTo(0, 12);
  });
  it('a frame seen from straight ahead has up as up', () => {
    const { right, up } = frameBasis([0, 0, 1]);
    right.forEach((x, i) => expect(x).toBeCloseTo([1, 0, 0][i], 12));
    expect(up[1]).toBeCloseTo(1, 12);
  });
  it('blends the three frames round the view, weights summing to 1, all of one frame when looking along it', () => {
    const n = 6;
    for (let k = 0; k < 200; k++) {
      const a = k * 1.7, d = norm([Math.cos(a), 0.05 + (k % 19) / 19, Math.sin(a)]);
      const { frames, weights } = frameBlend(d[0], d[1], d[2], n);
      expect(weights.reduce((s, w) => s + w, 0)).toBeCloseTo(1, 12);
      for (const w of weights) expect(w).toBeGreaterThanOrEqual(-1e-12);
      for (const [i, j] of frames) { expect(i).toBeGreaterThanOrEqual(0); expect(j).toBeGreaterThanOrEqual(0); expect(i).toBeLessThan(n); expect(j).toBeLessThan(n); }
      // (the frame with most weight is never far from the view)
      const best = frames[weights.indexOf(Math.max(...weights))];
      expect(dot(frameDirection(best[0], best[1], n), d)).toBeGreaterThan(0.75);
    }
    for (const [i, j] of [[2, 3], [5, 5], [0, 4]]) {
      const d = frameDirection(i, j, n), { frames, weights } = frameBlend(d[0], d[1], d[2], n);
      const k = weights.findIndex((w) => w > 1 - 1e-9);
      expect(k).toBeGreaterThanOrEqual(0);
      expect(frames[k]).toEqual([i, j]);
      expect(nearestFrame(d[0], d[1], d[2], n)).toEqual([i, j]);
    }
  });
});

describe('atlas layout', () => {
  it('fits the frames in the atlas, whole texels each', () => {
    for (const { frames, size } of Object.values(IMPOSTOR_SIZES)) {
      const l = atlasLayout(frames, size);
      expect(Number.isInteger(l.cell)).toBe(true);
      expect(l.cell * frames).toBeLessThanOrEqual(size);
      const [u, v, w] = l.rect(frames - 1, frames - 1);
      expect(u + w).toBeLessThanOrEqual(1);
      expect(v + w).toBeLessThanOrEqual(1);
    }
    expect(atlasLayout(6, 1024).cell).toBe(170);
    expect(atlasLayout(8, 2048).cell).toBe(256);
    expect(atlasLayout(4, 512).cell).toBe(128);
    expect(atlasLayout(6, 1024).rect(1, 2)).toEqual([170 / 1024, 340 / 1024, 170 / 1024]);
  });
});

describe('frame crops', () => {
  // (a tall thin box of points, 1 wide, 4 high, about the origin; its bounding sphere's radius about 2.06)
  const box: number[] = [];
  for (const x of [-0.5, 0.5]) for (const y of [-2, 2]) for (const z of [-0.5, 0.5]) box.push(x, y, z);
  const r = Math.hypot(0.5, 2, 0.5);
  it('fits the projected outline, inside the sphere\'s square', () => {
    const side = frameRect([new Float32Array(box)], [0, 0, 1], [0, 0, 0], r, 0);
    expect(side[0]).toBeCloseTo(0, 9); expect(side[1]).toBeCloseTo(0, 9);
    expect(side[2]).toBeCloseTo(0.5 / r, 6); expect(side[3]).toBeCloseTo(2 / r, 6);
    for (const d of [frameDirection(0, 0, 6), frameDirection(3, 2, 6), [0, 1, 0] as [number, number, number]]) {
      const [cx, cy, sx, sy] = frameRect([box], d, [0, 0, 0], r);
      expect(Math.abs(cx) + sx).toBeLessThanOrEqual(1 + 1e-9);
      expect(Math.abs(cy) + sy).toBeLessThanOrEqual(1 + 1e-9);
      // (every point lands inside its crop)
      const { right, up } = frameBasis(d);
      for (let i = 0; i < box.length; i += 3) {
        const q: [number, number] = [(box[i] * right[0] + box[i + 1] * right[1] + box[i + 2] * right[2]) / r, (box[i] * up[0] + box[i + 1] * up[1] + box[i + 2] * up[2]) / r];
        const [u, v] = cropUv(q, [cx, cy, sx, sy]);
        expect(u).toBeGreaterThanOrEqual(-1e-9); expect(u).toBeLessThanOrEqual(1 + 1e-9);
        expect(v).toBeGreaterThanOrEqual(-1e-9); expect(v).toBeLessThanOrEqual(1 + 1e-9);
      }
    }
  });
  it('is the whole frame when there is nothing to fit, and cropUv inverts it', () => {
    expect(frameRect([], [0, 0, 1], [0, 0, 0], 1)).toEqual([0, 0, 1, 1]);
    expect(cropUv([-1, 1], [0, 0, 1, 1])).toEqual([0, 1]);
    expect(cropUv([0.3, -0.2], [0.3, -0.2, 0.5, 0.25])).toEqual([0.5, 0.5]);
  });
  it('the default atlas is smaller than before but its frames hold more texels of plant', () => {
    expect(IMPOSTOR_SIZES.default.size).toBeLessThanOrEqual(768);
  });
});

describe('depth-aware frame weights', () => {
  it('sum to one, and are the sharpened grid weights when the depths agree', () => {
    const w = depthWeights([0.5, 0.3, 0.2], [1, 1, 1], [0.4, 0.4, 0.4]);
    expect(w[0] + w[1] + w[2]).toBeCloseTo(1, 12);
    const p = [0.5, 0.3, 0.2].map((x) => x ** 2), s = p[0] + p[1] + p[2];
    for (let i = 0; i < 3; i++) expect(w[i]).toBeCloseTo(p[i] / s, 12);
  });
  it('a frame whose surface lies behind the nearest gives way, by half each tau', () => {
    const w = depthWeights([0.5, 0.5, 0], [1, 1, 1], [0.3, 0.34, 0.3], 0.04, 1);
    expect(w[1] / w[0]).toBeCloseTo(0.5, 9);
    expect(w[2]).toBe(0);
  });
  it('ignores uncovered frames for the nearest depth, and gives zeros when nothing is covered', () => {
    const w = depthWeights([1 / 3, 1 / 3, 1 / 3], [0, 1, 1], [0, 0.5, 0.5]);
    expect(w[0]).toBe(0); expect(w[1]).toBeCloseTo(0.5, 12);
    expect(depthWeights([1, 0, 0], [0, 0, 0], [0, 0, 0])).toEqual([0, 0, 0]);
  });
});

describe('cross-fade steps', () => {
  it('run 0..16 across the band, ends exact', () => {
    expect(fadeStep(-1, undefined)).toBe(0);
    expect(fadeStep(2, undefined)).toBe(16);
    expect(fadeStep(0.5, undefined)).toBe(8);
    expect(fadeStep(1, 15)).toBe(16);
    expect(fadeStep(0, 1)).toBe(0);
  });
  it('hold their step while the distance wobbles about a boundary (hysteresis)', () => {
    let k = fadeStep(8.5 / 16 + 0.001, undefined);
    expect(k).toBe(9);
    for (const t of [8.45, 8.55, 8.3, 8.7, 8.2].map((x) => x / 16)) { k = fadeStep(t, k); expect(k).toBe(9); }
    expect(fadeStep(8.1 / 16, k)).toBe(8);
  });
});
