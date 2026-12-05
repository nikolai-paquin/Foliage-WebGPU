// The epiphytes' small shared facts, kept in the base runtime because the leaf atlas painter and the bark's moss read
// them: which atlas cells their pictures go in, what to paint there, and the moss amount. Growing the epiphytes
// themselves (vine.ts) is in @foliage/core/extras.
import type { Recipe } from './recipe';

/** The leaf atlas cells (column, row) the epiphytes' pictures are painted into: the atlas's right-hand column, cluster
 * cells otherwise (a host's cluster cards there move one column left when it carries epiphytes). */
export const EPI_CELL = { leaf: [3, 3], flower: [3, 2], strand: [3, 1], tuft: [3, 0] } as const;
/** A climber's painted leaf by type when the entry names none, and its colour. */
export const VINE: Record<string, { leaf: string; colour: string; mode: number }> = {
  ivy: { leaf: 'ivy', colour: '#2f4f24', mode: 1 }, creeper: { leaf: 'ivy', colour: '#43692a', mode: 0 },
  flowering: { leaf: 'heart', colour: '#33522a', mode: 1 }, liana: { leaf: 'heart', colour: '#3b5c25', mode: 1 },
};
const CLIMBERS = ['ivy', 'creeper', 'flowering', 'liana'];

/** What the leaf atlas must paint for a recipe's epiphytes (null: nothing): the climber's leaf (shape name, colour),
 * blossom (colour), strands (colour) and moss cushions (colour). The first climber's leaf is the one painted. */
export function epiphyteCells(r: Pick<Recipe, 'epiphytes' | 'surface'>): { leaf?: string; colour?: string; flower?: string; strand?: string; tuft?: string } | null {
  const list = r.epiphytes ?? [];
  if (!list.length) return null;
  const su = r.surface as Recipe['surface'], vine = list.find((e) => CLIMBERS.includes(e.type)), o: ReturnType<typeof epiphyteCells> = {};
  if (vine) { o.leaf = vine.leaf ?? VINE[vine.type].leaf; o.colour = vine.colour ?? VINE[vine.type].colour; }
  if (list.some((e) => e.type === 'flowering')) o.flower = su.petal ?? '#f1ede2';
  const hang = list.find((e) => e.type === 'hanging-moss');
  if (hang) o.strand = hang.colour ?? '#8c9a6e';
  if (list.some((e) => e.type === 'moss')) o.tuft = su.mossColour ?? '#2f401b';
  return o;
}

/** The shader's moss amount for a recipe: surface.moss, or a moss epiphyte's amount if more. */
export const mossAmount = (r: Pick<Recipe, 'epiphytes' | 'surface'>) => Math.max(Number(r.surface?.moss ?? 0), ...(r.epiphytes ?? []).filter((e) => e.type === 'moss').map((e) => e.amount));
