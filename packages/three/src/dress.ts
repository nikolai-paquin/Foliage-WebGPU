// Sea life on a rock in three.js (T-981, in @foliage/three/extras): any mesh (a grown rock Plant, or a host's own loaded
// model) dressed with the plants and animals its tide bands call for (tide.ts in core says where), as instanced
// meshes: one draw call for each part of each plant used, swaying in the surge as the plants do on their own.
// Written for this project; no code copied.
import * as THREE from 'three';
import { grow, normalise, type Recipe } from '@foliage/core';
import { curl, dressRock, patchOf, tideBelt, TIDE_PLANTS, WALL_SHARE, type DressPlant, type Placement, type TideGroup } from '@foliage/core/extras';
import { gritPars } from './glsl/grit';
import { seaPars } from './skin';
import { surge } from './underwater';
import { partMaterials, toBufferGeometry, windSettingsOf } from './plant';
import { createWindUniforms, updateWind, type WindUniforms } from './wind';
import { PART_NAMES } from '@foliage/core';
import { gpuHooks } from './gpu-hooks';

export interface DressSettings {
  /** A plant's recipe by id (as a scene's `resolve`). */
  resolve: (id: string) => unknown;
  /** The tide range in metres (default 2; 0: no tide, everything under `low` is sea bed); a rock tool's `surface.tide`. */
  tide?: number;
  /** Low water's height in the host's own frame (default 0, the foot of a shore piece). */
  low?: number;
  /** Which default plants: a cold shore's (kelp, wrack, mussels) or a warm reef's (corals, sponges). Default 'cold'. */
  sea?: 'cold' | 'warm';
  /** In place of the defaults: ids with their group, size range, lift and (shells, crusts) patch width. */
  plants?: (typeof TIDE_PLANTS)['cold'];
  /** Dress only near this point of the host's frame (see DressOptions.focus in core). */
  focus?: { at: [number, number, number]; radius: number };
  seed?: number;
  /** A scale on every band's density (default 1). */
  density?: number;
  /** The dressing's triangle budget (default 30,000). */
  budget?: number;
  /** The plants' level of detail (default 0.3; shells and crusts 0.2). */
  detail?: number;
  textures?: boolean;
  /** Paint the bands on the rock as well (default true when there is a tide): barnacle speckle, mussel patches, weed
   * stain, coralline pink, the tar lichen of the splash zone and a wet line at low water, as a rock tool paints them. A host that already wears
   * its own tide paint (one of the owner's rock tool's shore pieces) passes false. */
  stain?: boolean;
  /** Lay the barnacle, mussel, crust and green-weed bands as belts (default true): a skin on the rock's own triangles,
   * the shells drawn on it, real shells only as a sprinkle near `focus` and at the belts' edges (T-984). False: every
   * band as shells, as T-981 did (dense only near a focus: a whole belt of real shells is about 100,000 triangles a m²). */
  belt?: boolean;
}

// The bands' paint, on a copy of the host's surface within the tide (one draw call): each band's colour by its density
// at the pixel (the same bands as tideBand; the grain two octaves of a lattice value noise, after Perlin, "An Image
// Synthesizer", 1985, values in place of gradients; linear colours), mixed by weight, laid over the rock with a polygon
// offset. (no comments inside the GLSL: they would ship in the bundle)
const STAIN = /* glsl */ `
varying vec3 vTp, vTn;
uniform vec2 uTide;
float tB(float x, float a, float b) { return smoothstep(a - 0.04, a + 0.04, x) * (1.0 - smoothstep(b - 0.04, b + 0.04, x)); }
float tH(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float tV(vec3 p) {
  vec3 i = floor(p), f = fract(p), e = vec3(1.0, 0.0, 0.0);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(tH(i), tH(i + e), f.x), mix(tH(i + e.yxy), tH(i + e.xxy), f.x), f.y), mix(mix(tH(i + e.yyx), tH(i + e.xyx), f.x), mix(tH(i + e.yxx), tH(i + 1.0), f.x), f.y), f.z);
}
float tN(vec3 p) { return 0.65 * tV(p) + 0.35 * tV(p * 2.3 + 7.0); }
`;
const STAIN_FRAG = /* glsl */ `
float tA = (vTp.y - uTide.y) / uTide.x, tU = normalize(vTn).y, tS = clamp(0.5 - 0.5 * tU, 0.0, 1.0), tK = tN(vTp * 4.0), tM = tN(vTp * 13.0 + 3.0);
vec4 tC = vec4(0.26, 0.23, 0.17, 1.0) * tB(tA, 0.5, 1.02) * 0.6 * smoothstep(0.3, 0.8, tM)
  + vec4(0.013, 0.013, 0.02, 1.0) * tB(tA, 0.2, 0.62) * smoothstep(0.4, 0.65, tK)
  + vec4(0.07, 0.06, 0.015, 1.0) * tB(tA, -0.2, 0.3) * clamp(tU + 0.7, 0.0, 1.0) * 0.8 * smoothstep(0.35, 0.6, tK)
  + vec4(0.22, 0.12, 0.15, 1.0) * tB(tA, -9.0, 0.45) * (0.05 + 0.35 * tS) * smoothstep(0.3, 0.7, tM)
  + vec4(0.01, 0.01, 0.008, 1.0) * tB(tA, 0.95, 1.25) * 0.5 * smoothstep(0.3, 0.7, tK)
  + vec4(0.012, 0.012, 0.01, 1.0) * (tB(tA, -0.05, 0.05) * 0.8 + tB(tA, -9.0, 0.5) * 0.25);
diffuseColor = vec4(tC.rgb / max(tC.a, 1e-3), min(tC.a, 0.9));
`;
const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _n = new THREE.Matrix3();

// The belts (T-984, redrawn T-985): tideBelt's skin, the cover of each belt a vertex attribute, sharpened at each pixel
// by a fine noise into a ragged edge (what falls under it is cut away, showing the rock or its paint a few millimetres
// below). On it, shells drawn by bSh: a cellular basis (Worley, "A Cellular Texture Basis Function", SIGGRAPH 1996) on a
// 3D jittered lattice, each feature point a shell measured in the rock's tangent plane (so the lattice's slice by the
// surface is irregular, and the farther a point lies off the surface the smaller its shell), each shell turned about a
// direction that wanders slowly over the rock (a patch's shared lean) and the one on top where shells overlap picked by
// a random layer, as a sparse convolution of shapes is (Lewis, "Algorithms for Solid Noise Synthesis", SIGGRAPH 1989).
// Acorn barnacles: low flat-topped cones, 5-9 mm, chalky and matt, six ridged wall plates, a dark diamond opening a
// third of their width. Blue mussels: 3-5 cm long, half as wide, pointed at the umbo, lying overlapped with a shared
// lean, blue-black with growth lines round the umbo (T-994: a dark navy body going near-black to the edge, the umbo worn
// a little paler, wet and glossy; the gaps darker still and matt, and each shell's relief tapering to nothing over a few
// pixels at its edge, so neither rock colour nor a glint shows as a light seam between shells). Coralline crust: a pink lumpy film with pale pores. Green weed: a
// thin wet film laid over the rest in patches, rock showing through (over mussels only as whole patches of
// its own, never a see-through green tint on the shells). All of it colour, roughness and a bump (fwBump,
// glsl/grit.ts), fading to its average colour where the shells are under a pixel. Sizes and colours after Lewis, "The
// Ecology of Rocky Shores", 1964 (plates), in linear values. (no comments inside the GLSL: they would ship)
const BELT = /* glsl */ `
attribute vec4 cover;
varying vec4 vBc;
varying vec3 vBp, vBn;
`;
const SHELL = /* glsl */ `
vec4 bSh(vec3 p, vec3 n, vec3 a, vec3 lw, float jit, float gone, float th) {
  vec3 b = floor(p);
  vec4 o = vec4(0.0, 0.0, 9.0, -1.0);
  float best = -9.0;
  for (int i = 0; i < 27; i++) {
    float fi = float(i);
    vec3 g = b + vec3(mod(fi, 3.0), mod(floor(fi / 3.0), 3.0), floor(fi / 9.0)) - 1.0;
    vec3 h = vec3(fwHash(g), fwHash(g + 17.3), fwHash(g + 41.1)), d = p - g - 0.1 - 0.8 * h;
    float dn = dot(d, n), s = (0.7 + 0.4 * fract(h.x * 7.0)) * (1.0 - smoothstep(th - 0.2, th + 0.2, abs(dn)));
    if (s < 0.3 || h.z < gone) continue;
    d -= n * dn;
    float t = (h.y - 0.5) * jit;
    vec3 x = cos(t) * a + sin(t) * cross(n, a);
    vec2 q = vec2(dot(d, x), dot(d, cross(n, x))) / (s * lw.xy);
    q.y /= max(0.2, 1.0 + lw.z * q.x);
    float r = dot(q, q), k = h.z + 0.3 * (1.0 - r);
    if (r < 1.0 && k > best) { best = k; o = vec4(q, r, h.z); }
  }
  return o;
}
`;
const BELT_FRAG = /* glsl */ `
float bR = 0.8, bH = 0.0;
{
  float mR = 0.6;
  float px = length(fwidth(vBp)), r = fwNoise(vBp * 130.0) * 0.3 + fwNoise(vBp * 37.0) * 0.4 + fwNoise(vBp * 9.0) * 0.3 - 0.5;
  vec4 e = smoothstep(0.42, 0.58, vBc + 0.45 * r);
  e.xz *= 1.0 - e.y;
  vec3 a = vec3(0.0), k = vec3(0.0), c = vec3(0.0), nn = normalize(vBn), D = vec3(fwNoise(vBp * 3.0), fwNoise(vBp * 3.0 + 11.0), fwNoise(vBp * 3.0 + 23.0)) - vec3(0.5, 0.6, 0.5);
  vec3 ax = normalize(D - nn * dot(D, nn) + 1e-4);
  if (e.x > 0.0) {
    vec4 m = bSh(vBp / 0.011, nn, ax, vec3(0.55, 0.55, 0.0), 6.3, 0.1, 0.75);
    float f = fwFade(px / 0.011), ins = step(0.0, m.w), ro = sqrt(m.z), cone = ins * (1.0 - smoothstep(0.5, 1.0, ro)), hole = ins * (1.0 - smoothstep(0.28, 0.36, abs(m.x) + 1.5 * abs(m.y) + 0.06 * sin(m.w * 40.0 + 3.0 * m.x))), pl = ins * cos(atan(m.y, m.x) * 6.0 + 2.0 * m.w) * smoothstep(0.45, 0.6, ro), sl = hole * (1.0 - smoothstep(0.02, 0.06, abs(m.y)));
    vec3 ch = vec3(0.19, 0.185, 0.165) * (0.75 + 0.4 * m.w) * (1.0 - 0.3 * smoothstep(0.5, 1.0, ro) + 0.25 * pl) * (0.8 + 0.4 * mix(0.5, fwNoise(vBp * 900.0), fwFade(px * 900.0)));
    c += e.x * mix(vec3(0.16, 0.152, 0.135), mix(ch, mix(vec3(0.07, 0.065, 0.055), vec3(0.015), sl), hole), f);
    a.x = mix(0.85, ins, f);
    k.x = 0.003 * (cone - 0.5 * hole - 0.4 * sl + 0.1 * pl) * f;
  }
  if (e.y > 0.0) {
    vec4 m = bSh(vBp / 0.022, nn, ax, vec3(1.0, 0.5, 0.3), 0.9, 0.0, 0.95);
    float f = fwFade(px / 0.022), ins = step(0.0, m.w), gl = sin(length(m.xy - vec2(-1.0, 0.0)) * 60.0 + 4.0 * m.w) * fwFade(px / 0.0015), ri = smoothstep(0.55, 1.0, m.z), ed = ins * (1.0 - smoothstep(1.0 - clamp(3.0 * px / 0.022, 0.12, 0.9), 1.0, m.z)), um = (1.0 - smoothstep(-0.95, -0.5, m.x)) * (1.0 - ri);
    vec3 sh = mix(vec3(0.007, 0.009, 0.022) * (0.8 + 0.4 * m.w) * (1.0 + 0.04 * gl), vec3(0.0025, 0.0025, 0.004), ri) + vec3(0.016, 0.016, 0.018) * um;
    c += e.y * mix(vec3(0.006, 0.007, 0.013), mix(vec3(0.0015), sh, ed), f);
    a.y = 1.0;
    k.y = (0.006 * ed * (0.5 * sqrt(max(1.0 - m.z, 0.0)) + 0.25 * (m.x + 1.0) + 0.5 * m.w) + 0.000006 * gl * ins) * f;
    mR = mix(0.6, mix(1.0, 0.4, smoothstep(0.5, 1.0, ed)), f);
  }
  if (e.z > 0.0) {
    vec3 w = skCell(vBp / 0.004);
    float f = fwFade(px / 0.004), pore = 1.0 - smoothstep(0.06, 0.14, w.x), l = fwFbm(vBp * 60.0);
    c += e.z * mix(vec3(0.1, 0.05, 0.06), vec3(0.12, 0.1, 0.095), smoothstep(0.4, 0.7, fwNoise(vBp * 7.0))) * (0.6 + 0.8 * l) * (1.0 + 0.5 * pore * f);
    a.z = smoothstep(0.2, 0.5, l + 0.3 * vBc.z);
    k.z = 0.002 * l - 0.0004 * pore * f;
  }
  float s = e.x + e.y + e.z, al = min(1.0, dot(a, e.xyz)), g0 = 0.8 * fwFbm(vBp * 9.0) + 0.2 * vBc.w, gw = e.w * mix(0.7 * smoothstep(0.48, 0.68, g0), smoothstep(0.64, 0.68, g0), e.y), o = gw + al * (1.0 - gw);
  if (o < 0.005) discard;
  vec3 u = s > 0.0 ? c / s : vec3(0.0);
  diffuseColor = vec4((vec3(0.035, 0.07, 0.016) * (0.7 + 0.6 * fwNoise(vBp * 31.0)) * gw + u * al * (1.0 - gw)) / o, o);
  bH = mix(s > 0.0 ? dot(k, e.xyz) / s : 0.0, 0.0003 * fwNoise(vBp * 150.0), gw);
  bR = mix(s > 0.0 ? dot(vec3(0.92, mR, 0.8), e.xyz) / s : 0.8, 0.8, gw);
}
`;

// T-1010: a warm reef's belt (tideBelt's `warm`: coralline crust and algal turf over nearly all the rock under water):
// the crust a brighter pink-lilac, its paler ground and pores, and nearly solid; the turf an olive-brown film, not the
// cold shore's dark green weed. Colours after Steneck 1986's plates and Littler and Littler 1984, in linear values.
const WARM_BELT = (f: string) => f.replace('vec3(0.1, 0.05, 0.06), vec3(0.12, 0.1, 0.095)', 'vec3(0.2, 0.085, 0.1), vec3(0.24, 0.17, 0.16)')
  .replace('smoothstep(0.2, 0.5, l + 0.3 * vBc.z)', 'smoothstep(0.05, 0.3, l + 0.3 * vBc.z)').replace('vec3(0.035, 0.07, 0.016)', 'vec3(0.07, 0.065, 0.022)')
  // T-1017: the crust in paler and pinker patches a hand or two across, not one lilac; the turf (whose drifts tideBelt
  // lays in the cover) taking its share from the cover more than from the fine noise, and olive-brown, varying
  .replace('* (0.6 + 0.8 * l)', '* mix(vec3(1.0), vec3(1.35, 1.05, 1.0), smoothstep(0.35, 0.75, fwNoise(vBp * 2.3 + 5.0))) * mix(1.0, 1.4, smoothstep(0.45, 0.8, fwNoise(vBp * 4.1 + 9.0))) * (0.6 + 0.8 * l)')
  .replace('g0 = 0.8 * fwFbm(vBp * 9.0) + 0.2 * vBc.w', 'g0 = 0.45 * fwFbm(vBp * 9.0) + 0.55 * vBc.w').replace('* (0.7 + 0.6 * fwNoise(vBp * 31.0)) * gw', '* (0.6 + 0.8 * fwNoise(vBp * 31.0)) * mix(vec3(1.0), vec3(1.25, 1.0, 0.7), fwNoise(vBp * 3.0)) * gw')
  // T-1020: the turf's drifts read at 1-3 m: an olive-brown lighter than the crust's shade and nearly opaque where a
  // drift lies (it was a dark film at 0.7 at most, lost against the crust beyond a metre)
  .replace('vec3(0.07, 0.065, 0.022)', 'vec3(0.12, 0.095, 0.035)').replace('mix(0.7 * smoothstep(0.48, 0.68, g0)', 'mix(0.95 * smoothstep(0.42, 0.6, g0)');

/** The belts as one mesh (one draw call, the rock's triangles in the belts' bands); null when there are none. */
function belts(m: { positions: Float32Array; normals: Float32Array; indices: Uint32Array }, seed: number, tide: number, low: number, warm = false) {
  const b = tideBelt(m, { seed, tide, low, warm });
  if (!b.triangles) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(b.positions, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(b.normals, 3));
  g.setAttribute('cover', new THREE.BufferAttribute(b.cover, 4));
  g.setIndex(new THREE.BufferAttribute(b.indices, 1));
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.7, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  mat.onBeforeCompile = (s) => {
    s.vertexShader = BELT + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvBc = cover; vBp = position; vBn = normal;');
    s.fragmentShader = BELT.replace('attribute vec4 cover;', '') + s.fragmentShader
      .replace('#include <common>', '#include <common>\n' + gritPars + seaPars + SHELL)
      .replace('#include <color_fragment>', warm ? WARM_BELT(BELT_FRAG) : BELT_FRAG)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = bR;')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = fwBump(normal, bH);');
  };
  mat.customProgramCacheKey = () => 'foliage-tide-belt' + (warm ? '-warm' : '');
  // (WebGPU: the TSL material in place of the classic one, tsl/dress.ts; gpu-hooks.ts)
  const mesh = new THREE.InstancedMesh(g, gpuHooks.tideBelt ? gpuHooks.tideBelt(warm) as THREE.Material : mat, 1);
  mesh.setMatrixAt(0, _m.identity());
  // (over the bands' paint, which is drawn first: both are see-through layers on the rock)
  mesh.renderOrder = 2;
  mesh.name = 'belt';
  mesh.receiveShadow = true;
  return mesh;
}

function stain(m: { positions: Float32Array; normals: Float32Array; indices: Uint32Array }, tide: number, low: number) {
  const I: number[] = [], P = m.positions, top = low + 1.3 * tide;
  for (let t = 0; t < m.indices.length; t += 3) if ([0, 1, 2].some((k) => P[m.indices[t + k] * 3 + 1] < top)) I.push(m.indices[t], m.indices[t + 1], m.indices[t + 2]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(m.normals, 3));
  g.setIndex(I);
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.85, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  mat.onBeforeCompile = (s) => {
    s.uniforms.uTide = { value: new THREE.Vector2(tide, low) };
    s.vertexShader = 'varying vec3 vTp, vTn;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvTp = position; vTn = normal;');
    s.fragmentShader = STAIN + s.fragmentShader.replace('#include <color_fragment>', STAIN_FRAG);
  };
  mat.customProgramCacheKey = () => 'foliage-tide-stain';
  // (one instance at the host's origin: drawn as the scene's other layers are, InstancedMesh; WebGPU: the TSL material
  // in place of the classic one, tsl/dress.ts)
  const mesh = new THREE.InstancedMesh(g, gpuHooks.tideStain ? gpuHooks.tideStain(tide, low) as THREE.Material : mat, 1);
  mesh.setMatrixAt(0, _m.identity());
  mesh.name = 'stain';
  // (T-990: the tide it paints, read by @foliage/export's sceneInput to bake the paint to vertex colours)
  mesh.userData.tide = [tide, low];
  mesh.receiveShadow = true;
  return mesh;
}


/** The dressing: a group to add to the host (it is laid out in the host's own frame), its placements and counts. */
export class Dressing extends THREE.Group {
  readonly placements: Placement[];
  readonly stats = { triangles: 0, calls: 0, instances: 0 };
  private readonly winds: [WindUniforms, Recipe['motion']][] = [];
  constructor(placements: Placement[]) { super(); this.placements = placements; this.name = 'dressing'; }
  /** Sets the surge's clock (seconds) and strength (0..1), as Plant.update. */
  update(time: number, strength: number) { for (const [w, m] of this.winds) updateWind(w, time, strength, m); }
  /** @internal */ addWind(w: WindUniforms, m: Recipe['motion']) { this.winds.push([w, m]); }
  dispose() { this.traverse((o) => { const m = o as THREE.InstancedMesh; if (m.isInstancedMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); m.customDepthMaterial?.dispose(); m.dispose(); } }); }
}

/** One mesh of positions, normals and indices from every (non-instanced) mesh under `host`, in host's own frame. */
function surfaceOf(host: THREE.Object3D) {
  host.updateWorldMatrix(true, true);
  const inv = new THREE.Matrix4().copy(host.matrixWorld).invert(), P: number[] = [], N: number[] = [], I: number[] = [];
  // (a grown rock's moss and ivy are not rock: when the host has a bark part, only that)
  const only = host.getObjectByName('bark');
  host.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || (m as THREE.InstancedMesh).isInstancedMesh || o.parent?.name === 'dressing' || (only && o.name !== 'bark')) return;
    const g = m.geometry, pos = g.attributes.position, nor = g.attributes.normal, base = P.length / 3;
    if (!pos || !nor) return;
    _m.multiplyMatrices(inv, m.matrixWorld);
    _n.getNormalMatrix(_m);
    for (let i = 0; i < pos.count; i++) {
      _p.fromBufferAttribute(pos, i).applyMatrix4(_m); P.push(_p.x, _p.y, _p.z);
      _p.fromBufferAttribute(nor, i).applyMatrix3(_n).normalize(); N.push(_p.x, _p.y, _p.z);
    }
    const idx = g.index;
    for (let i = 0; i < (idx ? idx.count : pos.count); i++) I.push(base + (idx ? idx.getX(i) : i));
  });
  return { positions: new Float32Array(P), normals: new Float32Array(N), indices: new Uint32Array(I) };
}

/**
 * Dresses `host` (a rock Plant, or any Object3D with meshes, as a model the page has loaded) by its tide bands. Add the
 * result to the host: `host.add(dressMesh(host, { resolve, tide: 3 }))`, and call its update() with the stage's clock
 * as for a plant. A plant id `resolve` does not know is left out.
 */
export function dressMesh(host: THREE.Object3D, o: DressSettings): Dressing {
  return dressSurface(surfaceOf(host), o);
}

type Surface = ReturnType<typeof surfaceOf>;

function dressSurface(mesh: Surface, o: DressSettings): Dressing {
  const box = new THREE.Box3().setFromArray(mesh.positions), size = box.getSize(_s);
  // (patches bend to a ball as wide as the rock's narrower level side: most of a rock's faces are convex)
  const c = 2 / Math.max(0.2, Math.min(size.x, size.z));
  const grown = new Map<string, { r: Recipe; g: ReturnType<typeof grow>; d: number; patch?: number }>(), plants: DressPlant[] = [];
  const at = (r: Recipe, d: number, patch?: number) => { const g = grow({ ...r, detail: d }); return patch ? curl(g, c) : g; };
  for (const e of o.plants ?? TIDE_PLANTS[o.sea ?? 'cold']) {
    const raw = o.resolve(e.of ?? e.id) as Recipe | undefined;
    if (!raw) continue;
    let r = normalise(raw);
    if (e.over) r = { ...r, structure: { ...r.structure, ...e.over.structure }, surface: { ...r.surface, ...e.over.surface } } as Recipe;
    if (e.patch) r = { ...r, structure: patchOf(r.structure as unknown as { spread: number; blades: number }, e.patch) } as unknown as Recipe;
    const d = e.detail ?? o.detail ?? 0.3, g = at(r, d, e.patch), b = g.bounds;
    grown.set(e.id, { r, g, d, patch: e.patch });
    plants.push({ ...e, triangles: g.stats.triangles, reach: Math.max(0.02, Math.abs(b.min[0]), b.max[0], Math.abs(b.min[2]), b.max[2]) });
  }
  // (as a biome fill does: first where everything would go with no budget, then the plant costing most drawn at half
  // its detail, again while the whole passes the budget, down to 0.02 (shells and crusts keep theirs: a patch at a lower
  // detail loses shells, and is thinned instead); what is still over is then left out)
  const budget = o.budget ?? 30000, belt = o.belt ?? true, ask = { plants, seed: o.seed, tide: o.tide, low: o.low, density: o.density, focus: o.focus, belt, walls: o.sea === 'warm' ? 7 : undefined };
  const want = new Map<string, number>();
  for (const p of dressRock(mesh, { ...ask, budget: Infinity }).placements) want.set(p.plant, (want.get(p.plant) ?? 0) + 1);
  for (let step = 0; step < 16; step++) {
    // (T-1010: on a warm reef the wall cover has its own share of the budget, so what it would take with none is
    // counted at most at that share: else thousands of cheap patches would halve every coral head to nothing)
    const cost = plants.map((p) => (want.get(p.id) ?? 0) * p.triangles), worst = plants.filter((p) => !grown.get(p.id)!.patch && grown.get(p.id)!.d > 0.02).sort((a, b) => cost[plants.indexOf(b)] - cost[plants.indexOf(a)])[0];
    const sum = cost.reduce((a, b, i) => a + (ask.walls && plants[i].cover ? 0 : b), 0) + (ask.walls ? Math.min(budget * (WALL_SHARE[1] - WALL_SHARE[0]), cost.reduce((a, b, i) => a + (plants[i].cover ? b : 0), 0)) : 0);
    if (sum <= budget || !worst) break;
    const e = grown.get(worst.id)!;
    e.d = Math.max(0.02, e.d / 2);
    e.g = at(e.r, e.d, e.patch);
    worst.triangles = e.g.stats.triangles;
  }
  const { placements } = dressRock(mesh, { ...ask, budget });
  const out = new Dressing(placements), tide = o.tide ?? 2;
  if (tide > 0 && o.stain !== false) {
    const st = stain(mesh, tide, o.low ?? 0);
    out.add(st);
    out.stats.calls++;
    out.stats.triangles += (st.geometry.index?.count ?? 0) / 3;
  }
  const bl = belt ? belts(mesh, o.seed ?? 1, tide, o.low ?? 0, o.sea === 'warm') : null;
  if (bl) {
    out.add(bl);
    out.stats.calls++;
    out.stats.triangles += bl.geometry.index!.count / 3;
  }
  for (const [id, { r, g }] of grown) {
    const mine = placements.filter((p) => p.plant === id);
    if (!mine.length) continue;
    const wind = createWindUniforms(), settings = windSettingsOf(g, r);
    out.addWind(wind, r.motion);
    for (const part of PART_NAMES) {
      const data = g.parts[part];
      if (!data) continue;
      const { material, depth } = partMaterials(part, data, r, wind, settings, o.textures ?? true);
      const im = new THREE.InstancedMesh(toBufferGeometry(data, part), material, mine.length);
      mine.forEach((p, i) => im.setMatrixAt(i, _m.compose(_p.fromArray(p.position), _q.fromArray(p.rotation), _s.setScalar(p.scale))));
      im.name = part;
      im.userData.plant = id;
      // (T-990, read by @foliage/export's sceneInput: the recipe and geometry, as a scene's plants carry them)
      im.userData.grown = [r, g];
      im.castShadow = im.receiveShadow = true;
      im.customDepthMaterial = depth;
      im.frustumCulled = false;
      out.add(im);
      out.stats.calls++;
      out.stats.triangles += (data.indices.length / 3) * mine.length;
    }
    out.stats.instances += mine.length;
  }
  return out;
}

/** A scene item's `dress` (scene.json, T-984): its rocks dressed by their tide bands, heights in the scene's metres. */
export interface SceneDress { tide: number; low: number; sea?: 'cold' | 'warm'; budget?: number; focus?: [number, number, number, number] }

/** Problems with a scene item's `dress`, in plain words (none: an empty list). */
export function validateDress(d: unknown): string[] {
  const o = d as Record<string, unknown>, num = (k: string) => typeof o[k] === 'number' && Number.isFinite(o[k]);
  if (!o || typeof o !== 'object' || Array.isArray(o)) return ['dress must be an object'];
  const out = Object.keys(o).filter((k) => !['tide', 'low', 'sea', 'budget', 'focus'].includes(k)).map((k) => `dress has an unknown field: ${k}`);
  if (!num('tide') || (o.tide as number) < 0 || (o.tide as number) > 20) out.push('dress.tide must be a number of metres, 0 to 20');
  if (!num('low') || Math.abs(o.low as number) > 50) out.push('dress.low must be a height in metres, -50 to 50');
  if (o.sea !== undefined && o.sea !== 'cold' && o.sea !== 'warm') out.push("dress.sea must be 'cold' or 'warm'");
  if (o.budget !== undefined && (!num('budget') || (o.budget as number) < 0 || (o.budget as number) > 200000)) out.push('dress.budget must be 0 to 200,000 triangles');
  if (o.focus !== undefined && !(Array.isArray(o.focus) && o.focus.length === 4 && o.focus.every((v) => typeof v === 'number' && Number.isFinite(v)) && o.focus[3] > 0)) out.push('dress.focus must be [x, y, z, radius] in metres');
  return out;
}

const _up = new THREE.Vector3(0, 1, 0), _ax = new THREE.Vector3(), _q2 = new THREE.Quaternion();

/**
 * The add-on's hook for a scene (addons.ts `dress`, called by scene.ts when an item has `dress`): the items' rocks, every
 * instance of their plant as laid out (instances of the same plant at the same detail, from any item, go with it),
 * gathered into one surface in the scene's frame per tide (items with the same tide, low water and sea share one
 * dressing and add their budgets), dressed, and its meshes added to the scene. Returns what the scene's update calls.
 */
export function dressScene(scene: THREE.Group & { stats: { triangles: number; calls: number; instances: number } }, recipe: { items: { dress?: SceneDress }[]; medium?: unknown },
  items: unknown[], groups: { s: unknown; v: number; ground: boolean; at: { x: number; z: number; yaw: number; scale: number; y?: number; tilt?: [number, number] }[] }[],
  variant: (s: never, v: number) => ReturnType<typeof grow>, resolve: (id: string) => unknown, phone: boolean, seed: number) {
  const sets = new Map<string, { d: SceneDress; budget: number; species: Set<unknown> }>();
  recipe.items.forEach((it, i) => {
    if (!it.dress) return;
    const bad = validateDress(it.dress);
    if (bad.length) throw new Error(`A scene item's dress is not valid: ${bad[0]}`);
    const key = JSON.stringify([it.dress.tide, it.dress.low, it.dress.sea ?? 'cold']);
    const e = sets.get(key) ?? { d: it.dress, budget: 0, species: new Set() };
    e.budget += it.dress.budget ?? 20000;
    e.species.add(items[i]);
    sets.set(key, e);
  });
  const out: Dressing[] = [];
  for (const { d, budget, species } of sets.values()) {
    const P: number[] = [], N: number[] = [], I: number[] = [];
    for (const g of groups) {
      if (g.ground || !species.has(g.s)) continue;
      const part = variant(g.s as never, g.v).parts.bark;
      if (!part) continue;
      for (const t of g.at) {
        _q.setFromAxisAngle(_up, t.yaw);
        if (t.tilt) _q.multiply(_q2.setFromAxisAngle(_ax.set(Math.cos(t.tilt[0]), 0, Math.sin(t.tilt[0])), t.tilt[1]));
        _m.compose(_p.set(t.x, t.y ?? 0, t.z), _q, _s.setScalar(t.scale));
        _n.getNormalMatrix(_m);
        const base = P.length / 3, A = part.positions, B = part.normals;
        for (let i = 0; i < A.length; i += 3) {
          _p.set(A[i], A[i + 1], A[i + 2]).applyMatrix4(_m); P.push(_p.x, _p.y, _p.z);
          _p.set(B[i], B[i + 1], B[i + 2]).applyMatrix3(_n).normalize(); N.push(_p.x, _p.y, _p.z);
        }
        for (const k of part.indices) I.push(base + k);
      }
    }
    if (!I.length) continue;
    const f = d.focus, dr = dressSurface({ positions: new Float32Array(P), normals: new Float32Array(N), indices: new Uint32Array(I) }, {
      resolve, tide: d.tide, low: d.low, sea: d.sea, seed, budget: phone ? budget / 2 : budget, detail: phone ? 0.2 : undefined, focus: f && { at: [f[0], f[1], f[2]], radius: f[3] } });
    for (const o of [...dr.children]) {
      o.castShadow &&= !phone;
      // (under water the dressing's weed moves in the surge, as the scene's plants do: underwater.ts)
      if (recipe.medium && (o as THREE.InstancedMesh).isInstancedMesh && o.userData.plant) surge({ material: (o as THREE.Mesh).material as THREE.Material, depth: (o as THREE.Mesh).customDepthMaterial });
      scene.add(o);
    }
    scene.stats.triangles += dr.stats.triangles;
    scene.stats.calls += dr.stats.calls;
    scene.stats.instances += dr.stats.instances;
    out.push(dr);
  }
  return { update: (t: number, k: number) => { for (const d of out) d.update(t, k); } };
}

export type { TideGroup };
