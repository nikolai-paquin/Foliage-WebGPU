# Engine material files

Written from the library's reference shader; not compiled or run in Unity or Unreal by the authors. The Godot file was compiled and drawn in Godot 4.7.2 (macOS; Metal, Vulkan and OpenGL 3 renderers) in T-920, and its `WIND_IN_CUSTOM0` path with files from `--engine godot` in T-921 (Metal and OpenGL 3); `godot/foliage_lods.gd` was run as an import script in Godot 4.7.2 headless. Other Godot versions not tried. Report problems.

An exported GLB carries the wind data but no wind motion (docs/EXPORT.md, "What travels in the file is data, not behaviour"). These files are the missing half: a vertex shader per engine that moves the plant as the studio does, ported from the reference GLSL in docs/EXPORT.md (which is simplified from `packages/three/src/glsl/wind.ts`, after Sousa, "Vegetation Procedural Animation and Shading in Crysis", GPU Gems 3, ch. 16, 2007). They have the main bend, branch bob and leaf flutter only. The studio's gusts (vary the strength over time yourself), pointer push and brush are not here.

| Engine | File |
|---|---|
| Godot 4 | `godot/foliage_wind.gdshader`, `godot/foliage_lods.gd` (levels of detail) |
| Unity, Universal Render Pipeline | `unity/FoliageWind.shader` |
| Unreal | `unreal/README.md` and `unreal/FoliageWind_CustomNode.hlsl` |

Names across engines: the reference's `uTime`, `uWind`, `uWindDir`, `uHeight` are the time (in seconds, times a scale), the wind strength 0..1, the wind's direction across the ground (x, z) as a unit vector, and the plant's height in metres.

## Export flags

One flag per engine (it prints the flags it stands for): `--engine godot` = `--no-compress --no-quantize --wind-in-uv`; `--engine unity` and `--engine unreal` = `--no-compress --no-quantize --wind-in-color`. The default file (meshopt, quantised) does not import in Godot 4.7.2 or Blender 5.1.2. What each flag is for:

- `--wind-in-uv` (Godot): the wind in `TEXCOORD_2` (r, g) and `TEXCOORD_3` (b, a), which Godot 4.7.2 carries into `CUSTOM0` unchanged (tried), so `COLOR_0` keeps the baked colours. Uncomment `#define WIND_IN_CUSTOM0` in `foliage_wind.gdshader`; it then multiplies `COLOR` into the albedo.

The older layout, for all three engines:

```sh
npm run foliage -- export plants/tree/broadleaf/recipe.json -o out/ --lods 1,0.4,0.1 --separate --no-compress --no-quantize --wind-in-color
```

- `--no-compress`: none of the three reads `EXT_meshopt_compression` (Unity can with an extra package). Tried: Godot 4.7.2 and Blender 5.1.2 both refuse such files.
- `--no-quantize`: plain float positions and texture coordinates. **Godot 4.7.2 refuses any file that requires `KHR_mesh_quantization`** (tried: "required extension 'KHR_mesh_quantization' is not supported"), so in Godot this flag is not optional. In every engine a quantised file puts a scale and offset on each `_LOD` node, so the mesh's own space is whole-number steps, not metres, and these shaders (which work in the mesh's own space) would move it wrongly. (Costs file size; see `foliage info`.)
- `--wind-in-color`: the wind data goes in `COLOR_0`. Godot 4.7.2 drops `_WIND` (tried: no custom array arrives) and keeps `COLOR` as the file's numbers, linear, to 8 bits. Blender 5.1.2 keeps `_WIND`. Unity's and Unreal's importers were not tried. The price: the baked colours (`COLOR_0` as colour) are not written, so colour comes from the pictures and material factors alone, and the season-turned leaf colours are not carried. If you know your engine keeps `_WIND`, leave the flag off and read that attribute instead; the shaders then need their wind input changed from the vertex colour to it.

The wind data is **linear**: it must not be converted from sRGB on import. Godot 4.7.2 does not convert it (tried); in Unity and Unreal check this first if the sway looks wrong.

Scanned bark packs (the oak's, for one) are tiled by `KHR_texture_transform` even in a `--no-quantize` file (the oak: scale (1, 0.8)) and tinted by the material's base colour factor. Copy both into the wind material: Godot `uv_scale` / `albedo_tint` from the imported material's `uv1_scale` / `albedo_color`; Unity the material's Tiling and `_BaseColor`; Unreal a texture-coordinate multiply and a tint.

## Godot 4

1. Import the `.glb` (drop it in the project). Open it as a new inherited scene; the nodes `<id>_LOD0`, `<id>_LOD1`, ... hold one mesh per part (`_bark`, `_leaves`, ...).
2. For each part, give its MeshInstance3D a ShaderMaterial using `foliage_wind.gdshader`; copy the imported material's picture into `albedo_texture` (leaves: the leaf atlas, bark: the bark tile), its `albedo_color` into `albedo_tint` and its `uv1_scale` / `uv1_offset` into `uv_scale` / `uv_offset`. Set `plant_height` to the plant's height; animate `wind_strength` from a script for gusts. Godot already turns the normal round on back faces under `cull_disabled` (tried, Forward+ and Compatibility): do not flip it again.
   Without the wind shader: the imported StandardMaterial3D has *Vertex Color > Use as Albedo* off (tried), so the baked colours of a file exported without `--wind-in-color` do not show until you turn it on.
3. Levels of detail: the `_LOD<n>` nodes arrive as separate Node3D nodes, all shown at once (tried; Godot reads neither `MSFT_lod` nor any naming rule for levels). Copy `godot/foliage_lods.gd` into the project and pick it as the `.glb`'s Import Script (Import tab), then Reimport: it sets each level's meshes' visibility ranges from the plant's height (Godot's default 75° field of view and the file's screen-share hints: an oak 20 m tall switches at 26 m and 52 m; `DISTANCE_SCALE` in the script moves them out). Tried headless in Godot 4.7.2 on an oak and a fern. Godot may also build its own meshes' LODs on import (the importer's "Generate LODs" option); turn it off for these files, since the file already has them.

## Unity (URP)

1. Import the `.glb` with glTFast (package `com.unity.cloud.gltfast`). Without `--no-compress` you also need its meshopt decompression package.
2. Create a Material from `Foliage/FoliageWind` per part; give it the part's picture as `_BaseMap`; set `_PlantHeight`. Assign it to the renderers (replace glTFast's materials).
3. Levels of detail: the nodes are named `_LOD0`, `_LOD1`, ... after Unity's convention. Put them under one GameObject with an LOD Group component and assign each node's renderers to its level, with your own screen-height thresholds (`extras` on the LOD0 node carry hints; read docs/EXPORT.md). The impostor level, if you exported one, needs its own shader (docs/EXPORT.md).
4. **Built-in pipeline**: `FoliageWind.shader` will not compile there (it includes URP files). Write a surface shader (`#pragma surface surf Lambert vertex:vert addshadow`) with `Cull Off` and `alphatest:_Cutoff`, and copy the `FoliageWindOffset` function and its constants (the block between `FOLIAGE_WIND_BEGIN` and `FOLIAGE_WIND_END`) into it, calling it from `vert` with `v.vertex.xyz`, `v.normal`, `v.color`. Untested; `addshadow` makes the shadow sway too.

## Unreal

See `unreal/README.md`: the material is built by hand around one Custom node, whose code is `unreal/FoliageWind_CustomNode.hlsl`.

## The collision file

The exporter can write a separate, simple collision mesh next to the plant; see docs/EXPORT.md for how to ask for it and what it holds (the collision file written by the exporter). In each engine you import it as its own mesh and use it for physics only, not for drawing:

- Godot: export it with `--colliders --collider-suffix -convcolonly`. In Godot 4.7.2 (tried) each node becomes a StaticBody3D with a CollisionShape3D holding a ConvexPolygonShape3D, and nothing is drawn: 8 shapes for the oak (capsules and the foot hull), 1 for the boulder's hull. The collision file is always plain floats with no extensions, so it imports whatever flags the plant was exported with.
- Unity: put it on a child object with a MeshCollider (tick Convex for moving bodies) and turn its MeshRenderer off.
- Unreal: import it as a static mesh, and in the Static Mesh editor use it as the Collision (or name it `UCX_<name>` for the importer to read as a convex hull). Unsure that the glTF importer honours `UCX_` names.

## Textures

- The leaf atlas is 512 px, 4 x 4 cells (docs/EXPORT.md): colour with alpha, and a normal map at a quarter of the size. Alpha is a cut-out: Godot alpha scissor, Unity `clip()`, Unreal Masked, all at 0.5 (what the file's material asks for).
- Normal maps are not used by these files (they would need tangents the shader does not build). Use each engine's own material for a normal map, or add one yourself.
- Engines build their own mipmaps, so distant leaves may thin a little (docs/EXPORT.md). If so, lower the cutoff slightly or turn on the engine's alpha-to-coverage, if it has one.
- The bark tile is 128 x 256 px; its coordinates repeat (u twice round a branch, v in tiles along it), so the texture must be set to **repeat**. The Godot file asks for repeat; in Unity set Wrap Mode Repeat on the texture; in Unreal leave Texture Sample tiling on.
- Textures are PNG, embedded in the GLB; the importers extract them or keep them inside. Colours that the studio paints on stone, wood, skin, petals and blades are in `COLOR_0` and are not carried with `--wind-in-color`; those parts will need a colour set by hand (their material factor is the recipe's main colour, with `--no-textures` or untextured parts).
