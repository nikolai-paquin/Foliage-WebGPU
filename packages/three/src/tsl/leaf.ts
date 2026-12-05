// Leaf, grass blade, petal and shadow-pass materials as TSL (materials.ts createLeafMaterial, createGrassMaterial,
// createPetalMaterial, createDepthMaterial; glsl/leaf.ts, glsl/grass.ts, glsl/snow.ts): hooks `leaf`, `grass`, `petal`,
// `depth`. A translation of this project's own GLSL, term for term; the methods are the ones cited there:
//  - leaves two-sided and thin, after Habel, Kusternig and Wimmer, "Physically Based Real-Time Translucency for Leaves",
//    EGSR 2007, much simplified (wrapped diffuse, diffuse transmission, a forward lobe);
//  - the cut-out sharpened to a pixel for alpha to coverage, after Golus, "Anti-aliased Alpha Test: The Esoteric Alpha
//    To Coverage", 2017;
//  - far waxy leaves' glints, after Jakob, Hasan, Yan, Lawrence, Ramamoorthi and Marschner, "Discrete Stochastic
//    Microfacet Models", SIGGRAPH 2014 (one mirror a leaf);
//  - needle tufts' undersides darkened by extinction through the canopy (Monsi and Saeki, "On the Factor Light in Plant
//    Communities", 1953); autumn by bough (Lee and Gould, "Why Leaves Turn Red", American Scientist, 2002);
//  - snow by slope (Fearing, "Computer Modelling of Fallen Snow", SIGGRAPH 2000; Warren, "Optical Properties of Snow",
//    1982);
//  - the blade's sheen along its length, after Kajiya and Kay, "Rendering Fur with Three Dimensional Textures", 1989.
//
// How it is built: a MeshStandardNodeMaterial whose colour, roughness and normal are nodes, a lighting model that
// subclasses three's PhysicalLightingModel (the GLSL's RE_Direct_Leaf on top of RE_Direct_Physical, and its occlusion and
// sheen after the indirect light), and the wind's positionNode. Under WebGPU the shadow pass draws the material's own
// positionNode and the alpha of its colorNode (Renderer._getShadowNodes), so the shadows are wind-moved and cut out from
// the leaf itself; `map` is deliberately not set on the material, so the shadow pass does not also multiply in the raw
// (unclamped) atlas alpha.
// Not ported: FW_BAKE (the impostor bake's calmer leaf; the impostor stays on WebGL) and the litter kind's lift (an
// add-on vertex term, glsl/litter.ts); flat shading.
import { Color, DoubleSide, Vector3, type Texture } from 'three';
import * as TSL from 'three/tsl';
// (three's TSL typings are stricter than the shader: the nodes here are used loosely, as in the GLSL they translate)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const {
  Fn, If, abs, attribute, cameraViewMatrix, cameraWorldMatrix, cos, clamp, cross, dFdx, dFdy, diffuseColor, diffuseContribution, dot, float, floor,
  fract, frontFacing, fwidth, int, length, max, min, mix, mod, normalMap, normalViewGeometry, normalWorld, normalize, positionGeometry,
  normalGeometry, positionView, positionViewDirection, pow, reference, roughness, select, sin, smoothstep, sqrt, step, texture,
  uniform, uniformArray, uv, varying, vec2, vec3, vec4, positionLocal,
  context, normalWorldGeometry, positionWorld, property, renderGroup,
} = TSL as any;
import { MeshStandardNodeMaterial, NodeMaterial, PhysicalLightingModel } from 'three/webgpu';
import { clusterLeafLength, hasNeedleShoots, hasTufts, LEAF_ATLAS_GRID, LEAF_SINGLE_GRID, NEEDLE_CELL, type Recipe } from '@foliage/core';
import { leafPackTextures, leafTextures, type gpuHooks, type LeafPack, type WindSettings, type WindUniforms } from '../index';
import { withOutput } from './output';
import { windNodes, type WindNodes } from './wind';
import { fwFade, fwNoise, fwRim, fwTilt } from './leaf-grit';

/* eslint-disable @typescript-eslint/no-explicit-any */
type N = any;
const LUM = vec3(0.3, 0.6, 0.1);
const PI = Math.PI;
/** A choice between two values already worked out, as the GLSL's `?:`. three's select() becomes an if/else, and any value
 * first needed inside one branch is written out again after it (each branch has its own scope), so a leaf's whole colour
 * and its atlas fetch ran twice (T-1123). Both values are worked out in the main flow and mixed by a 0/1 mask (the
 * values are finite, so the mix is exact). Not select().uniformFlow(): built in that context the needle cells came out black. */
const pick = (cond: N, a: N, b: N): N => mix(b, a, select(cond, float(1), float(0)));

/** materials.ts leafGloss: a leaf's roughness and the cap on its highlight from foliage.gloss (copied formula). */
const leafGloss = (gloss = 0.45) => {
  const w = Math.max(0, gloss - 0.45) ** 2;
  return [0.95 - 0.65 * gloss ** 1.5 + 0.3 * w, 0.02 + 0.4 * gloss * gloss + 0.9 * w];
};
/** materials.ts transColour: the colour light takes on through a leaf. */
function transColour(leaf: string) {
  const c = new Color(leaf);
  const hsl = c.getHSL({ h: 0, s: 0, l: 0 });
  return new Color().setHSL(Math.max(0.24, hsl.h - 0.008), Math.min(1, hsl.s * 1.05 + 0.04), Math.min(0.3, hsl.l * 1.3 + 0.03));
}
/** materials.ts packTint. */
function packTint(map: Texture, leaf: string) {
  const c = map.userData.cellColour as number[], want = new Color(leaf);
  const m = [0, 1, 2].map((k) => (c[k] + c[k + 3] + c[k + 12] + c[k + 15]) / 4 || 0.1);
  const f = (w: number, i: number) => Math.min(2.5, Math.max(0.3, w / m[i]));
  return new Color(f(want.r, 0), f(want.g, 1), f(want.b, 2));
}
/** materials.ts cellColours. */
function cellColours(map: Texture | null) {
  const c = (map?.userData.cellColour as number[] | undefined) ?? [];
  return Array.from({ length: LEAF_ATLAS_GRID * LEAF_ATLAS_GRID }, (_, i) => new Vector3(c[i * 3] ?? 0.08, c[i * 3 + 1] ?? 0.18, c[i * 3 + 2] ?? 0.04));
}

/** A view-space direction turned into the world (GLSL `(vec4(v, 0.0) * viewMatrix).xyz`). */
export const toWorld = (v: N): N => cameraWorldMatrix.mul(vec4(v, 0)).xyz;

// ---- snow (glsl/snow.ts) ----
export function snowTerms(uSnow: N) {
  const k = smoothstep(0.6, 1.0, uSnow), t = mix(0.92, 0.42, uSnow).sub(k.mul(0.25));
  const cover = (up: N, n: N): N => smoothstep(t.sub(0.08), t.add(0.12), up.add(k.mul(-0.5).add(1).mul(0.8).mul(n.sub(0.5)))).mul(smoothstep(0, 0.3, uSnow));
  const lay = (s: N, n: N, c: N): N => mix(c, vec3(0.46, 0.49, 0.54).mul(n.mul(0.35).add(0.8)).mul(mix(vec3(0.7, 0.8, 1.0), vec3(1.12), smoothstep(0.6, 1.0, s))), s);
  return { k, cover, lay };
}
// (the flat face of a card or blade, from the screen derivatives of its position, view space)
export const flatFace = (): N => { const vv = positionView.negate(); return normalize(cross(dFdx(vv), dFdy(vv))); };

/** What the lighting model reads from the surface: built once per material as nodes. */
interface Terms {
  trans: N; thin: N; open: N; waxFar: N; leafQ: N; leafPx: N; tint: N; gloss: N; fuzz: N; occ: N;
  /** leaves (true) or blades and petals (false): which occlusion */
  leaf: boolean;
  /** extra direct term (the blade's sheen) */
  extra?: (L: N, C: N, R: N) => void;
  envIntensity: number;
}

/** RE_Direct_Leaf (glsl/leaf.ts leafLight) on top of three's physical light, and the occlusion and sheen after the
 * indirect light (leafOcclusionFragment / occlusionFragment, leafSheen). */
class FoliageLighting extends PhysicalLightingModel {
  constructor(private t: Terms) { super(); }

  direct(input: N, builder: N) {
    const { lightDirection: L, lightColor: C, reflectedLight: R } = input;
    const t = this.t;
    const spec0 = R.directSpecular.toVar();
    super.direct(input, builder);
    const Nn = normalView(), V = positionViewDirection as N, mat = diffuseContribution as N;
    const spec = min(R.directSpecular.sub(spec0), C.mul(t.gloss).mul(max(0.2, (roughness as N).mul(-1.2).add(1.6))).mul(t.waxFar.mul(-0.6).add(1)));
    const hue = mat.div(max(max(mat.g, mat.r), 1e-3));
    R.directSpecular.assign(spec0.add(spec.mul(mix(vec3(1), hue, 0.4))));
    const ndl = dot(Nn, L);
    const wrapped = max(0, ndl.add(0.4).div(1.4)).sub(max(ndl, 0));
    R.directDiffuse.addAssign(C.mul(max(wrapped, 0)).mul(mat.mul(1 / PI)).mul(0.35));
    const back = max(0, ndl.negate());
    const forward = pow(max(0, dot(V, L.negate())), 4);
    const through = min(back.mul(0.28).add(forward.mul(back.mul(0.35).add(0.08))), 0.32);
    const lit = C.mul(t.trans).mul(t.thin).mul(t.open);
    R.directDiffuse.addAssign(lit.mul(through));
    R.directDiffuse.addAssign(lit.mul(fwRim(Nn, V)).mul(clamp(dot(V, L).negate().add(0.4), 0, 1)).mul(0.4));
    // (far waxy crown: one small glint a leaf, only where gLeafWaxFar is above 0, as the GLSL's branch)
    const hueV = hue.toVar(), ndlV = ndl.toVar();
    If(t.waxFar.greaterThan(0), () => {
      const q = fract(t.leafQ.add(vec2(fract(t.tint.mul(4.3)), fract(t.tint.mul(8.1))))).sub(0.5);
      const spot = mix(0.45, smoothstep(0.05, 0.3, length(q.mul(vec2(1.5, 1.0)))).oneMinus().mul(2.6).add(0.1), fwFade(t.leafPx.mul(2.5)));
      const sg = pow(max(dot(Nn, normalize(L.add(V))), 0), 2).mul(clamp(ndlV.mul(3), 0, 1));
      R.directSpecular.addAssign(C.mul(sg).mul(spot).mul(t.waxFar).mul(t.gloss).mul(2.2).mul(fract(t.tint.mul(9.7)).mul(1.4).add(0.3)).mul(mix(hueV, vec3(1), 0.55)));
    });
    R.directDiffuse.addAssign(C.mul(t.fuzz).mul(fwRim(Nn, V)).mul(clamp(ndl.add(0.5), 0, 1)).mul(mat.mul(0.7).add(0.1)));
    t.extra?.(L, C, R);
  }

  indirect(builder: N) {
    super.indirect(builder);
    const R = builder.context.reflectedLight, t = this.t;
    // (the classic material's envMapIntensity, which node materials do not apply: on the room's reflection)
    R.indirectSpecular.mulAssign(t.envIntensity);
    const occ = clamp(t.occ, 0, 1);
    if (t.leaf) {
      const amb = mix(vec3(0.5, 0.55, 0.62), vec3(1), pow(occ, 1.5));
      R.indirectDiffuse.mulAssign(amb); R.indirectSpecular.mulAssign(amb);
      R.directDiffuse.mulAssign(mix(0.7, 1, occ)); R.directSpecular.mulAssign(mix(0.25, 1, occ));
    } else {
      const amb = mix(0.15, 1, occ.mul(occ));
      R.indirectDiffuse.mulAssign(amb); R.indirectSpecular.mulAssign(amb);
      R.directDiffuse.mulAssign(mix(0.45, 1, occ)); R.directSpecular.mulAssign(mix(0.2, 1, occ));
    }
    const d = (diffuseColor as N).rgb;
    R.indirectSpecular.mulAssign(mix(vec3(1), d.div(max(max(d.r, d.g), 1e-3)), 0.5).mul(clamp((roughness as N).mul(-1.3).add(1.45), 0.15, 1)));
  }
}
// (normalView, read lazily: inside the lighting model it is the shaded normal, the material's normalNode)
const normalViewNode = (TSL as any).normalView;
const normalView = () => normalViewNode as N;

/** A leaf material: three's standard node material with our colour, cut-out, normal and light. Its own diffuse setup
 * keeps the GLSL's alpha test (leafAlphaTest): the alpha is already sharpened to a pixel, so with alpha to coverage only
 * the near-empty is discarded (< 0.02), without it the plain 0.5 test; three's own test would sharpen it again. */
class LeafNodeMaterial extends MeshStandardNodeMaterial {
  terms!: Terms;
  surfaceColour!: N; // vec4
  /** the calmer colour for an impostor bake (FW_BAKE), used while userData.fwBake is set */
  bakeColour: N = null;
  setupLightingModel() { return new FoliageLighting(this.terms); }
  // (the bake mark changes the program, so it is part of the key)
  customProgramCacheKey() { return super.customProgramCacheKey() + (this.userData.fwBake ? '|fw-bake' : ''); }
  setupDiffuseColor(builder: N) {
    if (!this.surfaceColour) return super.setupDiffuseColor(builder);
    (diffuseColor as N).assign(this.userData.fwBake && this.bakeColour ? this.bakeColour : this.surfaceColour);
    if (this.alphaTest > 0) (diffuseColor as N).a.lessThan(this.alphaToCoverage ? 0.02 : 0.5).discard();
  }
}

/** The shadow lookup offset along the vertex normal, as WebGL's (T-1150). three's GLSL shadow (shadowmap_vertex) moves
 * the point it looks up by `normalBias` along the vertex normal as it came in, never turned for back faces and never
 * bent by a normal map; three's node ShadowNode moves it along `normalWorld`, the shaded normal, which on a two-sided
 * leaf seen from behind is turned round, away from the light. A leaf lit from behind (where all its light is the
 * light through it) then looks up its shadow from deeper inside the crown and comes out darker: on the oak with the
 * key light alone, 40% less light through the leaves than WebGL's. A material's `receivedShadowPositionNode` takes the
 * place of the point before the offset is added, so it is set to `point + (vertex normal - shaded normal) * bias`,
 * which with three's own offset sums to WebGL's. The bias differs per light, so the `getShadow` context hook (asked
 * once per light while the material is built: AnalyticLightNode.setupShadow) writes the point for that light just
 * before its shadow is read. */
export function vertexNormalShadowBias(m: { receivedShadowPositionNode: N; contextNode: N }) {
  const at = property('vec3', 'fwShadowAt');
  m.receivedShadowPositionNode = at;
  m.contextNode = context({
    getShadow: (ln: N) => {
      const plain = ln.shadowColorNode, shadow = ln.shadowNode?.shadow;
      if (!shadow) return plain;
      const bias = reference('normalBias', 'float', shadow).setGroup(renderGroup);
      return Fn(() => {
        at.assign(positionWorld.add(normalWorldGeometry.sub(normalWorld).mul(bias)));
        return plain;
      })();
    },
  });
}

function standard(w: WindNodes) {
  const m = new LeafNodeMaterial();
  m.side = DoubleSide;
  m.metalness = 0;
  m.positionNode = w.displace(positionLocal);
  vertexNormalShadowBias(m as N);
  return m;
}

// ---- leaves ----
function createLeafGPU(recipe: Recipe, shared: WindUniforms, settings: WindSettings, textures = true, pack?: LeafPack | null) {
  const [map, nMap] = textures ? pack ? leafPackTextures(pack, recipe) : leafTextures(recipe) : [null, null];
  const fo: Partial<Recipe['foliage']> = recipe.foliage ?? {}, under = fo.underside && fo.underside !== '#000000' ? fo.underside : null;
  const w = windNodes(shared, settings);
  const [rough0, glossCap] = leafGloss(fo.gloss);
  const snowAmt = (recipe.snow ?? 0) * (!fo.evergreen && (recipe.season ?? 0) > 0.8 ? 0.12 : 1);
  // (the classic uniforms, as plain objects on userData.wind, each read by reference so a caller may still set them)
  const own = {
    ...w.own,
    uVariation: { value: recipe.surface.leafVariation ?? 0.35 },
    uTransColour: { value: transColour(recipe.surface.leaf) },
    uTrans: { value: 1.25 - (fo.thickness ?? 0.25) },
    uGloss: { value: glossCap }, uFuzz: { value: fo.fuzz ?? 0 },
    uTip: { value: new Color(fo.newGrowthColour ?? '#b4cc48') },
    uTipAmount: { value: recipe.kind === 'tree' || recipe.kind === 'bush' ? fo.newGrowth ?? 0 : 0 },
    uUnder: { value: new Color(under ?? '#000000') },
    uAutumn: { value: new Color(recipe.surface.autumn ?? '#c8641e') },
    uAtlasSize: { value: map ? (map.image as { width: number }).width : 1024 },
    uLeafHalf: { value: (map?.userData.leafHalf as number | undefined) ?? 0.3 },
    uClusterLeaf: { value: clusterLeafLength(fo.leafShape ?? 0, fo.clusterSize ?? 7) },
    uFarPx: { value: 9 },
    uStrandCell: { value: hasTufts({ leafShape: fo.leafShape ?? 0, tufts: fo.tufts }) ? -2 : hasNeedleShoots({ leafShape: fo.leafShape ?? 0, needleShoots: fo.needleShoots }) ? NEEDLE_CELL[0] + NEEDLE_CELL[1] * LEAF_ATLAS_GRID : -1 },
    ...(snowAmt > 0 ? { uSnow: { value: Math.min(1, snowAmt) } } : {}),
  };
  const r = (k: keyof typeof own, type: string): N => reference('value', type, own[k] as object);
  const variation = r('uVariation', 'float'), gloss = r('uGloss', 'float');
  const frond = recipe.kind === 'fern' || recipe.kind === 'palm';
  const G = LEAF_ATLAS_GRID, S = LEAF_SINGLE_GRID;

  // varyings (leafVertexPars / leafVertex)
  const windA = attribute('wind', 'vec4') as N, tintA = attribute('tint', 'float') as N;
  const vOcc = varying(attribute('occlusion', 'float')) as N;
  const vTint = varying(fract(tintA)) as N;
  const vSea = varying(mod(floor(floor(tintA).div(vec3(1, 32, 1024))), 32).div(31)) as N;
  const vTip = varying(windA.y) as N;
  const vClump = varying(windA.z.add((w.phase as N).mul(5.3))) as N;
  const vFwPos = varying(positionGeometry.add((w.phase as N).mul(31))) as N;
  const vFwUp = varying(normalize(normalGeometry).y) as N;
  const fwOut = clamp(vOcc.sub(0.3).div(0.7), 0, 1);

  const base = uniform(map ? (pack ? packTint(map, recipe.surface.leaf) : new Color(1, 1, 1)) : new Color(recipe.surface.leaf)) as N;
  const uvA = uv() as N;

  // leafMap: the atlas inside the leaf's own cell, the alpha sharpened, far leaves as solid blobs
  let rgb: N = base, alpha: N = float(1), far: N = float(0), leafUv: N = vec2(0.5), leafQ: N = vec2(0.5), leafPx: N = float(1);
  let single: N = float(0), strand: N = float(0);
  let rgbBake: N = base;
  if (map) {
    const atlasSize = r('uAtlasSize', 'float');
    const dx = dFdx(uvA), dy = dFdy(uvA);
    const cell = clamp(floor(uvA.mul(G)), 0, G - 1);
    const loc = uvA.mul(G).sub(cell);
    const rho = max(length(dx), length(dy)).mul(atlasSize);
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
    const farC0 = (uniformArray(cellColours(map), 'vec3') as N).element(int(idx));
    const lc = max(dot(farC0, LUM), 1e-4), lt = dot(tex.rgb, LUM);
    const farC = mix(farC0, farC0.mul(clamp(lt.mul(1.08).div(lc), 0.6, 1.3)), cluster);
    rgb = base.mul(mix(tex.rgb, farC, far));
    rgbBake = base.mul(mix(tex.rgb, farC0, far));
    alpha = mix(mix(a, B, far), a, cluster);
    leafUv = loc;
    const k = mix(1, r('uClusterLeaf', 'float').reciprocal(), cluster);
    leafQ = loc.mul(k);
    leafPx = rho.div(cellTexels).mul(k);
    single = cluster.oneMinus();
    const sc = r('uStrandCell', 'float');
    strand = max(step(abs(idx.sub(sc)), 0.4999), cluster.mul(step(sc, -1.5)));
  }
  const tint = vTint;

  // leafColour; `bake`: the impostor bake's calmer leaf (the GLSL's FW_BAKE: no per-leaf spread or mottle, no clump,
  // depth or frond terms, 0.95 as bright, a far cluster card's flat cell colour), chosen while the material carries
  // userData.fwBake (tsl/impostor.ts sets it round a bake)
  const colourOf = (bake: boolean) => {
  // leafColour
    let c: N = bake ? rgbBake : rgb;
    const shift = mix(vec3(0.85, 0.95, 1.08), vec3(1.15, 1.06, 0.72), tint);
    c = c.mul(mix(vec3(1), shift, variation));
    c = c.mul(fract(tint.mul(7.31)).sub(0.5).mul(0.6).mul(variation).add(1));
    c = c.mul(vec3(0.7, 0.82, 0.72));
    const M = bake ? float(0) : fwNoise(vec3(leafQ.mul(2.5), tint.mul(61))).sub(0.5);
    const Sf = fwFade(leafPx.mul(34)).mul(far.oneMinus());
    // (the fine speckle only where it shows, as the GLSL's `if (fwSf > 0.0)`: most far leaves skip the noise)
    const Sp = Fn(() => {
      const s = float(0).toVar();
      If(Sf.greaterThan(0), () => { s.assign(fwNoise(vec3(leafQ.mul(34), tint.mul(37))).sub(0.5)); });
      return s;
    })();
    const Vv = fract(tint.mul(3.17)).sub(0.5).mul(far.mul(single.oneMinus()).mul(-0.5).add(1));
    if (bake) c = c.mul(0.95);
    else c = c.mul(vec3(1).add(Vv.mul(vec3(0.5, 0.4, 0.15))).add(fract(tint.mul(13.1)).sub(0.5).mul(vec3(0.12, 0, -0.12)))).mul(vTip.mul(0.25).add(0.82));
    if (!bake) {
    // fwClump
    const cn = fwNoise(vFwPos.mul(1.6).add(vClump.mul(17))).sub(0.5).add(fract(vClump.mul(7.77)).sub(0.5).mul(0.7));
    c = c.mul(vec3(1).add(cn.mul(vec3(0.6, 0.5, 0.18))));
    const c0 = c;
    // fwDepth
    const o = fwOut.mul(mix(0.5, 1, vFwUp.mul(0.5).add(0.5)));
    c = mix(vec3(dot(c, LUM)), c, o.mul(0.25).add(0.8)).mul(vec3(0.8, 0.83, 0.88).add(vec3(0.16, 0.13, 0.04).mul(pow(o, 2.5))));
    if (frond) {
      c = mix(c0, c, 0.4).mul(1.14);
      const fw = fwidth(leafUv.x), mid = smoothstep(0.012, fw.mul(1.5).add(0.012), abs(leafUv.x.sub(0.5))).oneMinus();
      c = c.mul(mid.mul(min(1, float(0.03).div(max(fw, 1e-4)))).mul(single).mul(-0.4).add(1));
      c = c.mul(mix(vec3(1), vec3(1.12, 1.08, 0.8), smoothstep(0.55, 1, vTip)));
      const dull = smoothstep(0.35, 0.9, fract(vClump.mul(3.31))).mul(0.5);
      c = mix(c, vec3(dot(c, LUM)).mul(vec3(1.08, 1, 0.8)), dull).mul(dull.mul(-0.04).add(1));
    }
    }
    const turn = min(1, vSea.x.mul(fract(vClump.mul(5.13)).mul(1.5).add(2)));
    const hueA = clamp(fract(vClump.mul(3.7)).mul(1.3).sub(0.15).add(fract(tint.mul(3.7)).sub(0.5).mul(0.25)), 0, 1);
    const calm = turn.mul(-0.75).add(1);
    c = c.mul(vec3(1).add(M.mul(mix(vec3(0.45), vec3(0.6, 0.5, 0.25), calm)).mul(fwFade(leafPx.mul(2.5))).add(Sp.mul(0.3).mul(Sf)).mul(calm)));
    const dry = single.mul(step(0.8, fract(tint.mul(5.3)))).mul(smoothstep(0.82, 0.95, leafUv.y.add(M.mul(0.12))));
    c = mix(c, vec3(1.38, 0.91, 0.41).mul(dot(c, LUM)).mul(1.15), dry.mul(0.85));
    c = vec3(c.x, c.y, c.z.mul(smoothstep(0, 0.3, turn).mul(-0.7).add(1)));
    const Lm = dot(c, LUM).mul(6);
    c = mix(c, mix(vec3(0.55, 0.32, 0.015), r('uAutumn', 'color'), sqrt(hueA).mul(smoothstep(0.2, 1, turn))).mul(Lm), turn);
    c = mix(c, vec3(0.13, 0.05, 0.015).mul(Lm), vSea.y);
    c = c.mul(vec3(1).add(vSea.z.mul(vec3(0.5, 0.25, -0.3))));
    c = mix(c, r('uTip', 'color').mul(Lm).mul(0.5), r('uTipAmount', 'float').mul(smoothstep(0.8, 1, vTip)).mul(turn.oneMinus()));
    const trans: N = mix(c.mul(1.45), r('uTransColour', 'color'), 0.3).mul(r('uTrans', 'float')).mul(far.mul(-0.5).add(1));
    const uUnder = r('uUnder', 'color');
    const underC = under
      ? mix(uUnder.mul(dot(c, LUM)).div(max(dot(uUnder, LUM), 1e-3)), uUnder, 0.5).mul(1.12)
      : mix(c, vec3(dot(c, LUM)), 0.3).mul(1.12);
    c = pick((frontFacing as N).or(strand.greaterThan(0.5)), c, underC);
    if (map) {
      const strandShade = smoothstep(-0.7, 0.1, toWorld(normalize(normalViewGeometry)).y).mul(0.55).add(0.45)
        .mul(pick(frontFacing as N, float(1), float(0.72)))
        .mul(smoothstep(0.1, 0.7, toWorld(normalize(positionView.negate())).y.negate()).mul(-0.45).add(1));
      c = mix(c, c.mul(strandShade), strand);
    }
    return { c, trans };
  };
  const open2 = fwOut.mul(fwOut);
  let { c, trans } = colourOf(false);
  let cBake: N = map ? colourOf(true).c : null;

  // leafRoughness
  let R: N = float(rough0).add(fwNoise(vec3(leafQ.mul(5), tint.mul(23))).sub(0.5).mul(0.36).add(fract(tint.mul(11.3)).sub(0.5).mul(0.16)).mul(max(gloss.mul(-2).add(1.15), 0.3)));
  R = R.add(single.mul(smoothstep(0.06, 0.3, abs(leafUv.x.sub(0.5))).mul(0.14).sub(0.08)));
  let waxFar: N = float(0);
  if (map) {
    const farR = smoothstep(0.04, 0.2, leafPx), waxD = sqrt(clamp(gloss.sub(0.101).div(0.425), 0, 1)).mul(0.121);
    R = R.add(farR.mul(0.35).mul(waxD.mul(-0.5).add(1)));
    waxFar = smoothstep(0.02, 0.1, leafPx).mul(waxD);
  }
  R = clamp(pick((frontFacing as N).or(strand.greaterThan(0.5)), R, R.add(0.3)), 0.2, 1);

  // leafThickness: the normal and how thin the blade is
  let normalN: N = null, thin: N = float(0.7);
  if (map && nMap) {
    const nTex = texture(nMap, uvA) as N;
    const thick = nTex.a;
    thin = thick.oneMinus().mul(thick.mul(-0.5).add(1)).mul(strand.mul(-0.85).add(1));
    const Gf = fwFade(leafPx.mul(50)), wax = smoothstep(0.12, 0.4, gloss);
    // (each set of four noises only where it adds anything, as the GLSL's `if (fwGf > 0.0)` and `if (fwWax > 0.0)`: the
    // fine grit on near leaves only, the swells on waxy leaves only (a uniform, so the whole draw skips it alike); run
    // unconditionally these were 16 of a leaf's 20 noises, and the most of what a far leaf cost over WebGL, T-1123)
    const g = Fn(() => {
      const acc = vec2(0).toVar(), wx = wax.toVar(), px = leafPx.toVar(), q = leafQ.toVar(), tn = tint.toVar();
      If(Gf.greaterThan(0), () => {
        const Q = vec3(q.mul(50), tn.mul(53)), ex = vec3(0.5, 0, 0), ey = vec3(0, 0.5, 0);
        acc.assign(vec2(fwNoise(Q.add(ex)).sub(fwNoise(Q.sub(ex))), fwNoise(Q.add(ey)).sub(fwNoise(Q.sub(ey)))).mul(Gf).mul(0.45).mul(wx.mul(-0.8).add(1)));
      });
      If(wx.greaterThan(0), () => {
        const U = vec3(q.mul(3.5), tn.mul(29)), ux = vec3(0.3, 0, 0), uy = vec3(0, 0.3, 0);
        acc.addAssign(vec2(fwNoise(U.add(ux)).sub(fwNoise(U.sub(ux))), fwNoise(U.add(uy)).sub(fwNoise(U.sub(uy)))).mul(wx).mul(fwFade(px.mul(3.5))).mul(0.9));
      });
      return acc;
    })();
    // (a needle cell keeps its own normal and never reads the normal map, whose tangent frame is not a number on a needle
    // (a mix would carry that NaN through); a branch, not three's select: a select built the map's frame a second time
    // and in a uniform-flow context a different one, T-1123)
    const n0 = Fn(() => {
      const n = normalize(normalViewGeometry).toVar();
      If(strand.lessThan(0.5), () => { n.assign(normalMap(nTex) as N); });
      return n;
    })();
    normalN = fwTilt(n0, uvA, g);
  }

  // snow on leaves (materials.ts snowLeaf)
  if (own.uSnow) {
    const uSnow = r('uSnow' as keyof typeof own, 'float');
    const sn = snowTerms(uSnow);
    const gy = toWorld(flatFace()).y;
    const n = fwNoise(vFwPos.mul(3)).mul(0.6).add(fwNoise(vFwPos.mul(11)).mul(0.4));
    const up = sn.k.mul(0.35).add(gy.mul(0.65)).add((normalWorld as N).y.mul(0.2)).add(vFwUp.mul(0.3)).add(vFwUp.mul(abs(vFwUp)).mul(0.4)).add(fwOut.mul(0.3)).sub(0.1);
    const s = sn.k.mul(0.1).add(0.9).mul(sn.cover(up, n));
    c = sn.lay(s, n, c);
    if (cBake) cBake = sn.lay(s, n, cBake);
    R = mix(R, 0.85, s);
    trans = trans.mul(s.oneMinus());
  }

  const m = standard(w);
  // (fallen leaves: lifted by the wind and the pointer, glsl/litter.ts, as the classic material splices in for kind 'litter')
  if (recipe.kind === 'litter') m.positionNode = w.displaceLitter(positionLocal);
  m.terms = {
    trans, thin, open: open2, waxFar, leafQ, leafPx, tint, gloss, fuzz: r('uFuzz', 'float'), occ: vOcc, leaf: true,
    envIntensity: 0.45 + 0.5 * (fo.gloss ?? 0.45),
  };
  // (colorNode as well, so the shadow pass (which reads colorNode's alpha) cuts the same leaf out)
  m.surfaceColour = vec4(c, alpha);
  m.colorNode = vec4(c, alpha);
  if (cBake) m.bakeColour = vec4(cBake, alpha);
  m.roughness = rough0;
  m.roughnessNode = R;
  if (normalN) m.normalNode = normalN;
  m.alphaTest = map ? 0.5 : 0;
  m.name = 'foliage-leaf';
  m.userData.leafCard = true;
  m.userData.wind = own;
  m.userData.textures = map ? [map, nMap] : null; // (the atlas, not set as `map`: see the top of the file)
  // (the leaf's base colour, the classic material's `color`: white under a painted atlas, the pack's tint under a
  // leaf pack, the recipe's leaf colour with no atlas; the game tier's lite leaf multiplies it in as Lambert's colour)
  m.userData.leafBase = base;
  return withOutput(m);
}

// ---- blades and petals (materials.ts thinMaterial, glsl/grass.ts) ----
function thinGPU(recipe: Recipe, shared: WindUniforms, settings: WindSettings, grass: boolean) {
  const w = windNodes(shared, settings);
  const leafC = new Color(recipe.surface.leaf);
  const own0 = (c?: string) => (c && c !== '#000000' ? c : undefined);
  const own = {
    ...w.own,
    uVariation: { value: grass ? recipe.surface.leafVariation ?? 0.35 : 0 },
    uTransColour: { value: grass ? transColour(recipe.surface.leaf) : new Color() },
    uTrans: { value: grass ? 0.6 : 0.4 }, uGloss: { value: grass ? 0.12 : 0.1 }, uFuzz: { value: grass ? 0 : 0.12 }, uFibres: { value: grass ? 7 : 38 },
    uStraw: { value: new Color(grass ? recipe.surface.straw ?? '#b9a46a' : '#000000') },
    uHead: { value: new Color(grass ? own0(recipe.surface.headColour) ?? recipe.surface.straw ?? '#b9a46a' : '#000000') },
    uHeadOwn: { value: grass && own0(recipe.surface.headColour) ? 1 : 0 },
    uSheen: { value: grass ? new Color(1, 1, 0.85).lerp(leafC, 0.6) : new Color() },
    uCentre: { value: new Color(grass ? '#000000' : recipe.surface.centre ?? '#e8b521') },
    ...((recipe.snow ?? 0) > 0 ? { uSnow: { value: Math.min(1, recipe.snow!) } } : {}),
  };
  const r = (k: keyof typeof own, type: string): N => reference('value', type, own[k] as object);
  const windA = attribute('wind', 'vec4') as N, tintA = attribute('tint', 'float') as N;
  const vOcc = varying(attribute('occlusion', 'float')) as N;
  const vTint = varying(tintA) as N;
  const vHead = varying(step(0.799, tintA).mul(step(tintA, 0.855))) as N;
  const vUv = uv() as N;
  const vClump = varying(windA.z) as N;
  const vFwPos = varying(positionGeometry) as N;
  const fibres = r('uFibres', 'float'), variation = r('uVariation', 'float');
  const base = uniform(new Color(grass ? recipe.surface.leaf : recipe.surface.petal ?? '#f4f1ea')) as N;
  const v = vUv.y;

  // thinStart
  let fib: N = fibres.mul(vUv.x).add(fwNoise(vec3(vUv.mul(vec2(fibres.mul(0.4), 6)), vTint.mul(40))).mul(1.4)).mul(6.2832);
  let fibFade: N = fwFade(fwidth(vUv.x).mul(fibres));
  let fibAmp: N = float(0.3), fibWave: N = float(0.35);
  const leafQ = vUv.mul(vec2(1, 5));
  const d0 = base.mul(sin(fib).mul(0.12).mul(fibFade).add(1)).mul(fwNoise(vec3(leafQ.mul(3), vTint.mul(9))).sub(0.5).mul(0.3).add(0.94)).mul(fract(vTint.mul(5.71)).sub(0.5).mul(0.3).add(1));
  let c: N, trans: N, open: N, thin: N;
  if (grass) {
    let b: N = d0;
    const g = clamp(vTint.div(0.8), 0, 1);
    b = b.mul(mix(vec3(1), mix(vec3(0.86, 0.97, 1.1), vec3(1.12, 1.04, 0.7), g), variation));
    b = b.mul(fract(vTint.mul(7.31)).sub(0.5).mul(0.7).mul(variation).add(1));
    const dry = smoothstep(0.83, 0.87, vTint);
    const straw = r('uStraw', 'color'), head = r('uHead', 'color');
    b = mix(b, straw.mul(fract(vTint.mul(13.7)).mul(0.55).add(0.85)), dry);
    b = b.mul(pow(fract(vTint.mul(3.91)), 0.9).mul(1.05).add(0.42)).mul(mix(vec3(0.92, 1, 1.1), vec3(1.12, 1.04, 0.8), fract(vTint.mul(5.37)).mul(dry.oneMinus())));
    const root = mix(vec3(dot(b, vec3(0.3, 0.6, 0.1))), b, 0.55).mul(mix(vec3(0.15, 0.21, 0.3), vec3(0.4, 0.38, 0.34), dry));
    const tip = b.mul(mix(vec3(1.85, 1.6, 0.5), vec3(1.15, 1.08, 0.92), dry));
    c = mix(root, b, smoothstep(0.1, 1, v));
    c = mix(c, tip, smoothstep(0.5, 0.97, v));
    c = mix(c, straw.mul(fract(vTint.mul(19.1)).mul(0.4).add(0.95)), step(0.74, fract(vTint.mul(6.13))).mul(dry.oneMinus()).mul(smoothstep(0.84, 0.9, v.add(sin(vUv.x.mul(9).add(vTint.mul(40))).mul(0.05)))));
    c = mix(c, mix(b, head, r('uHeadOwn', 'float').mul(0.4).add(0.6)).mul(fract(vTint.mul(17.3)).mul(0.3).add(1.2)), vHead);
    const soft = vHead.mul(step(1.5, vUv.x));
    c = mix(c, head.mul(fract(vTint.mul(17.3)).mul(0.3).add(0.8)).mul(mix(0.38, 1.05, smoothstep(0, 0.9, v))), soft);
    c = c.mul(smoothstep(0, 0.16, abs(vUv.x.sub(0.5))).oneMinus().mul(0.14).mul(v.mul(-0.6).add(1)).mul(soft.oneMinus()).add(1));
    const cn = fwNoise(vFwPos.mul(1.6).add(vClump.mul(17))).sub(0.5).add(fract(vClump.mul(7.77)).sub(0.5).mul(0.7));
    c = c.mul(vec3(1).add(cn.mul(vec3(0.6, 0.5, 0.18))));
    trans = mix(c.mul(1.8), r('uTransColour', 'color'), 0.25).mul(r('uTrans', 'float')).mul(mix(1, 0.6, dry)).mul(soft.mul(0.6).add(1));
    open = smoothstep(0.15, 0.9, vOcc);
    thin = float(0.85);
  } else {
    let p: N = d0;
    p = pick(vTint.greaterThan(0.05).and(vTint.lessThan(0.3)), pick(vTint.lessThan(0.15), p.zyx, mix(p, vec3(1), 0.7)), p);
    const centreU = r('uCentre', 'color');
    const hue = centreU.div(max(max(centreU.r, centreU.g), max(centreU.b, 1e-3)));
    p = min(p, vec3(0.56)).mul(vec3(0.97, 0.96, 0.92));
    p = mix(p.mul(mix(vec3(1, 0.88, 0.62), hue, 0.25)).mul(0.8), p, smoothstep(0, 0.55, v));
    p = p.mul(mix(1, 1.06, smoothstep(0.5, 1, v)));
    const pa = abs(vUv.x.sub(0.5)).mul(2);
    p = p.mul(float(1).sub(smoothstep(0, 0.25, pa).oneMinus().mul(0.1)).sub(smoothstep(0.7, 1, pa).mul(0.12)));
    const gv = smoothstep(0.03, 0.2, v).mul(smoothstep(0.85, 0.97, v).oneMinus());
    fib = vUv.x.sub(0.5).mul(18.85).add(1.5708);
    fibFade = fwFade(fwidth(vUv.x).mul(3)).mul(gv);
    fibAmp = float(0.6); fibWave = float(0);
    p = p.mul(pow(sin(fib).mul(0.5).add(0.5), 3).mul(fibFade).mul(-0.14).add(1));
    const centre = centreU.mul(mix(0.55, 1, smoothstep(0, 0.9, v))).mul(vOcc.mul(0.15).add(0.85));
    const t = smoothstep(0.3, 0.7, vTint);
    c = mix(p, centre, t);
    c = c.mul(mix(vec3(0.42, 0.27, 0.13), vec3(1), smoothstep(0.1, 0.5, vOcc)));
    trans = c.mul(1.1).mul(r('uTrans', 'float'));
    open = smoothstep(0.2, 0.9, vOcc);
    thin = mix(smoothstep(0.5, 1, v).mul(0.4).add(0.6), 0.15, t);
  }
  // roughness (leafRoughness without the atlas terms: gLeafSingle 0)
  const gloss = r('uGloss', 'float');
  let R: N = float(grass ? 0.78 : 0.8).add(fwNoise(vec3(leafQ.mul(5), vTint.mul(23))).sub(0.5).mul(0.36).add(fract(vTint.mul(11.3)).sub(0.5).mul(0.16)).mul(max(gloss.mul(-2).add(1.15), 0.3)));
  R = clamp(pick(frontFacing as N, R, R.add(0.3)), 0.2, 1);
  // thinGrit: the fibres as relief
  const normalN = fwTilt(normalView(), vUv, vec2(cos(fib).mul(fibAmp).mul(fibFade).add(fibWave.mul(sin(vUv.x.mul(fibres).mul(1.2).add(vTint.mul(20))))), 0));
  if (own.uSnow) {
    const sn = snowTerms(r('uSnow' as keyof typeof own, 'float'));
    const n = fwNoise(vFwPos.mul(9));
    const s = sn.cover(toWorld(flatFace()).y.mul(0.75).add(vUv.y.mul(0.3)).sub(0.25), n).mul(0.5);
    c = sn.lay(s, n, c);
    R = mix(R, 0.85, s);
    trans = trans.mul(s.oneMinus());
  }
  const m = standard(w);
  m.positionNode = grass ? w.displaceBlade(positionLocal) : w.displace(positionLocal);
  const sheen = r('uSheen', 'color');
  m.terms = {
    trans, thin, open, waxFar: float(0), leafQ, leafPx: float(1), tint: vTint, gloss, fuzz: r('uFuzz', 'float'), occ: vOcc, leaf: false,
    envIntensity: 0.25,
    // (grassLight: a Kajiya-Kay sheen along the blade)
    extra: grass ? (L: N, C: N, Rl: N) => {
      const Nn = normalView(), V = positionViewDirection as N;
      const up = normalize((cameraViewMatrix as N).mul(vec4(0, 1, 0, 0)).xyz);
      const along = normalize(up.sub(Nn.mul(dot(up, Nn))).add(vec3(0, 1e-4, 0)));
      const h = normalize(L.add(V));
      const th = dot(along, h);
      const strandS = pow(max(0, th.mul(th).oneMinus()), 24).mul(smoothstep(-0.1, 0.35, dot(Nn, L)));
      Rl.directSpecular.addAssign(C.mul(sheen).mul(strandS).mul(0.04));
    } : undefined,
  };
  m.surfaceColour = vec4(c, 1);
  m.colorNode = vec4(c, 1);
  m.roughnessNode = R;
  m.normalNode = normalN;
  m.envMapIntensity = 0.25;
  m.name = grass ? 'foliage-grass' : 'foliage-petal';
  m.userData.wind = own;
  return withOutput(m);
}

/** The shadow pass's material (createDepthMaterial). Under WebGPU there is no customDepthMaterial: the shadow pass takes
 * the position and cut-out from the mesh's own node material, so this is never drawn. A plain node material carrying the
 * same wind is returned, so a caller that assigns it, or reads `userData.wind`, does no harm. */
function createDepthGPU(shared: WindUniforms, settings: WindSettings, grass = false) {
  const w = windNodes(shared, settings);
  const m = new NodeMaterial();
  m.positionNode = grass ? w.displaceBlade(positionLocal) : w.displace(positionLocal);
  m.userData.wind = w.own;
  return m;
}

export const hooks: Partial<typeof gpuHooks> = {
  leaf: createLeafGPU,
  grass: (recipe: Recipe, shared: WindUniforms, settings: WindSettings) => thinGPU(recipe, shared, settings, true),
  petal: (recipe: Recipe, shared: WindUniforms, settings: WindSettings) => thinGPU(recipe, shared, settings, false),
  depth: createDepthGPU,
};
