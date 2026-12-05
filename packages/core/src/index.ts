// @foliage/core: the plant generator. Pure TypeScript, no three.js and no DOM: a recipe in, typed arrays out.
export { createRandom, type Random } from './random';
export { MeshBuilder, assemble, boundsOf, PART_NAMES, type MeshData, type PlantGeometry, type Bounds, type PartName } from './geometry';
export {
  RECIPE_VERSION, KINDS, LAYERS, STRUCTURE_FIELDS, FOLIAGE_FIELDS, SURFACE_FIELDS, PETAL_SURFACE_FIELDS, MOTION_FIELDS, HEAD_TYPES, BUSH_ENVELOPES,
  schema, defaults, validate, normalise, SEASON, AGE, SNOW, LEAF_SHAPES, LEAF_ARRANGEMENTS, LEAF_PACKS, leafShapeIndex, isNeedle,
  type Recipe, type RecipeOf, type Kind, type Layer, type FieldSpec, type StructureByKind,
  type TreeStructure, type BushStructure, type GrassStructure, type FernStructure, type FlowerStructure,
  type Foliage, type Surface, type Motion, type HeadType, type BushEnvelope, type LeafShape, type LeafPack,
} from './recipe';
export { grow, registerGrower, registerEpiphytes, needsAddOn, EXTRA_KINDS, type Grower } from './grow';
export { registerSchema, hasKind, needsExtras } from './recipe';
export type { PalmStructure, BambooStructure, SucculentStructure, LitterStructure } from './recipe';
export { ROCK_PACKS, OWN_SURFACE, type RockStructure, type LogStructure, type FungusStructure } from './recipe';
export { LEAF_ATLAS_GRID, LEAF_SINGLE_GRID, LEAF_CLUSTER_CELLS, isClusterCell, clusterLeafLength, CROWN_SHAPES, grainTan, leafArrangement, NEEDLE_CELL, hasNeedleShoots, hasTufts, tuftQuads } from './tree';
export { EPIPHYTE_TYPES, EPIPHYTE_FIELDS, EPIPHYTE_HOSTS, VINE_LEAVES, type Epiphyte, type EpiphyteType } from './recipe';
export { EPI_CELL, epiphyteCells, mossAmount } from './epicells';
// (the add-on kinds, epiphytes and their helpers, surfacePoints, bracketsOn, catenary, hostSurface: @foliage/core/extras)
