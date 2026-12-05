// T-974: ground recipes, the floor's layout, the stood plants' placement, the baked ground's JSON, the zip writer and
// the seam measure.
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { crc32, floorLayout, groundAbout, groundFiles, sampleNoise, seamRatio, shareBands, shareWeight, standCell, tileNoise, validateGround, zipStore, GROUND_BYTES, type GroundRecipe } from '../src/ground';

const ROOT = join(__dirname, '../../..');
const grounds = readdirSync(join(ROOT, 'grounds')).filter((d) => existsSync(join(ROOT, 'grounds', d, 'ground.json')));
const load = (id: string) => JSON.parse(readFileSync(join(ROOT, 'grounds', id, 'ground.json'), 'utf8')) as GroundRecipe;
const kindOf = (id: string) => ['litter', 'grass', 'flower', 'fern', 'bush', 'tree', 'log', 'fungus', 'aquatic', 'succulent', 'rock', 'bamboo', 'palm', 'vine'].find((k) => existsSync(join(ROOT, 'plants', k, id, 'recipe.json')));

describe('ground recipes', () => {
  it('every grounds/<id>/ground.json is sound, named by its folder, within the byte budget, and names plants that exist', () => {
    expect(grounds.length).toBeGreaterThanOrEqual(3);
    for (const id of grounds) {
      const g = load(id);
      expect(validateGround(g), id).toEqual([]);
      expect(g.id).toBe(id);
      expect(Buffer.byteLength(JSON.stringify(g))).toBeLessThanOrEqual(GROUND_BYTES);
      for (const s of g.floor.litter) expect(kindOf(s.id), `${id}: ${s.id}`).toBe('litter');
      for (const s of g.cover?.grass ?? []) expect(kindOf(s.id), `${id}: ${s.id}`).toBe('grass');
      for (const s of g.stood ?? []) expect(kindOf(s.id), `${id}: ${s.id}`).toBeTruthy();
    }
  });
  it('the validator names what is wrong', () => {
    const g = load('meadow');
    expect(validateGround({ ...g, span: 0 })).toContain('span: a number in 0.5..32');
    expect(validateGround({ ...g, size: 512 })).toContain('size: 1024 or 2048');
    expect(validateGround({ ...g, floor: { ...g.floor, soil: 'brown' } })).toContain('floor.soil: a colour #rrggbb');
    expect(validateGround({ ...g, stood: [{ id: 'Daisy', density: 1 }] })).toContain('stood[0].id: an id (a-z, 0-9, -)');
    expect(validateGround({ ...g, name: 'x'.repeat(3000) })).toContain(`over ${GROUND_BYTES} bytes`);
  });
});

describe('patch noise and shares', () => {
  it('the noise repeats without a seam and its values are spread evenly', () => {
    const n = 64, v = tileNoise(5, n, 4);
    const sorted = [...v].sort((a, b) => a - b);
    expect(sorted[Math.floor(n * n * 0.25)]).toBeCloseTo(0.25, 2);
    expect(sampleNoise(v, n, 10, 0.3, 2.2)).toBeCloseTo(sampleNoise(v, n, 10, 10.3, -7.8), 6);
  });
  it('the weights sum to 1 everywhere and average to each share', () => {
    const shares = [{ id: 'a', share: 3 }, { id: 'b', share: 1 }, { id: 'c', share: 1 }];
    for (const p of [0, 0.5, 1]) {
      const bands = shareBands(shares, p), mean = [0, 0, 0];
      for (let i = 0; i < 1000; i++) {
        const v = (i + 0.5) / 1000, w = bands.map((b) => shareWeight(b, p, v));
        expect(w.reduce((s, x) => s + x, 0)).toBeCloseTo(1, 9);
        w.forEach((x, k) => { mean[k] += x / 1000; expect(x).toBeLessThanOrEqual(bands[k].most + 1e-9); });
      }
      expect(mean[0]).toBeCloseTo(0.6, 2); expect(mean[1]).toBeCloseTo(0.2, 2); expect(mean[2]).toBeCloseTo(0.2, 2);
    }
  });
});

describe('the floor layout', () => {
  it('lays every piece that crosses an edge again a span over, so the square repeats', () => {
    const g = load('broadleaf-forest-floor'), R = 0.9, span = g.span;
    const pieces = floorLayout(g, () => R);
    const key = (p: { kind: string; index: number; x: number; z: number }) => `${p.kind}:${p.index}:${(((p.x % span) + span) % span).toFixed(5)}:${(((p.z % span) + span) % span).toFixed(5)}`;
    const copies = new Map<string, number>();
    for (const p of pieces) copies.set(key(p), (copies.get(key(p)) ?? 0) + 1);
    for (const p of pieces) {
      const r = (p.kind === 'stone' ? p.scale : R * p.scale) * 1.05, x = ((p.x % span) + span) % span, z = ((p.z % span) + span) % span;
      const want = (x - r < 0 || x + r > span ? 2 : 1) * (z - r < 0 || z + r > span ? 2 : 1);
      expect(copies.get(key(p))).toBeGreaterThanOrEqual(want);
    }
    expect(floorLayout(g, () => R)).toEqual(pieces);
  });
});

describe('stood plants', () => {
  it('a cell gives the same bytes every time, and different cells different plants', () => {
    const g = load('meadow'), land = { height: (x: number, z: number) => 0.1 * x + Math.sin(z) };
    const a = standCell(g, 3, -2, land), b = standCell(g, 3, -2, land), c = standCell(g, 4, -2, land);
    const hash = (cells: typeof a) => createHash('sha1').update(Buffer.concat(cells.flatMap((s) => [s.positions, s.yaw, s.scale, s.seed].map((t) => Buffer.from(t.buffer, t.byteOffset, t.byteLength))))).digest('hex');
    expect(hash(a)).toBe(hash(b));
    expect(hash(a)).not.toBe(hash(c));
    expect(a.length).toBe(g.stood!.length);
    for (const s of a) for (let i = 0; i < s.count; i++) {
      const x = s.positions[i * 3], y = s.positions[i * 3 + 1], z = s.positions[i * 3 + 2];
      expect(x).toBeGreaterThanOrEqual(24); expect(x).toBeLessThanOrEqual(32); expect(z).toBeGreaterThanOrEqual(-16); expect(z).toBeLessThanOrEqual(-8);
      expect(y).toBeCloseTo(land.height(x, z), 4);
    }
    // (about the density asked: daisies at 0.5 a square metre, clumped, over 64 m², within a wide margin)
    const daisies = a[1].count + c[1].count;
    expect(daisies).toBeGreaterThan(10); expect(daisies).toBeLessThan(140);
  });
  it('a host mask keeps a plant out where it is 0', () => {
    const g = load('dune');
    const none = standCell(g, 0, 0, { masks: { shore: () => 0 } }), some = standCell(g, 0, 0, { masks: { shore: () => 1 } });
    expect(none[1].count).toBe(0);
    expect(some[0].count).toBe(none[0].count);
  });
});

describe('the baked ground file', () => {
  it("has Crag's keys and file names", () => {
    const g = load('meadow'), about = groundAbout(g, { size: 1024, heightRange: 0.12, cover: 0.9, meanColour: [0.3, 0.4, 0.2] });
    // (the keys Crag's studio writes, apps/studio/src/ground.ts in the Crag repo, and docs/TERRAIN-ASK-GROUND.md's three)
    for (const k of ['generator', 'kind', 'id', 'size', 'span', 'heightRange', 'pitch', 'stones', 'cover', 'options', 'maps', 'reading']) expect(about).toHaveProperty(k);
    expect(about.kind).toBe('ground');
    expect(about.maps).toEqual({ colour: 'meadow_ground_colour.png', normal: 'meadow_ground_normal.png', orm: 'meadow_ground_orm.png', height: 'meadow_ground_height.png' });
    expect(groundFiles('dune').json).toBe('dune_ground.json');
  });
  it('writes a stored zip a reader can walk', () => {
    expect(crc32(new TextEncoder().encode('hello'))).toBe(0x3610a686);
    const files = [{ name: 'a.txt', data: new TextEncoder().encode('hello') }, { name: 'b.bin', data: new Uint8Array([1, 2, 3]) }];
    const z = zipStore(files), dv = new DataView(z.buffer);
    expect(dv.getUint32(0, true)).toBe(0x04034b50);
    const end = z.length - 22;
    expect(dv.getUint32(end, true)).toBe(0x06054b50);
    expect(dv.getUint16(end + 10, true)).toBe(2);
    const cd = dv.getUint32(end + 16, true);
    expect(dv.getUint32(cd, true)).toBe(0x02014b50);
    // (the second file's data, found through its central record)
    const n1 = dv.getUint16(cd + 28, true), cd2 = cd + 46 + n1, off = dv.getUint32(cd2 + 42, true), nl = dv.getUint16(off + 26, true);
    expect([...z.slice(off + 30 + nl, off + 30 + nl + 3)]).toEqual([1, 2, 3]);
  });
  it('the seam measure is about 1 for a picture that tiles and well above for one that does not', () => {
    const S = 128, v = tileNoise(3, S, 8), tiled = new Uint8Array(S * S * 4), ramp = new Uint8Array(S * S * 4);
    for (let i = 0; i < S * S; i++) for (let c = 0; c < 3; c++) { tiled[i * 4 + c] = v[i] * 255; ramp[i * 4 + c] = ((i % S) / S) * 128 + v[i] * 60; }
    expect(seamRatio(tiled, S)).toBeLessThan(1.4);
    expect(seamRatio(ramp, S)).toBeGreaterThan(4);
  });
});
