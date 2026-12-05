// The cluster forest's material: one node material a species, drawing that species' visible clusters by vertex
// pulling. The draw has no vertex buffers: vertex number v belongs to draw slot v / 384 of the species' visible list
// (cull.ts), corner v % 384 of that slot's cluster; the shader reads the slot's (instance, cluster), the cluster's
// first index and triangle count, the index, the packed vertex (pack.ts) and the instance's place, and moves the
// vertex there. Corners past the cluster's triangle count all go to one point, so their triangles have no area and
// the rasteriser drops them. (Pulling vertices this way, rather than through fixed vertex buffers, is the usual way
// GPU-driven renderers draw a compacted cluster list: Haar and Aaltonen, "GPU-Driven Rendering Pipelines",
// SIGGRAPH 2015 Advances in Real-Time Rendering course.)
//
// Shading: three's standard node material with the sun's shadow. Leaves take their colour and normal from the
// recipe's leaf atlas (leafTextures), are two-sided (the normal turned to the side seen) and need no cut-out (their
// triangles are the leaf's own outline); bark is the recipe's bark colour darkened in the furrows' direction and by
// the vertex occlusion. The atlas normal is put on the surface without stored tangents, by a frame built from the
// screen derivatives of position and uv (Schüler, "Normal Mapping without Precomputed Tangents", ShaderX5, 2006).
// Bark's furrow height is put on the surface the same way, by Mikkelsen's surface gradient (see viewNormal).
//
// Wind: windNodes (tsl/wind.ts) reads the `wind` vertex attribute and an instance matrix, neither of which exists
// here, so the main motions are written again for pulled vertices, from the same source as glsl/wind.ts (Sousa,
// "Vegetation Procedural Animation and Shading in Crysis", GPU Gems 3, ch. 16, 2007): a main bend growing as height
// squared with the point's distance from the root kept, a branch bob at each branch's phase, and leaf flutter along
// the normal. The pointer brush and the gust spring of the classic wind are not carried.
//
// Light through leaves: the leaf shader's own direct terms (tsl/leaf.ts, glsl/leaf.ts leafLight: after Habel,
// Kusternig and Wimmer, "Physically Based Real-Time Translucency for Leaves", EGSR 2007, much simplified), written
// again here for the pulled leaves: a wrapped diffuse, and a diffuse transmission with a forward lobe for light from
// behind the leaf, coloured by the leaf's transmission colour (materials.ts transColour) and kept off a crown's inside
// by the vertex occlusion. Bark takes three's standard light alone.
//
// The hand-over to the voxel far level (voxel.ts): an instance carries a fade 0..1; its clusters keep the pixel where
// voxelFadeNoise() >= fade, the voxels the others, so the two never both draw a pixel (a dithered cross-fade).
// Occlusion debug (cull.ts show): a cluster the depth test found hidden comes flagged and is drawn red.
import { AdditiveBlending, Color, DoubleSide, type Texture, Vector2 } from 'three';
import { MeshBasicNodeMaterial, MeshLambertNodeMaterial, MeshStandardNodeMaterial, PhongLightingModel, PhysicalLightingModel, PropertyNode, type StorageBufferAttribute } from 'three/webgpu';
import {
  Fn, If, abs, cameraViewMatrix, cos, cross, dFdx, dFdy, dot, faceDirection, float, fract, inverseSqrt, length, max, mix, normalize, positionView,
  select, sin, smoothstep, storage, texture, uint, uintBitsToFloat, uniform, varying, vec2, vec3, vec4, vertexIndex, instanceIndex, uvec4,
  cameraWorldMatrix, diffuseColor, min, normalView, positionViewDirection, pow, exp2, varyingProperty, floor, sqrt, clamp, roughness, mrt,
} from 'three/tsl';
import { voxelFadeNoise } from './voxel';
import { withOutput } from '../gpu';
import { MESH_STRIDE, PACKED_WORDS } from './pack';
import { SLOT_VERTICES } from './cull';

/* eslint-disable @typescript-eslint/no-explicit-any */
type N = any;

/** The wind uniforms every species' material shares (plain values: the page sets them). */
export interface ForestWind { time: { value: number }; strength: { value: number }; direction: { value: Vector2 } }
export const forestWind = (): ForestWind => ({ time: uniform(0) as N, strength: uniform(0.35) as N, direction: uniform(new Vector2(1, 0.3).normalize()) as N });

/** The buffers every material reads (made once by the forest). */
export interface PulledBuffers {
  vertices: StorageBufferAttribute; indices: StorageBufferAttribute; info: StorageBufferAttribute;
  instances: StorageBufferAttribute; visible: StorageBufferAttribute;
  counts: { vertices: number; indices: number; clusters: number; instances: number; visible: number };
  /** The meshlet layout (pack.ts meshlets), for the indexed draw (expand.ts); without it the draw is non-indexed. */
  meshVerts?: StorageBufferAttribute; meshBase?: StorageBufferAttribute; meshVertCount?: number;
  /** Instanced leaves (pack.ts): where the records and templates sit in `vertices`, and each species' box. */
  leafRegions?: { records: number; tplVertices: number; tplIndices: number; tplTable: number }; boxes?: number[][];
  /** One leaf group's instanced draw (T-1134, cull.ts records): the list of (instance word, record) entries, the
   * group's region base, the list's length in entries, and the group's variant-0 template (global). The draw's index
   * buffer is the template's own (local vertex numbers), so vertexIndex is the template vertex and instanceIndex the
   * entry. */
  recordDraw?: { list: StorageBufferAttribute; base: { value: number }; entries: number; tpl: number; count: StorageBufferAttribute; groups: number; group: number; nV: number; copies: number;
    /** The group draws thinned leaves (a species' kite kind, or needles): 4-12 px on screen, so the cheap leaf shading
     * (forestLeaf) may apply. */
    coarse?: boolean };
}

export interface SpeciesLook {
  /** The leaf atlas's colour and normal textures (leafTextures); null for a plant without leaves. */
  atlas: [Texture, Texture] | null;
  /** Bark colour and furrow colour (recipe surface.bark, surface.barkDeep), sRGB hex. */
  bark: string; barkDeep: string;
  /** The recipe's leaf colour (sRGB hex), for the colour light takes on through a leaf; default a mid green. */
  leaf?: string;
  /** recipe foliage.blossom (0..1), for the voxels' colour. */
  blossom?: number;
  /** Plant height, metres (scales the wind's bend). */
  height: number; sway: number; flutter: number;
  /** The leaf's look as the recipe gives it (tsl/leaf.ts reads the same fields): surface.leafVariation (default
   * 0.35), foliage.gloss (0.45), foliage.thickness (0.25), foliage.underside (sRGB hex; none: the top paled). */
  variation?: number; gloss?: number; thickness?: number; underside?: string;
  /** Needle leaves: no underside colour (tsl/leaf.ts keeps a strand's colour on both faces). */
  needles?: boolean;
  /** The game tier's baked bark tile for this species (game-detailed-bark.ts BarkTile: colour rgb + cavity, surface
   * normal round and along, height, roughness; `metres` of bark it covers each way). Without it, the plain stand-in. */
  barkTile?: { colour: Texture; surface: Texture; metres: number } | null;
}

/** Debug views: 0 shaded, 1 colour by level, 2 colour by cluster. */
export const debugView = uniform(0);

// (a few distinct colours for the level view)
const LEVEL_COLOURS = ['#e6194b', '#3cb44b', '#ffe119', '#4363d8', '#f58231', '#911eb4', '#46f0f0', '#f032e6', '#bcf60c', '#fabebe', '#008080', '#e6beff'];

/** Sousa's smoothed triangle wave (as glsl/wind.ts fwSmoothTri): a cheap, smooth stand-in for sin. */
const smoothTri = (x: N): N => { const t = abs(fract(x.add(0.5)).mul(2).sub(1)); return t.mul(t).mul(t.mul(-2).add(3)).mul(2).sub(1); };

/** The colour light takes on through a leaf (materials.ts transColour, the same rule): the leaf's hue, a little more
 * saturated, its lightness raised and capped. Linear. */
function transColour(leaf: string): Color {
  const hsl = new Color(leaf).getHSL({ h: 0, s: 0, l: 0 });
  return new Color().setHSL(Math.max(0.24, hsl.h - 0.008), Math.min(1, hsl.s * 1.05 + 0.04), Math.min(0.3, hsl.l * 1.3 + 0.03));
}

/** The sun's colour times its intensity, NOT shadowed: the light that comes through a crown to a leaf inside it. The
 * forest copies it from its sun each update (cluster-forest.ts). */
export const forestSun = uniform(new Color(1, 1, 1)) as N;

/** Three's physical light plus the leaf's own direct terms (glsl/leaf.ts leafLight's wrapped diffuse and diffuse
 * transmission with its forward lobe), on leaves only, and the crown's occlusion as glsl/leaf.ts applies it.
 *
 * Light through a backlit crown: the shadow map says a leaf inside the crown is in the shadow of the first leaves the
 * sun meets, and three's light colour is already multiplied by it, so the classic term (light colour × transmission)
 * left the inside of a backlit crown black. Light does reach it, scattered through many leaves (Habel, Kusternig and
 * Wimmer 2007 treat a leaf as thin and translucent; a crown is many such layers). So the transmitted term here takes
 * the sun UNSHADOWED, weakened by how deep the leaf sits (the vertex occlusion, 1 open .. 0 deep: core bakes it per
 * vertex), with a floor so the deepest leaves are dim green, not black; half of it still follows the shadow map so a
 * leaf in the shade of another tree is darker than one in the sun. The occlusion then scales the sky light and the
 * direct light as glsl/leaf.ts leafOcclusionFragment (leaves) and occlusionFragment (bark) do. */
// (written over a base model, so the same leaf terms ride on three's physical model or on its cheaper Lambert one:
// forestShading.model)
// Gloss (T-1133): a leaf's highlight is capped as tsl/leaf.ts caps it (materials.ts leafGloss: the cap from the
// recipe's foliage.gloss), so a matt leaf facing the sun does not turn white; bark is not capped. Bark's baked cavity
// (the game tier's tile) darkens its sky light and a little of its direct light, as game-detailed-bark.ts does.
export type LightTerms = { leafy: N; trans: N; occ: N; gloss: N; cav: N };
const forestLighting = (Base: N) => class ForestLighting extends Base {
  leafy: N; trans: N; occ: N; gloss: N; cav: N;
  constructor(t: LightTerms, ...rest: N[]) { super(...rest); this.leafy = t.leafy; this.trans = t.trans; this.occ = t.occ; this.gloss = t.gloss; this.cav = t.cav; }
  direct(input: N, builder: N) {
    const { lightDirection: L, lightColor: C, reflectedLight: R } = input;
    const spec0 = R.directSpecular.toVar();
    super.direct(input, builder);
    const got = R.directSpecular.sub(spec0);
    const capped = min(got, C.mul(this.gloss).mul(max(0.2, (roughness as N).mul(-1.2).add(1.6))));
    R.directSpecular.assign(spec0.add(mix(got, capped, this.leafy)));
    const Nn = normalView as N, V = positionViewDirection as N, mat = (diffuseColor as N).rgb;
    const ndl = dot(Nn, L);
    const wrapped = max(0, ndl.add(0.4).div(1.4)).sub(max(ndl, 0));
    const back = max(0, ndl.negate());
    const forward = pow(max(0, dot(V, L.negate())), 4);
    const through = min(back.mul(0.28).add(forward.mul(back.mul(0.35).add(0.08))), 0.32);
    const open = mix(float(0.2), float(1), this.occ);
    const lit = mix(forestSun.mul(open), C, 0.5);
    const add = C.mul(max(wrapped, 0)).mul(mat.mul(1 / Math.PI)).mul(0.35).add(lit.mul(this.trans).mul(through));
    // (a 0/1 mask rather than select: three's select is an if/else that writes its arms out again; leaf2-report)
    R.directDiffuse.addAssign(add.mul(this.leafy));
  }
  // (in indirect(), after three's own sky light, as tsl/leaf.ts does: by finish() the reflected light has already been
  // summed into the outgoing light and changes to it are lost (ends2-report); before T-1133 these terms were dropped)
  indirect(builder: N) {
    super.indirect(builder);
    const R = builder.context.reflectedLight, o = this.occ, o15 = pow(o, 1.5), lf = this.leafy;
    const sky = mix(vec3(mix(float(0.15), float(1), o.mul(o))), mix(vec3(0.5, 0.55, 0.62), vec3(1), o15), lf);
    R.indirectDiffuse.mulAssign(sky);
    if (R.indirectSpecular) R.indirectSpecular.mulAssign(sky);
    R.directDiffuse.mulAssign(mix(mix(float(0.45), float(1), o), mix(float(0.7), float(1), o), lf));
    const cv = mix(this.cav, float(1), lf);
    R.indirectDiffuse.mulAssign(cv); R.directDiffuse.mulAssign(mix(float(0.85), float(1), cv));
    R.directSpecular.mulAssign(mix(mix(float(0.2), float(0.25), lf), float(1), o));
  }
};
const PhysicalForestLighting = forestLighting(PhysicalLightingModel);
const LambertForestLighting = forestLighting(PhongLightingModel);
export class ForestMaterial extends MeshStandardNodeMaterial {
  light: LightTerms | null = null;
  setupLightingModel() { return (this.light ? new PhysicalForestLighting(this.light) : super.setupLightingModel()) as never; }
}
export class ForestLambertMaterial extends MeshLambertNodeMaterial {
  light: LightTerms | null = null;
  // (Lambert: no specular lobe and no DFG table read; PhongLightingModel(false) is three's Lambert model)
  setupLightingModel() { return (this.light ? new LambertForestLighting(this.light, false) : super.setupLightingModel()) as never; }
}

/** materials.ts leafGloss (the same formula, as tsl/leaf.ts copies it): a leaf's roughness and its highlight's cap
 * from foliage.gloss. */
const leafGloss = (gloss = 0.45) => {
  const w = Math.max(0, gloss - 0.45) ** 2;
  return [0.95 - 0.65 * gloss ** 1.5 + 0.3 * w, 0.02 + 0.4 * gloss * gloss + 0.9 * w];
};
const LUM = vec3(0.3, 0.6, 0.1);

/** A leaf's colour as tsl/leaf.ts's colourOf makes it for a near single leaf, from the atlas colour: the per-leaf hue
 * shift and spread by its tint and the recipe's variation, the common darkening, the per-leaf value spread and the tip
 * weight, the clump's spread, the crown's depth (leaves deep inside duller and bluer, outer leaves warmer: fwDepth),
 * and on the back face the underside colour (the recipe's, or the top paled). Left out: the noises by place (fwNoise:
 * the mottle and fine speckle; the clump's noise keeps only its per-clump part), dry tips, the season's turn (the
 * records keep the tint's 0..1 part only) and new growth. */
function leafColour(rgb: N, tint: N, x: N, occ: N, look: SpeciesLook, tc: Color, topOnly = false) {
  const v = look.variation ?? 0.35;
  let c: N = rgb.mul(mix(vec3(1), mix(vec3(0.85, 0.95, 1.08), vec3(1.15, 1.06, 0.72), tint), v));
  c = c.mul(fract(tint.mul(7.31)).sub(0.5).mul(0.6 * v).add(1)).mul(vec3(0.7, 0.82, 0.72));
  const Vv = fract(tint.mul(3.17)).sub(0.5);
  c = c.mul(vec3(1).add(Vv.mul(vec3(0.5, 0.4, 0.15))).add(fract(tint.mul(13.1)).sub(0.5).mul(vec3(0.12, 0, -0.12)))).mul(x.x.mul(0.25).add(0.82));
  c = c.mul(vec3(1).add(fract(x.y.mul(7.77)).sub(0.5).mul(0.7).mul(vec3(0.6, 0.5, 0.18))));
  const out = clamp(occ.sub(0.3).div(0.7), 0, 1), o = out.mul(mix(float(0.5), float(1), x.z.mul(0.5).add(0.5)));
  c = mix(vec3(dot(c, LUM)), c, o.mul(0.25).add(0.8)).mul(vec3(0.8, 0.83, 0.88).add(vec3(0.16, 0.13, 0.04).mul(pow(o, 2.5))));
  if (look.needles || topOnly) return { c, tc };
  return { c: withUnderside(c, look), tc };
}

/** The back face's colour (the recipe's underside, or the top paled), chosen by the face seen; needles keep one colour. */
function withUnderside(c: N, look: SpeciesLook): N {
  if (look.needles) return c;
  const U = look.underside ? new Color(look.underside) : null;
  const under = U
    ? mix(vec3(U.r, U.g, U.b).mul(dot(c, LUM)).div(Math.max(1e-3, 0.3 * U.r + 0.6 * U.g + 0.1 * U.b)), vec3(U.r, U.g, U.b), 0.5).mul(1.12)
    : mix(c, vec3(dot(c, LUM)), 0.3).mul(1.12);
  return mix(under, c, faceDirection.max(0));
}

/** The game tier's baked bark tile read on a cluster trunk (T-1133). The tile is `metres` of bark each way; the trunk's
 * bark uv is u round (0..1) and v metres along. The tile is repeated a whole number of times round, so u = 0 and 1
 * meet (game-bark-tile.ts gameRound: round(girth / metres), at least once); the girth is not stored on the cluster
 * vertex, so it is found per pixel from the screen derivatives: |grad u| is 1 / girth (the same derivative frame as
 * viewNormal, Schüler 2006). Where a limb's girth crosses a half-tile step the repeat count changes and the pattern
 * breaks along a ring, as the game tier's own bark does between limbs. Read plainly (the game tier's hex-tiling,
 * Heitz and Neyret 2018, is not ported). */
function barkTileRead(bt: NonNullable<SpeciesLook['barkTile']>, uv: N) {
  const p = positionView as N, dp1: N = dFdx(p), dp2: N = dFdy(p);
  const ng = normalize((cross as N)(dp1, dp2));
  const dp2p: N = (cross as N)(dp2, ng), dp1p: N = (cross as N)(ng, dp1);
  const det = dot(dp1, dp2p);
  const du1: N = dFdx(uv), du2: N = dFdy(uv);
  const gu = dp2p.mul(du1.x).add(dp1p.mul(du2.x));
  const girth = abs(det).div(max(length(gu), 1e-12));
  const R = max(float(1), floor(girth.div(bt.metres).add(0.5)));
  const k = vec2(R, 1 / bt.metres), t = uv.mul(k);
  const colour = (texture(bt.colour, t) as N).grad(du1.mul(k), du2.mul(k));
  const surface = (texture(bt.surface, t) as N).grad(du1.mul(k), du2.mul(k));
  return { colour, surface };
}

/** The shading model of the camera's pass: 'standard' (three's physical model, the default) or 'lambert' (no
 * specular; cheaper). Set before the forest is made. */
export const forestShading = { model: 'standard' as 'standard' | 'lambert' };

export const forestProbe = { mode: '' };

/** The leaf shading switches (T-1138), read when a material is made:
 * - `coarse`: for thinned-leaf groups (kites, needles), 'full' = the near leaf's shader (two atlas reads with
 *   derivatives per fragment, the bent normal), 'lod' = the leaf's colour and thinness read once a VERTEX from the
 *   atlas at a fixed coarse mip (COARSE_MIP) and its colour terms worked out there, the plain turned normal, no
 *   derivative frame: a fragment reads no texture at all. T-1143 added three more, all measured and left off:
 *   'pack' (a leaf record's varyings packed, the per-leaf ones flat: the same picture, no faster), 'kite' (a thinned
 *   leaf's atlas normal and thinness read once a vertex at VFRAME_MIP and bent on the record's own frame, the colour
 *   still read per fragment: 0.2-0.45 ms slower) and 'lodn' ('lod' with the colour read half way in from the outline
 *   at VFRAME_MIP and the 'kite' normal: its crowns as bright and as contrasty as 'full', but no faster). The kites'
 *   cost sits in their vertex stage and their vertex outputs, not in these fragment terms (forest11-leaf-report).
 * - `fade`: 'pixel' = the voxel cross-fade by a screen-dither discard in every fragment; 'vertex' = leaf-record draws
 *   drop a whole leaf whose hash is under its instance's fade (the leaf collapsed to a point in the vertex stage), so
 *   their fragments have no discard (bark keeps the pixel dither).
 * forestProbe.mode may override them for a measuring variant: it is read as a '+' list of 'coarse=lod', 'fade=vertex'. */
// (default fade 'vertex' since T-1138: 2.4-5.4 ms faster at the overview in five contended runs, the pictures differing
// only in the hand-over band (mean 0.5 of 255); coarse stays 'full': its crowns are visibly flatter and darker)
// ('lean', T-1148: a thinned leaf's vertex outputs cut from 24 floats in 11 slots to 17 in 6: three's world-position
// output dropped (the shadow lookup's world position is rebuilt in the fragment from the view position, one matrix
// product), the per-leaf values (tint, occlusion, clump) and the debug codes passed flat in one slot, the leaf's
// up-facing read from the turned normal's y (the instance's turn is a yaw, so it keeps y) rather than sent again,
// and the tip weight carried in the normal's slot. The fragment's work is the same as 'full'. 'lean2': the same without
// the record row (the cluster debug view colours kites by their level instead): 16 floats in 5 slots. 'lean3': 'lean' with three's
// world position kept (the shadow lookup as 'full'): 20 floats in 7 slots, to tell which cut moves the time.
// Measured (r12-forest-report, 2,015 trees): lean and lean2 1.9-2.2 ms SLOWER at the overview, 1.0-1.1 at the world eye;
// lean3 level with 'full'. Removing three's world-position output is what tips it, though nothing in the WGSL says why
// (the same cliff as T-1143's xk=dbg and xk=shadow); a rebuild of the same program costs nothing. All left off.)
export type CoarseMode = 'full' | 'lod' | 'pack' | 'kite' | 'lodn' | 'lodi' | 'lean' | 'lean2' | 'lean3';
/** Every CoarseMode, for a page that takes one by name. */
export const COARSE_MODES: readonly CoarseMode[] = ['full', 'lod', 'pack', 'kite', 'lodn', 'lodi', 'lean', 'lean2', 'lean3'];
export const forestLeaf = { coarse: 'full' as CoarseMode, fade: 'vertex' as 'pixel' | 'vertex' };
/** The atlas mip the 'lod' leaves read their colour at (each texel there an 8 x 8 block of the full atlas). */
export const COARSE_MIP = 3;
/** The atlas mip 'kite' and 'lodn' read a thinned leaf's normal (and 'lodn' its colour) at, once a vertex. */
export const VFRAME_MIP = 2;
/** Measuring probes for one surface term at a time (T-1143), read from forestProbe.mode as '+'-joined tokens:
 * - 'x<scopes>=<terms>' drops the named terms ('.'-joined) in the scopes named: k = kite and needle record groups
 *   (thinned leaves, far), w = whole-leaf record groups (near), c = the cluster meshes (bark and leaves in triangles).
 *   Terms: col (the colour atlas read: a constant colour), nrm (the normal atlas read: a flat atlas normal, thickness
 *   constant), frame (the derivative normal frame: the turned vertex normal), lc (the leaf colour's per-leaf terms),
 *   und (the underside colour and the light through the leaf), bark (the bark arms of a cluster mesh), spec (three's
 *   physical model swapped for its Lambert one), dbg (the debug views' varyings and colours).
 * - 'flat=<scopes>' draws only those scopes in one constant colour (the cluster meshes keep the cross-fade's discard);
 *   'flatv=<scopes>' the same but the colour a sum of every varying the lit shader reads (the interpolation's cost);
 *   'surface=<scopes>' as the 'surface' probe (the whole surface worked out, unlit) for those scopes alone.
 *   Term 'shadow' drops the sun's shadow-map lookup (receivedShadowNode).
 * Example: 'xk=col.nrm' or 'flat=w'. */
const probeTerms = (scope: string) => {
  const drop = new Set<string>();
  let flat = false, flatv = false, surface = false;
  for (const t of forestProbe.mode.split('+')) {
    const x = /^x([kwc]+)=([a-z.]+)$/.exec(t);
    if (x && x[1].includes(scope)) x[2].split('.').forEach((d) => drop.add(d));
    const f = /^(flat|flatv|surface)=([kwc]+)$/.exec(t);
    if (f && f[2].includes(scope)) { if (f[1] === 'flat') flat = true; else if (f[1] === 'flatv') flatv = true; else surface = true; }
  }
  return { drop, flat, flatv, surface };
};
/** A varying written in the vertex stage (as varyingProperty) but not interpolated: WGSL's @interpolate(flat). For a
 * value that is the same at every vertex of a leaf (its tint, occlusion, clump, debug codes), so the rasteriser
 * passes the provoking vertex's value instead of interpolating it per fragment. */
const PropertyBase = PropertyNode as N;
class FlatVarying extends PropertyBase {
  constructor(type: string, name: string) { super(type, name, true); }
  generate(builder: N) {
    const v = builder.getVaryingFromNode(this, this.name, this.getNodeType(builder), 'flat', 'either');
    v.needsInterpolation = true;
    return builder.getPropertyName(v);
  }
}
const flatVarying = (type: string, name: string): N => new FlatVarying(type, name);

const leafSwitch = () => {
  const m = forestProbe.mode, o = { ...forestLeaf };
  const c = /(?:^|\+)coarse=([a-z0-9]+)/.exec(m);
  if (c) o.coarse = c[1] as CoarseMode;
  if (m.includes('fade=vertex')) o.fade = 'vertex';
  if (m.includes('fade=pixel')) o.fade = 'pixel';
  return o;
};

/** What a camera material writes: 'lit' (the shaded colour, the default) or 'gbuffer' (T-1138, vis.ts: the surface's
 * shading inputs into the visibility path's targets, unlit; the lighting runs once a pixel in vis.ts's resolve). */
export type ForestTarget = 'lit' | 'gbuffer';

export function speciesMaterial(buf: PulledBuffers, s: number, capacity: number, look: SpeciesLook, wind: ForestWind, fade = true, overlay = false, target: ForestTarget = 'lit'): MeshStandardNodeMaterial {
  const V = storage(buf.vertices, 'uint', buf.counts.vertices * PACKED_WORDS).toReadOnly() as N;
  const I = storage(buf.indices, 'uint', buf.counts.indices).toReadOnly() as N;
  const info = storage(buf.info, 'uvec4', buf.counts.clusters).toReadOnly() as N;
  const inst = storage(buf.instances, 'vec4', buf.counts.instances * 2).toReadOnly() as N;
  const vis = storage(buf.visible, 'uint', buf.counts.visible * 2).toReadOnly() as N;

  // ---- vertex pulling (vertex stage) ----
  // (indexed (expand.ts): the index is slot × MESH_STRIDE + the vertex's number in its cluster's meshlet; non-indexed:
  // the vertex number is slot × 384 + corner)
  const RD = buf.recordDraw ?? null;
  const indexed = !!(buf.meshVerts && buf.meshBase);
  const stride = indexed ? MESH_STRIDE : SLOT_VERTICES;
  let slot: N, corner: N, kw: N, row: N, ci: N, live: N, vi: N = uint(0);
  if (RD) {
    // (an instanced leaf record: the entry at the group's base + instanceIndex; the template vertex is vertexIndex)
    const L = storage(RD.list, 'uint', RD.entries * 2).toReadOnly() as N;
    const gb = uniform(0, 'uint').onRenderUpdate(() => RD.base.value) as N;
    // (merge-instancing, pack.ts MERGE_VERTICES: draw instance i holds records i × copies .. + copies - 1, vertex v
    // of it is template vertex v % nV of record v / nV; records past the group's count collapse to nothing)
    const j = (instanceIndex as N).mul(RD.copies).add(vertexIndex.div(RD.nV)).toVar('fcRec') as N;
    const n = (storage(RD.count, 'uint', RD.groups).toReadOnly() as N).element(RD.group);
    live = j.lessThan(n).toVar('fcLive');
    const e = gb.add(select(live, j, uint(0))).mul(2).toVar('fcEntry') as N;
    kw = L.element(e).toVar('fcInstW'); row = L.element(e.add(1)).toVar('fcRow');
    slot = uint(0); corner = vertexIndex.mod(RD.nV);
    ci = uvec4(row, 0, kw.shiftRight(uint(20)).bitAnd(uint(255)), uint(1) /* part: leaves */);
  } else {
    slot = vertexIndex.div(stride).toVar('fcSlot'); corner = vertexIndex.mod(stride).toVar('fcCorner');
    const at = uint(s * capacity).add(slot).mul(2);
    kw = vis.element(at).toVar('fcInstW'); row = vis.element(at.add(1)).toVar('fcRow');
    ci = info.element(row).toVar('fcInfo');
  }
  const k = kw.bitAnd(uint(0xfffff)).toVar('fcInst') as N;
  if (RD) { /* set above */ } else if (indexed) {
    const MV = storage(buf.meshVerts!, 'uint', buf.meshVertCount!).toReadOnly() as N;
    const MB = storage(buf.meshBase!, 'uint', buf.counts.clusters * 2).toReadOnly() as N;
    live = slot.lessThan(uint(capacity)).toVar('fcLive');
    vi = MV.element(MB.element(row.mul(2)).add(corner)).toVar('fcVi');
  } else {
    live = slot.lessThan(uint(capacity)).and(corner.div(3).lessThan(ci.y)).toVar('fcLive');
    vi = I.element(ci.x.add(select(live, corner, uint(0)))).toVar('fcVi');
  }
  const asFloat = uintBitsToFloat as N;
  // (the outputs of the pull, assigned in the vertex function below: the plant-space position, uv, normal, wind,
  // occlusion and tint; the fragment reads uv, normal, occlusion and tint as varyings)
  type Out = { posL: N; uvL: N; nL: N; windA: N; occ: N; tint: N; uvC?: N; tU?: N; tV?: N };
  const byteOf = (x: N, sh: number): N => float(x.shiftRight(uint(sh)).bitAnd(uint(255))).div(255);
  const tplOf = (RD ? uint(RD.tpl + 1) : ci.w.shiftRight(uint(8)).toVar('fcTpl')) as N;
  const plain = ({ posL, uvL, nL, windA, occ, tint }: Out) => {
    const w = vi.mul(PACKED_WORDS);
    const word = (j: number): N => V.element(w.add(j));
    posL.assign(vec3(asFloat(word(0)), asFloat(word(1)), asFloat(word(2))));
    uvL.assign(vec2(asFloat(word(3)), asFloat(word(4))));
    const nw = word(5), ww = word(6), ow = word(7);
    const ten = (sh: number): N => float(nw.shiftRight(uint(sh)).bitAnd(uint(1023))).div(1023).mul(2).sub(1);
    nL.assign(normalize(vec3(ten(0), ten(10), ten(20))));
    windA.assign(vec4(byteOf(ww, 0), byteOf(ww, 8).mul(2), byteOf(ww, 16), byteOf(ww, 24).mul(2)));
    occ.assign(float(ow.bitAnd(uint(65535))).div(65535)); tint.assign(float(ow.shiftRight(uint(16))).div(65535));
  };
  let rec: ((o: Out) => void) | null = null;
  if (buf.leafRegions && buf.boxes) {
    // (a record cluster (pack.ts): local vertex = record k × the template's vertex count + the template vertex; the
    // vertex is the template's, placed in the record's frame and size)
    const R = buf.leafRegions, box = buf.boxes[s];
    const oct = (q: N): N => {
      const f = vec2(byteOf(q, 0), byteOf(q, 8)).mul(2).sub(1).toVar();
      const z = float(1).sub(abs(f.x)).sub(abs(f.y)).toVar(), t = max(z.negate(), 0);
      return normalize(vec3(f.x.add(select(f.x.greaterThanEqual(0), t.negate(), t)), f.y.add(select(f.y.greaterThanEqual(0), t.negate(), t)), z));
    };
    const half16 = (x: N, sh: number): N => float(x.shiftRight(uint(sh)).bitAnd(uint(65535)));
    const snorm = (x: N, sh: number): N => { const v = x.shiftRight(uint(sh)).bitAnd(uint(65535)); return float(select(v.greaterThan(uint(32767)), float(v).sub(65536), float(v))).div(32767).mul(2 / 4); };
    rec = ({ posL, uvL, nL, windA, occ, tint, uvC, tU, tV }: Out) => {
      const t0 = uint(R.tplTable).add(tplOf.sub(1).mul(4)).toVar();
      const nV = V.element(t0.add(1)).toVar();
      const kk = RD ? uint(0) : corner.div(nV), tv = RD ? corner : corner.mod(nV);
      const rw = ci.x.add(kk).mul(PACKED_WORDS).toVar();
      const w0 = V.element(rw), w1 = V.element(rw.add(1)).toVar(), w2 = V.element(rw.add(2)).toVar(), w3 = V.element(rw.add(3)).toVar();
      const w4 = V.element(rw.add(4)), w5 = V.element(rw.add(5)), w6 = V.element(rw.add(6)), w7 = V.element(rw.add(7));
      const variant = w1.shiftRight(uint(30));
      const vs = V.element(t0.add(variant.mul(4))).add(tv).mul(PACKED_WORDS).toVar();
      const tf = (j: number): N => asFloat(V.element(vs.add(j)));
      const tp = vec3(tf(0), tf(1), tf(2)), tn = vec3(tf(3), tf(4), tf(5));
      const anchor = vec3(half16(w0, 0), half16(w0, 16), half16(w1, 0)).div(65535).mul(vec3(box[3], box[4], box[5])).add(vec3(box[0], box[1], box[2]));
      const L = oct(w2).toVar(), Nf = oct(w2.shiftRight(uint(16))).toVar();
      const A = (cross as N)(L, Nf).toVar();
      const sAl = (exp2 as N)(half16(w3, 0).div(2048).sub(20)), sAc = (exp2 as N)(half16(w3, 16).div(2048).sub(20));
      posL.assign(anchor.add(A.mul(tp.x.mul(sAc))).add(L.mul(tp.y.mul(sAl))).add(Nf.mul(tp.z.mul(sAl))));
      nL.assign(normalize(A.mul(tn.x).add(L.mul(tn.y)).add(Nf.mul(tn.z))));
      const uv0 = vec2(half16(w5, 0), half16(w5, 16)).div(65535);
      const D = vec2(snorm(w6, 0), snorm(w6, 16)).toVar(), W = vec2(snorm(w7, 0), snorm(w7, 16)).toVar();
      uvL.assign(uv0.add(D.mul(tp.y)).add(W.mul(tp.x)));
      if (uvC) uvC.assign(mix(uv0, uvL, 0.5));
      if (tU && tV) {
        // (T-1143 'kite'/'lodn': the record's own frame for the atlas normal, in place of Schüler's screen-derivative
        // frame: the template maps (x, y) to uv by uv = uv0 + W x + D y, so the surface's direction of +u and +v is the
        // inverse of that 2 x 2 map applied to the template's axes (A × size across, L × size along). The vertex sits
        // on the leaf's outline (a kite's corners: stalk end, tip, the widest points), so its atlas read is taken half
        // way to the template's origin (the stalk end), inside the blade.)
        const det = W.x.mul(D.y).sub(D.x.mul(W.y));
        const sdet = select(abs(det).lessThan(1e-12), float(1e-12), det);
        const Ax = A.mul(sAc), Ly = L.mul(sAl);
        tU.assign(normalize(Ax.mul(D.y).sub(Ly.mul(W.y)).div(sdet)));
        tV.assign(normalize(Ly.mul(W.x).sub(Ax.mul(D.x)).div(sdet)));
      }
      windA.assign(vec4(byteOf(w4, 0), byteOf(w4, 8).mul(2), byteOf(w4, 16), byteOf(w4, 24).mul(2)));
      occ.assign(float(w1.shiftRight(uint(16)).bitAnd(uint(127))).div(127));
      tint.assign(float(w1.shiftRight(uint(23)).bitAnd(uint(127))).div(127));
    };
  }
  const ia = inst.element(k.mul(2)).toVar('fcIa') as N, ib = inst.element(k.mul(2).add(1)).toVar('fcIb') as N;
  const cy = cos(ia.w), sy = sin(ia.w);
  const turn = (p: N): N => vec3(p.x.mul(cy).add(p.z.mul(sy)), p.y, p.x.negate().mul(sy).add(p.z.mul(cy)));

  // the wind, in the plant's own space before the instance's turn (the direction turned back into it)
  const H = float(look.height), phase = fract(dot(ia.xz, vec2(0.6180339, 0.4142136)).mul(7.31));
  const dirW = wind.direction as N, dirL = vec2(dirW.x.mul(cy).sub(dirW.y.mul(sy)), dirW.x.mul(sy).add(dirW.y.mul(cy)));
  const t = wind.time as N, str = wind.strength as N;
  const vUv = varyingProperty('vec2', 'fcUv') as N, vN = varyingProperty('vec3', 'fcNw') as N;
  const vOcc = varyingProperty('float', 'fcOcc') as N, vTint = varyingProperty('float', 'fcTint') as N;
  // (the leaf colour's per-leaf terms, as tsl/leaf.ts takes them: the tip weight (wind y), the clump (wind z plus the
  // plant's phase) and how far the leaf faces up in the plant's own frame)
  const vLeafX = varyingProperty('vec3', 'fcLeafX') as N;
  const sw = leafSwitch();
  const coarse = !!RD?.coarse && (sw.coarse === 'lod' || sw.coarse === 'lodn' || sw.coarse === 'lodi') && !!look.atlas;
  // ('lodi': 'lod' with its colour read half way in from the outline, as 'lodn', but no per-vertex normal)
  const inner = coarse && sw.coarse === 'lodi' && !look.needles;
  // ('kite' and 'lodn', T-1143: the thinned leaves' atlas normal and thinness read once a vertex (coarse mip, VFRAME_MIP)
  // and bent on the record's frame there; the bend's sideways part passed as a vec4 (world offset, normal weight))
  const vframe = !!RD?.coarse && !look.needles && (sw.coarse === 'kite' || sw.coarse === 'lodn') && !!look.atlas && forestProbe.mode !== 'mixed';
  const vBend = varyingProperty('vec4', 'fcBend') as N, vThin = flatVarying('float', 'fcThin');
  const vfade = !!RD && sw.fade === 'vertex' && fade && !overlay;
  // (coarse leaves: the leaf's top colour (rgb) and thinness (a), worked out per vertex)
  const vLeafC = varyingProperty('vec4', 'fcLeafC') as N;
  const pt = probeTerms(RD ? (RD.coarse ? 'k' : 'w') : 'c'), drop = pt.drop;
  // ('pack', T-1143: a leaf-record draw's varyings packed four to a slot, and the per-leaf ones (tint, occlusion,
  // clump, the debug codes) passed flat, not interpolated: the same values reach every fragment, in fewer slots)
  const pack = !!RD && forestProbe.mode !== 'mixed' && (sw.coarse === 'pack');
  const vPA = varyingProperty('vec4', 'fcPA') as N, vPF = flatVarying('vec4', 'fcPF');
  // ('lean', T-1148: see CoarseMode) the turned normal and the tip weight interpolated in one slot; tint, occlusion,
  // clump and level + 256 x hidden flat in another; the record row (the cluster debug view) flat on its own
  const lean = !!RD?.coarse && !coarse && !vframe && forestProbe.mode !== 'mixed' && (sw.coarse === 'lean' || sw.coarse === 'lean2' || sw.coarse === 'lean3'), lean2 = lean && sw.coarse === 'lean2';
  const vNT = varyingProperty('vec4', 'fcNT') as N, vLF = flatVarying('vec4', 'fcLF'), vRowL = flatVarying('float', 'fcRowL');
  let keep: N = null;
  const world = Fn(() => {
    const o: Out = { posL: vec3(0).toVar(), uvL: vec2(0).toVar(), nL: vec3(0, 1, 0).toVar(), windA: vec4(0).toVar(), occ: float(1).toVar(), tint: float(0).toVar() };
    if (vframe || inner) o.uvC = vec2(0).toVar();
    if (vframe) { o.tU = vec3(1, 0, 0).toVar(); o.tV = vec3(0, 1, 0).toVar(); }
    if (rec && RD) rec(o);
    else if (rec) { const r = rec; If(tplOf.greaterThan(uint(0)), () => { r(o); }).Else(() => { plain(o); }); } else plain(o);
    const { posL, nL, windA, tint } = o;
    if (lean) {
      vNT.assign(vec4(turn(nL), windA.y)); vUv.assign(o.uvL);
      vLF.assign(vec4(tint, o.occ, windA.z.add(phase.mul(5.3)), float(ci.z).add(float(kw.shiftRight(uint(31))).mul(256))));
      if (!lean2) vRowL.assign(float(row));
    } else vN.assign(turn(nL));
    if (lean) { /* assigned above */ } else if (pack) {
      vPA.assign(vec4(o.uvL, windA.y, nL.y));
      vPF.assign(vec4(tint, o.occ, windA.z.add(phase.mul(5.3)), 0));
    } else {
      vUv.assign(o.uvL); vOcc.assign(o.occ); vTint.assign(tint);
      vLeafX.assign(vec3(windA.y, windA.z.add(phase.mul(5.3)), nL.y));
    }
    if (vframe) {
      const nt = (texture(look.atlas![1], o.uvC) as N).level(VFRAME_MIP);
      const mm = nt.xyz.mul(2).sub(1);
      vBend.assign(vec4(turn(o.tU!.mul(mm.x).add(o.tV!.mul(mm.y))), max(mm.z, 0.2)));
      vThin.assign(nt.a);
    }
    if (coarse) {
      // (the atlas at a fixed coarse mip, in the vertex stage: no derivatives; the leaf colour's per-leaf terms here)
      // ('lodn' reads the colour half way in to the stalk end, as the normal, not on the outline)
      const a = look.atlas!, cuv = vframe || inner ? o.uvC : o.uvL;
      const col = (texture(a[0], cuv) as N).level(vframe ? VFRAME_MIP : COARSE_MIP), th = vframe ? float(0) : (texture(a[1], o.uvL) as N).level(COARSE_MIP).a;
      const top = leafColour(col.rgb, tint, vec3(windA.y, windA.z.add(phase.mul(5.3)), nL.y), min(max(o.occ, 0), 1), look, transColour(look.leaf ?? '#4a6b2a'), true).c;
      vLeafC.assign(vec4(top, th));
    }
    if (vfade) {
      // (the cross-fade decided per leaf: a hash of the instance and the record against the instance's fade, the same
      // rule as the pixel dither (kept where noise >= fade), so the share kept is the same; the leaf as a whole)
      const h = kw.bitAnd(uint(0xfffff)).mul(uint(73856093)).bitXor(row.mul(uint(19349663))).bitXor(row.shiftRight(uint(7)).mul(uint(83492791)));
      const noise = float(h.shiftRight(uint(8)).bitAnd(uint(65535))).div(65535);
      keep = ib.z.lessThanEqual(0).or(noise.greaterThanEqual(ib.z));
    }
    const p = posL.toVar();
    // detail bending: the branch bobs on its own phase; leaves flutter along their normal
    const bob = smoothTri(t.mul(0.9).add(windA.z).add(phase)).add(smoothTri(t.mul(2.3).add(windA.z.mul(1.7))).mul(0.4));
    p.addAssign(vec3(dirL.x, 0.3, dirL.y).mul(bob.mul(windA.y).mul(str).mul(0.05).mul(look.sway).mul(H.mul(0.1))));
    p.addAssign(nL.mul(smoothTri(t.mul(5.3).add(tint.mul(9)).add(windA.z.mul(3))).mul(windA.w).mul(str).mul(0.02).mul(look.flutter)));
    // main bend: the whole plant leans as height squared, keeping each point's distance from the root
    const amt = str.mul(look.sway).mul(0.045).mul(smoothTri(t.mul(0.22).add(phase)).mul(0.35).add(0.65));
    const bf = windA.x.mul(windA.x).mul(amt).mul(H);
    const len = length(p);
    const q = vec3(p.x.add(dirL.x.mul(bf)), p.y, p.z.add(dirL.y.mul(bf)));
    const bent = normalize(q).mul(len);
    return select(keep ? live.and(keep) : live, turn(bent.mul(ib.x)).add(ia.xyz), vec3(0, -1e4, 0));
  })();

  // ---- varyings to the fragment stage ----
  const vPart = varying(float(ci.w.bitAnd(uint(255))), 'fcPart') as N;
  const vDbg = pack ? (varying(vec3(float(ci.z), float(row), float(kw.shiftRight(uint(31)))), 'fcDbg') as N).setInterpolation('flat', 'either') : null;
  const leanHid: N = lean ? select(vLF.w.greaterThan(255.5), float(1), float(0)) : null;
  const vLevel = lean ? vLF.w.sub(leanHid.mul(256)) : vDbg ? vDbg.x : varying(float(ci.z), 'fcLevel') as N;
  const vRow = lean2 ? vLF.w : lean ? vRowL : vDbg ? vDbg.y : varying(float(row), 'fcRowF') as N;
  const vFade = varying(ib.z, 'fcFade') as N, vHid = lean ? leanHid : vDbg ? vDbg.z : varying(float(kw.shiftRight(uint(31))), 'fcHid') as N;
  // (the fragment's view of the pulled values: packed or one varying each)
  const fUv: N = pack ? vPA.xy : vUv, fOcc: N = pack ? vPF.y : lean ? vLF.y : vOcc, fTint: N = pack ? vPF.x : lean ? vLF.x : vTint;
  const fLeafX: N = pack ? vec3(vPA.z, vPF.z, vPA.w) : lean ? vec3(vNT.w, vLF.z, vNT.y) : vLeafX;
  const fN: N = lean ? vNT.xyz : vN;

  // The sun's pass: depth alone. three's shadow pass builds a material's colorNode for its alpha, so the shaded
  // material would carry the atlas read and the debug colours into it; this one has no colour and no lighting.
  if (!fade) {
    const d = new MeshBasicNodeMaterial({ side: DoubleSide });
    d.name = `cluster-forest-${s}-sun`;
    d.positionNode = world;
    return d as never;
  }
  // The occlusion overlay (cull.ts show): the clusters the depth pyramid found hidden, drawn again over everything
  // without the depth test, translucent red, so what occlusion removed can be seen through what hides it.
  if (overlay) {
    const o = new MeshBasicNodeMaterial({ side: DoubleSide, transparent: true, depthTest: false, depthWrite: false });
    o.name = `cluster-forest-${s}-overlay`;
    o.positionNode = world;
    o.colorNode = vec4(1, 0.12, 0.05, 0.35);
    o.maskNode = vHid.greaterThan(0.5);
    return withOutput(o) as never;
  }
  // (measuring aid: how many fragments the depth test lets through, a pixel; additive, read back from the picture)
  if (forestProbe.mode === 'overdraw') {
    const b = new MeshBasicNodeMaterial({ side: DoubleSide, transparent: true, depthWrite: true, blending: AdditiveBlending });
    b.positionNode = world;
    b.outputNode = vec4(vec3(1 / 64), 1);
    return b as never;
  }
  // (measuring aids, T-1138: the camera's pass with a constant colour, so the vertex and raster work can be timed
  // apart from the shading; 'flat' keeps the voxel cross-fade's discard, 'flatnomask' drops it as well)
  if (forestProbe.mode === 'flat' || forestProbe.mode === 'flatnomask' || pt.flat || pt.flatv) {
    const b = new MeshBasicNodeMaterial({ side: DoubleSide });
    b.name = `cluster-forest-${s}-${forestProbe.mode}`;
    b.positionNode = world;
    b.outputNode = pt.flatv ? vec4(vec3(fUv.x.add(fUv.y), fN.x.add(fN.y).add(fN.z), fOcc.add(fTint).add(fLeafX.x).add(fLeafX.y).add(fLeafX.z)).mul(0.01).add(vec3(0.12, 0.2, 0.06)), 1) : vec4(0.12, 0.2, 0.06, 1);
    if (fade && (forestProbe.mode === 'flat' || (pt.flat && !vfade))) b.maskNode = vFade.lessThanEqual(0).or(voxelFadeNoise().greaterThanEqual(vFade));
    return b as never;
  }
  if (forestProbe.mode === 'basic') {
    const b = new MeshBasicNodeMaterial({ side: DoubleSide });
    b.positionNode = world;
    b.colorNode = vec4(vec3(fOcc.mul(0.5)), 1);
    if (fade) b.maskNode = vFade.lessThanEqual(0).or(voxelFadeNoise().greaterThanEqual(vFade));
    return withOutput(b) as never;
  }
  const m = forestShading.model === 'lambert' || drop.has('spec') ? new ForestLambertMaterial({ side: DoubleSide }) : new ForestMaterial({ side: DoubleSide });
  m.name = `cluster-forest-${s}`;
  m.positionNode = world;
  if (m instanceof MeshStandardNodeMaterial) m.metalness = 0;

  // (a leaf-record draw (RD) holds leaves alone (its part is 1 for every vertex), so its material leaves the bark out
  // altogether: no bark tile reads, no procedural ridges, no bark bump. The shader evaluates both arms of every
  // leaf/bark mix, so before T-1138 every leaf fragment also paid for the bark's two textureGrad reads and derivative
  // work. The picture is the same: the leaf arm was the one kept.)
  // ('mixed', a measuring aid: the old unspecialised leaf material, to time against)
  const leafOnly = !!RD && forestProbe.mode !== 'mixed';
  const leafy = leafOnly ? (float(1).greaterThan(0.5) as N) : vPart.greaterThan(0.5);
  const atlas = look.atlas;
  const leafCol = coarse ? vec4(vLeafC.rgb, 1) : drop.has('col') ? vec4(0.22, 0.38, 0.11, 1) : atlas ? (texture(atlas[0], fUv) as N) : vec4(0.2, 0.35, 0.1, 1);
  const barkA = new Color(look.bark), barkB = new Color(look.barkDeep);
  const bt = look.barkTile ?? null;
  const tile = bt && !leafOnly && !drop.has('bark') ? barkTileRead(bt, fUv) : null;
  // (bark: a height field of ridges along the trunk, from the bark's own u round and v along: nine ridges round, each
  // wandering sideways and broken along its length into plates at a pace of its own, so the stripes become plates; the
  // colour runs from the furrow colour in the cracks to the bark colour on the plates, and the same height bends the
  // normal (viewNormal). A stand-in for the game tier's baked tile, which is not reached from this entry yet.)
  const ru = fUv.x.mul(9).add(sin(fUv.y.mul(2.1)).mul(0.25)).add(sin(fUv.y.mul(7.3).add(fUv.x.mul(15.4))).mul(0.14));
  const cell = ru.floor(), across = ru.fract();
  const pace = fract(sin(cell.mul(12.9898)).mul(43758.5453));
  const along = fract(fUv.y.mul(mix(float(2.2), float(3.6), pace)).add(pace.mul(7.1)));
  const ridge = smoothstep(0.0, 0.32, across).mul(smoothstep(1.0, 0.68, across));
  const plate = smoothstep(0.0, 0.12, along).mul(smoothstep(1.0, 0.9, along));
  const barkH = (drop.has('bark') ? float(0.5) : ridge.mul(mix(float(0.7), float(1), plate)).toVar('fcBarkH')) as N;
  const barkCol = drop.has('bark') ? vec3(barkA.r, barkA.g, barkA.b) : tile ? tile.colour.rgb : mix(vec3(barkB.r, barkB.g, barkB.b), vec3(barkA.r, barkA.g, barkA.b), barkH.mul(0.8).add(0.2));
  const tc = transColour(look.leaf ?? '#4a6b2a');
  const und = !drop.has('und');
  const leaf = coarse ? { c: und ? withUnderside(vLeafC.rgb, look) : vLeafC.rgb, tc }
    : drop.has('lc') ? { c: und ? withUnderside(leafCol.rgb.mul(0.75), look) : leafCol.rgb.mul(0.75), tc }
    : leafColour(leafCol.rgb, fTint, fLeafX, min(max(fOcc, 0), 1), look, tc, !und);
  const leafRGB = leaf.c;
  // (the occlusion darkens the light, not the colour: ForestLighting.finish)
  const leafM = (leafOnly ? float(1) : float(leafy).toVar('fcLeafM')) as N;
  const shaded = leafOnly ? leafRGB : mix(barkCol, leafRGB, leafM);
  const levelCol = Fn(() => {
    const c = vec3(1).toVar();
    LEVEL_COLOURS.forEach((h, i) => { const q = new Color(h); If(vLevel.equal(float(i)), () => { c.assign(vec3(q.r, q.g, q.b)); }); });
    return c;
  })();
  const rowCol = vec3(fract(vRow.mul(0.6180339)), fract(vRow.mul(0.4142136)), fract(vRow.mul(0.7320508))).mul(0.7).add(0.3);
  const base = select(debugView.greaterThan(1.5), rowCol, select(debugView.greaterThan(0.5), levelCol, shaded));
  m.colorNode = drop.has('dbg') ? vec4(shaded, 1) : vec4(select(vHid.greaterThan(0.5), vec3(1, 0.05, 0.02), base) as N, 1);
  // (the cross-fade to the voxels: this level keeps the pixels the voxels leave)
  // ('litnomask', a measuring aid (T-1138): the lit material without the cross-fade's discard)
  if (fade && !vfade) m.maskNode = vFade.lessThanEqual(0).or(voxelFadeNoise().greaterThanEqual(vFade));
  const noMask = forestProbe.mode === 'litnomask';
  // (light through the leaf: tsl/leaf.ts's trans, the leaf's colour brightened toward the recipe's transmission colour,
  // times how thin the blade is there (the normal atlas's alpha) and the recipe's thickness)
  const nTex = atlas && !coarse && !vframe && !drop.has('nrm') ? (texture(atlas[1], fUv) as N) : null;
  const thick = vframe ? vThin : coarse ? vLeafC.a : nTex ? nTex.a : float(0.3);
  const thin = thick.oneMinus().mul(thick.mul(-0.5).add(1));
  const trans = und ? mix(leaf.c.mul(1.45), vec3(tc.r, tc.g, tc.b), 0.3).mul(1.25 - (look.thickness ?? 0.25)).mul(thin) : vec3(0);
  const [rough0, glossCap] = leafGloss(look.gloss);
  m.light = { leafy: leafM, trans, occ: min(max(fOcc, 0), 1), gloss: float(glossCap), cav: tile ? tile.colour.a : float(1) };
  // (leaves: the recipe's gloss as materials.ts leafGloss gives it, rougher on the back; bark: the tile's roughness)
  const leafR = min(float(rough0).add(select(faceDirection.greaterThan(0), float(0), float(0.3))), 1);
  if (m instanceof MeshStandardNodeMaterial) m.roughnessNode = leafOnly ? leafR : mix(tile ? tile.surface.a : float(0.95), leafR, leafM);
  // (the normal: see viewNormal)
  // (coarse leaves: the turned vertex normal alone, no derivative frame)
  const atlasN = nTex ? nTex.xyz : atlas && drop.has('nrm') ? vec3(0.5, 0.5, 1) : null;
  // ('kite'/'lodn': the bend worked out per vertex on the record's frame, the same blend as viewNormal's leaf arm)
  const vN0 = normalize((cameraViewMatrix as N).mul(vec4(fN, 0)).xyz).mul(faceDirection);
  const bendV = (cameraViewMatrix as N).mul(vec4(vBend.xyz, 0)).xyz;
  m.normalNode = vframe ? normalize(mix(vN0, normalize(bendV.add(vN0.mul(vBend.w))), 0.7)) : coarse || (drop.has('frame') && leafOnly) ? normalize((cameraViewMatrix as N).mul(vec4(fN, 0)).xyz).mul(faceDirection) : viewNormal(fN, fUv, atlasN, leafy, barkH, tile, leafOnly);
  // (measuring aid, T-1138: the whole surface (atlas reads, leaf colour, bent normal, light-through colour) worked out
  // but not lit: the colour and normal folded into an unlit output so none of it is dropped as unused)
  if (drop.has('shadow')) (m as N).receivedShadowNode = () => float(1);
  // ('lean': the shadow lookup's world position rebuilt from the view position, so three sends no world position)
  else if (lean && sw.coarse !== 'lean3') (m as N).receivedShadowPositionNode = (cameraWorldMatrix as N).mul(vec4(positionView as N, 1)).xyz;
  if (forestProbe.mode === 'surface' || pt.surface) {
    const b = new MeshBasicNodeMaterial({ side: DoubleSide });
    b.name = `cluster-forest-${s}-surface`;
    b.positionNode = world;
    if (fade) b.maskNode = m.maskNode;
    const L = m.light!;
    b.outputNode = vec4((m.colorNode as N).rgb.mul(0.8).add((m.normalNode as N).mul(0.05)).add(L.trans.mul(0.05)).add(L.occ.mul(0.02)), 1);
    return b as never;
  }
  if (noMask) m.maskNode = null;
  if (target === 'gbuffer') {
    // The visibility path's surface pass (vis.ts, T-1138): the same vertex pulling, cross-fade and surface (colour,
    // bent normal, roughness, the leaf's light terms), written unlit into four half-float targets; vis.ts's resolve
    // lights each pixel once from them with the same lighting model. Every value is written as is (not divided by
    // anything): the multisampled targets are averaged when resolved, and the resolve divides by the coverage (the
    // colour target's alpha, 1 where this pass drew a sample, 0 cleared).
    const g = new MeshBasicNodeMaterial({ side: DoubleSide });
    g.name = `cluster-forest-${s}-gbuffer`;
    g.positionNode = world;
    if (fade) g.maskNode = m.maskNode;
    const L = m.light!, rough = m instanceof MeshStandardNodeMaterial ? m.roughnessNode : float(1);
    g.mrtNode = mrt({
      output: vec4((m.colorNode as N).rgb, 1),
      visN: vec4(m.normalNode as N, (positionView as N).z.negate()),
      visT: vec4(L.trans, L.occ),
      visM: vec4(rough as N, L.leafy, L.gloss, L.cav),
    });
    return g as never;
  }
  return withOutput(m) as never;
}

/** The shaded normal in view space: the world normal into view, turned to the side seen, and for leaves bent by the
 * atlas normal (tangent-space, 0..1 encoded) through Schüler's derivative frame. */
function viewNormal(nWorld: N, uv: N, atlasN: N, leafy: N, barkH: N, tile: { surface: N } | null = null, leafOnly = false): N {
  return Fn(() => {
    const N0 = normalize((cameraViewMatrix as N).mul(vec4(nWorld, 0)).xyz).mul(faceDirection).toVar();
    const p = positionView as N;
    const dp1: N = dFdx(p), dp2: N = dFdy(p);
    const dp2p: N = (cross as N)(dp2, N0), dp1p: N = (cross as N)(N0, dp1);
    // bark: the furrow height (metres: up to 2 cm deep) bent into the normal by its screen derivatives, with no uv
    // frame at all (Mikkelsen, "Bump Mapping Unparametrized Surfaces on the GPU", 2010: the surface gradient
    // sign(det) (dh/dx R1 + dh/dy R2), taken off |det| N)
    const h = barkH.mul(0.02);
    const det = dot(dp1, dp2p);
    const grad = dp2p.mul(dFdx(h)).add(dp1p.mul(dFdy(h))).mul(det.sign());
    let barkN: N = normalize(N0.mul(abs(det)).sub(grad));
    const du1: N = dFdx(uv), du2: N = dFdy(uv);
    const T = dp2p.mul(du1.x).add(dp1p.mul(du2.x)), B = dp2p.mul(du1.y).add(dp1p.mul(du2.y));
    // bark with the baked tile: its normal (round, along) on the frame of u round and v along
    if (tile) {
      const n2 = tile.surface.xy.mul(2).sub(1), nz = sqrt(max(float(1).sub(dot(n2, n2)), 0.04));
      barkN = normalize(normalize(T).mul(n2.x).add(normalize(B).mul(n2.y)).add(N0.mul(nz)));
    }
    if (!atlasN) return barkN;
    const inv = inverseSqrt(max(max(dot(T, T), dot(B, B)), 1e-20) as N);
    const m = atlasN.mul(2).sub(1);
    // (leaves alone: the bark's arm is not built)
    if (leafOnly) return normalize(mix(N0, normalize(T.mul(inv).mul(m.x).add(B.mul(inv).mul(m.y)).add(N0.mul(max(m.z, 0.2)))), 0.7));
    // (faceDirection: on a leaf's back the uv frame is mirrored, so the bend's sideways part keeps its sense)
    const bentN = normalize(T.mul(inv).mul(m.x).add(B.mul(inv).mul(m.y)).add(N0.mul(max(m.z, 0.2))));
    return select(leafy, normalize(mix(N0, bentN, 0.7)), barkN);
  })();
}
