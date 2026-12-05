// The add-on kinds (rocks, logs, mushrooms, litter, palms, bamboo, cacti), epiphytes and ponds: this package's own
// chunk, loaded the first time a recipe needs it, so a page that shows only trees, bushes, grass, ferns and flowers
// never downloads it. A component that needs it suspends (React Suspense; a <Canvas> holds its scene until it is in).
import { needsExtrasFor } from '@foliage/three';

/** Loads one shipped mesh (loadMeshPack, in the add-on chunk), null if it cannot be loaded. */
export const loadMesh = (src: string, name: string) => import('@foliage/three/extras').then((m) => m.loadMeshPack(src, name)).catch(() => null);

let loading: Promise<unknown> | null = null, failed: Error | null = null;

/** Suspends the calling component until the add-on is loaded, when `recipe` (a plant's or a scene's) needs it. */
export function suspendForExtras(recipe: unknown, resolve?: (id: string) => unknown) {
  if (!needsExtrasFor(recipe, resolve)) return;
  if (failed) throw failed;
  throw (loading ??= import('@foliage/three/extras').then(() => {}, (err: Error) => { failed = err; }));
}
