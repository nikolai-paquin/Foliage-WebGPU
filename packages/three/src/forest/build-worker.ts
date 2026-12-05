// A Web Worker that builds one species for the cluster forest off the page's main thread: the recipe grown, its leaves
// made solid and clustered (@foliage/core/cluster buildClusters), and its far level voxelised (voxeliseExact). The
// page starts one worker a species, so the species build side by side on as many cores as there are, and the page
// stays responsive meanwhile. Results come back with their typed arrays transferred, not copied. Nothing is cached.
//
//   const w = new Worker(new URL('./build-worker.ts', import.meta.url), { type: 'module' });
//   w.postMessage({ recipe, leafTriangles?, voxelRes? });
//   w.onmessage = (e) => e.data.stage === 'done' ? use(e.data.plant, e.data.voxel) : progress(e.data.stage);
//
// (not part of the @foliage/three/forest entry: a page loads it as a worker through its own bundler)
import { grow, normalise, type Recipe } from '@foliage/core';
import { buildClusters, voxeliseExact } from '@foliage/core/cluster';

/** instanced: leaves as records (core's LeafRecords): every leaf at life size, no leaf triangles stored. */
/** thinError, kiteFloor, leafPx: core's SolidOptions of the same names (measuring the cut, T-1134, T-1137). */
export interface BuildRequest { recipe: Recipe; leafTriangles?: number; voxelRes?: number; instanced?: boolean; thinError?: number; kiteFloor?: number; leafPx?: number }

interface WorkerScope { postMessage(m: unknown, transfer?: Transferable[]): void; onmessage: ((e: MessageEvent<BuildRequest>) => void) | null }
const scope = self as unknown as WorkerScope;

scope.onmessage = (e) => {
  try {
    const recipe = normalise(e.data.recipe);
    const t0 = performance.now();
    scope.postMessage({ stage: 'clustering' });
    const plant = buildClusters(recipe, grow({ ...recipe, detail: 1 }), { ...(e.data.leafTriangles ? { leafTriangles: e.data.leafTriangles } : {}), instanced: !!e.data.instanced, ...(e.data.thinError ? { thinError: e.data.thinError } : {}), ...(e.data.kiteFloor ? { kiteFloor: e.data.kiteFloor } : {}), ...(e.data.leafPx ? { leafPx: e.data.leafPx } : {}) });
    const t1 = performance.now();
    scope.postMessage({ stage: 'voxelising' });
    const voxel = voxeliseExact(plant, e.data.voxelRes ?? 96, recipe);
    const t2 = performance.now();
    const buffers = [plant.vertices, plant.indices, plant.clusters, plant.clusterInfo, plant.levels, voxel.bricks, voxel.colour, voxel.normal, voxel.occlusion, voxel.barkShare, voxel.petalShare, ...(plant.leaves ? [plant.leaves.records, plant.leaves.tplVertices, plant.leaves.tplIndices, plant.leaves.tpl] : [])]
      .filter((a): a is NonNullable<typeof a> => !!a).map((a) => a.buffer as ArrayBuffer);
    scope.postMessage({ stage: 'done', plant, voxel, ms: { cluster: Math.round(t1 - t0), voxel: Math.round(t2 - t1) } }, [...new Set(buffers)]);
  } catch (err) {
    scope.postMessage({ stage: 'failed', message: (err as Error).message });
  }
};
