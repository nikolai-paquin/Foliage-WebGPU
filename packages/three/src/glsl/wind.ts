// The layered wind, as GLSL text spliced into three.js's vertex shaders (standard and depth) by ../wind.ts.
//
// After Sousa, "Vegetation Procedural Animation and Shading in Crysis", GPU Gems 3, chapter 16, 2007: a main bend
// of the whole plant that grows with height and keeps each point's distance from the root (so nothing stretches),
// then detail bending: each branch bobs on a sum of smoothed triangle waves at its own phase, and each leaf flutters
// along its normal on faster ones. Written for this project from the article's description; no code copied.
//
// Reads the per-vertex `wind` attribute (see packages/core/src/geometry.ts and docs/RECIPE.md):
//   x height 0..1, y branch bend weight 0..1, z branch phase 0..1, w leaf flutter weight 0..1.
// Works in the plant's own units (metres, root at the origin), before the model matrix. Uses the `normal`
// attribute rather than three's objectNormal, so the same text works in the shadow (depth) pass.
//
// Instanced (a scene: three defines USE_INSTANCING for an InstancedMesh): the displacement is still worked out in
// the plant's own frame, but the wind's direction, the bend and the push (given in the scene's frame) are turned
// into each instance's frame, each instance takes a phase of its own from where it stands (so a meadow does not sway
// in unison), and the brush is measured in the scene's frame, where the stage hands its points.

/** Declarations: goes after `#include <common>`. */
export const windPars = /* glsl */ `
attribute vec4 wind;
uniform float uTime;      // seconds
uniform float uWind;      // wind strength, 0 calm .. 1 a gale
uniform vec2 uWindDir;    // the wind's direction across the ground (x, z), unit length
uniform vec2 uBend;       // the main bend now (x, z): direction times strength, gusts included, in plant heights
uniform vec2 uPush;       // the pointer's push (x, z), in plant heights, from a damped spring on the CPU
uniform float uHeight;    // the plant's height, so every motion scales with it
uniform float uSway;      // recipe motion.sway
uniform float uFlutter;   // recipe motion.flutter
uniform float uStiffness; // recipe motion.stiffness
// The pointer's brushing trail (../brush.ts): up to FW_BRUSH points (x, y, z, strength) in the plant's own frame;
// each pushes what is near the line from the eye through it away, by a Gaussian of the distance from that line.
#define FW_BRUSH 12
uniform vec4 uBrush[FW_BRUSH];
uniform vec3 uBrushEye;     // the camera, in the plant's frame
uniform float uBrushRadius; // the Gaussian's width, in the plant's units
uniform float uBrushOn;     // 0 when no point pushes (the loop is skipped)
uniform float uBrushTime;   // the stage's own clock, seconds (runs when the wind clock is stopped)
uniform float uBrushLean;   // how far the plant leans away (grass most, ferns and flowers gently, trees not at all)
uniform float uBrushFlutter; // how much leaves near the pointer shiver (trees)
// (Sousa's smoothed triangle wave: a cheap, smooth stand-in for sin with a rounder top)
vec4 fwSmoothTri(vec4 x) {
  vec4 t = abs(fract(x + 0.5) * 2.0 - 1.0);
  return t * t * (3.0 - 2.0 * t) * 2.0 - 1.0;
}
// (instanced: a direction across the ground from the scene's frame into the instance's own, and the instance's phase)
#ifdef USE_INSTANCING
vec2 fwLocal(vec2 v) {
  vec3 w = vec3(v.x, 0.0, v.y) * mat3(instanceMatrix); // (transpose: back through the instance's turn and scale)
  float s = dot(instanceMatrix[0].xyz, instanceMatrix[0].xyz);
  return w.xz / max(s, 1e-8) * sqrt(s);
}
float fwPhase() { return fract(dot(instanceMatrix[3].xz, vec2(0.6180339, 0.4142136)) * 7.31); }
vec3 fwScenePos(vec3 p) { return (instanceMatrix * vec4(p, 1.0)).xyz; }
#else
vec2 fwLocal(vec2 v) { return v; }
float fwPhase() { return 0.0; }
vec3 fwScenePos(vec3 p) { return p; }
#endif
// The brush at p: xy the push across the ground (a direction times its weight, at most 1 long), z the total weight.
vec3 fwBrush(vec3 p) {
  vec3 acc = vec3(0.0);
  if (uBrushOn < 0.5) return acc;
  float r = max(uBrushRadius, 1e-4);
  // (the bound is read from a uniform, 12 whenever the brush is on, so a shader compiler cannot unroll the loop: unrolled,
  // it cost a software renderer (SwiftShader) about three seconds to compile each plant's trunk material, T-897)
  for (int i = 0; i < int(uBrushOn) * FW_BRUSH; i++) {
    vec4 b = uBrush[i];
    if (b.w == 0.0) continue;
    vec3 axis = normalize(b.xyz - uBrushEye);
    vec3 d = p - b.xyz;
    d -= axis * dot(d, axis);
    float g = exp(-dot(d, d) / (r * r)) * b.w;
    // (away from the line, softened in the middle so what is right under the pointer does not flip about)
    acc.xy += d.xz / (length(d.xz) + 0.25 * r) * g;
    acc.z += abs(g);
  }
  float m = length(acc.xy);
  if (m > 1.0) acc.xy /= m;
  acc.z = min(acc.z, 1.5);
  return acc;
}
// The brush at a point of the plant (own frame), with the push turned into the plant's own frame.
vec3 fwBrushAt(vec3 p) {
  vec3 b = fwBrush(fwScenePos(p));
  return vec3(fwLocal(b.xy), b.z);
}
`;

/** The displacement: goes after `#include <begin_vertex>`, where `transformed` exists. */
export const windVertex = /* glsl */ `
{
  float fwH = max(uHeight, 0.001);
  float fwLoose = 1.0 / (0.35 + uStiffness);
  // Detail bending. Four waves at Sousa's unrelated frequencies: the first two, phased by the vertex, for leaves;
  // the last two, phased by the branch, for branches. Summed in pairs they never repeat in an obvious way.
  float fwInst = fwPhase();
  float fwT = uTime + fwInst * 11.0;
  float fwBranchPhase = wind.z * 17.0 + fwInst * 6.2832;
  float fwVertexPhase = dot(position, vec3(fwBranchPhase + 3.1)) * 0.6;
  vec4 fwWaves = fwSmoothTri(fwT * vec4(1.975, 0.793, 0.375, 0.193) * vec4(2.6, 2.6, 1.6, 1.6)
    + vec4(fwVertexPhase, fwVertexPhase * 0.7, fwBranchPhase, fwBranchPhase * 1.3));
  float fwLeaf = fwWaves.x + fwWaves.y;
  float fwBranch = fwWaves.z + fwWaves.w;
  vec3 fwBr = fwBrushAt(position);
  vec2 fwDir = fwLocal(uWindDir);
  // branches bob up and down and swing a little downwind, more toward their tips
  vec3 fwDir3 = vec3(fwDir.x, 0.0, fwDir.y);
  float fwB = wind.y * uWind * uSway * fwLoose * fwH * 0.006;
  transformed += (vec3(0.0, 1.0, 0.0) * fwBranch + fwDir3 * (0.5 * fwBranch + 0.8)) * fwB;
  // leaves flutter along their normal, more at their outer edge
  transformed += normal * (wind.w * uWind * uFlutter * fwLeaf * fwH * 0.004);
  // near the pointer, leaves shiver more (on their own waves, so even a calm tree answers the pointer)
  transformed += normal * (wind.w * fwBr.z * uBrushFlutter * fwSmoothTri(vec4(uBrushTime * 7.3 + fwVertexPhase * 3.0)).x * fwH * 0.006);
  // Main bend: the whole plant leans by height squared (the base stays put); branches also give to a push.
  float fwLen = length(transformed);
  // (instanced: each plant's lean breathes on its own phase about the shared gust)
  vec2 fwBend = fwLocal(uBend) * (1.0 + 0.3 * sin(uTime * 1.3 + fwInst * 6.2832) * step(0.001, fwInst));
  vec2 fwPush = fwLocal(uPush);
  vec2 fwLean = (fwBend + fwPush + fwBr.xy * uBrushLean * 0.3) * (wind.x * wind.x) + fwPush * (wind.y * 0.25);
  transformed.xz += fwLean * fwH;
  // (bring the point back to its old distance from the root: the plant bends instead of shearing)
  transformed = normalize(transformed + vec3(0.0, 1e-5, 0.0)) * fwLen;
}
`;
