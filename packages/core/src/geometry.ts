// Plain geometry: what the generator hands to any engine. Typed arrays only, no engine types.
//
// The wind attribute (4 numbers per vertex), read by the wind shader in @foliage/three and written into vertex
// colours by the exporter. The same convention is documented in docs/RECIPE.md.
//   x  height along the whole plant, 0 at the ground to 1 at the top. Drives the trunk bend (as x squared).
//   y  branch bend weight, 0 at the branch's root to 1 at its tip (0 on the trunk).
//   z  branch phase, 0..1, random per branch, so branches do not sway in step (0 on the trunk).
//   w  leaf flutter weight, 0 on bark, rising to 1 at a leaf's outer edge.
//
// Two single-number attributes for shading:
//   occlusion  a cheap ambient-occlusion estimate, 0..1, in the glTF sense: 1 is fully open to the sky, lower is
//              darker (deep inside the crown). Every part has it (1 everywhere where nothing better is known).
//   tint       leaves and grass blades: one random 0..1 per leaf or blade (the same on all its corners), for colour
//              variation; on petals, 0 for a petal and 1 for the flower's centre.
// And on a tree's bark, for the bark shader's joints (optional; an engine without it loses nothing but the blend):
//   joint      4 per vertex. On the skirt of bark that carries a limb into its parent (its collar): the parent's own
//              bark coordinates at that point (u round, v metres along), how much of the parent's bark it wears (1 at
//              the skirt's edge on the parent, 0 toward the limb), and the parent's first bark vertex plus one (so a
//              shader can take the parent's girth; plus a half on a tree's collar, so
//              its limb's bark takes the parent's scale at the joint, see barkAttributes in @foliage/three). All 0 elsewhere.

export interface MeshData {
  positions: Float32Array; // 3 per vertex
  normals: Float32Array; // 3 per vertex, unit length
  uvs: Float32Array; // 2 per vertex
  indices: Uint32Array; // 3 per triangle, counter-clockwise seen from the side the normal points to
  wind: Float32Array; // 4 per vertex (see above)
  occlusion: Float32Array; // 1 per vertex, 0..1, 1 = open (see above)
  tint?: Float32Array; // 1 per vertex, 0..1, leaves only (see above)
  joint?: Float32Array; // 4 per vertex, tree bark only (see above)
}

export interface Bounds {
  min: [number, number, number];
  max: [number, number, number];
}

/** A grown plant: one mesh per material (each one draw call), its box, and its counts. */
export interface PlantGeometry {
  /** petals: flowers only, tint 0 on petals and 1 on the flower's centre (disc florets, pistil), so one material
   * can colour both. */
  parts: { bark?: MeshData; leaves?: MeshData; blades?: MeshData; petals?: MeshData };
  bounds: Bounds;
  stats: { triangles: number; vertices: number };
}

export type PartName = keyof PlantGeometry['parts'];
export const PART_NAMES: readonly PartName[] = ['bark', 'leaves', 'blades', 'petals'];

/** Collects vertices and triangles into arrays that grow as needed; build() returns them trimmed to size. */
export class MeshBuilder {
  private pos: Float32Array;
  private nrm: Float32Array;
  private uv: Float32Array;
  private wnd: Float32Array;
  private occ: Float32Array;
  private tnt: Float32Array | null;
  private jnt: Float32Array | null;
  private idx: Uint32Array;
  private nv = 0;
  private ni = 0;

  /** `tint: true` adds the per-vertex tint array to the built mesh (leaves). */
  /** `joint: true` adds the bark's joint array (see above), 0 until set. */
  constructor(vertices = 256, triangles = 256, options: { tint?: boolean; joint?: boolean } = {}) {
    this.occ = new Float32Array(vertices);
    this.tnt = options.tint ? new Float32Array(vertices) : null;
    this.jnt = options.joint ? new Float32Array(vertices * 4) : null;
    this.pos = new Float32Array(vertices * 3);
    this.nrm = new Float32Array(vertices * 3);
    this.uv = new Float32Array(vertices * 2);
    this.wnd = new Float32Array(vertices * 4);
    this.idx = new Uint32Array(triangles * 3);
  }

  get vertexCount() { return this.nv; }
  get triangleCount() { return this.ni / 3; }

  /** Adds a vertex and returns its index. The normal is normalised here. Occlusion starts at 1 (open), tint at 0. */
  vertex(px: number, py: number, pz: number, nx: number, ny: number, nz: number, u: number, v: number, wx: number, wy: number, wz: number, ww: number): number {
    if (this.nv * 3 + 3 > this.pos.length) this.growVertices();
    const i = this.nv;
    const l = Math.hypot(nx, ny, nz) || 1;
    const p = this.pos, n = this.nrm, t = this.uv, w = this.wnd;
    p[i * 3] = px; p[i * 3 + 1] = py; p[i * 3 + 2] = pz;
    n[i * 3] = nx / l; n[i * 3 + 1] = ny / l; n[i * 3 + 2] = nz / l;
    t[i * 2] = u; t[i * 2 + 1] = v;
    w[i * 4] = wx; w[i * 4 + 1] = wy; w[i * 4 + 2] = wz; w[i * 4 + 3] = ww;
    this.occ[i] = 1;
    this.nv++;
    return i;
  }

  /** A vertex's normal, as stored (unit length). */
  normalOf(vertex: number): [number, number, number] {
    const n = this.nrm;
    return [n[vertex * 3], n[vertex * 3 + 1], n[vertex * 3 + 2]];
  }

  /** Sets a vertex's occlusion (0..1, 1 open). */
  setOcclusion(vertex: number, value: number) {
    this.occ[vertex] = value;
  }

  /** A vertex's occlusion as set so far. */
  occlusionOf(vertex: number) {
    return this.occ[vertex];
  }

  /** Sets a vertex's tint (only kept when the builder was made with `tint: true`). */
  setTint(vertex: number, value: number) {
    if (this.tnt) this.tnt[vertex] = value;
  }

  /** Sets a vertex's joint figures (only kept when the builder was made with `joint: true`). */
  setJoint(vertex: number, u: number, v: number, share: number, parent: number) {
    if (this.jnt) this.jnt.set([u, v, share, parent], vertex * 4);
  }

  triangle(a: number, b: number, c: number) {
    if (this.ni + 3 > this.idx.length) {
      const next = new Uint32Array(this.idx.length * 2);
      next.set(this.idx);
      this.idx = next;
    }
    this.idx[this.ni++] = a;
    this.idx[this.ni++] = b;
    this.idx[this.ni++] = c;
  }

  /** Adds a triangle wound so that its face points the same way as the normal n (swaps two corners if not). */
  triangleFacing(a: number, b: number, c: number, n: readonly [number, number, number]) {
    const p = this.pos;
    const ux = p[b * 3] - p[a * 3], uy = p[b * 3 + 1] - p[a * 3 + 1], uz = p[b * 3 + 2] - p[a * 3 + 2];
    const vx = p[c * 3] - p[a * 3], vy = p[c * 3 + 1] - p[a * 3 + 1], vz = p[c * 3 + 2] - p[a * 3 + 2];
    const fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx;
    if (fx * n[0] + fy * n[1] + fz * n[2] < 0) this.triangle(a, c, b);
    else this.triangle(a, b, c);
  }

  /** Sets one component of a vertex's wind attribute after the fact (e.g. height, once the plant's top is known). */
  setWind(vertex: number, component: 0 | 1 | 2 | 3, value: number) {
    this.wnd[vertex * 4 + component] = value;
  }

  build(): MeshData {
    const mesh: MeshData = {
      positions: this.pos.slice(0, this.nv * 3),
      normals: this.nrm.slice(0, this.nv * 3),
      uvs: this.uv.slice(0, this.nv * 2),
      wind: this.wnd.slice(0, this.nv * 4),
      occlusion: this.occ.slice(0, this.nv),
      indices: this.idx.slice(0, this.ni),
    };
    if (this.tnt) mesh.tint = this.tnt.slice(0, this.nv);
    if (this.jnt) mesh.joint = this.jnt.slice(0, this.nv * 4);
    return mesh;
  }

  private growVertices() {
    const grow = <T extends Float32Array>(a: T) => {
      const next = new Float32Array(a.length * 2);
      next.set(a);
      return next as T;
    };
    this.pos = grow(this.pos);
    this.nrm = grow(this.nrm);
    this.uv = grow(this.uv);
    this.wnd = grow(this.wnd);
    this.occ = grow(this.occ);
    if (this.tnt) this.tnt = grow(this.tnt);
    if (this.jnt) this.jnt = grow(this.jnt);
  }
}

/** The box around every vertex of every part (all zeros for an empty plant). */
export function boundsOf(meshes: readonly MeshData[]): Bounds {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const m of meshes) {
    const p = m.positions;
    for (let i = 0; i < p.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        if (p[i + k] < min[k]) min[k] = p[i + k];
        if (p[i + k] > max[k]) max[k] = p[i + k];
      }
    }
  }
  if (min[0] === Infinity) return { min: [0, 0, 0], max: [0, 0, 0] };
  return { min, max };
}

/** Puts parts together with their bounds and counts. */
export function assemble(parts: PlantGeometry['parts']): PlantGeometry {
  // (a part with no triangles, as a flower's petals at a very low detail, is left out: nothing would draw it, and its
  // empty bounds are infinite, which blacks out a stage that frames or shadows by them)
  for (const n of PART_NAMES) if (!parts[n]?.indices.length) delete parts[n];
  const meshes = PART_NAMES.map((n) => parts[n]).filter((m): m is MeshData => !!m);
  return {
    parts,
    bounds: boundsOf(meshes),
    stats: {
      triangles: meshes.reduce((s, m) => s + m.indices.length / 3, 0),
      vertices: meshes.reduce((s, m) => s + m.positions.length / 3, 0),
    },
  };
}
