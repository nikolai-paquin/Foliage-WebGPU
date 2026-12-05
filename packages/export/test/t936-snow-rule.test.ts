// T-936: the exporter's snow (snow.ts, colour.ts) against the studio's (three's glsl/snow.ts and materials.ts), read
// out of the studio's own source so the numbers are never written down twice: fwSnow is evaluated from its GLSL text,
// and every number of fwSnowLay's colour line and of the cover tests snowLeaf, snowThin and snowBark must be the
// exporter's, block by block. When the studio's snow changes, this fails until the exporter's copy is brought along.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { BARK, BARK_SNOW_SHARE, fwSnow, LAY, layColour, LEAF, LEAF_SNOW_SHARE, partSnow, snowCover, splitSnow, THIN, THIN_SNOW_SHARE, WINTER } from '../src/snow';
import { grow } from '@foliage/core';
import type { MeshData, Recipe } from '@foliage/core';

const read = (p: string) => readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8');
const snowGlsl = read('packages/three/src/glsl/snow.ts'), materials = read('packages/three/src/materials.ts');
// (number literals in a text, as numbers, sorted; as scripts/test/engines.test.mjs reads the engine shaders)
const literals = (text: string) => [...text.matchAll(/(?<![\w.])\d+\.?\d*(?:e-?\d+)?(?![\w])/g)].map((m) => Number(m[0])).sort((a, b) => a - b);
const flat = (o: object): number[] => Object.values(o).flatMap((v) => (Array.isArray(v) ? v : typeof v === 'object' ? flat(v) : [v]));
const sorted = (a: number[]) => [...a].sort((x, y) => x - y);
const block = (name: string) => {
  const m = materials.match(new RegExp(`const ${name} = /\\* glsl \\*/ \`([\\s\\S]*?)\``));
  if (!m) throw new Error(`${name} not found in materials.ts`);
  return m[1];
};
const smoothstep = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

describe('the exporter snow against the studio source', () => {
  it('fwSnow: the studio text, run as written, gives the exporter cover everywhere', () => {
    const body = snowGlsl.match(/float fwSnow\(float up, float n\) \{([\s\S]*?)\n\}/)![1].replace(/gSnowN = n;/, '').replace(/\bfloat /g, 'let ');
    const studio = new Function('up', 'n', 'uSnow', 'smoothstep', 'mix', body) as (u: number, n: number, s: number, f: typeof smoothstep, g: typeof mix) => number;
    let worst = 0;
    for (let s = 0; s <= 1.0001; s += 0.05) for (let u = -1; u <= 1.0001; u += 0.05) for (let n = 0; n <= 1.0001; n += 0.1) worst = Math.max(worst, Math.abs(studio(u, n, s, smoothstep, mix) - fwSnow(u, n, s)));
    expect(worst).toBeLessThan(1e-12);
  });
  it('fwSnowLay colour: the same numbers', () => {
    const line = snowGlsl.match(/void fwSnowLay[\s\S]*?\n(\s*c = mix\(c, [^\n]*)/)![1];
    // (beyond LAY: the 1 of the noise's (0.8 + 0.35 n) is LAY.noise; nothing else in the line is a number)
    expect(literals(line)).toEqual(sorted(flat(LAY)));
    expect(layColour(1, 0.5)[2]).toBeCloseTo(0.54 * (0.8 + 0.35 * 0.5) * 1.12, 12);
  });
  it('snowLeaf, snowThin, snowBark: the same numbers', () => {
    // (structural numbers of the GLSL with no counterpart: a direction's w of 0.0, and the 1.0 of `1.0 - s` or of
    // mixing the cavity toward 1)
    expect(literals(block('snowLeaf'))).toEqual(sorted([...flat(LEAF), 0, 1]));
    expect(literals(block('snowThin'))).toEqual(sorted([...flat(THIN), 0, 1]));
    expect(literals(block('snowBark'))).toEqual(sorted([...flat(BARK), 1]));
  });
  it('a deciduous crown in winter: the same season and scale', () => {
    const m = materials.match(/\(recipe\.season \?\? 0\) > ([\d.]+) \? ([\d.]+) : 1/)!;
    expect([Number(m[1]), Number(m[2])]).toEqual([WINTER.season, WINTER.leaf]);
    const r = (season: number, evergreen: boolean) => ({ season, foliage: { evergreen } }) as unknown as Recipe;
    expect(partSnow(r(0.9, false), 'leaf', 1)).toBeCloseTo(0.12, 12);
    expect(partSnow(r(0.9, true), 'leaf', 1)).toBe(1);
    expect(partSnow(r(0.9, false), 'bark', 1)).toBe(1);
    expect(partSnow(r(0.5, false), 'leaf', 1)).toBe(1);
  });
  it('a laden fall whitens a 50-degree bark face that a light one leaves bare', () => {
    // (one triangle tilted 50 degrees from level: its normal's up is cos 50 = 0.64)
    const c = Math.cos((50 * Math.PI) / 180), s = Math.sin((50 * Math.PI) / 180);
    const m = { positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, s, -c]), normals: new Float32Array([0, c, s, 0, c, s, 0, c, s]), indices: new Uint32Array([0, 1, 2]), uvs: new Float32Array(6), occlusion: new Float32Array([1, 1, 1]) } as unknown as MeshData;
    expect(snowCover(m, 'bark', 1)[0]).toBeGreaterThan(0.95);
    expect(snowCover(m, 'bark', 0.4)[0]).toBeLessThan(0.05);
  });
  it('calibration: the area each rule takes is a set share of the rule mean cover, below the full mean', () => {
    // (measured against the studio's pictures, T-936: leaf cards 0.11, blades and petals 0.6, bark 0.45)
    for (const f of [LEAF_SNOW_SHARE, THIN_SNOW_SHARE, BARK_SNOW_SHARE]) { expect(f).toBeGreaterThan(0.05); expect(f).toBeLessThan(1); }
    expect(LEAF_SNOW_SHARE).toBeLessThan(0.25);
    // (a snowy spruce's leaf snow by area: about LEAF_SNOW_SHARE of the rule's mean cover, not the whole of it)
    const r = JSON.parse(readFileSync(new URL('../../../plants/tree/snowy-spruce/recipe.json', import.meta.url), 'utf8')) as Recipe;
    const m = grow({ ...r, detail: 0.3 }).parts.leaves!, sp = splitSnow(m, 'leaf', 0.8), c = snowCover(m, 'leaf', 0.8);
    const area = (ix: Uint32Array) => { let t = 0; for (let k = 0; k < ix.length; k += 3) { const P = m.positions, a = ix[k] * 3, b = ix[k + 1] * 3, d = ix[k + 2] * 3; t += 0.5 * Math.hypot((P[b + 1] - P[a + 1]) * (P[d + 2] - P[a + 2]) - (P[b + 2] - P[a + 2]) * (P[d + 1] - P[a + 1]), (P[b + 2] - P[a + 2]) * (P[d] - P[a]) - (P[b] - P[a]) * (P[d + 2] - P[a + 2]), (P[b] - P[a]) * (P[d + 1] - P[a + 1]) - (P[b + 1] - P[a + 1]) * (P[d] - P[a])); } return t; };
    let mean = 0; for (let k = 0; k < c.length; k++) mean += c[k] * area(m.indices.subarray(k * 3, k * 3 + 3));
    const got = area(sp.snow) / mean;
    expect(got).toBeGreaterThan(LEAF_SNOW_SHARE * 0.7);
    expect(got).toBeLessThan(LEAF_SNOW_SHARE * 1.3);
  });
});
