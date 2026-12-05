// The bark material as TSL (materials.ts createBarkMaterial, glsl/bark.ts, glsl/moss.ts, the bark's snow): hook `bark`.
//
// How it is built:
//  - The figures: the hook first makes the classic material (with the hook set aside), never compiled, only to take its
//    uniform objects (`userData.wind`: the bark's scale, depth, march steps, tones, scan tint, moss, snow, fade, and the
//    wind's shared ones) and its program key (which bark kind, scan, skin, log, snow, fade). So every number is worked
//    out by the one classic code path, the node material reads the same objects every frame (anything that changes a
//    value there, as the game bark's bake does, changes it here), and `userData.wind` is the very same object.
//  - The vertex side is TSL (glsl/bark.ts barkVertex): trunk space, the collar's parent space and the rest of the
//    varyings, from the `bark`, `barkJoint` and `occlusion` attributes; the wind through windNodes(...).displace.
//  - The fragment work (the height functions of all eight kinds, the scans, the march, the colour, moss, lichen, snow)
//    is WGSL text translated line for line from the GLSL (bark-wgsl.ts), called through wgslFn: 1,300 lines of
//    stateful GLSL, kept comparable line by line. So this material is WebGPU-only (no WebGL 2 fallback of three.js's
//    WebGPURenderer); the stage refuses that fallback anyway (stage-gpu.ts).
//  - The lighting: a PhysicalLightingModel whose direct light is shadowed by the furrows (glsl/bark.ts barkLight and
//    barkLights) and whose reflected light is darkened by the crown's occlusion and the cracks' cavity
//    (glsl/leaf.ts occlusionFragment, glsl/bark.ts barkCavity); specular F90 0.5 (barkMatte).
//  - The bark's colour is set in setupDiffuseColor, not as a colorNode: three.js's shadow pass reads colorNode's alpha,
//    which would run the whole bark in the shadow map. The classic shadow pass (createDepthMaterial) is the wind alone;
//    here the shadow pass takes positionNode (the wind) and nothing else.
import { attribute, cameraViewMatrix, clamp, code, diffuseColor, faceDirection, float, floor, Fn, fract, inverseSqrt, max, min, mix, modelViewMatrix, normalGeometry, normalViewGeometry, positionGeometry, positionLocal, positionView, reference, sampler, screenCoordinate, smoothstep, specularF90, texture, uv, varying, vec2, vec3, vec4, wgslFn, abs } from 'three/tsl';
import { MeshStandardNodeMaterial, PhysicalLightingModel, type Node } from 'three/webgpu';
import type * as THREE from 'three';
import type { Recipe } from '@foliage/core';
import { createBarkMaterial, gpuHooks, type BarkQuality, type BarkRelief, type BarkTextures, type WindSettings, type WindUniforms } from '../index';
import { instanceMatrixOf, windNodes } from './wind';
import { withOutput } from './output';
import { vertexNormalShadowBias } from './leaf';
import { barkSource } from './bark-wgsl';
import { hooks as sceneHooks } from './scene-ground';

// (the order of bark.ts BARK_TYPES: the GLSL's FW_BARK is the index)
const TYPES = ['furrowed', 'plated', 'papery', 'smooth', 'stringy', 'patchy', 'charred', 'weathered'];

/* eslint-disable @typescript-eslint/no-explicit-any */
type N = any;
type Own = Record<string, { value: any }>;

/** The lighting of the bark: three.js's physical model, each direct light dimmed by the furrows' shadow toward it, and
 * the reflected light by the crown's occlusion (occ, 1 open .. 0 deep inside) and the cracks' cavity. */
class BarkLighting extends PhysicalLightingModel {
  constructor(private readonly fw: { shadow: ((L: N) => N) | null; occ: N; cav: N | null }) {
    super();
  }
  direct(input: N, builder: N) {
    super.direct(this.fw.shadow ? { ...input, lightColor: input.lightColor.mul(this.fw.shadow(input.lightDirection)) } : input, builder);
  }
  start(builder: N) {
    super.start(builder);
    // (after every light and the room's light, before they are summed: where the classic shader's aomap_fragment is)
    const { directDiffuse, directSpecular, indirectDiffuse, indirectSpecular } = builder.context.reflectedLight;
    const occ = clamp(this.fw.occ, 0, 1), cav = this.fw.cav ?? float(1), amb = mix(0.15, 1, occ.mul(occ)).mul(cav);
    indirectDiffuse.mulAssign(amb);
    indirectSpecular.mulAssign(amb);
    directDiffuse.mulAssign(mix(0.45, 1, occ).mul(mix(0.85, 1, cav)));
    directSpecular.mulAssign(mix(0.2, 1, occ));
  }
}

/** MeshStandardNodeMaterial with the bark's colour, matte rim and lighting (see the top of this file). */
class BarkNodeMaterial extends MeshStandardNodeMaterial {
  fwColour: N = null;
  fwMatte = false;
  fwLight: ConstructorParameters<typeof BarkLighting>[0] | null = null;
  setupDiffuseColor(builder: N) {
    super.setupDiffuseColor(builder);
    if (this.fwColour) diffuseColor.assign(this.fwColour);
  }
  setupSpecular() {
    super.setupSpecular();
    if (this.fwMatte) specularF90.assign(0.5);
  }
  setupLightingModel() {
    return this.fwLight ? new BarkLighting(this.fwLight) : super.setupLightingModel();
  }
  // (a program of its own, T-1130: the bark's figures are read from this material's own uniform objects outside the
  // node slots, so two species with the same kind of bark hashed alike and the second drew with the first one's colours
  // and wind (world.html's birch, grey-green blotches); three shares a built program, and its uniform objects, by key.
  // The WGSL is the same text, so the GPU program is still compiled once)
  fwSerial = ++barkSerial;
  customProgramCacheKey() { return `${super.customProgramCacheKey()}|bark${this.fwSerial}`; }
}
let barkSerial = 0;

/** The classic material made with the hook set aside (only for its figures; it is never drawn or compiled). */
function classicOf(...args: Parameters<typeof createBarkMaterial>): THREE.Material {
  const keep = gpuHooks.bark;
  gpuHooks.bark = undefined;
  try {
    return createBarkMaterial(...args) as THREE.Material;
  } finally {
    gpuHooks.bark = keep;
  }
}

/** createBarkMaterial's stand-in under WebGPU (same arguments; see the top of this file). */
export function createBarkNodeMaterial(recipe: Recipe, shared: WindUniforms, settings: WindSettings, textures = true, scan?: BarkTextures<THREE.Texture> | null, relief?: BarkRelief | null, quality?: BarkQuality | null): THREE.Material {
  let classic = classicOf(recipe, shared, settings, textures, scan, relief, null);
  // (the baked game bark is another piece's: when the classic factory gives something else for 'baked', that is kept)
  if (quality === 'baked') {
    const baked = classicOf(recipe, shared, settings, textures, scan, relief, quality);
    if (baked.customProgramCacheKey() !== classic.customProgramCacheKey()) return baked;
    classic = baked;
  }
  const key = classic.customProgramCacheKey();
  // (a rock's stone and anything else that is not the bark shader: as the classic factory made it)
  if (!key.startsWith('foliage-bark-')) return classic;
  const own = classic.userData.wind as Own;
  const plain = key === 'foliage-bark-plain-m1';
  const m = new BarkNodeMaterial();
  const c = classic as THREE.MeshStandardMaterial;
  m.color.copy(c.color);
  m.roughness = c.roughness;
  m.metalness = c.metalness;
  m.userData.wind = own;
  m.userData.classicKey = key;
  // (the shadow looked up from a point moved by normalBias along the vertex normal, as WebGL does, not along the bumped
  // shaded normal three's node shadow uses: T-1152, measured in loop/shots/gpu/r13-bias-*; tsl/leaf.ts has the why)
  vertexNormalShadowBias(m as N);
  m.positionNode = windNodes(shared, settings).displace(positionLocal);
  const occ = varying(attribute('occlusion', 'float'), 'fwBarkOcc');
  if (plain) {
    m.fwLight = { shadow: null, occ, cav: null };
    return withOutput(m);
  }

  // The program: kind, scan, skin and so on, from the classic key (materials.ts: foliage-bark-m4-<type>[-scan][-skin][-log][-snow][-fade]).
  const parts = key.slice('foliage-bark-m4-'.length).split('-');
  const type = TYPES.indexOf(parts[0]), has = (s: string) => parts.includes(s);
  const isScan = has('scan') && !!scan;
  const defines: Record<string, string> = { FW_BARK: String(Math.max(0, type)) };
  if (isScan) defines.FW_SCAN = '';
  if (has('skin')) defines.FW_SKIN = '';
  if (has('snow')) defines.FW_SNOW = '';
  if (has('fade')) defines.FW_FADE = '';
  // (a log's own papery and charred bark, glsl/log-bark.ts: the same parts swapped in, under FW_LOG in bark-wgsl.ts)
  if (has('log')) defines.FW_LOG = '';
  const src = barkSource(defines, isScan);

  // Uniforms: the classic objects themselves, read each frame.
  const f = (k: string): N => (own[k] ? reference('value', 'float', own[k]) : float(0));
  const v3 = (k: string): N => reference('value', 'vec3', own[k]);
  const tan = f('uBarkTan'), scale = f('uBarkScale'), grow = f('uBarkGrow'), seed = f('uBarkSeed');
  const join = own.uBarkJoin.value as number[];
  const fade: N = own.uBarkFade ? reference('value', 'vec2', own.uBarkFade) : vec2(3, 8);

  // The vertex side (glsl/bark.ts barkVertex): trunk space and the collar's parent space, the stem, the rest pose.
  const bark = attribute('bark', 'vec4') as N, bj = attribute('barkJoint', 'vec4') as N, uv0 = uv() as N;
  const cg: N = type === 0 ? mix(1, inverseSqrt(tan.mul(tan).add(1)), smoothstep(0.8, 1.1, abs(tan))) : float(1);
  const rg = max(bark.w, 0.002), cs = scale.mul(clamp(grow.mul(max(bark.y, rg).sub(0.12)).div(0.25).add(1), 1, 2.2));
  const K = clamp(floor(rg.mul(6.2832).mul(cg).div(cs).add(0.5)), 1, 255);
  const sy = fract(seed.mul(7.13)).mul(53), v = uv0.y.add(floor(bark.z.mul(97)).mul(3.7));
  const rp = max(bj.z, 0.002), Kp = clamp(floor(rp.mul(6.2832).mul(cg).div(cs).add(0.5)), 1, 255);
  const round = (k: N, u: N, vv: N, r: N, s: N) => k.mul(u.add(tan.mul(vv).div(max(r, 0.03).mul(6.2832))).add(s));
  const qV = isScan
    ? vec2(round(K, uv0.x, v, rg, seed), v.div(min(cs.mul(cg), rg.mul(15.708))).add(sy))
    : vec2(round(K, uv0.x, v, rg, seed.mul(7)), v.div(cs.mul(cg)).add(sy.mul(7)));
  const jV = isScan
    ? vec4(round(Kp, bj.x, bj.y, rp, seed), bj.y.div(min(cs.mul(cg), rp.mul(15.708))).add(sy), bj.z, bj.w)
    : vec4(round(Kp, bj.x, bj.y, rp, seed.mul(7)), bj.y.div(cs.mul(cg)).add(sy.mul(7)), bj.z, bj.w);
  const rest = varying(vec4(positionGeometry, v), 'fwBarkRest') as N;
  // (view units per metre of plant: the model-view's scale. TSL's modelViewMatrix leaves out an instance's matrix, so
  // on an instanced mesh the instance's own first column is carried through it too: the same figure the GLSL got from
  // its modelViewMatrix * instanceMatrix. The instance matrix is the one node the wind reads, so no vertex input is added.)
  const unit = Fn((builder: N) => {
    const axis = builder.object?.isInstancedMesh ? vec4(instanceMatrixOf(builder).element(0).xyz, 0) : vec4(1, 0, 0, 0);
    return varying(modelViewMatrix.mul(axis).xyz.length(), 'fwBarkUnit');
  })();

  // The fragment work (bark-wgsl.ts), once, before the lighting; then its normal, roughness, cavity and shadow.
  const lib = code(src.module, [], 'wgsl');
  const tex: N[] = [];
  if (isScan) {
    const tc = texture(scan!.color), tn = texture(scan!.normal), td = texture(scan!.data);
    tex.push(tc, tn, td, sampler(tc));
  }
  const args: N[] = [
    vec4(scale, f('uBarkDepth'), f('uBarkSteps'), f('uLichen')),
    vec4(f('uBarkFoot'), f('uBarkRough'), f('uBarkCap'), tan),
    vec4(f('uTwigDk'), f('uScanSat'), f('uSnow'), f('uMoss')),
    vec4(f('uMossH'), f('uMossTone'), fade.x, fade.y),
    reference('value', 'vec2', shared.uWindDir),
    vec3(join[0], join[1], join[2]),
    v3('uBarkTop'), v3('uBarkMid'), v3('uBarkDeep'), v3('uBarkAccent'), v3('uLichenA'), v3('uLichenB'), v3('uScanTint'), v3('uMossC'), v3('uMossDir'),
    occ, varying(qV, 'fwBarkQ'), varying(jV, 'fwBarkJ'), varying(bj.y, 'fwBarkJv'), varying(bark, 'fwBarkStem'), rest,
    varying(normalGeometry, 'fwBarkObjN'), unit, varying(cs, 'fwBarkCell'),
    positionView, normalViewGeometry, faceDirection, screenCoordinate, cameraViewMatrix,
    ...tex,
  ];
  const res = (wgslFn(src.entry, [lib]) as N)(args).toVar('fwBarkRes');
  const get = (s: string) => wgslFn(s, [lib]) as N;
  m.fwColour = res;
  m.fwMatte = true;
  m.normalNode = get(src.getters.normal)([res]);
  m.roughnessNode = get(src.getters.rough)([res]);
  const shadow = get(src.getters.shadow);
  m.fwLight = { shadow: (L: N) => shadow([L, res, ...tex]), occ, cav: get(src.getters.cavity)([res]) };
  return withOutput(m) as unknown as THREE.Material;
}

// (the scene's ground pack rides with the bark's hooks: register.ts gathers a fixed list of pieces)
export const hooks: Partial<typeof gpuHooks> = { bark: createBarkNodeMaterial, ...sceneHooks };

export type { Node };
