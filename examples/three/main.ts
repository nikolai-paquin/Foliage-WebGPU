// A plant in a bare three.js scene, with no stage: grow it, make it, add it, and tell it the time each frame.
import * as THREE from 'three';
import { grow, normalise } from '@foliage/core';
import { createPlant } from '@foliage/three';

const recipe = normalise({ kind: 'tree', name: 'Sapling', seed: 3, structure: { height: 4, branches: 14 }, surface: { leaf: '#5f8f35' } });
const plant = createPlant(grow(recipe), recipe); // geometry from the recipe, meshes with wind and leaf shading

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
document.body.append(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color('#0b0c0d');
scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x2a2622, 1.2), plant);
const sun = new THREE.DirectionalLight(0xfff1d6, 2.4);
sun.position.set(3, 5, 2);
scene.add(sun);

const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
camera.position.set(0, 3, 15);
camera.lookAt(0, 2.2, 0);

const fit = () => { renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); };
addEventListener('resize', fit);
fit();

renderer.setAnimationLoop((ms: number) => {
  plant.rotation.y = ms / 9000;
  plant.update(ms / 1000, 0.4); // the wind clock in seconds, and the wind strength 0..1
  renderer.render(scene, camera);
});
