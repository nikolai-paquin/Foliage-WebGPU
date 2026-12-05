# Foliage wind in Unreal Engine

Written from the library's reference shader; not compiled or run in Unreal by the authors. Report problems.

Unreal materials are binary assets and cannot be shipped as text, so this is a recipe: build the material by hand and paste the snippet `FoliageWind_CustomNode.hlsl` into one Custom node. Every step below is from memory of the editor, not from running it; names of nodes and menu items may differ in your version.

## Export

```sh
npm run foliage -- export plants/tree/broadleaf/recipe.json -o out/ --lods 1,0.4,0.1 --separate --no-compress --no-quantize --wind-in-color
```

- `--no-compress`: Unreal does not read `EXT_meshopt_compression`.
- `--no-quantize`: plain floats; Unreal's importer may reject quantised meshes (Godot 4.7.2 does, tried in T-920), quantised texture coordinates need `KHR_texture_transform`, and a quantised file's `_LOD` nodes carry a scale and offset that this recipe's `LocalPos` would not undo.
- `--wind-in-color`: the wind data goes in the vertex colour, which the importer reads. Whether it keeps a custom `_WIND` attribute is not known to the authors (Godot 4.7.2 drops it, Blender 5.1.2 keeps it). The baked colours are then not in the file.

## Import

Import the `.glb` with the glTF importer (the Interchange pipeline in recent versions). One static mesh per part, one set per level of detail (`_LOD0`, `_LOD1`, ...). UNSURE: whether the importer keeps vertex colours; in the import options look for a setting like "Import vertex colors" and turn it on. UNSURE: whether it merges the level-of-detail nodes into one mesh's LODs; if not, import each `--separate` file and add them as LODs in the Static Mesh editor (LOD Settings, or Import LOD Level).

## The material

1. Create a Material. In the Details panel: Blend Mode **Masked**, **Two Sided** on, Shading Model Default Lit.
2. Texture Sample of the imported leaf (or bark) picture: its RGB to Base Color; for leaves its A to **Opacity Mask**. A scanned bark pack (the oak's) is tinted by the material's base colour factor and tiled by `KHR_texture_transform` even in a `--no-quantize` file (the oak: (1, 0.8)): multiply the texture coordinate and the colour by the same in the material. Clip value 0.5 (the *Opacity Mask Clip Value* property), the cutoff the file asks for.
3. Add a Custom node (right-click, Custom). Set **Output Type** to the three-component float one (UNSURE of the exact label; I remember it as `CMOT Float3`). Paste the code between the `FOLIAGE_WIND_BEGIN` and `FOLIAGE_WIND_END` lines of `FoliageWind_CustomNode.hlsl` into its Code box. Add inputs named exactly: `Time`, `Wind`, `WindDirX`, `WindDirY`, `Height`, `UnitScale`, `WindData`, `LocalPos`, `Normal`.
4. Wire them:
   - `Time`: a **Time** node multiplied by a scalar parameter (your time scale).
   - `Wind`: a scalar parameter `WindStrength`, 0 to 1 (better: a Material Parameter Collection value, so one change moves every plant).
   - `WindDirX`, `WindDirY`: scalar parameters, unit length together (1, 0 is along X).
   - `Height`: a scalar parameter, the plant's height in **metres**.
   - `UnitScale`: a constant 0.01.
   - `WindData`: an **Append** node joining **Vertex Color**'s RGB output with its A output into a 4-vector.
   - `LocalPos`: **Absolute World Position** minus **Object Position** (Subtract). Assumes the actor is not rotated or scaled.
   - `Normal`: **Vertex Normal WS**.
5. Custom node output to the material's **World Position Offset**.
6. Also: in recent versions, a material that moves vertices must have *Use with Nanite* off, or the mesh must not be a Nanite mesh (Nanite wind needs its own setting: UNSURE of the details; leave Nanite off for these plants).

## Things to check in the editor

- That Vertex Color reaches the Custom node unconverted (it is linear data; the wind must not be gamma-adjusted). Godot 4.7.2 and Blender 5.1.2 keep it unconverted (tried); Unreal not tried. A quick check: wire `WindData.r` to Emissive on a tree; it should rise evenly from black at the ground to white at the top, not reach mid-grey a short way up (which would be sRGB conversion).
- Which ground axes the importer maps the glTF x and z onto; swap or negate `WindDirX` / `WindDirY` if the wind goes the wrong way.
- That the glTF y-up to Unreal's z-up conversion leaves the plant standing; the snippet assumes it does.
- Back faces of leaves lit: Two Sided with the default two-sided lighting should do it; there is no light-through-leaves term in this material (add a Subsurface Color or the Two Sided Foliage shading model if you want one).

The collision file and the textures: see `engines/README.md`.
