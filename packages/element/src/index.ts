// @foliage/element: the <foliage-plant> web component. Import this to define it yourself, or `@foliage/element/define`
// to have it defined on import. three.js is a peer dependency.
export { FoliagePlantElement, defineFoliagePlant, type FoliageState } from './element';
export { completeRecipe, parseRecipeText, parseNumber, parseFlag, parseChoice, parseSeed, parseDetail, readSettings, DEFAULTS, LIGHTS, BACKGROUNDS, type Settings, type Light, type Background } from './options';
export { contextsToRelease, RELEASE_AFTER, CONTEXT_CAP, type LiveContext } from './contexts';
