// The impostor's layout maths, pure (no three.js, no DOM), so it is tested in Node and mirrored line for line by the
// GLSL in impostor.ts.
//
// Directions over the upper hemisphere are laid out on a square with the hemi-octahedral mapping: project the unit
// vector onto the octahedron |x| + |y| + |z| = 1, keep the upper half, and turn its diamond 45 degrees so it fills the
// square. After Meyer, Sorkine-Hornung, Bavoil, Sander and Gross, "A Survey of Efficient Representations for
// Independent Unit Vectors", Journal of Graphics, GPU and Game Tools 15(2), 2010 (the octahedral and hemi-octahedral
// encodings). An N × N grid of view directions on that square is one frame each in the atlas, and between frames
// the three nearest are blended by where the view falls in the grid's triangles, as Brucks describes octahedral
// impostors ("Octahedral Impostors", Ryan Brucks, 2018). Written for this project from those descriptions.

export type Vec3 = [number, number, number];

/** A direction (y up; below the horizon taken as on it) as hemi-octahedral coordinates, each -1..1. */
export function encodeHemiOct(x: number, y: number, z: number): [number, number] {
  const yy = Math.max(0, y), s = Math.abs(x) + yy + Math.abs(z) || 1;
  const px = x / s, pz = z / s;
  return [px + pz, pz - px];
}

/** Hemi-octahedral coordinates (-1..1 each) back to a unit direction with y >= 0. */
export function decodeHemiOct(u: number, v: number): Vec3 {
  const px = (u - v) / 2, pz = (u + v) / 2, py = 1 - Math.abs(px) - Math.abs(pz);
  const l = Math.hypot(px, py, pz) || 1;
  return [px / l, Math.max(0, py) / l, pz / l];
}

/** The view direction of frame (i, j) in an n × n grid: the grid's points span the square edge to edge. */
export function frameDirection(i: number, j: number, n: number): Vec3 {
  const k = n > 1 ? 2 / (n - 1) : 0;
  return decodeHemiOct(i * k - 1, j * k - 1);
}

/** A frame's camera basis: right, up and the direction itself (toward the viewer). Matches the shader's. */
export function frameBasis(d: Vec3): { right: Vec3; up: Vec3; dir: Vec3 } {
  // right = Y × d; straight above, where that vanishes, +x
  let rx = d[2], rz = -d[0];
  let l = Math.hypot(rx, rz);
  if (l < 1e-4) { rx = 1; rz = 0; l = 1; }
  rx /= l; rz /= l;
  const right: Vec3 = [rx, 0, rz];
  // up = d × right
  const up: Vec3 = [d[1] * rz, d[2] * rx - d[0] * rz, -d[1] * rx];
  return { right, up, dir: d };
}

/** The three frames nearest a view direction and their weights (summing to 1): the corners of the grid triangle it
 * falls in. Each frame is [i, j]. */
export function frameBlend(x: number, y: number, z: number, n: number): { frames: [number, number][]; weights: [number, number, number] } {
  const [u, v] = encodeHemiOct(x, y, z);
  const gx = (u * 0.5 + 0.5) * (n - 1), gy = (v * 0.5 + 0.5) * (n - 1);
  const cx = Math.min(Math.max(Math.floor(gx), 0), Math.max(0, n - 2)), cy = Math.min(Math.max(Math.floor(gy), 0), Math.max(0, n - 2));
  const fx = Math.min(1, Math.max(0, gx - cx)), fy = Math.min(1, Math.max(0, gy - cy));
  if (fx + fy < 1) return { frames: [[cx, cy], [cx + 1, cy], [cx, cy + 1]], weights: [1 - fx - fy, fx, fy] };
  return { frames: [[cx + 1, cy + 1], [cx + 1, cy], [cx, cy + 1]], weights: [fx + fy - 1, 1 - fy, 1 - fx] };
}

/** The nearest frame alone (the phone tier's choice). */
export function nearestFrame(x: number, y: number, z: number, n: number): [number, number] {
  const [u, v] = encodeHemiOct(x, y, z);
  const r = (t: number) => Math.min(n - 1, Math.max(0, Math.round((t * 0.5 + 0.5) * (n - 1))));
  return [r(u), r(v)];
}

/** The atlas layout: each frame `cell` texels square (the atlas is `size` across, any remainder unused); frame
 * (i, j) starts at texel (i·cell, j·cell), its rows counted from the bottom (texture v up). */
export function atlasLayout(frames: number, size: number) {
  const cell = Math.floor(size / frames);
  return {
    frames, size, cell,
    /** A frame's lower-left corner and width in texture coordinates. */
    rect: (i: number, j: number): [number, number, number] => [(i * cell) / size, (j * cell) / size, cell / size],
  };
}

/** The sizes offered: 6 × 6 frames at 640 (the default, 106 texels a frame, each cropped to the plant), 8 × 8 at
 * 2048, 4 × 4 at 512. */
export const IMPOSTOR_SIZES = { default: { frames: 6, size: 640 }, high: { frames: 8, size: 2048 }, low: { frames: 4, size: 512 } } as const;

/** A frame's crop: the plant's points (xyz triples, any number of arrays) projected on the frame's plane, as a
 * rectangle [centre x, centre y, half width, half height] in units of the bounding sphere's radius about its
 * centre (the uncropped frame is [0, 0, 1, 1]). `margin` is added each side as a share of the half size, so a texel
 * of dilation fits; the rectangle never leaves the sphere's square. The frame's texels then cover only the plant,
 * not the empty corners of the sphere (texel density up by about 1.4 on a tree, for the same atlas). */
export function frameRect(points: ArrayLike<number>[], d: Vec3, centre: Vec3, radius: number, margin = 0.03): [number, number, number, number] {
  const { right, up } = frameBasis(d);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const p of points) for (let i = 0; i + 2 < p.length; i += 3) {
    const qx = p[i] - centre[0], qy = p[i + 1] - centre[1], qz = p[i + 2] - centre[2];
    const x = qx * right[0] + qy * right[1] + qz * right[2], y = qx * up[0] + qy * up[1] + qz * up[2];
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  if (!(x1 >= x0) || !(y1 >= y0)) return [0, 0, 1, 1];
  const r = radius || 1;
  let sx = Math.max(((x1 - x0) / 2 / r) * (1 + margin), 0.02), sy = Math.max(((y1 - y0) / 2 / r) * (1 + margin), 0.02);
  sx = Math.min(sx, 1); sy = Math.min(sy, 1);
  const clampC = (c: number, s: number) => Math.min(1 - s, Math.max(-1 + s, c));
  return [clampC((x0 + x1) / 2 / r, sx), clampC((y0 + y1) / 2 / r, sy), sx, sy];
}

/** Where a point of a frame's plane (-1..1 of the sphere's square) falls inside its cropped rectangle, 0..1 each way
 * (outside the rectangle: outside 0..1). The shader's impLocal. */
export function cropUv(q: [number, number], rect: [number, number, number, number]): [number, number] {
  return [((q[0] - rect[0]) / rect[2]) * 0.5 + 0.5, ((q[1] - rect[1]) / rect[3]) * 0.5 + 0.5];
}

/** Depth-aware blend weights for the three frames round the view (after Brucks, "Octahedral Impostors", 2018, who
 * uses each frame's depth to line the frames up; here it also settles which frame wins). Each frame's grid weight
 * `w` times its coverage `a`, sharpened to the power `sharp` (fewer, crisper blends), and scaled down by how far
 * behind the nearest covered surface its own surface lies (`z`, depth through the sphere 0..1, 0 near): a frame that
 * sees through a gap to a branch behind does not smear that branch over the near leaves the others see. `tau` is the
 * depth over which a frame's weight halves. Returns weights summing to 1, or zeros when nothing is covered. */
export function depthWeights(w: number[], a: number[], z: number[], tau = 0.04, sharp = 2): [number, number, number] {
  let zmin = Infinity;
  for (let i = 0; i < 3; i++) if (a[i] > 1e-4 && z[i] < zmin) zmin = z[i];
  const out: [number, number, number] = [0, 0, 0];
  let sum = 0;
  for (let i = 0; i < 3; i++) {
    const v = Math.pow(Math.max(0, w[i]), sharp) * a[i] * Math.pow(2, -Math.max(0, z[i] - zmin) / tau);
    out[i] = v; sum += v;
  }
  if (sum <= 0) return [0, 0, 0];
  return [out[0] / sum, out[1] / sum, out[2] / sum];
}

/** The cross-fade step of one plant between its meshes and its impostor, 0 (meshes only) .. `levels` (impostor
 * only), from `t` (0..1 across the fade band) and the step it had last frame. Steps match the 4 × 4 dither's 16
 * thresholds. Hysteresis: the step moves only once `t` is more than `slack` of a step past the old one's edge, so a
 * plant whose distance wobbles at a boundary does not flicker. */
export function fadeStep(t: number, prev: number | undefined, levels = 16, slack = 0.35): number {
  const x = Math.min(1, Math.max(0, t)) * levels;
  if (prev === undefined || Math.abs(x - prev) > 0.5 + slack) return Math.round(x);
  return prev;
}
