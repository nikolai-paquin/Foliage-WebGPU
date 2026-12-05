// Leaf litter's own motion (core litter.ts), added to the leaf material before `#include <project_vertex>` when the
// recipe's kind is 'litter'. wind.y is the leaf's looseness (0 buried), wind.w its flutter weight (0 at the stem, up
// to the tip), wind.z its phase. Loose leaves lift at the tip in the wind and, near the pointer, rise and slide away
// from it, settling back as the brush trail lets go (fwBrushAt, the grass brush's Gaussian pushes; glsl/wind.ts).
export const litterVertex = /* glsl */ `
{
  vec3 fwLb = fwBrushAt(position);
  float fwLr = uBrushRadius * wind.y;
  float fwLw = sin(uTime * (2.3 + wind.z) + wind.z * 40.0 + position.x * 1.7) * 0.5 + 0.5;
  transformed.y += fwLb.z * fwLr * (0.08 + 0.06 * wind.w) + wind.w * wind.y * uWind * uFlutter * 0.014 * fwLw;
  transformed.xz += fwLb.xy * fwLr * 0.28;
}
`;
