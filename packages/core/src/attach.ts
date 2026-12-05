// Shared pieces for rocks, logs and mushrooms: a smooth seeded noise, and points picked over a grown mesh's surface
// (where a bracket fungus, and later moss or a vine, attaches to a host).
import type { MeshData } from './geometry';
import { createRandom, type Random } from './random';
import { cross, dot, norm, type V } from './kit';

/**
 * A smooth seeded noise in 3D, about −1..1: a sum of `n` plane waves in random directions, each octave twice the
 * frequency and half the amplitude of the one before (a spectral-synthesis noise after Perlin, "An Image
 * Synthesizer", SIGGRAPH 1985; plane waves rather than a lattice, so it is a few lines and has no grid).
 */
export function waves(rng: Random, n = 9, octaves = 3): (x: number, y: number, z: number) => number {
  const w: number[] = [];
  for (let o = 0; o < octaves; o++) for (let k = 0; k < n; k++) {
    const d = norm([rng.gaussian(), rng.gaussian(), rng.gaussian()]), f = Math.pow(2, o) * rng.range(0.8, 1.25);
    w.push(d[0] * f, d[1] * f, d[2] * f, rng.float() * 6.283, Math.pow(0.5, o) / Math.sqrt(n * 0.5));
  }
  return (x, y, z) => {
    let s = 0;
    for (let i = 0; i < w.length; i += 5) s += w[i + 4] * Math.sin(w[i] * x + w[i + 1] * y + w[i + 2] * z + w[i + 3]);
    return s / 1.6;
  };
}

/** A point on a mesh's surface: where, its (interpolated) normal, and the triangle it lies on. */
export interface SurfacePoint { p: V; n: V; tri: number }

/**
 * `count` points spread over a mesh's surface, each triangle chosen by its area (so the spread is even), the place on
 * it uniform (Turk, "Generating Random Points in Triangles", Graphics Gems, 1990), kept only where `filter` (given the
 * point and its normal) says so; up to 30 tries a point. Seeded: the same mesh, seed and count give the same points.
 */
export function surfacePoints(mesh: MeshData, seed: number, count: number, filter?: (p: V, n: V) => boolean): SurfacePoint[] {
  const P = mesh.positions, N = mesh.normals, I = mesh.indices, nt = I.length / 3, rng = createRandom(seed).fork('surface');
  const at = (i: number, a: Float32Array): V => [a[i * 3], a[i * 3 + 1], a[i * 3 + 2]];
  const sum = new Float64Array(nt);
  let total = 0;
  for (let t = 0; t < nt; t++) {
    const a = at(I[t * 3], P), b = at(I[t * 3 + 1], P), c = at(I[t * 3 + 2], P);
    const e = cross([b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]);
    total += Math.sqrt(dot(e, e)) / 2;
    sum[t] = total;
  }
  const out: SurfacePoint[] = [];
  for (let tries = 0; out.length < count && tries < count * 30 && total > 0; tries++) {
    const x = rng.float() * total;
    let lo = 0, hi = nt - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (sum[m] < x) lo = m + 1; else hi = m; }
    let u = rng.float(), v = rng.float();
    if (u + v > 1) { u = 1 - u; v = 1 - v; }
    const w = 1 - u - v, ids = [I[lo * 3], I[lo * 3 + 1], I[lo * 3 + 2]];
    const mix = (a: Float32Array): V => [0, 1, 2].map((k) => w * a[ids[0] * 3 + k] + u * a[ids[1] * 3 + k] + v * a[ids[2] * 3 + k]) as V;
    const p = mix(P), n = norm(mix(N));
    if (!filter || filter(p, n)) out.push({ p, n, tri: lo });
  }
  return out;
}
