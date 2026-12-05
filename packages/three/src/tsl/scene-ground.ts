// The scene's soil disc wearing a ground pack, as TSL (scene.ts groundMaterial and its GROUND_HEX): hook `ground`.
//
// A line-for-line translation of this project's GLSL. The hex-tiling: the plane cut into a triangle grid, two vertices
// a tile; each vertex reads the tile at a random offset, and a pixel blends its triangle's three readings by sharpened
// barycentric weight and then by height, so the higher stone or leaf wins (Heitz and Neyret, "High-Performance
// By-Example Noise using a Histogram-Preserving Blending Operator", HPG 2018; Mikkelsen, "Practical Real-Time
// Hex-Tiling", JCGT 11(3), 2022). The normal map is read through the same blend and laid on a tangent frame built
// from the screen derivatives of the tiling coordinates, as three.js's getTangentFrame does with the uv it is given
// (Schüler, "Normal Mapping Without Precomputed Tangents", 2013).
//
// The soil receives shadow and casts none, so the colour may live in colorNode (the shadow pass never builds it).
import type * as THREE from 'three';
import * as TSL from 'three/tsl';
import { MeshStandardNodeMaterial } from 'three/webgpu';
import type { BarkTextures, gpuHooks } from '../index';
import { withOutput } from './output';

/* eslint-disable @typescript-eslint/no-explicit-any */
type N = any;
const { Fn, cross, dFdx, dFdy, dot, exp2, float, floor, fract, inverseSqrt, max, mix, normalize, normalView, positionGeometry, positionView, select, sin, smoothstep, texture, uniform, uv, varying, vec2, vec3, vec4 } = TSL as N;

/** gHash: a pseudo-random offset per grid vertex (the GLSL's sin-dot hash). */
const gHash = (p: N): N => fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))).mul(43758.5453));

/** The soil disc in a loaded ground pack (scene.ts groundMaterial's arguments): hex-tiled, a little darker and greyer
 * than shot, its edge broken by the ground's own height, its roughness from the pack. */
function groundMaterialGPU(t: BarkTextures<THREE.Texture>, alphaMap: THREE.Texture | null, scale: number): THREE.Material {
  const m = new MeshStandardNodeMaterial({ roughness: 1, metalness: 0, transparent: true, depthWrite: false });
  m.envMapIntensity = 0.5;
  m.name = 'foliage-ground';
  const uScale = uniform(1 / scale);
  const gp = varying(positionGeometry.xz, 'fwGp') as N;

  // gTiles(): the pixel's triangle in the grid, its three offsets, and the weights sharpened by height; read() is gRead.
  const P = gp.mul(uScale), dx = dFdx(P), dy = dFdy(P);
  const s = vec2(P.x.sub(P.y.mul(0.57735027)), P.y.mul(1.15470054)).mul(2), b = floor(s), f = s.sub(b);
  const z = float(1).sub(f.x).sub(f.y), up = z.greaterThan(0);
  const w0 = select(up, vec3(z, f.y, f.x), vec3(z.negate(), float(1).sub(f.y), float(1).sub(f.x)));
  const o0 = gHash(select(up, b, b.add(1))).toVar(), o1 = gHash(select(up, b.add(vec2(0, 1)), b.add(vec2(1, 0)))).toVar(), o2 = gHash(select(up, b.add(vec2(1, 0)), b.add(vec2(0, 1)))).toVar();
  const at = (tex: THREE.Texture, o: N): N => (texture(tex, P.add(o)) as N).grad(dx, dy);
  // (the data pack's three readings fetched once and kept: the heights for the weights and the blended data after them
  // are the same texels; the GLSL fetches them twice, T-1127)
  const d0 = at(t.data, o0).toVar('gD0'), d1 = at(t.data, o1).toVar('gD1'), d2 = at(t.data, o2).toVar('gD2');
  const h = vec3(d0.r, d1.r, d2.r);
  const ws = w0.mul(w0).mul(w0).mul(exp2(h.sub(max(max(h.x, h.y), h.z)).mul(12)));
  const w = ws.div(ws.x.add(ws.y).add(ws.z)).toVar('gW');
  const read = (tex: THREE.Texture): N => at(tex, o0).mul(w.x).add(at(tex, o1).mul(w.y)).add(at(tex, o2).mul(w.z));

  const gD = d0.mul(w.x).add(d1.mul(w.y)).add(d2.mul(w.z)).toVar('gD');
  // (map_fragment replaced: the scan a little darker and greyer than shot)
  const gC = read(t.color).rgb.mul(mix(1, gD.b, 0.8));
  const colour = mix(vec3(dot(gC, vec3(0.3, 0.6, 0.1))), gC, 0.8).mul(0.55);
  // (alphamap_fragment, then the edge broken by the ground's height: leaves and stones reach out past it)
  const a0: N = alphaMap ? (texture(alphaMap, uv()) as N).g : float(1);
  m.colorNode = vec4(colour, 1);
  m.opacityNode = smoothstep(0.15, 0.85, a0.mul(1.4).sub(0.2).add(gD.r.sub(0.5).mul(0.9)));
  m.roughnessNode = mix(0.75, 1.0, gD.g);
  // (normal_fragment_begin with its uv swapped for the tiling coordinate, then normal_fragment_maps through the blend)
  m.normalNode = Fn(() => {
    const q0 = dFdx(positionView), q1 = dFdy(positionView), N0 = normalize(normalView);
    const q1p = cross(q1, N0), q0p = cross(N0, q0);
    const Tn = q1p.mul(dx.x).add(q0p.mul(dy.x)), Bn = q1p.mul(dx.y).add(q0p.mul(dy.y));
    const det = max(dot(Tn, Tn), dot(Bn, Bn));
    const k = select(det.equal(0), float(0), inverseSqrt(det));
    const mapN = read(t.normal).xyz.mul(2).sub(1);
    return normalize(Tn.mul(k).mul(mapN.x).add(Bn.mul(k).mul(mapN.y)).add(N0.mul(mapN.z)));
  })();
  return withOutput(m) as unknown as THREE.Material;
}

export const hooks: Partial<typeof gpuHooks> = { ground: groundMaterialGPU };
