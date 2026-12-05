// Scenes under WebGPU (T-1118). There is no GPU in Node, so these check the parts that decide whether a scene's
// pipelines fit WebGPU's 16 vertex inputs: the wind reads the instance matrix through ONE node per shader build (a
// fresh attribute node per use declared four more inputs each time, and every instanced pipeline failed), from a
// uniform buffer when the matrices fit in one. Also: the ground pack's material and the log bark's WGSL are built.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { instanceMatrixOf, isInstanced } from '../src/tsl/wind';
import { hooks as barkHooks } from '../src/tsl/bark';
import { barkSource } from '../src/tsl/bark-wgsl';

const mesh = (n: number) => new THREE.InstancedMesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial(), n);
// (the two things instanceMatrixOf reads from a NodeBuilder)
const builder = (n: number) => ({ object: mesh(n), getUniformBufferLimit: () => 65536, renderer: { isRenderer: true } });

describe('the instance matrix under WebGPU', () => {
  it('is one node per shader build, however often the wind asks for it', () => {
    const b = builder(40);
    expect(isInstanced(b)).toBe(true);
    const a = instanceMatrixOf(b);
    expect(instanceMatrixOf(b)).toBe(a);
    expect(instanceMatrixOf(builder(40))).not.toBe(a);
  });
  it('comes from a uniform buffer (no vertex input) when the matrices fit, else from one shared attribute', () => {
    const small = instanceMatrixOf(builder(1024)) as { node?: { isBufferNode?: boolean } };
    expect(small.node?.isBufferNode).toBe(true);
    const big = instanceMatrixOf(builder(1025)) as { isReferenceAttributeNode?: boolean; property?: string };
    expect(big.property).toBe('instanceMatrix');
  });
});

describe('scene pieces', () => {
  it('builds the ground pack material for the soil disc', () => {
    const t = { color: new THREE.Texture(), normal: new THREE.Texture(), data: new THREE.Texture() };
    const m = barkHooks.ground!(t, new THREE.Texture(), 2) as THREE.Material & { isNodeMaterial?: boolean };
    expect(m.isNodeMaterial).toBe(true);
    expect(m.transparent).toBe(true);
    expect(m.depthWrite).toBe(false);
  });
  it("puts a log's own papery and charred bark in under FW_LOG, and only there", () => {
    for (const k of ['2', '6']) {
      const tree = barkSource({ FW_BARK: k }, false).module, log = barkSource({ FW_BARK: k, FW_LOG: '' }, false).module;
      expect(log).not.toBe(tree);
      expect(log).not.toMatch(/#(if|else|endif)/);
    }
    // (another kind is the same text for a log as for a tree)
    expect(barkSource({ FW_BARK: '0', FW_LOG: '' }, false).module).toBe(barkSource({ FW_BARK: '0' }, false).module);
  });
});
