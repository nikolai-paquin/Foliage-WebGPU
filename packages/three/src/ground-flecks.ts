// A flower's far form on a grown ground (T-975): its heads alone, each a small quad turned to the eye in its own
// colour, so a drift of buttercups 30 m off still reads as yellow in the grass where the plant itself would cost a
// few thousand triangles for a fraction of a pixel. One quad a head (the heads found as clusters of the petals of
// the plant grown at detail 0.3), drawn instanced one plant an instance with the ground's own placement, so the
// flecks stand exactly where the plants do and hand over to them by the same per-plant dither.
// Coverage is kept as the heads shrink below a pixel: a quad is never drawn under about 1.5 pixels across, and only
// the share (true area / drawn area) of quads is kept, each by its own rank, so the drift's colour holds while its
// grain coarsens: the area-preserving pruning of Cook, Halstead, Planck and Ryu, "Stochastic Simplification of
// Aggregate Detail", SIGGRAPH 2007. Written for this project; no code copied.
// T-1007: the rank a head is kept by is its own turned by the plant's place (an additive recurrence on the R2
// sequence's constants, Roberts, "The Unreasonable Effectiveness of Quasirandom Sequences", 2018), so each plant keeps
// its own share of heads. With the head's rank alone every plant kept the same heads, and a flower of few heads kept
// all or none of them: past 15 m the meadow's stood plants lifted the sward 7 to 23 (sRGB luma) where their true area
// was a fraction of a pixel.
import * as THREE from 'three';
import type { PlantGeometry, Recipe } from '@foliage/core';
import { gpuHooks } from './index';

/** T-1012: a head's depth over its radius, as an oblate spheroid (a daisy's or buttercup's face with its dome and
 * calyx). Seen from a ray at elevation e the spheroid's outline has area pi r sqrt(r^2 sin^2 e + c^2 cos^2 e), so a
 * head seen across the sward shows this share of its face, not the whole of it as the turned quad does; the quads are
 * kept in that share (with the Cook and others pruning above) so they carry the head's true projected area. With the
 * whole face, past 15 m the meadow's flecks lifted the sward 7 to 26 (sRGB luma) over the sward without them. */
export const HEAD_FLAT = 0.4;

/** A stable number from a plant id (FNV-1a), for the flecks' ranks. */
export function cellSeedOf(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

/** How many heads a grown flower has (its petals gathered on a 3 cm grid, as createFlecks finds them). */
export function countHeads(geo: PlantGeometry): number {
  const P = geo.parts.petals?.positions;
  if (!P) return 0;
  const cells = new Map<string, number>();
  for (let i = 0; i < P.length; i += 3) { const k = `${Math.floor(P[i] / 0.03)},${Math.floor(P[i + 1] / 0.03)},${Math.floor(P[i + 2] / 0.03)}`; cells.set(k, (cells.get(k) ?? 0) + 1); }
  return Math.min(40, cells.size);
}

/** The flecks of one flower plant: a quad a head, and the material that turns them to the eye. */
export function createFlecks(geo: PlantGeometry, recipe: Recipe, seed: number): { geometry: THREE.BufferGeometry; material: THREE.MeshLambertMaterial; triangles: number; heads: number } | null {
  const petals = geo.parts.petals;
  if (!petals || !petals.positions.length) return null;
  // (the heads: the petals' vertices gathered on a 3 cm grid, each cell's mean and reach; the cells with the most)
  const cell = 0.03, cells = new Map<string, { x: number; y: number; z: number; n: number; pts: number[] }>();
  const P = petals.positions;
  for (let i = 0; i < P.length; i += 3) {
    const key = `${Math.floor(P[i] / cell)},${Math.floor(P[i + 1] / cell)},${Math.floor(P[i + 2] / cell)}`;
    let c = cells.get(key);
    if (!c) cells.set(key, (c = { x: 0, y: 0, z: 0, n: 0, pts: [] }));
    c.x += P[i]; c.y += P[i + 1]; c.z += P[i + 2]; c.n++; c.pts.push(i);
  }
  const heads = [...cells.values()].sort((a, b) => b.n - a.n || a.y - b.y).slice(0, 40).map((c) => {
    const x = c.x / c.n, y = c.y / c.n, z = c.z / c.n;
    let r = 0;
    for (const i of c.pts) r = Math.max(r, Math.hypot(P[i] - x, P[i + 2] - z));
    return { x, y, z, r: Math.min(0.022, Math.max(0.005, r)) };
  });
  const s = (recipe as unknown as { surface?: Record<string, string> }).surface ?? {};
  const petal = new THREE.Color(s.petal ?? '#ffffff'), centre = new THREE.Color(s.centre ?? s.petal ?? '#ffffff');
  const mixes = ((recipe as unknown as { structure?: Record<string, number> }).structure?.colours ?? 1) | 0;
  const tones = [petal.clone().lerp(centre, 0.15), petal.clone().lerp(new THREE.Color(1, 1, 1), 0.45), new THREE.Color(petal.b, petal.g, petal.r)].slice(0, Math.max(1, Math.min(3, mixes)));
  const n = heads.length, pos = new Float32Array(n * 12), head = new Float32Array(n * 12), size = new Float32Array(n * 4), rank = new Float32Array(n * 4), col = new Float32Array(n * 12), nor = new Float32Array(n * 12), idx: number[] = [];
  let h = seed >>> 0;
  const rnd = () => { h = (Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0; h ^= h >>> 12; return (h >>> 0) / 4294967296; };
  heads.forEach((hd, k) => {
    const rk = rnd(), tone = tones[Math.floor(rnd() * tones.length) % tones.length];
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([u, v], c) => {
      const q = k * 4 + c;
      pos.set([u, v, 0], q * 3); head.set([hd.x, hd.y, hd.z], q * 3); nor.set([0, 1, 0], q * 3); col.set([tone.r, tone.g, tone.b], q * 3);
      // (a quad of the same area as the head's disc: half-side √π / 2 of its radius)
      size[q] = hd.r * 0.886; rank[q] = rk;
    });
    idx.push(k * 4, k * 4 + 1, k * 4 + 2, k * 4, k * 4 + 2, k * 4 + 3);
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geometry.setAttribute('gcHead', new THREE.BufferAttribute(head, 3));
  geometry.setAttribute('gcSize', new THREE.BufferAttribute(size, 1));
  geometry.setAttribute('gcRank', new THREE.BufferAttribute(rank, 1));
  geometry.setIndex(idx);
  // (WebGPU, T-1115: the same quads turned by the TSL material, tsl/ground.ts)
  if (gpuHooks.groundFlecks) return { geometry, material: gpuHooks.groundFlecks(HEAD_FLAT) as THREE.MeshLambertMaterial, triangles: n * 2, heads: n };
  const material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const pix = { value: 0.001 };
  material.userData.gcPix = pix;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uGcPix = pix;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n#define GC_FLAT ${HEAD_FLAT.toFixed(3)}\nattribute vec3 gcHead;\nattribute float gcSize, gcRank;\nuniform float uGcPix;`)
      .replace('#include <project_vertex>', `vec4 gcC = vec4(gcHead, 1.0);
float gcSc = 1.0, gcRk = gcRank;
#ifdef USE_INSTANCING
gcC = instanceMatrix * gcC;
gcSc = length(instanceMatrix[0].xyz);
gcRk = fract(gcRank + dot(instanceMatrix[3].xz, vec2(7.54877666, 5.69840291)));
#endif
vec4 mvPosition = modelViewMatrix * gcC;
float gcR = gcSize * gcSc, gcDraw = max(gcR, -mvPosition.z * uGcPix * 0.75);
vec3 gcV = normalize(cameraPosition - (modelMatrix * gcC).xyz);
float gcS2 = gcV.y * gcV.y, gcSeen = sqrt(gcS2 + GC_FLAT * GC_FLAT * (1.0 - gcS2));
mvPosition.xy += position.xy * gcDraw;
gl_Position = projectionMatrix * mvPosition;
if (gcRk > gcSeen * (gcR * gcR) / (gcDraw * gcDraw)) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);`);
  };
  material.customProgramCacheKey = () => 'foliage-ground-flecks-3';
  return { geometry, material, triangles: n * 2, heads: n };
}
