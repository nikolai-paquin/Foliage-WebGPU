// The game tier under WebGPU (T-1117a): its materials as TSL node materials and the drawing side of its bakes.
// Not part of `tsl/register.ts`: the game tier is its own entry (@foliage/three/game), so a page that uses it on
// WebGPU calls registerGameGPU() itself, after registerGPU(). It fills these hooks (gpu-hooks.ts):
//  - `leafLite` (game-leaf.ts createLeafLiteMaterial): the leaf near form's cheaper leaf, a translation of that file's
//    GLSL (liteVertex, liteColour, liteLight, liteFade and glsl/leaf.ts leafMap, leafOcclusionFragment) on three's
//    Lambert node material. The methods are the ones cited there: the leaf's light after Habel, Kusternig and Wimmer,
//    "Physically Based Real-Time Translucency for Leaves", EGSR 2007; the glossy leaf's lobe after Blinn, "Models of
//    Light Reflection for Computer Synthesized Pictures", 1977; the coverage match after Cook, Halstead, Planck and
//    Ryu, "Stochastic Simplification of Aggregate Detail", 2007.
//  - `barkAtlas` (game-bark.ts barkAtlasMaterial): the baked bark worn in a plain physical material.
//  - `gameBake` (game.ts, game-bark.ts): what a bake needs that only three/webgpu has: a float render target, the
//    asynchronous read-back (rows returned bottom first, as WebGL's readPixels gives them), the screen-output switch
//    (bakes are linear), and the bake copies of the detailed node materials (their own colour, or their normal, drawn
//    in place of the lit colour, as the classic bakes' GLSL patches do).
//  - `gameBarkTiled`, `gameBarkTileBake` (game-detailed-bark.ts createGameBarkMaterial, `barkQuality: 'baked'`): the
//    cheap tiled bark and the bake copy that draws its tile, in tsl/game-bark-tile.ts.
import { DoubleSide, FloatType, FrontSide, NearestFilter, Vector3, type Material, type Texture } from 'three';
import * as TSL from 'three/tsl';
import { EnvironmentNode, MeshLambertNodeMaterial, MeshStandardNodeMaterial, PhongLightingModel, PhysicalLightingModel, RenderTarget, type NodeMaterial, type WebGPURenderer } from 'three/webgpu';
import { LEAF_ATLAS_GRID, LEAF_SINGLE_GRID } from '@foliage/core';
import { gpuHooks, type WindSettings, type WindUniforms } from '../index';
import type { BarkAtlas, BarkAtlasLook } from '../game-bark';
import { screenOutput, withOutput } from './output';
import { createGameBarkGPU, gameBarkTileBake, viewArgs } from './game-bark-tile';
import { createBarkNodeMaterial } from './bark';
import { flatFace, snowTerms, toWorld } from './leaf';
import { instanceMatrixOf, isInstanced, windNodes } from './wind';

/* eslint-disable @typescript-eslint/no-explicit-any */
type N = any;
const {
  abs, attribute, clamp, dFdx, dFdy, diffuseColor, dot, faceDirection, float, floor, fract, frontFacing, fwidth, int, length,
  max, min, mix, mod, normalViewGeometry, normalize, positionLocal, positionView, positionViewDirection, pow, reference, select,
  sin, smoothstep, step, texture, uniformArray, uv, varying, vec3, vec4, cross, sqrt, Fn,
} = TSL as any;
const normalViewNode = (TSL as any).normalView;
const LUM = vec3(0.3, 0.6, 0.1);
const PI = Math.PI;

// ---- the room's light on Lambert materials ----

/** The room's light (scene.environment) as WebGL's Lambert takes it: three r187's WebGL programs give a Lambert or Phong
 * material the scene's environment as image-based irradiance only (lights_fragment_maps: iblIrradiance from the
 * PMREM at the normal, times scene.environmentIntensity, added to the sky light before the indirect diffuse), not its
 * reflection. Three's MeshLambertNodeMaterial takes neither from the scene (its BasicEnvironmentNode is a material
 * envMap's reflection mix), so these materials ask for the physical EnvironmentNode, whose irradiance lands in
 * context.iblIrradiance, and add it in their indirect term (T-1117a round 2: the lite leaves were darker and more
 * saturated than WebGL's for want of it). */
const envOf = (builder: N) => (builder.environmentNode ? new EnvironmentNode(builder.environmentNode) : null);
const addIbl = (builder: N) => {
  const ctx = builder.context;
  if (ctx.iblIrradiance) ctx.reflectedLight.indirectDiffuse.addAssign(ctx.iblIrradiance.mul((diffuseColor as N).rgb).mul(1 / PI));
};
/** A plain Lambert node material with the room's irradiance, as WebGL's Lambert (the 'low' quality's cards and bark). */
class LambertIblLighting extends PhongLightingModel {
  constructor() { super(false); }
  indirect(builder: N) { super.indirect(builder); addIbl(builder); }
}
class LambertIblMaterial extends MeshLambertNodeMaterial {
  setupEnvironment(builder: N) { return envOf(builder) as never; }
  setupLightingModel() { return new LambertIblLighting() as never; }
}

// ---- the lite leaf ----

/** Gives a node material a program of its own (T-1130). three's WebGPU renderer shares one built program, and with it
 * the FIRST material's uniform objects and constants, between materials whose node slots hash alike; these materials
 * read their per-plant figures (wind, leaf colour, the light terms) outside the slots, so two plants' copies hashed
 * alike and the second drew with the first one's figures (game4-report's beech). The WGSL text is the same, so the GPU
 * program is still compiled once; only the node build is per material. */
let ownSerial = 0;
export function ownProgram<T>(material: T): T {
  const m = material as unknown as { customProgramCacheKey(): string }, base = m.customProgramCacheKey.bind(m), n = ++ownSerial;
  m.customProgramCacheKey = () => `${base()}|own${n}`;
  return material;
}

interface LiteTerms { trans: N; open: N; strand: N; occ: N; spec: [number, number, number] | null }

/** The lite leaf's light (game-leaf.ts liteLight): Lambert's diffuse, plus the wrapped diffuse, the light through the
 * blade and the rim glow, and for glossy leaves a broad highlight; then the crown's occlusion (leafOcclusionFragment). */
class LiteLighting extends PhongLightingModel {
  constructor(private readonly t: LiteTerms) { super(false); }
  direct(input: N, builder?: N) {
    super.direct(input, builder);
    const { lightDirection: L, lightColor: C, reflectedLight: R } = input;
    const t = this.t, Nn = normalViewNode as N, V = positionViewDirection as N, mat = (diffuseColor as N).rgb;
    const ndl = dot(Nn, L);
    const wrapped = max(0, ndl.add(0.4).div(1.4)).sub(max(ndl, 0));
    R.directDiffuse.addAssign(C.mul(max(wrapped, 0)).mul(mat.mul(1 / PI)).mul(0.35));
    const back = max(0, ndl.negate()), forward = pow(max(0, dot(V, L.negate())), 4);
    const rim = abs(dot(Nn, V)).oneMinus();
    const through = min(back.mul(0.28).add(forward.mul(back.mul(0.35).add(0.08))), 0.32).add(rim.mul(rim).mul(rim).mul(clamp(dot(V, L).negate().add(0.4), 0, 1)).mul(0.4));
    // (needle tufts are thick and matte: almost no light comes through them)
    R.directDiffuse.addAssign(C.mul(t.trans).mul(t.open).mul(t.strand.mul(-0.85).add(1)).mul(through));
    if (t.spec) {
      const [k, n, cap] = t.spec;
      const nh = max(dot(Nn, normalize(L.add(V))), 0);
      const sp = pow(nh, n).mul(k * (n + 2) * 0.125).mul(max(ndl, 0)).mul(select(frontFacing as N, float(1), float(0.4)));
      const hue = mat.div(max(max(mat.g, mat.r), 1e-3));
      R.directSpecular.addAssign(C.mul(min(sp, cap)).mul(mix(vec3(1), hue, 0.4)));
    }
  }
  indirect(builder: N) {
    super.indirect(builder);
    addIbl(builder);
    const R = builder.context.reflectedLight, occ = clamp(this.t.occ, 0, 1);
    const amb = mix(vec3(0.5, 0.55, 0.62), vec3(1), pow(occ, 1.5));
    R.indirectDiffuse.mulAssign(amb);
    R.directDiffuse.mulAssign(mix(0.7, 1, occ));
    R.directSpecular.mulAssign(mix(0.25, 1, occ));
  }
}

/** Lambert node material with the lite leaf's colour, cut-out and light, and the room's irradiance as WebGL's
 * Lambert takes it (envOf, addIbl). */
class LiteLeafMaterial extends MeshLambertNodeMaterial {
  fwTerms!: LiteTerms;
  fwColour!: N;
  fwFade: { act: N; held: N; hard: N } | null = null;
  setupLightingModel() { return new LiteLighting(this.fwTerms) as never; }
  setupEnvironment(builder: N) { return envOf(builder) as never; }
  setupDiffuseColor() {
    const f = this.fwFade, c = this.fwColour;
    (diffuseColor as N).assign(f ? vec4(c.rgb, select(f.act, this.alphaToCoverage ? f.held : f.hard, c.a)) : c);
    if (this.alphaTest > 0) (diffuseColor as N).a.lessThan(this.alphaToCoverage ? 0.02 : 0.5).discard();
  }
}

/** createLeafLiteMaterial's stand-in under WebGPU (same arguments; `detailed` is tsl/leaf.ts's node material). */
function createLeafLiteGPU(detailed: Material, gain: number, thin: number, scale = 1, matchPx?: number, spec?: [number, number, number] | null, matchDefault = 1.5): Material {
  const own = detailed.userData.wind as Record<string, { value: any }>;
  const [map] = (detailed.userData.textures as [Texture, Texture] | null) ?? [null];
  const r = (k: string, type: string): N => reference('value', type, own[k]);
  // (the wind as the detailed leaf has it: rebuilt from the same uniform objects, so one clock moves both)
  const settings: WindSettings = { height: own.uHeight.value, sway: own.uSway.value, flutter: own.uFlutter.value, stiffness: own.uStiffness.value, brushLean: own.uBrushLean?.value ?? 0, brushFlutter: own.uBrushFlutter?.value ?? 0 } as WindSettings;
  const w = windNodes(own as unknown as WindUniforms, settings);
  const G = LEAF_ATLAS_GRID, S = LEAF_SINGLE_GRID;

  // (the detailed leaf's varyings, glsl/leaf.ts leafVertex)
  const windA = attribute('wind', 'vec4') as N, tintA = attribute('tint', 'float') as N;
  // (packed four to a varying, T-1130: WebGPU allows 16 fragment inputs, and the forest's fade, instancing, shadows and
  // the snow's terms took the lite leaf one over with a varying each; the values are the same)
  const upY = normalize(TSL.normalGeometry as N).y;
  const o0 = clamp(attribute('occlusion', 'float').sub(0.3).div(0.7), 0, 1);
  const vPackA = varying(vec4(attribute('occlusion', 'float'), fract(tintA), windA.y, windA.z.add((w.phase as N).mul(5.3)))) as N;
  const vPackB = varying(vec4(mod(floor(floor(tintA).div(vec3(1, 32, 1024))), 32).div(31), o0.mul(o0).mul(thin))) as N;
  const vOcc = vPackA.x as N, vTint = vPackA.y as N, vTip = vPackA.z as N, vClump = vPackA.w as N;
  const vSea = vPackB.xyz as N, vLiteOpen = vPackB.w as N;
  // (liteVertex: every term the same over a leaf, worked out once a vertex)
  const variation = r('uVariation', 'float');
  const shift = mix(vec3(0.85, 0.95, 1.08), vec3(1.15, 1.06, 0.72), fract(tintA));
  const tv = fract(tintA);
  let K: N = mix(vec3(1), shift, variation).mul(fract(tv.mul(7.31)).sub(0.5).mul(0.6).mul(variation).add(1)).mul(vec3(0.7, 0.82, 0.72));
  K = K.mul(vec3(1).add(fract(tv.mul(3.17)).sub(0.5).mul(vec3(0.5, 0.4, 0.15))).add(fract(tv.mul(13.1)).sub(0.5).mul(vec3(0.12, 0, -0.12)))).mul(windA.y.mul(0.25).add(0.82));
  K = K.mul(vec3(1).add(fract(windA.z.add((w.phase as N).mul(5.3)).mul(7.77)).sub(0.5).mul(0.7).mul(vec3(0.6, 0.5, 0.18))));
  const vPackC = varying(vec4(K.mul(gain), upY)) as N;
  const vLiteK = vPackC.xyz as N, vFwUp = vPackC.w as N;
  const od = o0.mul(mix(0.5, 1, upY.mul(0.5).add(0.5)));
  const vLiteD = varying(vec4(vec3(0.8, 0.83, 0.88).add(vec3(0.16, 0.13, 0.04).mul(pow(od, 2.5))), od.mul(0.25).add(0.8))) as N;

  // (leafMap: the atlas inside the leaf's own cell, its alpha sharpened to the pixel, far leaves as solid blobs)
  const uvA = uv() as N;
  // (Lambert's colour as the classic lite material takes it from the detailed one: the leaf pack's tint, white under a
  // painted atlas, the recipe's leaf colour without one; handed over by tsl/leaf.ts as userData.leafBase)
  const base: N = (detailed.userData.leafBase as N | undefined) ?? vec3(1);
  let rgb: N = base, alpha: N = float(1), far: N = float(0), strand: N = float(0), single: N = float(0);
  let rho: N = float(1), atlasSize: N = float(1024), fade: { act: N; held: N; hard: N } | null = null;
  if (map) {
    atlasSize = r('uAtlasSize', 'float');
    const dx = dFdx(uvA), dy = dFdy(uvA);
    const cell = clamp(floor(uvA.mul(G)), 0, G - 1), loc = uvA.mul(G).sub(cell);
    rho = max(length(dx), length(dy)).mul(atlasSize);
    const cellTexels = atlasSize.div(G);
    const margin = min(0.25, max(1, rho).mul(0.5).div(cellTexels));
    const tex = (texture(map, cell.add(clamp(loc, margin, margin.oneMinus())).div(G)) as N).grad(dx, dy);
    const a = clamp(tex.a.sub(0.5).div(max(fwidth(tex.a), 1e-4)).add(0.5), 0, 1);
    const cluster = max(step(S, cell.x), step(S, cell.y));
    const px = cellTexels.div(max(rho, 1e-4)).mul(mix(1, r('uClusterLeaf', 'float'), cluster));
    const farPx = r('uFarPx', 'float');
    far = smoothstep(farPx.mul(0.55), farPx, px).oneMinus();
    const T = clamp(loc.y.sub(0.085).div(0.89), 0, 1);
    const half = r('uLeafHalf', 'float').mul(0.88).mul(pow(max(sin(pow(T, 0.8).mul(PI)), 0), 0.6));
    const sd = half.sub(abs(loc.x.sub(0.5)));
    const B = clamp(sd.div(max(fwidth(sd), 1e-5)).add(0.5), 0, 1);
    const idx = cell.x.add(cell.y.mul(G));
    const cc = (map.userData.cellColour as number[] | undefined) ?? [];
    const farC0 = (uniformArray(Array.from({ length: G * G }, (_, i) => new Vector3(cc[i * 3] ?? 0.08, cc[i * 3 + 1] ?? 0.18, cc[i * 3 + 2] ?? 0.04)), 'vec3') as N).element(int(idx));
    const lc = max(dot(farC0, LUM), 1e-4), lt = dot(tex.rgb, LUM);
    const farC = mix(farC0, farC0.mul(clamp(lt.mul(1.08).div(lc), 0.6, 1.3)), cluster);
    rgb = base.mul(mix(tex.rgb, farC, far));
    alpha = mix(mix(a, B, far), a, cluster);
    single = cluster.oneMinus();
    const sc = r('uStrandCell', 'float');
    strand = max(step(abs(idx.sub(sc)), 0.4999), cluster.mul(step(sc, -1.5)));
    // (liteFade, T-968: the coverage match for enlarged leaves; a single leaf's far blob is left as it is)
    if (scale > 1.001) {
      const dxd = dx.mul(scale), dyd = dy.mul(scale), rd = max(length(dxd), length(dyd)).mul(atlasSize);
      const md = min(0.25, max(1, rd).mul(0.5).div(cellTexels));
      const ad = (texture(map, cell.add(clamp(loc, md, md.oneMinus())).div(G)) as N).grad(dxd, dyd).a;
      const act = cluster.mul(step(cellTexels.div(max(rd, 1e-4)), (matchPx ?? matchDefault)));
      // (with alpha to coverage the alpha is held to the detailed card's sharpened alpha, else the plain 0.5 test: which
      // one is chosen when the shader is built, as the GLSL's #ifdef ALPHA_TO_COVERAGE chooses)
      fade = { act: act.greaterThan(0.5), held: min(alpha, clamp(ad.sub(0.5).div(max(fwidth(ad), 1e-4)).add(0.5), 0, 1)), hard: select(ad.lessThan(0.5), float(0), alpha) };
    }
  }

  // (liteColour: the per-leaf colour, the depth tone, the season, the underside)
  let c: N = rgb.mul(vLiteK);
  c = mix(vec3(dot(c, LUM)), c, vLiteD.w).mul(vLiteD.rgb);
  const turn = min(1, vSea.x.mul(fract(vClump.mul(5.13)).mul(1.5).add(2)));
  const hueA = clamp(fract(vClump.mul(3.7)).mul(1.3).sub(0.15).add(fract(vTint.mul(3.7)).sub(0.5).mul(0.25)), 0, 1);
  c = vec3(c.x, c.y, c.z.mul(smoothstep(0, 0.3, turn).mul(-0.7).add(1)));
  const L6 = dot(c, LUM).mul(6);
  c = mix(c, mix(vec3(0.55, 0.32, 0.015), r('uAutumn', 'color'), sqrt(hueA).mul(smoothstep(0.2, 1, turn))).mul(L6), turn);
  c = mix(c, vec3(0.13, 0.05, 0.015).mul(L6), vSea.y);
  c = c.mul(vec3(1).add(vSea.z.mul(vec3(0.5, 0.25, -0.3))));
  c = mix(c, r('uTip', 'color').mul(L6).mul(0.5), r('uTipAmount', 'float').mul(smoothstep(0.8, 1, vTip)).mul(turn.oneMinus()));
  const trans = mix(c.mul(1.45), r('uTransColour', 'color'), 0.3).mul(r('uTrans', 'float')).mul(far.mul(-0.5).add(1));
  const uUnder = r('uUnder', 'color'), hasUnder = step(1e-4, dot(uUnder, vec3(1)));
  const underC = mix(mix(c, vec3(dot(c, LUM)), 0.3).mul(1.12), mix(uUnder.mul(dot(c, LUM)).div(max(dot(uUnder, LUM), 1e-3)), uUnder, 0.5).mul(1.12), hasUnder);
  c = select((frontFacing as N).or(strand.greaterThan(0.5)), c, underC);
  // (T-951 snow on the lite leaves, game-leaf.ts liteSnow: the detailed leaf's snow test (the card's true facing, the
  // shaded side, how the leaf faces in the crown, how far out it is) and its laying-on (tsl/leaf.ts snowTerms, after
  // Fearing 2000 and Warren 1982), a hashed cell value in place of the value noise; only for a recipe with snow)
  let transS: N = trans;
  if (own.uSnow) {
    const sn = snowTerms(r('uSnow', 'float'));
    const vFwPos = varying(TSL.positionGeometry.add((w.phase as N).mul(31))) as N;
    const n = fract(sin(dot(floor(vFwPos.mul(3)), vec3(12.9898, 78.233, 37.719))).mul(43758.5453));
    const o = clamp(vOcc.sub(0.3).div(0.7), 0, 1);
    const up = sn.k.mul(0.35).add(toWorld(flatFace()).y.mul(0.65)).add((TSL.normalWorld as N).y.mul(0.2)).add(vFwUp.mul(0.3)).add(vFwUp.mul(abs(vFwUp)).mul(0.4)).add(o.mul(0.3)).sub(0.1);
    const s = sn.k.mul(0.1).add(0.9).mul(sn.cover(up, n));
    c = sn.lay(s, n, c);
    transS = trans.mul(s.oneMinus());
  }

  const m = new LiteLeafMaterial();
  m.side = DoubleSide;
  m.alphaTest = detailed.alphaTest;
  m.positionNode = w.displace(positionLocal);
  m.fwColour = vec4(c, alpha);
  m.fwFade = fade;
  // (the shadow pass reads colorNode's alpha only: kept to the cut-out, none of the colour work)
  m.colorNode = vec4(vec3(1), alpha);
  // (a needle tuft keeps its own normal from either side, lit as one bundle of strands)
  if (map) m.normalNode = select(strand.greaterThan(0.5), normalize(normalViewGeometry), normalize(normalViewGeometry).mul(faceDirection));
  m.fwTerms = { trans: transS, open: vLiteOpen, strand, occ: vOcc, spec: spec ?? null };
  m.name = 'foliage-leaf-lite';
  m.userData.leafCard = true;
  m.userData.wind = own;
  m.userData.textures = detailed.userData.textures;
  m.userData.lite = { uLiteGain: { value: gain }, uLiteThin: { value: thin }, ...(scale > 1.001 ? { uLiteScale: { value: scale } } : {}) };
  void single; void rho;
  ownProgram(m);
  return withOutput(m as unknown as NodeMaterial) as unknown as Material;
}

// ---- the baked bark's material ----

/** barkAtlasMaterial's stand-in (game-bark.ts): the atlas's colour (read a mip sharper), cavity, normal in the chart's
 * frame and roughness, the crown's occlusion (glsl/leaf.ts occlusionFragment) and the cavity on the light, F90 0.5. */
class AtlasBarkLighting extends PhysicalLightingModel {
  constructor(private readonly occ: N, private readonly cav: N) { super(); }
  start(builder: N) {
    super.start(builder);
    // (after every light and the room's light, before they are summed: where the classic shader's aomap_fragment is)
    const { directDiffuse, directSpecular, indirectDiffuse, indirectSpecular } = builder.context.reflectedLight;
    const occ = clamp(this.occ, 0, 1), amb = mix(0.15, 1, occ.mul(occ));
    indirectDiffuse.mulAssign(amb.mul(this.cav));
    indirectSpecular.mulAssign(amb.mul(this.cav));
    directDiffuse.mulAssign(mix(0.45, 1, occ).mul(mix(0.85, 1, this.cav)));
    directSpecular.mulAssign(mix(0.2, 1, occ));
  }
}
class AtlasBarkMaterial extends MeshStandardNodeMaterial {
  fwOcc: N = null; fwCav: N = null; fwColour: N = null;
  // (each its own program: the atlas is read in fwColour, which three's default key does not see, so two plants'
  // atlas barks shared one program and the second wore the first's atlas, T-1117a, world.html's blotched beech)
  fwKey = '';
  customProgramCacheKey() { return this.fwKey; }
  setupDiffuseColor() { (diffuseColor as N).assign(this.fwColour); }
  setupSpecular() { super.setupSpecular(); (TSL as any).specularF90.assign(0.5); }
  setupLightingModel() { return new AtlasBarkLighting(this.fwOcc, this.fwCav) as never; }
}

function barkAtlasGPU(a: BarkAtlas, shared: WindUniforms, settings: WindSettings, look: BarkAtlasLook = {}): Material {
  const m = new AtlasBarkMaterial();
  m.metalness = 0; m.roughness = 1;
  const w = windNodes(shared, settings);
  m.positionNode = w.displace(positionLocal);
  const nrm = look.normal ?? true, bias = look.bias ?? -1, uvA = uv() as N;
  const col = (texture(a.colour, uvA) as N).bias(bias);
  const surf: N = nrm ? (texture(a.surface, uvA) as N).bias(bias) : vec4(0.5, 0.5, 1, 0.92);
  m.fwColour = vec4(col.rgb, 1);
  m.fwCav = col.a;
  m.fwOcc = varying(attribute('occlusion', 'float'));
  m.roughnessNode = surf.a;
  if (nrm) {
    // (the chart's frame from the screen derivatives of the position and atlas coordinate, as three's getTangentFrame,
    // each axis made unit, since a chart's texels may be longer one way than the other)
    m.normalNode = Fn(() => {
      const n0 = normalize(normalViewGeometry).mul(faceDirection);
      const q0 = dFdx(positionView), q1 = dFdy(positionView), st0 = dFdx(uvA), st1 = dFdy(uvA);
      const q1p = cross(q1, n0), q0p = cross(n0, q0);
      const T = q1p.mul(st0.x).add(q0p.mul(st1.x)), B = q1p.mul(st0.y).add(q0p.mul(st1.y));
      const lt = max(length(T), 1e-12), lb = max(length(B), 1e-12), mn = surf.xyz.mul(2).sub(1);
      const ok = length(T).greaterThan(0).and(length(B).greaterThan(0));
      return select(ok, normalize(T.div(lt).mul(mn.x).add(B.div(lb).mul(mn.y)).add(n0.mul(mn.z))), n0);
    })();
  }
  m.userData.barkAtlas = a;
  // (the classic material's `map`, which a node material must not carry (it would be multiplied in again): for readers
  // such as the studio's Export GLB, which writes it as the bark picture, T-1130)
  m.userData.colourMap = a.colour;
  m.userData.wind = w.own;
  m.name = 'foliage-leafnear-barkatlas';
  m.fwKey = `${m.name}-${nrm ? 'n' : 'f'}-${++bakeSerial}`;
  if (look.normal === undefined && look.bias === undefined) m.addEventListener('dispose', () => { a.colour.dispose(); a.surface.dispose(); });
  return withOutput(m as unknown as NodeMaterial) as unknown as Material;
}

// ---- the bakes' drawing under WebGPU ----

/** What game.ts and game-bark.ts ask of WebGPU for a bake (hook `gameBake`). */
export interface GameBakeGPU {
  /** A float render target, w × h, nearest-filtered, no mips; with a depth buffer when `depth`. */
  target(w: number, h: number, depth: boolean): RenderTarget;
  /** The target's pixels, rows from the bottom (as WebGL's readPixels gives them), linear floats. */
  read(renderer: WebGPURenderer, target: RenderTarget, w: number, h: number): Promise<Float32Array>;
  /** Off (0) for the bake's draws, back on (1) after: bakes are kept linear (tsl/output.ts). */
  output(on: boolean): void;
  /** A copy of a detailed node material that draws, in place of its lit colour: 'albedo' (the card bake, game.ts
   * albedoOf) its base colour ('colour') or its shaded normal and occlusion ('normal'); 'atlas' (the bark atlas bake,
   * game-bark.ts bakeMaterial) at each vertex's `barkAtlasUv`, its base colour and cavity ('colour') or its normal in
   * the chart's frame and roughness ('surface'). `px`, when given, scales every derivative the material takes (the card
   * bake's screen scale, game.ts bakePx). */
  material(m: Material, kind: 'albedo' | 'atlas', mode: 'colour' | 'normal' | 'surface', px?: { value: number }): Material;
}

// (whether a WebGPU read-back's first row is the picture's top: three.js draws a render target with clip-space y up at
// row 0, where WebGL's readPixels puts row 0 at the bottom)
const FLIP = true;

/** A shallow copy of a node material: the same nodes and the same custom fields (a node may sit in several materials;
 * each is built afresh), its own id. */
function nodeCopy(m: Material): any {
  const c = new (m.constructor as new () => any)();
  for (const k of Object.keys(m)) {
    if (/^(id|uuid|userData|version|setupFog)$/.test(k) || (k.startsWith('_') && k !== '_alphaTest')) continue;
    c[k] = (m as any)[k];
  }
  c.userData = m.userData;
  return c;
}

/** The WGSL derivative calls (dpdx, dpdy, fwidth and their fine and coarse forms) in `code`, each multiplied by `s`
 * (an expression): the WebGPU twin of the classic card bake's `#define dFdx(x) (dFdx(x) * uGameBakePx)` (game.ts
 * albedoOf). Every derivative the detailed shaders take, the textureSampleGrad gradients among them, is scaled; the
 * implicit derivatives of a plain textureSample are not, as in the GLSL. Calls are found by their names and their
 * brackets matched, the text between kept as it is (with any derivative inside it scaled in turn). */
const DERIV = /\b(dpdx|dpdy|fwidth|dpdxFine|dpdyFine|dpdxCoarse|dpdyCoarse|fwidthFine|fwidthCoarse)\s*\(/g;
export function scaleDerivatives(code: string, s: string): string {
  let out = '', i = 0;
  for (;;) {
    DERIV.lastIndex = i;
    const m = DERIV.exec(code);
    if (!m) return out + code.slice(i);
    let depth = 1, j = m.index + m[0].length;
    while (j < code.length && depth) { const ch = code[j]; if (ch === '(') depth++; else if (ch === ')') depth--; j++; }
    out += `${code.slice(i, m.index)}(${m[1]}(${scaleDerivatives(code.slice(m.index + m[0].length, j - 1), s)}) * ${s})`;
    i = j;
  }
}

/** Has the material's fragment code scale every derivative by the uniform `px` (see scaleDerivatives): the uniform is
 * named, made part of the output so it is declared, and its name found in the finished code. The TSL leaf and bark
 * take their derivative functions at import, so no node can be swapped in; the code is patched in the builder's last
 * step instead, for the bake copies alone. */
function withBakePx(c: any, px: { value: number }) {
  const u = (TSL as any).uniform(1).setName('fwBakePx').onObjectUpdate(() => px.value);
  c.outputNode = c.outputNode.add(vec4(u.mul(0)));
  const build = c.build.bind(c);
  c.build = (builder: N) => {
    const code = builder.buildCode.bind(builder);
    builder.buildCode = () => {
      code();
      const name = /\b\w+\.fwBakePx\b/.exec(builder.fragmentShader)?.[0];
      if (name) builder.fragmentShader = scaleDerivatives(builder.fragmentShader, name);
    };
    return build(builder);
  };
  const pk = `${c.name}-bakepx-${++bakeSerial}`;
  c.customProgramCacheKey = () => pk;
}

let bakeSerial = 0;
function bakeMaterial(m: Material, kind: 'albedo' | 'atlas', mode: 'colour' | 'normal' | 'surface', px?: { value: number }): Material {
  const src = m as any, c = nodeCopy(m);
  c.alphaToCoverage = false; c.fog = false; c.transparent = false;
  // (both faces: a cluster is seen from whichever side its card faces; the atlas's charts are drawn wound one way)
  c.side = DoubleSide;
  const occ: N = src.terms?.occ ?? src.fwLight?.occ ?? src.fwOcc ?? null, cav: N = src.fwLight?.cav ?? float(1);
  const rough: N = src.roughnessNode ?? float(src.roughness ?? 1);
  if (kind === 'atlas') c.vertexNode = vec4(attribute('barkAtlasUv', 'vec2').mul(2).sub(1), 0, 1);
  // (with a vertexNode set three rebuilds positionView from the fake clip position, so the atlas bake gives the bark,
  // and its own frame below, the view position and normal as varyings of its own: see game-bark-tile.ts viewArgs)
  const MWm = (TSL as any).modelWorldMatrix as N, CVm = (TSL as any).cameraViewMatrix as N;
  const vp: N = kind === 'atlas' ? varying(CVm.mul(MWm.mul(vec4((TSL as any).positionGeometry, 1))).xyz, 'fwTileV') : positionView;
  const vn: N = kind === 'atlas' ? varying(CVm.mul(MWm.mul(vec4((TSL as any).normalGeometry, 0))).xyz, 'fwTileN') : normalViewGeometry;
  const keep: N = kind === 'atlas' ? vec4(dot(vp, vn).mul(0)) : vec4(0);
  if (mode === 'colour') c.outputNode = vec4((diffuseColor as N).rgb, kind === 'atlas' ? cav : 1).add(keep);
  else if (mode === 'normal') c.outputNode = vec4(normalize(normalViewNode as N).mul(0.5).add(0.5), occ ? clamp(occ, 0, 1) : float(1));
  else {
    // (the chart's frame: drawn in atlas space, the screen's x and y are the chart's round and along, so the
    // position's screen derivatives are the surface's tangents in those directions)
    c.outputNode = Fn(() => {
      const gN = normalize(vn), t0 = dFdx(vp), b0 = dFdy(vp);
      const gT = normalize(t0.sub(gN.mul(dot(gN, t0)))).toVar();
      const gB = normalize(b0.sub(gN.mul(dot(gN, b0))).sub(gT.mul(dot(gT, b0))));
      const nn = normalize(normalViewNode as N);
      return vec4(vec3(dot(nn, gT), dot(nn, gB), dot(nn, gN)).mul(0.5).add(0.5), rough);
    })().add(keep);
  }
  if (kind === 'atlas') {
    const build = c.build.bind(c);
    c.build = (builder: N) => {
      const code = builder.buildCode.bind(builder);
      builder.buildCode = () => { code(); builder.fragmentShader = viewArgs(builder.fragmentShader); };
      return build(builder);
    };
  }
  c.name = `${m.name || 'foliage'}-gamebake-${kind}-${mode}`;
  // (each copy its own program: look-alike node materials share one, and with it the first one's uniform objects, so
  // a second tree's bake drew with the first tree's bark or leaf figures; ground-report T-1115)
  const ck = `${c.name}-${++bakeSerial}`;
  c.customProgramCacheKey = () => ck;
  if (px) withBakePx(c, px);
  void FrontSide;
  return c;
}

const bakeApi: GameBakeGPU = {
  target: (w, h, depth) => new RenderTarget(w, h, { type: FloatType, depthBuffer: depth, minFilter: NearestFilter, magFilter: NearestFilter, generateMipmaps: false }),
  async read(renderer, target, w, h) {
    const raw = await renderer.readRenderTargetPixelsAsync(target, 0, 0, w, h) as unknown as ArrayLike<number> & { length: number };
    const out = new Float32Array(w * h * 4), row = w * 4;
    // (a read-back may come padded to 256 bytes a row)
    const stride = raw.length >= w * h * 4 ? Math.floor(raw.length / h) : row;
    for (let y = 0; y < h; y++) {
      const from = (FLIP ? h - 1 - y : y) * stride;
      for (let k = 0; k < row; k++) out[y * row + k] = raw[from + k];
    }
    return out;
  },
  output(on) { screenOutput.value = on ? 1 : 0; },
  material: bakeMaterial,
};

// ---- registration ----

/** Turns the game tier's material factories and bakes over to WebGPU on this page (after registerGPU(); once). */
export function registerGameGPU(): void {
  Object.assign(gpuHooks, {
    leafLite: createLeafLiteGPU,
    gamePlant: gamePlantGPU,
    barkAtlas: barkAtlasGPU,
    gameBake: () => bakeApi,
    // (the cheap tiled bark, `barkQuality: 'baked'`, and its tile's bake copy: tsl/game-bark-tile.ts)
    gameBarkTiled: createGameBarkGPU,
    gameBarkDetailed: createBarkNodeMaterial,
    gameBarkTileBake: gameBarkTileBake,
  });
}

// ---- the GamePlant's cards and bark (game.ts GamePlant: cards, bakedCardsMaterial, the drawn bark) ----

/** What GamePlant hands the `gamePlant` hook: the figures its classic materials are made from. */
export interface GamePlantMaterialArgs {
  high: boolean; along: boolean; baked: boolean; map: Texture; bakedNormal?: Texture; face: number; back: number;
  roughness: number; envMapIntensity: number; trans: number; transColour: { r: number; g: number; b: number };
  barkMap: Texture; wind: WindUniforms; settings: WindSettings;
}

/** The cards' light (game.ts occFrag, backlight, backlightLow, bakedBacklight): the detailed occlusion on each card
 * with the highlight capped ('high'), and the light through the leaves from each light behind them, added after the
 * occlusion as the GLSL adds it at the end (after Barré-Brisebois and Bouchard, "Approximating Translucency for a Fast,
 * Cheap and Convincing Subsurface-Scattering Look", GDC 2011). */
function cardLighting(Base: any, o: { occ: N | null; back: (L: N, C: N) => N; lambert?: boolean }) {
  return class extends Base {
    fwAcc: N = null;
    fwDirs = 0;
    start(builder: N) { this.fwAcc = vec3(0).toVar(); this.fwDirs = 0; super.start(builder); }
    direct(input: N, builder: N) {
      super.direct(input, builder);
      // (T-1145: from directional lights only, as the GLSL loops over directionalLights alone ('low': the first one
      // only). Taken from every light, the stage's spotlight lit the cards through from behind as well, and the WebGPU
      // cards came out about 5% brighter and more saturated than WebGL's, most of all under the room's light alone)
      if (!input.lightNode?.light?.isDirectionalLight) return;
      if (o.lambert && this.fwDirs > 0) return;
      this.fwDirs++;
      // (and unshadowed, as the GLSL takes directionalLights[i].color: three's node light hands the model its colour
      // with the shadow multiplied in, and keeps the light's own colour as baseColorNode while a shadow is set up)
      const ln = input.lightNode;
      this.fwAcc.addAssign(o.back(input.lightDirection, ln.baseColorNode ?? ln.colorNode ?? input.lightColor));
    }
    indirect(builder: N) {
      super.indirect(builder);
      if (o.lambert) addIbl(builder);
      const R = builder.context.reflectedLight;
      if (o.occ) {
        const occ = clamp(o.occ, 0, 1), amb = mix(vec3(0.5, 0.55, 0.62), vec3(1), pow(occ, 1.5));
        R.indirectDiffuse.mulAssign(amb); R.indirectSpecular.mulAssign(amb);
        R.directDiffuse.mulAssign(mix(0.7, 1, occ)); R.directSpecular.mulAssign(mix(0.25, 1, occ));
        R.indirectSpecular.mulAssign(0.3); R.directSpecular.mulAssign(0.5);
      }
    }
    finish(builder: N) {
      super.finish?.(builder);
      // (T-1130: added to the outgoing light, as the GLSL adds it. LightsNode has already summed reflectedLight into
      // outgoingLight before finish() runs, so an add to directDiffuse here was silently dropped: the whole light
      // through the leaves was missing and backlit cards drew about a quarter darker)
      builder.context.outgoingLight.addAssign(this.fwAcc);
    }
  };
}

function gamePlantGPU(a: GamePlantMaterialArgs): { leaf: Material; bark: Material } {
  const w = windNodes(a.wind, a.settings), uvA = uv() as N, vcol = attribute('color', 'vec3') as N;
  // (the card's turn to the eye, game.ts cardVertex, in the plant's own frame; the eye brought into it through the
  // model matrix (and on an InstancedMesh the instance's matrix after it), taken to scale evenly)
  const turned = (M: N, p0: N): N => {
    const R0 = M[0].xyz, R1 = M[1].xyz, R2 = M[2].xyz;
    const s2 = max(dot(R0, R0), 1e-8), e = ((TSL as any).cameraPosition as N).sub(M[3].xyz);
    const eye = vec3(dot(R0, e), dot(R1, e), dot(R2, e)).div(s2);
    const centre = attribute('centre', 'vec3') as N, corner = attribute('corner', 'vec2') as N;
    const V = normalize(eye.sub(centre));
    const x0 = cross(vec3(0, 1, 0), V);
    const X = select(dot(x0, x0).greaterThan(1e-6), normalize(x0), vec3(1, 0, 0)).toVar();
    const Y = cross(V, X).toVar();
    if (a.along) {
      const along = attribute('along', 'vec3') as N, D = along.sub(V.mul(dot(along, V))), dl = length(D);
      const Yn = normalize(mix(Y, D.div(max(dl, 1e-4)), smoothstep(0.1, 0.4, dl)));
      Y.assign(select(dl.greaterThan(1e-4), Yn, Y));
      X.assign(select(dl.greaterThan(1e-4), normalize(cross(Y, V)), X));
    }
    return mix(p0, centre.add(X.mul(corner.x)).add(Y.mul(corner.y)), a.face);
  };
  // (on a plain mesh the corner is turned and then bent by the wind, as the GLSL does. On an InstancedMesh three applies
  // the instance matrix before positionNode and the wind starts from the geometry's own position (tsl/wind.ts), so
  // there the turn is worked out in the plant's frame from the geometry's position and added after the wind as an
  // offset taken through the instance's matrix: the wind's bend then follows the card's centre rather than each turned
  // corner, a difference of the card's own size in the wind's slow phase)
  const MW = (TSL as any).modelWorldMatrix as N;
  const leafPosition: N = a.baked ? w.displace(positionLocal) : Fn(([p0]: N[], builder: N) => {
    if (!isInstanced(builder)) return w.displace(turned(MW, p0));
    const I = instanceMatrixOf(builder), g = TSL.positionGeometry as N;
    return (w.displace(p0) as N).add(I.mul(vec4(turned(MW.mul(I), g).sub(g), 0)).xyz);
  })(positionLocal);
  const occ: N = a.along || a.baked ? varying(attribute('occlusion', 'float')) : null;
  const tex = texture(a.map, uvA) as N;
  const colour = vec4(tex.rgb.mul(vcol), tex.a);
  const V = positionViewDirection as N, Nn = normalViewNode as N;
  let texOcc: N = occ;
  if (a.baked && a.bakedNormal) texOcc = (texture(a.bakedNormal, uvA) as N).a;
  const back = a.baked
    ? (L: N, C: N) => {
      const d = (diffuseColor as N).rgb, bk = max(0, dot(Nn, L).negate());
      const T = mix(d.mul(1.45), vec3(a.transColour.r, a.transColour.g, a.transColour.b), 0.3).mul(a.trans).mul(clamp(texOcc.sub(0.3).div(0.7), 0, 1));
      return C.mul(T).mul(min(bk.mul(0.28).add(pow(clamp(dot(V, L.negate()), 0, 1), 4).mul(bk.mul(0.35).add(0.08))), 0.32));
    }
    : a.high
      ? (L: N, C: N) => {
        const d = (diffuseColor as N).rgb, bk = max(0, dot(Nn, L).negate());
        const T = d.div(max(max(d.r, d.g), 1e-3)).mul(0.55 * a.back);
        return C.mul(T).mul(min(bk.mul(0.28).add(pow(clamp(dot(V, L.negate()), 0, 1), 4).mul(bk.mul(0.35).add(0.08))), 0.32));
      }
      : (L: N, C: N) => (diffuseColor as N).rgb.mul(C).mul(pow(clamp(dot(V, L.negate()), 0, 1), 3).mul(a.back));
  const Lit = cardLighting(a.high || a.baked ? PhysicalLightingModel : PhongLightingModel, { occ: a.baked ? texOcc : occ, back, lambert: !(a.high || a.baked) });
  const Base: any = a.high || a.baked ? MeshStandardNodeMaterial : MeshLambertNodeMaterial;
  const baked = a.baked;
  class CardMaterial extends Base {
    setupLightingModel() { return a.high || a.baked ? new Lit() : new (Lit as any)(false); }
    setupEnvironment(builder: N) { return a.high || a.baked ? super.setupEnvironment(builder) : envOf(builder); }
    setupDiffuseColor(builder: N) {
      if (!baked) { super.setupDiffuseColor(builder); return; }
      // (a baked card's cut-out is its own test alone, as the classic material's, whose GLSL replaces three's whole
      // alphatest_fragment: the atlas's alpha is NOT sharpened to the pixel, so under alpha to coverage a card's edge
      // keeps its soft, part-covered fringe. Three's node alpha test sharpened it (smoothstep over fwidth) and the
      // WebGPU cards came out with hard, fully covered edges: brighter, more saturated fringes, T-1145. A card seen
      // nearly edge-on is let go, its alpha test raised as the eye's ray grazes it)
      const ic = builder.object?.instanceColor ? (TSL as any).instanceColor as N : null;
      (diffuseColor as N).assign(ic ? vec4((colour as N).rgb.mul(ic), (colour as N).a) : colour);
      const f = abs(dot(normalize(normalViewGeometry), V));
      (diffuseColor as N).a.lessThan(mix(1.01, 0.5, smoothstep(0.1, 0.35, f))).discard();
      if (builder.isOpaque()) (diffuseColor as N).a.assign(1);
    }
  }
  const leaf = new CardMaterial() as any;
  leaf.side = DoubleSide; leaf.alphaTest = 0.5;
  leaf.colorNode = colour;
  if (a.high || a.baked) { leaf.metalness = 0; leaf.roughness = a.roughness; leaf.envMapIntensity = a.envMapIntensity; }
  if (a.bakedNormal) leaf.normalNode = (TSL as any).normalMap(texture(a.bakedNormal, uvA));
  leaf.userData.fwNormalTex = a.bakedNormal ?? null; // (for the port's probes)
  leaf.positionNode = leafPosition;
  leaf.userData.wind = w.own;
  leaf.name = 'foliage-game-leaf';
  ownProgram(leaf);
  const bark = new (a.high ? MeshStandardNodeMaterial : LambertIblMaterial)() as any;
  bark.colorNode = vec4((texture(a.barkMap, uvA) as N).rgb.mul(vcol), 1);
  if (a.high) { bark.metalness = 0; bark.roughness = 0.92; }
  bark.positionNode = w.displace(positionLocal);
  bark.userData.wind = w.own;
  bark.userData.colourMap = a.barkMap; // (the classic `map`, for Export GLB, T-1130)
  ownProgram(bark);
  bark.name = 'foliage-game-bark';
  return { leaf: withOutput(leaf), bark: withOutput(bark) };
}
