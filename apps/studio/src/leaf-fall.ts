// Falling leaves, for the studio only: in autumn a deciduous plant sheds leaf cards from its crown. Each detaches
// at a random leaf of the crown, drifts down with the wind, flutters side to side and tumbles (so it narrows as it
// turns edge-on), lands flat on the floor, lies there a little while and fades. A pool of at most 60 cards in one
// instanced draw call, drawn with the plant's own leaf atlas (its first single-leaf cell, alpha only) and coloured
// by the recipe's autumn colours. The rate follows the season (none outside autumn) and the wind. Off under reduced
// motion and in ?shot, where the stage must hold still.
//
// The tumble is a simple falling-card model in the spirit of Andersen, Pesavento and Wang, "Unsteady aerodynamics of
// fluttering and tumbling plates", J. Fluid Mech. 2005: a steady sink, a side-to-side sway with the sink slowed at the
// turns, and a spin about the card's own axis. Written for this project; no code copied.
import * as THREE from 'three';
import type { Recipe } from '@foliage/core';

const MAX = 60;
interface Leaf { live: boolean; p: THREE.Vector3; v: THREE.Vector3; rot: THREE.Euler; spin: THREE.Vector3; ph: number; sway: number; landed: number; size: number }

export interface LeafFall { update(dt: number, wind: number): void; dispose(): void }

const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Starts the leaf fall for a plant (an Object3D whose `parts.leaves` is its leaf mesh), or returns null when the
 * plant does not shed (not a deciduous tree or bush, not autumn, no leaves). */
export function createLeafFall(plant: THREE.Object3D & { parts: { leaves?: THREE.Mesh } }, recipe: Recipe): LeafFall | null {
  const season = recipe.season ?? 0.25;
  const leavesMesh = plant.parts.leaves;
  if ((recipe.kind !== 'tree' && recipe.kind !== 'bush') || recipe.foliage.evergreen || !leavesMesh) return null;
  // (none before the turn, most at the peak and after, tailing off as the crown empties into winter)
  const rate = smooth(0.42, 0.62, season) * (1 - smooth(0.82, 0.95, season));
  if (rate <= 0) return null;
  const src = leavesMesh.geometry.getAttribute('position') as THREE.BufferAttribute;
  const map = (leavesMesh.material as THREE.MeshStandardMaterial).map;
  if (!src || !map) return null;

  const size = Math.max(0.03, recipe.foliage.leafSize * 1.3);
  const geo = new THREE.PlaneGeometry(1, 1);
  geo.translate(0, 0.5, 0);
  // (the first single-leaf cell of the 4 × 4 atlas: u, v 0..0.25, stem at the bottom middle)
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 0.25, uv.getY(i) * 0.25);
  const mat = new THREE.MeshLambertMaterial({ map, alphaTest: 0.5, side: THREE.DoubleSide });
  // (the atlas's alpha only: the colour is the instance's autumn colour, a little shaded by the painted leaf)
  mat.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader.replace('#include <map_fragment>', 'vec4 lfT = texture2D(map, vMapUv); diffuseColor.rgb *= 0.7 + 0.6 * lfT.g; diffuseColor.a *= lfT.a;');
  };
  const mesh = new THREE.InstancedMesh(geo, mat, MAX);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  plant.add(mesh);

  const gold = new THREE.Color('#d8a22a'), deep = new THREE.Color(recipe.surface.autumn ?? '#c8641e'), brown = new THREE.Color('#6e4424');
  const colour = new THREE.Color();
  const pool: Leaf[] = Array.from({ length: MAX }, () => ({ live: false, p: new THREE.Vector3(), v: new THREE.Vector3(), rot: new THREE.Euler(), spin: new THREE.Vector3(), ph: 0, sway: 0, landed: -1, size }));
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), zero = new THREE.Matrix4().makeScale(0, 0, 0);
  for (let i = 0; i < MAX; i++) mesh.setMatrixAt(i, zero);
  let owed = 0;

  const spawn = (k: number) => {
    const L = pool[k], vi = Math.floor(Math.random() * src.count);
    L.live = true; L.landed = -1;
    L.p.set(src.getX(vi), src.getY(vi), src.getZ(vi));
    L.v.set(0, 0, 0);
    L.rot.set(Math.random() * 6.28, Math.random() * 6.28, Math.random() * 6.28);
    L.spin.set((Math.random() - 0.5) * 5, (Math.random() - 0.5) * 3, (Math.random() - 0.5) * 5);
    L.ph = Math.random() * 6.28; L.sway = 1.6 + Math.random() * 1.4;
    L.size = size * (0.8 + 0.4 * Math.random());
    // (each leaf its own place between gold, the recipe's deepest autumn colour and brown, browner later in the season)
    const t = Math.random(), late = smooth(0.6, 0.9, season);
    colour.copy(gold).lerp(deep, Math.min(1, t * 1.6)).lerp(brown, Math.max(0, t - 0.55) * 1.5 + 0.5 * late * Math.random());
    mesh.setColorAt(k, colour);
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  };

  let time = 0;
  return {
    update(dt, wind) {
      dt = Math.min(dt, 0.05); time += dt;
      // (about 4 a second at the peak in a light wind, more as it blows)
      owed += dt * rate * (2.5 + 9 * wind);
      while (owed >= 1) {
        owed -= 1;
        const k = pool.findIndex((l) => !l.live);
        if (k >= 0) spawn(k);
      }
      for (let k = 0; k < MAX; k++) {
        const L = pool[k];
        if (!L.live) continue;
        if (L.landed < 0) {
          // Falling: sink at about 0.7 m/s, slower at the ends of each sway; drift downwind; sway side to side; tumble.
          const s = Math.sin(time * L.sway + L.ph);
          L.v.set(wind * 0.9 + Math.cos(time * L.sway + L.ph) * 0.45, -0.75 * (0.45 + 0.55 * Math.abs(s)), Math.sin(time * L.sway * 0.7 + L.ph) * 0.25);
          L.p.addScaledVector(L.v, dt);
          L.rot.x += L.spin.x * dt; L.rot.y += L.spin.y * dt; L.rot.z += L.spin.z * dt + s * dt;
          if (L.p.y <= 0.004) { L.p.y = 0.004; L.landed = 0; L.rot.set(-Math.PI / 2, 0, Math.random() * 6.28); }
        } else {
          L.landed += dt;
        }
        // (lies on the floor about 4 s, then shrinks away over 0.8 s)
        const fade = L.landed < 0 ? 1 : 1 - smooth(4, 4.8, L.landed);
        if (fade <= 0) { L.live = false; mesh.setMatrixAt(k, zero); continue; }
        q.setFromEuler(L.rot);
        sc.setScalar(L.size * fade).setX(L.size * fade * 0.6);
        m.compose(L.p, q, sc);
        mesh.setMatrixAt(k, m);
      }
      mesh.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      plant.remove(mesh);
      geo.dispose(); mat.dispose(); mesh.dispose();
    },
  };
}
