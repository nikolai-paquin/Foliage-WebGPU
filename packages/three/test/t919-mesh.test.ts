// T-919: the add-on's reader for the shipped mesh files (parseMeshGlb), on a real file from assets/mesh, and the
// choice of level by detail (meshFor). Plants that name no mesh, or whose mesh is not loaded, get nothing (the grown
// geometry is drawn).
import { describe, expect, it } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { normalise } from '@foliage/core';
import '@foliage/core/extras';
import { parseMeshGlb, meshFor, type MeshPack } from '../src/mesh';
import { tinyGlb } from './t919-tiny-glb';

const FILE = join(__dirname, '../../../assets/mesh/driftwood/driftwood-root.glb');
const recipe = (mesh?: string) => normalise(JSON.parse(readFileSync(join(__dirname, '../../../plants/log/driftwood-root/recipe.json'), 'utf8').replace('"driftwood/driftwood-root"', JSON.stringify(mesh ?? 'none'))));

describe.runIf(existsSync(FILE))('parseMeshGlb', () => {
  const buf = readFileSync(FILE), f = parseMeshGlb(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  it('has three levels, finest first, within the log cap', () => {
    expect(f.levels.map((l) => l.name)).toEqual(['driftwood-root_LOD0', 'driftwood-root_LOD1', 'driftwood-root_LOD2']);
    const t = f.levels.map((l) => l.indices.length / 3);
    expect(t[0]).toBeLessThanOrEqual(8000);
    expect(t[0]).toBeGreaterThan(t[1]);
    expect(t[1]).toBeGreaterThan(t[2]);
  });
  it('positions are finite, in metres, resting on the ground; normals unit; uvs in 0..1; indices in range', () => {
    for (const l of f.levels) {
      const n = l.positions.length / 3;
      let minY = Infinity, maxX = -Infinity, minX = Infinity;
      for (let i = 0; i < n; i++) { expect(Number.isFinite(l.positions[i * 3])).toBe(true); minY = Math.min(minY, l.positions[i * 3 + 1]); minX = Math.min(minX, l.positions[i * 3]); maxX = Math.max(maxX, l.positions[i * 3]); }
      expect(Math.abs(minY)).toBeLessThan(0.01);
      expect(maxX - minX).toBeGreaterThan(0.3);
      expect(maxX - minX).toBeLessThan(2);
      for (let i = 0; i < n; i++) expect(Math.abs(Math.hypot(l.normals[i * 3], l.normals[i * 3 + 1], l.normals[i * 3 + 2]) - 1)).toBeLessThan(1e-3);
      for (const u of l.uvs) { expect(u).toBeGreaterThanOrEqual(0); expect(u).toBeLessThanOrEqual(1); }
      for (const i of l.indices) expect(i).toBeLessThan(n);
    }
  });
  it('carries three WebP maps with good headers', () => {
    for (const k of ['colour', 'normal', 'occlusion'] as const) {
      const b = f.images[k] as Uint8Array;
      expect(String.fromCharCode(...b.subarray(0, 4))).toBe('RIFF');
      expect(String.fromCharCode(...b.subarray(8, 12))).toBe('WEBP');
    }
    expect(f.mime).toEqual(['image/webp', 'image/webp', 'image/webp']);
  });
});

describe('meshFor', () => {
  const g = (t: number) => ({ parts: {}, bounds: { min: [0, 0, 0], max: [1, 1, 1] }, stats: { triangles: t, vertices: 0 } });
  const pack = { name: 'driftwood/driftwood-root', levels: [g(3), g(2), g(1)], material: new THREE.MeshStandardMaterial() } as unknown as MeshPack;
  it('picks the level by detail', () => {
    const r = recipe('driftwood/driftwood-root');
    expect(meshFor(r, pack, 1)?.stats.triangles).toBe(3);
    expect(meshFor(r, pack, 0.4)?.stats.triangles).toBe(2);
    expect(meshFor(r, pack, 0.1)?.stats.triangles).toBe(1);
    expect(meshFor(r, { 'driftwood/driftwood-root': pack }, 0.4)?.stats.triangles).toBe(2);
  });
  it('gives nothing without the field, without the pack, or for another pack', () => {
    expect(meshFor(recipe(), pack)).toBeUndefined();
    expect(meshFor(recipe('driftwood/driftwood-root'), undefined)).toBeUndefined();
    expect(meshFor(recipe('driftwood/driftwood-root'), { ...pack, name: 'driftwood/driftwood' } as MeshPack)).toBeUndefined();
    expect(meshFor(recipe('driftwood/driftwood-root'), { other: pack })).toBeUndefined();
  });
});

// T-930: the shipped files use only core glTF 2.0 layouts, so engines without KHR_mesh_quantization (Godot 4.7)
// import them: no required extension but EXT_texture_webp (which Godot and Blender read), float positions and normals,
// uvs float or normalised unsigned byte/short, unsigned short or int indices.
const DIR = join(__dirname, '../../../assets/mesh/driftwood');
const doc = (b: Buffer) => JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString('utf8'));
describe.runIf(existsSync(DIR))('shipped files use core glTF layouts', () => {
  for (const id of ['driftwood', 'driftwood-2', 'driftwood-branch', 'driftwood-branch-2', 'driftwood-root', 'driftwood-root-2', 'driftwood-pile']) {
    it(id, () => {
      const buf = readFileSync(join(DIR, `${id}.glb`)), d = doc(buf);
      expect((d.extensionsRequired ?? []).filter((e: string) => e !== 'EXT_texture_webp')).toEqual([]);
      expect(d.extensionsUsed ?? []).not.toContain('KHR_mesh_quantization');
      for (const msh of d.meshes) for (const p of msh.primitives) {
        const a = (k: string) => d.accessors[p.attributes[k]];
        expect([a('POSITION').componentType, a('POSITION').type]).toEqual([5126, 'VEC3']);
        expect(a('POSITION').min).toHaveLength(3);
        expect([a('NORMAL').componentType, a('NORMAL').type]).toEqual([5126, 'VEC3']);
        const uv = a('TEXCOORD_0');
        expect(uv.componentType === 5126 || ((uv.componentType === 5121 || uv.componentType === 5123) && uv.normalized)).toBe(true);
        expect([5123, 5125]).toContain(d.accessors[p.indices].componentType);
      }
      expect(d.nodes.every((n: { translation?: unknown; scale?: unknown }) => !n.translation && !n.scale)).toBe(true);
      const f = parseMeshGlb(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
      expect(f.levels.map((l) => l.name)).toEqual([0, 1, 2].map((k) => `${id}_LOD${k}`));
      expect(f.mime).toEqual(['image/webp', 'image/webp', 'image/webp']);
    });
  }
});

describe('parseMeshGlb reads each accessor as it is declared', () => {
  for (const q of [false, true]) it(q ? 'quantised (KHR_mesh_quantization layout)' : 'float (core layout)', () => {
    const l = parseMeshGlb(tinyGlb(q)).levels[0];
    const want = [0, 0, 0, 1, 0, 0, 0, 2, 0];
    l.positions.forEach((x, i) => expect(x).toBeCloseTo(want[i], 3));
    expect(Array.from(l.normals)).toEqual([0, 0, 1, 0, 0, 1, 0, 0, 1]);
    expect(Array.from(l.uvs)).toEqual([0, 0, 1, 0, 0, 1]);
    expect(Array.from(l.indices)).toEqual([0, 1, 2]);
  });
});
