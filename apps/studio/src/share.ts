// Recipes as small text: the minimal JSON (only what differs from the defaults), a link that carries it in the
// address hash, and a code snippet that grows it. Pure functions, no DOM, so they can be tested in Node.
import { EXTRA_KINDS, LAYERS, defaults, normalise, schema, validate, type Recipe } from '@foliage/core';

/** The recipe with every value that equals its default left out. Version, id, name, kind and seed always stay,
 * so the result is still a valid recipe file that normalise() turns back into the full one. */
export function minimalRecipe(input: Recipe): Record<string, unknown> {
  const r = normalise(input) as Recipe;
  const cur = r as unknown as Record<string, Record<string, unknown>>;
  const base = defaults(r.kind) as unknown as Record<string, Record<string, unknown>>;
  const out: Record<string, unknown> = { version: r.version, id: r.id, name: r.name, kind: r.kind, seed: r.seed };
  if (r.detail !== undefined && r.detail !== 1) out.detail = r.detail;
  if (r.season !== undefined && r.season !== 0.25) out.season = r.season;
  if (r.age !== undefined && r.age !== 1) out.age = r.age;
  if (r.snow) out.snow = r.snow;
  const s = schema(r.kind);
  for (const layer of LAYERS) {
    const diff: Record<string, unknown> = {};
    for (const f of s[layer]) if (cur[layer][f.key] !== base[layer][f.key]) diff[f.key] = cur[layer][f.key];
    if (Object.keys(diff).length) out[layer] = diff;
  }
  return out;
}

export const minimalJson = (r: Recipe, indent = 0) => JSON.stringify(minimalRecipe(r), null, indent || undefined);

/** base64url of a string's UTF-8 bytes (no padding), safe to put in a URL hash. */
export function toBase64Url(text: string): string {
  let bin = '';
  for (const b of new TextEncoder().encode(text)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function fromBase64Url(text: string): string {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

export const encodeRecipe = (r: Recipe) => toBase64Url(minimalJson(r));

/** The recipe a hash payload holds, or null when it is not valid base64url JSON of a valid recipe. */
export function decodeRecipe(payload: string): Recipe | null {
  try {
    const parsed: unknown = JSON.parse(fromBase64Url(payload));
    return validate(parsed).length ? null : normalise(parsed);
  } catch {
    return null;
  }
}

/** '#r=<payload>' → the recipe it holds (null when there is none or it is bad). */
export function recipeFromHash(hash: string): Recipe | null {
  const m = /^#?r=([A-Za-z0-9_-]+)$/.exec(hash);
  return m ? decodeRecipe(m[1]) : null;
}

export const shareUrl = (r: Recipe, page: string) => `${page.split('#')[0]}#r=${encodeRecipe(r)}`;

/** Whether a tree or bush uses a feature the add-on grows (docs/RECIPE.md, T-922). */
const addOnTree = (r: Recipe) => {
  const st = r.structure as { rootNet?: number; roots?: number }, fo = r.foliage as { rosette?: number; haze?: number } | undefined;
  return (r.kind === 'tree' && ((st.rootNet ?? 0) > 0 || (st.roots ?? 0) > 0)) || ((r.kind === 'tree' || r.kind === 'bush') && ((fo?.rosette ?? 0) > 0 || (fo?.haze ?? 0) > 0));
};

/** A short snippet that grows this recipe and puts it in a three.js scene. */
export function codeSnippet(r: Recipe): string {
  return [
    `import { grow } from '@foliage/core';`,
    `import { createPlant } from '@foliage/three';`,
    // (an add-on kind, epiphytes, or a tree feature grown by the add-on (root net, stilt roots, rosettes, smoke plumes;
    // T-922): the add-on import too)
    ...((EXTRA_KINDS as readonly string[]).includes(r.kind) || r.epiphytes?.length || addOnTree(r) ? [`import '@foliage/three/extras';`] : []),
    ``,
    `const recipe = ${minimalJson(r, 2)};`,
    ``,
    `const plant = createPlant(grow(recipe), recipe);`,
    `scene.add(plant);`,
    `// each frame: plant.update(time, windStrength)`,
  ].join('\n');
}
