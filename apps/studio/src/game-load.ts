// What the studio's game-tier views share (the studio's level switch, levels.ts, and the test page, game-view.ts): the
// game entries are loaded here, with import(), only when a view first asks, so a page that never shows a game form
// never fetches them; and two counts of what an object would draw.
import type * as THREE from 'three';

/** Loads the game tier (and the add-on kinds' detailed forms it bakes from) and returns its functions. */
export async function loadGame() {
  // (the add-on kinds' trees, root nets, stilts, rosettes, fallen trees: their detailed form needs the extras)
  await import('@foliage/three/extras');
  const [{ growGame, growGameLeaf, gameLeafFarBudget, gameFarLeafOptions }, { createGamePlant, bakeGamePlant, createLeafNearPlant, leafNearBudget }] = await Promise.all([import('@foliage/core/game'), import('@foliage/three/game')]);
  // (T-947, a test: the 'leaf' near form, the detailed plant thinned to a triangle budget)
  // (T-951: and the leaf near form's triangle ceiling by plant, core's gameLeafBudget)
  // (T-956: and the leaf far form's, core's gameLeafFarBudget)
  return { growGame, createGamePlant, bakeGamePlant, growGameLeaf, createLeafNearPlant, leafNearBudget, gameLeafFarBudget, gameFarLeafOptions };
}
export type GameModules = Awaited<ReturnType<typeof loadGame>>;

/** Triangles an object's indexed meshes hold. */
export const tris = (o: THREE.Object3D) => { let n = 0; o.traverse((m) => { const g = (m as THREE.Mesh).geometry; if (g?.index) n += g.index.count / 3; }); return n; };
/** Meshes (draw calls) an object holds. */
export const calls = (o: THREE.Object3D) => { let n = 0; o.traverse((m) => { if ((m as THREE.Mesh).isMesh) n++; }); return n; };

/** A GPU timer for one frame at a time under either renderer (T-1117a, the game tier's cost figures): on WebGL the
 * EXT_disjoint_timer_query_webgl2 timer round the draw, ended by a one-pixel read so no two frames overlap; on WebGPU
 * three.js's timestamp queries, resolved after each frame (the render passes' own time, summed: the shadow pass and
 * the main pass; WebGL's timer also counts the gaps between passes). `time` gives the GPU milliseconds and the CPU
 * milliseconds the draw call took to submit, or null for the GPU when there is no timer or the GPU was disjoint. */
export function frameTimer(renderer: THREE.WebGLRenderer) {
  const r = renderer as unknown as { isWebGPURenderer?: boolean; hasFeature(f: string): boolean; backend: { trackTimestamp?: boolean }; resolveTimestampsAsync(t?: string): Promise<number | undefined> };
  if (r.isWebGPURenderer) {
    // (the WebGPU device is asked for every feature it has, so the timestamps can be switched on after the renderer is made)
    r.backend.trackTimestamp = r.hasFeature('timestamp-query');
    const ok = !!r.backend.trackTimestamp;
    return {
      ok, kind: 'webgpu-timestamp',
      async time(draw: () => void) {
        // (anything drawn since the last resolve, the bakes and the stage's own frames, is cleared first)
        if (ok) await r.resolveTimestampsAsync('render');
        const t0 = performance.now(); draw(); const cpu = performance.now() - t0;
        const ms = ok ? await r.resolveTimestampsAsync('render') : undefined;
        return { gpu: typeof ms === 'number' && ms > 0 ? ms : null, cpu };
      },
    };
  }
  const gl = renderer.getContext() as WebGL2RenderingContext, px = new Uint8Array(4);
  const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') as { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
  return {
    ok: !!ext, kind: 'webgl-timer-query',
    async time(draw: () => void) {
      const q = ext ? gl.createQuery() : null, t0 = performance.now();
      if (q) gl.beginQuery(ext!.TIME_ELAPSED_EXT, q);
      draw();
      const cpu = performance.now() - t0;
      if (q) gl.endQuery(ext!.TIME_ELAPSED_EXT);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      if (!q) return { gpu: null, cpu };
      for (let k = 0; k < 200 && !gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE); k++) await new Promise((ok) => setTimeout(ok, 1));
      const disjoint = gl.getParameter(ext!.GPU_DISJOINT_EXT), avail = gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE);
      const ms = !disjoint && avail ? gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6 : null;
      gl.deleteQuery(q);
      return { gpu: ms, cpu };
    },
  };
}

/** Times named states in turn (T-1117a): each rep after a warm-up draws every state once per frame, the order turned
 * each rep so no state always follows the same one (machine load and the GPU's clock fall on all alike); per state the
 * median over reps of each rep's median GPU and CPU time, with the lowest and highest rep. */
export async function timeStates(renderer: THREE.WebGLRenderer, names: string[], apply: (name: string) => void, draw: () => void, frames = 40, reps = 5, warm = 20) {
  const timer = frameTimer(renderer);
  const med = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : NaN; };
  for (let f = 0; f < warm; f++) for (const n of names) { apply(n); await timer.time(draw); }
  const per: Record<string, { gpu: number[]; cpu: number[] }> = Object.fromEntries(names.map((n) => [n, { gpu: [], cpu: [] }]));
  for (let r = 0; r < reps; r++) {
    const order = names.map((_, k) => names[(k + r) % names.length]);
    const got: Record<string, { gpu: number[]; cpu: number[] }> = Object.fromEntries(names.map((n) => [n, { gpu: [], cpu: [] }]));
    for (let f = 0; f < frames; f++) for (const n of order) { apply(n); const t = await timer.time(draw); if (t.gpu !== null) got[n].gpu.push(t.gpu); got[n].cpu.push(t.cpu); }
    for (const n of names) { if (got[n].gpu.length) per[n].gpu.push(med(got[n].gpu)); per[n].cpu.push(med(got[n].cpu)); }
  }
  const sum = (a: number[]) => (a.length ? { median: +med(a).toFixed(3), lo: +Math.min(...a).toFixed(3), hi: +Math.max(...a).toFixed(3) } : null);
  return { timer: timer.kind, timed: timer.ok, frames, reps, states: Object.fromEntries(names.map((n) => [n, { gpu: sum(per[n].gpu), cpu: sum(per[n].cpu) }])) };
}
