// The cluster forest's visibility path (T-1138), CPU side: the surface pass's target and the resolve are set up as the
// path needs them (four named half-float attachments, cleared to zero, multisampled samples not stored; a resolve that
// blends by coverage and writes depth), and a species' 'gbuffer' material writes those four targets, unlit. Nothing is
// drawn here (no WebGPU in Node): the pictures are checked on forest.html (&vis=1 against &vis=0).
import { describe, expect, it } from 'vitest';
import { HalfFloatType, Texture } from 'three';
import { MeshBasicNodeMaterial, StorageBufferAttribute } from 'three/webgpu';
import { createVisPath, VIS_LAYER, VIS_TARGETS } from '../src/forest/vis';
import { forestLeaf, forestProbe, forestWind, speciesMaterial, ForestMaterial, type PulledBuffers } from '../src/forest/material';

const buffers = (): PulledBuffers => ({
  vertices: new StorageBufferAttribute(new Uint32Array(64), 1), indices: new StorageBufferAttribute(new Uint32Array(8), 1),
  info: new StorageBufferAttribute(new Uint32Array(8), 4), instances: new StorageBufferAttribute(new Float32Array(16), 4),
  visible: new StorageBufferAttribute(new Uint32Array(8), 1),
  counts: { vertices: 8, indices: 8, clusters: 2, instances: 2, visible: 4 },
});
const look = { atlas: [new Texture(), new Texture()] as [Texture, Texture], bark: '#5b4636', barkDeep: '#2a211b', height: 10, sway: 0.5, flutter: 0.5 };

describe('cluster forest visibility path', () => {
  it('surface target: four named half-float attachments, multisampled, samples not stored', () => {
    const v = createVisPath(4);
    expect(v.target.textures.map((t) => t.name)).toEqual([...VIS_TARGETS]);
    expect(v.target.textures.every((t) => t.type === HalfFloatType)).toBe(true);
    expect(v.target.samples).toBe(4);
    expect(v.target.storeMultisampledColorBuffer).toBe(false);
    v.dispose();
  });

  it('resolve: lit by the forest lighting, blends by coverage, writes depth, hidden until switched on', () => {
    const v = createVisPath(0);
    const m = v.resolve.material as ForestMaterial;
    expect(m).toBeInstanceOf(ForestMaterial);
    expect(m.transparent && m.depthWrite && m.depthTest).toBe(true);
    expect(m.light).not.toBeNull();
    expect(m.depthNode).toBeTruthy();
    expect(m.receivedShadowPositionNode).toBeTruthy();
    expect(v.resolve.visible).toBe(false);
    expect(v.resolve.layers.isEnabled(0) && !v.resolve.layers.isEnabled(VIS_LAYER)).toBe(true);
    v.dispose();
  });

  it("a species' gbuffer material is unlit and writes the four targets by name", () => {
    const g = speciesMaterial(buffers(), 0, 4, look, forestWind(), true, false, 'gbuffer') as unknown as MeshBasicNodeMaterial & { mrtNode: { outputNodes: Record<string, unknown> } };
    expect(g).toBeInstanceOf(MeshBasicNodeMaterial);
    expect(Object.keys(g.mrtNode.outputNodes).sort()).toEqual([...VIS_TARGETS].sort());
    expect(g.maskNode).toBeTruthy();
    const lit = speciesMaterial(buffers(), 0, 4, look, forestWind());
    expect(lit).toBeInstanceOf(ForestMaterial);
  });

  it('leaf records: the per-leaf fade drops the discard, the coarse leaf reads no texture in its fragments', () => {
    const b = buffers();
    const rd = { list: new StorageBufferAttribute(new Uint32Array(8), 1), base: { value: 0 }, entries: 4, tpl: 0, count: new StorageBufferAttribute(new Uint32Array(4), 1), groups: 1, group: 0, nV: 4, copies: 1, coarse: true };
    const make = () => speciesMaterial({ ...b, recordDraw: rd, leafRegions: { records: 0, tplVertices: 0, tplIndices: 0, tplTable: 0 }, boxes: [[0, 0, 0, 1, 1, 1]] }, 0, 4, look, forestWind());
    expect(make().maskNode).toBeNull();
    forestLeaf.fade = 'pixel';
    try { expect(make().maskNode).toBeTruthy(); } finally { forestLeaf.fade = 'vertex'; }
    // (a probe overrides the switch for one material)
    forestProbe.mode = 'fade=pixel';
    try { expect(make().maskNode).toBeTruthy(); } finally { forestProbe.mode = ''; }
    forestLeaf.coarse = 'lod';
    try { expect(make()).toBeInstanceOf(ForestMaterial); } finally { forestLeaf.coarse = 'full'; }
  });
});
