// A log's broken end (a stepped fracture surface and its splinters) and a mushroom's gills: the splinters finite, with
// unit normals, the same every time and fewer at lower detail, every log under its cap; every gill's lower edge on one
// smooth surface under the cap (the same depth below the underside at the same distance in), so no blade hangs as a tooth.
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import { normalise, type Recipe } from '../src/recipe';
import type { MeshData } from '../src/geometry';
import '../src/extras';

const read = (kind: string) => readdirSync(join(__dirname, '../../../plants', kind)).map((id) => JSON.parse(readFileSync(join(__dirname, '../../../plants', kind, id, 'recipe.json'), 'utf8')) as Recipe);
const tris = (r: Recipe) => Object.values(grow(r).parts).reduce((s, p) => s + (p ? p.indices.length / 3 : 0), 0);

describe('broken log ends', () => {
  const snap = normalise({ version: 1, id: 'snap', name: 'Snap', kind: 'log', seed: 5, structure: { length: 1.2, radius: 0.3, endA: 'broken', endB: 'broken', stubs: 0 } } as unknown as Recipe);
  const torn = (r: Recipe) => { const m = grow(r).parts.petals as MeshData, ids: number[] = []; for (let i = 0; i < m.tint!.length; i++) if (Math.round(m.tint![i] * 10) === 1) ids.push(i); return { m, ids }; };

  it('splinters are finite with unit normals, and stand past the torn bark', () => {
    for (const r of [snap, normalise({ ...snap, structure: { ...snap.structure, hollow: 0.5 } } as Recipe)]) {
      const { m, ids } = torn(r);
      expect(ids.length).toBeGreaterThan(200);
      let reach = 0;
      for (const i of ids) {
        const p = [0, 1, 2].map((k) => m.positions[i * 3 + k]), n = [0, 1, 2].map((k) => m.normals[i * 3 + k]);
        expect(p.concat(n).every(Number.isFinite)).toBe(true);
        expect(Math.abs(Math.hypot(...n) - 1)).toBeLessThan(1e-3);
        reach = Math.max(reach, Math.abs(p[0]));
      }
      // (the log runs along x, 1.2 long: some splinter stands well out past the end ring)
      expect(reach).toBeGreaterThan(0.6 + 0.3 * 0.25);
    }
  });

  it('is deterministic and scales its splinters by detail', () => {
    const a = grow(snap).parts.petals!, b = grow(snap).parts.petals!;
    expect(Buffer.from(a.positions.buffer).equals(Buffer.from(b.positions.buffer))).toBe(true);
    const n = (d: number) => torn(normalise({ ...snap, detail: d } as Recipe)).ids.length;
    expect(n(0.4)).toBeLessThan(n(1));
    expect(n(0.1)).toBeLessThan(n(0.4));
  });

  it('makes slivers several times longer than wide', () => {
    // (each sliver is 14 consecutive torn-wood vertices: two broad faces of four, two narrow ones of three; the first
    // eight are its foot's corners and two tip points; its width the shorter side of its foot, its length the tip's
    // height above the foot)
    const { m, ids } = torn(snap);
    expect(ids.length % 14).toBe(0);
    let ratio = 0, count = 0;
    const P = (i: number) => [0, 1, 2].map((k) => m.positions[i * 3 + k]);
    for (let s = 0; s < ids.length; s += 14) {
      const v = ids.slice(s, s + 14).map(P), foot = v.filter((p) => Math.abs(Math.abs(p[0]) - Math.abs(v[0][0])) < 1e-6);
      const top = Math.max(...v.map((p) => Math.abs(p[0]))) - Math.abs(v[0][0]);
      const ext = (k: number) => Math.max(...foot.map((p) => p[k])) - Math.min(...foot.map((p) => p[k]));
      ratio += top / Math.max(1e-4, Math.min(Math.hypot(ext(1), ext(2)), ...[[0, 1], [0, 3]].map(([a, b]) => Math.hypot(v[a][1] - v[b][1], v[a][2] - v[b][2])))); count++;
    }
    expect(count).toBeGreaterThan(100);
    expect(ratio / count).toBeGreaterThan(2.5);
  });

  it('breaks a rotted end (hollow, mossed) into a crumbled surface with a few fins instead of fresh slivers, and keeps peeled wood in its code', () => {
    // (a rotted end carries its crumbled surface, tint 0.1425 to 0.1495 by its radius; a fresh one none)
    const isCrumb = (t: number) => t > 0.142 && t < 0.15;
    const old = normalise({ ...snap, structure: { ...snap.structure, hollow: 0.5 }, surface: { moss: 0.6 } } as unknown as Recipe);
    const crumb = (r: Recipe) => { const { m, ids } = torn(r); return ids.filter((i) => isCrumb(m.tint![i])).length; };
    const slivers = (r: Recipe) => { const { m, ids } = torn(r); return ids.filter((i) => !isCrumb(m.tint![i])).length; };
    expect(crumb(old)).toBeGreaterThan(50);
    expect(crumb(snap)).toBe(0);
    // (a few remnant fins, each a sliver's 14 vertices, where a fresh break has a brush of slivers)
    expect(slivers(old) % 14).toBe(0);
    expect(slivers(old)).toBeGreaterThan(14 * 2);
    expect(slivers(old) * 4).toBeLessThan(slivers(snap));
    // (the crumbled top's height along the log varies strongly round the rim: notches and shoulders)
    const t0 = torn(old), xs = t0.ids.filter((i) => isCrumb(t0.m.tint![i])).map((i) => Math.abs(t0.m.positions[i * 3]));
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(0.3 * 0.4);
    // (a peeled patch's shell carries its bare-or-bark field in the tint, 0.2 ± 0.045: still code 2 everywhere)
    const m = grow(normalise({ ...snap, structure: { ...snap.structure, peel: 0.45 } } as Recipe)).parts.petals as MeshData;
    const bare = Array.from(m.tint!).filter((x) => x > 0.15 && x < 0.25);
    expect(bare.length).toBeGreaterThan(100);
    expect(bare.some((x) => x < 0.199) && bare.some((x) => x > 0.201)).toBe(true);
  });

  it('keeps every log recipe under the log cap', () => {
    for (const r of read('log')) expect(tris(r)).toBeLessThan(8000);
  });
});

describe('gills', () => {
  const toad = read('fungus').find((r) => r.id === 'toadstool')!;
  const one = normalise({ ...toad, structure: { ...toad.structure, count: 1, irregular: 0, lean: 0 } } as Recipe);

  it('end on one smooth surface below the underside, within the cap', () => {
    const m = grow(one).parts.petals as MeshData, cs = (one.structure as unknown as { capSize: number }).capSize;
    const byU = new Map<string, number[]>(), pts: number[][] = [];
    let first = -1;
    for (let i = 0; i < m.tint!.length; i++) {
      if (Math.round(m.tint![i] * 10) !== 8) continue;
      if (first < 0) first = i;
      if ((i - first) % 2) continue;
      // (gill vertices come in pairs, the underside's point then the blade's lower edge under it)
      const d = Math.hypot(...[0, 1, 2].map((k) => m.positions[i * 3 + k] - m.positions[(i + 1) * 3 + k]));
      pts.push([0, 1, 2].map((k) => m.positions[(i + 1) * 3 + k]));
      // (a short gill's inner end rises to the underside: depth 0, left out)
      if (d > 0) { const k = m.uvs[i * 2].toFixed(4); byU.set(k, [...(byU.get(k) ?? []), d]); }
    }
    expect(byU.size).toBeGreaterThan(5);
    const us = [...byU.keys()].sort((a, b) => +a - +b), depth = us.map((u) => byU.get(u)!);
    // (the same depth at the same distance in, whichever gill)
    for (const ds of depth) expect(Math.max(...ds) - Math.min(...ds)).toBeLessThan(cs * 0.002);
    // (shallow, nothing at the rim, and no step between neighbouring samples)
    const d0 = depth.map((ds) => ds[0]);
    expect(Math.max(...d0)).toBeLessThan(cs * 0.05);
    expect(d0[0]).toBeLessThan(cs * 0.01);
    for (let k = 1; k < d0.length; k++) expect(Math.abs(d0[k] - d0[k - 1])).toBeLessThan(cs * 0.03 * Math.max(0.05, +us[k] - +us[k - 1]) / 0.05);
    // (within the cap's reach from the stem's line)
    const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length, cz = pts.reduce((s, p) => s + p[2], 0) / pts.length;
    for (const p of pts) expect(Math.hypot(p[0] - cx, p[2] - cz)).toBeLessThan(cs * 1.15);
  });

  it('keeps every mushroom recipe under the fungus cap', () => {
    for (const r of read('fungus')) expect(tris(r)).toBeLessThan(6000);
  });
});
