// Bulk export: the plan (which files, under which names) and the run (export each, write a manifest) for
// `foliage export` with several recipes, a folder, or --seeds / --ages / --seasons. No file system here (the command
// reads and writes; this file takes and returns data), so it also runs in the browser and under the tests.
import { grow, normalise, type Recipe } from '@foliage/core';
import { EXPORT_CLUSTER, type ExportResult } from './glb';
import { shippedLevels, shippedMeshName } from './shipped';

/** The kinds a recipe may have (base runtime and add-on), for checking --kind. */
export const KINDS = ['tree', 'bush', 'grass', 'fern', 'flower', 'rock', 'log', 'fungus', 'litter', 'palm', 'bamboo', 'succulent'] as const;
/** The most seeds --seeds N will make per recipe (a typo guard). */
export const MAX_SEEDS = 1000;
const SEED_MODULUS = 4294967296;

/** One value list the command line gave: undefined when the flag was not used (that part is then left as the recipe has it). */
export interface Variation { seeds?: number[]; ages?: number[]; seasons?: number[] }

/** A comma list of numbers within a range; throws a plain message naming the flag. */
export function parseNumberList(flag: string, text: string, min: number, max: number): number[] {
  const parts = text.split(',').map((s) => s.trim());
  const out = parts.map((s) => (s === '' ? NaN : Number(s)));
  if (!out.length || out.some((n) => !Number.isFinite(n) || n < min || n > max)) throw new Error(`${flag} takes numbers from ${min} to ${max}, comma-separated (got "${text}")`);
  if (new Set(out).size !== out.length) throw new Error(`${flag} has a value twice (got "${text}")`);
  return out;
}

/** The seeds to make for one recipe. Rule: "--seeds N" (one whole number, 1 or more) is a count, the recipe's own
 * seed and the N-1 whole numbers after it (wrapping at 2^32); "--seeds 7,12,40" (a list; "--seeds 7," for just one) is
 * those exact seeds, the same for every recipe. */
export function seedList(text: string, recipeSeed: number): number[] {
  if (!text.includes(',')) {
    const n = Number(text.trim());
    if (!Number.isInteger(n) || n < 1 || n > MAX_SEEDS) throw new Error(`--seeds takes a count from 1 to ${MAX_SEEDS} (the recipe's seed and the ones after it) or a list such as 7,12,40 (got "${text}")`);
    return Array.from({ length: n }, (_, i) => (Math.trunc(recipeSeed) + i) % SEED_MODULUS);
  }
  const list = text.split(',').filter((s) => s.trim() !== '').map((s) => Number(s.trim()));
  if (!list.length || list.some((s) => !Number.isInteger(s) || s < 0 || s >= SEED_MODULUS)) throw new Error(`--seeds list takes whole numbers from 0 to ${SEED_MODULUS - 1} (got "${text}")`);
  if (new Set(list).size !== list.length) throw new Error(`--seeds has a value twice (got "${text}")`);
  return list;
}

/** A file name part for a number: as JavaScript prints it (0.3 is "0.3", 1 is "1"). */
export const numberName = (n: number) => String(n);

export interface BatchInput { path: string; recipe: Recipe }
export interface BatchJob {
  /** The recipe as it is exported: its seed, age and season set from the plan. */
  recipe: Recipe;
  source: string;
  id: string;
  kind: string;
  seed: number;
  age: number;
  season: number;
  /** The seed given to the exporter (undefined: the recipe's own, left alone). */
  seedOption: number | undefined;
  /** The path of the file below the output folder, forward slashes: <kind>/<id>/<name>.glb. */
  file: string;
  /** The file name without its folder and extension (the _LOD<n> files add to it). */
  name: string;
  /** T-921: the shipped mesh the recipe names (structure.mesh), when one is exported in its place: the file is the
   * same whatever the seed, age and season, so it is planned once. */
  fixed?: string;
}

/** Plan the files: every input recipe (in the order given) times its seeds, ages and seasons (seeds outermost, then
 * ages, then seasons). Parts that were not varied leave no mark in the name: <id>_s<seed>_a<age>_t<season>.glb.
 * `kinds` keeps only those kinds. Throws when two files would get the same path. */
export function planBatch(inputs: BatchInput[], vary: { seeds?: string; ages?: number[]; seasons?: number[] }, kinds?: string[], baseSeed?: number, isFixed: (recipe: Recipe) => boolean = (r) => shippedMeshName(r) !== null): BatchJob[] {
  const jobs: BatchJob[] = [];
  for (const { path, recipe } of inputs) {
    if (kinds && !kinds.includes(recipe.kind)) continue;
    const n = normalise(recipe);
    const own = baseSeed ?? n.seed;
    // (a shipped mesh: one file under the plain id, the variations having nothing to vary; checked as usual below)
    if (isFixed(recipe)) {
      if (vary.seeds !== undefined) seedList(vary.seeds, own);
      jobs.push({ recipe: { ...recipe } as Recipe, source: path, id: n.id, kind: n.kind, seed: own, age: n.age ?? 1, season: n.season ?? 0.25, seedOption: baseSeed, file: `${n.kind}/${n.id}/${n.id}.glb`, name: n.id, fixed: shippedMeshName(recipe) ?? 'shipped' });
      continue;
    }
    const seeds = vary.seeds !== undefined ? seedList(vary.seeds, own) : [undefined];
    const ages = vary.ages ?? [undefined];
    const seasons = vary.seasons ?? [undefined];
    for (const seed of seeds) for (const age of ages) for (const season of seasons) {
      const r = { ...recipe } as Recipe;
      if (age !== undefined) r.age = age;
      if (season !== undefined) r.season = season;
      const name = [n.id, seed !== undefined ? `s${seed}` : '', age !== undefined ? `a${numberName(age)}` : '', season !== undefined ? `t${numberName(season)}` : ''].filter(Boolean).join('_');
      jobs.push({
        recipe: r, source: path, id: n.id, kind: n.kind, seed: seed ?? own, age: age ?? n.age ?? 1, season: season ?? n.season ?? 0.25,
        seedOption: seed ?? baseSeed, file: `${n.kind}/${n.id}/${name}.glb`, name,
      });
    }
  }
  const seen = new Map<string, string>();
  for (const j of jobs) {
    const from = seen.get(j.file);
    if (from !== undefined) throw new Error(`${from} and ${j.source} would both write ${j.file}: two recipes have the same kind and id`);
    seen.set(j.file, j.source);
  }
  return jobs;
}

/** Height (the top, in metres above the ground at the origin) and footprint radius (the farthest any vertex is from
 * the vertical axis through the origin) of a plant as exported at its most detailed level. */
export function measure(recipe: Recipe, detail: number, seed: number | undefined): { height: number; footprint: number } {
  const r = normalise(recipe);
  if (seed !== undefined) r.seed = Math.trunc(Math.abs(seed)) % SEED_MODULUS;
  // (the same cluster setting as the exporter, so the foliage's reach is the exported one)
  const grown = r.kind === 'tree' || r.kind === 'bush' ? { ...r, foliage: { ...r.foliage, cluster: Math.max(r.foliage.cluster ?? 0, EXPORT_CLUSTER) } } as Recipe : r;
  const g = grow({ ...grown, detail });
  let footprint = 0;
  for (const m of Object.values(g.parts)) {
    if (!m) continue;
    const p = m.positions;
    for (let i = 0; i < p.length; i += 3) footprint = Math.max(footprint, Math.hypot(p[i], p[i + 2]));
  }
  const round = (x: number) => Math.round(x * 1000) / 1000;
  return { height: round(g.bounds.max[1]), footprint: round(footprint) };
}

/** Height and footprint, as measure gives them, of positions in metres (a shipped mesh's finest level). */
export function measureMesh(p: Float32Array): { height: number; footprint: number } {
  let top = -Infinity, footprint = 0;
  for (let i = 0; i < p.length; i += 3) { top = Math.max(top, p[i + 1]); footprint = Math.max(footprint, Math.hypot(p[i], p[i + 2])); }
  const round = (x: number) => Math.round(x * 1000) / 1000;
  return { height: round(top), footprint: round(footprint) };
}

/** What one exported file is, as the manifest has it. */
export interface ManifestFile {
  file: string;
  id: string;
  kind: string;
  seed: number;
  age: number;
  season: number;
  /** Triangles of each level of detail in the file, most detailed first; on a snowy plant, snowTriangles: how many of
   * them are drawn with the snow materials (in a second primitive over the same vertices, T-931). */
  lods: { name: string; detail: number; triangles: number; snowTriangles?: number }[];
  bytes: number;
  /** Metres: the plant's top, and the radius it covers on the ground. */
  height: number;
  footprint: number;
  /** The one-file-per-level copies (--separate), when written. */
  separate?: { file: string; bytes: number }[];
  /** T-921: why a file stands for more than its row says (a shipped mesh: one file whatever was varied). */
  note?: string;
}
export interface Manifest { format: 1; generator: string; files: ManifestFile[]; failed: { file: string; error: string }[] }

/** What the command supplies to turn a job into bytes: the export (the exporter with the command's options), and
 * the file writer. A further per-file product (a collision shape, say) is another optional member here and another
 * entry in `extra` below. */
export interface BatchHooks {
  exportJob(job: BatchJob): Promise<{ result: ExportResult; separate?: { name: string; bytes: Uint8Array; triangles: number }[] }>;
  write(file: string, bytes: Uint8Array): void;
  /** Called after each file, for progress lines. */
  report?(line: string): void;
  /** The most detailed level (recipe `detail`) for measuring height and footprint. */
  detail?: number;
}

/** Export every job in order, writing files through the hooks; one failing does not stop the rest. Returns the manifest
 * (files sorted by path; no times in it) and the total bytes written. */
export async function runBatch(jobs: BatchJob[], hooks: BatchHooks, generator: string): Promise<{ manifest: Manifest; bytes: number }> {
  const files: ManifestFile[] = [];
  const failed: { file: string; error: string }[] = [];
  let bytes = 0;
  for (const job of jobs) {
    try {
      const { result, separate } = await hooks.exportJob(job);
      hooks.write(job.file, result.glb);
      bytes += result.glb.length;
      const sep: { file: string; bytes: number }[] = [];
      for (const s of separate ?? []) {
        const file = `${job.file.replace(/[^/]*$/, '')}${s.name}.glb`;
        hooks.write(file, s.bytes);
        bytes += s.bytes.length;
        sep.push({ file, bytes: s.bytes.length });
      }
      // (a shipped mesh is measured from the file itself, its finest level, not from the grown fallback)
      const size = job.fixed ? measureMesh(shippedLevels(result.glb)[0].positions) : measure(job.recipe, hooks.detail ?? result.lods[0]?.detail ?? 1, job.seedOption);
      const entry: ManifestFile = {
        file: job.file, id: job.id, kind: job.kind, seed: job.seed, age: job.age, season: job.season,
        lods: result.lods.map((l) => ({ name: l.name, detail: l.detail, triangles: l.triangles, ...(l.snowTriangles ? { snowTriangles: l.snowTriangles } : {}) })),
        bytes: result.glb.length, height: size.height, footprint: size.footprint,
      };
      if (sep.length) entry.separate = sep;
      if (job.fixed) entry.note = `a fixed model (structure.mesh ${job.fixed}), written once: the seeds, ages and seasons asked for do not change it`;
      files.push(entry);
      hooks.report?.(`${job.file}  ${(result.glb.length / 1024).toFixed(1)} KB  ${entry.lods.map((l) => `${l.triangles} triangles`).join(', ')}`);
    } catch (err) {
      failed.push({ file: job.file, error: err instanceof Error ? err.message : String(err) });
      hooks.report?.(`FAILED ${job.file}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  files.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
  return { manifest: { format: 1, generator, files, failed }, bytes };
}

/** The manifest as written: two-space JSON, a final newline. */
export const manifestText = (m: Manifest) => `${JSON.stringify(m, null, 2)}\n`;
