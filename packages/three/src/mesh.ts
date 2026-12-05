// Mesh packs (T-919): fixed models made in Blender (scripts/blender/driftwood.py), one binary glTF a piece under
// assets/mesh/<pack>/<id>.glb, drawn in place of a log's grown geometry when its recipe names one (`structure.mesh`)
// and the page has loaded it. The grown geometry stays the fallback: without the file nothing changes.
// The files are read by a small parser of our own for the layout that script writes (glTF 2.0 binary: three levels of
// detail as nodes `<id>_LOD0..2`, one material with colour, normal and occlusion maps embedded as images), so three's
// GLTFLoader is not bundled. Since T-930 the geometry uses core layouts only (float positions and normals, normalised
// uint16 uvs; the maps are WebP), so engines without KHR_mesh_quantization import them; the parser still reads each accessor's
// component type and `normalized` flag and applies a node's translation and scale, so the first, quantised files
// (KHR_mesh_quantization) read too. Part of @foliage/three/extras.
import * as THREE from 'three';
import type { PlantGeometry, Recipe } from '@foliage/core';

/** One level of a parsed mesh file: plain arrays, positions in metres, y up. */
export interface MeshLevel { name: string; positions: Float32Array; normals: Float32Array; uvs: Float32Array; indices: Uint16Array | Uint32Array }
/** A parsed mesh file: its levels (most detailed first) and its maps' encoded images (colour, normal, occlusion). */
export interface MeshFile { levels: MeshLevel[]; images: { colour: Blob | Uint8Array; normal: Blob | Uint8Array; occlusion: Blob | Uint8Array }; mime: string[] }
/** A loaded mesh pack (loadMeshPack): its name as recipes give it, its levels as grown-geometry stand-ins, and the
 * matt material they share. */
export interface MeshPack { name: string; levels: PlantGeometry[]; material: THREE.MeshStandardMaterial }

const SIZE: Record<number, [number, number]> = { 5120: [1, 127], 5121: [1, 255], 5122: [2, 32767], 5123: [2, 65535], 5125: [4, 0], 5126: [4, 0] };
const COUNT: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

/**
 * Reads a GLB written by scripts/blender/driftwood.py: the meshes in node order, each node's translation and uniform
 * scale applied, and the bytes of the images its material names. Throws on anything else (not a GLB, a missing chunk).
 * Pure: no DOM, runs in Node.
 */
export function parseMeshGlb(buffer: ArrayBuffer): MeshFile {
  const dv = new DataView(buffer);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('not a binary glTF');
  const jl = dv.getUint32(12, true);
  const doc = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, jl)));
  const bin = 28 + jl, views = doc.bufferViews, acc = doc.accessors;
  // (an accessor as a Float32Array, normalised integers turned to -1..1 or 0..1; indices kept as integers)
  const read = (i: number, raw = false) => {
    const a = acc[i], v = views[a.bufferView], n = COUNT[a.type], [size, max] = SIZE[a.componentType];
    const stride = v.byteStride ?? size * n, base = bin + (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const out = raw ? (a.componentType === 5125 ? new Uint32Array(a.count * n) : new Uint16Array(a.count * n)) : new Float32Array(a.count * n);
    for (let k = 0; k < a.count; k++) for (let c = 0; c < n; c++) {
      const o = base + k * stride + c * size, t = a.componentType;
      const x = t === 5126 ? dv.getFloat32(o, true) : t === 5125 ? dv.getUint32(o, true) : t === 5123 ? dv.getUint16(o, true) : t === 5122 ? dv.getInt16(o, true) : t === 5121 ? dv.getUint8(o) : dv.getInt8(o);
      out[k * n + c] = a.normalized ? Math.max(x / max, -1) : x;
    }
    return out;
  };
  const levels = (doc.nodes as { name: string; mesh: number; translation?: number[]; scale?: number[] }[]).filter((n) => n.mesh != null).map((node) => {
    const p = doc.meshes[node.mesh].primitives[0], at = p.attributes;
    const positions = read(at.POSITION) as Float32Array, normals = read(at.NORMAL) as Float32Array, t = node.translation ?? [0, 0, 0], s = node.scale ?? [1, 1, 1];
    for (let k = 0; k < positions.length; k++) positions[k] = positions[k] * s[k % 3] + t[k % 3];
    for (let k = 0; k < normals.length; k += 3) {
      const l = Math.hypot(normals[k], normals[k + 1], normals[k + 2]) || 1;
      normals[k] /= l; normals[k + 1] /= l; normals[k + 2] /= l;
    }
    return { name: node.name, positions, normals, uvs: read(at.TEXCOORD_0) as Float32Array, indices: read(p.indices, true) as Uint16Array | Uint32Array };
  });
  // (a texture's WebP image when it names one, before a fallback in its core `source`)
  const m = doc.materials[0], tex = (i: number) => { const t = doc.textures[i]; return doc.images[t.extensions?.EXT_texture_webp?.source ?? t.source]; };
  const img = [m.pbrMetallicRoughness.baseColorTexture.index, m.normalTexture.index, m.occlusionTexture.index].map(tex);
  const bytes = img.map((im) => { const v = views[im.bufferView]; return new Uint8Array(buffer, bin + (v.byteOffset ?? 0), v.byteLength); });
  return { levels, images: { colour: bytes[0], normal: bytes[1], occlusion: bytes[2] }, mime: img.map((im) => im.mimeType) };
}

/** A level as a grown plant's geometry: one part (the log's) carrying the pack's material, which partMaterials hands on
 * as it is; no wind (a still weight of 0). */
function standIn(l: MeshLevel, material: THREE.Material): PlantGeometry {
  const min = [1e9, 1e9, 1e9], max = [-1e9, -1e9, -1e9];
  for (let k = 0; k < l.positions.length; k++) { const c = k % 3; min[c] = Math.min(min[c], l.positions[k]); max[c] = Math.max(max[c], l.positions[k]); }
  const n = l.positions.length / 3;
  const petals = { positions: l.positions, normals: l.normals, uvs: l.uvs, wind: new Float32Array(n * 4), indices: l.indices, m: { material } };
  return { parts: { petals } as unknown as PlantGeometry['parts'], bounds: { min, max } as PlantGeometry['bounds'], stats: { triangles: l.indices.length / 3, vertices: n } };
}

const cache = new Map<string, Promise<MeshPack | null>>();
/**
 * Loads a mesh pack, `name` as a recipe's `structure.mesh` gives it ('driftwood/driftwood-root'), from `baseUrl` (the
 * folder holding assets/mesh's pack folders, as the page serves it), for createPlant's and createScene's `mesh`
 * option. The library never fetches anything itself: only a page that calls this does. Each file is loaded once per
 * page; resolves null if it cannot be loaded or read (the grown geometry is drawn then).
 */
export function loadMeshPack(baseUrl: string, name: string): Promise<MeshPack | null> {
  const url = `${baseUrl.replace(/\/$/, '')}/${name}.glb`;
  let hit = cache.get(url);
  if (!hit) {
    hit = fetch(url).then((r) => { if (!r.ok) throw new Error(url); return r.arrayBuffer(); }).then(async (buf) => {
      const f = parseMeshGlb(buf);
      const maps = await Promise.all((['colour', 'normal', 'occlusion'] as const).map((k, i) => createImageBitmap(new Blob([f.images[k] as Uint8Array<ArrayBuffer>], { type: f.mime[i] })).then((b) => {
        const t = new THREE.Texture(b);
        // (glTF's uvs run down from the image's top: no flip)
        t.flipY = false;
        t.colorSpace = k === 'colour' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        t.anisotropy = 4;
        t.needsUpdate = true;
        return t;
      })));
      // Dead matt wood: roughness 1 and no metal leave only a faint, broad sheen. The normal map is tangent-space
      // without a tangent attribute, so three takes the frame from screen derivatives; with glTF's unflipped uvs its
      // green axis is then reversed (as three's own glTF loader does).
      const material = new THREE.MeshStandardMaterial({ map: maps[0], normalMap: maps[1], aoMap: maps[2], roughness: 1, metalness: 0, normalScale: new THREE.Vector2(1, -1) });
      material.name = name;
      return { name, levels: f.levels.map((l) => standIn(l, material)), material };
    }).catch(() => { cache.delete(url); return null; });
    cache.set(url, hit);
  }
  return hit;
}

/**
 * The hook createPlant and Scene call (through addOns.mesh): for a recipe naming a mesh that is among `packs` (one
 * loaded pack, or loaded packs by name), the level its detail asks for (1: the finest, 0.4: the middle, 0.1: the
 * coarsest) as a stand-in for the grown geometry; otherwise undefined and the grown geometry is drawn.
 */
export function meshFor(recipe: Recipe, packs: unknown, detail?: number): PlantGeometry | undefined {
  const name = (recipe.structure as { mesh?: string }).mesh;
  if (!packs || !name || name === 'none') return;
  const p = ((packs as MeshPack).levels ? (packs as MeshPack).name === name && packs : (packs as Record<string, MeshPack | null>)[name]) as MeshPack | null | false;
  if (!p) return;
  const d = detail ?? recipe.detail ?? 1;
  return p.levels[Math.min(p.levels.length - 1, d > 0.6 ? 0 : d > 0.2 ? 1 : 2)];
}
