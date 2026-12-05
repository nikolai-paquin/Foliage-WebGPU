// A shipped mesh in plain floats (T-921). The shipped driftwood files (assets/mesh, see shipped.ts) require
// KHR_mesh_quantization (Khronos, 2019), which Godot 4.7.2's importer refuses. This rewrites such a file with every
// vertex attribute as 32-bit floats, the extension dropped, and everything else (nodes and their transforms,
// materials, pictures, other extensions such as EXT_texture_webp) as it was. It works from the file's own glTF JSON
// (Khronos, "glTF 2.0 Specification", 2021: accessors, bufferViews, normalised integer rules, section 3.11), not from
// any fixed layout, so it holds when the shipped files' insides change.
//
// The numbers are not moved: a quantised position stays the same number, now a float, and the node's translation and
// scale still carry it into metres, which plain glTF allows. Normalised integers become the floats they stand for.
import { glbContainer } from './glb';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const SIZE: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const WIDTH: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
// (the largest value of each integer type, for normalised integers; signed ones clamp at -1)
const MAX: Record<number, number> = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 };

/** The file unchanged if it does not require KHR_mesh_quantization; otherwise its float copy. Throws on meshopt or
 * sparse accessors, which a shipped file does not use. */
export function plainShipped(glb: Uint8Array): Uint8Array {
  const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('not a binary glTF');
  const jl = dv.getUint32(12, true), doc: Json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jl)));
  if (!(doc.extensionsRequired ?? []).includes('KHR_mesh_quantization')) return glb;
  if ((doc.extensionsUsed ?? []).includes('EXT_meshopt_compression')) throw new Error('a meshopt-compressed shipped mesh cannot be made plain here');
  const binAt = 20 + jl + 8, binLength = dv.getUint32(20 + jl, true);
  const views: Json[] = doc.bufferViews, accessors: Json[] = doc.accessors;

  // (the accessors the meshes use, to be rewritten; every other bufferView, the pictures, is copied as it is)
  const vertexAccessors = new Set<number>(), indexAccessors = new Set<number>();
  for (const mesh of doc.meshes ?? []) for (const p of mesh.primitives) {
    for (const a of Object.values(p.attributes as Record<string, number>)) vertexAccessors.add(a);
    for (const t of p.targets ?? []) for (const a of Object.values(t as Record<string, number>)) vertexAccessors.add(a);
    if (p.indices !== undefined) indexAccessors.add(p.indices);
  }
  const meshViews = new Set([...vertexAccessors, ...indexAccessors].map((i) => accessors[i].bufferView));

  const chunks: Uint8Array[] = [];
  let length = 0;
  const append = (bytes: Uint8Array) => { const pad = (4 - (length % 4)) % 4; if (pad) { chunks.push(new Uint8Array(pad)); length += pad; } const at = length; chunks.push(bytes); length += bytes.length; return at; };
  const newViews: Json[] = [], viewMap = new Map<number, number>();
  views.forEach((v, i) => {
    if (meshViews.has(i)) return;
    const { byteOffset = 0, byteLength } = v;
    newViews.push({ ...v, buffer: 0, byteOffset: append(glb.subarray(binAt + byteOffset, binAt + byteOffset + byteLength)) });
    viewMap.set(i, newViews.length - 1);
  });
  if (binAt + binLength > glb.length) throw new Error('truncated binary glTF');

  // (one accessor's values, read through its view's stride, as the numbers it stands for)
  const read = (a: Json): Float64Array => {
    if (a.sparse) throw new Error('sparse accessors are not handled');
    const v = views[a.bufferView], n = WIDTH[a.type], size = SIZE[a.componentType], t = a.componentType;
    const stride = v.byteStride ?? size * n, base = binAt + (v.byteOffset ?? 0) + (a.byteOffset ?? 0), out = new Float64Array(a.count * n);
    for (let k = 0; k < a.count; k++) for (let c = 0; c < n; c++) {
      const o = base + k * stride + c * size;
      const x = t === 5126 ? dv.getFloat32(o, true) : t === 5125 ? dv.getUint32(o, true) : t === 5123 ? dv.getUint16(o, true) : t === 5122 ? dv.getInt16(o, true) : t === 5121 ? dv.getUint8(o) : dv.getInt8(o);
      out[k * n + c] = a.normalized ? Math.max(x / MAX[t], -1) : x;
    }
    return out;
  };
  const newAccessors: Json[] = accessors.map((a, i) => {
    if (vertexAccessors.has(i)) {
      const values = Float32Array.from(read(a)), n = WIDTH[a.type];
      const out: Json = { ...a, componentType: 5126, byteOffset: 0, bufferView: -1 };
      delete out.normalized;
      newViews.push({ buffer: 0, byteOffset: append(new Uint8Array(values.buffer)), byteLength: values.byteLength, target: 34962 });
      out.bufferView = newViews.length - 1;
      if (a.min || a.max) {
        const min = new Array(n).fill(Infinity), max = new Array(n).fill(-Infinity);
        for (let k = 0; k < values.length; k++) { min[k % n] = Math.min(min[k % n], values[k]); max[k % n] = Math.max(max[k % n], values[k]); }
        out.min = min; out.max = max;
      }
      return out;
    }
    if (indexAccessors.has(i)) {
      const values = read(a), short = a.componentType !== 5125;
      const data = short ? Uint16Array.from(values) : Uint32Array.from(values);
      newViews.push({ buffer: 0, byteOffset: append(new Uint8Array(data.buffer)), byteLength: data.byteLength, target: 34963 });
      return { ...a, componentType: short ? 5123 : 5125, byteOffset: 0, bufferView: newViews.length - 1 };
    }
    return a.bufferView === undefined ? a : { ...a, bufferView: viewMap.get(a.bufferView) };
  });
  for (const im of doc.images ?? []) if (im.bufferView !== undefined) im.bufferView = viewMap.get(im.bufferView);
  const pad = (4 - (length % 4)) % 4, bin = new Uint8Array(length + pad);
  let p = 0;
  for (const c of chunks) { bin.set(c, p); p += c.length; }
  const drop = (list?: string[]) => list?.filter((e) => e !== 'KHR_mesh_quantization');
  doc.extensionsUsed = drop(doc.extensionsUsed);
  doc.extensionsRequired = drop(doc.extensionsRequired);
  if (!doc.extensionsUsed?.length) delete doc.extensionsUsed;
  if (!doc.extensionsRequired?.length) delete doc.extensionsRequired;
  doc.accessors = newAccessors;
  doc.bufferViews = newViews;
  doc.buffers = [{ ...doc.buffers[0], byteLength: bin.length }];
  return glbContainer(doc, bin);
}
