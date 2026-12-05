// Shipped meshes (T-919): a log recipe may name a fixed model made in Blender (`structure.mesh`, a file
// assets/mesh/<pack>/<id>.glb from scripts/blender/driftwood.py). That file is already an engine-ready binary glTF with
// its three levels of detail and its maps, so the exporter hands it over as it is rather than exporting the grown
// fallback; its finest level is what the collision shapes are fitted to. This reads only what that needs, from the
// layout the script writes (nodes `<id>_LOD0..2`; since T-930 float positions, before it int16 under
// KHR_mesh_quantization: each accessor's component type and `normalized` flag are read, and a node's translation and
// scale applied; uint16 or uint32 indices); @foliage/three/extras has the full reader for drawing.
import type { PlantGeometry, Recipe } from '@foliage/core';
import type { ExportResult } from './glb';

/** The mesh a recipe names ('driftwood/driftwood-root'), or null. */
export function shippedMeshName(recipe: unknown): string | null {
  const m = (recipe as { structure?: { mesh?: unknown } } | null)?.structure?.mesh;
  return typeof m === 'string' && m && m !== 'none' ? m : null;
}

const SIZE: Record<number, [number, number]> = { 5120: [1, 127], 5121: [1, 255], 5122: [2, 32767], 5123: [2, 65535], 5125: [4, 0], 5126: [4, 0] };

/** The levels of a shipped mesh file: name, positions in metres (y up) and triangle indices, finest first. */
export function shippedLevels(glb: Uint8Array): { name: string; positions: Float32Array; indices: Uint32Array }[] {
  const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('not a binary glTF');
  const jl = dv.getUint32(12, true), doc = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jl))), bin = 28 + jl;
  const read = (i: number) => {
    const a = doc.accessors[i], v = doc.bufferViews[a.bufferView], n = a.type === 'SCALAR' ? 1 : a.type === 'VEC2' ? 2 : a.type === 'VEC4' ? 4 : 3, [size, max] = SIZE[a.componentType];
    const stride = v.byteStride ?? size * n, base = bin + (v.byteOffset ?? 0) + (a.byteOffset ?? 0), out = new Float64Array(a.count * n);
    for (let k = 0; k < a.count; k++) for (let c = 0; c < n; c++) {
      const o = base + k * stride + c * size, t = a.componentType;
      const x = t === 5126 ? dv.getFloat32(o, true) : t === 5125 ? dv.getUint32(o, true) : t === 5123 ? dv.getUint16(o, true) : t === 5122 ? dv.getInt16(o, true) : t === 5121 ? dv.getUint8(o) : dv.getInt8(o);
      out[k * n + c] = a.normalized ? Math.max(x / max, -1) : x;
    }
    return out;
  };
  return (doc.nodes as { name: string; mesh?: number; translation?: number[]; scale?: number[] }[]).filter((n) => n.mesh != null).map((node) => {
    const p = doc.meshes[node.mesh!].primitives[0], q = read(p.attributes.POSITION), t = node.translation ?? [0, 0, 0], s = node.scale ?? [1, 1, 1];
    const positions = new Float32Array(q.length);
    for (let k = 0; k < q.length; k++) positions[k] = q[k] * s[k % 3] + t[k % 3];
    return { name: node.name, positions, indices: Uint32Array.from(read(p.indices)) };
  });
}

/** The file as an export result: its bytes unchanged, its levels at details 1, 0.4 and 0.1 (the studio's choice). */
export function shippedResult(glb: Uint8Array): ExportResult {
  const details = [1, 0.4, 0.1];
  return { glb, lods: shippedLevels(glb).map((l, i) => ({ name: l.name, detail: details[i] ?? 0.1, triangles: l.indices.length / 3, vertices: l.positions.length / 3 })) };
}

/** The finest level as grown geometry (one part, no uvs or wind), for colliders(recipe, { geometry }). */
export function shippedGeometry(glb: Uint8Array, recipe?: Recipe): PlantGeometry {
  void recipe;
  const l = shippedLevels(glb)[0], n = l.positions.length / 3, min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < l.positions.length; k++) { min[k % 3] = Math.min(min[k % 3], l.positions[k]); max[k % 3] = Math.max(max[k % 3], l.positions[k]); }
  const part = { positions: l.positions, normals: new Float32Array(n * 3), uvs: new Float32Array(n * 2), wind: new Float32Array(n * 4), occlusion: new Float32Array(n), indices: l.indices };
  return { parts: { bark: part, petals: part } as unknown as PlantGeometry['parts'], bounds: { min, max } as PlantGeometry['bounds'], stats: { triangles: l.indices.length / 3, vertices: n } };
}
