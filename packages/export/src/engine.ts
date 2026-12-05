// Engine presets (T-921): one name that sets the export options a given engine's importer needs, so a single flag
// (`--engine godot`, `{ engine: 'godot' }`, the studio's "For" list) gives a file that imports. What each engine
// needs was found by importing the 20-plant spread in Godot 4.7.2 and Blender 5.1.2 (T-920, re-run in T-921):
//   godot   Godot 4.7.2 refuses any file that requires EXT_meshopt_compression or KHR_mesh_quantization, and drops
//           custom attributes such as _WIND; TEXCOORD_2 and TEXCOORD_3 arrive in CUSTOM0 unchanged, so the wind
//           rides there and COLOR_0 keeps the baked colours.
//   blender Blender 5.1.2 refuses EXT_meshopt_compression; it reads KHR_mesh_quantization and keeps _WIND.
//   unity, unreal  not tried (no engine here). Plain data, as their importers are documented to read it, and the
//           wind in COLOR_0, which is what engines/unity/FoliageWind.shader and engines/unreal read.
//   three   three.js reads everything (with MeshoptDecoder): the default, smallest file.
import type { ExportOptions } from './glb';

export const ENGINES = ['godot', 'blender', 'unity', 'unreal', 'three'] as const;
export type Engine = (typeof ENGINES)[number];

/** The options an engine needs, and the command-line flags that are the same thing (for printing what was chosen). */
export const ENGINE_PRESETS: Record<Engine, { options: Pick<ExportOptions, 'compress' | 'quantize' | 'wind'>; flags: string[] }> = {
  godot: { options: { compress: 'none', quantize: false, wind: 'TEXCOORD_2' }, flags: ['--no-compress', '--no-quantize', '--wind-in-uv'] },
  blender: { options: { compress: 'none' }, flags: ['--no-compress'] },
  unity: { options: { compress: 'none', quantize: false, wind: 'COLOR_0' }, flags: ['--no-compress', '--no-quantize', '--wind-in-color'] },
  unreal: { options: { compress: 'none', quantize: false, wind: 'COLOR_0' }, flags: ['--no-compress', '--no-quantize', '--wind-in-color'] },
  three: { options: {}, flags: [] },
};

/** The options with an engine's preset under them: what the caller set itself wins. Throws on an unknown name. */
export function withEngine(options: ExportOptions): ExportOptions {
  if (options.engine === undefined) return options;
  const p = ENGINE_PRESETS[options.engine];
  if (!p) throw new Error(`unknown engine "${options.engine}" (${ENGINES.join(', ')})`);
  const out: ExportOptions = { ...p.options };
  for (const [k, v] of Object.entries(options)) if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  return out;
}
