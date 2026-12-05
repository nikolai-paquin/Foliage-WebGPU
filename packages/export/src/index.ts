// @foliage/export: a plant as a small GLB for any engine, with levels of detail. Pure TypeScript, no three.js and
// no DOM: runs in browsers and in Node. See docs/EXPORT.md for the wind convention and engine notes.
export { exportGLB, exportLODs, exportPlant, glbContainer, quantBox, sizeBreakdown, CONVENTION, DEFAULT_LODS, EXPORT_CLUSTER, GENERATOR, IMPOSTOR_NEEDS_BROWSER, type ExportOptions, type ImpostorAtlas, type ExportResult, type LodInfo } from './glb';
export { paintBark, packTile, type BarkOptions, type BarkPicture, type BarkPackFiles, type LeafPackFiles } from './bark';
export { encodePNG, encodeIndexedPNG, quantizeRGBA, crc32, deflate, filterRows } from './png';
export { KINDS, MAX_SEEDS, parseNumberList, seedList, planBatch, runBatch, measure, measureMesh, manifestText, type BatchInput, type BatchJob, type BatchHooks, type Manifest, type ManifestFile, type Variation } from './batch';
export { colliders, collidersGLB, capsuleMesh, quickhull, boundedHull, hullVolume, type Collider, type CapsuleCollider, type HullCollider, type ColliderSet, type ColliderOptions, type ColliderGLBOptions, type FitPolicy, FOOT_HEIGHT, FOOT_REACH, HOLDFAST_HEIGHT } from './collider';
export { shippedMeshName, shippedLevels, shippedResult, shippedGeometry } from './shipped';
export { ENGINES, ENGINE_PRESETS, withEngine, type Engine } from './engine';
export { plainShipped } from './plain';
export { exportGame, gamePictures, encodeGreyPNG, GAME_DISTANCES, GAME_ALPHA_CUTOFF, GAME_OCCLUSION_STRENGTH, GAME_COVERAGE_FOV, GAME_SPECULAR, FAR_LEAF_FACES, type GameExportInput, type GameExportOptions, type GameExportResult, type GameForm, type GameMeshData, type GamePictures, type GameLodInfo } from './game';
export { exportScene, exportDressedRock, sceneInput, bakeStain, bakeBelt, compose, type ScenePlant, type SceneLayer, type SceneExportInput, type SceneExportResult, type DressedRockOptions, type SceneInputOptions } from './scene';
