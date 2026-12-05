// Bark shading, as GLSL text spliced into three.js's MeshStandardMaterial by ../materials.ts. Written for this
// project; no code copied. There is no texture: the bark's height is a function, worked out per pixel.
//
//  - Scales split: the trunk's large form (flutes, buttress roots, bulges, burls, twist) is geometry (core tree.ts);
//    everything from a ridge down is shaded here.
//  - Trunk space: q.x counts pattern cells round the stem (u × K, K a whole number per stem from its girth, so the
//    pattern meets itself at u = 0/1 and there is no seam), sheared round with height by the grain's lean (the
//    trunk's twist), and q.y counts cells along (metres / barkScale). Every noise repeats a whole number of times
//    round, so nothing tiles and nothing seams.
//  - Height per bark kind (FW_BARK), each in several octaves (ridges or plates, cross-cracks, fibrous grain, pores),
//    the fine ones fading out by the pixel's footprint so they never shimmer. Built from value noise and Worley's
//    cellular basis (Worley, "A Cellular Texture Basis Function", SIGGRAPH 1996): the distance to a cell's edge
//    taken as the distance to the bisector with the second-nearest feature point; ridged furrows in the sense of
//    Musgrave's ridged multifractal (Ebert, Musgrave, Peachey, Perlin and Worley, "Texturing and Modeling: A
//    Procedural Approach", 3rd ed., 2003, ch. 16). Hash: pcg2d from Jarzynski and Olano, "Hash Functions for GPU
//    Rendering", JCGT 9(3), 2020.
//  - Relief: parallax occlusion mapping with a linear search and binary refinement (Policarpo, Oliveira and Comba,
//    "Real-Time Relief Mapping on Arbitrary Polygonal Surfaces", I3D 2005; Tatarchuk, "Dynamic Parallax Occlusion
//    Mapping with Approximate Soft Shadows", I3D 2006): steps follow the relief's depth in pixels (none far away, at
//    most uBarkSteps near: 20 on desktop, 0 on phones, which shade the normal alone), the ray's slant limited (Welsh,
//    "Parallax Mapping with Offset Limiting", 2004) and the depth faded toward the outline. Then a short march toward
//    each light from the hit: the furrows on the side away from it fall into crisp shadow.
//  - With a scanned pack (FW_SCAN, see the scan block below), the height, normal, colour, roughness and occlusion come
//    from the pack's maps instead, hex-tiled so the tile's repeat does not show; the march, the furrow shadows, the
//    weathering and the lichen are shared. The march ends by interpolating between its last two steps (no slices).
//  - The normal from the height's finite differences at the displaced point (the step the pixel's footprint, so it
//    filters), applied as a surface gradient on a frame from screen derivatives (Mikkelsen, "Bump Mapping
//    Unparametrized Surfaces on the GPU", 2010). Ambient occlusion from height; roughness high (bark is matte).
//  - Colour: ridge top, flank and deep crack by height, each ridge or plate its own hue, then weathering (sun-bleached
//    grey on the side toward the sky, a damp dark and algae-green foot), lichen crusts with scalloped edges and their
//    own small relief, and a cap on the albedo so nothing blows out.

import { mossPars } from './moss';

/** Vertex declarations, after `#include <common>`. */
export const barkVertexPars = /* glsl */ `
attribute float occlusion;
attribute vec4 bark;     // ring radius (m), the plant's thickest girth radius (m), stem random, stem girth radius (m)
attribute vec4 barkJoint; // on a collar: the parent's u, v (m, shifted), girth radius (m), share (see bark.ts)
uniform float uBarkScale; // recipe surface.barkScale: a pattern cell (m)
uniform float uBarkTan;   // the grain's lean from the stem's axis, as a tangent
uniform float uBarkGrow, uBarkSeed; // how much coarser the pattern grows with girth; the plant's own random
varying float vBarkCell;  // the pattern cell on this stem (m)
varying float vOcc;
varying vec2 vBarkQ;      // trunk space (see the top of glsl/bark.ts)
varying vec4 vBarkStem;   // the bark attribute
varying vec4 vBarkRest;   // rest position (plant frame) and metres along (shifted by the stem's random)
varying vec4 vBarkJ;      // on a collar: the parent's trunk space (xy), its girth radius, its share
varying float vBarkJv;    // on a collar: the parent's metres along (shifted by its random)
varying vec3 vBarkObjN;   // rest normal (plant frame)
varying float vBarkUnit;  // view-space units per metre of the plant (the stage scales it to fit)
`;
/** Vertex body, after `#include <begin_vertex>` and before the wind. */
export const barkVertex = /* glsl */ `
{
  vOcc = occlusion;
  // (the cell grows with the girth of the plant's trunk, not of each stem: old trunks have coarser bark, and their
  // limbs wear the same bark at the same size in metres, its relief tapering with their radius, not a finer print)
  // (T-873: where the grain leans steeply (a furrowed trunk twisted past about 40 degrees), shearing the pattern round
  // would squash each ridge across and stretch it along by the lean's cosine, into level streaks: fewer cells round
  // and shorter ones along by the same cosine keep the ridges their own shape)
  float cg = 1.0;
#if FW_BARK == 0
  cg = mix(1.0, inversesqrt(1.0 + uBarkTan * uBarkTan), smoothstep(0.8, 1.1, abs(uBarkTan)));
#endif
  float rg = max(bark.w, 0.002), cs = uBarkScale * clamp(1.0 + uBarkGrow * (max(bark.y, rg) - 0.12) / 0.25, 1.0, 2.2), K = clamp(floor(6.2832 * rg * cg / cs + 0.5), 1.0, 255.0);
  // (each plant reads its pattern from its own place, so trees sharing a scan do not show the same knot; each stem
  // from its own stretch along (stemShift in bark.ts))
  float sy = fract(uBarkSeed * 7.13) * 53.0, v = uv.y + 3.7 * floor(bark.z * 97.0);
  // (a collar's parent: its trunk space, by the same rule, from its own coordinates and girth)
  float rp = max(barkJoint.z, 0.002), Kp = clamp(floor(6.2832 * rp * cg / cs + 0.5), 1.0, 255.0);
#ifdef FW_SCAN
  // (a scan: its tile square, at its own size, but no more than 2.5 times the stem's girth round, so on a thin stem
  // the scan shrinks with it; round, the tile need not fit a whole number of times: see scanTiles)
  vBarkQ = vec2(K * (uv.x + uBarkTan * v / (6.2832 * max(rg, 0.03)) + uBarkSeed), v / min(cs * cg, 15.708 * rg) + sy);
  vBarkJ = vec4(Kp * (barkJoint.x + uBarkTan * barkJoint.y / (6.2832 * max(rp, 0.03)) + uBarkSeed), barkJoint.y / min(cs * cg, 15.708 * rp) + sy, barkJoint.zw);
#else
  vBarkQ = vec2(K * (uv.x + uBarkTan * v / (6.2832 * max(rg, 0.03)) + 7.0 * uBarkSeed), v / (cs * cg) + 7.0 * sy);
  vBarkJ = vec4(Kp * (barkJoint.x + uBarkTan * barkJoint.y / (6.2832 * max(rp, 0.03)) + 7.0 * uBarkSeed), barkJoint.y / (cs * cg) + 7.0 * sy, barkJoint.zw);
#endif
  vBarkJv = barkJoint.y;
  vBarkStem = bark;
  vBarkCell = cs;
  vBarkRest = vec4(position, v);
  vBarkObjN = normal;
  vBarkUnit = length(modelViewMatrix[0].xyz);
#ifdef USE_INSTANCING
  vBarkUnit *= length(instanceMatrix[0].xyz);
#endif
}
`;

/** Shared noise: hash, periodic value noise, periodic Worley cells, the footprint fade. */
const noise = /* glsl */ `
uint fwU(uvec2 v) {
  v = v * 1664525u + 1013904223u; v.x += v.y * 1664525u; v.y += v.x * 1664525u; v ^= v >> 16u;
  v.x += v.y * 1664525u; v.y += v.x * 1664525u; v ^= v >> 16u; return v.x ^ v.y;
}
// (a lattice point's random number(s); x wraps every per)
uint fwC(vec2 c, float per) { return fwU(uvec2(ivec2(vec2(mod(c.x, per), c.y)) + 8192)); }
float fwH(vec2 c, float per) { return float(fwC(c, per)) / 4294967296.0; }
vec2 fwH2(vec2 c, float per) { uint h = fwC(c, per); return vec2(float(h & 65535u), float(h >> 16u)) / 65536.0; }
float fwN(vec2 p, float per) {
  vec2 i = floor(p), f = p - i; f *= f * (3.0 - 2.0 * f);
  return mix(mix(fwH(i, per), fwH(i + vec2(1.0, 0.0), per), f.x), mix(fwH(i + vec2(0.0, 1.0), per), fwH(i + 1.0, per), f.x), f.y);
}
vec2 gVn; // (from fwV: the offset from p to its cell's feature point)
float gVid2, gId2, gW, gVd; // (from fwV: the second-nearest cell's random; how far the line to it points up the stem)
// Worley cells, wrapping every per round: distance to the cell's edge, to its point, its random, and how upright
// the line to the next point is (1: that neighbour is straight above or below, the edge between them level).
vec4 fwV(vec2 p, float per, float jit) {
  vec2 i = floor(p), f = p - i, a = vec2(9.0), b = vec2(9.0);
  float d1 = 99.0, d2 = 99.0, id = 0.0, id2 = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(float(x), float(y)), h = fwH2(i + g, per), r = g + 0.5 + jit * (h - 0.5) - f;
    float d = dot(r, r);
    if (d < d1) { d2 = d1; b = a; id2 = id; d1 = d; a = r; id = h.x; } else if (d < d2) { d2 = d; b = r; id2 = h.x; }
  }
  gVn = a; gVid2 = id2;
  vec2 n = normalize(b - a);
  gVd = n.y;
  return vec4(dot(0.5 * (a + b), n), sqrt(d1), id, abs(n.y));
}
float gK, gFp, gY, gId, gEdge, gEdge2, gMark, gLip, gUnder, gLich, gRho;
// (the stem's girth radius and its unmarched trunk-space point, its screen gradients, a scan's tile size, and the
// normal's depth: see barkSpace and barkSurface)
vec2 gBarkD1, gBarkD2, gBarkQ0;
float gBarkRg, gTileX, gTileY, gBarkDn, gBarkL, gJs = 1.0, gChv;
// (an octave of f cycles per cell kept while it is two or more pixels a cycle, faded out below that)
float fwF(float f) { return 1.0 - smoothstep(0.3, 0.6, gFp * f); }
`;

/** The scanned bark (FW_SCAN): a photogrammetry pack's colour, normal and data (height R, roughness G, occlusion B)
 * maps, read without visible repetition by hex-tiling (Heitz and Neyret, "High-Performance By-Example Noise using a
 * Histogram-Preserving Blending Operator", HPG 2018; Mikkelsen, "Practical Real-Time Hex-Tiling", JCGT 11(3), 2022):
 * trunk space is cut into a triangle grid, two vertices a tile; each vertex reads the tile at its own random offset,
 * and a pixel blends its triangle's three readings by barycentric weight, sharpened, then by height, so the higher
 * ridge wins (no ghosted double image). No rotation: bark's grain runs along the stem. The grid repeats a whole
 * number of times round (its hash wraps every 2K), so there is no seam at u = 0/1. All reads use textureGrad with the
 * pixel's own footprint: the offsets jump at triangle edges, and the march reads in a loop. */
const scan = /* glsl */ `
uniform sampler2D uScanColor, uScanNormal, uScanData;
uniform float uScanSat;
// (per octave: the triangle's sharpened barycentric weights and its vertices' offsets; A the pixel's octave, C the
// next finer one. At the root flare and buttresses, where the stem is wider than its girth, the scan is read with
// twice or four times the tiles round, as the procedural bark is, the higher of two octaves winning between them.)
vec3 gSBa, gSBc, gSW;
float gSX; // (texture tiles per unit of q round: the stem's girth over the tile's width, which need not be whole)
vec2 gSA0, gSA1, gSA2, gSC0, gSC1, gSC2, gSo0, gSo1, gSo2, gSdx, gSdy, gSq, gSd;
float gSm;
vec2 scanO(vec2 v, float per) { return fwH2(v, per) - vec2(floor(v.x / per) * 0.5 * per * gSX, 0.0); }
void tilesAt(vec2 p, float per, out vec3 B, out vec2 o0, out vec2 o1, out vec2 o2) {
  vec2 s = vec2(p.x - 0.57735027 * p.y, 1.15470054 * p.y), b = floor(s), f = s - b, v1, v2, v3;
  float z = 1.0 - f.x - f.y;
  if (z > 0.0) { B = vec3(z, f.y, f.x); v1 = b; v2 = b + vec2(0.0, 1.0); v3 = b + vec2(1.0, 0.0); }
  else { B = vec3(-z, 1.0 - f.y, 1.0 - f.x); v1 = b + 1.0; v2 = b + vec2(1.0, 0.0); v3 = b + vec2(0.0, 1.0); }
  B *= B * B;
  // (the triangle grid wraps a whole number of times round, the tile not: each wrap's vertices read the tile
  // shifted by what one turn round leaves over, so a reading meets itself at u = 0/1)
  o0 = scanO(v1, per); o1 = scanO(v2, per); o2 = scanO(v3, per);
}
void scanTiles(vec2 q) {
  gSm = clamp((log2(max(gRho, 1.0)) - 0.4) * 1.4, 0.0, 3.0);
  float s = exp2(floor(gSm));
  tilesAt(vec2(q.x * s, q.y) * 2.0, 2.0 * gK * s, gSBa, gSA0, gSA1, gSA2);
  tilesAt(vec2(q.x * s * 2.0, q.y) * 2.0, 4.0 * gK * s, gSBc, gSC0, gSC1, gSC2);
}
float scanH1(vec2 p, vec2 d, vec3 B, vec2 o0, vec2 o1, vec2 o2, out vec3 W) {
  vec2 dx = gSdx * d, dy = gSdy * d;
  vec3 h = vec3(textureGrad(uScanData, p + o0, dx, dy).r, textureGrad(uScanData, p + o1, dx, dy).r, textureGrad(uScanData, p + o2, dx, dy).r);
  W = B * exp2(14.0 * (h - max(max(h.x, h.y), h.z)));
  W /= W.x + W.y + W.z;
  return dot(W, h);
}
float barkH(vec2 q, float lod) {
  float s = exp2(floor(gSm)), f = fract(gSm);
  vec3 w;
  gSd = vec2(s * gSX, 1.0); gSq = q * gSd;
  float h = scanH1(gSq, gSd, gSBa, gSA0, gSA1, gSA2, gSW);
  gSo0 = gSA0; gSo1 = gSA1; gSo2 = gSA2;
  if (f > 0.02 && gSm < 3.0) {
    vec2 d = vec2(s * 2.0 * gSX, 1.0);
    float h2 = scanH1(q * d, d, gSBc, gSC0, gSC1, gSC2, w);
    if (h2 + 0.6 * (f - 0.5) > h + 0.6 * (0.5 - f)) { h = h2; gSd = d; gSq = q * d; gSW = w; gSo0 = gSC0; gSo1 = gSC1; gSo2 = gSC2; }
  }
  return h;
}
// (a map read where barkH last read the height, with its weights)
vec4 scanRead(sampler2D t) {
  vec2 dx = gSdx * gSd, dy = gSdy * gSd;
  return gSW.x * textureGrad(t, gSq + gSo0, dx, dy) + gSW.y * textureGrad(t, gSq + gSo1, dx, dy) + gSW.z * textureGrad(t, gSq + gSo2, dx, dy);
}
`;

// One height function per kind: barkH(q, lod) in 0 (deepest crack) .. 1 (outer surface); lod 0 leaves out the fine
// octaves (the march and the shadow), 1 keeps them. It also leaves what the colour needs in gId (the ridge's or
// plate's random), gEdge, gMark (dark mark), gLip (a lighter lip), gUnder (a dark undercut), gLich (lichen).
const kinds = /* glsl */ `
// (lichen crusts on the ridge tops: patches by value noise, scalloped by Worley cells, on the shaded side first)
float lichenAt(vec2 q, float h) {
  if (uLichen <= 0.0) return 0.0;
  float n = 0.6 * fwN(q * vec2(7.0, 2.6) + 3.0, 7.0 * gK) + 0.4 * fwN(q * vec2(16.0, 6.0) + 11.0, 16.0 * gK);
  vec4 s = fwV(q * vec2(50.0, 36.0) + 5.0, 50.0 * gK, 0.9);
  float side = dot(normalize(vBarkObjN), vec3(-0.55, 0.3, -0.78));
  return smoothstep(0.6, 0.625, n + 0.25 * uLichen + 0.1 * side + 0.06 * s.x - 0.12) * smoothstep(0.5, 0.72, h) * min(1.0, uLichen * 4.0) * mix(1.0, smoothstep(0.3, 0.45, fwN(q * vec2(70.0, 50.0) + 2.0, 70.0 * gK)), fwF(70.0));
}
#ifdef FW_SKIN
float gWd, gCr; // (how crowded the wrinkles are here, set in barkMain; how much of the point is in a crease)
#endif
#ifdef FW_SCAN
${scan}
#elif defined(FW_SKIN)
// Beech's skin (T-885), drawn here in place of the smooth scan, which was a blurred, sideways-smeared photograph: a
// matt pewter skin, near flat, its tone drifting in broad zones running up the stem, silvery to green-grey; and
// fine level wrinkles, each a few centimetres to a decimetre long and about a millimetre deep,
// sparse on the open bole and crowded under the limbs and at the foot (the "elephant skin" of compressed bark; Shigo,
// "A New Tree Biology", 1986). A wrinkle is the mid-level contour of value noise (Perlin, "An Image Synthesizer",
// SIGGRAPH 1985) stretched about 15:1 round, so it runs level and wanders, cut into lengths by a second, coarser
// noise; its octave fades out by the pixel's footprint (fwF), so it is crisp at a metre and does not shimmer far off.
// (Wrinkles first drawn as hashed line segments, one per cell, broke into dotted lines in the renders; the contour
// does not.) The marks (scars, chevrons, folds) are bchMk's; the lichen, streaks and algae are laid on in barkMain.
float barkH(vec2 q, float lod) {
  float K = gK, L = gBarkL;
  gId = fwN(q * vec2(2.0, 0.25), 2.0 * K); gEdge = 0.0; gMark = 0.0; gLip = 0.0; gUnder = 0.0; gLich = 0.0; gCr = 0.0;
  float h = 0.78 + 0.05 * (fwN(q * vec2(3.0, 1.2), 3.0 * K) - 0.5);
  if (lod > 0.5) {
    // (the wrinkles: the mid-level contour of value noise stretched about 15:1 round, so its lines run level and
    // wander, 2 to 10 cm long where a second, coarser noise lets them through: more under limbs and at the foot)
    float nx = max(1.0, floor(L / 0.14 + 0.5)), ny = L / 0.009, wn = 0.06;
    float n = fwN(q * vec2(nx, ny), nx * K) + 0.1 * (fwN(q * vec2(nx * 2.0, ny * 2.0) + 5.0, nx * 2.0 * K) - 0.5);
    // (each crease its own weight, by a third noise; few on the open bole, crowded under limbs and at the foot)
    float nm = max(1.0, floor(nx * 1.2 + 0.5)), m = smoothstep(0.74 - 0.45 * gWd, 0.86 - 0.45 * gWd, fwN(q * vec2(nm, ny * 0.4) + 7.0, nm * K));
    float wt = fwN(q * vec2(nm * 2.0, ny * 0.6) + 19.0, nm * 2.0 * K);
    gCr = (1.0 - smoothstep(0.0, wn * (0.5 + wt), abs(n - 0.5))) * m * (0.35 + 0.9 * wt) * fwF(ny);
    h -= 0.18 * gCr;
  }
  return h;
}
vec3 barkTone(float h) {
  vec3 g = vec3(dot(uBarkMid, vec3(0.3, 0.55, 0.15)));
  // (silver-grey to green-grey zones a hand or two wide and metres long, a tenth lighter or darker, so the drift shows
  // at the bole's distance)
  vec3 c = mix(g * vec3(0.86, 0.95, 0.8), g * vec3(1.0, 1.0, 0.96), smoothstep(0.2, 0.8, gId)) * (0.9 + 0.2 * gId);
  return 0.72 * c * (1.0 - 0.08 * gCr);
}
#elif FW_BARK == 5
// patchy (London plane, eucalyptus, crape myrtle, snow gum): the outer bark shed in irregular flakes, leaving a
// jigsaw of smooth patches, each its own age and so its own tone. Two layers of Worley cells (Worley 1996), both
// warped by value noise so the outlines wander, and ragged finely along them: the coarse layer the older plates, the
// finer one the fresh flakes lying over them (few low on the trunk, more higher up). Each patch a flake at its own
// level, the older the prouder, its edge a soft slope a few hundredths of a patch wide (no line drawn round it), so
// the relief march and the furrow shadow give each raised flake a soft shaded edge on the side away from the light;
// tones near one another, blending over the same slope, mottled within. Drawn from the trees themselves; no paper's
// method beyond Worley's cells.
// (a patch's level and tone by its random: the bark colour (olive, the oldest, proudest), a grey between it and the
// ridge tone, the accent (cream, freshly bared) and the deep colour lifted (tan, the youngest skin darkening); the four
// drawn toward their mean, so at a distance the trunk is mottled, not painted in camouflage)
// (T-879: the levels spread over most of the relief's depth, so a step between two patches is several millimetres,
// enough for the march and the furrow shadow to give each flake a wall: the bark colour (oldest) proudest, the cream
// (fresh) lowest)
// (T-881: the grey a little below the bark colour, not 0.78: the two are near one tone on a pale gum, and a step
// between them showed only as its shadow, a grey smear inside the white with no edge to own it)
float fwLv(float id) { float t = fract(id * 4.73); return t < 0.42 ? 0.9 : t < 0.66 ? 0.85 : t < 0.87 ? 0.5 : 0.64; }
vec3 fwTone(float id) {
  float t = fract(id * 4.73);
  // (T-861: the four drawn apart in hue, not only in lightness: the bark colour, a grey-green, the cream accent and a
  // salmon, so a pale gum's patches show; drawn only a little toward their mean)
  vec3 grey = mix(uBarkMid, vec3(dot(uBarkMid, vec3(0.3, 0.55, 0.15))) * vec3(0.92, 1.0, 0.88), 0.6) * 1.1;
  vec3 c = t < 0.42 ? uBarkMid : t < 0.66 ? grey : t < 0.87 ? uBarkAccent : uBarkAccent * vec3(1.04, 0.84, 0.74);
  return mix(c, 0.5 * (uBarkMid + uBarkAccent), 0.3);
}
// (T-873: three layers, so the patches run from hand-sized to forearm-long, longer along the trunk than round: the
// oldest, proudest plates (largest, grey, rough with fine vertical checking, their margin curled up a little), the
// middle layer of patches each at its own age, and holes in them where the bark has just come away, lowest, smooth,
// pale and a little glossy. Each step a few millimetres with a crisp edge, so the march lights one side of it and
// shades the other. A smooth-barked gum (barkRough under 0.2) is mostly one smooth skin with long ribbons shedding.)
float gOld;
float barkH(vec2 q, float lod) {
  float K = gK, rb = 1.0 - smoothstep(0.1, 0.2, uBarkRough);
  vec2 w = vec2(fwN(q * vec2(3.0, 1.2), 3.0 * K), fwN(q * vec2(3.0, 1.2) + 17.0, 3.0 * K)) - 0.5;
  w += 0.4 * (vec2(fwN(q * vec2(9.0, 4.0) + 5.0, 9.0 * K), fwN(q * vec2(9.0, 4.0) + 29.0, 9.0 * K)) - 0.5);
  // (the outline wanders finely at every distance: a thin ragged rim, not a smooth curve)
  float ra = 0.06 * (fwN(q * vec2(26.0, 14.0), 26.0 * K) - 0.5) + 0.035 * fwF(70.0) * (fwN(q * vec2(70.0, 40.0), 70.0 * K) - 0.5);
  // (the wall: steep near, as wide as the pixel's footprint far off, so it never aliases)
  float wa = max(0.03, 3.0 * gFp);
  vec4 a = fwV(q * vec2(5.0, mix(2.2, 0.7, rb)) + w * 1.3, 5.0 * K, 1.0);
  float a2 = gVid2, ea = a.x + ra, sa = smoothstep(0.0, wa, ea);
  float h = mix(0.5 * (fwLv(a.z) + fwLv(a2)), fwLv(a.z), sa);
  // (the old plates: where the large cells' random is low; a gum's smooth skin where it is not high)
  float big = mix(0.35, 0.8, rb);
  vec4 g = fwV(q * vec2(2.0, 0.8) + vec2(0.0, 13.0) + w * 0.9, 2.0 * K, 1.0);
  float g2 = gVid2, eg = g.x + ra, tg = g.z < big ? (g2 < big ? 1.0 : smoothstep(0.0, wa, eg)) : 0.0;
  h = mix(h, 1.0, tg);
  // (the fresh holes: few low on the trunk, more higher up, none on a gum's ribbons; judged at the hole's own middle)
  vec4 b = fwV(q * vec2(9.0, 5.0) + vec2(0.0, 31.0) + w * 1.8, 9.0 * K, 1.0);
  float b2 = gVid2, eb = b.x + 1.4 * ra, yc = gY + gVn.y / 5.0 * vBarkCell, fresh = mix(0.12, 0.4, smoothstep(1.0, 7.0, yc)) * (1.0 - rb);
  float tb = b.z < fresh ? (b2 < fresh ? 1.0 : smoothstep(0.0, wa, eb)) : 0.0;
  h = mix(h, 0.4, tb);
  gId = a.z; gId2 = a2; gW = 0.5 + 0.5 * sa; gEdge = tb; gEdge2 = tg; gMark = 0.0; gLip = 0.0; gLich = 0.0;
  gOld = max(tg, smoothstep(0.82, 0.88, fwLv(a.z))) * (1.0 - tb);
  // (the foot of a wall: how close a point lies below a higher layer's edge, times that step's height. Not painted
  // on: it is taken as cavity, so it dims only the room's light (barkMain), and the furrow shadow does the rest)
  // (T-881: reaching out about as far as the step is high, as the sky a long wall hides from a point at its foot falls
  // off (half of 1 - d / sqrt(d^2 + H^2) of the hemisphere at distance d from a wall H high; here a smoothstep of
  // about that reach), stronger, so a flake's thickness still reads as a soft shade along its lower side where the
  // wall itself is under a pixel: one-sided, never a line)
  float ws = 6.0 * wa;
  gUnder = max(clamp(2.0 * (fwLv(a2) - fwLv(a.z)), 0.0, 1.0) * (1.0 - smoothstep(0.0, ws, ea)) * (1.0 - tg), tb * (1.0 - smoothstep(0.0, ws, eb))) * (1.0 - smoothstep(0.0, ws, eg) * tg);
  // (the old layer's margin curled up where it meets a lower one)
  float eo = mix(ea, eg, tg);
  h += 0.06 * gOld * smoothstep(0.0, wa, eo) * (1.0 - smoothstep(wa, 3.5 * wa, eo));
  if (lod > 0.5) {
    h += fwF(30.0) * 0.02 * (fwN(q * vec2(30.0, 14.0), 30.0 * K) - 0.5);
    // (the old bark's fine vertical checking and scale; the fresh bark bare)
    float ck = 1.0 - smoothstep(0.0, 0.07, abs(fwN(q * vec2(45.0, 3.0) + 9.0, 45.0 * K) - 0.5));
    h -= fwF(45.0) * 0.09 * gOld * ck;
    h += fwF(90.0) * 0.05 * gOld * (fwN(q * vec2(90.0, 50.0), 90.0 * K) - 0.5);
    gLich = lichenAt(q, h);
  }
  return mix(0.85, h, fwF(8.0));
}
vec3 barkTone(float h) {
  float m = fwN(gBarkQ * vec2(14.0, 6.0) + 3.0, 14.0 * gK), sk = fwN(gBarkQ * vec2(34.0, 2.0) + 21.0, 34.0 * gK);
  vec3 c = mix(mix(fwTone(gId2), fwTone(gId), gW), mix(uBarkMid, vec3(dot(uBarkMid, vec3(0.3, 0.55, 0.15))), 0.35), gEdge2);
  c = mix(c, uBarkAccent * 1.06, gEdge);
  // (mottled within each patch, with streaks along the trunk; the old layer darker in its checks)
  return c * (0.78 + 0.34 * m) * (0.85 + 0.3 * sk) * (1.0 - 0.25 * gOld * smoothstep(0.8, 0.6, h));
}
#elif FW_BARK != 1 && FW_BARK != 2
// furrowed (oak, maple; and, drawn without their scans, stringy (willow, juniper) and smooth (hazel, beech) at their
// own shallower depth: the strips and lenticels come with the packs): braided ridges, Worley cells stretched about 1:6 along the stem and warped so they split
// and merge; V furrows of 30-40% of the width with rounded shoulders; flat crowns cut by near-level cracks into
// blocks, each block a little higher or lower; on the crowns a crust of small scales, fibres 1:8, pores.
// charred (T-915): the same cells, nearer square (about 1:3 along, cut by cross-cracks at every segment), as wood burnt
// on the surface splits: char shrinks across the grain and along it, so the surface breaks into small rounded blocks
// ("alligator" char, as described in Babrauskas, "Ignition Handbook", 2003, and in fire-investigation practice).
// weathered (T-915, driftwood): long, narrow ridges and no cross-cracks, the hard latewood left standing where the soft
// earlywood between has worn away (differential erosion of the growth rings; Feist and Hon, "Chemistry of Weathering
// and Protection", in Rowell, "The Chemistry of Solid Wood", 1984).
#if FW_BARK == 6
#define FW_FX 9.0
#define FW_FY 3.0
#define FW_CC 0.0
#elif FW_BARK == 7
#define FW_FX 16.0
#define FW_FY 0.6
#define FW_CC 1.0
#define FW_SB 0.0
#define FW_DS 0.0
#define FW_WF 0.4
#else
#define FW_FX 14.0
#define FW_FY 1.6
#define FW_CC 0.3
#endif
#ifndef FW_SB
#define FW_SB 0.12
#endif
#ifndef FW_DS
#define FW_DS 0.7
#define FW_WF 0.15
#endif
float barkH(vec2 q, float lod) {
  float K = gK;
  vec2 w = vec2(fwN(q * vec2(4.0, 0.8), 4.0 * K), fwN(q * vec2(4.0, 0.8) + vec2(0.0, 41.0), 4.0 * K)) - 0.5;
  w += 0.5 * (vec2(fwN(q * vec2(12.0, 2.4), 12.0 * K), fwN(q * vec2(12.0, 2.4) + 13.0, 12.0 * K)) - 0.5);
  vec2 p = vec2(q.x * FW_FX + 3.0 * w.x, q.y * FW_FY + 0.6 * w.y);
  vec4 r = fwV(p, FW_FX * K, 0.9);
  float wf = FW_WF + 0.1 * uBarkRough, x = clamp(r.x / wf, 0.0, 1.0), h = 1.0 - (1.0 - x) * (1.0 - x) * (1.0 - x);
  vec4 r2 = fwV(vec2(p.x * 2.0, p.y * 1.5 + 17.0), 2.0 * FW_FX * K, 0.85);
  h = min(h, 1.0 - FW_DS * smoothstep(0.45, 0.62, fwN(q * vec2(5.0, 0.7) + 9.0, 5.0 * K)) * (1.0 - smoothstep(0.0, wf * 1.1, r2.x)));
  // (cross-cracks: a few level, jagged cuts across each ridge's crown, at the ridge's own spacing and phase)
  float fc = 3.0 + floor(4.0 * fract(r.z * 13.7)), bandY = q.y * fc + r.z * 7.0 + 0.5 * w.x + 0.12 * fwN(q * vec2(30.0, 4.0), 30.0 * K);
  float band = abs(fract(bandY) - 0.5) * 2.0, seg = floor(bandY);
  float crown = smoothstep(0.5, 1.0, h);
  h -= crown * (0.6 * (1.0 - smoothstep(0.04, 0.12, 1.0 - band)) * step(FW_CC, fract(seg * 0.618 + r.z)) + FW_SB * (fract(seg * 0.37 + r.z * 3.1) - 0.5));
  vec4 c = vec4(0.0, 0.0, fract(seg * 0.37 + r.z * 3.1), 0.0);
  gId = r.z; gEdge = c.z; gMark = 0.0; gLip = 0.0; gUnder = 0.0; gLich = 0.0;
  if (lod > 0.5) {
    float n = fwN(q * vec2(40.0, 12.0), 40.0 * K);
    h -= fwF(40.0) * (0.16 * crown + 0.05) * (FW_SB / 0.12) * (1.0 - abs(2.0 * n - 1.0));
    h += fwF(64.0) * 0.09 * (fwN(q * vec2(64.0, 8.0), 64.0 * K) - 0.5);
    h += fwF(140.0) * 0.05 * (fwN(q * vec2(140.0, 110.0), 140.0 * K) - 0.5);
    gLich = lichenAt(q, h);
    h += gLich * 0.05 * (0.6 + fwN(q * vec2(90.0, 70.0), 90.0 * K));
  }
  return mix(0.6, 0.04 + 0.96 * h, fwF(16.0));
}
vec3 barkTone(float h) {
#if FW_BARK == 6
  // (char black, block tops a little lifted; grey-white ash in the cracks and a few flecks; here and there a patch where
  // the char has flaked off and the wood shows, barkAccent)
  vec2 q = gBarkQ;
  vec3 k = mix(uBarkDeep, uBarkMid, smoothstep(0.3, 0.85, h)) * (0.8 + 0.4 * fract(gId * 7.31));
  k = mix(k, vec3(0.2, 0.19, 0.18), max(1.0 - smoothstep(0.1, 0.25, h), smoothstep(0.88, 0.92, fwN(q * vec2(40.0, 30.0), 40.0 * gK))) * smoothstep(0.5, 0.7, fwN(q * vec2(6.0, 2.0) + 5.0, 6.0 * gK)));
  return mix(k, uBarkAccent * (0.6 + 0.6 * h), smoothstep(0.8, 0.84, fwN(q * vec2(3.0, 1.0) + 9.0, 3.0 * gK)) * smoothstep(0.4, 0.7, h));
#endif
  vec3 c = mix(uBarkDeep * 0.6, uBarkMid, smoothstep(0.2, 0.68, h));
  c = mix(c, uBarkTop, smoothstep(0.66, 0.98, h));
  c *= 0.78 + 0.44 * fract(gId * 7.31) * (0.6 + 0.4 * gEdge);
  return mix(c, uBarkAccent * (0.7 + 0.5 * gEdge), smoothstep(0.6, 0.9, fract(gId * 3.7 + gEdge * 0.4)) * 0.55 * smoothstep(0.55, 0.9, h));
}
#elif FW_BARK == 1
// plated (pine, spruce): layered flakes. Three overlapping layers of Worley cells, each finer than the one under
// it, elongated 1:2.5 along the stem; every cell a thin flat plate at its own height, terraced in contour steps
// toward its middle; outlines ragged (the edge distance warped by noise); a light lip on each step's edge and a
// dark undercut just outside a plate lying over a lower one; deep fissures where the bottom layer parts.
// As on a Scots pine, by height above the ground (low: 1 at the foot, 0 from about 6 m): the lower trunk thick plates
// with wide, deep dark gaps between them, turning higher up to thin papery flakes, shallow and orange (see barkTone).
float barkH(vec2 q, float lod) {
  float K = gK, low = 1.0 - smoothstep(1.5, 6.0, gY);
  vec2 w = vec2(fwN(q * vec2(6.0, 2.0), 6.0 * K), fwN(q * vec2(6.0, 2.0) + vec2(0.0, 23.0), 6.0 * K)) - 0.5;
  float h = 0.03 + 0.06 * fwN(q * vec2(16.0, 6.0), 16.0 * K) - 0.03 * low, win = -1.0, up1 = 9.0, up2 = 9.0;
  gId = 0.0; gEdge = 0.0; gMark = 1.0; gLip = 0.0; gUnder = 0.0; gLich = 0.0;
  for (int L = 0; L < 3; L++) {
    float fl = float(L);
    vec2 f = L == 0 ? vec2(2.0, 0.8) : L == 1 ? vec2(3.0, 1.2) : vec2(5.0, 2.0);
    vec2 p = q * f + vec2(0.0, 37.0 * fl) + w * vec2(1.3, 0.7) * (1.0 - 0.2 * fl);
    vec4 v = fwV(p, f.x * K, 0.9);
    float e = v.x + (L == 0 || lod > 0.5 ? 0.16 * (fwN(p * 5.0, 5.0 * f.x * K) - 0.5) : 0.0);
    float t = e - (L == 0 ? 0.06 + 0.08 * uBarkRough + 0.025 * low : 0.03);
    // (upper flakes lie on the bottom plates, never over the fissures between them)
    bool on = L == 0 || (v.z < (L == 1 ? 0.72 - 0.4 * low : 0.5 - 0.4 * low) && win >= 0.0);
    if (on && t > 0.0) {
      float st = t * 6.0, ph = 0.3 + 0.24 * fl + 0.04 * v.z + 0.06 * min(floor(st), 1.0);
      if (ph > h) { h = ph; win = fl; gId = v.z + fl; gEdge = smoothstep(0.75, 1.0, fract(st)) * step(st, 1.0); gMark = 0.0; gLip = (1.0 - smoothstep(0.0, 0.3, fract(st))) * step(st, 1.0); }
    }
    if (on && t <= 0.0) { if (L == 1) up1 = -t; if (L == 2) up2 = -t; }
  }
  gUnder = 1.0 - smoothstep(0.0, 0.07, win < 0.5 ? min(up1, up2) : win < 1.5 ? up2 : 9.0);
  if (lod > 0.5) {
    h += fwF(40.0) * 0.03 * (fwN(q * vec2(40.0, 16.0), 40.0 * K) - 0.5) * (1.0 - gMark);
    h += fwF(110.0) * 0.025 * (fwN(q * vec2(110.0, 90.0), 110.0 * K) - 0.5);
    gLich = lichenAt(q, h);
    h += gLich * 0.04;
  }
  return mix(0.55, mix(0.5 + 0.5 * h, h, low), fwF(6.0));
}
vec3 barkTone(float h) {
  float r = fract(gId * 5.17), layer = floor(gId), low = 1.0 - smoothstep(1.5, 6.0, gY);
  vec3 c = mix(uBarkDeep * 0.5, uBarkDeep * 1.6 + uBarkMid * 0.3, smoothstep(0.05, 0.4, h));
  // (the outer plates weathered grey-pink, the lower, freshly bared ones toward the rust accent, each its own)
  c = mix(c, uBarkMid, smoothstep(0.4, 0.6, h));
  c = mix(c, uBarkTop, smoothstep(0.6, 0.95, h) * (0.4 + 0.6 * r) * (1.0 - 0.7 * low));
  c = mix(c, uBarkAccent * (0.6 + 0.5 * r), (1.0 - gMark) * smoothstep(0.7, 0.95, fract(gId * 2.3) + 0.1 * (2.0 - layer)) * 0.7);
  c *= 0.8 + 0.3 * r;
  c = mix(c, min(uBarkTop * 1.25, vec3(1.0)), gLip * 0.3 * (1.0 - gMark));
  // (low on the trunk the plate tops weathered toward grey-brown, the gaps near black; higher up the thin flakes the
  // accent's orange)
  c = mix(c, vec3(dot(c, vec3(0.4, 0.4, 0.2))) * vec3(1.08, 0.95, 0.86), low * 0.25 * smoothstep(0.35, 0.6, h));
  c *= 1.0 - 0.2 * low * (1.0 - smoothstep(0.08, 0.3, h));
  c = mix(c, uBarkAccent * (0.7 + 0.3 * r) * (0.8 + 0.3 * h), (1.0 - low) * 0.7);
  return c * (1.0 - 0.6 * gUnder) * (1.0 - 0.3 * gEdge);
}
#elif FW_BARK == 2
// papery (birch): smooth and pale, grey-cream patches; horizontal lenticel dashes, each sunk with a raised rough
// lip; large dark rough scars ("eyebrows" drooping either side, and diamonds), finely fissured inside; thin level
// peeling curls with a shadow line under them. (The dark fissured foot is drawn in barkMain, in the rest space.)
float barkH(vec2 q, float lod) {
  float K = gK;
  float h = 0.8 + 0.05 * (fwN(q * vec2(3.0, 0.5), 3.0 * K) - 0.5);
  gId = fwN(q * vec2(2.0, 0.7) + 5.0, 2.0 * K); gMark = 0.0; gLip = 0.0; gUnder = 0.0; gEdge = 0.0; gLich = 0.0;
  vec2 g = q * vec2(6.0, 20.0), i = floor(g);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 c = i + vec2(float(x), float(y)), hh = fwH2(c, 6.0 * K);
    if (hh.x > 0.05 + 0.6 * smoothstep(0.3, 0.75, fwN(q * vec2(2.0, 3.0) + 7.0, 2.0 * K))) continue;
    vec2 d = g - c - vec2(0.5, 0.5);
    float a = d.x / (0.2 + 0.75 * hh.y), b = d.y / ((0.13 + 0.9 * hh.x * hh.x) * max(0.25, 1.0 - a * a));
    float r = a * a + b * b + 0.5 * (fwN(g * vec2(3.0, 2.0), 18.0 * K) - 0.5), dash = 1.0 - smoothstep(0.7, 1.0, r);
    gMark = max(gMark, dash);
    // (T-881: raised about a millimetre, with a thin slit along the middle)
    h += dash * (0.24 - 0.3 * (1.0 - smoothstep(0.0, 0.35, abs(b))));
  }
  vec4 s = fwV(q * vec2(1.5, 1.0) + vec2(0.0, 61.0), 1.5 * K, 0.7);
  if (s.z < 0.62) {
    vec2 d = -gVn / vec2(1.5, 1.0);
    float rr = s.z < 0.4 ? abs(d.y + 0.5 * abs(d.x)) / (0.07 + 0.06 * s.z) + abs(d.x) / 0.34 : abs(d.x) / 0.2 + abs(d.y) / 0.13;
    rr += 0.9 * (fwN(q * vec2(16.0, 20.0), 16.0 * K) - 0.5) + 0.3 * (fwN(q * vec2(50.0, 50.0), 50.0 * K) - 0.5);
    float scar = 1.0 - smoothstep(0.8, 1.0, rr);
    if (scar > 0.0) {
      vec4 cr = fwV(q * vec2(24.0, 10.0), 24.0 * K, 0.9);
      h = mix(h, 0.2 + 0.55 * smoothstep(0.0, 0.18, cr.x) + 0.15 * fwN(q * vec2(60.0, 40.0), 60.0 * K), scar);
      gMark = max(gMark, scar);
    }
  }
  vec2 pg = q * vec2(3.0, 7.0), pi = floor(pg), ph = fwH2(pi + vec2(0.0, 300.0), 3.0 * K);
  if (ph.x < 0.55) {
    vec2 d = (pg - pi - 0.5) / vec2(3.0, 7.0);
    float ex = 1.0 - smoothstep(0.1 + 0.18 * ph.y, 0.12 + 0.18 * ph.y, abs(d.x) + 0.015 * fwN(q * vec2(40.0, 3.0), 40.0 * K));
    float y = d.y + 0.006 * fwN(q * vec2(30.0, 2.0), 30.0 * K);
    // (T-881: a horizontal tear: the skin above it curled outward into a rolled lip about a millimetre proud, lit on
    // top, and under the lip a gap a centimetre deep in the bark's range where the pink-tan inner bark shows, darkest
    // just under the lip, which the furrow shadow and the march shade as relief)
    float lip = smoothstep(-0.002, 0.003, y) * (1.0 - smoothstep(0.004, 0.01, y)), gap = smoothstep(-0.03, -0.022, y) * (1.0 - smoothstep(-0.004, -0.001, y));
    h += ex * 0.25 * lip;
    h = mix(h, 0.4, ex * gap);
    gLip = ex * lip; gUnder = ex * gap * smoothstep(-0.02, -0.004, y); gEdge = ex * gap;
  }
  // (T-881: the black chevrons hanging either side of old branch stubs (their colour in barkMain), in the relief:
  // sunk well below the white skin, their floor rough, cracked into Worley plates (Worley 1996), and the white skin
  // round them puckered down into them in short radial folds. gChv their mask, read in barkMain)
  float ang = q.x / K, mw = q.y * gBarkL;
  vec4 bv = fwV(vec2(ang * 3.0, mw * 1.2 + 9.0), 3.0, 0.7);
  vec2 bm = -gVn * vec2(2.1 * gBarkRg, 0.83);
  float ax = abs(bm.x), br = abs(bm.y + 0.55 * ax + 0.03) / (0.045 * (1.0 - ax / 0.2) + 1e-4), bo = gJs * smoothstep(0.025, 0.07, gBarkRg) * step(bv.z, 0.3) * step(ax, 0.19);
  gChv = bo * (1.0 - smoothstep(0.75, 1.0, br));
  h -= bo * 0.22 * (1.0 - smoothstep(1.0, 1.9, br)) * smoothstep(0.75, 1.0, br) * (0.55 + 0.45 * abs(2.0 * fwN(vec2(ang * 160.0, mw * 4.0), 160.0) - 1.0));
  if (gChv > 0.0) {
    vec4 cr = fwV(q * vec2(30.0, 12.0) + 3.0, 30.0 * K, 0.9);
    h = mix(h, 0.12 + 0.4 * smoothstep(0.0, 0.16, cr.x) + 0.1 * fwN(q * vec2(70.0, 50.0), 70.0 * K), gChv);
    gMark = max(gMark, gChv);
  }
  if (lod > 0.5) h += fwF(80.0) * 0.02 * (fwN(q * vec2(80.0, 60.0), 80.0 * K) - 0.5) * (1.0 + 2.0 * gMark);
  return mix(0.75, h, fwF(12.0));
}
vec3 barkTone(float h) {
  // (young wood: a birch's or aspen's shoots are dark red-brown and smooth for their first years, the white papery
  // periderm forming on stems from about 1-3 cm across (Rackham, "Woodlands", 2006); on thin stems the pale skin's
  // dark dashes otherwise break a few-pixel twig into a dotted line)
  float yg = 1.0 - smoothstep(0.004, 0.015, gBarkRg);
  gMark *= 1.0 - yg; gEdge *= 1.0 - yg; gUnder *= 1.0 - yg;
  vec3 c = mix(uBarkTop, uBarkAccent, smoothstep(0.35, 0.7, gId));
  c = mix(c, vec3(dot(c, vec3(0.33))) * 0.7, smoothstep(0.45, 0.8, fwN(gBarkQ0 * vec2(7.0, 2.0) + 31.0, 7.0 * gK)) * 0.65);
  c *= vec3(1.0, 0.98, 0.93) + vec3(0.0, 0.02, 0.07) * fwN(gBarkQ0 * vec2(3.0, 1.0) + 9.0, 3.0 * gK);
  c *= 0.88 + 0.12 * fwN(gBarkQ0 * vec2(10.0, 3.0), 10.0 * gK);
  c = mix(c, uBarkAccent * vec3(1.05, 0.8, 0.6), gEdge * 0.8);
  // (scars and dashes: near black in the fissures, a dark grey-brown on the ridges between them)
  c = mix(c, mix(uBarkDeep * 0.35, uBarkDeep + vec3(0.04, 0.036, 0.03) * (0.5 + fwN(gBarkQ * vec2(30.0, 20.0), 30.0 * gK)) * gMark, smoothstep(0.25, 0.5, h)), gMark);
  return mix(c * (1.0 - 0.55 * gUnder), uBarkAccent * vec3(0.42, 0.27, 0.2), yg);
}
#endif
`;

/** Fragment declarations, after `#include <common>`. */
export const barkFragmentPars = /* glsl */ `
varying float vOcc;
varying vec2 vBarkQ;
varying vec4 vBarkJ;
varying float vBarkJv;
varying vec4 vBarkStem;
varying vec4 vBarkRest;
varying vec3 vBarkObjN;
varying float vBarkUnit;
uniform float uBarkScale, uBarkDepth, uBarkSteps, uLichen, uBarkFoot, uBarkRough, uBarkCap, uBarkTan, uTwigDk;
uniform vec3 uBarkJoin; // how a collar meets its parent's bark (bark.ts barkJoin)
float gCg; // (the cells' shape under a steep grain, as the vertex shader's cg)
// (0, read from gl_FragCoord at the top of barkMain, so a compiler cannot know it: added to loop bounds it keeps the
// loops rolled, one copy of their body each, T-906)
int gZ;
#if FW_BARK == 3
#define FW_MK
#endif
#ifdef FW_SKIN
#define FW_SK 1
#else
#define FW_SK 0
#endif
varying float vBarkCell;
uniform vec3 uBarkTop, uBarkMid, uBarkDeep, uBarkAccent, uLichenA, uLichenB; // linear
uniform vec3 uScanTint; // (a scan: its colour times this, toward the recipe's bark colour)
vec3 gBarkN, gBarkGx, gBarkGy, gBarkNormal;
vec2 gBarkQ;
float gBarkH, gBarkD, gBarkSD, gBarkRgh, gBarkCav, gBarkOn;
${noise}
${mossPars}
${kinds}
// The height where the stem is much wider than its girth (the root flare, buttresses): the pattern read with twice
// or four times the cells round, so ridges keep their width instead of spreading; between two such octaves the
// higher of the two wins (crisp, as in height-based blending), so no band of mush.
#ifdef FW_SCAN
float barkHt0(vec2 q, float lod) { return barkH(q, lod); }
#else
// (the two octaves are read by one call in a loop of two, not two calls: a software renderer's compiler (SwiftShader)
// inlines every call, and barkHt is itself called from many places, so each call here cost a full copy of the height
// function at each of them; the loop's bound is not known to the compiler (gZ), so it is not unrolled back, T-906.
// s is a power of two, so (K * s) * 2 is K * (s * 2) exactly: the same numbers as two calls)
float barkHt0(vec2 q, float lod) {
  float m = clamp((log2(max(gRho, 1.0)) - 0.4) * 1.4, 0.0, 2.0), m0 = floor(m), f = m - m0, K = gK, F = gFp, s = exp2(m0);
  float h = 0.0, h2 = 0.0, i1 = 0.0, e1 = 0.0, k1 = 0.0, l1 = 0.0, u1 = 0.0, c1 = 0.0;
#ifdef FW_SKIN
  float c1sk = 0.0;
#endif
  bool two = f > 0.02 && m0 < 2.0;
  for (int o = 0; o < 2 + gZ; o++) {
    float so = o == 0 ? s : s * 2.0;
    gK = K * so; gFp = F * so;
    float hv = barkH(vec2(q.x * so, q.y), lod);
    if (o > 0) { h2 = hv; break; }
    h = hv;
    if (!two) break;
    i1 = gId; e1 = gEdge; k1 = gMark; l1 = gLip; u1 = gUnder; c1 = gLich;
#ifdef FW_SKIN
    c1sk = gCr;
#endif
  }
  if (two) {
#ifdef FW_SKIN
    // (beech's skin is level: the higher of the two would flip pixel by pixel between two sets of wrinkles, a dotted
    // line; its sparse wrinkles cross-fade instead)
    f = smoothstep(0.2, 0.8, f); gCr = mix(c1sk, gCr, f); gId = mix(i1, gId, f);
    gK = K; gFp = F;
    return mix(h, h2, f);
#endif
    if (h + 0.6 * (0.5 - f) >= h2 + 0.6 * (f - 0.5)) { gId = i1; gEdge = e1; gMark = k1; gLip = l1; gUnder = u1; gLich = c1; } else h = h2;
  }
  gK = K; gFp = F;
  return h;
}
#endif
// (moss: the relief raised to the moss's level where the mask is (furrows fill first), lowered a little beside it,
// with the moss's own fuzz; gMossT how much of the point is moss on top)
float gMossM, gMossT;
float mossFz(vec2 q) { return fwN(q * vec2(36.0, 30.0), 36.0 * gK) * 0.55 + fwN(q * vec2(120.0, 100.0), 120.0 * gK) * 0.45 * fwF(120.0); }
#ifdef FW_MK
// Smooth bark's marks in relief (T-881; beech's, worn by every smooth-barked stem thick enough), in metres at q, so
// the march, the furrow shadow and the normal shade them as they shade the bark itself. The relief's range is three
// times the scan's own depth (gDM metres from 0 to 1), the scan in the middle third, so there is room above it for a
// raised rim and below it for a sunken eye (barkHt).
//  - The scar where a branch was shed (one Worley cell in five round, Worley 1996): a lens, its eye sunk about 4 mm,
//    a rolled rim of callus about 3 mm proud round it, and above it the drooping chevron "eyebrows" raised 2.5 mm,
//    the branch bark ridge left as the stem grew past it (Shigo, "A New Tree Biology", 1986); below it a dark rain
//    track (colour only, gRain).
//  - Elephant-skin folds: level creases a few centimetres apart in short runs (the V of |2n - 1| on value noise, after
//    Musgrave's ridged noise in Ebert et al. 2003, ch. 16), 1 to 2 mm deep, deeper in the joint band under a limb and
//    at the foot, where the bark is compressed. Faded out where a crease would be under two pixels.
float gDM, gHb, gJb, gSft, gScar, gChev, gRain, gBarkHm;
float bchMk(vec2 q) {
  float ang = q.x / gK, mw = q.y * gBarkL, c = 6.2832 * gBarkRg, n2 = max(2.0, floor(c / 0.13 + 0.5)), n3 = max(3.0, floor(c / 0.25 + 0.5));
  float v = abs(2.0 * fwN(vec2(ang * n3, mw / 0.03) + 3.0, n3) - 1.0), m = smoothstep(0.35, 0.7, fwN(vec2(ang * n2, mw / 0.25) + 11.0, n2));
  float fold = (0.0012 + 0.0022 * max(gJb, gSft)) * (v - 1.0) * m * fwF(gBarkL / 0.03);
  vec4 sc = fwV(vec2(ang * 5.0, mw * 1.6), 5.0, 0.8);
  float on = smoothstep(0.025, 0.07, gBarkRg) * gJs * step(sc.z, 0.3) * smoothstep(0.0, 0.12, sc.x);
#ifdef FW_SKIN
  // Beech's scars (T-885): half as many, none on the root flare (a beech sheds its branches from the bole), each its own
  // from the cell's random: a tenth to a fifth of the trunk's width, tilted a little, its eye sunk and its rim raised
  // by its own amounts, the outline broken by two octaves of noise in the scar's own frame so it is puckered, not a
  // lens; the eyebrow a faint fold, one arm longer, fading in and out; below it a soft, uneven darkening that widens
  // and fades as the rain runs down (Shigo 1986, as above).
  on *= step(sc.z, 0.15) * smoothstep(0.5, 1.0, gY);
  float sid = sc.z / 0.15, k1 = fract(sid * 7.31), k2 = fract(sid * 3.17), k3 = fract(sid * 5.53), ta = 0.4 * (k1 - 0.5);
  float X = -gVn.x * c / 5.0, Y = ta * X - gVn.y / 1.6;
  float ew = c / mix(32.0, 60.0, k2), eh = ew * mix(0.4, 0.65, k3), sx = X / ew;
  vec2 sp = vec2(X, Y) / ew + 13.0 * sid;
  float sr = sx * sx + pow(Y / eh, 2.0) / max(0.05, 1.0 - sx * sx) + 0.4 * (fwN(sp * 5.0, 999.0) - 0.5);
  float rim = (sr - 0.8) / 0.25, eye = (-0.0025 * (0.5 + k1) * (1.0 - smoothstep(0.1, 0.8, sr)) + 0.002 * (0.6 + 0.8 * k3) * exp(-rim * rim));
  float arm = X > 0.0 ? mix(0.6, 1.4, k2) : mix(1.4, 0.6, k2), ax = abs(X) / (1.8 * ew * arm);
  float bd = (Y - 1.6 * eh + 0.4 * abs(X) + 0.3 * eh * (fwN(sp * 3.0 + 5.0, 999.0) - 0.5)) / (0.2 * eh * (1.0 - ax) + 1e-4);
  gChev = on * step(ax, 1.0) * max(0.0, 1.0 - bd * bd) * (1.0 - ax);
  gScar = on * (1.0 - smoothstep(0.5, 1.0, sr)) * (0.6 + 0.4 * fwN(sp * 20.0, 999.0));
  float dw = max(0.0, -Y), wd = ew * (0.5 + 2.5 * dw);
  gRain = on * step(Y, 0.0) * (1.0 - smoothstep(0.1, 1.0, abs(X + ew * (k1 - 0.5) * dw * 2.0) / wd)) * (1.0 - smoothstep(0.05, 0.4 + 0.5 * k2, dw)) * smoothstep(0.6, 1.0, sr) * (0.4 + 0.6 * fwN(sp * 2.0 + 3.0, 999.0));
  return fold + on * eye + 0.0012 * gChev;
#else
  // (X, Y: metres from the scar's middle, round and up; the lens's half width c / 18, half height 9 cm)
  float X = -gVn.x * c / 5.0, Y = -gVn.y / 1.6, ew = c / 18.0, sx = X / ew, sy = Y / 0.089 / max(0.05, 1.0 - sx * sx), sr = sx * sx + sy * sy;
  float rim = (sr - 0.8) / 0.2, eye = -0.004 * (1.0 - smoothstep(0.1, 0.7, sr)) + 0.0032 * exp(-rim * rim);
  // (the eyebrows: a ridge 1.2 cm wide along Y = 11 cm - 0.45 |X|, tapering to nothing 1.6 eye widths out)
  float ax = abs(X) / (1.6 * ew), bd = (Y - 0.11 + 0.45 * abs(X) + 0.01 * fwN(vec2(ang * 60.0, mw * 8.0), 60.0)) / (0.012 * (1.0 - ax) + 1e-4);
  gChev = on * step(ax, 1.0) * max(0.0, 1.0 - bd * bd);
  gScar = on * (1.0 - smoothstep(0.6, 1.0, sr)) * (0.6 + 0.4 * smoothstep(0.2, 0.8, sr));
  // (the rain track: a few streaks under the eye, as wide as half of it, fading over half a metre)
  gRain = on * step(Y, 0.0) * (1.0 - smoothstep(0.3, 1.0, abs(X) / (0.5 * ew))) * smoothstep(-0.55, -0.1, Y) * smoothstep(0.6, 1.0, sr) * smoothstep(0.4, 0.6, fwN(vec2(X * 60.0, Y * 3.0), 999.0));
  return fold + on * eye + 0.0025 * gChev;
#endif
}
#endif
float gHr; // (barkHt0's height before the marks and moss: on a scan, barkH's own, which barkSurface reads)
float barkHt(vec2 q, float lod) {
  float h = barkHt0(q, lod);
  gHr = h;
#ifdef FW_MK
  gHb = h; h = 0.45 + 0.33 * h + bchMk(q) / gDM;
#endif
  gMossT = 0.0;
  if (gMossM <= 0.0) return h;
  h *= 1.0 - 0.2 * smoothstep(0.0, 0.3, gMossM);
  float l = mix(-0.3, 1.0, gMossM) + (mossFz(q) - 0.5) * 0.2;
  gMossT = smoothstep(-0.02, 0.05, l - h);
  return max(h, l);
}
// The furrows' shadow toward a light (view space): a short march up from the parallax hit; crisp.
// Where the march did not run (the relief under a pixel or two deep, at museum distance), the same test in four taps
// with a softer edge: the far side of each ridge still falls into shade as the light swings round, which is what
// keeps the relief from reading as paint at a distance (the heights are read filtered, so it does not shimmer). Its
// depth is the relief's own, not the march's faded one, so far trunks keep their shading.
float barkShadow(vec3 L) {
  float lz = dot(L, gBarkN);
  if (lz <= 0.02 || gBarkSD <= 0.0) return 1.0;
  vec3 lp = (L - gBarkN * lz) / max(lz, 0.15) * gBarkSD;
  vec2 dl = vec2(dot(lp, gBarkGx), dot(lp, gBarkGy));
  float sh = 0.0, n = gBarkOn > 0.0 ? 7.0 : 4.0, soft = mix(0.14, 0.05, gBarkOn);
  for (int i = 1; i <= 7; i++) {
    if (float(i) > n) break;
    float f = float(i) / n * (1.0 - gBarkH);
    sh = max(sh, smoothstep(0.0, soft, barkHt(gBarkQ + dl * f, 0.0) - gBarkH - f));
  }
  return 1.0 - mix(0.8, 0.94, gBarkOn) * sh;
}
// One stem's bark space at a pixel (the stem's own, or on a collar its parent's): its cells round, how much wider the
// surface is than the girth, the screen gradients of q (mended where a pixel quad straddles the u = 0/1 seam) as a
// surface-gradient frame (Mikkelsen 2010), the footprint and, for a scan, its tiles.
void barkSpace(vec2 q, vec2 d1, vec2 d2, float rg, float R, vec3 r1, vec3 r2, float det, float cs) {
  gBarkRg = rg; gBarkQ0 = q; gBarkL = cs * gCg;
#ifdef FW_MK
  gDM = 3.0 * uBarkDepth * cs / uBarkScale;
#endif
  gK = clamp(floor(6.2832 * max(rg, 0.002) * gCg / cs + 0.5), 1.0, 255.0);
  gRho = R / max(rg, 0.002);
  d1.x -= gK * floor(d1.x / gK + 0.5);
  d2.x -= gK * floor(d2.x / gK + 0.5);
  gBarkGx = (r1 * d1.x + r2 * d2.x) / det;
  gBarkGy = (r1 * d1.y + r2 * d2.y) / det;
  // (young wood is smoother: thin branches read the pattern blurred, and their relief is shallower)
  gFp = max(length(d1), length(d2)) * (1.0 + 4.0 * (1.0 - smoothstep(0.012, 0.07, R)));
  gBarkD1 = d1; gBarkD2 = d2;
#ifdef FW_SCAN
  // (metres per unit of q round, and the tile's length along, for the normal map's slopes)
  float circ = 6.2832 * max(rg, 0.002);
  gTileY = min(cs * gCg, 2.5 * circ); gTileX = circ / gK; gBarkL = gTileY;
  gSdx = d1; gSdy = d2; gSX = circ / gTileY / gK;
  scanTiles(q);
#endif
}
// The bark's surface at q (after the march): its height, normal and colour, and a scan's data map (roughness G,
// occlusion B); gBarkDn the normal's depth. Its heights are read by barkMain's one call to barkHt (lod 1, in this
// order, the last at q itself, so the colour's globals are q's): hx at q + (e, 0), hy at q + (0, e), on patchy bark
// also hxm at q - (e, 0) and hym at q - (0, e), and hc at q; a scan reads hc alone.
#ifdef FW_SCAN
#define FW_NS 1
#elif FW_BARK == 5
#define FW_NS 5
#else
#define FW_NS 3
#endif
vec3 barkSurface(vec2 q, float R, float jb, float vz, float cs, float e, float hx, float hy, float hxm, float hym, float hc, out float h, out vec3 nrm, out vec4 sd) {
  float young = 1.0 - smoothstep(0.012, 0.07, R);
#ifdef FW_SCAN
  // (barkH(q, 1) as barkHt read it for hc: the same reads, so the same number and the same tile weights)
  float ht = hc;
  h = gHr;
  gBarkH = h;
  vec3 tn = scanRead(uScanNormal).xyz * 2.0 - 1.0;
  sd = scanRead(uScanData);
  // (the map's slopes as a surface gradient: metres per unit of q round are gRho × tileX where the stem is wider
  // than its girth; the normal map's mip levels average its slopes away at a distance, flattening the bark to paint:
  // the slopes are raised as the pixel's footprint covers more texels, so ridges keep catching the light far off;
  // T-873 raised this so at museum distance a furrowed trunk's big ridges still read as light and shade)
  float tex = max(length(gSdx * gSd), length(gSdy * gSd)) * 512.0;
  float dn = vBarkUnit * (1.0 - 0.75 * young) * (1.0 - 0.35 * jb) * (0.4 + 0.6 * smoothstep(0.05, 0.4, vz)) * (1.0 + 2.4 * smoothstep(0.8, 6.0, tex));
  nrm = normalize(gBarkN + dn * (tn.x * gRho * gTileX * gBarkGx + tn.y * gTileY * gBarkGy) / max(tn.z, 0.25));
  vec3 c = scanRead(uScanColor).rgb;
  c = mix(vec3(dot(c, vec3(0.3, 0.55, 0.15))), c, uScanSat) * uScanTint * mix(0.7, 1.0, smoothstep(0.05, 0.5, h));
  gMark = 0.0; gUnder = 0.0;
  // (lichen at twice the tile's frequency, on the scan's own ridge tops)
  gK *= 2.0; gFp = max(length(gBarkD1), length(gBarkD2)) * 2.0;
  gLich = lichenAt(q * 2.0, smoothstep(0.25, 0.85, h));
#ifdef FW_SKIN
  gLich = 0.0;
#endif
  gK *= 0.5;
  // (moss on a scan: its fuzz as a normal of its own, by the same surface gradient)
  if (gMossT > 0.0) {
    float e = max(gFp, 0.002), f0 = mossFz(q);
    vec3 mn = normalize(gBarkN - uBarkDepth * vBarkUnit * 0.2 * ((mossFz(q + vec2(e, 0.0)) - f0) / e * gBarkGx + (mossFz(q + vec2(0.0, e)) - f0) / e * gBarkGy));
    nrm = normalize(mix(nrm, mn, gMossT));
  }
  gBarkDn = dn;
#ifdef FW_MK
  // (the marks' relief through the normal, as a surface gradient in metres; read last at q, for their colour)
  float me = max(gFp, 0.002), mx = bchMk(q + vec2(me, 0.0)), my = bchMk(q + vec2(0.0, me)), m0 = bchMk(q);
  nrm = normalize(nrm - vBarkUnit * smoothstep(0.03, 0.1, R) * ((mx - m0) * gBarkGx + (my - m0) * gBarkGy) / me);
  gBarkHm = ht;
#endif
  return c;
#else
#if FW_BARK == 5
  // (T-881: on patchy bark central differences. A flake's wall is about a pixel wide, and the march packs the hits on
  // it into a fraction of a pixel, at slightly different places pixel to pixel: a one-sided difference then caught the
  // wall's top from some hits and missed it from their neighbours, a stipple of dark wall-face pixels along every
  // wall. Taken both ways the wall gives the same slope to every hit on it)
  hx = 0.5 * (hx - hxm); hy = 0.5 * (hy - hym);
  h = hc;
  hx += h; hy += h;
#else
  h = hc;
#endif
  gBarkH = h;
  // (the relief's depth for the normal: the full depth, but never steeper than the march could follow at the outline)
  // (raised as the fine octaves fade with distance, so the coarse ridges left keep a slope that catches the light)
  float dn = uBarkDepth * vBarkUnit * smoothstep(0.0, 0.1, R) * (1.0 - 0.35 * jb) * (0.35 + 0.65 * smoothstep(0.05, 0.4, vz)) * (1.0 + 0.8 * smoothstep(0.02, 0.12, gFp));
#if FW_BARK == 2
  // (birch's dark marks and foot are rough and fissured, the white bark smooth: their relief stronger)
  dn *= 1.0 + 2.5 * gMark;
#endif
#ifdef FW_MK
  // (the relief's range three times the bark's own: see bchMk; the colour from the bark's own height)
  dn *= 3.0;
#endif
  nrm = normalize(gBarkN - dn * ((hx - h) / e * gBarkGx + (hy - h) / e * gBarkGy));
  sd = vec4(1.0);
  gBarkDn = dn;
#ifdef FW_MK
  gBarkHm = h; h = gHb;
#endif
  return barkTone(h);
#endif
}
// Light and dark that survive tree distance, by place round (ang, turns) and along (mw, metres): a slow drift of tone,
// long rain tracks down the stem, paler bosses and darker hollows at a metre's scale.
vec3 barkWeather(float ang, float mw) {
  return vec3(fwN(vec2(ang * 3.0, mw * 0.7), 3.0), smoothstep(0.32, 0.68, fwN(vec2(ang * 6.0, mw * 0.3), 6.0)), fwN(vec2(ang * 3.0, mw * 1.1 + 5.0), 3.0));
}
#if FW_BARK == 3 || FW_BARK == 5
// A smooth or shedding trunk's own relief (T-873), in metres, at p = (turns round, metres along) on a stem c metres
// round: shallow bosses and dimples (value noise at 40 and 13 cm), and elephant-skin folds, level creases a few
// centimetres apart in short runs (the V of |2n - 1| on value noise stretched round, after the ridged noise of Musgrave
// in Ebert et al. 2003, ch. 16), of depth w. Every octave a whole number of cycles round, so no seam. Shaded through
// the normal alone: it is a slope too gentle for the march, but it is what catches a raking light on a beech.
float gSmC, gSmB;
float smH(vec2 p, float c, float w) {
  float n1 = max(1.0, floor(c / 0.4 + 0.5)), n2 = max(2.0, floor(c / 0.13 + 0.5)), n3 = max(3.0, floor(c / 0.25 + 0.5));
  float v = abs(2.0 * fwN(vec2(p.x * n3, p.y / 0.03) + 3.0, n3) - 1.0), m = smoothstep(0.35, 0.7, fwN(vec2(p.x * n2, p.y / 0.25) + 11.0, n2));
  gSmC = (1.0 - smoothstep(0.0, 0.35, v)) * m;
  // (T-879: the broadest swell deeper on a smooth trunk (beech): 3 cm from hollow to boss, so a raking light finds
  // slow swells on the tube; gSmB its own value, -0.5 in a hollow to 0.5 on a boss, for the hollows' cavity)
  gSmB = fwN(vec2(p.x * n1, p.y / 0.5), n1) - 0.5;
  return (FW_BARK == 3 ? 0.03 : 0.016) * gSmB + 0.0035 * (fwN(vec2(p.x * n2, p.y / 0.14) + 7.0, n2) - 0.5) + w * v * m;
}
#endif
`;

/** In place of `#include <map_fragment>`: the frame, the parallax march, the normal, the colour. */
export const barkMain = /* glsl */ `
{
  // (the roots run on below the ground, which the stage's floor does not hide: cut there, so the trunk meets the
  // ground in its lobed outline)
  if (vBarkRest.y < 0.0) discard;
  gZ = int(min(gl_FragCoord.x, 0.0));
  float cs = vBarkCell;
  gY = vBarkRest.y;
  gCg = 1.0;
#if FW_BARK == 0
  gCg = mix(1.0, inversesqrt(1.0 + uBarkTan * uBarkTan), smoothstep(0.8, 1.1, abs(uBarkTan)));
#endif
  vec3 pos = -vViewPosition;
  gBarkN = normalize(vNormal) * (gl_FrontFacing ? 1.0 : -1.0);
  vec3 p1 = dFdx(pos), p2 = dFdy(pos), r1 = cross(p2, gBarkN), r2 = cross(gBarkN, p1);
  float det = dot(p1, r1);
  det = abs(det) < 1e-14 ? 1e-14 : det;
  vec3 V = normalize(vViewPosition);
  float vz = dot(V, gBarkN);
  // The collar: where a limb leaves its parent, the parent's bark is read in the parent's own trunk space and the
  // limb's in the limb's, never a third mapping of the skirt between them. Which one a pixel wears is set by the
  // share (tb, how far past the middle of the skirt toward the parent it lies), broken by value noise in the plant's
  // rest space (the same on both meshes, so it runs on across them). Within a band either side of the middle both
  // are shaded and the higher relief wins, as in height-based texture blending (Mikkelsen's and others' "height
  // blend"; after Bloom, "Terrain Texture Compositing by Blending in the Frame-Buffer", 2000, with the weights by
  // height): the trunk's furrows and the limb's interlock instead of ghosting one over the other (T-876). Only on
  // rough bark (uBarkJoin.x): on smooth or papery bark the higher marks would tear into chips and seams, so there the
  // two cross-fade softly over the whole band (the line's noise smaller there, so the fade is done
  // before the skirt's edges, where the other mesh wears one bark alone); on patchy bark the pick is hard (uBarkJoin.y
  // narrow), so a plate keeps its crisp edge instead of blurring into the other side's (T-876c).
  // tw: how much of the parent's bark the pixel wears (0 off the collars).
  vec2 qL = vBarkQ, qT = vBarkJ.xy, l1 = dFdx(qL), l2 = dFdy(qL), t1 = dFdx(qT), t2 = dFdy(qT);
  float tw = 0.0, tb = -1.0;
  if (vBarkJ.w > 0.0) { tb = vBarkJ.w - 0.5 + (0.3 + 0.25 * uBarkJoin.x) * (0.6 * fwMn(vBarkRest.xyz * 6.0) + 0.4 * fwMn(vBarkRest.xyz * 17.0 + 4.0) - 0.5); tw = smoothstep(-0.1, 0.1, tb); }
  bool par = tw > 0.5;
  // The joint band: where a limb meets its parent the bark mesh's occlusion is low (the geometry's collar: deepest
  // in the crotch and under the collar, round the fillet and in a ring on the parent, fading smoothly to none). Real
  // collars carry compressed bark, the furrows a little shallower; the band only calms the relief a little and darkens
  // it (the same bark, not a texture of its own). The same occlusion also marks the crown's shaded interior; the
  // lowest half metre (the ground's occlusion at the foot) is left out.
  float jb = (1.0 - smoothstep(0.6, 0.98, vOcc)) * smoothstep(0.1, 0.6, gY);
  gMossM = mossMask(vBarkRest.xyz, normalize(vBarkObjN), 0.0);
  float bw = 0.34 - 0.04 * uBarkJoin.x, wS = vBarkJ.w > 0.0 && abs(tb) < bw ? 1.0 : 0.0, h2 = 0.0, wc = 0.0;
  // (on smooth bark, toward the middle of the fade, where a pixel's own side changes from limb to parent, what only
  // its own side draws (the march, and the marks placed round and along its stem) fades out, so there is no line; 1 off
  // the collars, where tb is -1)
  float js = mix(1.0, smoothstep(0.0, bw, abs(tb)), 1.0 - uBarkJoin.x);
  gJs = js;
#ifdef FW_MK
  gJb = jb; gSft = 1.0 - smoothstep(0.5, 2.5, gY / max(vBarkStem.y, 0.05));
#endif
#ifdef FW_SKIN
  gWd = max(jb, gSft);
#endif
  vec3 n2 = gBarkN, c2 = vec3(0.0);
  vec4 sd2 = vec4(1.0);
  // Every height read from here to the bark's surface goes through the one call to barkHt at the foot of this loop
  // (T-906): a software renderer's compiler (SwiftShader) inlines every call, and barkHt is the costly part of the
  // shader, so a dozen calls cost a dozen copies of it, seconds of compiling per plant on a machine without a graphics
  // card. Each pass of the loop takes up the height just read (hv) in the step that asked for it, does the work up to
  // the next read and asks for that one (qq, lod); the steps come in the order they were written in, and do the same
  // sums. ph names the step:
  //  0 the start; 1, 2 the collar pick on patchy bark; 3 the other side of a collar; 20 a surface's heights (the other
  //  side's, then the pixel's own); 4 the pixel's own bark space; 5 to 8 the parallax march; 9, 10 the shadow's start;
  //  11 the pixel's own surface.
  float R = vBarkStem.x, young = 0.0, h = 0.0, hT = 0.0, steps = 0.0;
#ifndef FW_SCAN
  float h0 = 0.0;
#endif
  vec2 q = qL;
  vec3 c = vec3(0.0);
  vec4 sd = vec4(1.0);
  float n = 0.0, layer = 0.0, cur = 1.0, mh = 0.0, hp = 0.0, cp = 1.0, jt = 0.0, cm = 0.0, ca = 0.0, cb = 0.0;
  vec2 dq = vec2(0.0), qa = vec2(0.0), qb = vec2(0.0);
  int li = 0, k = 0, j = 0, ph = 0;
  float he = 0.0, Rs = 0.0, sx = 0.0, sy = 0.0, sxm = 0.0, sym = 0.0;
  vec2 qs = vec2(0.0), qq = vec2(0.0);
  bool other = false;
  float lod = 0.0, hv = 0.0;
  for (int it = 0; it < 80 + gZ; it++) {
    bool go = false;
    if (ph == 0) {
      // (T-881: on patchy bark (uBarkJoin.y narrow, x 1) the pick is made first, by the two barks' unmarched heights, and
      // the pixel then wears the winner alone, marched, shaded and shadowed in its own space. Picked after the march, the
      // other side's colour lay under the marched side's furrow shadow and wall-foot cavity, two patterns at once. A
      // smooth gum's (x 0) soft fade is left as it was)
      if (wS > 0.002 && uBarkJoin.y < 0.02 && uBarkJoin.x > 0.5) {
        barkSpace(qT, t1, t2, vBarkJ.z, vBarkJ.z, r1, r2, det, cs);
        qq = qT; lod = 0.0; go = true; ph = 1;
      } else ph = 3;
    }
    if (!go && ph == 1) {
      hT = hv;
      barkSpace(qL, l1, l2, vBarkStem.w, vBarkStem.x, r1, r2, det, cs);
      qq = qL; lod = 0.0; go = true; ph = 2;
    } else if (!go && ph == 2) {
      par = uBarkJoin.x * (hT - hv) + 2.7 * tb > 0.0;
      wS = 0.0; ph = 3;
    }
    // (the other side's bark where the two cross-fade, shaded at its own point, unmarched: the relief is calm here)
    if (!go && ph == 3) {
      if (wS > 0.002) {
        float R2 = par ? vBarkStem.w : vBarkJ.z, g2 = par ? vBarkStem.w : vBarkJ.z;
        vec2 qo = par ? qL : qT, e1 = par ? l1 : t1, e2 = par ? l2 : t2;
        barkSpace(qo, e1, e2, g2, R2, r1, r2, det, cs);
        other = true; qs = qo; Rs = R2; ph = 11;
      } else ph = 4;
    } else if (!go && ph == 20) {
      // (a surface's heights, in barkSurface's order; then the surface itself, the other side's or the pixel's own)
      if (j == 0) sx = hv; else if (j == 1) sy = hv; else if (j == 2) sxm = hv; else if (j == 3) sym = hv;
      j++;
      if (j < FW_NS) {
        qq = j == FW_NS - 1 ? qs : j == 1 ? qs + vec2(0.0, he) : j == 2 ? qs - vec2(he, 0.0) : qs - vec2(0.0, he);
        lod = 1.0; go = true;
      } else {
        float hS;
        vec3 nS;
        vec4 sdS;
        vec3 cS = barkSurface(qs, Rs, jb, vz, cs, he, sx, sy, sxm, sym, hv, hS, nS, sdS);
        if (other) { c2 = cS; h2 = hS; n2 = nS; sd2 = sdS; other = false; ph = 4; } else { c = cS; h = hS; gBarkNormal = nS; sd = sdS; ph = 99; }
      }
    }
    if (!go && ph == 4) {
      R = par ? vBarkJ.z : vBarkStem.x;
      q = par ? qT : qL;
      barkSpace(q, par ? t1 : l1, par ? t2 : l2, par ? vBarkJ.z : vBarkStem.w, R, r1, r2, det, cs);
      // (the relief fades out toward grazing angles and the outline, where a march would smear, and on thin stems)
      gBarkD = uBarkDepth * cs / uBarkScale * vBarkUnit * smoothstep(0.0, 0.1, R);
#ifdef FW_MK
      gBarkD *= 3.0;
#endif
#ifdef FW_SCAN
      // (a scan's relief shallower where its tile has shrunk with a thin stem, and where the flare reads it finer)
      gBarkD *= clamp(gTileY / cs, 0.5, 1.0) / (1.0 + 0.6 * gSm);
#endif
      gBarkD *= (1.0 - 0.35 * jb) * js;
      // (the shadows' depth: the relief's own, faded only at the very outline, where the light's slant is undefined)
      gBarkSD = gBarkD * smoothstep(0.04, 0.2, vz);
      gBarkD *= smoothstep(0.12, 0.55, vz);
      steps = min(uBarkSteps, gBarkD / max(sqrt(length(p1) * length(p2)), 1e-7) * 0.8 * (1.6 - vz));
      // (the march comes in gradually as the relief grows to a few pixels deep: its offset and its crisp shadow faded in
      // from nothing, so there is no line along a stem where it switches on)
      gBarkOn = smoothstep(2.0, 4.0, steps);
      if (steps >= 2.0) {
        n = ceil(steps); layer = 1.0 / n; cur = 1.0;
        qq = q; lod = 0.0; go = true; ph = 5;
      } else ph = 9;
    }
    if (!go && ph == 5) {
      mh = hv; hp = mh;
      vec3 inPlane = (gBarkN * vz - V) / max(vz, 0.5) * gBarkD * gBarkOn;
      dq = vec2(dot(inPlane, gBarkGx), dot(inPlane, gBarkGy)) * layer; qa = q;
      // (the first step a random fraction of a layer per pixel, interleaved gradient noise (Jimenez, "Next Generation
      // Post Processing in Call of Duty: Advanced Warfare", SIGGRAPH 2014): at grazing angles any leftover slicing
      // breaks into a fine grain instead of steps)
      // (not on patchy bark: its flakes' walls are nearly upright and their curled lips thin, so a random start finds
      // the lip on one pixel and the floor beside it on the next, a half-tone stipple along the wall; its four halvings
      // leave no slices to hide; nor on beech's skin, which is level but for its marks, and whose hairline wrinkles the
      // random start broke into dotted dashes)
      jt = FW_BARK == 5 || FW_SK == 1 ? 0.5 : fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
      cp = 1.0;
      if (mh < cur) { q += dq * jt; cur -= layer * jt; qq = q; lod = 0.0; go = true; ph = 6; } else ph = 7;
    } else if (!go && ph == 6) {
      mh = hv; ph = 7;
    }
    if (!go && ph == 7) {
      // (the linear search: at most 32 steps, as many as the relief is pixels deep)
      if (li < 32 && !(float(li) >= n || mh >= cur)) {
        qa = q; hp = mh; cp = cur; q += dq; cur -= layer; li++;
        qq = q; lod = 0.0; go = true; ph = 6;
      } else {
        // (the crossing between the last point above the surface and the first below, by linear interpolation of the
        // two gaps (Tatarchuk 2006), then two halvings: no stair-step slices; four on patchy bark, whose flakes' walls are
        // nearly upright, so two leave the hit a speckle of wall top and wall foot)
        float ga = hp - cp, gb = mh - cur, t = gb > 0.0 && gb - ga > 1e-5 ? gb / (gb - ga) : 0.0;
        qb = q; ca = cp; cb = cur;
        q = mix(qb, qa, t);
        cm = mix(cb, ca, t);
        k = 0; qq = q; lod = 0.0; go = true; ph = 8;
      }
    } else if (!go && ph == 8) {
      if (hv >= cm) { qb = q; cb = cm; } else { qa = q; ca = cm; }
      q = 0.5 * (qa + qb); cm = 0.5 * (ca + cb);
      k++;
      if (k < (FW_BARK == 5 ? 4 : 2)) { qq = q; lod = 0.0; go = true; } else ph = 9;
    }
    if (!go && ph == 9) {
      young = 1.0 - smoothstep(0.012, 0.07, R);
#ifndef FW_SCAN
      // (T-881: the furrow shadow marches the coarse relief (lod 0), so it starts from the coarse height here too.
      // Started from the fine height, every fine dip (the old plates' checks, the fine mottling) lay under its own coarse
      // surface and shadowed itself: grey worm-shaped smears on a pale gum's smooth patches, dotted lines down the checks)
      qq = q; lod = 0.0; go = true; ph = 10;
#else
      qs = q; Rs = R; ph = 11;
#endif
    } else if (!go && ph == 10) {
#ifndef FW_SCAN
      h0 = hv;
#endif
      qs = q; Rs = R; ph = 11;
    }
    if (!go && ph == 11) {
      // (a surface's first height: see barkSurface)
      gBarkQ = qs; he = max(gFp, 0.002); j = 0;
      qq = FW_NS == 1 ? qs : qs + vec2(he, 0.0); lod = 1.0; go = true; ph = 20;
    }
    if (!go) break;
    hv = barkHt(qq, lod);
  }
  gBarkQ = q; gBarkH = h;
#ifdef FW_MK
  gBarkH = gBarkHm;
#endif
#ifndef FW_SCAN
  gBarkH = h0;
#endif
  float dn = gBarkDn;
  // (the height blend: the other side's share by which relief stands higher, biased by tb so it wins outright at the
  // band's edge, bw of the skirt either side of the middle; with no relief in it (smooth bark) a plain fade across the
  // band. Then normal, colour, height and the scan's data drawn toward it; the colour partly by the plain fade, so the
  // two barks' tones meet over the band, not at the interlock's edge)
  if (wS > 0.002) {
    float sf = smoothstep(-bw, bw, tb), hb = smoothstep(-1.0, 1.0, (uBarkJoin.x * (par ? h - h2 : h2 - h) + 2.7 * tb) / mix(2.7 * bw, uBarkJoin.y, uBarkJoin.x));
    wS = par ? 1.0 - hb : hb; wc = mix(wS, par ? 1.0 - sf : sf, uBarkJoin.z);
    gBarkNormal = normalize(mix(gBarkNormal, n2, wS)); c = mix(c, c2, wc); h = mix(h, h2, wS); sd = mix(sd, sd2, wS);
  }
  float mpp = sqrt(length(p1) * length(p2)) / vBarkUnit;
  c *= 1.0 - 0.12 * jb;
  h = mix(h, 0.7, 0.25 * jb);
  // weathering: sun-bleached grey on the side toward the sky, a damp dark foot going algae green on its shaded side
  vec3 on = normalize(vBarkObjN);
  // (round and along the stem: on a collar, the parent's where the pixel wears the parent's bark)
  float KL = clamp(floor(6.2832 * max(vBarkStem.w, 0.002) * gCg / cs + 0.5), 1.0, 255.0), KT = clamp(floor(6.2832 * max(vBarkJ.z, 0.002) * gCg / cs + 0.5), 1.0, 255.0);
  float ang = par ? qT.x / KT : qL.x / KL, mw = par ? vBarkJv : vBarkRest.w;
  vec3 wt = barkWeather(ang, mw);
  if (wc > 0.002) wt = mix(wt, barkWeather(par ? qL.x / KL : qT.x / KT, par ? vBarkRest.w : vBarkJv), wc);
  float drift = wt.x;
  float sun = smoothstep(0.1, 0.9, dot(on, vec3(0.6, 0.3, 0.74))) * smoothstep(0.5, 0.95, h) * (1.0 - gMark);
  // (none on a marked root's or fluted foot's top near the ground, which lies under litter, not in the sun)
  sun *= 1.0 - step(vBarkJv, -500.0) * (1.0 - smoothstep(0.1, 0.4, gY));
  // (warm-weighted grey, and only partway: on an orange pine a full grey reads as blue-green flecks)
  c = mix(c, vec3(dot(c, vec3(0.45, 0.4, 0.15))) * 1.08, 0.25 * sun * (FW_BARK == 2 ? 0.0 : 1.0));
  // Light and dark that survive tree distance: long rain tracks down the stem (a few a turn, metres long; on shedding
  // bark the hanging ribbons), paler bosses and darker hollows at a metre's scale.
  // (stronger as the pixel grows: far off, the relief's own light and dark has averaged away)
  float rain = wt.y, boss = wt.z;
  float far = 1.0 + 0.7 * smoothstep(0.004, 0.025, mpp);
  // (applied after the albedo's cap, darkening only, so a pale bark's tracks are not clipped away)
  c *= 0.86 + 0.28 * drift;
  // (the pale barks, whose relief shows least from afar, take the most)
  float lf = (1.0 - far * (FW_BARK == 5 || FW_BARK == 2 || FW_BARK == 3 ? 0.3 : 0.2) * (1.0 - rain)) * (1.0 - far * 0.18 * boss);
  float big = smoothstep(0.025, 0.07, R), fine = 1.0 - smoothstep(0.004, 0.012, mpp);
#if FW_BARK == 3 || FW_BARK == 5
  // The smooth trunk's relief (smH), added to the normal as a surface gradient: its slope in metres round and along,
  // by finite differences, times the screen-space gradients of trunk space (Mikkelsen 2010). The folds deeper under
  // the limbs (the joint band) and at the foot, and gone where they would be under a pixel; faded out where the collar
  // changes from limb to parent bark, whose spaces differ.
  float smc = 6.2832 * gBarkRg, se = 0.005, sft = 1.0 - smoothstep(0.5, 2.5, gY / max(vBarkStem.y, 0.05));
#ifdef FW_SCAN
  float sl = min(cs * gCg, 15.708 * gBarkRg);
#else
  float sl = cs;
#endif
  vec2 sp = vec2(gBarkQ0.x / gK, gBarkQ0.y * sl);
  // (on smooth bark the folds are in the relief itself, bchMk; here only the swells)
  float sw = FW_BARK == 3 ? 0.0 : 0.0024 * (0.25 + max(1.5 * jb, sft)) * fine, s0 = smH(sp, smc, sw), cr = gSmC, smB = gSmB;
  vec2 sg = vec2(smH(sp + vec2(se / smc, 0.0), smc, sw), smH(sp + vec2(0.0, se), smc, sw)) - s0;
  gBarkNormal = normalize(gBarkNormal - vBarkUnit / se * (1.0 - smoothstep(0.2, 0.45, wS)) * smoothstep(0.03, 0.1, R) * (sg.x * smc / gK * gBarkGx + sg.y * sl * gBarkGy));
  c *= 1.0 - (FW_BARK == 3 ? 0.1 : 0.0) * cr * fine;
#endif
#ifdef FW_SKIN
  // beech's skin (T-885). Crustose lichen: map-like patches from three octaves of value noise (many small ones merging
  // into a few large), gathered on the weather side (toward -z, as the moss), their edge ragged by a fine octave at
  // about 3 mm (the grain's own noise) and their inside granular, both faded out as the pixel grows past a few millimetres so nothing sparkles;
  // only a little lighter and greener than the skin under it; a few small pale spots near them. The skin itself: a fine
  // even grain (3 mm) and faint mottling (15 cm), the grain likewise faded with distance (the broad hollows are
  // darkened by the cavity below). Then the scars' marks; the long rain tracks and the foot's damp algae green are the shared
  // weathering's (barkWeather and the foot, below). Every edge as wide as the pixel's footprint (fwidth).
  float lq = 6.2832 * gBarkRg, ws = dot(on.xz, vec2(-0.5, -0.85)), nl = max(16.0, floor(lq / 0.02 + 0.5));
  float ng = max(64.0, floor(lq / 0.003 + 0.5)), fk = 1.0 - smoothstep(0.002, 0.006, mpp), fg = 1.0 - smoothstep(0.001, 0.003, mpp);
  float ln = 0.45 * fwN(vec2(ang * 5.0, mw * 1.2) + 13.0, 5.0) + 0.3 * fwN(vec2(ang * 16.0, mw * 4.0) + 5.0, 16.0) + 0.25 * fwN(vec2(ang * nl, mw * 50.0) + 2.0, nl) + 0.2 * ws;
  float gr = fwN(vec2(ang * ng, mw * 330.0) + 8.0, ng);
  float le = 3.0 * (ln - 0.56 + 0.15 * uLichen) + 0.2 * (gr - 0.5) * fk, la = fwidth(le) + 1e-4, blot = smoothstep(-la, la, le) * js * step(0.001, uLichen);
  c *= 1.0 + 0.07 * (gr - 0.5) * fg + 0.08 * (fwN(vec2(ang * max(3.0, floor(lq / 0.15 + 0.5)), mw * 6.0) + 1.0, max(3.0, floor(lq / 0.15 + 0.5))) - 0.5);
  c = mix(c, c * vec3(1.08, 1.11, 1.04) * (1.1 + 0.16 * (gr - 0.5) * fk), blot);
  float sn = fwN(vec2(ang * nl * 2.0, mw * 100.0) + 3.0, nl * 2.0) - 0.9, sa = fwidth(sn) + 1e-4, spot = smoothstep(-sa, sa, sn) * smoothstep(0.5, 0.6, ln) * js * step(0.001, uLichen);
  c = mix(c, min(c * 1.45, vec3(0.5)), spot * 0.8);
  c *= (1.0 - 0.3 * gScar) * (1.0 - 0.08 * gChev) * (1.0 - 0.22 * gRain);
#elif FW_BARK == 3
  // smooth bark (beech): pale grey-green lichen crusts on the shaded side, crisp-edged and scalloped (the edge broken
  // by Worley cells, as lichenAt's), matte; the shed branches' scars (their relief and masks from bchMk at the final
  // q), darker, the chevrons above them a little, and the dark rain tracks below; the whole a little darker than the
  // scan's mean: a smooth trunk has no cavities, so lit it reads paler than its colour
  vec4 lv = fwV(vec2(ang * 40.0, mw * 30.0), 40.0, 0.9);
  float blot = smoothstep(0.6, 0.612, 0.7 * fwN(vec2(ang * 4.0, mw * 1.5) + 13.0, 4.0) + 0.3 * fwN(vec2(ang * 14.0, mw * 5.0), 14.0) + 0.12 * dot(on.xz, vec2(-0.5, -0.85)) + 0.06 * lv.x - 0.02) * js;
  c = mix(c, vec3(dot(c, vec3(0.3, 0.55, 0.15))) * vec3(1.12, 1.22, 1.04) * (0.92 + 0.16 * smoothstep(0.1, 0.4, lv.y)), blot * 0.6);
  c *= 0.84 * (1.0 - 0.45 * gScar) * (1.0 - 0.15 * gChev) * (1.0 - 0.3 * gRain);
#elif FW_BARK == 2
  // birch: bold black chevrons hanging either side of old branch stubs, and greyer bands round the stem
  // (the chevrons' shape and relief from barkH at the final q: gChv)
  float chev = gChv;
  // (a rough, fissured crust from ridged value noise (Musgrave's ridged multifractal, Ebert et al. 2003, ch. 16) in the
  // plant's rest space, stretched upward so its fissures run up the stem and across a root, never along it in
  // streaks; its fine octave faded out where it would be under a few pixels)
  vec3 rp = vBarkRest.xyz;
  float rk = 1.0 - abs(2.0 * fwMn(rp * vec3(28.0, 7.0, 28.0)) - 1.0), rk2 = 1.0 - abs(2.0 * fwMn(rp * vec3(70.0, 20.0, 70.0) + 3.0) - 1.0);
  float crust = smoothstep(0.15, 0.85, mix(rk, 0.6 * rk + 0.4 * rk2, 1.0 - smoothstep(0.004, 0.01, mpp)));
  c = mix(c * (1.0 - 0.28 * js * smoothstep(0.6, 0.85, fwN(vec2(ang * 2.0, mw * 2.5), 2.0))), uBarkDeep * (0.55 + 0.9 * crust), chev * 0.9);
  // The foot of an old silver birch (T-873): black, rough, deeply cracked bark at the base, climbing unevenly up the
  // flare in tongues between the roots, breaking upward into separate dark cracks in the white bark, fewer with height,
  // the last within about a metre. The base a noise threshold (Perlin, "An Image Synthesizer", 1985) in rest space,
  // with vertically stretched noise for the tongues, so it runs on over the roots. Each crack one Worley cell (Worley
  // 1996) round the stem, the cells' columns wandering sideways: a vertical slit about its feature point of its own
  // length (3 to 25 cm) and width, narrowing to its ends, a third of them forking upward, its outline broken by fine
  // noise; kept by the cell's random against the height. The dark is the crust above, with its relief in the normal by
  // the screen-space surface gradient (Mikkelsen 2010).
  float fH = min(1.1, 4.5 * max(vBarkStem.y, 0.05)), ty = gY / fH, fz = 0.5 * fwMn(rp * vec3(4.0, 2.0, 4.0)) + 0.3 * fwMn(rp * vec3(14.0, 6.0, 14.0) + 3.0) + 0.2 * fwMn(rp * vec3(45.0, 15.0, 45.0) + 7.0);
  float fN = max(4.0, floor(6.2832 * gBarkRg / 0.1 + 0.5));
  vec2 fp = vec2(ang * fN, gY / 0.35);
  fp.x += 0.5 * (fwN(vec2(ang * fN, gY / 0.12), fN) - 0.5);
  vec4 fv = fwV(fp, fN, 1.0);
  float fl = mix(0.045, 0.36, fract(fv.z * 7.13)) * (1.0 + 0.6 * (1.0 - ty)), fw = mix(0.08, 0.3, fract(fv.z * 3.71)) * (1.0 - 0.4 * ty);
  float dy = -gVn.y, tp = max(0.0, 1.0 - dy * dy / (fl * fl));
  float dxx = min(abs(gVn.x), abs(gVn.x + 0.7 * step(fract(fv.z * 11.3), 0.33) * max(dy, 0.0)));
  float fd = dxx / (fw * sqrt(tp) + 1e-3) + 0.7 * (fwMn(rp * vec3(90.0, 30.0, 90.0)) - 0.5) + 0.3 * (fz - 0.5);
  float fm = uBarkFoot * max(smoothstep(-0.05, 0.05, 0.27 - ty + 0.3 * (fz - 0.5) + 0.35 * (fwMn(rp * vec3(7.0, 1.2, 7.0) + 2.0) - 0.5)), (1.0 - smoothstep(0.75, 1.0, fd)) * step(0.001, tp) * step(fv.z, 1.0 - 1.15 * ty));
  c = mix(c, mix(uBarkDeep * 0.3, vec3(dot(uBarkTop, vec3(0.3, 0.4, 0.3))) * vec3(0.06, 0.053, 0.045), crust) * (0.8 + 0.4 * fwMn(rp * 9.0)), fm);
  h = mix(h, 0.25 + 0.7 * crust, fm);
  float wh = fm * (0.2 + crust) * 0.007 * vBarkUnit;
  // (the white bark's own relief, its dashes and curls, gone under the rough bark)
  gBarkNormal = normalize(mix(gBarkNormal, gBarkN, 0.85 * fm) - (r1 * dFdx(wh) + r2 * dFdy(wh)) / det);
#endif
  // The foot, where the bark goes into the ground (T-866): soil and damp on the lowest bark, and the floor's occlusion.
  // Every height here is in trunk radii (Rb, the plant's thickest girth), so a slim birch and a great oak each get one
  // of their own size, and the noise is in the plant's rest space at the trunk's scale (the same on a root and the
  // trunk it meets; isotropic, so no streaks). The soil's top edge rises unevenly: by that noise, on the shaded side,
  // and in the hollows (the crotches between roots, found by the surface's curvature: the rest normal's change over
  // the pixel against the rest position's, negative where it is concave), where splashed soil and damp collect. It is
  // the bark's own colour darkened, part desaturated, drawn toward a neutral earth (no pink cast on a grey bark), fading
  // out over most of its height, never a band with an edge.
  float Rb = max(vBarkStem.y, 0.004);
  vec3 fq = vBarkRest.xyz / Rb;
  float ft = fwMn(fq * 0.9) + 0.5 * fwMn(fq * 2.6 + 3.0);
  vec3 dpx = dFdx(vBarkRest.xyz), dpy = dFdy(vBarkRest.xyz);
  float cv = (dot(dFdx(on), dpx) / max(dot(dpx, dpx), 1e-12) + dot(dFdy(on), dpy) / max(dot(dpy, dpy), 1e-12)) * 0.5 * Rb;
  float hollow = smoothstep(0.4, -0.6, cv) * (1.0 - smoothstep(0.0, 1.0, on.y));
  float north = smoothstep(-0.7, 0.9, dot(normalize(vBarkRest.xz + 0.4 * on.xz + 1e-4), vec2(-0.5, -0.85)) + 0.6 * (ft - 0.75));
  float gy = gY / Rb;
  float damp = 1.0 - smoothstep(0.0, 1.2 + 1.4 * ft + 0.6 * north, gy);
  c *= 1.0 - 0.12 * damp;
  float soil = 1.0 - smoothstep(0.0, 0.25 + 0.45 * ft + 0.35 * hollow + 0.2 * north + 0.12 * (fwMn(fq * 7.0 + 9.0) - 0.5), gy);
  soil *= soil;
  // (and the last few hundredths of a radius above the ground nearly all soil, its top as uneven as the rest)
  soil = max(soil, 0.9 * (1.0 - smoothstep(0.0, 0.08 + 0.14 * ft + 0.12 * hollow, gy)));
  float grey = dot(c, vec3(0.3, 0.55, 0.15));
  // (part the bark's own colour, part a fixed dark earth, so a pale beech or birch takes soil as well as a dark oak)
  vec3 earth = mix(mix(c, vec3(grey), 0.45) * vec3(0.6, 0.52, 0.42), vec3(0.05, 0.036, 0.024), 0.65);
  float fe = step(vBarkJv, -1005.0);
  c = mix(c, mix(earth, vec3(0.035, 0.045, 0.02), 0.4 * north), soil * 0.92 * (1.0 - 0.15 * h) * (1.0 - fe));
  // (a surface root's own bark, or a fluted foot's (marked by a parent v of −1000, see bark.ts), over its last 6 cm
  // above the ground: the soil's tone, darker, its top edge broken by the noise, so where it goes under it reads as
  // going into earth, not cut by a plane)
  // (a fluted foot's (v −1010) over its lowest 25 cm, steadily down to the floor's contact dark, so a rib's end goes
  // into earth; its soil tone above is left out, as it drew a pale rim along every toe)
  float rs = step(vBarkJv, -500.0) * (1.0 - smoothstep(0.0, mix(0.06, 0.25, fe), gY + 0.02 * (ft - 0.75)));
  c = mix(c, mix(earth * 0.4, vec3(0.006, 0.0048, 0.004), fe), rs * rs * 0.95);
  c = mix(c, vec3(0.045, 0.06, 0.025), damp * north * 0.3 * (1.0 - 0.5 * h) * (FW_BARK == 2 ? 0.3 : 1.0));
  // (the floor's occlusion: what part of the sky a surface sees that the ground takes, by the ground's view factor
  // (1 - n.y) / 2 of the isotropic sky model (Liu and Jordan, "The interrelationship and characteristic distribution of
  // direct, diffuse and total solar radiation", 1960), weighted by nearness to the floor in trunk radii: a root's flank
  // and underside where they meet the floor darkest, its top least, the hollows between roots a little more)
  float fo = (1.0 - smoothstep(0.0, 0.3 + 0.25 * ft + 0.3 * hollow, gy)) * (0.5 - 0.5 * on.y + 0.3 * hollow);
  c *= 1.0 - 0.3 * fo;
  gLich *= (1.0 - soil) * js;
  // moss over it all where it lies on top (no lichen under it)
  if (gMossT > 0.0) { c = mix(c, mossColour(vBarkRest.xyz, gMossM, vz), gMossT); gLich *= 1.0 - gMossT; }
  // lichen: crusts, orange-rust or grey-green, each patch its own, mottled, kept well short of full saturation
  if (gLich > 0.0) {
    vec3 lc = mix(uLichenA, uLichenB, step(0.45, fwN(gBarkQ0 * vec2(5.0, 1.6) + 7.7, 5.0 * gK)));
    lc = mix(vec3(dot(lc, vec3(0.3, 0.55, 0.15))), lc, 0.6);
    c = mix(c, lc * (0.5 + 0.7 * fwN(q * vec2(110.0, 80.0), 110.0 * gK)), gLich * 0.85);
  }
  // (a pale bark's finest twigs toward its deep tone (T-885): in life they are dark brown-grey, and in the bark's own
  // colour they read as pale wires through the leaves; by the stem's girth, so trunk and limbs are untouched)
  c = mix(c, uBarkDeep, uTwigDk * (1.0 - smoothstep(0.005, 0.02, vBarkStem.w)));
  diffuseColor.rgb *= min(c, vec3(uBarkCap)) * lf;
#ifdef FW_SCAN
  // occlusion and roughness from the scan's data map, the cracks' occlusion stronger where the relief is deep
  gBarkCav = mix(1.0, sd.b * mix(0.45, 1.0, smoothstep(0.05, 0.6, h)), smoothstep(0.0, 0.3, 1.0 - young));
  gBarkRgh = mix(mix(0.78, 1.0, sd.g) * (1.0 - 0.1 * gLich), 1.0, gMossT);
#else
  // occlusion from height: the cracks see little of the room; roughness high, ridge tops a touch less
  float rel = clamp(dn / (0.006 * vBarkUnit), 0.0, 1.0);
#if FW_BARK == 5
  // (patchy: a freshly bared patch is low but open to the room, not a crack: the cavity only at the foot of a wall)
  gBarkCav = mix(1.0, 1.0 - 0.6 * gUnder, rel);
#else
  gBarkCav = mix(1.0, mix(0.2, 1.0, smoothstep(0.02, 0.75, h)) * (1.0 - 0.5 * gUnder), rel);
#endif
  gBarkRgh = mix(0.95 - 0.07 * smoothstep(0.6, 1.0, h) * (1.0 - gLich), 1.0, gMossT);
#endif
  // (the floor's occlusion takes the room's light most)
  gBarkCav *= 1.0 - 0.55 * fo;
#if FW_BARK == 3
  // (the smooth trunk's broad hollows a tenth darker in the room's light, its bosses not at all)
  gBarkCav *= 1.0 - 0.2 * smoothstep(0.0, 0.4, -smB) * smoothstep(0.03, 0.1, R);
  gBarkRgh = mix(gBarkRgh * 0.8, 1.0, 0.5 * blot);
#endif
#if FW_BARK == 5
  gBarkRgh = mix(gBarkRgh * 0.7, gBarkRgh, gOld);
#elif FW_BARK == 6
  gBarkRgh -= 0.1 * smoothstep(0.6, 0.9, h);
#endif
}
`;

/** After `#include <lights_physical_fragment>`: bark is matte, its sheen at grazing angles halved. */
export const barkMatte = /* glsl */ `
material.specularF90 = 0.5;
`;
/** After `#include <roughnessmap_fragment>`. */
export const barkRoughness = /* glsl */ `
roughnessFactor = gBarkRgh;
`;
/** In place of `#include <normal_fragment_maps>`. */
export const barkNormal = /* glsl */ `
normal = gBarkNormal;
`;
/** After `#include <lights_physical_pars_fragment>`: every direct light shadowed by the furrows. three.js writes its
 * light loops out once per light, and a software renderer's compiler (SwiftShader) inlines every call, so a call to the
 * furrow shadow and the lighting at each light cost a copy of both per light (four on the stage). So each direct light
 * is only noted here, in the order three.js meets them, and barkLights below lights them in that same order in one
 * loop whose bound the compiler cannot know (gZ): one copy of each, the same sums in the same order (T-906). */
export const barkLight = /* glsl */ `
#define FW_NL (NUM_POINT_LIGHTS + NUM_SPOT_LIGHTS + NUM_SUN_LIGHTS + NUM_DIR_LIGHTS)
#if FW_NL > 0
IncidentLight gLt[FW_NL];
#endif
int gLn = 0;
void RE_Direct_Bark(const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight) {
#if FW_NL > 0
  gLt[gLn] = directLight; gLn++;
#endif
}
#undef RE_Direct
#define RE_Direct RE_Direct_Bark
`;
/** After `#include <lights_fragment_begin>`: the direct lights noted by RE_Direct_Bark, each shadowed by the furrows. */
export const barkLights = /* glsl */ `
#if FW_NL > 0
for (int i = 0; i < gLn + gZ; i++) {
  IncidentLight l = gLt[i];
  l.color *= barkShadow(l.direction);
  RE_Direct_Physical(l, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
}
#endif
`;
/** Before `#include <aomap_fragment>`, after the crown's occlusion: the cracks' cavity. */
export const barkCavity = /* glsl */ `
reflectedLight.indirectDiffuse *= gBarkCav;
reflectedLight.indirectSpecular *= gBarkCav;
reflectedLight.directDiffuse *= mix(0.85, 1.0, gBarkCav);
`;
