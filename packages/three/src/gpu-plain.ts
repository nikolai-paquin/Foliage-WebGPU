// The stand-in for a part whose shader has not been ported to TSL yet: three.js's own node material of the same type,
// with the classic material's values (maps, colour, alpha test, side) and none of its GLSL patches, so no wind, no
// procedural bark, no leaf shading of ours. A material that already is a node material is left alone, so each ported
// piece takes over from this by itself.
import type * as THREE from 'three';
import type { NodeMaterial, WebGPURenderer } from 'three/webgpu';
import { withOutput } from './tsl/output';

const plain = new WeakMap<THREE.Material, THREE.Material>();

/** Swaps every classic material under `object` for its plain node material (see above). The classic one is kept on
 * the new one as `userData.classic`. Depth materials made for the WebGL shadow pass are dropped: WebGPU's shadow
 * pass takes the cut-out from the material itself. */
export function adoptPlain(renderer: WebGPURenderer, object: THREE.Object3D): void {
  const swap = (m: THREE.Material): THREE.Material => {
    if ((m as unknown as NodeMaterial).isNodeMaterial) return m;
    let n = plain.get(m);
    if (!n) {
      const made = renderer.library.fromMaterial(m) as NodeMaterial | null;
      if (!made) return m;
      n = withOutput(made) as unknown as THREE.Material;
      n.userData = { ...m.userData, classic: m };
      plain.set(m, n);
    }
    return n;
  };
  object.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.material) return;
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(swap) : swap(mesh.material);
    mesh.customDepthMaterial = undefined;
    mesh.customDistanceMaterial = undefined;
  });
}
