// A plant's triangle budget at a level of detail, and the order in which its parts give way to it.
//
// Every low plant (flower, grass, fern, litter) is built for a budget that falls smoothly with `detail`: a share
// detail^1.2 of its full-detail triangles (0.44 at 0.5, 0.14 at 0.2, 0.063 at 0.1: the middle of the bands the
// level-of-detail tests ask for), so a dense plant and a sparse one land at the same share. The method is the
// budget-driven selection of discrete levels of detail in T. Funkhouser and C. Séquin, "Adaptive display algorithm
// for interactive frame rates during visualization of complex virtual environments" (SIGGRAPH 1993): each part has a
// cost and a benefit, and the cheapest loss of benefit is taken first. Here the benefit is fixed by botany rather
// than measured: secondary parts (stem leaves, then leaflets, then buds and stamens, then extra stems) go first,
// whole, spread evenly through the plant by the golden ratio, before the outline (the main stems, heads, basal
// leaves) is touched; the generator's own coarser segments simplify what remains.

/** The share of full detail's triangles a plant may use at `detail` (0..1). */
export const shareAt = (detail: number) => (detail >= 1 ? 1 : Math.max(0, detail) ** 1.2);

/** Whether the `i`th part of a class is kept when a share `keep` of the class is: spread evenly by the golden ratio,
 * so a half keeps every other one and the survivors stay scattered through the plant. */
export const kept = (i: number, keep: number) => keep >= 1 || ((i * 0.6180339887 + 0.29) % 1) < keep;

/** The share of each class to keep so `excess` triangles go, the first classes emptied first. */
export function dropInOrder(excess: number, costs: number[]): number[] {
  return costs.map((c) => {
    if (excess <= 0 || c <= 0) return 1;
    const k = Math.max(0, 1 - excess / c);
    excess -= c;
    return k;
  });
}

/**
 * Builds a plant within `target` triangles. `build(keep, cost)` grows it keeping the share `keep[c]` of each class c
 * of droppable parts and adds what each class cost into `cost`. The first build keeps everything; if it is over, the
 * second drops the classes in order to fit (a third asks for any shortfall). All builds see the same seed, so the result is deterministic.
 */
export function withinBudget<G extends { stats: { triangles: number } }>(classes: number, target: number, build: (keep: number[], cost: number[]) => G): G {
  const cost = new Array<number>(classes).fill(0);
  const first = build(new Array<number>(classes).fill(1), cost);
  if (first.stats.triangles <= target) return first;
  const second = build(dropInOrder(first.stats.triangles - target, cost), new Array<number>(classes).fill(0));
  // (the parts of a class differ in size, so the drop can fall a little short: once more, asking for the shortfall too)
  if (second.stats.triangles <= target) return second;
  return build(dropInOrder(first.stats.triangles - target + (second.stats.triangles - target) * 1.5, cost), new Array<number>(classes).fill(0));
}

/** Counts the triangles a part adds into its class (minus what nested parts already counted for theirs). */
export function tallier(count: () => number, cost: number[]) {
  return (c: number, f: () => void) => {
    const t = count(), before = cost.reduce((a, b) => a + b, 0);
    f();
    if (c >= 0) cost[c] += count() - t - (cost.reduce((a, b) => a + b, 0) - before);
  };
}
