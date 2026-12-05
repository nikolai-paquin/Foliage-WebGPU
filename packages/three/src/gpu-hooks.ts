// Where the WebGPU versions of the materials plug in. Empty on a WebGL page: every factory below then makes its classic
// material with its GLSL patches, as before. `@foliage/three/gpu` fills it (tsl/register.ts) when a WebGPU stage or
// renderer is made, and from then on, on that page, each factory that has a hook answers with its TSL node material
// instead. A factory without a hook yet still makes its classic material, which the WebGPU stage swaps for a plain
// stand-in (gpu-plain.ts). This file is in the base entry, so it holds no TSL and no three/webgpu: only the table.
//
// A hook takes exactly its classic factory's arguments and returns what that factory returns (a node material stands
// in for the classic one: same `userData` fields the callers read, same `alphaTest`, `side` and so on).
// Names in use: leaf, bark, grass, petal, depth (materials.ts), wind (wind.ts: addWind on any material); the pieces
// add their own (skin, solid, water, ...), each named in its classic file beside the line that calls it.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const gpuHooks: Record<string, ((...args: any[]) => any) | undefined> = {};
