// Grass blades and petals, as GLSL text spliced into three.js's MeshStandardMaterial by ../materials.ts, on top of
// the leaf shading in ./leaf.ts (its translucency term, Habel et al. 2007, much simplified, and its occlusion).
// Written for this project; no code copied.
//
// Blades: no texture. Colour runs from a darker, browner root to a lighter tip (uv.y), with a faint paler midrib
// (uv.x); each blade shifts hue and brightness by its `tint` (recipe surface.leafVariation) and dry blades (tint
// above 0.85) turn to straw. Light: the leaf's wrapped diffuse and transmission (thin blades glow backlit), and a
// soft sheen along the blade after Kajiya and Kay, "Rendering Fur with Three Dimensional Textures", SIGGRAPH 1989:
// a highlight that depends on the angle between the half vector and the blade's direction, not its normal, so it
// runs along the blade as on a glossy strand. Both carry fine lengthwise fibres (colour and relief, glsl/grit.ts).
//
// Wind on a blade: each blade bends from its root, its offset growing with the square of the place along it, and
// is lowered to keep its length (a bend, not a shear). Tufts sway about the main lean on their own phase (wind.z),
// tips flick across the wind (wind.w), and the pointer's brush (fwBrush, ./wind.ts) leans blades away from it.

/** The displacement for blades (in place of the layered wind): after `#include <begin_vertex>`. */
export const grassVertex = /* glsl */ `
{
  float gwLoose = 1.0 / (0.35 + uStiffness);
  float gwPhase = (wind.z + fwPhase()) * 6.2832;
  vec2 gwDir = fwLocal(uWindDir);
  // the tuft sways about the main lean, on its own phase and at about the plant's own frequency
  float gwSway = sin(uTime * (1.7 + 1.3 * uStiffness) + gwPhase) * 0.65 + sin(uTime * 3.1 + gwPhase * 2.3) * 0.35;
  vec2 gwLean = fwLocal(uBend) * 6.0 + gwDir * (gwSway * uWind * uSway * gwLoose * 0.22) + fwLocal(uPush) * 1.5;
  gwLean += fwBrushAt(position).xy * uBrushLean;
  // tips flick across the wind on quicker waves, phased by where the blade stands
  vec4 gwW = fwSmoothTri(uTime * vec4(4.1, 2.6, 0.0, 0.0)
    + vec4(dot(position.xz, vec2(23.0, 37.0)) + gwPhase, dot(position.xz, vec2(-19.0, 29.0)), 0.0, 0.0));
  gwLean += vec2(-gwDir.y, gwDir.x) * ((gwW.x + 0.6 * gwW.y) * wind.w * uWind * uFlutter * 0.12);
  // (at most about 45 degrees over, so the length can be kept)
  float gwM = length(gwLean);
  if (gwM > 0.95) gwLean *= 0.95 / gwM;
  float gwY = max(transformed.y, 0.0);
  vec2 gwOff = gwLean * gwY * wind.x;
  transformed.xz += gwOff;
  transformed.y = sqrt(max(gwY * gwY - dot(gwOff, gwOff), 0.0));
}
`;

/** Vertex declarations for blades and petals, after `#include <common>`. */
export const bladeVertexPars = /* glsl */ `
attribute float occlusion;
attribute float tint;
varying float vOcc;
varying float vTint;
varying vec2 vBladeUv;
varying float vClump;
varying vec3 vFwPos;
varying float vFwUp;
varying float vHead;
`;
/** After `#include <begin_vertex>` (before the wind moves the vertex). Tint in 0.8..0.85 marks a seed head's spikelet. */
export const bladeVertex = /* glsl */ `
vOcc = occlusion;
vHead = step(0.799, tint) * step(tint, 0.855);
vTint = tint;
vBladeUv = uv;
vClump = wind.z;
vFwPos = position;
vFwUp = normal.y;
`;

/** Fragment declarations for blades and petals, after leafFragmentPars. */
export const bladeFragmentPars = /* glsl */ `
varying vec2 vBladeUv;
varying float vHead;
uniform vec3 uStraw;   // a dry blade's colour (linear)
uniform vec3 uHead;    // a seed head's colour: its own (uHeadOwn 1) or the straw's
uniform float uHeadOwn;
uniform vec3 uSheen;   // the sheen's colour along a blade
uniform vec3 uCentre;  // a flower's centre colour (linear)
uniform float uFibres; // lengthwise veins or fibres across a blade or petal
float gFib = 0.0, gFibFade = 0.0, gFibAmp = 0.3, gFibWave = 0.35;
`;

// (shared by blades and petals, first in their colour: where on the blade for the grit (glsl/grit.ts), and the
// lengthwise fibres, a little wandering, faded as they near a pixel apart)
const thinStart = /* glsl */ `
  gLeafUv = vBladeUv;
  gLeafQ = vBladeUv * vec2(1.0, 5.0);
  gFib = (uFibres * vBladeUv.x + 1.4 * fwNoise(vec3(vBladeUv * vec2(uFibres * 0.4, 6.0), vTint * 40.0))) * 6.2832;
  gFibFade = fwFade(fwidth(vBladeUv.x) * uFibres);
  diffuseColor.rgb *= (1.0 + 0.12 * sin(gFib) * gFibFade) * (0.94 + 0.3 * (fwNoise(vec3(gLeafQ * 3.0, vTint * 9.0)) - 0.5)) * (1.0 + (fract(vTint * 5.71) - 0.5) * 0.3);
`;

/** After \`#include <normal_fragment_maps>\`: the fibres as relief, a tilt of the normal across the blade. */
export const thinGrit = /* glsl */ `
normal = fwTilt(normal, vBladeUv, vec2(cos(gFib) * gFibAmp * gFibFade + gFibWave * sin(vBladeUv.x * uFibres * 1.2 + vTint * 20.0), 0.0));
`;

/** After `#include <color_fragment>`: a blade's colour. */
export const grassColour = /* glsl */ `
{${thinStart}
  float v = vBladeUv.y;
  vec3 base = diffuseColor.rgb;
  // per blade, as per leaf: toward blue-green or yellow-green, lighter or darker
  float g = clamp(vTint / 0.8, 0.0, 1.0);
  base *= mix(vec3(1.0), mix(vec3(0.86, 0.97, 1.1), vec3(1.12, 1.04, 0.7), g), uVariation);
  base *= 1.0 + (fract(vTint * 7.31) - 0.5) * 0.7 * uVariation;
  // dry blades: straw, each a little different
  float dry = smoothstep(0.83, 0.87, vTint);
  base = mix(base, uStraw * (0.85 + 0.55 * fract(vTint * 13.7)), dry);
  // (per blade, a wide spread in value alone, darker more often than lighter: a tuft reads as many blades, not one green)
  base *= (0.42 + 1.05 * pow(fract(vTint * 3.91), 0.9)) * mix(vec3(0.92, 1.0, 1.1), vec3(1.12, 1.04, 0.8), fract(vTint * 5.37) * (1.0 - dry));
  // the root darker, bluer and greyer (in the tuft's own shade, lit by the sky), the upper third lighter and yellower
  // (the sun through the thin, older end): the dark lower part gives a patch its depth
  vec3 root = mix(vec3(dot(base, vec3(0.3, 0.6, 0.1))), base, 0.55) * mix(vec3(0.15, 0.21, 0.3), vec3(0.4, 0.38, 0.34), dry);
  // (the shade runs well up the blade, as a tuft's own shadow does, so the gradient reads even where the dense lower
  // part is hidden; the light, yellow upper third stronger)
  vec3 tip = base * mix(vec3(1.85, 1.6, 0.5), vec3(1.15, 1.08, 0.92), dry);
  vec3 c = mix(root, base, smoothstep(0.1, 1.0, v));
  c = mix(c, tip, smoothstep(0.5, 0.97, v));
  // (on about one blade in four the tip has died back to straw, its edge ragged along the blade)
  c = mix(c, uStraw * (0.95 + 0.4 * fract(vTint * 19.1)), step(0.74, fract(vTint * 6.13)) * (1.0 - dry) * smoothstep(0.84, 0.9, v + 0.05 * sin(vBladeUv.x * 9.0 + vTint * 40.0)));
  // (a seed head: paler, toward straw, its spikelets each a little different)
  // (a head with a colour of its own takes it whole, none of the leaf's)
  c = mix(c, mix(base, uHead, 0.6 + 0.4 * uHeadOwn) * (1.2 + 0.3 * fract(vTint * 17.3)), vHead);
  // (a grain of an ear or a hair of a plume, marked by u 2..3 (core grass.ts otherHead): the straw itself, dark in
  // the head's core and light toward the tip, so an ear shows its rows of grain and a plume a soft, shaded volume)
  float soft = vHead * step(1.5, vBladeUv.x);
  c = mix(c, uHead * (0.8 + 0.3 * fract(vTint * 17.3)) * mix(0.38, 1.05, smoothstep(0.0, 0.9, v)), soft);
  // a faint paler midrib
  c *= 1.0 + 0.14 * (1.0 - smoothstep(0.0, 0.16, abs(vBladeUv.x - 0.5))) * (1.0 - 0.6 * v) * (1.0 - soft);
  // (tuft to tuft, a little lighter or darker, yellower or bluer: grass in a patch varies by clump, not only by blade)
  fwClump(c);
  diffuseColor.rgb = c;
  gLeafTrans = mix(c * 1.8, uTransColour, 0.25) * uTrans * mix(1.0, 0.6, dry);
  gLeafTrans *= 1.0 + 0.6 * soft;
  gLeafOpen = smoothstep(0.15, 0.9, vOcc);
  gLeafThin = 0.85;
}
`;

/** The direct light for blades: the leaf's, plus the sheen. After leafLight. */
export const grassLight = /* glsl */ `
void RE_Direct_Grass(const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight) {
  RE_Direct_Leaf(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
  // the blade's direction: up, laid into the blade's plane (a blade's width lies level, so this runs along it)
  vec3 up = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
  vec3 along = normalize(up - geometryNormal * dot(up, geometryNormal) + vec3(0.0, 1e-4, 0.0));
  vec3 h = normalize(directLight.direction + geometryViewDir);
  float th = dot(along, h);
  float strand = pow(max(0.0, 1.0 - th * th), 24.0);
  strand *= smoothstep(-0.1, 0.35, dot(geometryNormal, directLight.direction));
  reflectedLight.directSpecular += directLight.color * uSheen * strand * 0.04;
}
#undef RE_Direct
#define RE_Direct RE_Direct_Grass
`;

/** After `#include <color_fragment>`: petals (tint 0) and a flower's centre (tint 1). */
export const petalColour = /* glsl */ `
{${thinStart}
  float v = vBladeUv.y;
  vec3 petal = diffuseColor.rgb;
  // a mixed clump's other colours (tint 0.1 and 0.2, core's flower.ts): red and blue swapped, or paled
  if (vTint > 0.05 && vTint < 0.3) petal = vTint < 0.15 ? petal.bgr : mix(petal, vec3(1.0), 0.7);
  // a petal: a touch deeper and toward the centre's hue at its base, lightest toward its tip
  vec3 hue = uCentre / max(max(uCentre.r, uCentre.g), max(uCentre.b, 1e-3));
  // (white capped well short of 1: in full sun a whiter one tone-maps flat, its shading gone)
  petal = min(petal, vec3(0.56)) * vec3(0.97, 0.96, 0.92);
  // (warm cream at the foot, toward the centre's hue a little, clearing to the petal's own colour by mid-length)
  petal = mix(petal * mix(vec3(1.0, 0.88, 0.62), hue, 0.25) * 0.8, petal, smoothstep(0.0, 0.55, v));
  petal *= mix(1.0, 1.06, smoothstep(0.5, 1.0, v));
  // a shade down the channel of the midrib and toward the margins, as the petal's own curve gives
  float pa = abs(vBladeUv.x - 0.5) * 2.0;
  petal *= 1.0 - 0.1 * (1.0 - smoothstep(0.0, 0.25, pa)) - 0.12 * smoothstep(0.7, 1.0, pa);
  // three soft lengthwise grooves (the midrib's channel and one each side, between a ray's four veins), as a shading
  // line in the colour and a tilt of the normal across them (thinGrit), in place of the blade's fine wandering ripple;
  // they fade at the foot and in the tip's lobes, and as they near a pixel apart
  float gv = smoothstep(0.03, 0.2, v) * (1.0 - smoothstep(0.85, 0.97, v));
  gFib = (vBladeUv.x - 0.5) * 18.85 + 1.5708;
  gFibFade = fwFade(fwidth(vBladeUv.x) * 3.0) * gv;
  gFibAmp = 0.6; gFibWave = 0.0;
  petal *= 1.0 - 0.14 * pow(0.5 + 0.5 * sin(gFib), 3.0) * gFibFade;
  // the centre: florets darker and deeper in the middle
  vec3 centre = uCentre * mix(0.55, 1.0, smoothstep(0.0, 0.9, v)) * (0.85 + 0.15 * vOcc);
  float t = smoothstep(0.3, 0.7, vTint);
  vec3 c = mix(petal, centre, t);
  // wilting (occlusion lowered by core below 0.5): browned
  c *= mix(vec3(0.42, 0.27, 0.13), vec3(1.0), smoothstep(0.1, 0.5, vOcc));
  diffuseColor.rgb = c;
  gLeafTrans = c * 1.1 * uTrans;
  gLeafOpen = smoothstep(0.2, 0.9, vOcc);
  gLeafThin = mix(0.6 + 0.4 * smoothstep(0.5, 1.0, v), 0.15, t);
}
`;
