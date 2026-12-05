// Tested: Godot 4.7.2 on macOS (Apple M4 Max). The COLOR path compiled and drew with no errors or warnings on the
// Metal and Vulkan (Forward+) and OpenGL 3 (Compatibility) renderers (T-920); the WIND_IN_CUSTOM0 path on Metal
// (Forward+) and OpenGL 3 (Compatibility), on an oak exported with --engine godot, wind 0 and 1 drawing differently
// (T-921). Not tried in other Godot versions or on other platforms. Report problems.
//
// Foliage wind for Godot 4 (spatial shader): the vertex motion of docs/EXPORT.md's reference shader (after Sousa,
// "Vegetation Procedural Animation and Shading in Crysis", GPU Gems 3, ch. 16, 2007), alpha-scissor leaves at 0.5,
// two-sided leaf lighting.
//
// Reference names -> this file: uTime = TIME * time_scale, uWind = wind_strength, uWindDir = wind_direction,
// uHeight = plant_height.
//
// EXPORT WITH:  foliage export <recipe> -o out/ --engine godot   (and uncomment WIND_IN_CUSTOM0 below), or the
// older layout read by default:  --no-compress --no-quantize --wind-in-color
//   All three are needed in Godot 4.7.2 (tried): its glTF importer refuses any file that requires
//   KHR_mesh_quantization or EXT_meshopt_compression ("required extension ... is not supported"), and it drops
//   custom attributes such as _WIND (no CUSTOM arrays arrive). COLOR arrives as the file's numbers, linear, kept to
//   8 bits (not converted from sRGB), so the wind data read from COLOR is right.
//   Consequence: the baked colours are not in the file, so albedo comes from the texture and albedo_tint alone.
//
// WIND_IN_CUSTOM0 (below, off): for a file whose wind is in TEXCOORD_2 (x, y) and TEXCOORD_3 (z, w) instead, which
// Godot 4.7.2 carries into CUSTOM0 unchanged (tried, T-921: export with --engine godot, which is --wind-in-uv).
// The baked colours then stay in COLOR and are multiplied into the albedo.
//
// USE: make a ShaderMaterial from this file for each of the plant's meshes (bark, leaves) and copy from the material
// the importer made: albedo_texture -> albedo_texture, albedo_color -> albedo_tint (a scanned bark pack's colour is
// tinted by it), uv1_scale and uv1_offset -> uv_scale and uv_offset (a scanned bark pack is tiled by
// KHR_texture_transform, e.g. (1, 0.8)). The same shader serves bark and leaves: bark vertices have wind.a = 0, so only
// the main bend and the branch bob move them. On a bark material set alpha_cutoff to 0.

shader_type spatial;
// cull_disabled = two-sided. Godot turns NORMAL round on back faces by itself under cull_disabled (seen in 4.7.2,
// Forward+ and Compatibility), so the fragment does not flip it again.
render_mode cull_disabled;

// #define WIND_IN_CUSTOM0

uniform sampler2D albedo_texture : source_color, filter_linear_mipmap, repeat_enable;
uniform vec4 albedo_tint : source_color = vec4(1.0, 1.0, 1.0, 1.0);
uniform vec2 uv_scale = vec2(1.0, 1.0);                    // the imported material's uv1_scale (KHR_texture_transform)
uniform vec2 uv_offset = vec2(0.0, 0.0);                   // the imported material's uv1_offset
uniform float roughness_value : hint_range(0.0, 1.0) = 0.8;
uniform float alpha_cutoff : hint_range(0.0, 1.0) = 0.5; // glb.ts writes alphaCutoff 0.5 on leaf materials

uniform float wind_strength : hint_range(0.0, 1.0) = 0.3; // 0 calm .. 1 a gale (uWind)
uniform vec2 wind_direction = vec2(1.0, 0.0);              // across the ground (x, z), unit length (uWindDir)
uniform float time_scale = 1.0;                            // multiplies TIME (uTime)
uniform float plant_height = 8.0;                          // the plant's height in metres (uHeight)

// FOLIAGE_WIND_BEGIN
vec4 smooth_tri(vec4 x) {
	vec4 t = abs(fract(x + 0.5) * 2.0 - 1.0);
	return t * t * (3.0 - 2.0 * t) * 2.0 - 1.0;
}

// w_data = the wind data (r height, g branch bend, b branch phase, a leaf flutter); p, n = the plant's own space.
vec3 wind_offset(vec3 p, vec3 n, vec4 w_data, float u_time) {
	float branch_phase = w_data.b * 17.0;
	float vertex_phase = dot(p, vec3(branch_phase + 3.1)) * 0.6;
	vec4 w = smooth_tri(u_time * vec4(5.13, 2.06, 0.6, 0.31) + vec4(vertex_phase, vertex_phase * 0.7, branch_phase, branch_phase * 1.3));
	vec3 dir = vec3(wind_direction.x, 0.0, wind_direction.y);
	p += (vec3(0.0, 1.0, 0.0) * (w.z + w.w) + dir * 0.8) * w_data.g * wind_strength * plant_height * 0.006;
	p += n * w_data.a * wind_strength * (w.x + w.y) * plant_height * 0.004;
	float len = length(p);
	p.xz += dir.xz * wind_strength * 0.08 * w_data.r * w_data.r * plant_height;
	return normalize(p + vec3(0.0, 1e-5, 0.0)) * len;
}
// FOLIAGE_WIND_END

void vertex() {
	// VERTEX and NORMAL are in the mesh's own space here. With --no-quantize the exported part and level nodes carry
	// no transform, so this is the plant's space (metres, root at the origin). A quantised file would put a scale and
	// offset on its _LOD node, and this space would be whole-number steps instead: the motion would be wrong.
#ifdef WIND_IN_CUSTOM0
	VERTEX = wind_offset(VERTEX, NORMAL, CUSTOM0, TIME * time_scale);
#else
	VERTEX = wind_offset(VERTEX, NORMAL, COLOR, TIME * time_scale);
#endif
}

void fragment() {
	vec4 tex = texture(albedo_texture, UV * uv_scale + uv_offset) * albedo_tint;
#ifdef WIND_IN_CUSTOM0
	tex.rgb *= COLOR.rgb; // the baked colour (linear), as glTF multiplies COLOR_0 into the base colour
#endif
	ALBEDO = tex.rgb;
	ALPHA = tex.a;
	ALPHA_SCISSOR_THRESHOLD = alpha_cutoff;
	ROUGHNESS = roughness_value;
	METALLIC = 0.0;
	// A little light through leaves when backlit (BACKLIGHT is a Godot 4 spatial output; 0.25 is a guess, not a
	// value from the library):
	BACKLIGHT = tex.rgb * 0.25;
}
