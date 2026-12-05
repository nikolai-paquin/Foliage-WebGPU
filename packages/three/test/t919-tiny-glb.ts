// T-930: a one-triangle binary glTF for the mesh readers' tests (packages/three and packages/export), in the shipped
// files' present core layout or their first, quantised one.
/** A one-triangle GLB, its positions int16 normalised with a node scale and translation (the first files' layout) or
 * float32, to show the parser reads each accessor's own type. */
export function tinyGlb(quantised: boolean): ArrayBuffer {
  const P = [[0, 0, 0], [1, 0, 0], [0, 2, 0]], parts: Buffer[] = [], views: object[] = [];
  const add = (b: Buffer) => { const o = parts.reduce((s, p) => s + p.length, 0); views.push({ buffer: 0, byteOffset: o, byteLength: b.length }); parts.push(Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4)])); return views.length - 1; };
  const pos = quantised ? Buffer.from(new Int16Array(P.flatMap((p) => [...p.map((x) => Math.round(x / 2 * 32767)), 0])).buffer) : Buffer.from(new Float32Array(P.flat()).buffer);
  const nrm = quantised ? Buffer.from(new Int8Array([0, 0, 127, 0, 0, 0, 127, 0, 0, 0, 127, 0]).buffer) : Buffer.from(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]).buffer);
  const uv = Buffer.from(new Uint16Array([0, 0, 65535, 0, 0, 65535]).buffer), ix = Buffer.from(new Uint16Array([0, 1, 2]).buffer);
  const img = Buffer.from('RIFF\0\0\0\0WEBP');
  const v = [add(pos), add(nrm), add(uv), add(ix), add(img)];
  const accessors = [
    { bufferView: v[0], componentType: quantised ? 5122 : 5126, normalized: quantised || undefined, count: 3, type: 'VEC3', ...(quantised ? {} : { min: [0, 0, 0], max: [1, 2, 0] }) },
    { bufferView: v[1], componentType: quantised ? 5120 : 5126, normalized: quantised || undefined, count: 3, type: 'VEC3' },
    { bufferView: v[2], componentType: 5123, normalized: true, count: 3, type: 'VEC2' },
    { bufferView: v[3], componentType: 5123, count: 3, type: 'SCALAR' },
  ];
  if (quantised) { (views[v[0]] as { byteStride?: number }).byteStride = 8; (views[v[1]] as { byteStride?: number }).byteStride = 4; }
  const node = quantised ? { name: 't_LOD0', mesh: 0, translation: [0, 0, 0], scale: [2, 2, 2] } : { name: 't_LOD0', mesh: 0 };
  const bin = Buffer.concat(parts);
  const json = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, nodes: [node], meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } }, normalTexture: { index: 0 }, occlusionTexture: { index: 0 } }], textures: [{ extensions: { EXT_texture_webp: { source: 0 } } }],
    images: [{ bufferView: v[4], mimeType: 'image/webp' }], accessors, bufferViews: views, buffers: [{ byteLength: bin.length }] }));
  const js = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
  const head = Buffer.alloc(20); head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + js.length + bin.length, 8); head.writeUInt32LE(js.length, 12); head.writeUInt32LE(0x4e4f534a, 16);
  const bh = Buffer.alloc(8); bh.writeUInt32LE(bin.length, 0); bh.writeUInt32LE(0x004e4942, 4);
  const all = Buffer.concat([head, js, bh, bin]);
  return all.buffer.slice(all.byteOffset, all.byteOffset + all.byteLength);
}
