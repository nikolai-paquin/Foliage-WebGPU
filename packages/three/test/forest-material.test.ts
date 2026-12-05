// The cluster forest material's T-1143 measuring probes and leaf modes, CPU side: a probe string turns the named
// scope's material into the measuring variant (flat colour, one term dropped) and leaves the other scopes alone; the
// new coarse modes build without error and the default stays the full leaf. Nothing is drawn (no WebGPU in Node):
// the timings and pictures are taken on forest.html.
import { describe, expect, it } from 'vitest';
import { Texture } from 'three';
import { MeshBasicNodeMaterial, StorageBufferAttribute } from 'three/webgpu';
import { forestLeaf, forestProbe, forestWind, speciesMaterial, ForestLambertMaterial, ForestMaterial, type PulledBuffers } from '../src/forest/material';

const buffers = (): PulledBuffers => ({
  vertices: new StorageBufferAttribute(new Uint32Array(64), 1), indices: new StorageBufferAttribute(new Uint32Array(8), 1),
  info: new StorageBufferAttribute(new Uint32Array(8), 4), instances: new StorageBufferAttribute(new Float32Array(16), 4),
  visible: new StorageBufferAttribute(new Uint32Array(8), 1),
  counts: { vertices: 8, indices: 8, clusters: 2, instances: 2, visible: 4 },
});
const look = { atlas: [new Texture(), new Texture()] as [Texture, Texture], bark: '#5b4636', barkDeep: '#2a211b', height: 10, sway: 0.5, flutter: 0.5 };
const records = (coarse: boolean) => {
  const b = buffers();
  const rd = { list: new StorageBufferAttribute(new Uint32Array(8), 1), base: { value: 0 }, entries: 4, tpl: 0, count: new StorageBufferAttribute(new Uint32Array(4), 1), groups: 1, group: 0, nV: 4, copies: 1, coarse };
  return () => speciesMaterial({ ...b, recordDraw: rd, leafRegions: { records: 0, tplVertices: 0, tplIndices: 0, tplTable: 0 }, boxes: [[0, 0, 0, 1, 1, 1]] }, 0, 4, look, forestWind());
};
const withProbe = <T>(mode: string, f: () => T): T => { const prev = forestProbe.mode; forestProbe.mode = mode; try { return f(); } finally { forestProbe.mode = prev; } };

describe('cluster forest material probes (T-1143)', () => {
  it('flat=k makes the kite groups flat and leaves whole leaves and clusters lit', () => {
    withProbe('flat=k', () => {
      expect(records(true)()).toBeInstanceOf(MeshBasicNodeMaterial);
      expect(records(false)()).toBeInstanceOf(ForestMaterial);
      expect(speciesMaterial(buffers(), 0, 4, look, forestWind())).toBeInstanceOf(ForestMaterial);
    });
  });

  it('a dropped term applies to its scope only; spec swaps to the Lambert model', () => {
    withProbe('xw=spec', () => {
      expect(records(false)()).toBeInstanceOf(ForestLambertMaterial);
      expect(records(true)()).toBeInstanceOf(ForestMaterial);
    });
    withProbe('xk=shadow', () => { expect((records(true)() as unknown as { receivedShadowNode: unknown }).receivedShadowNode).toBeTruthy(); });
    expect((records(true)() as unknown as { receivedShadowNode: unknown }).receivedShadowNode).toBeFalsy();
  });

  it('the coarse modes build, and the default stays the full leaf', () => {
    expect(forestLeaf.coarse).toBe('full');
    for (const c of ['pack', 'kite', 'lodn', 'lod', 'lean', 'lean2']) withProbe(`coarse=${c}`, () => { expect(records(true)()).toBeInstanceOf(ForestMaterial); expect(records(false)()).toBeInstanceOf(ForestMaterial); });
  });
});

describe('coarse modes by name (T-1148)', () => {
  it('COARSE_MODES lists every mode once, the default among them', async () => {
    const { COARSE_MODES } = await import('../src/forest/material');
    expect(new Set(COARSE_MODES).size).toBe(COARSE_MODES.length);
    expect(COARSE_MODES).toContain('full'); expect(COARSE_MODES).toContain('lean');
  });
});
