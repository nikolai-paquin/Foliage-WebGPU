// @foliage/three/forest: the WebGPU cluster forest (stage 4 of the port): plants from @foliage/core/cluster drawn as
// clusters chosen by pixel error, culled on the graphics card, with a voxel far level. WebGPU only; a separate entry.
// (the renderer's parts live in ./forest/; this file only gathers what the entry gives)
export { createClusterForest, type ClusterForest, type ClusterForestOptions, type ClusterForestCounters, type ForestPlacement } from './forest/cluster-forest';
export { createHzb, hzbLevels, HZB_BLOCK, HZB_LEVELS, type Hzb } from './forest/hzb';
export { packForest, levelTable, packVertex, unpackVertex, PACKED_WORDS, MAX_LEVELS, type PackedForest, type ClusteredPlant } from './forest/pack';
export { cullPass, LANES, SLOT_VERTICES, HIDDEN_BIT, HZB_FLOATS, type CullPass, type CullOptions } from './forest/cull';
export { speciesMaterial, forestWind, debugView, forestProbe, forestShading, forestSun, forestLeaf, COARSE_MIP, COARSE_MODES, ForestMaterial, type CoarseMode, type SpeciesLook, type ForestWind } from './forest/material';
export { createVoxelForest, voxelFadeNoise, type VoxelForest } from './forest/voxel';
export { createVisPath, VIS_LAYER, VIS_TARGETS, type VisPath } from './forest/vis';
