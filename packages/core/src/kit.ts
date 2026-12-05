// Small shared pieces for the low plants (grass, ferns, flowers): vector helpers on plain tuples, a tube along a
// sampled centre line, a leaf card on the leaf atlas, and a curved strip (a grid of rows along, columns across)
// whose normals come from its own shape.
import type { MeshBuilder } from './geometry';

/** The leaf atlas is a grid of LEAF_ATLAS_GRID × LEAF_ATLAS_GRID cells, the LEAF_SINGLE_GRID square of them at its
 * corner single leaves (see tree.ts). */
export const LEAF_ATLAS_GRID = 4, LEAF_SINGLE_GRID = 2;

export type V = [number, number, number];
export const UP: V = [0, 1, 0];
export const add = (a: V, b: V, k = 1): V => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
export const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: V, k: number): V => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a: V) => Math.hypot(a[0], a[1], a[2]);
export const norm = (a: V, fallback: V = UP): V => { const l = len(a); return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : fallback; };
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
export const smooth = (e0: number, e1: number, x: number) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
export const RAD = Math.PI / 180;
/** The golden angle, 137.5° (Vogel 1979). */
export const GOLDEN = 137.507764 * RAD;

/** v turned by angle a about the unit axis k (Rodrigues' rotation formula). */
export function rotate(v: V, k: V, a: number): V {
  const c = Math.cos(a), s = Math.sin(a), kv = cross(k, v), d = dot(k, v) * (1 - c);
  return [v[0] * c + kv[0] * s + k[0] * d, v[1] * c + kv[1] * s + k[1] * d, v[2] * c + kv[2] * s + k[2] * d];
}
/** Some unit vector at right angles to unit d. */
export const perpendicular = (d: V): V => norm(cross(d, Math.abs(d[1]) < 0.9 ? UP : [1, 0, 0]));

/** Wind (x, y, z, w) for one vertex. */
export type Wind = [number, number, number, number];

/**
 * A tube through centre-line points (`pts`, at least 2) with radii `rad`, `sides` round, closed by a cone at the end.
 * Frames are carried along by projecting the last one (a discrete rotation-minimising frame), so it does not twist.
 * `wind(i)` gives each ring's wind; v runs in metres along.
 */
export function tube(b: MeshBuilder, pts: V[], rad: number[], sides: number, wind: (i: number) => Wind, occ: (i: number) => number) {
  const n = pts.length;
  const tan = pts.map((_, i) => norm(sub(pts[Math.min(n - 1, i + 1)], pts[Math.max(0, i - 1)])));
  let ref = perpendicular(tan[0]);
  const start = b.vertexCount, row = sides + 1;
  let arc = 0;
  for (let i = 0; i < n; i++) {
    if (i > 0) { arc += len(sub(pts[i], pts[i - 1])); ref = norm(add(ref, tan[i], -dot(ref, tan[i])), perpendicular(tan[i])); }
    const bin = cross(tan[i], ref), w = wind(i), o = occ(i);
    for (let j = 0; j <= sides; j++) {
      const a = j === sides ? 0 : (j / sides) * Math.PI * 2;
      const out = add(scale(ref, Math.cos(a)), bin, Math.sin(a));
      const p = add(pts[i], out, rad[i]);
      const v = b.vertex(p[0], p[1], p[2], out[0], out[1], out[2], j / sides, arc, w[0], w[1], w[2], w[3]);
      b.setOcclusion(v, o);
    }
  }
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < sides; j++) {
    const a = start + i * row + j, c = a + row;
    b.triangle(a, a + 1, c);
    b.triangle(a + 1, c + 1, c);
  }
  const tip = add(pts[n - 1], tan[n - 1], rad[n - 1]), t = tan[n - 1], w = wind(n - 1);
  const apex = b.vertex(tip[0], tip[1], tip[2], t[0], t[1], t[2], 0.5, arc + rad[n - 1], w[0], w[1], w[2], w[3]);
  b.setOcclusion(apex, occ(n - 1));
  const last = start + (n - 1) * row;
  for (let j = 0; j < sides; j++) b.triangle(last + j, last + j + 1, apex);
}

/**
 * A curved strip: `rows` × `cols` points (row 0 at the base), given by `at(i, j)`. Normals come from the strip's own
 * shape (central differences across and along), turned to the side of `facing(i)`; triangles are wound to match.
 * `attr(i, j)` gives each vertex's uv, wind, occlusion and tint. Returns the first vertex index.
 */
export function strip(
  b: MeshBuilder, rows: number, cols: number, at: (i: number, j: number) => V, facing: (i: number) => V,
  attr: (i: number, j: number) => { u: number; v: number; wind: Wind; occ: number; tint: number },
): number {
  const P: V[][] = [];
  for (let i = 0; i < rows; i++) { const r: V[] = []; for (let j = 0; j < cols; j++) r.push(at(i, j)); P.push(r); }
  const start = b.vertexCount;
  const N: V[][] = [];
  for (let i = 0; i < rows; i++) {
    const r: V[] = [];
    for (let j = 0; j < cols; j++) {
      const along = sub(P[Math.min(rows - 1, i + 1)][j], P[Math.max(0, i - 1)][j]);
      const across = sub(P[i][Math.min(cols - 1, j + 1)], P[i][Math.max(0, j - 1)]);
      const f = facing(i);
      let n = norm(cross(across, along), f);
      if (dot(n, f) < 0) n = scale(n, -1);
      r.push(n);
      const a = attr(i, j), p = P[i][j];
      const v = b.vertex(p[0], p[1], p[2], n[0], n[1], n[2], a.u, a.v, a.wind[0], a.wind[1], a.wind[2], a.wind[3]);
      b.setOcclusion(v, a.occ);
      b.setTint(v, a.tint);
    }
    N.push(r);
  }
  const id = (i: number, j: number) => start + i * cols + j;
  for (let i = 0; i < rows - 1; i++) for (let j = 0; j < cols - 1; j++) {
    const n = norm(add(add(N[i][j], N[i + 1][j + 1]), add(N[i + 1][j], N[i][j + 1])));
    b.triangleFacing(id(i, j), id(i, j + 1), id(i + 1, j + 1), n);
    b.triangleFacing(id(i, j), id(i + 1, j + 1), id(i + 1, j), n);
  }
  return start;
}

// Width over length of the painted leaf outlines (by foliage.leafShape), as the atlas painter in @foliage/three draws
// them: a card may be cut down to this envelope (plus a margin) to save fill, with its UVs still mapped one to one
// onto its atlas cell, so the picture is never stretched.
const PAINTED_WIDTH = [1, 0.5, 1.1, 1.25, 0.12];
/** Half the card's width over its length that still holds the whole painted leaf. */
export function cardHalfWidth(leafShape: number | string, leafAspect: number): number {
  // (the shapes after the first five, palmate and compound ones among them, may fill the whole cell)
  const s = typeof leafShape === 'number' ? clamp(Math.round(leafShape), 0, 4) : ['ovate', 'lanceolate', 'lobed', 'round', 'needle'].indexOf(leafShape);
  if (s < 0) return 0.5;
  return clamp(0.5 * leafAspect * PAINTED_WIDTH[s] * 0.89 + 0.06, 0.08, 0.5);
}

/** One single-leaf atlas cell (of the LEAF_SINGLE_GRID × LEAF_SINGLE_GRID block) for a leaf: its lower-left corner in uv. */
export function atlasCell(pick: number, pick2: number): { u0: number; v0: number; cell: number } {
  const G = LEAF_SINGLE_GRID, cell = 1 / LEAF_ATLAS_GRID;
  return { u0: Math.min(G - 1, Math.floor(pick * G)) * cell, v0: Math.min(G - 1, Math.floor(pick2 * G)) * cell, cell };
}

/** A generous outline round any painted leaf, by place along the card (0 stem .. 1 tip): a card cut to it never
 * clips the picture, yet reads as a leaf where no atlas is drawn. */
export const leafEnvelope = (v: number) => 0.3 + 0.7 * Math.sqrt(Math.max(0, Math.sin(Math.PI * clamp(v, 0, 1))));

export interface LeafLook { u0: number; v0: number; cell: number; tint: number; occ: (v: number) => number; wind: (v: number) => Wind }

/**
 * A leaf on the leaf atlas: a strip along a centre line `centre(v)` (v 0 at the stem, 1 at the tip, about `length`
 * long), `rows` rows of three vertices (left edge, midrib, right edge), cut to leafEnvelope. Its UVs map it one to
 * one onto one atlas cell, stem at the cell's bottom centre and tip at its top centre, whatever the cut. `face(v)` is
 * the leaf's upper side and `side(v)` its width direction; `fold` raises the edges into a shallow V.
 */
export function atlasLeaf(b: MeshBuilder, rows: number, length: number, halfShare: number, fold: number, centre: (v: number) => V, face: (v: number) => V, side: (v: number) => V, look: LeafLook) {
  const vAt = (i: number) => i / (rows - 1);
  strip(b, rows, 3, (i, j) => {
    const v = vAt(i), x = j - 1, half = length * halfShare * leafEnvelope(v);
    return add(add(centre(v), side(v), x * half), face(v), fold * half * Math.abs(x));
  }, (i) => face(vAt(i)), (i, j) => {
    const v = vAt(i), x = j - 1;
    return { u: look.u0 + look.cell * (0.5 + x * halfShare * leafEnvelope(v)), v: look.v0 + look.cell * v, wind: look.wind(v), occ: look.occ(v), tint: look.tint };
  });
}

/** A small flat leaf on the atlas as a diamond of two triangles (stem, two shoulders, tip), mapped like atlasLeaf. */
export function atlasDiamond(b: MeshBuilder, S: V, dir: V, face: V, length: number, halfShare: number, look: LeafLook) {
  const side = norm(cross(dir, face), perpendicular(dir));
  const n = norm(cross(side, dir));
  const f: V = dot(n, face) < 0 ? scale(n, -1) : n;
  const shoulder = 0.4, w = Math.min(0.5, halfShare * 1.3);
  const pts: [V, number, number][] = [
    [S, 0.5, 0], [add(add(S, dir, length * shoulder), side, -length * w), 0.5 - w, shoulder],
    [add(add(S, dir, length * shoulder), side, length * w), 0.5 + w, shoulder], [add(S, dir, length), 0.5, 1],
  ];
  const ids = pts.map(([p, u, v]) => {
    const i = b.vertex(p[0], p[1], p[2], f[0], f[1], f[2], look.u0 + look.cell * u, look.v0 + look.cell * v, ...look.wind(v));
    b.setOcclusion(i, look.occ(v)); b.setTint(i, look.tint);
    return i;
  });
  b.triangleFacing(ids[0], ids[2], ids[3], f);
  b.triangleFacing(ids[0], ids[3], ids[1], f);
}
