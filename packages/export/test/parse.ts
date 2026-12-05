// A small GLB reader for the tests only: header, JSON chunk, BIN chunk, and each accessor read back as numbers
// (meshopt-compressed views decoded with meshoptimizer's reference decoder, normalised integers turned back into
// floats). It checks the container's rules as it goes and throws on the first one broken.
import { MeshoptDecoder } from 'meshoptimizer/decoder';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Gltf = any;
export interface Parsed { json: Gltf; bin: Uint8Array; totalLength: number; jsonLength: number }

export function parseGLB(glb: Uint8Array): Parsed {
  const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('bad magic');
  if (dv.getUint32(4, true) !== 2) throw new Error('not version 2');
  const totalLength = dv.getUint32(8, true);
  if (totalLength !== glb.length) throw new Error(`length ${totalLength} != ${glb.length}`);
  const jsonLength = dv.getUint32(12, true);
  if (dv.getUint32(16, true) !== 0x4e4f534a) throw new Error('first chunk not JSON');
  if (jsonLength % 4) throw new Error('JSON chunk not padded to 4');
  const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLength)));
  let bin: Uint8Array = new Uint8Array(0);
  const p = 20 + jsonLength;
  if (p < glb.length) {
    const binLength = dv.getUint32(p, true);
    if (dv.getUint32(p + 4, true) !== 0x004e4942) throw new Error('second chunk not BIN');
    if (binLength % 4) throw new Error('BIN chunk not padded to 4');
    if (p + 8 + binLength !== glb.length) throw new Error('trailing bytes');
    bin = glb.subarray(p + 8, p + 8 + binLength);
  }
  return { json, bin, totalLength, jsonLength };
}

const SIZE: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

/** The bytes a bufferView stands for, decompressed when it is meshopt-compressed. */
export async function viewBytes(p: Parsed, index: number): Promise<Uint8Array> {
  const v = p.json.bufferViews[index];
  const ext = v.extensions?.EXT_meshopt_compression;
  if (!ext) {
    if (v.buffer !== 0) throw new Error('uncompressed view outside the GLB buffer');
    return p.bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength);
  }
  await MeshoptDecoder.ready;
  const out = new Uint8Array(ext.count * ext.byteStride);
  MeshoptDecoder.decodeGltfBuffer(out, ext.count, ext.byteStride, p.bin.subarray(ext.byteOffset, ext.byteOffset + ext.byteLength), ext.mode, ext.filter);
  if (out.length !== v.byteLength) throw new Error(`view ${index}: decoded ${out.length} bytes, expected ${v.byteLength}`);
  return out;
}

/** An accessor's values as plain numbers, `components` per element: raw stored values, and dequantised ones. */
export async function readAccessor(p: Parsed, index: number): Promise<{ raw: number[]; values: number[]; components: number; count: number }> {
  const a = p.json.accessors[index], v = p.json.bufferViews[a.bufferView];
  const n = COMPONENTS[a.type], size = SIZE[a.componentType];
  const stride = v.byteStride ?? n * size;
  const bytes = await viewBytes(p, a.bufferView);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const raw: number[] = [], values: number[] = [];
  for (let i = 0; i < a.count; i++) for (let k = 0; k < n; k++) {
    const o = (a.byteOffset ?? 0) + i * stride + k * size;
    let x: number;
    switch (a.componentType) {
      case 5120: x = dv.getInt8(o); break;
      case 5121: x = dv.getUint8(o); break;
      case 5122: x = dv.getInt16(o, true); break;
      case 5123: x = dv.getUint16(o, true); break;
      case 5125: x = dv.getUint32(o, true); break;
      default: x = dv.getFloat32(o, true);
    }
    raw.push(x);
    if (!a.normalized) values.push(x);
    else values.push(a.componentType === 5120 ? Math.max(x / 127, -1) : a.componentType === 5121 ? x / 255 : a.componentType === 5122 ? Math.max(x / 32767, -1) : x / 65535);
  }
  return { raw, values, components: n, count: a.count };
}
