import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import type { Recipe } from '@foliage/core';
import { exportPlant, manifestText, parseNumberList, planBatch, runBatch, seedList, GENERATOR } from '../src/index';

const load = (path: string) => JSON.parse(readFileSync(new URL(`../../../plants/${path}/recipe.json`, import.meta.url), 'utf8')) as Recipe;
const daisy = load('flower/daisy');
const grass = load('grass/barley');
const inputs = [{ path: 'a/daisy', recipe: daisy }, { path: 'b/barley', recipe: grass }];

describe('seedList', () => {
  it('a count is the recipe seed and the ones after it', () => expect(seedList('3', 12)).toEqual([12, 13, 14]));
  it('wraps at 2^32', () => expect(seedList('2', 4294967295)).toEqual([4294967295, 0]));
  it('a list is exact, and "7," is one seed', () => { expect(seedList('7,12,40', 1)).toEqual([7, 12, 40]); expect(seedList('7,', 1)).toEqual([7]); });
  it('rejects nonsense', () => {
    for (const bad of ['0', '-1', '1.5', 'x', '1001', '1,1', '1,-2']) expect(() => seedList(bad, 1)).toThrow(/--seeds/);
  });
});

describe('parseNumberList', () => {
  it('reads a list in range', () => expect(parseNumberList('--ages', '0.3, 0.6,1', 0, 1)).toEqual([0.3, 0.6, 1]));
  it('rejects out of range, empty and repeated values', () => {
    for (const bad of ['1.1', '-0.1', '', '0.5,', 'a', '0.5,0.5']) expect(() => parseNumberList('--ages', bad, 0, 1)).toThrow(/--ages/);
  });
});

describe('planBatch', () => {
  it('names carry only the varied parts, in the folder <kind>/<id>', () => {
    const one = planBatch([inputs[0]], {});
    expect(one.map((j) => j.file)).toEqual([`flower/${daisy.id}/${daisy.id}.glb`]);
    const all = planBatch([inputs[0]], { seeds: '2', ages: [0.4, 1], seasons: [0.6] });
    expect(all.map((j) => j.name)).toEqual([0, 1].flatMap((s) => [0.4, 1].map((a) => `${daisy.id}_s${daisy.seed + s}_a${a}_t0.6`)));
    expect(planBatch([inputs[0]], { ages: [0.3] })[0].name).toBe(`${daisy.id}_a0.3`);
  });
  it('the age reaches the recipe; the unvaried season reports the recipe\'s own', () => {
    const [j] = planBatch([inputs[0]], { ages: [0.3] });
    expect(j.recipe.age).toBe(0.3);
    expect(j.recipe.season).toBe(daisy.season);
    expect(j.season).toBe(daisy.season ?? 0.25);
  });
  it('filters by kind and refuses two files with one path', () => {
    expect(planBatch(inputs, {}, ['grass']).map((j) => j.kind)).toEqual(['grass']);
    expect(() => planBatch([inputs[0], inputs[0]], {})).toThrow(/same kind and id/);
  });
  it('is the same plan twice', () => {
    const a = planBatch(inputs, { seeds: '3', ages: [0.4, 1] }).map((j) => [j.file, j.seedOption]);
    expect(planBatch(inputs, { seeds: '3', ages: [0.4, 1] }).map((j) => [j.file, j.seedOption])).toEqual(a);
  });
});

describe('runBatch', () => {
  const hooks = (written: Map<string, Uint8Array>, failOn?: string) => ({
    detail: 0.3,
    async exportJob(job: { recipe: Recipe; seedOption: number | undefined; id: string }) {
      if (failOn && job.id === failOn) throw new Error('boom');
      return { result: await exportPlant(job.recipe, { lods: [0.3], seed: job.seedOption, textures: false }) };
    },
    write: (f: string, b: Uint8Array) => { written.set(f, b); },
  });
  it('writes each file, a manifest with sizes, and is byte-identical on a second run', async () => {
    const jobs = planBatch([inputs[0]], { seeds: '2', ages: [0.5] });
    const w1 = new Map<string, Uint8Array>(), w2 = new Map<string, Uint8Array>();
    const r1 = await runBatch(jobs, hooks(w1), GENERATOR);
    const r2 = await runBatch(jobs, hooks(w2), GENERATOR);
    expect([...w1.keys()].sort()).toEqual(jobs.map((j) => j.file).sort());
    expect(manifestText(r1.manifest)).toBe(manifestText(r2.manifest));
    for (const [f, b] of w1) expect(Buffer.compare(b, w2.get(f)!)).toBe(0);
    expect(r1.manifest.failed).toEqual([]);
    const [a, b] = r1.manifest.files;
    expect(a.bytes).toBe(w1.get(a.file)!.length);
    expect(a.lods[0].triangles).toBeGreaterThan(0);
    expect(a.height).toBeGreaterThan(0);
    expect(a.footprint).toBeGreaterThan(0);
    expect([a.seed, b.seed]).toEqual([daisy.seed, daisy.seed + 1]);
    expect(a.age).toBe(0.5);
    expect(r1.bytes).toBe(a.bytes + b.bytes);
  });
  it('a different seed gives different bytes', async () => {
    const w = new Map<string, Uint8Array>();
    await runBatch(planBatch([inputs[0]], { seeds: '2' }), hooks(w), GENERATOR);
    const [x, y] = [...w.values()];
    expect(Buffer.compare(x, y)).not.toBe(0);
  });
  it('continues past a failure and lists it', async () => {
    const w = new Map<string, Uint8Array>();
    const r = await runBatch(planBatch(inputs, {}), hooks(w, daisy.id), GENERATOR);
    expect(r.manifest.failed).toEqual([{ file: `flower/${daisy.id}/${daisy.id}.glb`, error: 'boom' }]);
    expect(r.manifest.files.map((f) => f.id)).toEqual([grass.id]);
  });
});
