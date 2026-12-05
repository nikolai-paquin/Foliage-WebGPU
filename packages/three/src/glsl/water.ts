// The water layer's shader pieces (../water.ts), spliced into a MeshStandardMaterial so three.js lights it as any
// other surface (the key light, the rim, and above all the pointer's spotlight glint on its ripples), and shadowed.
//
// The surface's slope is summed from a few directional waves, each moving at the deep-water dispersion relation
// omega = sqrt(g k) (Tessendorf, "Simulating Ocean Water", SIGGRAPH course notes, 2001), their amplitudes breathing in
// slow gust patches; plus up to WATER_RINGS rings dropped by the pointer, each a damped wave packet spreading at a
// fixed speed, evaluated analytically (its slope, d/dr of A e^(-t/tau) e^(-u^2/w^2) cos(k u), u = r - c t). The
// colour is refraction-free: the pond's bed colour at the shore turning to `murk`'s dark green-brown with depth, a wet
// dark edge and a faint line of light at the very edge. A planar reflection of the plants (a mirror camera's picture,
// projected) is added by Schlick's Fresnel term (Schlick, "An Inexpensive BRDF Model for Physically-based
// Rendering", 1994). Outside the shore the same mesh is the wet mud of the bank, fading out over the soil.
//
// A clear pool (`murk` under 0.45, T-989) is see-through instead: its soil dips to a bed under the water
// (Water.bed) and the surface lets through the share T = exp(-sigma d / cos t) of the light from it, Beer-Lambert
// absorption along the refracted path through a column d deep (Beer-Lambert law; the refracted angle by Snell's law,
// n = 1.33; as in Premoze and Ashikhmin, "Rendering Natural Waters", Computer Graphics Forum 20(4), 2001), sigma
// rising with `murk`. The rest is the water's own colour, a faint green-blue (T-994: so a shallow pool reads as water
// from above, deeper as it deepens), with a thin pale line where the water meets the sand (the meniscus's glint), and a
// soft sheen on the ripple faces turned one way, which moves as they do; Schlick's Fresnel share is reflection on top.
// T-1003: the light's highlight and the sheen on a clear pool are broken into patches by a mask of warped sines in the
// surface's own position (they lay along the regular wave crests as even diagonal stripes), and the absorption and
// tint were set for a clear 12 cm pool: the bed plain, a little green-blue toward the middle.
// Murkier water takes none of this and draws as before.

/** How many pointer rings the shader keeps. */
export const WATER_RINGS = 8;
/** How many stem contacts (dark rings where reeds and lilies meet the water). */
export const WATER_CONTACTS = 24;

export const waterVertexPars = /* glsl */ `
uniform mat4 uTexMatrix;
varying vec2 vLocal;
varying vec2 vShore;
varying vec4 vReflUv;
`;

export const waterVertex = /* glsl */ `
vLocal = position.xz;
vShore = uv;
vReflUv = uTexMatrix * (modelMatrix * vec4(transformed, 1.0));
`;

export const waterFragmentPars = /* glsl */ `
#define FW_RINGS ${WATER_RINGS}
#define FW_CONTACTS ${WATER_CONTACTS}
uniform float uTime, uWind, uRipple, uMurk, uReflOn, uRingNow, uLevelM;
uniform vec3 uDeep, uShallow, uMud, uSky;
uniform sampler2D uRefl;
uniform mat3 uRot;
uniform vec4 uRings[FW_RINGS];
uniform vec4 uContacts[FW_CONTACTS];
varying vec2 vLocal;
varying vec2 vShore;
varying vec4 vReflUv;
vec2 gSlope;
float gWater, gContact, gClear;
// The pointer's rings' slope at p (none: exactly zero).
vec2 ringSlope(vec2 p) {
  vec2 s = vec2(0.0);
  for (int i = 0; i < FW_RINGS; i++) {
    vec4 r = uRings[i];
    float t = uRingNow - r.z;
    if (r.w == 0.0 || t < 0.0 || t > 3.2) continue;
    vec2 d = p - r.xy;
    float dist = length(d) + 1e-4;
    float u = dist - 0.45 * t, wd = 0.07 + 0.12 * t, k = 6.2831853 / 0.17;
    float env = exp(-u * u / (wd * wd)) * exp(-1.25 * t) * r.w / (1.0 + 2.5 * dist) * smoothstep(3.2, 2.4, t);
    float dh = env * (-k * sin(k * u) - 2.0 * u / (wd * wd) * cos(k * u));
    s += d / dist * dh * 0.006;
  }
  return s;
}
// The surface's slope (dh/dx, dh/dz) at p, metres in the scene's frame.
vec2 waterSlope(vec2 p) {
  vec2 s = vec2(0.0);
  float gust = 0.55 + 0.45 * sin(p.x * 0.45 + uTime * 0.31) * sin(p.y * 0.61 - uTime * 0.23 + 1.7);
  float amp = uRipple * (0.012 + 0.055 * uWind) * gust;
  for (int i = 0; i < 6; i++) {
    float fi = float(i);
    float a = 0.7 + sin(fi * 2.39996) * 0.9;
    vec2 d = vec2(cos(a), sin(a));
    float k = 6.2831853 / (1.3 * pow(0.6, fi));
    float w = sqrt(9.81 * k);
    s += d * amp * (1.0 - 0.09 * fi) * cos(k * dot(d, p) - w * uTime * 0.5 + fi * 1.93);
  }
  // (a fine chop a few centimetres long that never quite stills, so a light's highlight breaks into glints)
  float fine = uRipple * (0.012 + 0.03 * uWind) * (0.6 + 0.4 * gust);
  s += vec2(0.8, 0.6) * fine * cos(dot(vec2(0.8, 0.6), p) * 120.0 - uTime * 2.7) + vec2(-0.5, 0.87) * fine * cos(dot(vec2(-0.5, 0.87), p) * 157.0 - uTime * 3.4 + 1.3);
  return s + ringSlope(p);
}
// T-1017: a clear pool's surface, not waterSlope's six waves (all within 0.9 rad of one heading, so their crests and
// the highlight on them laid regular diagonal stripes across a pool seen from above): value noise (Perlin, "An Image
// Synthesizer", SIGGRAPH 1985) and its gradient, its domain warped by more of it (Musgrave's warped fBm, in Ebert et
// al., "Texturing and Modeling: A Procedural Approach", 1994), and four waves from four headings round the circle at
// wavelengths in no simple ratio, moving at the same dispersion relation.
float wN(vec2 p) {
  vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
  vec4 h = fract(sin(vec4(dot(i, vec2(127.1, 311.7)), dot(i + vec2(1.0, 0.0), vec2(127.1, 311.7)), dot(i + vec2(0.0, 1.0), vec2(127.1, 311.7)), dot(i + 1.0, vec2(127.1, 311.7)))) * 43758.5453);
  return mix(mix(h.x, h.y, u.x), mix(h.z, h.w, u.x), u.y);
}
vec2 clearSlope(vec2 p) {
  float gust = 0.55 + 0.45 * sin(p.x * 0.45 + uTime * 0.31) * sin(p.y * 0.61 - uTime * 0.23 + 1.7);
  float amp = uRipple * (0.012 + 0.055 * uWind) * gust;
  vec2 w = p + 0.35 * vec2(wN(p * 2.1 + uTime * 0.05), wN(p * 2.1 + 9.3 - uTime * 0.04)), s = vec2(0.0);
  for (int i = 0; i < 4; i++) {
    float fi = float(i), a = 0.4 + fi * 1.83 + 0.3 * sin(fi * 5.1), k = 6.2831853 / (0.83 * pow(0.71, fi) + 0.06 * fi * fi);
    vec2 d = vec2(cos(a), sin(a));
    s += d * amp * (1.0 - 0.15 * fi) * cos(k * dot(d, w) - sqrt(9.81 * k) * uTime * 0.5 + fi * 2.3);
  }
  float e = 0.02, n0 = wN(w * 9.0 + uTime * 0.2);
  s += amp * 0.6 * vec2(wN((w + vec2(e, 0.0)) * 9.0 + uTime * 0.2) - n0, wN((w + vec2(0.0, e)) * 9.0 + uTime * 0.2) - n0) / (e * 9.0) * 0.16;
  float fine = uRipple * (0.012 + 0.03 * uWind) * (0.6 + 0.4 * gust);
  s += vec2(0.8, 0.6) * fine * cos(dot(vec2(0.8, 0.6), w) * 120.0 - uTime * 2.7) + vec2(-0.5, 0.87) * fine * cos(dot(vec2(-0.5, 0.87), w) * 157.0 - uTime * 3.4 + 1.3);
  return s + ringSlope(p);
}
`;

/** After `#include <color_fragment>`: the water's (or the mud's) colour and alpha. */
export const waterColour = /* glsl */ `
{
  float s = vShore.x, m = vShore.y;
  gWater = 1.0 - smoothstep(0.995, 1.0, s);
  gSlope = waterSlope(vLocal) * gWater;
  gContact = 0.0;
  for (int i = 0; i < FW_CONTACTS; i++) {
    vec4 c = uContacts[i];
    if (c.z == 0.0) continue;
    vec2 d = vLocal - c.xy;
    gContact += c.w * exp(-dot(d, d) / (c.z * c.z));
  }
  gContact = min(gContact, 0.85) * gWater;
  // (clear at the shore, the bed showing; murky and dark in the middle)
  float deep = smoothstep(0.0, 1.0, min(1.0, -m * (0.6 + 2.4 * uMurk)));
  vec3 col = mix(uShallow, uDeep, deep);
  // (a wet dark edge under the bank, a faint line of light right at it)
  col *= mix(0.55, 1.0, smoothstep(0.0, 0.22, -m));
  col += vec3(0.5, 0.48, 0.42) * 0.05 * smoothstep(0.05, 0.0, abs(m + 0.025));
  col *= 1.0 - gContact * 0.7;
  // (the bank: wet mud, darker toward the water, fading out over the soil)
  vec3 mud = uMud * mix(0.55, 1.0, smoothstep(0.0, 0.45, m));
  diffuseColor.rgb = mix(mud, col, gWater);
  diffuseColor.a *= mix(1.0 - smoothstep(0.25, 0.6, m), 1.0, gWater);
  // (a clear pool: the column over the bed, as deep as Water.bed lays it, lets through T of the bed's light)
  gClear = smoothstep(0.45, 0.3, uMurk);
  if (gClear > 0.0) {
    gSlope = mix(gSlope, clearSlope(vLocal) * gWater, gClear);
    float d = max(0.0, uLevelM - 0.004 - (uLevelM - 0.124) * smoothstep(1.0, 0.75, s));
    float c = abs(dot(normalize(vViewPosition), normalize((viewMatrix * vec4(uRot[1], 0.0)).xyz)));
    float t = gClear * exp(-(0.8 + 4.0 * uMurk) * d / sqrt(1.0 - (1.0 - c * c) / 1.77)), r = gClear * smoothstep(0.012, 0.0, abs(m + 0.006));
    diffuseColor.rgb = mix(mud, mix(vec3(0.0, 0.08, 0.09), vec3(0.42, 0.42, 0.38), r) * (1.0 - gContact * 0.7), gWater);
    diffuseColor.a = mix(diffuseColor.a, max(1.0 - t, 0.7 * r), gWater);
  }
}
`;

/** After `#include <roughnessmap_fragment>`. */
export const waterRoughness = /* glsl */ `
roughnessFactor = mix(mix(0.42, 0.75, smoothstep(0.0, 0.5, vShore.y)), 0.035, gWater);
`;

/** After `#include <normal_fragment_maps>`: the waves' slope as the shading normal. */
export const waterNormal = /* glsl */ `
normal = normalize((viewMatrix * vec4(uRot * normalize(vec3(-gSlope.x, 1.0, -gSlope.y)), 0.0)).xyz);
`;

/** Before `#include <opaque_fragment>`: the reflection, by Fresnel. */
export const waterReflection = /* glsl */ `
{
  float c = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
  float fres = 0.04 + 0.96 * pow(1.0 - c, 5.0);
  vec4 rc = uReflOn > 0.5 ? texture2D(uRefl, vReflUv.xy / vReflUv.w + gSlope * 0.06) : vec4(0.0);
  vec3 refl = mix(uSky, rc.rgb, rc.a);
  // (stronger than Fresnel alone: under the stage's dark sky the lit plants are what the eye finds in the water)
  outgoingLight = mix(outgoingLight, outgoingLight * 0.7 + refl, min(1.0, fres * 5.0) * gWater * (1.0 - gContact * 0.6));
  // (a clear pool: where the water lets the bed through, only Fresnel's share of reflection and the highlight lie on
  // it; the blend draws a P / A over what is under, P the light the surface sends, A its cover)
  if (gClear > 0.0) {
    // T-1017: water's own Fresnel share (F0 0.02 for n = 1.33: 6 % at 60 degrees from the normal, 21 % at 75), not the
    // murky water's fivefold one, over the water's own light (lit: the murky mix
    // above undone, so the murky text is not touched); the sky it mirrors paler toward the
    // horizon than overhead; the glint's patches a warped noise, not a lattice of sines; and only the lights' own
    // highlight on the open water, not three.js's environment reflection too (a second, grey, Fresnel-weighted sky over
    // all of it: the veil seen at 15 to 30 degrees)
    float k = min(1.0, fres * 5.0) * gWater * (1.0 - gContact * 0.6);
    vec3 lit = (outgoingLight - k * refl) / (1.0 - 0.3 * k);
    vec2 q = vLocal + 0.25 * vec2(wN(vLocal * 3.0 + uTime * 0.07), wN(vLocal * 3.0 + 5.1));
    float a = diffuseColor.a, fw = 0.02 + 0.98 * pow(1.0 - c, 5.0), w = fw * gWater, A = a + (1.0 - a) * w, g = smoothstep(0.45, 0.8, 0.65 * wN(q * 7.0) + 0.35 * wN(q * 17.0 + 3.7));
    vec3 sky = mix(uSky * vec3(0.82, 0.88, 1.0), mix(uSky, vec3(dot(uSky, vec3(0.3, 0.6, 0.1))), 0.35) * 1.15, pow(1.0 - c, 3.0));
    refl = mix(sky, rc.rgb, rc.a);
    outgoingLight = (a * lit + (1.0 - a) * (w * refl + reflectedLight.directSpecular * (0.2 + 1.3 * g)) + 0.025 * g * gWater * smoothstep(0.3, 1.2, dot(gSlope, vec2(0.6, 0.8)) / (0.04 * uRipple + 1e-4))) / max(A, 1e-3);
    diffuseColor.a = A;
  }
}
`;
