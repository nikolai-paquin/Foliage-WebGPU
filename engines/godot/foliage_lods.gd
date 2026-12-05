# Levels of detail for an exported Foliage plant in Godot 4 (T-921). Tried in Godot 4.7.2, headless import, on oaks
# and a fern exported with --engine godot --lods 1,0.4,0.1; not tried in other versions.
#
# Godot's glTF importer shows every level at once: it does not read MSFT_lod (the exporter's hint), and it has no
# naming rule for levels (tried in 4.7.2: the `_LOD0`, `_LOD1`, ... nodes arrive as plain Node3D, visibility ranges 0).
# Godot switches levels by each mesh's visibility range, so this post-import script sets them.
#
# USE: select the .glb in the FileSystem dock, Import tab, Import Script: this file, Reimport. (Or in the .import file:
# import_script/path="res://engines/godot/foliage_lods.gd".)
#
# The ranges: the exporter's hint (MSFT_screencoverage on the LOD0 node) is that level i gives way when the plant
# fills less than 0.5^(i+1) of the screen's height. With a vertical field of view `FOV_DEGREES`, a plant `h` metres
# tall fills that share at distance d = h / (2 * share * tan(fov / 2)): with Godot's default 75 degrees, LOD0 to
# 1.3 h, LOD1 to 2.6 h, and so on; the last level (or the impostor) is shown to any distance. Scale the lot with
# `DISTANCE_SCALE` (above 1 keeps detail further out).
#
# A file with the game forms (Export GLB's Game near, Game far, All levels; T-946, T-950) says where each level is
# used, in metres, on its level node's extras (`foliageGame`: from, to). Godot 4 imports a node's glTF extras as its
# metadata `extras`; where every level has them, those distances are used as they are (times DISTANCE_SCALE) in place
# of the rule above (T-950, tried in Godot 4.7.2, headless import).
@tool
extends EditorScenePostImport

const FOV_DEGREES := 75.0
const DISTANCE_SCALE := 1.0
const FADE := GeometryInstance3D.VISIBILITY_RANGE_FADE_DISABLED

func _post_import(scene: Node) -> Object:
	var levels := {}
	for n in scene.find_children("*", "Node3D", true, false):
		var m := RegEx.create_from_string("_LOD(\\d+)$").search(String(n.name))
		if m: levels[int(m.get_string(1))] = n
	var impostor: Node = null
	for n in scene.find_children("*_impostor", "Node3D", true, false):
		impostor = n
	var order: Array = levels.keys()
	order.sort()
	var nodes: Array = order.map(func(k): return levels[k])
	if impostor: nodes.append(impostor)
	if nodes.size() < 2:
		return scene
	var h := _height(nodes[0])
	var t := tan(deg_to_rad(FOV_DEGREES) * 0.5)
	var ends: Array[float] = []
	var game := _game_ends(nodes)
	if game.size() == nodes.size() - 1:
		ends = game
	else:
		for i in nodes.size() - 1:
			ends.append(DISTANCE_SCALE * h / (2.0 * pow(0.5, i + 1) * t))
	for i in nodes.size():
		var begin: float = ends[i - 1] if i > 0 else 0.0
		var end: float = ends[i] if i < ends.size() else 0.0
		var targets: Array = nodes[i].find_children("*", "GeometryInstance3D", true, false)
		if nodes[i] is GeometryInstance3D: targets.append(nodes[i])
		for g in targets:
			g.visibility_range_begin = begin
			g.visibility_range_end = end
			g.visibility_range_fade_mode = FADE
	print("foliage_lods: %d levels, plant %.2f m tall, switching at %s m" % [nodes.size(), h, str(ends.map(func(e): return snappedf(e, 0.01)))])
	return scene

# The game forms' switch distances: each level's `foliageGame.to` from its extras, all but the last's; empty if any
# is missing.
func _game_ends(nodes: Array) -> Array[float]:
	var out: Array[float] = []
	for i in nodes.size() - 1:
		var e = nodes[i].get_meta("extras", null)
		if not (e is Dictionary) or not e.has("foliageGame") or not (e["foliageGame"] is Dictionary): return []
		var to = e["foliageGame"].get("to")
		if to == null: return []
		out.append(DISTANCE_SCALE * float(to))
	return out

# The height of the finest level: the top of its meshes' bounds, in the scene's space (the plant stands at 0).
func _height(level: Node) -> float:
	var top := 0.0
	for mi in level.find_children("*", "MeshInstance3D", true, false):
		var xf: Transform3D = Transform3D.IDENTITY
		var p: Node = mi
		while p != null and p is Node3D:
			xf = (p as Node3D).transform * xf
			p = p.get_parent()
		var box: AABB = xf * (mi as MeshInstance3D).mesh.get_aabb()
		top = max(top, box.end.y)
	return max(top, 0.01)
