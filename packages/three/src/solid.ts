// The solid material: stone, bare wood and mushrooms (the rock, log and fungus kinds). One program for all of them:
// the mesh's tint says what each surface is (core's rock.ts, log.ts and fungus.ts: 1 stone, 0 end grain, 0.2 bare wood,
// 0.3 a hollow, 0.4 moss, 0.6 cap, 0.7 stem, 0.8 gills, 0.9 a bracket's bands, 1.1 a raised scale or wart), and the pattern is worked out per pixel
// from the object's own position, so nothing needs UVs and nothing has seams. Stone may wear a scanned stone pack
// (assets/rock/<name>/, the ground packs' format), read by triplanar projection (three planar reads blended by the
// normal; Geiss, "Generating Complex Procedural Terrains Using the GPU", GPU Gems 3, 2007). Relief is a height turned
// into a normal by its screen-space gradient (Mikkelsen, "Bump Mapping Unparametrized Surfaces on the GPU", 2010).
import * as THREE from 'three';
import type { Recipe } from '@foliage/core';
import { linearRgb, type BarkTextures } from './bark';
import { occlusionFragment } from './glsl/leaf';
import { mossPars, mossUniforms } from './glsl/moss';
import { gritPars } from './glsl/grit';
import { addSnow, snowUniforms } from './glsl/snow';
import { gpuHooks } from './gpu-hooks';

/** The stone packs: the metres one tile covers and the scan's mean albedo (linear), for tinting it toward surface.rock. */
export const ROCK_PACK: Record<string, { metres: number; mean: [number, number, number] }> = {
  granite: { metres: 1.2, mean: [0.395, 0.338, 0.27] },
  slate: { metres: 1.5, mean: [0.23, 0.145, 0.083] },
  mossy: { metres: 1.4, mean: [0.163, 0.158, 0.102] },
};

// The shader text: value noise on the integer lattice, smoothly interpolated (Perlin, "An Image Synthesizer", 1985), and
// its fractal sum; then per code: stone (the scan's triplanar reads, or procedural tones; strata bands; lichen crusts
// on upper faces; moss by upness and noise), end grain, bare wood along its grain (u round, v metres along; 0.1 a
// break's torn splinters, paler and streakier, pale at their tips and dark in the recesses by the mesh's occlusion;
// a rotted break (uRot) instead weathered silver-grey to tan, with patches of brown rot, dark red-brown and broken
// into cubes by cracks (the cubical checking of brown-rot decay, Schwarze, "Fungal Strategies of Wood Decay in Trees",
// 2000; the cracks as the faces of a warped 3D lattice cut by the surface), ridged fibres along the grain, punky pits;
// knots as dark lenses with the fibres bent round them; peeled sapwood greyed, stained by the bark's edge, with
// flame or cathedral figure: the growth rings cut by the curved surface at a slight slant, drawn as level sets of a
// smooth field stretched along the grain, after Peachey 1985 and Hoadley 2000) or a hollow's rotted inside (lifted
// a little from black, streaked along the grain, crumbly, darker low down, pale patches of dry rot), the moss shell (cut into patches, thickest on top), a cap
// (darker at its centre, mottled, its crown toward uCrownC by uCrown, pale spots or warts by uSpots, aged toward uAged
// from the rim in by uAgeing and the body's age, carried in its tint), a stem (fibres, a raised net as a bolete's, or a
// parasol's snakeskin bands, by uStemS), gills, ridges or pores underneath (uHym), a scale, a bracket's top (crusty
// concentric growth zones to a pale growing rim, dark at its host, after Fomes fomentarius in Phillips, "Mushrooms", 1981); under a cap (fwUnder) the direct light is much reduced, as the packed gills
// shade each other and the rim shades them all, so a low light does not pick out single gills there; a gill blade
// keeps its own (downward-leaning) normal on both faces, so its back face does not turn up to the sky and glow. Last, moss on stone and wood's upper faces, and everything damp near the ground.
//
// End grain, after the wood anatomy in Hoadley, "Understanding Wood: A Craftsman's Guide to Wood Technology", 2000:
// the rings are level sets of a growth coordinate y (years from the pith) over the face's polar uv, as in Peachey's
// solid wood ("Solid Texturing of Complex Surfaces", SIGGRAPH 1985) perturbed by noise: the pith seeded off centre,
// years wider near the pith and narrower outward, with wide and narrow years by 1D noise. Each year is pale earlywood
// rising to a thin dark latewood line with a sharp outer edge (fwRing). As the rings shrink toward a pixel they are
// not faded to flat but band-limited by level (Norton, Rockwood and Skolmoski, "Clamping", SIGGRAPH 1982): annual rings
// give way to four-year bands (the hand-over by the footprint along the radius: the larger of the pixel's two
// screen steps projected on the radial direction, so at a grazing view the rings coarsen where they are squeezed), then twelve-year bands, so concentric structure stays visible to the pith at any
// distance. Heartwood darker and warmer inside a boundary that follows a whole ring (uHeart its contrast), paler
// sapwood under the bark; fine pale rays, fading with distance; drying checks per seeded sector, some opening from the
// pith, some V-shaped from the rim, with a darker stain as relief; the dark cambium line and the bark's ring at the
// rim; faint arced saw kerfs as relief on fresh faces; greyed and darkened toward the pith by weather (uWeather, from
// the recipe's moss and lichen), moss kept to the damp rim.
// Round 25's stone surfaces, each off at 0: gloss (obsidian: a glass's low roughness, darker body and the curved
// ripple lines of conchoidal fracture as faint relief); pits (scoria's gas vesicles: holes of three sizes, each a
// cell of Worley's cellular noise ("A Cellular Texture Basis Function", SIGGRAPH 1996) whose own hash sets its
// radius, dark and sunk inside); bands (colour beds of a sandstone, level sets of the bedding height in object space,
// so they run through the stone and do not follow its surface, each bed's tone hashed from rock, rockDark and band,
// with fine laminae); crust (crustose lichen: round patches from two Worley scales, orange, pale green or white by
// the cell's hash, larger on upper faces and toward the weather side, surface.mossSide; Brodo, Sharnoff and Sharnoff,
// "Lichens of North America", 2001, for their growth as spreading discs).
// (no comments inside the GLSL: they would ship in the bundle)
const pars =/* glsl */ `
varying vec3 vFwObj, vFwON, vFwN, vFwW;
varying vec2 vFwUv;
varying float vFwTint, vOcc;
`;
// (the fragment's own: the colours and figures, the shared grit noise (glsl/grit.ts) and the moss)
const fpars = /* glsl */ `
uniform vec3 uDip, uRock, uRockDark, uWood, uWoodDark, uBark, uCap, uStem, uGill, uSpot, uScanTint, uCrownC, uAged;
uniform vec2 uSaw;
uniform vec3 uBand;
uniform float uGloss, uPits, uBands, uCrust;
uniform float uRot, uLichen, uHeart, uWeather, uRings, uSpots, uSpotScale, uStrata, uGills, uSeed, uScanScale, uCrown, uAgeing, uHym, uStemS, uTintVary;
uniform sampler2D uSC, uSD;
uniform float uZones; // a bracket's concentric colour zones (turkey tail), 0 none
float fwH, fwUnder;
${gritPars}
vec2 fwCell(vec3 p) { vec3 i = floor(p), f = fract(p); vec2 b = vec2(9.0, 0.0); for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec3 o = vec3(x, y, z), c = i + o, r = o + vec3(fwHash(c), fwHash(c + 11.0), fwHash(c + 23.0)) - f; float d = dot(r, r); if (d < b.x) b = vec2(d, fwHash(c + 37.0)); } return vec2(sqrt(b.x), b.y); }
float fwRing(float y) { float f = fract(y); return smoothstep(0.45, 0.95, f) * smoothstep(1.0, 0.96, f); }
${mossPars}`;

const body = /* glsl */ `
int fwCode = int(vFwTint * 10.0 + 0.5);
vec3 P = vFwObj + uSeed, col;
float gl = 0.0, n1 = fwFbm(P * 3.0), rough = 0.9, moss = 0.0, px = length(fwidth(vFwObj)), g = fwNoise(P * 160.0) - 0.5, gf = fwFade(px * 160.0);
fwH = 0.0; fwUnder = 0.0;
if (fwCode == 10) {
#ifdef FW_SCAN
  vec3 w = pow(abs(vFwON), vec3(4.0)); w /= w.x + w.y + w.z;
  vec3 q = vFwObj / uScanScale;
  col = (texture2D(uSC, q.zy).rgb * w.x + texture2D(uSC, q.xz).rgb * w.y + texture2D(uSC, q.xy).rgb * w.z) * uScanTint * 0.7;
  vec3 d = texture2D(uSD, q.zy).rgb * w.x + texture2D(uSD, q.xz).rgb * w.y + texture2D(uSD, q.xy).rgb * w.z;
  fwH = d.r * 0.012 * uScanScale + n1 * 0.02; rough = mix(0.7, 1.0, d.g); col *= mix(0.6, 1.0, d.b);
#else
  float n2 = fwFbm(P * 13.0), n3 = fwNoise(P * 60.0);
  fwH = n1 * 0.03 + n2 * 0.008 + n3 * 0.0015;
  col = mix(uRockDark, uRock, smoothstep(0.25, 0.75, n1 * 0.7 + n2 * 0.5 - 0.1)) * (0.85 + 0.3 * n3);
#endif
  float sv = (vFwTint - 1.0) * 22.0, hu = fract(sv * 5.3 + 0.37);
  if (uTintVary > 0.0) col = mix(col, col * (hu < 0.25 ? vec3(1.2, 1.0, 0.75) : hu < 0.5 ? vec3(1.25, 0.85, 0.65) : hu < 0.75 ? vec3(1.35, 1.35, 1.3) : vec3(0.55, 0.55, 0.6)), uTintVary * min(1.0, abs(sv) * 1.5 + 0.3)) * (1.0 + 0.2 * sv);
  float pit = smoothstep(0.66, 0.82, fwNoise(P * 220.0 + 4.0)) * fwFade(px * 220.0);
  fwH += (g * 0.0005 - pit * 0.0006) * gf;
  col *= (1.0 + g * 0.22 * gf) * (1.0 - 0.08 * pit);
  rough = mix(rough, 1.0, pit) - 0.12 * (1.0 - n1) - uTintVary * 0.45 * step(0.55, fract(sv * 3.7 + 0.2)) * (1.0 - pit);
  col *= 1.0 + uStrata * 0.18 * sin(dot(vFwObj, uDip) * 38.0 + n1 * 5.0);
  float li = smoothstep(0.62, 0.66, fwFbm(P * 9.0 + 3.0) + 0.25 * vFwN.y) * uLichen;
  col = mix(col, mix(vec3(0.42, 0.45, 0.36), vec3(0.45, 0.2, 0.05), step(0.7, fwNoise(P * 4.0))), li * 0.85);
  if (uBands > 0.0) {
    float by = dot(vFwObj, uDip) + 0.03 * (n1 - 0.5), t = by * 20.0 + 2.5 * fwNoise(vec3(by * 3.0, uSeed, 0.0)) + uSeed, id = floor(t), f = fract(t), lam = 0.5 + 0.5 * sin(t * 9.0 + 3.0 * n1);
    vec3 bc = vec3(0.0);
    for (int k = 0; k < 2; k++) { float h = fwHash(vec3((id + float(k)) * 0.371, 5.3, 1.7)), h2 = fwHash(vec3((id + float(k)) * 0.293, 2.1, 7.9)); bc += (k == 0 ? 1.0 - smoothstep(0.8, 1.0, f) : smoothstep(0.8, 1.0, f)) * (h < 0.6 ? mix(uRockDark, uRock, h / 0.6) : h < 0.88 ? mix(uRock, uBand, 0.35) : uBand) * (0.85 + 0.25 * h2); }
    col = mix(col, bc * (0.78 + 0.3 * n1 + 0.12 * lam * fwFade(px * 60.0)) * (0.88 + 0.24 * fwNoise(P * 45.0)) * (1.0 + g * 0.3 * gf), uBands);
  }
  if (uPits > 0.0) {
    float ph = 0.0, pin = 0.0;
    for (int k = 0; k < 3; k++) { float sc = k == 0 ? 9.0 : k == 1 ? 24.0 : 70.0; vec2 c = fwCell(P * sc + float(k) * 7.0); float r = uPits * (0.18 + 0.32 * c.y) * (k == 2 ? 0.8 : 1.0), e = 1.0 - smoothstep(r * 0.75, r, c.x + 0.06 * (n1 - 0.5)), fd = fwFade(px * sc * 2.0); ph = max(ph, e * fd * sqrt(max(0.0, 1.0 - c.x / r)) / sc); pin = max(pin, e * fd); }
    col *= 1.0 - 0.75 * pin;
    fwH -= ph * 0.35;
    rough = mix(rough, 1.0, pin);
  }
  if (uCrust > 0.0) {
    vec3 on = normalize(vFwON);
    float w = uCrust * 0.9 + 0.45 * on.y + 0.3 * dot(on, uMossDir) - 0.35 + 0.25 * (fwFbm(P * 2.0 + 9.0) - 0.5);
    for (int k = 0; k < 2; k++) {
      vec2 c = fwCell(P * (k == 0 ? 5.0 : 13.0) + float(k) * 3.0);
      float r = clamp(w, 0.0, 1.0) * (0.35 + 0.45 * c.y) + 0.08 * (fwNoise(P * 40.0) - 0.5), e = 1.0 - smoothstep(r - 0.03, r, c.x), cr = fwNoise(P * 260.0) * fwFade(px * 260.0);
      vec3 lc = c.y < 0.45 ? vec3(0.6, 0.19, 0.02) : c.y < 0.85 ? vec3(0.33, 0.39, 0.22) : vec3(0.5, 0.5, 0.44);
      col = mix(col, lc * (0.8 + 0.35 * cr) * (1.0 + 0.25 * smoothstep(r * 0.6, r, c.x)), e * step(0.08, w));
      fwH += e * (0.0006 + 0.0006 * cr) * step(0.08, w);
    }
  }
  if (uGloss > 0.0) {
    gl = uGloss;
    fwH = mix(fwH, 0.0015 * sin(fwFbm(P * 1.3) * 55.0) * fwFade(px * 60.0), gl);
    col *= 1.0 - 0.5 * gl;
  }
  moss = mossMask(vFwObj, normalize(vFwON), 1.0 - smoothstep(0.3, 0.6, n1));
} else if (fwCode == 0) {
  float sd = uSeed + 6.0 * fwNoise(vFwObj * 0.8 + 3.1), r0 = length(vFwUv), da = length(fwidth(vFwUv)) + 1e-5;
  vec2 q = vFwUv - 0.1 * vec2(cos(sd * 2.3), sin(sd * 2.3)) * (1.0 - r0 * r0);
  float r = length(q), ang = atan(q.y, q.x) * 0.15915;
  vec2 dir = q / max(r, 1e-3);
  float t = clamp(r * (1.0 + 0.1 * (fwFbm(vec3(q * 2.5, sd)) - 0.5)), 0.0, 1.0);
  float y = uRings * t * (0.65 + 0.35 * t) + 1.3 * fwNoise(vec3(t * uRings * 0.16, sd, 0.0)) + 0.4 * fwNoise(vec3(t * uRings * 0.5, sd, 2.0)) + 0.6 * fwNoise(vec3(dir * 3.0, sd + t * 4.0));
  vec2 qx = dFdx(q), qy = dFdy(q);
  float dy = uRings * (0.65 + 0.7 * t) * max(abs(dot(qx, dir)), abs(dot(qy, dir))) * 1.6 + 1e-4;
  float late = mix(0.25, 0.12 + 0.6 * fwRing(y / 12.0), fwFade(dy / 5.0));
  late = mix(late, 0.08 + 0.85 * fwRing(y * 0.25), fwFade(dy * 0.7));
  late = mix(late, fwRing(y), fwFade(dy * 2.5));
  float hb = floor(uRings * 0.5 + 3.0 * (fwFbm(vec3(dir * 1.3, sd + 5.0)) - 0.5)), heart = 1.0 - smoothstep(hb - dy - 0.1, hb + dy, y);
  col = mix(uWood * 0.62, mix(uWood, uWoodDark, 0.3 + 0.45 * uHeart) * vec3(1.0, 0.88, 0.76), heart * uHeart);
  col *= 1.0 + 0.1 * smoothstep(0.6, 0.9, r0) * (1.0 - heart);
  col = mix(col, min(col, uWoodDark * 1.15), late * (0.55 + 0.35 * uHeart));
  float ray = smoothstep(0.84, 0.95, fwNoise(vec3(ang * 330.0 + 3.0 * n1, t * (18.0 + 20.0 * n1), sd))) * fwFade(da / max(r, 0.02) * 160.0) * smoothstep(0.02, 0.12, r);
  col = mix(col, col * 1.12 + 0.01, ray * 0.3);
  float s = ang * 7.0 + 0.7 * (fwFbm(vec3(q * 3.0, sd + 7.0)) - 0.5), h = fwHash(vec3(floor(s + 0.5), uSeed, 3.0)), L = 0.2 + 0.45 * fract(h * 7.0);
  float d = abs(fract(s + 0.5) - 0.5) * 0.8976 * r, w = h < 0.45 ? 0.0 : h < 0.72 ? 0.03 * max(0.0, (r - 1.0 + L) / L) : 0.014 * max(0.0, 1.0 - r / L);
  float crack = (1.0 - smoothstep(w * 0.3, w + da, d)) * min(1.0, w / da), stain = (1.0 - smoothstep(w, w * 3.0 + 0.01, d)) * step(0.001, w);
  col *= (1.0 - 0.85 * crack) * (1.0 - 0.25 * stain * (0.3 + uWeather));
  col = mix(col, uWoodDark * 0.45, (1.0 - smoothstep(0.008, 0.02 + da, r)) * 0.8);
  col = mix(col, uWoodDark * 0.5, smoothstep(0.92, 0.935, r0) * 0.8);
  float rb = smoothstep(0.945, 0.955 + da, r0 + 0.012 * (n1 - 0.5));
  col = mix(col, uBark * (0.4 + 0.35 * fwNoise(vec3(dir * 70.0, r0 * 30.0))), rb);
  col = mix(col, vec3(dot(col, vec3(0.3, 0.55, 0.15))) * vec3(0.85, 0.85, 0.82), 0.12 + 0.6 * uWeather);
  col *= 1.0 - uWeather * 0.35 * (1.0 - r);
  float saw = fract(length(vFwUv - uSaw) * 45.0 + 1.5 * n1) * fwFade(da * 140.0) * (1.0 - uWeather);
  fwH = -late * 0.0003 * fwFade(dy * 3.0) - stain * 0.002 + saw * 0.00012 + g * 0.0003 * gf + rb * 0.002;
  col *= 1.0 + g * 0.12 * gf - saw * 0.015;
  rough = 0.97;
  moss = mossMask(vFwObj, normalize(vFwON), 0.0) * 0.85 * smoothstep(0.55, 0.95, r0);
} else if (fwCode == 1 && uRot > 0.0) {
  float sv = vFwTint * 10.0 - 1.0, cr = step(0.42, sv), rf = clamp((sv - 0.425) * 14.3, 0.0, 1.0), ca = vFwUv.x * 6.2832;
  vec3 fq = cr > 0.5 ? vec3(cos(ca) * 22.0, sin(ca) * 22.0, vFwUv.y * 4.0) : vec3(vFwUv.x * 300.0, vFwUv.y * 2.0, uSeed);
  float fe = fwFade(length(fwidth(fq.xy))) * (1.0 - cr * (1.0 - smoothstep(0.05, 0.3, rf))), fb = (1.0 - abs(2.0 * fwNoise(fq) - 1.0)) * fe, fb2 = (fwNoise(fq * vec3(4.0, 4.0, 2.0)) - 0.5) * fwFade(length(fwidth(fq.xy)) * 4.0);
  float lum = dot(uWood, vec3(0.3, 0.55, 0.15)), wz = smoothstep(0.35, 0.7, fwFbm(P * 3.0 + 5.0));
  col = mix(uWood * vec3(0.8, 0.72, 0.62), vec3(lum) * vec3(0.8, 0.77, 0.72), 0.25 + 0.4 * wz);
  float br = smoothstep(0.5, 0.6, fwFbm(P * 4.5 + 11.0) + 0.12 * cr * (1.0 - rf));
  vec3 c3 = P * 40.0 + vec3(fwNoise(P * 11.0), fwNoise(P * 11.0 + 3.0), fwNoise(P * 11.0 + 6.0)) + 0.6 * vec3(fwNoise(P * 27.0), fwNoise(P * 27.0 + 5.0), fwNoise(P * 27.0 + 9.0)), cd = 0.5 - abs(fract(c3) - 0.5);
  float dm = min(cd.x, min(cd.y, cd.z)), ck = (1.0 - smoothstep(0.02, 0.06 + px * 40.0, dm)) * fwFade(px * 40.0) * step(0.4, fwHash(floor(c3) + step(cd, vec3(dm + 1e-4)) * 7.0)) * (0.1 + 0.9 * br);
  float pk = fwFbm(P * 70.0), pit = smoothstep(0.62, 0.8, fwNoise(P * 45.0 + 2.0)) * fwFade(px * 45.0);
  col = mix(col, mix(uWoodDark, uWood, 0.35) * vec3(1.05, 0.8, 0.62) * (0.8 + 0.4 * fwNoise(P * 25.0)), br * 0.85);
  col *= (0.78 + 0.4 * fb + 0.2 * fb2) * (1.0 - 0.7 * ck) * (1.0 - 0.4 * pit) * (0.85 + 0.3 * pk);
  col = mix(col, vec3(lum) * 1.1, (1.0 - cr) * smoothstep(0.6, 1.0, vFwUv.y) * 0.35);
  moss = cr * mossMask(vFwObj, normalize(vFwON), 0.0) * smoothstep(0.75, 0.97, rf + 0.2 * (pk - 0.5));
  fwH = fb * 0.0012 + fb2 * 0.0006 - ck * (0.001 + 0.002 * br) - pit * 0.0018 + pk * 0.002 + cr * (fwFbm(P * 25.0) * 0.006 + fwFbm(P * 7.0) * 0.01);
  rough = 0.95;
} else if (fwCode == 1) {
  float u = vFwUv.x, t = vFwUv.y, sv = vFwTint * 10.0 - 1.0, fu = fwidth(u), a0 = fwFade(fu * 300.0), a1 = fwFade(fu * 1200.0), a2 = fwFade(fu * 4000.0);
  float f0 = fwNoise(vec3(u * 300.0, t * 1.5, uSeed + 2.0)), f1 = fwNoise(vec3(u * 1200.0, t * 3.0, uSeed)), f2 = fwNoise(vec3(u * 4000.0, t * 7.0, uSeed + 1.0));
  float fib = (f0 - 0.5) * 1.2 * a0 + (f1 - 0.5) * a1 + (f2 - 0.5) * 0.7 * a2, gap = (1.0 - smoothstep(0.1, 0.3, f0)) * a0;
  float lw = (1.0 - smoothstep(0.03, 0.07 + fu * 30.0, abs(fract(u * 30.0 + sv * 20.0) - 0.5))) * step(0.22, abs(sv)) * fwFade(fu * 60.0);
  float tp = smoothstep(0.55, 1.0, t) * (0.4 + 0.6 * f1);
  col = uWood * mix(vec3(1.06, 0.97, 0.84), vec3(0.82, 0.83, 0.84), sv * 1.25 + 0.5) * (0.8 + 0.7 * fib) * (1.0 - 0.6 * gap);
  col *= mix(0.3, 1.0, smoothstep(0.0, 0.5, t));
  col = mix(col, uWood * 1.12 + 0.02, tp * 0.55);
  col = mix(col, uWoodDark * 0.6, lw * 0.8);
  fwH = fib * 0.001 - gap * 0.0008 - lw * 0.0003 + tp * f1 * 0.0004;
  rough = 0.95;
} else if (fwCode <= 3) {
  float u = vFwUv.x, v = vFwUv.y, gr = fwFbm(vec3(u * 40.0, v * 1.5, uSeed));
  float k0 = fwNoise(vec3(u * 45.0, v * 8.0, uSeed + 9.0)), kn = smoothstep(0.88, 0.96, k0);
  float fib = fwNoise(vec3((u + 0.006 * smoothstep(0.75, 0.95, k0)) * 900.0, v * 12.0, uSeed)) - 0.5, ff = fwFade(fwidth(u) * 900.0);
  col = uWood * 0.62 * (0.85 + 0.25 * gr) * (0.92 + 0.16 * fwNoise(vec3(u * 200.0, v * 4.0, 0.0)));
  col = mix(col, uWoodDark, 0.3 * smoothstep(0.55, 0.8, gr) + 0.55 * kn);
  float chk = smoothstep(0.035, 0.0, abs(fwNoise(vec3(u * 25.0, v * 0.7, uSeed + 3.0)) - 0.5)) * step(0.55, fwNoise(vec3(u * 6.0, v * 0.3, uSeed)));
  float wash = 0.6 * uWeather, sp = fwNoise(vec3(u * 70.0, v * 4.0, uSeed)) * 0.6 + fwNoise(vec3(u * 260.0, v * 9.0, uSeed)) * 0.4 * fwFade(fwidth(u) * 260.0);
  col *= 0.6 + 0.8 * sp;
  col *= (1.0 + fib * 0.3 * ff) * (1.0 - 0.6 * chk);
  fwH = gr * 0.003 + fib * 0.0007 * ff - chk * 0.002 - kn * 0.001;
  rough = 0.92 - 0.08 * gr;
  if (fwCode == 2) {
    float ca = u * 6.2832, m = (vFwTint - 0.2) * 6.667 + 0.22 * (fwFbm(vec3(u * 110.0, v * 5.0, uSeed + 11.0)) - 0.5) + 0.06 * (fwNoise(vec3(u * 500.0, v * 14.0, uSeed)) - 0.5);
    if (m < -0.012) discard;
    float cy = u * 160.0 + 13.0 * fwFbm(vec3(cos(ca) * 1.6, sin(ca) * 1.6, v * 0.45 + uSeed)) + 1.5 * fwFbm(vec3(cos(ca) * 9.0, sin(ca) * 9.0, v * 2.0)) + 4.0 * smoothstep(0.72, 0.97, k0);
    cy += 0.8 * fwNoise(vec3(cy * 0.25, uSeed, 1.0));
    float fc = fract(cy), lt = smoothstep(0.84, 0.94, fc) * (1.0 - smoothstep(0.96, 1.0, fc)) * fwFade(fwidth(cy) * 2.0);
    col = uWood * 0.62 * (0.9 + 0.15 * gr) * (1.0 + fib * 0.25 * ff) * (1.0 - 0.6 * chk) * (0.92 + 0.16 * smoothstep(0.2, 0.8, fc));
    col *= 1.0 - 0.55 * lt;
    col = mix(col, uWoodDark * 0.6, smoothstep(0.78, 0.83, k0) * 0.5);
    col = mix(col, uWoodDark * 0.35, smoothstep(0.85, 0.88, k0));
    col *= mix(0.45, 1.0, smoothstep(0.0, 0.09, m));
    float lip = 1.0 - smoothstep(-0.004, 0.004 + fwidth(m), m);
    col = mix(col, uBark * vec3(0.75, 0.6, 0.5) * (0.5 + 0.4 * fwNoise(vec3(u * 600.0, v * 20.0, 2.0))), lip);
    fwH = fib * 0.0006 * ff - lt * 0.0003 - chk * 0.002 - kn * 0.001 + 0.0015 * lip + 0.0006 * smoothstep(0.0, 0.09, m);
    wash = max(wash, 0.15);
  }
  if (fwCode == 3) {
    float pk = fwNoise(P * 90.0), dr = smoothstep(0.6, 0.72, fwFbm(vec3(u * 8.0, v * 1.2, uSeed + 6.0)));
    col = uWoodDark * (0.55 + 0.35 * n1) * (0.55 + 0.9 * sp) * (0.7 + 0.6 * gr) * (1.0 + fib * 0.5 * ff) * (0.8 + 0.4 * pk);
    col *= mix(1.0, 0.6, smoothstep(0.0, 0.7, vFwN.y));
    col = mix(col, uWood * vec3(0.7, 0.66, 0.6), dr * 0.55);
    fwH = n1 * 0.01 + gr * 0.004 + pk * 0.002 + fib * 0.001 * ff;
  }
  col = mix(col, vec3(dot(col, vec3(0.3, 0.55, 0.15))) * vec3(0.8, 0.8, 0.76), wash);
} else if (fwCode == 4) {
  if (mossMask(vFwObj, normalize(vFwON), 0.0) < 0.55) discard;
  moss = 1.0;
  col = uWoodDark;
} else if (fwCode == 5) {
  col = vec3(0.05, 0.04, 0.028) * (0.75 + 0.5 * n1);
  rough = 0.85;
} else if (fwCode >= 6) {
  float bv = vFwTint * 10.0 - float(fwCode), u = vFwUv.x, ul = smoothstep(1.3, 1.5, u), ag = uAgeing * clamp(0.5 + bv * 1.7, 0.0, 1.0), hy = fwCode == 9 || uGills < 0.5 && uHym < 0.5 ? 2.0 : uHym;
  vec3 und = uGill * (hy == 2.0 ? mix(0.75, 0.45 + 0.55 * smoothstep(0.25, 0.6, fwNoise(vFwObj * 1800.0)), fwFade(px * 1800.0)) : 0.85);
  if (hy < 1.5) und = uGill * (0.7 + 0.3 * mix(0.6, abs(sin(vFwUv.y * 6.2832 * uGills)), fwFade(fwidth(vFwUv.y) * uGills * 4.0)));
  if (fwCode == 6) {
    col = uCap * mix(0.72, 1.08, smoothstep(0.0, 0.8, u)) * (0.94 + 0.12 * n1) * (0.88 + 0.24 * fwFbm(P * 9.0));
    float cm = step(0.001, uCrown) * (1.0 - smoothstep(uCrown * 0.5, uCrown * 1.1, u + 0.1 * (n1 - 0.5)));
    col = mix(col, uCrownC * (0.85 + 0.3 * n1), cm);
    float t = 1.0 - uSpots * 0.5 * (1.25 - 0.7 * u), sp = fwNoise(vFwObj * uSpotScale + uSeed * 3.0);
    float spot = smoothstep(t, t + 0.06, sp) * step(0.001, uSpots) * (1.0 - ul) * (1.0 - 0.9 * cm);
    col = mix(col, uSpot * (0.9 + 0.1 * n1), spot);
    float fib = fwNoise(vec3(u * 14.0, vFwUv.y * uGills * 7.0, uSeed)) - 0.5, ff = fwFade(max(fwidth(u) * 14.0, fwidth(vFwUv.y) * uGills * 7.0));
    float sc = fwFbm(P * 40.0);
    float g2 = (fwNoise(P * 900.0) - 0.5) * fwFade(px * 900.0);
    col *= (1.0 + fib * 0.4 * ff + g * 0.2 * gf + g2 * 0.18) * mix(1.0, 0.8 + 0.32 * sc, 1.0 - spot);
    fwH = spot * 0.0012 * smoothstep(t, t + 0.25, sp) / max(1.0, uSpotScale * 0.004) + (fib * 0.0005 * ff + g * 0.0002 * gf + g2 * 0.00005) * (1.0 - spot);
    rough = mix(mix(0.62 + 0.33 * sc, 0.9, spot), 0.85, ul);
    col *= 1.0 + 0.3 * pow(1.0 - abs(dot(normalize(vViewPosition), normalize(vNormal))), 2.0) * (1.0 - ul);
    col = mix(col, uAged * (0.8 + 0.4 * n1), smoothstep(1.0 - 0.8 * ag, 1.12 - 0.8 * ag, u + 0.15 * (n1 - 0.5)) * step(0.01, ag));
    col = mix(col, und, ul);
    fwUnder = ul;
  } else if (fwCode == 7) {
    float fib = fwFbm(vec3(vFwObj.x * 500.0, vFwObj.y * 25.0, vFwObj.z * 500.0));
    col = min(uStem, vec3(0.72)) * (0.8 + 0.3 * fib * min(uStemS, 1.0)) * (1.0 + g * 0.15 * gf);
    float nt = 0.0, nz = fwNoise(vFwObj * vec3(700.0, 260.0, 700.0));
    if (uStemS > 1.5) nt = (uStemS > 2.5 ? smoothstep(0.5, 0.7, fract(vFwObj.y * 140.0 + 2.0 * n1)) * step(0.45, nz) : 1.0 - smoothstep(0.03, 0.09, abs(nz - 0.5))) * fwFade(px * 300.0);
    col = mix(col, uSpot * 0.9, nt * 0.7);
    col = mix(col * vec3(0.72, 0.6, 0.45), col, smoothstep(0.0, 0.012, vFwW.y));
    fwH = (fib * 0.0004 * min(uStemS, 1.0) + g * 0.0001) * fwFade(px * 500.0) + nt * 0.0004;
    col *= mix(0.72, 1.0, smoothstep(0.0, 0.012, vFwW.y));
    rough = 0.88;
  } else if (fwCode == 8) {
    col = uGill * (0.75 + 0.25 * fwNoise(vFwObj * 900.0)) * (0.85 + 0.3 * fwNoise(P * 60.0));
    fwUnder = 1.5;
    rough = 0.85;
  } else if (fwCode == 11) {
    col = mix(uSpot * (0.7 + 0.4 * vFwUv.y) * (0.85 + 0.3 * n1), uAged, ag * smoothstep(0.4, 1.0, u));
    rough = 0.95;
  } else {
    float b = sin(u * 34.0 + n1 * 4.0 + 1.5 * fwNoise(P * 25.0)) * 0.5 + 0.5, cr = fwFbm(P * 70.0), ck = fwNoise(P * 180.0) * fwFade(px * 180.0);
    col = mix(uCap * 1.25, uCap * vec3(0.62, 0.56, 0.5), b) * (0.6 + 0.6 * cr) * (0.85 + 0.3 * ck);
    // (zones: concentric bands of four colours, cap, crown, aged and spot, in a wandering order, as Trametes
    // versicolor's browns, greys and creams; the darker host end and the pale margin (stem colour) still follow)
    if (uZones > 0.0) {
      float zb = u * (7.0 + 7.0 * uZones) + 1.4 * n1 + 0.8 * fwNoise(P * 30.0), zi = mod(floor(zb) * 3.0, 4.0);
      vec3 zc = zi < 0.5 ? uCap : zi < 1.5 ? uCrownC : zi < 2.5 ? uAged : uSpot;
      col = mix(col, zc * (0.75 + 0.35 * cr) * (0.9 + 0.2 * ck) * (0.85 + 0.15 * smoothstep(0.2, 0.8, fract(zb))), uZones);
    }
    col = mix(col, uCap * 0.4, smoothstep(0.35, 0.0, u));
    col = mix(col, uStem, smoothstep(0.9, 1.05, u + 0.04 * (n1 - 0.5)));
    fwH = (b * 0.002 + cr * 0.003 + ck * 0.0008 * (1.0 - smoothstep(0.9, 1.0, u))) * (1.0 - ul);
    rough = 0.95;
    col = mix(col, und * 1.15, ul);
  }
  col *= 1.0 + bv * 0.6;
}
if (moss > 0.0) {
  float fz = fwMn(vFwObj * 280.0) * 0.45 + fwMn(vFwObj * 95.0) * 0.35 + fwMn(vFwObj * 30.0) * 0.2;
  col = mix(col, mossColour(vFwObj, moss, abs(dot(normalize(vViewPosition), normalize(vNormal)))) * mix(0.6, 1.1, fz), moss);
  fwH = mix(fwH, fwH * 0.25, moss) + moss * (0.007 + 0.006 * fz);
  rough = mix(rough, 1.0, moss);
}
col *= mix(0.62, 1.0, smoothstep(-0.02, 0.18, vFwW.y));
col = mix(col, vec3(dot(col, vec3(0.3, 0.55, 0.15))) * vec3(1.04, 1.0, 0.9), 0.35 * (1.0 - smoothstep(0.3, 0.9, vOcc)));
rough = clamp(rough + 0.12 * (fwNoise(P * 11.0) - 0.5), 0.3, 1.0);
rough = mix(rough, 0.04 + 0.1 * n1, gl);
diffuseColor.rgb *= col;
`;

// Glow (surface.glow above 0, a mushroom's): the parts surface.glowOn names (gills, the spots and warts, the cap's top,
// the stem, or all of them) emit surface.glowColour on top of their lit colour, so they stay visible where the stage's
// lights do not reach, as the bioluminescent fungi do (Desjardin, Oliveira and Stevani, "Fungi bioluminescence
// revisited", Photochemical & Photobiological Sciences, 2008: the light comes from the mycelium and the fruit body's
// tissue, brightest in the gills of Omphalotus and Panellus, over the whole cap and stem in Mycena chlorophos). It is
// emitted colour only, not a light: nothing round it is lit. Spliced in only when glow is above 0, behind a #define,
// so a recipe without it compiles to exactly today's shader text and cache key.
const glowPars = /* glsl */ `
uniform vec3 uGlowC;
uniform float uGlow, uGlowOn;
float fwSpotM = 0.0;
`;
const glowTail = /* glsl */ `
#ifdef FW_GLOW
float fwGm = 0.0, fwGu = fwCode == 6 || fwCode == 9 ? smoothstep(1.3, 1.5, vFwUv.x) : 0.0;
if (fwCode == 8) fwGm = uGlowOn < 0.5 || uGlowOn > 3.5 ? 1.0 : 0.0;
else if (fwCode == 7) fwGm = uGlowOn > 2.5 ? 1.0 : 0.15 * step(uGlowOn, 0.5);
else if (fwCode == 11) fwGm = uGlowOn > 0.5 && uGlowOn < 2.5 || uGlowOn > 3.5 ? 1.0 : 0.0;
else if (fwCode == 6 || fwCode == 9) fwGm = uGlowOn < 0.5 ? fwGu : uGlowOn < 1.5 ? fwSpotM : uGlowOn < 2.5 ? 1.0 - fwGu * 0.5 : uGlowOn < 3.5 ? 0.0 : 1.0;
totalEmissiveRadiance += uGlowC * uGlow * 1.6 * fwGm * (0.7 + 0.5 * n1) * mix(0.55, 1.0, vOcc) * mix(1.0, 1.4, fwGu);
#endif
`;

// Crystals (T-916, a rock of form `crystals` or `druse`; core's crystal.ts): code 12 a crystal face, 13 its matrix.
// Spliced in only for those forms, behind FW_CRYSTAL, so every other rock compiles to exactly today's text and key.
// Glass is drawn as a dark, saturated body under a bright reflection: each flat facet reflects one direction of a
// fake surround (a bright sky with soft boxes round it over a near-black ground), weighted by Schlick's Fresnel
// term (Schlick, "An Inexpensive BRDF Model for Physically-based Rendering", Eurographics 1994) raised for effect, so
// neighbouring facets come out bright, mid or nearly black by their angle, as cut and natural crystal faces do. The
// body is zoned along each crystal (crystalFoot at its foot to rock at its tip; amethyst's colour sits in its points,
// Klein and Dutrow, "Manual of Mineral Science", 2007), darker where it is seen face on through its thickness and
// lighter at grazing angles and on a broken face (a fake of light scattered inside), with faint milky veils and fine
// striations across the prism faces. The matrix is the host rock (matrixRock) grading up to a white quartz rind under
// the crystals (whitened only under a pale crystalFoot: a dark one gives a grey or rusty seat). The stage's room reflection is turned down on crystal faces, as its broad pale walls would wash every
// glossy facet the same lilac grey. One opaque pass; no refraction.
// (T-934: the fake reflection and the body's angle term are taken with the view along the camera's axis, as for an
// orthographic view, so a flat face carries one tone; per pixel the view vector swept a soft box across the larger
// faces as a band. The reflection and the lamps' highlights take the crystal's own hue, white only in the brightest
// glints, so amethyst's lit facets stay violet; quartz, near white, is unchanged by it.)
const crystalBranch = /* glsl */ `} else if (fwCode >= 12) {
  float zu = vFwUv.x, cid = fract(vFwUv.y), fc = floor(vFwUv.y * 0.5 + 0.01);
  if (fwCode == 13) {
    float m1 = fwFbm(P * 45.0), n2 = fwFbm(P * 160.0), sp = fwNoise(P * 600.0) * fwFade(px * 600.0);
    vec3 host = uMatrix * (0.55 + 0.8 * m1) * (0.8 + 0.4 * n2) * (0.85 + 0.3 * sp), rind = mix(uFoot, vec3(0.9), 0.6 * smoothstep(0.2, 0.4, max(uFoot.r, max(uFoot.g, uFoot.b)))) * (0.8 + 0.25 * n2);
    col = mix(rind, host, smoothstep(0.05, 0.22, zu + 0.2 * (m1 - 0.5)));
    col = mix(col, uRock * 0.7, smoothstep(0.7, 0.85, fwNoise(P * 120.0)) * (1.0 - smoothstep(0.0, 0.25, zu)) * 0.7);
    fwH = m1 * 0.0012 + n2 * 0.0003 + sp * 0.00006;
  } else {
    vec3 cv = vec3(0.0, 0.0, 1.0), cn = normalize(vNormal);
    float ndv = abs(dot(cn, cv)), veil = smoothstep(0.55, 0.85, fwNoise(vec3(zu * 5.0, cid * 40.0, 0.0) + P * 25.0)) * fwFade(px * 25.0);
    vec3 bc = mix(uFoot, uRock, smoothstep(0.0, 0.5, zu + 0.15 * (fwNoise(P * 40.0) - 0.5))) * (1.0 + uTintVary * (cid - 0.5) * 0.6);
    col = mix(uRockDark, bc, 0.15 + 0.6 * pow(1.0 - ndv, 2.0)) * 0.22;
    col = mix(col, uFoot, veil * 0.35 + 0.6 * step(1.5, fc));
    fwH = step(fc, 0.5) * 0.00003 * sin(zu * 150.0 + 6.0 * fwNoise(P * 30.0)) * fwFade(px * 300.0);
    gl = uCrystal;
  }
  col /= mix(0.62, 1.0, smoothstep(-0.02, 0.18, vFwW.y));
`;
const crystalPars = /* glsl */ `
uniform vec3 uFoot, uMatrix;
uniform float uCrystal;
`;
const crystalTail = /* glsl */ `
#ifdef FW_CRYSTAL
if (fwCode == 12) {
  vec3 cv = vec3(0.0, 0.0, 1.0), rw = normalize((vec4(reflect(-cv, normal), 0.0) * viewMatrix).xyz);
  float ndv = clamp(abs(dot(normal, cv)), 0.0, 1.0), fr = 0.06 + 0.94 * pow(1.0 - ndv, 5.0), az = atan(rw.z, rw.x);
  float sky = 0.12 * smoothstep(-0.1, 0.6, rw.y) + 5.0 * smoothstep(0.3, 0.33, rw.y) * (1.0 - smoothstep(0.8, 0.83, rw.y)) * smoothstep(0.85, 0.87, sin(az * 3.0 + uSeed) * 0.5 + 0.5);
  vec3 hue = uRock / max(max(uRock.r, uRock.g), max(uRock.b, 1e-3));
  vec3 env = vec3(0.01) + mix(hue, vec3(1.0), smoothstep(1.2, 2.5, sky * fr)) * sky + 2.0 * pow(max(0.0, dot(rw, normalize(vec3(0.4, 0.75, 0.5)))), 24.0);
  reflectedLight.indirectSpecular *= (1.0 - 0.85 * uCrystal) * mix(vec3(1.0), hue, 0.7);
  reflectedLight.directSpecular *= mix(hue, vec3(1.0), 0.25);
  totalEmissiveRadiance += env * fr * uCrystal * mix(0.4, 1.0, vOcc) + col * (0.3 + 1.2 * (1.0 - ndv)) * uCrystal;
}
#endif
`;

// Driftwood (T-918, a log of form `driftwood`; core's driftwood.ts): code 14. Spliced in only for that form, behind
// FW_DRIFT, so every other log compiles to exactly today's text and key. The mesh is coarse, so the wood's own relief
// is drawn here along the grain: each vertex carries its limb's cross-section coordinates (uv, metres across the
// grain), and noise in them, stretched slowly along the piece by the object position, gives long flutes that start,
// stop, narrow and deepen (dark, cut in by the bump) and fibres finer still; the tint's fraction is the field's
// convexity, so ridges and knobs bleach toward wood and hollows sink to woodDark by the mesh's occlusion, as sun,
// salt and sand wear the exposed wood pale and leave the recesses dark (Feist and Hon, "Chemistry of Weathering and
// Protection", in Rowell, "The Chemistry of Solid Wood", 1984). Large soft patches of grey weathering and of warm
// stain (barkAccent), a cool cast on the faces to the sky, and no sheen: dead matt.
const driftBranch = /* glsl */ `} else if (fwCode == 14) {
  vec2 q = vFwUv;
  float rid = clamp((vFwTint - 1.4) * 25.0, 0.0, 1.0), up = normalize(vFwN).y, qw = length(fwidth(q)) + 1e-5;
  float gn = fwFbm(vec3(q * 22.0, 0.0) + P * 2.2), gw = 0.1 + fwidth(gn), gr = pow(1.0 - smoothstep(0.0, gw, abs(gn - 0.5)), 2.0) * smoothstep(0.3, 0.6, fwNoise(vec3(q * 7.0, 1.0) + P * 1.3)) * fwFade(qw * 25.0);
  float g2 = fwNoise(vec3(q * 110.0, 5.0) + P * 6.0), gr2 = (1.0 - smoothstep(0.0, 0.05 + fwidth(g2), abs(g2 - 0.5))) * fwFade(qw * 150.0) * 0.6;
  float fb = (fwNoise(vec3(q * 400.0, 2.0) + P * 9.0) - 0.5) * fwFade(qw * 400.0), wx = fwFbm(P * 2.5 + 3.0), st = smoothstep(0.55, 0.75, fwFbm(P * 3.0 + 9.0));
  col = mix(uBark, uWood, clamp(0.3 + 0.7 * rid + 0.2 * up + 0.6 * (wx - 0.5), 0.0, 1.0));
  col = mix(col, vec3(dot(col, vec3(0.3, 0.55, 0.15))) * vec3(0.96, 0.98, 1.0), smoothstep(0.5, 0.7, wx) * 0.4);
  col = mix(col, uAccent, st * 0.55 * (1.0 - rid));
  col *= (1.0 + fb * 0.5) * (0.78 + 0.44 * fwNoise(vec3(q * 60.0, 4.0) + P * 3.0));
  col = mix(col, uWoodDark, clamp(max(gr, gr2) * uFlute * 0.9 + (1.0 - smoothstep(0.35, 0.95, vOcc)) * 0.4, 0.0, 1.0));
  col *= mix(vec3(1.0), vec3(0.96, 1.0, 1.06), max(up, 0.0) * 0.5);
  fwH = -(gr + gr2 * 0.4) * uFlute * 0.006 + fb * 0.0005;
  col *= 0.72;
  rough = 1.0;
`;
const driftPars = /* glsl */ `
uniform vec3 uAccent;
uniform float uFlute;
`;
const driftTail = /* glsl */ `
#ifdef FW_DRIFT
if (fwCode == 14) { reflectedLight.directSpecular *= 0.1; reflectedLight.indirectSpecular *= 0.2; }
#endif
`;

/** The solid material for a rock, log or mushroom recipe's stone, wood and fungus surfaces. `scan`: a loaded stone
 * pack (loadBarkPack on a rock pack's name), read in place of the procedural stone. Not in the wind. */
export function createSolidMaterial(recipe: Recipe, scan?: BarkTextures<THREE.Texture> | null) {
  if (gpuHooks.solid) return gpuHooks.solid(recipe, scan) as never; // (WebGPU: the TSL material, gpu-hooks.ts)
  const su = recipe.surface as Recipe['surface'] & Record<string, string | number | undefined>, st = recipe.structure as unknown as Record<string, number>;
  const c = (k: string, d: string) => new THREE.Vector3(...linearRgb(su[k] as string | undefined, d));
  const pack = scan ? ROCK_PACK[String(su.barkPack)] : undefined;
  const rock = linearRgb(su.rock as string | undefined, '#77736b');
  const dip = ['outcrop', 'wall'].includes(String(st.form)) ? (st.dip ?? 0) * Math.PI / 180 : 0;
  const own = {
    uRock: { value: c('rock', '#77736b') }, uRockDark: { value: c('rockDark', '#3e3a34') }, ...mossUniforms(recipe),
    uWood: { value: c('wood', '#c9a676') }, uWoodDark: { value: c('woodDark', '#5a3e27') }, uBark: { value: c('bark', '#5b4636') },
    uCap: { value: c('cap', '#7a4a2a') }, uStem: { value: c('stem', '#e8dfcf') }, uGill: { value: c('gill', '#d9c9ad') }, uSpot: { value: c('spot', '#f3efe6') },
    // (how rotted a break is: core's log.ts reckons the same number from the hollow and the moss)
    uRot: { value: Math.max(0, Math.min(1, (st.hollow ?? 0) * 1.2 + (Number(su.moss ?? 0) - 0.35) * 2.5)) },
    uLichen: { value: Number(su.lichen ?? 0) }, uHeart: { value: Number(su.heart ?? 0.6) },
    uWeather: { value: Math.min(1, Number(su.moss ?? 0) * 1.4 + Number(su.lichen ?? 0)) },
    uSaw: { value: new THREE.Vector2(Math.cos(recipe.seed || 0) * 4, Math.sin(recipe.seed || 0) * 4) },
    uRings: { value: Math.max(8, (st.radius ?? st.host ?? 0.2) * 200) },
    // (a stone's own tone within a heap, bed or wall: rock.ts's tint fraction, by tintVary; the bedding plane's normal,
    // tilted by an outcrop's or wall's dip about z as rock.ts tilts the beds, so strata follow it)
    uTintVary: { value: st.tintVary ?? 0 }, uDip: { value: new THREE.Vector3(-Math.sin(dip), Math.cos(dip), 0) },
    uCrown: { value: st.crown ?? 0 }, uCrownC: { value: c('crown', '#6a4a30') }, uAgeing: { value: st.ageing ?? 0 }, uZones: { value: st.zones ?? 0 }, uAged: { value: c('aged', '#5a4632') },
    uHym: { value: ['gills', 'ridges', 'pores', 'smooth'].indexOf(String(st.hymenium)) }, uStemS: { value: ['smooth', 'fibres', 'net', 'scales'].indexOf(String(st.stemSurface ?? 'fibres')) }, uSpots: { value: st.spots ?? 0 }, uSpotScale: { value: 11 / Math.max(0.004, st.capSize ?? 0.05) },
    // (round 25: a glassy stone's gloss, a scoria's vesicles, colour bands along the bedding in rock, rockDark and
    // band, and crustose lichen patches; each 0 by default, which leaves the stone as it was)
    uGloss: { value: Number(su.gloss ?? 0) }, uPits: { value: Number(su.pits ?? 0) }, uBands: { value: Number(su.bands ?? 0) }, uCrust: { value: Number(su.crust ?? 0) }, uBand: { value: c('band', '#d9c3a0') },
    uStrata: { value: st.strata ?? 0 }, uGills: { value: st.gills ?? 24 }, uSeed: { value: ((recipe.seed || 0) * 0.618034) % 1 * 50 },
    uScanTint: { value: new THREE.Vector3(...(pack ? pack.mean.map((m, i) => Math.min(2.5, Math.max(0.4, rock[i] / m))) : [1, 1, 1])) },
    uScanScale: { value: pack?.metres ?? 1 }, uSC: { value: scan?.color ?? null }, uSD: { value: scan?.data ?? null },
  };
  // (glow: only a mushroom's, only above 0; its uniforms, text and key added then and not otherwise)
  const glow = recipe.kind === 'fungus' ? Math.max(0, Math.min(1, Number(su.glow ?? 0))) : 0;
  // (crystals: only a rock of form crystals or druse; its uniforms, text and key added then and not otherwise)
  const gem = recipe.kind === 'rock' && (st.form as unknown === 'crystals' || st.form as unknown === 'druse');
  // (driftwood: only a log of form driftwood; its uniforms, text and key added then and not otherwise)
  const drift = recipe.kind === 'log' && st.form as unknown === 'driftwood';
  if (drift) Object.assign(own, { uAccent: { value: c('barkAccent', '#8a6a4a') }, uFlute: { value: Math.max(0, Math.min(1, st.flutes ?? 0.6)) } });
  if (gem) Object.assign(own, { uCrystal: { value: Math.max(0, Math.min(1, Number(su.crystal ?? 0.8))) }, uFoot: { value: c('crystalFoot', '#f2eef6') }, uMatrix: { value: c('matrixRock', '#6f665c') } });
  if (glow > 0) Object.assign(own, { uGlow: { value: glow }, uGlowC: { value: c('glowColour', '#7dffb0') }, uGlowOn: { value: Math.max(0, ['gills', 'spots', 'cap', 'stem', 'all'].indexOf(String(su.glowOn ?? 'gills'))) } });
  // (snow, glsl/snow.ts: a cap on what faces the sky, its edge broken by the grit noise in world space; only above 0)
  const snow = (recipe.snow ?? 0) > 0 ? '-snow' : '';
  Object.assign(own, snowUniforms(recipe.snow));
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0, side: recipe.kind === 'rock' ? THREE.FrontSide : THREE.DoubleSide });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, own);
    sh.vertexShader = `${pars}\nattribute float occlusion;\nattribute float tint;\n` + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
vFwObj = position; vFwON = normal; vFwUv = uv; vFwTint = tint; vOcc = occlusion;
vec4 fwW = vec4(position, 1.0); vec3 fwN = normal;
#ifdef USE_INSTANCING
fwW = instanceMatrix * fwW; fwN = mat3(instanceMatrix) * fwN;
#endif
vFwW = (modelMatrix * fwW).xyz; vFwN = normalize(mat3(modelMatrix) * fwN);`);
    let gb = glow > 0 ? body.replace('col = mix(col, uSpot * (0.9 + 0.1 * n1), spot);', '$&\n    fwSpotM = spot;') + glowTail : body;
    if (gem) gb = gb.replace('} else if (fwCode == 0) {', crystalBranch + '} else if (fwCode == 0) {');
    if (drift) gb = gb.replace('} else if (fwCode == 0) {', driftBranch + '} else if (fwCode == 0) {');
    sh.fragmentShader = (pack ? '#define FW_SCAN\n' : '') + (glow > 0 ? '#define FW_GLOW\n' : '') + (gem ? '#define FW_CRYSTAL\n' : '') + (drift ? '#define FW_DRIFT\n' : '') + pars + sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + fpars + (glow > 0 ? glowPars : '') + (gem ? crystalPars : '') + (drift ? driftPars : ''))
      .replace('#include <map_fragment>', gb)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = rough;')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = fwUnder > 1.2 ? normalize(vNormal) : fwBump(normal, fwH);')
      .replace('#include <aomap_fragment>', occlusionFragment + '\nreflectedLight.directDiffuse *= 1.0 - min(0.9, 0.6 * fwUnder); reflectedLight.directSpecular *= max(0.0, 1.0 - 0.8 * fwUnder);\n#include <aomap_fragment>' + (gem ? crystalTail : '') + (drift ? driftTail : ''));
    if (snow) sh.fragmentShader = addSnow(sh.fragmentShader, 'fwSnowLay(fwSnow(fwN.y, fwNoise(vFwW * 5.0) * 0.6 + fwNoise(vFwW * 19.0) * 0.4), diffuseColor.rgb, roughnessFactor, totalEmissiveRadiance);');
  };
  m.customProgramCacheKey = () => `foliage-solid-m4${pack ? '-scan' : ''}${glow > 0 ? '-glow' : ''}${gem ? '-crystal' : ''}${drift ? '-drift' : ''}${snow}`;
  return m;
}

/** Loads a stone pack's two maps (assets/rock/<name>/) for a rock recipe; `bark` is the folder of bark packs, whose
 * sibling rock/ holds them (so a page that loads bark packs by name loads stone the same way). */
export function loadRockPack(barkUrl: string, name: string, small: boolean): Promise<BarkTextures<THREE.Texture>> {
  const base = `${barkUrl.replace(/\/$/, '').replace(/[^/]*$/, 'rock')}/${name}/`, l = new THREE.TextureLoader();
  return Promise.all([small ? 'color-512.jpg' : 'color.webp', 'data.jpg'].map((f) => l.loadAsync(base + f))).then(([color, data]) => {
    for (const t of [color, data]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; }
    color.colorSpace = THREE.SRGBColorSpace;
    // (no normal map: the shader turns the height into one; the bark-pack shape wants the slot filled)
    return { color, normal: data, data };
  });
}
