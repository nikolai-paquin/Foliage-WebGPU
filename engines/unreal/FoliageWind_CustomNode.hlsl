// Written from the library's reference shader; not compiled or run in Unreal by the authors. Report problems.
//
// Body of a Custom node for World Position Offset. Paste everything between the two FOLIAGE_WIND markers into the
// node's Code box (the comment lines are harmless there). Wiring and settings: engines/unreal/README.md.
//
// After Sousa, "Vegetation Procedural Animation and Shading in Crysis", GPU Gems 3, ch. 16, 2007, via docs/EXPORT.md's
// reference shader. Reference names -> inputs: uTime = Time, uWind = Wind, uWindDir = WindDirX, WindDirY,
// uHeight = Height (metres). The wind data is WindData: the mesh's Vertex Color (r height, g branch bend, b branch
// phase, a leaf flutter), so export with --no-compress --no-quantize --wind-in-color.
//
// Custom node inputs (names must match exactly):
//   Time (scalar)       the Time node, times your own time scale
//   Wind (scalar)       0 calm .. 1 a gale
//   WindDirX, WindDirY (scalar)  the wind's direction across the ground, unit length (x, y of Unreal's ground plane)
//   Height (scalar)     the plant's height in METRES
//   UnitScale (scalar)  metres per Unreal unit: 0.01 (Unreal units are centimetres)
//   WindData (float4)   Vertex Color node, RGBA (join Vertex Color's RGB output and A output with an Append node)
//   LocalPos (float3)   the vertex's position relative to the actor's pivot: Absolute World Position minus Object Position
//   Normal (float3)     Vertex Normal WS
// Output type: CMOTF float3. The result is an OFFSET in Unreal units, which is what World Position Offset wants.
//
// Assumes the actor is not rotated or scaled (the position is used as world-aligned). Unreal's up is +Z, so the
// reference's y-up is z here. UNSURE: which of Unreal's ground axes the glTF importer's x and z land on; if the
// wind blows along the wrong ground axis, swap or negate WindDirX and WindDirY.
// UNSURE: whether the Custom node accepts a `float4 t` declared mid-body as written; it should, as plain HLSL.

// FOLIAGE_WIND_BEGIN
float3 p = LocalPos * UnitScale;
float3 n = Normal;
float branchPhase = WindData.b * 17.0;
float vertexPhase = dot(p, (branchPhase + 3.1).xxx) * 0.6;
float4 x = Time * float4(5.13, 2.06, 0.6, 0.31) + float4(vertexPhase, vertexPhase * 0.7, branchPhase, branchPhase * 1.3);
float4 tt = abs(frac(x + 0.5) * 2.0 - 1.0);
float4 w = tt * tt * (3.0 - 2.0 * tt) * 2.0 - 1.0;
float3 dir = float3(WindDirX, WindDirY, 0.0);
float3 q = p;
q += (float3(0.0, 0.0, 1.0) * (w.z + w.w) + dir * 0.8) * WindData.g * Wind * Height * 0.006;
q += n * WindData.a * Wind * (w.x + w.y) * Height * 0.004;
float len = length(q);
q.xy += dir.xy * Wind * 0.08 * WindData.r * WindData.r * Height;
q = normalize(q + float3(0.0, 0.0, 1e-5)) * len;
return (q - p) / UnitScale;
// FOLIAGE_WIND_END
