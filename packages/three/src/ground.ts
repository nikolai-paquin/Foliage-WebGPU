// @foliage/three/ground: grown ground (T-974): a ground recipe's floor baked into four pictures in Crag's "stone
// ground" format, and the ground drawn round the camera (floor, grass cover, stood plants). Its own entry, so the base
// runtime, the add-on, the element and r3f do not carry it. See docs/GROUNDS.md.
export { bakeGround, groundTextures, createGroundMaterial, setGroundFeet, type BakedGround, type BakeOptions, type RecipeOf } from './ground-bake';
export { createGroundCover, type GroundCover, type GroundCoverOptions, type GroundCoverStats } from './ground-cover';
