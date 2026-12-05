// The leaf near form's own leaf material (T-948), for the game tier only (imported by game.ts alone): the detailed
// leaf's look at a fraction of its cost per pixel, for a crown seen from 15 to 60 m.
// It wears the same painted atlas, wind and cut-out as the detailed leaf material (materials.ts), and takes that
// material's own uniforms, so its colours follow the same recipe and season. What it keeps and what it drops, by what
// the field timing (T-948) showed each piece of the detailed material costs:
//   - kept: the atlas lookup within the leaf's own cell, its alpha sharpened to the pixel and far leaves drawn as solid
//     leaf-shaped blobs (glsl/leaf.ts leafMap, used as it is: it is cheaper than a plain lookup, as it cuts small far
//     leaves down to their own outline); the leaf's own direct light, after Habel, Kusternig and Wimmer, "Physically
//     Based Real-Time Translucency for Leaves", EGSR 2007, as the detailed material simplifies it (wrapped diffuse, light
//     through the blade weighted by the far side's light, a forward-scattered glow toward the light, a rim glow), on
//     three's Lambert diffuse in place of its physical model; the crown's depth (occlusion) and tone, the per-leaf tint,
//     the paler underside, the season's turn; the shadows it receives.
//   - dropped: the value-noise grit (mottle, speckle, dry tips, clump colour noise, roughness and normal grit), the
//     normal map (relief and the thickness channel: a fixed thinness), the specular highlight and the room's reflection
//     (a leaf's highlight is a few pixels at these ranges), the far-off glints of waxy leaves.
//   - T-953, kept for glossy leaves only (foliage.gloss over 0.5: holly, laurel, camellia, box, privet): the highlight.
//     Measured on the leaf form's sheets, the detailed material's highlight and glints add 12 to 23 RGB units to a
//     front-lit glossy crown (holly-tree, cherry-laurel, camellia, box-cone, photinia), half that side-lit, 3 to 5
//     backlit, and 1 to 1.5 to a default leaf (oak): without it the glossy crowns read darker and greener. At 15 to
//     60 m each leaf is a few pixels, where the detailed material has already roughened its highlight into a broad
//     sheen (leafRoughness's far term), so one broad lobe stands for it: normalised Blinn-Phong (Blinn, "Models of
//     Light Reflection for Computer Synthesized Pictures", SIGGRAPH 1977), its exponent from the detailed far
//     roughness by the Beckmann-to-Phong match n = 2 / alpha^2 - 2 (Walter, Marschner, Li and Torrance, "Microfacet
//     Models for Refraction through Rough Surfaces", EGSR 2007; alpha = roughness squared, as three.js takes it),
//     capped and tinted as the detailed highlight is, and laid under the crown's occlusion as the detailed one is.
//   - moved to the vertex shader: every term that is the same over a leaf (its tint's hue and brightness, the clump's
//     shade, the depth tone's factors, how open and thin it is), so the fragment multiplies by them.
//   - T-968, a coverage match for enlarged leaves (the leaf near and far forms keep a share of the detailed plant's
//     leaves and enlarge each, Cook et al. 2007). A detailed cluster card a pixel or two across samples a coarse mip of
//     its painted twig, whose alpha falls under the cut-out's half, and it drops out; the same card enlarged s times
//     samples a finer mip and stays (willow's far covered 1.2 to 1.7 times the detailed crown at 200 m). So the lite
//     material samples the atlas's alpha a second time, at the same place in the cell but with the uv's derivatives s
//     times larger (the mip the detailed card would take, textureGrad), and a fragment the detailed card would have cut
//     away is cut away: only the excess the enlargement adds is removed, and a leaf drawn at its detailed size (s = 1)
//     is never touched. With alpha to coverage, the alpha is held to the detailed card's sharpened alpha instead. A
//     single leaf's far blob (glsl/leaf.ts) is drawn from its uv, not its mip, at any size, and is left as it is.
// Written for this project; no code copied.
import * as THREE from 'three';
import { LEAF_ATLAS_GRID, LEAF_SINGLE_GRID } from '@foliage/core';
import { spliceWind } from './wind';
import { addSnow } from './glsl/snow';
import { leafAlphaTest, leafAtlasPars, leafMap, leafOcclusionFragment, leafVertex, leafVertexPars } from './glsl/leaf';
import { gpuHooks } from './index';

const after = (src: string, include: string, text: string) => src.replace(`#include <${include}>`, `#include <${include}>\n${text}`);
const before = (src: string, include: string, text: string) => src.replace(`#include <${include}>`, `${text}\n#include <${include}>`);

/** The per-leaf terms, after the detailed leaf's vertex body. */
const liteVertex = /* glsl */ `
{
  vec3 fwShift = mix(vec3(0.85, 0.95, 1.08), vec3(1.15, 1.06, 0.72), vTint);
  vec3 fwK = mix(vec3(1.0), fwShift, uVariation) * (1.0 + (fract(vTint * 7.31) - 0.5) * 0.6 * uVariation) * vec3(0.7, 0.82, 0.72);
  float fwV = fract(vTint * 3.17) - 0.5;
  fwK *= (1.0 + fwV * vec3(0.5, 0.4, 0.15) + (fract(vTint * 13.1) - 0.5) * vec3(0.12, 0.0, -0.12)) * (0.82 + 0.25 * vTip);
  fwK *= 1.0 + (fract(vClump * 7.77) - 0.5) * 0.7 * vec3(0.6, 0.5, 0.18);
  vLiteK = fwK * uLiteGain;
  float fwO = clamp((vOcc - 0.3) / 0.7, 0.0, 1.0), fwOd = fwO * mix(0.5, 1.0, 0.5 + 0.5 * vFwUp);
  vLiteD = vec4(vec3(0.8, 0.83, 0.88) + vec3(0.16, 0.13, 0.04) * pow(fwOd, 2.5), 0.8 + 0.25 * fwOd);
  vLiteOpen = fwO * fwO * uLiteThin;
}
`;
const liteVertexPars = /* glsl */ `
uniform float uVariation;
uniform float uLiteGain;
uniform float uLiteThin;
varying vec3 vLiteK;
varying vec4 vLiteD;
varying float vLiteOpen;
`;
const liteFragmentPars = /* glsl */ `
varying float vOcc;
varying float vTint;
varying float vTip;
varying float vClump;
varying vec3 vLiteK;
varying vec4 vLiteD;
varying float vLiteOpen;
uniform vec3 uTransColour;
uniform float uTrans;
uniform vec4 uTip;
uniform vec4 uUnder;
#ifdef FW_LITE_FADE
uniform float uLiteScale;
#endif
#ifdef FW_LITE_GLOSS
uniform vec3 uLiteSpec;
#endif
vec3 gLeafTrans;
float gLeafFar = 0.0;
vec2 gLeafUv = vec2(0.5);
vec2 gLeafQ = vec2(0.5);
float gLeafPx = 1.0;
float gLeafSingle = 0.0;
float gStrand = 0.0;
`;
/** After `#include <color_fragment>`: the per-leaf colour, the depth tone, the season, the underside. */
/** T-968: the coverage match (see the file's head), after the alpha test; uLiteScale is the leaf's linear scale. */
const liteFade = /* glsl */ `
#ifdef FW_LITE_FADE
if (gLeafSingle < 0.5) {
  float fwGd = float(FW_GRID);
  vec2 fwDxd = dFdx(vMapUv) * uLiteScale, fwDyd = dFdy(vMapUv) * uLiteScale;
  vec2 fwCd = clamp(floor(vMapUv * fwGd), 0.0, fwGd - 1.0), fwLd = vMapUv * fwGd - fwCd;
  float fwRd = max(length(fwDxd), length(fwDyd)) * uAtlasSize, fwMd = min(0.25, 0.5 * max(1.0, fwRd) / (uAtlasSize / fwGd));
  float fwAd = textureGrad(map, (fwCd + clamp(fwLd, fwMd, 1.0 - fwMd)) / fwGd, fwDxd, fwDyd).a;
  // (only where the detailed card would be under LITE_MATCH_PX pixels across: larger, its own MSAA edges keep its
  // cover and the measured scale already matched it)
  if ((uAtlasSize / fwGd) / max(fwRd, 1e-4) < LITE_MATCH_PX) {
  #ifdef ALPHA_TO_COVERAGE
  diffuseColor.a = min(diffuseColor.a, clamp((fwAd - 0.5) / max(fwidth(fwAd), 1e-4) + 0.5, 0.0, 1.0));
  if (diffuseColor.a < 0.02) discard;
  #else
  if (fwAd < 0.5) discard;
  #endif
  }
}
#endif
`;
const liteColour = /* glsl */ `
{
  vec3 c = diffuseColor.rgb * vLiteK;
  float l = dot(c, vec3(0.3, 0.6, 0.1));
  c = mix(vec3(l), c, vLiteD.w) * vLiteD.rgb;
  float fwTurn = min(1.0, vSea.x * (2.0 + 1.5 * fract(vClump * 5.13))), fwHue = clamp(fract(vClump * 3.7) * 1.3 - 0.15 + (fract(vTint * 3.7) - 0.5) * 0.25, 0.0, 1.0);
  c.b *= 1.0 - 0.7 * smoothstep(0.0, 0.3, fwTurn);
  float fwL = dot(c, vec3(0.3, 0.6, 0.1)) * 6.0;
  c = mix(c, mix(vec3(0.55, 0.32, 0.015), uAutumn, sqrt(fwHue) * smoothstep(0.2, 1.0, fwTurn)) * fwL, fwTurn);
  c = mix(c, vec3(0.13, 0.05, 0.015) * fwL, vSea.y);
  c *= 1.0 + vSea.z * vec3(0.5, 0.25, -0.3);
  c = mix(c, uTip.rgb * fwL * 0.5, uTip.w * smoothstep(0.8, 1.0, vTip) * (1.0 - fwTurn));
  gLeafTrans = mix(c * 1.45, uTransColour, 0.3) * uTrans * (1.0 - 0.5 * gLeafFar);
  if (!gl_FrontFacing && gStrand < 0.5) c = uUnder.w > 0.0 ? mix(uUnder.rgb * dot(c, vec3(0.3, 0.6, 0.1)) / max(dot(uUnder.rgb, vec3(0.3, 0.6, 0.1)), 1e-3), uUnder.rgb, 0.5) * 1.12 : mix(c, vec3(dot(c, vec3(0.3, 0.6, 0.1))), 0.3) * 1.12;
  diffuseColor.rgb = c;
}
`;
/** After `#include <lights_lambert_pars_fragment>`: the leaf's direct light on Lambert's. */
const liteLight = /* glsl */ `
void RE_Direct_LeafLite(const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in LambertMaterial material, inout ReflectedLight reflectedLight) {
  RE_Direct_Lambert(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
  float ndl = dot(geometryNormal, directLight.direction);
  float wrapped = max(0.0, (ndl + 0.4) / 1.4) - max(ndl, 0.0);
  reflectedLight.directDiffuse += directLight.color * max(wrapped, 0.0) * BRDF_Lambert(material.diffuseColor) * 0.35;
  float back = max(0.0, -ndl), forward = pow(max(0.0, dot(geometryViewDir, -directLight.direction)), 4.0);
  float through = min(back * 0.28 + forward * (0.08 + 0.35 * back), 0.32);
  float rim = 1.0 - abs(dot(geometryNormal, geometryViewDir));
  through += rim * rim * rim * clamp(0.4 - dot(geometryViewDir, directLight.direction), 0.0, 1.0) * 0.4;
  // (needle tufts are thick and matte: almost no light comes through them, as in the detailed material)
  reflectedLight.directDiffuse += directLight.color * gLeafTrans * vLiteOpen * (1.0 - 0.85 * gStrand) * through;
#ifdef FW_LITE_GLOSS
  // (T-953: the glossy leaf's broad highlight, see the file's head: uLiteSpec is its strength, exponent and cap; a
  // leaf's back is rougher and duller, as the detailed material makes it; a little of the leaf's own hue in it)
  float fwNh = max(dot(geometryNormal, normalize(directLight.direction + geometryViewDir)), 0.0);
  float fwSp = uLiteSpec.x * (uLiteSpec.y + 2.0) * 0.125 * pow(fwNh, uLiteSpec.y) * max(ndl, 0.0) * (gl_FrontFacing ? 1.0 : 0.4);
  vec3 fwHue = material.diffuseColor / max(max(material.diffuseColor.g, material.diffuseColor.r), 1e-3);
  reflectedLight.directSpecular += directLight.color * min(fwSp, uLiteSpec.z) * mix(vec3(1.0), fwHue, 0.4);
#endif
}
#undef RE_Direct
#define RE_Direct RE_Direct_LeafLite
`;

/** T-951: snow on the lite leaves, before the light: the detailed leaf's snow test (materials.ts snowLeaf: the card's
 * true facing, the side seen, the crown's facing, how far out in the crown) and the same laying-on (glsl/snow.ts), with
 * a hashed cell value in place of the value noise the lite material does not carry. Only for a recipe with snow. */
const liteSnow = /* glsl */ `
{
  vec3 fwN = (vec4(normal, 0.0) * viewMatrix).xyz, g = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
  float k = smoothstep(0.6, 1.0, uSnow), n = fract(sin(dot(floor(vFwPos * 3.0), vec3(12.9898, 78.233, 37.719))) * 43758.5453), o = clamp((vOcc - 0.3) / 0.7, 0.0, 1.0);
  float s = (0.9 + 0.1 * k) * fwSnow(0.35 * k + 0.65 * (vec4(g, 0.0) * viewMatrix).y + 0.2 * fwN.y + 0.3 * vFwUp + 0.4 * vFwUp * abs(vFwUp) + 0.3 * o - 0.1, n);
  float r = 1.0;
  fwSnowLay(s, diffuseColor.rgb, r, totalEmissiveRadiance);
  gLeafTrans *= 1.0 - s;
}
`;

/** The leaf near form's leaf material (see the file's head), from the detailed leaf material it stands in for (its
 * atlas and its uniforms, so it moves in the same wind). `gain` scales the leaf's colour, `thin` how much light comes through. */
/** `scale` (T-968): how many times a detailed leaf's size each drawn leaf is (the leaf form's linear scale); over 1 it
 * turns the coverage match on. */
export function createLeafLiteMaterial(detailed: THREE.MeshStandardMaterial, gain = LITE_GAIN, thin = LITE_THIN, scale = 1, matchPx?: number) {
  // (WebGPU: the TSL material, tsl/game.ts; given the glossy highlight's figures and the match's default as well)
  if (gpuHooks.leafLite) return gpuHooks.leafLite(detailed, gain, thin, scale, matchPx, liteSpecOf(detailed.roughness, ((detailed.userData.wind as Record<string, { value: unknown }>).uGloss?.value as number | undefined) ?? 0), LITE_MATCH_PX) as THREE.MeshLambertMaterial;
  const own = detailed.userData.wind as Record<string, { value: unknown }>;
  const m = new THREE.MeshLambertMaterial({ map: detailed.map, color: detailed.color, side: THREE.DoubleSide, alphaTest: detailed.alphaTest });
  // (T-953: the highlight for glossy leaves only, from the detailed material's own roughness and highlight cap)
  const spec = liteSpecOf(detailed.roughness, (own.uGloss?.value as number | undefined) ?? 0);
  const lite: Record<string, { value: unknown }> = { uLiteGain: { value: gain }, uLiteThin: { value: thin } };
  if (spec) lite.uLiteSpec = { value: new THREE.Vector3(...spec) };
  const fade = scale > 1.001;
  if (fade) lite.uLiteScale = { value: scale };
  // (T-951: the detailed material's uniforms carry uSnow only when the recipe has snow)
  const snow = 'uSnow' in own;
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, own, lite);
    let v = spliceWind(shader.vertexShader);
    v = after(v, 'common', leafVertexPars + liteVertexPars);
    v = after(v, 'begin_vertex', leafVertex + liteVertex);
    shader.vertexShader = v;
    let f = shader.fragmentShader;
    f = after(f, 'common', `#define FW_GRID ${LEAF_ATLAS_GRID}\n#define FW_SINGLE ${LEAF_SINGLE_GRID}\n#define FW_CELLS ${LEAF_ATLAS_GRID * LEAF_ATLAS_GRID}\n${liteFragmentPars}\n${leafAtlasPars}`);
    f = f.replace('#include <map_fragment>', leafMap);
    f = f.replace('#include <alphatest_fragment>', leafAlphaTest + (fade ? liteFade : ''));
    f = after(f, 'lights_lambert_pars_fragment', liteLight);
    f = after(f, 'color_fragment', liteColour);
    // (a needle tuft keeps its own normal from either side, lit as one bundle of strands, as the detailed material does)
    f = after(f, 'normal_fragment_maps', '#ifndef FLAT_SHADED\n  if (gStrand > 0.5) normal = normalize(vNormal);\n#endif');
    f = before(f, 'aomap_fragment', leafOcclusionFragment);
    // (Lambert's sum leaves the specular out: the highlight, now under the occlusion, goes in with the diffuse)
    if (fade) f = `#define FW_LITE_FADE\n#define LITE_MATCH_PX ${(matchPx ?? LITE_MATCH_PX).toFixed(2)}\n${f}`;
    if (spec) f = before(`#define FW_LITE_GLOSS\n${f}`, 'aomap_fragment', 'reflectedLight.directDiffuse += reflectedLight.directSpecular;');
    // (a leaf of default gloss keeps the text it had before T-953: the highlight's blocks taken out)
    else f = f.replace(/#ifdef FW_LITE_GLOSS\n[\s\S]*?#endif\n/g, '');
    // (addSnow's own splice point is the physical material's; Lambert's light is laid on after lights_lambert_fragment's
    // material set-up, so the snow goes in before it)
    if (snow) f = before(addSnow(f, '', '\nvarying vec3 vFwPos;\nvarying float vFwUp;'), 'lights_lambert_fragment', liteSnow);
    shader.fragmentShader = f;
  };
  m.customProgramCacheKey = () => 'foliage-leaf-lite-1' + (snow ? '-snow' : '') + (spec ? '-gloss' : '') + (fade ? `-fade${matchPx === undefined ? '' : matchPx}` : '');
  m.userData.leafCard = true;
  m.userData.wind = own;
  m.userData.lite = lite;
  return m;
}

/** T-953: the glossy leaf's highlight for the lite material, [strength, Blinn-Phong exponent, cap], from the detailed
 * leaf material's roughness and highlight cap (materials.ts leafGloss; its uGloss); null for a leaf of default gloss or
 * less (cap 0.101 at the default 0.45), whose highlight adds about 1 RGB unit at these ranges (T-953's measure). The
 * roughness and cap are the detailed material's far ones (glsl/leaf.ts leafRoughness and leafLight, where a leaf is
 * a fifth of a pixel or more: every leaf seen from 15 m on): rougher by 0.35, less half the waxy share. */
export function liteSpecOf(roughness: number, cap: number): [number, number, number] | null {
  if (cap <= LITE_GLOSS_FROM) return null;
  const wax = 0.121 * Math.sqrt(Math.min(1, Math.max(0, (cap - 0.101) / 0.425))), r = Math.min(1, roughness + 0.35 * (1 - 0.5 * wax));
  const n = Math.max(1, 2 / r ** 4 - 2);
  return [LITE_SPEC, n, cap * Math.max(0.2, 1.6 - 1.2 * r) * (1 - 0.6 * wax)];
}
/** The highlight's strength (its Fresnel and the detailed material's far glints folded in), matched on the T-953
 * sheets; and the highlight cap above which a leaf counts as glossy (leafGloss at gloss 0.5 is 0.122, at 0.6 0.18). */
export const LITE_SPEC = 0.1, LITE_GLOSS_FROM = 0.125;
/** T-968: the detailed card's size on screen, pixels across, under which the coverage match acts (see liteFade). */
export const LITE_MATCH_PX = 1.5;
/** The colour gain and thinness, matched to the detailed leaf material (T-948: see the match numbers). */
export const LITE_GAIN = 1.0, LITE_THIN = 0.7;
