// Giving back the graphics memory a plant (or anything else) holds: geometries, materials and their textures.
import type * as THREE from 'three';

/** Frees one material and any textures it holds. */
export function disposeMaterial(material: THREE.Material) {
  for (const value of Object.values(material)) if (value && (value as THREE.Texture).isTexture) (value as THREE.Texture).dispose();
  material.dispose();
}

/** Frees every geometry, material and texture under root. Does not remove root from its parent. */
export function disposeObject(root: THREE.Object3D) {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry?.dispose();
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) if (m) disposeMaterial(m);
  });
}
