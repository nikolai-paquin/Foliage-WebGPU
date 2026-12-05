// Written from the library's reference shader; not compiled or run in Unity by the authors. Report problems.
//
// Foliage wind for Unity's Universal Render Pipeline (hand-written HLSL in ShaderLab, no Shader Graph): the vertex
// motion of docs/EXPORT.md's reference shader (after Sousa, "Vegetation Procedural Animation and Shading in Crysis",
// GPU Gems 3, ch. 16, 2007), alpha clipping at 0.5, two-sided leaf lighting, a shadow caster that sways too.
//
// Reference names -> this file: uTime = _Time.y * _TimeScale, uWind = _WindStrength, uWindDir = _WindDirection.xy,
// uHeight = _PlantHeight.
//
// EXPORT WITH:  foliage export <recipe> -o out/ --no-compress --no-quantize --wind-in-color
//   --no-compress    glTFast needs the meshopt decompression package for compressed files; plain files need nothing.
//   --no-quantize    plain float positions and texture coordinates. A quantised file puts a scale and offset on each
//                    _LOD node, so object space would be whole-number steps, not metres, and the wind below would be
//                    wrong; its texture coordinates are whole numbers undone by KHR_texture_transform. (Learned from
//                    the files and from Godot 4.7.2 and Blender 5.1.2 in T-920; glTFast itself not tried.)
//   --wind-in-color  UNSURE that glTFast keeps a custom attribute named _WIND (Godot 4.7.2 drops it; Blender keeps it),
//                    so the wind data is read from the mesh's vertex colour (semantic COLOR). The baked colours are
//                    then not in the file.
//
// USE: make a Material from this shader for each of the plant's meshes, give it the picture the imported material
// holds (leaf atlas or bark tile), and put it on the renderers. For bark set _Cutoff to 0. A scanned bark pack (the
// oak's) is tinted by the material's base colour and tiled by KHR_texture_transform even without quantisation (the oak:
// scale (1, 0.8)): copy the imported material's colour into _BaseColor and its tiling into _BaseMap's Tiling.
//
// The Built-in pipeline: this file uses URP's include files and will not compile there. See engines/README.md for
// what to change (a surface shader with a `vertex:` function that calls the same FoliageWindOffset).

Shader "Foliage/FoliageWind"
{
    Properties
    {
        [MainTexture] _BaseMap ("Picture (leaf atlas or bark tile)", 2D) = "white" {}
        [MainColor] _BaseColor ("Tint", Color) = (1, 1, 1, 1)
        _Cutoff ("Alpha cutoff", Range(0, 1)) = 0.5          // glb.ts writes alphaCutoff 0.5 on leaf materials
        _Backlight ("Light through leaves", Range(0, 1)) = 0.25 // a guess, not a value from the library
        _WindStrength ("Wind strength (uWind)", Range(0, 1)) = 0.3
        _WindDirection ("Wind direction x, z (uWindDir)", Vector) = (1, 0, 0, 0)
        _TimeScale ("Time scale", Float) = 1
        _PlantHeight ("Plant height in metres (uHeight)", Float) = 8
    }

    SubShader
    {
        Tags { "RenderType" = "TransparentCutout" "Queue" = "AlphaTest" "RenderPipeline" = "UniversalPipeline" }
        Cull Off

        // The wind, shared by every pass.
        HLSLINCLUDE
        #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

        TEXTURE2D(_BaseMap);
        SAMPLER(sampler_BaseMap);

        CBUFFER_START(UnityPerMaterial)
            float4 _BaseMap_ST;
            half4 _BaseColor;
            half _Cutoff;
            half _Backlight;
            float _WindStrength;
            float4 _WindDirection;
            float _TimeScale;
            float _PlantHeight;
        CBUFFER_END

        // FOLIAGE_WIND_BEGIN
        float4 smoothTri(float4 x)
        {
            float4 t = abs(frac(x + 0.5) * 2.0 - 1.0);
            return t * t * (3.0 - 2.0 * t) * 2.0 - 1.0;
        }

        // windData = the wind data (colour: r height, g branch bend, b branch phase, a leaf flutter); p, n in the
        // plant's own space (object space here).
        float3 FoliageWindOffset(float3 p, float3 n, float4 windData, float uTime)
        {
            float branchPhase = windData.b * 17.0;
            float vertexPhase = dot(p, (branchPhase + 3.1).xxx) * 0.6;
            float4 w = smoothTri(uTime * float4(5.13, 2.06, 0.6, 0.31) + float4(vertexPhase, vertexPhase * 0.7, branchPhase, branchPhase * 1.3));
            float3 dir = float3(_WindDirection.x, 0.0, _WindDirection.y);
            p += (float3(0.0, 1.0, 0.0) * (w.z + w.w) + dir * 0.8) * windData.g * _WindStrength * _PlantHeight * 0.006;
            p += n * windData.a * _WindStrength * (w.x + w.y) * _PlantHeight * 0.004;
            float len = length(p);
            p.xz += dir.xz * _WindStrength * 0.08 * windData.r * windData.r * _PlantHeight;
            return normalize(p + float3(0.0, 1e-5, 0.0)) * len;
        }
        // FOLIAGE_WIND_END
        ENDHLSL

        Pass
        {
            Name "ForwardLit"
            Tags { "LightMode" = "UniversalForward" }

            HLSLPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            // UNSURE: these keyword names are URP's as I remember them; check against your URP version.
            #pragma multi_compile _ _MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"

            struct Attributes
            {
                float4 positionOS : POSITION;
                float3 normalOS : NORMAL;
                float2 uv : TEXCOORD0;
                float4 wind : COLOR; // the wind data (with --wind-in-color)
            };

            struct Varyings
            {
                float4 positionCS : SV_POSITION;
                float2 uv : TEXCOORD0;
                float3 normalWS : TEXCOORD1;
                float3 positionWS : TEXCOORD2;
            };

            Varyings vert(Attributes i)
            {
                Varyings o;
                // UNSURE: that glTFast hands the file's COLOR_0 through unchanged (it should not convert it to sRGB;
                // Godot 4.7.2 and Blender 5.1.2 do not, tried in T-920).
                // UNSURE: glTFast flips the plant's z for Unity's left-handed axes; if the wind blows the wrong way
                // along z, negate _WindDirection.y.
                float3 p = FoliageWindOffset(i.positionOS.xyz, i.normalOS, i.wind, _Time.y * _TimeScale);
                o.positionWS = TransformObjectToWorld(p);
                o.positionCS = TransformWorldToHClip(o.positionWS);
                o.normalWS = TransformObjectToWorldNormal(i.normalOS);
                o.uv = TRANSFORM_TEX(i.uv, _BaseMap);
                return o;
            }

            half4 frag(Varyings i, FRONT_FACE_TYPE face : FRONT_FACE_SEMANTIC) : SV_Target
            {
                half4 tex = SAMPLE_TEXTURE2D(_BaseMap, sampler_BaseMap, i.uv) * _BaseColor;
                clip(tex.a - _Cutoff);

                // Two-sided: turn the normal toward the viewer on the back face.
                float3 n = normalize(i.normalWS);
                n *= IS_FRONT_VFACE(face, 1.0, -1.0);

                float4 shadowCoord = TransformWorldToShadowCoord(i.positionWS);
                Light light = GetMainLight(shadowCoord);
                half ndl = saturate(dot(n, light.direction));
                // light through the leaf: a little of the light that falls on the other side
                half back = saturate(dot(-n, light.direction)) * _Backlight;
                half3 lit = light.color * light.shadowAttenuation * light.distanceAttenuation * (ndl + back);
                half3 ambient = SampleSH(n);
                return half4(tex.rgb * (lit + ambient), 1.0);
            }
            ENDHLSL
        }

        Pass
        {
            Name "ShadowCaster"
            Tags { "LightMode" = "ShadowCaster" }
            ColorMask 0

            HLSLPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Shadows.hlsl"

            float3 _LightDirection; // set by URP for the shadow pass

            struct Attributes
            {
                float4 positionOS : POSITION;
                float3 normalOS : NORMAL;
                float2 uv : TEXCOORD0;
                float4 wind : COLOR;
            };

            struct Varyings
            {
                float4 positionCS : SV_POSITION;
                float2 uv : TEXCOORD0;
            };

            Varyings vert(Attributes i)
            {
                Varyings o;
                float3 p = FoliageWindOffset(i.positionOS.xyz, i.normalOS, i.wind, _Time.y * _TimeScale);
                float3 positionWS = TransformObjectToWorld(p);
                float3 normalWS = TransformObjectToWorldNormal(i.normalOS);
                // UNSURE: ApplyShadowBias's signature is as I remember it from URP 12 to 14; check yours.
                o.positionCS = TransformWorldToHClip(ApplyShadowBias(positionWS, normalWS, _LightDirection));
                o.uv = TRANSFORM_TEX(i.uv, _BaseMap);
                return o;
            }

            half4 frag(Varyings i) : SV_Target
            {
                clip(SAMPLE_TEXTURE2D(_BaseMap, sampler_BaseMap, i.uv).a * _BaseColor.a - _Cutoff);
                return 0;
            }
            ENDHLSL
        }
    }
}
