// @foliage/three: the three.js adapter. Plant meshes with wind, leaf and bark shading, and the museum stage.
// three.js is a peer dependency.
export { createStage, buildStage, LIGHTINGS, type StageBackend, type Stage, type StageOptions, type StageStats, type Lighting } from './stage';
export { createPlant, toBufferGeometry, partMaterials, windSettingsOf, Plant, type PlantOptions, type Pushable } from './plant';
export { createScene, resolvePlant, Scene, type SceneOptions, type SceneStats } from './scene';
export { layoutScene, groundTufts, countFor, detailFor, type SceneRecipe, type SceneItem, type Placement, type Footprint, type Tier } from './layout';
export { addWind, createWindUniforms, updateWind, windState, type WindUniforms, type WindSettings } from './wind';
export { createLeafMaterial, createBarkMaterial, createGrassMaterial, createPetalMaterial, createDepthMaterial, leafTextures, loadBarkPack, barkTextures, loadLeafPack, loadGroundPack, leafPackTextures, type LeafPack, type BarkRelief, type BarkQuality } from './materials';
export { BARK_PACK, type BarkTextures } from './bark';
export { paintLeafAtlas, leafAtlasOptions, leafForm, leafOutline, leafPolys, leafVeins, LEAF_SHAPES, type LeafAtlas, type LeafAtlasOptions, type LeafLook } from './atlas';
export { createTrail, touchTrail, leaveTrail, stepTrail, packTrail, clearTrail, brushStrength, BRUSH_POINTS, BRUSH_LIFE, type Trail } from './brush';
export { createSpring, stepSpring, setTarget, kick, setStiffness, resetSpring, springAtRest, type Spring } from './spring';
export { windPars, windVertex } from './glsl/index';
export { disposeObject, disposeMaterial } from './dispose';
export { motionOff, onMotionChange } from './prefs';
export { addOns, needsExtrasFor, type AddOns } from './addons';
export { gpuHooks } from './gpu-hooks';
