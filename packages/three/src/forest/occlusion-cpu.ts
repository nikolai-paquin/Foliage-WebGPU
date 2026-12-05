// The occlusion test of cull.ts written again in plain TypeScript, for the voxel far level: its instances are listed
// on the CPU each frame (cluster-forest.ts), so they are tested there against a coarse level of the depth pyramid
// read back from the graphics card (a frame or two late; the sphere is taken into the view that pyramid was drawn
// from, so the camera's motion is allowed for). The voxels write their own depth, so the card cannot reject their
// hidden pixels early: without this test every far tree behind the near ones still marches its rays. Pure (no
// three.js), so the arithmetic is tested in Node, and the card's test (the same steps) with it.
//
// Methods as in cull.ts: the sphere's screen box from its tangent lines (Mara and McGuire, "2D Polyhedral Bounds of a
// Clipped, Perspective-Projected 3D Sphere", JCGT 2013), tested against the farthest depth of the pyramid texels it
// touches (Greene, Kass and Miller, "Hierarchical Z-Buffer Visibility", SIGGRAPH 1993).

/** One level of the pyramid on the CPU: `data` row by row, `block` depth pixels a texel on a side. */
export interface DepthGrid { data: Float32Array; width: number; height: number; block: number; depthWidth: number; depthHeight: number }

/** The screen box (0..1, y down) of a sphere seen from a view (view: column-major 4 × 4 world → view; proj: the
 * projection, column-major), and its nearest depth; null when it reaches the near side (never hidden then). */
export function sphereBox(c: readonly number[], r: number, view: ArrayLike<number>, proj: ArrayLike<number>): { u0: number; u1: number; v0: number; v1: number; depth: number } | null {
  const x = view[0] * c[0] + view[4] * c[1] + view[8] * c[2] + view[12];
  const y = view[1] * c[0] + view[5] * c[1] + view[9] * c[2] + view[13];
  const d = -(view[2] * c[0] + view[6] * c[1] + view[10] * c[2] + view[14]);
  if (d - r <= 0.2) return null;
  const bounds = (a: number, k: number): [number, number] => {
    const l2 = a * a + d * d, il = 1 / Math.sqrt(l2), cs = Math.sqrt(Math.max(l2 - r * r, 0)) * il, sn = r * il;
    const n1 = (k * (a * cs - d * sn)) / (a * sn + d * cs), n2 = (k * (a * cs + d * sn)) / (-a * sn + d * cs);
    return [Math.min(n1, n2), Math.max(n1, n2)];
  };
  const [x0, x1] = bounds(x, proj[0]), [y0, y1] = bounds(y, proj[5]);
  // (nearest depth: the point d - r ahead on the view axis, through the projection's z and w rows)
  const z = -(d - r), cz = proj[10] * z + proj[14], cw = proj[11] * z + proj[15];
  return { u0: x0 * 0.5 + 0.5, u1: x1 * 0.5 + 0.5, v0: 0.5 - y1 * 0.5, v1: 0.5 - y0 * 0.5, depth: cz / cw };
}

/** Is the sphere wholly behind the depths in `grid`? Conservative: false when unsure (off the screen, near). */
export function sphereHidden(c: readonly number[], r: number, view: ArrayLike<number>, proj: ArrayLike<number>, grid: DepthGrid): boolean {
  const b = sphereBox(c, r, view, proj);
  if (!b || b.u0 < 0 || b.v0 < 0 || b.u1 > 1 || b.v1 > 1) return false;
  const s = grid.block;
  const x0 = Math.min(Math.floor((b.u0 * grid.depthWidth) / s), grid.width - 1), x1 = Math.min(Math.floor((b.u1 * grid.depthWidth) / s), grid.width - 1);
  const y0 = Math.min(Math.floor((b.v0 * grid.depthHeight) / s), grid.height - 1), y1 = Math.min(Math.floor((b.v1 * grid.depthHeight) / s), grid.height - 1);
  let far = 0;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) far = Math.max(far, grid.data[y * grid.width + x]);
  return b.depth > far;
}
