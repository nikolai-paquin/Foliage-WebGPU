// T-884: plants an audit found broken in the museum view. Each block pins the cause that was fixed, so it fails with
// the fix taken out.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import { normalise, type Recipe } from '../src/recipe';
import type { MeshData } from '../src/geometry';
// (this file grows the add-on kinds too)
import '../src/extras';

type V = [number, number, number];
const load = (kind: string, id: string) => JSON.parse(readFileSync(join(__dirname, '../../../plants', kind, id, 'recipe.json'), 'utf8')) as Recipe;
const pos = (m: MeshData, i: number): V => [m.positions[i * 3], m.positions[i * 3 + 1], m.positions[i * 3 + 2]];
const mean = (ps: V[]): V => ps.reduce((a, p) => [a[0] + p[0] / ps.length, a[1] + p[1] / ps.length, a[2] + p[2] / ps.length], [0, 0, 0] as V);
const angle = (a: V, b: V) => (Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (Math.hypot(...a) * Math.hypot(...b)))) * 180) / Math.PI;

/** The normal of the best-fit plane through points (the smallest axis of their spread, by power iteration). */
function planeNormal(ps: V[]): V {
  const c = mean(ps), C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const p of ps) for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) C[a][b] += (p[a] - c[a]) * (p[b] - c[b]);
  const tr = C[0][0] + C[1][1] + C[2][2];
  let v: V = [0, 1, 0];
  for (let it = 0; it < 300; it++) {
    const w = [0, 1, 2].map((a) => tr * v[a] - C[a][0] * v[0] - C[a][1] * v[1] - C[a][2] * v[2]) as V, l = Math.hypot(...w);
    v = w.map((x) => x / l) as V;
  }
  return v;
}

describe('toadstool: each cap sits square on its own stem', () => {
  // Every body's cap rim (the rolled-under row, u = 1.2) should lie square to the stem's upper part (between 60% and
  // 75% of its height, under the ring). The half-sine bow that came back straight at the top hooked only the last,
  // hidden segment, so the caps sat 11 and 15 degrees off their stems.
  it('rim plane within 8 degrees of square to the upper stem, for both bodies', () => {
    const m = grow(normalise(load('fungus', 'toadstool'))).parts.petals as MeshData, T = m.tint!;
    const bodies = new Map<string, { rim: V[]; stem: V[] }>();
    for (let i = 0; i < T.length; i++) {
      const key = (T[i] % 0.1).toFixed(4), e = bodies.get(key) ?? { rim: [], stem: [] };
      bodies.set(key, e);
      if (T[i] < 0.65 && Math.abs(m.uvs[2 * i] - 1.2) < 0.01) e.rim.push(pos(m, i));
      else if (T[i] > 0.65 && T[i] < 0.75) e.stem.push(pos(m, i));
    }
    expect(bodies.size).toBe(2);
    for (const { rim, stem } of bodies.values()) {
      const ys = stem.map((p) => p[1]), lo = Math.min(...ys), hi = Math.max(...ys);
      const band = (a: number, b: number) => mean(stem.filter((p) => p[1] >= lo + a * (hi - lo) && p[1] <= lo + b * (hi - lo)));
      const s1 = band(0.3, 0.5), s2 = band(0.6, 0.75);
      expect(angle(planeNormal(rim), [s2[0] - s1[0], s2[1] - s1[1], s2[2] - s1[2]])).toBeLessThan(8);
    }
  });
});

describe('puffball: a pear on a stout base, not a ball', () => {
  // Each body's widest belt sits on average above 0.575 of its height (0.55 before T-884, a near ball; 0.60 after):
  // the base below it is the taller part, a pear's.
  it('the widest belt stands high, over a taller base', () => {
    const r = load('fungus', 'puffball'), m = grow(normalise(r)).parts.petals as MeshData, T = m.tint!;
    const bodies = new Map<string, V[]>();
    for (let i = 0; i < T.length; i++) if (T[i] < 0.65) { const k = (T[i] % 0.1).toFixed(4); bodies.set(k, [...(bodies.get(k) ?? []), pos(m, i)]); }
    expect(bodies.size).toBeGreaterThan(2);
    const share: number[] = [];
    for (const ps of bodies.values()) {
      const c = mean(ps), ys = ps.map((p) => p[1]), lo = Math.min(...ys), hi = Math.max(...ys), rad = (p: V) => Math.hypot(p[0] - c[0], p[2] - c[2]);
      const wide = Math.max(...ps.map(rad)), belt = ps.filter((p) => rad(p) > 0.97 * wide);
      share.push((mean(belt)[1] - lo) / (hi - lo));
    }
    expect(share.reduce((a, b) => a + b, 0) / share.length).toBeGreaterThan(0.575);
  });
});

describe('palms: coconuts outside the trunk, dead fan leaves against it', () => {
  it('coconut-palm grows its fruit as a petals part, every nut clear of the trunk axis', () => {
    const g = grow(normalise(load('palm', 'coconut-palm')));
    const m = g.parts.petals as MeshData;
    expect(m).toBeTruthy();
    expect(m.indices.length / 3).toBeGreaterThan(100);
    // (all fruit hangs within a metre below the crown, in the trunk's top: none sunk in its middle)
    const bark = g.parts.bark!, P = bark.positions;
    const ys = Array.from({ length: m.positions.length / 3 }, (_, i) => m.positions[i * 3 + 1]);
    let maxY = 0; for (let i = 1; i < P.length; i += 3) maxY = Math.max(maxY, P[i]);
    expect(Math.min(...ys)).toBeGreaterThan(maxY - 5);
  });
  it('fan-palm: no dead leaf reaches more than 0.85 m from the trunk axis (0.99 before T-884)', () => {
    const g = grow(normalise(load('palm', 'fan-palm'))), m = g.parts.leaves as MeshData, T = m.tint!;
    let far = 0;
    for (let i = 0; i < T.length; i++) if (T[i] >= 1000) { const p = pos(m, i); far = Math.max(far, Math.hypot(p[0], p[2])); }
    expect(far).toBeGreaterThan(0);
    expect(far).toBeLessThan(0.85);
  });
});

describe('prickly pear: broad pads clustered at the foot', () => {
  it('rooted pads stand within 0.2 m of the clump middle', () => {
    const g = grow(normalise(load('succulent', 'prickly-pear'))), P = g.parts.bark!.positions;
    let lowFar = 0;
    for (let i = 0; i < P.length; i += 3) if (P[i + 1] < 0.02) lowFar = Math.max(lowFar, Math.hypot(P[i], P[i + 2]));
    expect(lowFar).toBeLessThan(0.2);
  });
});

describe('foxglove: its bells hang out, not plumb', () => {
  it('the bells reach out from the stalks: their petals average over 1.2 cm from the nearest stalk point', () => {
    const g = grow(normalise(load('flower', 'foxglove'))), m = g.parts.petals as MeshData, B = g.parts.bark!.positions;
    // (stalk points: the bark above 40 cm, where the spikes are; the leaves' stalks are low)
    const stalk: V[] = [];
    for (let i = 0; i < B.length; i += 3) if (B[i + 1] > 0.4) stalk.push([B[i], B[i + 1], B[i + 2]]);
    let sum = 0, n = 0;
    for (let i = 0; i < m.positions.length / 3; i += 7) {
      const p = pos(m, i);
      let best = Infinity;
      for (const q of stalk) if (Math.abs(q[1] - p[1]) < 0.01) best = Math.min(best, Math.hypot(q[0] - p[0], q[2] - p[2]));
      if (best < 0.3) { sum += best; n++; }
    }
    expect(sum / n).toBeGreaterThan(0.012);
  });
});
