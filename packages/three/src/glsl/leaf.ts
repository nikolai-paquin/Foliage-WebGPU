// Leaf and bark shading, as GLSL text spliced into three.js's MeshStandardMaterial (the physical shader) by
// ../materials.ts. Written for this project; no code copied.
//
// Leaves, two-sided and thin, after Habel, Kusternig and Wimmer, "Physically Based Real-Time Translucency for
// Leaves", EGSR 2007, much simplified: on top of three's own lighting (which already flips the normal on back
// faces), each direct light adds
//   - wrapped diffuse, so light falls off softly round the blade instead of cutting to black at the terminator;
//   - diffuse transmission, light from the far side shining through the blade in a yellow-green, weighted by
//     max(0, -N.L) and by how thin the blade is there (veins thick, from the atlas's thickness channel);
//   - a forward-scattered lobe when the viewer looks toward the light through the leaf: the glow of backlit edges.
// The lights' shadows already darken directLight.color, so leaves in another's shadow do not glow.
// Per leaf, the `tint` attribute shifts the hue and brightness (recipe surface.leafVariation); `occlusion` darkens
// the crown's interior; the underside is paler and matte, the upper side has a soft sheen, broken up (glsl/grit.ts):
// rougher patches and leaves, duller toward the margin, waxiest along the midrib; mottled, finely speckled, now and then
// a dry tip; and on hairy leaves (foliage.fuzz) a velvet rim.

/** Vertex declarations, after `#include <common>`. */
export const leafVertexPars = /* glsl */ `
attribute float occlusion;
attribute float tint;
varying float vOcc;
varying float vTint;
varying vec3 vSea;
varying float vTip;
varying float vClump;
varying vec3 vFwPos;
varying float vFwUp;
`;
/** Vertex body, after `#include <begin_vertex>`. The tint's whole part is the season's code (core's leafSeason):
 * autumn turn, browning and spring freshness, 0..31 each; its fraction the leaf's own random. */
export const leafVertex = /* glsl */ `
vOcc = occlusion;
float fwK = floor(tint);
vTint = tint - fwK;
vSea = mod(floor(fwK / vec3(1, 32, 1024)), 32.) / 31.;
vTip = wind.y; // (0 where a branch leaves its parent .. 1 at its tip: new growth is at the tips)
vClump = wind.z + fwPhase() * 5.3; // (the scaffold branch's, frond's or tuft's own phase: a whole clump shares it;
// in a scene each instance shifts it by its own phase, so copies of one grown plant do not repeat clump for clump)
vFwPos = position + fwPhase() * 31.0;
vFwUp = normalize(objectNormal).y; // (a crown's leaves face out from it, so this is up on its top, down on its underside)
`;

/** Fragment declarations, after `#include <common>`. */
export const leafFragmentPars = /* glsl */ `
varying float vOcc;
varying float vTint;
uniform float uVariation;   // recipe surface.leafVariation
uniform vec3 uTransColour;  // the colour of light through a leaf (linear)
uniform float uTrans;       // how much light comes through (foliage.thickness)
uniform float uGloss;       // the cap on a leaf's highlight (foliage.gloss)
uniform vec4 uTip;          // new growth's colour (linear) and how much (foliage.newGrowth)
uniform vec4 uUnder;        // the underside's colour (linear); w 0: the automatic paler underside
varying float vTip;
varying float vClump;       // the clump's phase (wind.z): one number for a whole scaffold branch, frond or tuft
varying float vFwUp;        // how far the leaf faces the sky (-1 down .. 1 up)
varying vec3 vFwPos;        // the point before the wind moves it, for variation from twig cluster to twig cluster
float gLeafThin;            // 0 thick .. 1 thin, at this fragment
float gLeafOpen;            // how open to the far side the leaf is (from occlusion): deep leaves get no light through
vec3 gLeafTrans;            // transmitted colour at this fragment
float gLeafFar = 0.0;       // 0 a leaf large enough on screen to show its picture .. 1 one drawn as a small solid blob
uniform float uFuzz;        // the velvet rim of a hairy leaf or a petal (foliage.fuzz)
vec2 gLeafUv = vec2(0.5);   // where in its own leaf (or blade) this fragment is: x across, y base to tip
vec2 gLeafQ = vec2(0.5);    // the same in one leaf's lengths (a twig cell's leaves are smaller than the cell)
float gLeafPx = 1.0;        // the leaf lengths a pixel spans (for fading fine detail out before it aliases)
float gLeafSingle = 0.0;    // 1 a single painted leaf, 0 a painted twig or a blade
float gStrand = 0.0;        // 1 on a near-field needle (core's NEEDLE_CELL swatch), lit by its own normal
float gLeafWaxFar = 0.0;    // a waxy leaf far enough off that its highlight is kept as a broad sheen (leafRoughness)
float fwOut() { return clamp((vOcc - 0.3) / 0.7, 0.0, 1.0); }
void fwClump(inout vec3 c) {
  float n = fwNoise(vFwPos * 1.6 + vClump * 17.0) - 0.5 + (fract(vClump * 7.77) - 0.5) * 0.7;
  c *= 1.0 + n * vec3(0.6, 0.5, 0.18);
}
// (crown depth as contrast about the same mean, not as darkening: deep and underside leaves cooler, greyer and
// darker, the open, sky-facing outer clusters warmer and brighter, the two balanced near the crown's middle depth)
// (T-883: the range narrowed from 0.63..1.36 in red to 0.8..0.96, and the outer leaves no longer pushed past the
// painted saturation: measured on the museum view, the lit side of a mid-green crown came out about a third lighter
// and more saturated than its recipe colour (a lime), the deep side near black; this term and the occlusion below
// both darkened the interior, so the depth was applied twice)
void fwDepth(inout vec3 c) {
  float o = fwOut() * mix(0.5, 1.0, 0.5 + 0.5 * vFwUp), l = dot(c, vec3(0.3, 0.6, 0.1));
  // (most of a crown's leaves sit near the outside, so the brightening is kept for the most open few: o^2.5)
  c = mix(vec3(l), c, 0.8 + 0.25 * o) * (vec3(0.8, 0.83, 0.88) + vec3(0.16, 0.13, 0.04) * pow(o, 2.5));
}
`;

/** Atlas declarations for leaf cards (leaves only, not blades), after leafFragmentPars. */
export const leafAtlasPars = /* glsl */ `
uniform float uAtlasSize;      // atlas texels across
uniform float uLeafHalf;       // the painted single leaf's widest half-width, cell units
uniform float uClusterLeaf;    // one leaf's length in a cluster cell, cell units (core's clusterLeafLength)
uniform float uFarPx;          // below this many pixels long on screen a leaf turns into a solid blob
uniform vec3 uCellColour[FW_CELLS]; // each cell's mean leaf colour (linear)
uniform float uStrandCell;     // the atlas cell of near-field needles (core's NEEDLE_CELL), -1 none
uniform vec3 uAutumn;          // recipe surface.autumn (linear)
varying vec3 vSea;
`;

/** In place of \`#include <map_fragment>\` on leaf cards: the atlas sampled within the leaf's own cell, its alpha
 * sharpened to the pixel, and far leaves drawn as solid leaf-shaped blobs.
 *  - Each card shows one atlas cell. The uv is held half a texel (at the mip level in use) inside the cell, so
 *    bilinear filtering never reaches into the neighbouring leaf; textureGrad keeps the unclamped derivatives, so
 *    the clamp does not upset the choice of mip.
 *  - Alpha sharpened to one pixel: (a - 0.5) / fwidth(a) + 0.5, after Golus, "Anti-aliased Alpha Test: The Esoteric
 *    Alpha To Coverage" (2017). With alpha to coverage this gives a crisp edge one pixel wide instead of the
 *    smoothstep's eroded one (which loses most of a small leaf); without it, the plain 0.5 test.
 *  - A leaf only a few pixels long cannot show its outline: the cut-out breaks into specks and the pale rim and
 *    glow win. So, by its size on screen (the uv's derivatives), it fades to its cell's mean colour inside a solid,
 *    slightly shrunken leaf shape worked out from the uv, sharpened the same way: far off a leaf is a small solid
 *    leaf-coloured blob, which is how a crown of many small leaves reads from a distance.
 *  - A cluster cell (column or row at or past FW_SINGLE: a painted twig of leaves) has no one outline to stand in
 *    for, so it keeps its own coverage (the mips keep its area) and only fades to its mean colour, judged by the
 *    size on screen of one of its leaves. */
export const leafMap = /* glsl */ `
#ifdef USE_MAP
{
  float fwG = float(FW_GRID);
  vec2 fwDx = dFdx(vMapUv), fwDy = dFdy(vMapUv);
  vec2 fwCell = clamp(floor(vMapUv * fwG), 0.0, fwG - 1.0);
  vec2 fwLocal = vMapUv * fwG - fwCell;
  float fwRho = max(length(fwDx), length(fwDy)) * uAtlasSize; // atlas texels a pixel, along the longer axis
  float fwCellTexels = uAtlasSize / fwG;
  float fwMargin = min(0.25, 0.5 * max(1.0, fwRho) / fwCellTexels);
  vec4 fwTex = textureGrad(map, (fwCell + clamp(fwLocal, fwMargin, 1.0 - fwMargin)) / fwG, fwDx, fwDy);
  float fwA = clamp((fwTex.a - 0.5) / max(fwidth(fwTex.a), 1e-4) + 0.5, 0.0, 1.0);
  // the far blob: a leaf outline from the uv (blade from 0.085 to 0.975 of the cell, widest a little below the middle)
  float fwPx = fwCellTexels / max(fwRho, 1e-4);
  bool fwCluster = fwCell.x >= float(FW_SINGLE) || fwCell.y >= float(FW_SINGLE);
  if (fwCluster) fwPx *= uClusterLeaf;
  gLeafFar = 1.0 - smoothstep(0.55 * uFarPx, uFarPx, fwPx);
  float fwT = clamp((fwLocal.y - 0.085) / 0.89, 0.0, 1.0);
  float fwHalf = uLeafHalf * 0.88 * pow(max(sin(3.14159 * pow(fwT, 0.8)), 0.0), 0.6);
  float fwS = fwHalf - abs(fwLocal.x - 0.5);
  float fwB = clamp(fwS / max(fwidth(fwS), 1e-5) + 0.5, 0.0, 1.0);
  int fwI = int(fwCell.x + fwCell.y * fwG);
  // (T-883: a far cluster card keeps its mip's light and dark at the scale of its few-pixel leaves, set on the cell's
  // mean hue, instead of a flat fill: a flat fill made every card one even patch about a metre across, so a big crown
  // read as a few dozen clumps. The mip is a filtered picture of the painted twig, so it does not shimmer; its
  // brightness ratio is held to 0.6..1.3 so the dark texels the cut-out leaves at a leaf's edge do not read as holes)
  vec3 fwFar = uCellColour[fwI];
  // (not in an impostor bake: its frames are stored as a palette PNG, and this fine light and dark is what the
  // palette cannot pack; a baked frame is drawn far off, where the flat fill reads the same)
  #ifndef FW_BAKE
  if (fwCluster) {
    float fwLc = max(dot(fwFar, vec3(0.3, 0.6, 0.1)), 1e-4), fwLt = dot(fwTex.rgb, vec3(0.3, 0.6, 0.1));
    // (x1.08: the mip's mean runs a little under the cell's, which is taken over solid leaf only)
    fwFar *= clamp(1.08 * fwLt / fwLc, 0.6, 1.3);
  }
  #endif
  diffuseColor.rgb *= mix(fwTex.rgb, fwFar, gLeafFar);
  diffuseColor.a *= fwCluster ? fwA : mix(fwA, fwB, gLeafFar);
  gLeafUv = fwLocal;
  float fwK = fwCluster ? 1.0 / uClusterLeaf : 1.0;
  gLeafQ = fwLocal * fwK;
  gLeafPx = fwRho / fwCellTexels * fwK;
  gLeafSingle = fwCluster ? 0.0 : 1.0;
  // (-2: a crown of needle tufts, whose every cluster cell is a row of needles round a twig, lit as strands)
  gStrand = abs(float(fwI) - uStrandCell) < 0.5 || (fwCluster && uStrandCell < -1.5) ? 1.0 : 0.0;
}
#endif
`;

/** In place of \`#include <alphatest_fragment>\` on leaf cards: alpha is already sharpened (leafMap). */
export const leafAlphaTest = /* glsl */ `
#ifdef ALPHA_TO_COVERAGE
  if (diffuseColor.a < 0.02) discard;
#else
  if (diffuseColor.a < 0.5) discard;
#endif
`;

/** The direct-light function: after `#include <lights_physical_pars_fragment>`. */
export const leafLight = /* glsl */ `
void RE_Direct_Leaf(const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight) {
  vec3 spec0 = reflectedLight.directSpecular;
  RE_Direct_Physical(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
  // (a leaf's waxy cuticle gives a soft highlight with a little of the leaf's own colour in it, never a white glint:
  // the light's highlight is capped and tinted)
  // (on a waxy crown far off the cap is lowered: the share goes to the small per-leaf glints below, so a whole far
  // leaf does not turn white)
  vec3 spec = min(reflectedLight.directSpecular - spec0, directLight.color * uGloss * max(0.2, 1.6 - 1.2 * material.roughness) * (1.0 - 0.6 * gLeafWaxFar));
  vec3 hue = material.diffuseColor / max(max(material.diffuseColor.g, material.diffuseColor.r), 1e-3);
  reflectedLight.directSpecular = spec0 + spec * mix(vec3(1.0), hue, 0.4);
  float ndl = dot(geometryNormal, directLight.direction);
  // wrapped diffuse: the part a wrap of 0.4 adds over plain Lambert
  float wrapped = max(0.0, (ndl + 0.4) / 1.4) - max(ndl, 0.0);
  reflectedLight.directDiffuse += directLight.color * max(wrapped, 0.0) * BRDF_Lambert(material.diffuseColor) * 0.35;
  // transmission through the blade, and the forward lobe looking into the light
  // (capped: on a small leaf, seen as a few pixels, an uncapped glow turns the whole crown pale yellow-green)
  float back = max(0.0, -ndl);
  float forward = pow(max(0.0, dot(geometryViewDir, -directLight.direction)), 4.0);
  // (T-883: lowered from 0.4 and a 0.45 cap: the studio's strong rim light from behind lit every back face toward the
  // viewer in the transmitted yellow-green, which read as lime flecks over the lit side)
  float through = min(back * 0.28 + forward * (0.08 + 0.35 * back), 0.32);
  reflectedLight.directDiffuse += directLight.color * gLeafTrans * gLeafThin * gLeafOpen * through;
  // (fuzz: hairs catch the light toward the outline, a soft pale rim and no glint)
  #ifndef FW_BAKE
  // (the crown's open outer leaves glow a little at their rims where light comes through from the side or behind)
  reflectedLight.directDiffuse += directLight.color * gLeafTrans * gLeafThin * gLeafOpen * fwRim(geometryNormal, geometryViewDir) * clamp(0.4 - dot(geometryViewDir, directLight.direction), 0.0, 1.0) * 0.4;
  // (a waxy crown far off: its leaves are too small for their own highlight sheets, but each lit leaf still catches
  // the light in one small glint, set at its own place on the leaf and of its own strength, so the crown sparkles
  // softly with many small highlights instead of a few whole white leaves; a surface of many small mirrors glinting
  // at a few of them, after Jakob, Hasan, Yan, Lawrence, Ramamoorthi and Marschner, "Discrete Stochastic Microfacet
  // Models", SIGGRAPH 2014, here one mirror a leaf. Once a leaf is a few pixels the glint spreads over it)
  if (gLeafWaxFar > 0.0) {
    vec2 fwQ = fract(gLeafQ + vec2(fract(vTint * 4.3), fract(vTint * 8.1))) - 0.5;
    float fwSpot = mix(0.45, 0.1 + 2.6 * (1.0 - smoothstep(0.05, 0.3, length(fwQ * vec2(1.5, 1.0)))), fwFade(gLeafPx * 2.5));
    float fwS = pow(max(dot(geometryNormal, normalize(directLight.direction + geometryViewDir)), 0.0), 2.0) * clamp(ndl * 3.0, 0.0, 1.0);
    reflectedLight.directSpecular += directLight.color * fwS * fwSpot * gLeafWaxFar * uGloss * 2.2 * (0.3 + 1.4 * fract(vTint * 9.7)) * mix(hue, vec3(1.0), 0.55);
  }
  #endif
  reflectedLight.directDiffuse += directLight.color * uFuzz * fwRim(geometryNormal, geometryViewDir) * clamp(ndl + 0.5, 0.0, 1.0) * (material.diffuseColor * 0.7 + 0.1);
}
#undef RE_Direct
#define RE_Direct RE_Direct_Leaf
`;

/** After `#include <color_fragment>`: the leaf's own hue and brightness, a paler underside. */
export const leafColour = /* glsl */ `
{
  vec3 shift = mix(vec3(0.85, 0.95, 1.08), vec3(1.15, 1.06, 0.72), vTint);
  diffuseColor.rgb *= mix(vec3(1.0), shift, uVariation);
  diffuseColor.rgb *= 1.0 + (fract(vTint * 7.31) - 0.5) * 0.6 * uVariation;
  // (a little richer and deeper than painted, the red and blue held back more than the green: in full light the
  // tone mapping would otherwise wash a sunlit leaf to pale lime)
  // (T-883: no longer richer than painted, 1.0 from 1.15: the ACES curve already saturates a lit green)
  diffuseColor.rgb = diffuseColor.rgb * vec3(0.7, 0.82, 0.72);
  // (grit: broad mottling and a fine speckle, each faded before it is fine enough to shimmer; and on some single
  // leaves a dry tan tip, its edge ragged)
  float fwM = fwNoise(vec3(gLeafQ * 2.5, vTint * 61.0)) - 0.5, fwSp = 0.0, fwSf = fwFade(gLeafPx * 34.0) * (1.0 - gLeafFar);
  if (fwSf > 0.0) fwSp = fwNoise(vec3(gLeafQ * 34.0, vTint * 37.0)) - 0.5;
  // (T-883: a far cluster card's own brightness step is halved: one step over a whole card marks out each card as a
  // patch; the light and dark within it now come from its painted leaves, leafMap)
  float fwV = (fract(vTint * 3.17) - 0.5) * (1.0 - 0.5 * gLeafFar * (1.0 - gLeafSingle));
  // (an impostor's atlas keeps a calmer spread and no mottling: a far card cannot show them, and its palette stays small)
  #ifdef FW_BAKE
  fwV = 0.0; fwM = 0.0;
  diffuseColor.rgb *= 0.95;
  #else
  diffuseColor.rgb *= (1.0 + fwV * vec3(0.5, 0.4, 0.15) + (fract(vTint * 13.1) - 0.5) * vec3(0.12, 0.0, -0.12)) * (0.82 + 0.25 * vTip);
  fwClump(diffuseColor.rgb);
  vec3 fwC0 = diffuseColor.rgb;
  fwDepth(diffuseColor.rgb);
  #ifdef FW_FROND
  {
    // (a frond is not a crown: less of the depth, and lifted back to the frond's own mean, which the darker
    // rachis line and the duller fronds below pull down)
    diffuseColor.rgb = mix(fwC0, diffuseColor.rgb, 0.4) * 1.14;
    float fwW = fwidth(gLeafUv.x), fwMid = 1.0 - smoothstep(0.012, 0.012 + 1.5 * fwW, abs(gLeafUv.x - 0.5));
    diffuseColor.rgb *= 1.0 - 0.4 * fwMid * min(1.0, 0.03 / max(fwW, 1e-4)) * gLeafSingle;
    diffuseColor.rgb *= mix(vec3(1.0), vec3(1.12, 1.08, 0.8), smoothstep(0.55, 1.0, vTip));
    float fwDull = smoothstep(0.35, 0.9, fract(vClump * 3.31)) * 0.5;
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1))) * vec3(1.08, 1.0, 0.8), fwDull) * (1.0 - 0.04 * fwDull);
  }
  #endif
  #endif
  // (autumn tints the whole leaf from its luminance below, which turns the mottle's hue shifts into red, orange and
  // green flecks: the grit is calmed as the leaf turns, to a plain, colourless one)
  // (a crown turns bough by bough, not leaf by leaf: how far and to what colour follows each scaffold branch's own
  // light and sap, whole limbs red beside orange or yellow ones; Lee and Gould, "Why Leaves Turn Red", American
  // Scientist, 2002. So the turn is hastened by the bough (vClump), un-turned green flecks gone by the peak, and the
  // hue picked mostly by the bough, a little by the leaf)
  float fwTurn = min(1.0, vSea.x * (2.0 + 1.5 * fract(vClump * 5.13))), fwHue = clamp(fract(vClump * 3.7) * 1.3 - 0.15 + (fract(vTint * 3.7) - 0.5) * 0.25, 0.0, 1.0);
  float fwCalm = 1.0 - 0.75 * fwTurn;
  diffuseColor.rgb *= 1.0 + (fwM * mix(vec3(0.45), vec3(0.6, 0.5, 0.25), fwCalm) * fwFade(gLeafPx * 2.5) + fwSp * 0.3 * fwSf) * fwCalm;
  float fwDry = gLeafSingle * step(0.8, fract(vTint * 5.3)) * smoothstep(0.82, 0.95, gLeafUv.y + 0.12 * fwM);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.38, 0.91, 0.41) * dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1)) * 1.15, fwDry * 0.85);
  // (the season, keeping the painted light and shade: autumn turns each leaf through gold toward its own depth of
  // the species' colour, then brown; spring's new leaves are a light yellow-green)
  // (a turning leaf loses its green first, so its blue goes before the gold comes: a half-turned leaf is olive, not
  // the blue-green the crown's cool depth tone would leave among the orange)
  diffuseColor.b *= 1.0 - 0.7 * smoothstep(0.0, 0.3, fwTurn);
  float fwL = dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1)) * 6.0;
  diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.55, 0.32, 0.015), uAutumn, sqrt(fwHue) * smoothstep(0.2, 1.0, fwTurn)) * fwL, fwTurn);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.13, 0.05, 0.015) * fwL, vSea.y);
  diffuseColor.rgb *= 1.0 + vSea.z * vec3(0.5, 0.25, -0.3);
  diffuseColor.rgb = mix(diffuseColor.rgb, uTip.rgb * fwL * 0.5, uTip.w * smoothstep(0.8, 1.0, vTip) * (1.0 - fwTurn));
  // (light through a leaf: mostly the leaf's own colour, brighter, a little toward the yellow-green transmission
  // colour; less of it on a far leaf, whose few pixels mix the lit and the shaded side)
  gLeafTrans = mix(diffuseColor.rgb * 1.45, uTransColour, 0.3) * uTrans * (1.0 - 0.5 * gLeafFar);
  float open = clamp((vOcc - 0.3) / 0.7, 0.0, 1.0);
  gLeafOpen = open * open;
  // (a set underside colour goes half way to its own brightness too, so a pale, felted underside, as an olive's
  // silvery scales, flashes pale when its leaf turns, not only greyer)
  if (!gl_FrontFacing && gStrand < 0.5) diffuseColor.rgb = uUnder.w > 0.0 ? mix(uUnder.rgb * dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1)) / max(dot(uUnder.rgb, vec3(0.3, 0.6, 0.1)), 1e-3), uUnder.rgb, 0.5) * 1.12 : mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1))), 0.3) * 1.12;
  // (a needle tuft whose normal points down, or seen from its back, is the shaded underside of a bough: light reaching
  // it has passed through the needles above, falling off as Beer-Lambert extinction through a canopy (Monsi and Saeki,
  // "On the Factor Light in Plant Communities", 1953). So from below a pine reads as dark needle mass, not as lit
  // painted cells face-on; broadleaf cards keep their translucency)
#ifndef FLAT_SHADED
  // (by the normal's world height, the face seen, and how steeply the eye looks up at the tuft: the world-space
  // direction to the eye is the view-space one turned back by the view matrix's transpose)
  if (gStrand > 0.5) diffuseColor.rgb *= (0.45 + 0.55 * smoothstep(-0.7, 0.1, (vec4(normalize(vNormal), 0.0) * viewMatrix).y)) * (gl_FrontFacing ? 1.0 : 0.72)
    * (1.0 - 0.45 * smoothstep(0.1, 0.7, -(vec4(normalize(vViewPosition), 0.0) * viewMatrix).y));
#endif
}
`;

/** After `#include <roughnessmap_fragment>`: sheen on top, matte below. */
export const leafRoughness = /* glsl */ `
{
  // (waxy leaves: the matte patches kept, though fewer of them, so the sheet of highlight is broken but still reads)
  float fwR = roughnessFactor + ((fwNoise(vec3(gLeafQ * 5.0, vTint * 23.0)) - 0.5) * 0.36 + (fract(vTint * 11.3) - 0.5) * 0.16) * max(1.15 - 2.0 * uGloss, 0.3);
  fwR += gLeafSingle * (0.14 * smoothstep(0.06, 0.3, abs(gLeafUv.x - 0.5)) - 0.08);
  // (far off, many leaves share a pixel and their highlights average into a broad, soft sheen: rougher with distance)
  // (above default gloss the roughening eases, and the share of the highlight it would smear away goes to the far
  // sheen in leafLight; default and matte leaves as before)
  // (uGloss is the highlight cap, not the recipe's gloss: 0.101 at the default gloss 0.45, 0.526 at 0.9. The ramp
  // runs over that range, rising fast at first so a leaf of middling gloss gets a good half of it; 0.121 keeps a gloss of 0.9 as it was tuned)
  #ifdef USE_MAP
  float fwFarR = smoothstep(0.04, 0.2, gLeafPx), fwWaxD = 0.121 * sqrt(clamp((uGloss - 0.101) / 0.425, 0.0, 1.0));
  fwR += 0.35 * fwFarR * (1.0 - 0.5 * fwWaxD);
  gLeafWaxFar = smoothstep(0.02, 0.1, gLeafPx) * fwWaxD;
  #endif
  roughnessFactor = clamp(gl_FrontFacing || gStrand > 0.5 ? fwR : fwR + 0.3, 0.2, 1.0);
}
`;

/** After `#include <normal_fragment_maps>`: how thin the blade is here, from the normal map's alpha. */
export const leafThickness = /* glsl */ `
  // (a near-field needle is a thin triangle standing for a round strand: it keeps its own normal, out from its twig and
  // up, from whichever side it is seen, rather than the face's flipped one, so a brush is lit as one bundle of
  // strands, light above and dark in its core, not as a speckle of lit fronts and dark backs)
#ifndef FLAT_SHADED
  if (gStrand > 0.5) normal = normalize(vNormal);
#endif
#ifdef USE_NORMALMAP
  // (thickness scales the light through: veins and needles let little by)
  float fwThick = texture2D(normalMap, vNormalMapUv).a;
  gLeafThin = (1.0 - fwThick) * (1.0 - 0.5 * fwThick);
  // (grit in the relief: fine bumps finer than the atlas holds, faded out well before they would shimmer)
  // (on a waxy leaf the cuticle smooths that grit away, and the blade instead undulates gently, so its highlight is a
  // medium-sized sheet bent by the leaf's own swells and broken by its veins, not a scatter of glints)
  vec2 fwG = vec2(0.0);
  float fwGf = fwFade(gLeafPx * 50.0), fwWax = smoothstep(0.12, 0.4, uGloss);
  if (fwGf > 0.0) {
    vec3 fwQ = vec3(gLeafQ * 50.0, vTint * 53.0);
    fwG = vec2(fwNoise(fwQ + vec3(0.5, 0.0, 0.0)) - fwNoise(fwQ - vec3(0.5, 0.0, 0.0)), fwNoise(fwQ + vec3(0.0, 0.5, 0.0)) - fwNoise(fwQ - vec3(0.0, 0.5, 0.0))) * fwGf * 0.45 * (1.0 - 0.8 * fwWax);
  }
  if (fwWax > 0.0) {
    vec3 fwU = vec3(gLeafQ * 3.5, vTint * 29.0);
    fwG += vec2(fwNoise(fwU + vec3(0.3, 0.0, 0.0)) - fwNoise(fwU - vec3(0.3, 0.0, 0.0)), fwNoise(fwU + vec3(0.0, 0.3, 0.0)) - fwNoise(fwU - vec3(0.0, 0.3, 0.0))) * fwWax * fwFade(gLeafPx * 3.5) * 0.9;
  }
  normal = fwTilt(normal, vNormalMapUv, fwG);
  // (needles are thick and matte: almost no light comes through a tuft)
  gLeafThin *= 1.0 - 0.85 * gStrand;
#else
  gLeafThin = 0.7;
#endif
`;

/** Before \`#include <aomap_fragment>\`, leaves, blades and petals: the room's reflection takes on a little of the leaf's
 * hue and fades on rough leaves (a grey sheen over a dull leaf reads as wet plastic). */
export const leafSheen = /* glsl */ `
reflectedLight.indirectSpecular *= mix(vec3(1.0), diffuseColor.rgb / max(max(diffuseColor.r, diffuseColor.g), 1e-3), 0.5) * clamp(1.45 - 1.3 * material.roughness, 0.15, 1.0);
`;

/** Before `#include <aomap_fragment>`: the crown's interior is darker (occlusion 1 open .. 0 deep inside). */
export const occlusionFragment = /* glsl */ `
{
  float occ = clamp(vOcc, 0.0, 1.0);
  float ambient = mix(0.15, 1.0, occ * occ);
  reflectedLight.indirectDiffuse *= ambient;
  reflectedLight.indirectSpecular *= ambient;
  reflectedLight.directDiffuse *= mix(0.45, 1.0, occ);
  reflectedLight.directSpecular *= mix(0.2, 1.0, occ);
}
`;

/** Leaf cards' version of occlusionFragment, before \`#include <aomap_fragment>\`: the crown's interior is darker and
 * cooler (lit by sky light that has come through the leaves above, which takes out red more than blue) but stays
 * readable now that the stage has fill light: indirect light falls to about 0.45 at the deepest leaves (from 0.23)
 * and direct light to 0.72 (from 0.55), so the depth still shows without the black holes between clusters. The
 * depth's tone itself (cooler, greyer) is in fwDepth. */
export const leafOcclusionFragment = /* glsl */ `
{
  float occ = clamp(vOcc, 0.0, 1.0), occ2 = pow(occ, 1.5);
  // (T-883: the deepest leaves keep about half the sky light (from 0.36..0.5) and 0.7 of the direct, so the shaded
  // side reads as darker leaf mass, not black holes; fwDepth's cooler, greyer tone still marks the depth)
  vec3 ambient = mix(vec3(0.5, 0.55, 0.62), vec3(1.0), occ2);
  reflectedLight.indirectDiffuse *= ambient;
  reflectedLight.indirectSpecular *= ambient;
  reflectedLight.directDiffuse *= mix(0.7, 1.0, occ);
  reflectedLight.directSpecular *= mix(0.25, 1.0, occ);
}
`;

/** Bark: vertex declarations and body (occlusion only). */
export const barkVertexPars = /* glsl */ `
attribute float occlusion;
varying float vOcc;
`;
export const barkVertex = /* glsl */ `
vOcc = occlusion;
`;
export const barkFragmentPars = /* glsl */ `
varying float vOcc;
`;
