"""
Import Pass 12 Nanite FBX foliage/shore meshes + 256^3 OpenVDB SparseVolumeTextures
into UE 5.8 and construct master PBR materials:
  - /Game/AuroraWorld/StudioHero/Materials/M_CliffCanopy_Foliage
  - /Game/AuroraWorld/StudioHero/Materials/M_LakeShore_Boulder
  - /Game/AuroraWorld/StudioHero/Materials/M_Slide7_PlanarWater
"""

import glob
import os
import unreal

FBX_DIR = r"E:\UnrealProjects\AuroraWorldUE5 5.8\ImportFromBlender\StudioHero\Foliage_Pass12"
VDB_DIR = r"E:\UnrealProjects\AuroraWorldUE5 5.8\ImportFromBlender\StudioHero\VDB_Pass12"
FOLIAGE_DEST = "/Game/AuroraWorld/StudioHero/Foliage"
VDB_DEST = "/Game/AuroraWorld/StudioHero/VDB"
MAT_DEST = "/Game/AuroraWorld/StudioHero/Materials"

mel = unreal.MaterialEditingLibrary
eal = unreal.EditorAssetLibrary
asset_tools = unreal.AssetToolsHelpers.get_asset_tools()


def ensure_dir(path: str) -> None:
    if not eal.does_directory_exist(path):
        eal.make_directory(path)


def import_fbx_meshes() -> list[str]:
    ensure_dir(FOLIAGE_DEST)
    fbx_files = sorted(glob.glob(os.path.join(FBX_DIR, "*.fbx")))
    tasks = []
    dest_paths = []
    for fbx_path in fbx_files:
        name = os.path.splitext(os.path.basename(fbx_path))[0]
        dest_pkg = f"{FOLIAGE_DEST}/{name}"
        dest_paths.append(dest_pkg)

        opts = unreal.FbxImportUI()
        opts.set_editor_property("import_mesh", True)
        opts.set_editor_property("import_textures", False)
        opts.set_editor_property("import_materials", False)
        opts.set_editor_property("import_as_skeletal", False)
        sm_data = opts.get_editor_property("static_mesh_import_data")
        sm_data.set_editor_property("combine_meshes", True)
        sm_data.set_editor_property("auto_generate_collision", False)
        sm_data.set_editor_property("vertex_color_import_option", unreal.VertexColorImportOption.REPLACE)
        sm_data.set_editor_property("build_nanite", True)

        t = unreal.AssetImportTask()
        t.set_editor_property("filename", fbx_path)
        t.set_editor_property("destination_path", FOLIAGE_DEST)
        t.set_editor_property("destination_name", name)
        t.set_editor_property("replace_existing", True)
        t.set_editor_property("automated", True)
        t.set_editor_property("save", True)
        t.set_editor_property("options", opts)
        tasks.append(t)

    if tasks:
        asset_tools.import_asset_tasks(tasks)

    # Ensure Nanite enabled on every imported mesh
    for pkg in dest_paths:
        sm = eal.load_asset(pkg)
        if isinstance(sm, unreal.StaticMesh):
            ns = sm.get_editor_property("nanite_settings")
            if not ns.enabled:
                ns.enabled = True
                sm.set_editor_property("nanite_settings", ns)
            eal.save_asset(pkg, only_if_is_dirty=False)
    return dest_paths


def import_vdb_volumes() -> list[str]:
    ensure_dir(VDB_DEST)
    vdb_files = sorted(glob.glob(os.path.join(VDB_DIR, "*.vdb")))
    tasks = []
    dest_paths = []
    for vdb_path in vdb_files:
        name = os.path.splitext(os.path.basename(vdb_path))[0]
        dest_pkg = f"{VDB_DEST}/{name}"
        dest_paths.append(dest_pkg)

        t = unreal.AssetImportTask()
        t.set_editor_property("filename", vdb_path)
        t.set_editor_property("destination_path", VDB_DEST)
        t.set_editor_property("destination_name", name)
        t.set_editor_property("replace_existing", True)
        t.set_editor_property("automated", True)
        t.set_editor_property("save", True)
        tasks.append(t)

    if tasks:
        asset_tools.import_asset_tasks(tasks)
    return dest_paths


def create_or_load_material(pkg_path: str) -> unreal.Material:
    if eal.does_asset_exist(pkg_path):
        mat = eal.load_asset(pkg_path)
        if isinstance(mat, unreal.Material):
            mel.delete_all_material_expressions(mat)
            return mat
    folder, name = pkg_path.rsplit("/", 1)
    ensure_dir(folder)
    return asset_tools.create_asset(name, folder, unreal.Material, unreal.MaterialFactoryNew())


def build_cliff_canopy_material() -> str:
    """VertexColor + PerInstanceRandom alpine conifer/broadleaf foliage + bark material."""
    pkg = f"{MAT_DEST}/M_CliffCanopy_Foliage"
    mat = create_or_load_material(pkg)
    mat.set_editor_property("two_sided", False)

    vcol = mel.create_material_expression(mat, unreal.MaterialExpressionVertexColor, -900, 0)
    rand = mel.create_material_expression(mat, unreal.MaterialExpressionPerInstanceRandom, -900, 220)

    # Foliage hues: deep forest shadow emerald, sunlit alpine olive-green, warm yellow-green variation
    c_deep = mel.create_material_expression(mat, unreal.MaterialExpressionVectorParameter, -720, -320)
    c_deep.set_editor_property("parameter_name", "DeepForestColor")
    c_deep.set_editor_property("default_value", unreal.LinearColor(0.016, 0.044, 0.018, 1.0))

    c_mid = mel.create_material_expression(mat, unreal.MaterialExpressionVectorParameter, -720, -140)
    c_mid.set_editor_property("parameter_name", "SunlitCanopyColor")
    c_mid.set_editor_property("default_value", unreal.LinearColor(0.055, 0.132, 0.036, 1.0))

    c_warm = mel.create_material_expression(mat, unreal.MaterialExpressionVectorParameter, -720, 40)
    c_warm.set_editor_property("parameter_name", "WarmOliveTipColor")
    c_warm.set_editor_property("default_value", unreal.LinearColor(0.115, 0.175, 0.048, 1.0))

    c_bark = mel.create_material_expression(mat, unreal.MaterialExpressionVectorParameter, -720, 340)
    c_bark.set_editor_property("parameter_name", "BarkColor")
    c_bark.set_editor_property("default_value", unreal.LinearColor(0.045, 0.034, 0.025, 1.0))

    # Blend deep -> sunlit by VertexColor.R (tip highlight)
    lerp_tip = mel.create_material_expression(mat, unreal.MaterialExpressionLinearInterpolate, -420, -200)
    mel.connect_material_expressions(c_deep, "", lerp_tip, "A")
    mel.connect_material_expressions(c_mid, "", lerp_tip, "B")
    mel.connect_material_expressions(vcol, "R", lerp_tip, "Alpha")

    # Blend per-instance hue variation using PerInstanceRandom * 0.5 + VertexColor.B * 0.35
    mul_r = mel.create_material_expression(mat, unreal.MaterialExpressionMultiply, -640, 180)
    c_half = mel.create_material_expression(mat, unreal.MaterialExpressionConstant, -780, 180)
    c_half.set_editor_property("r", 0.55)
    mel.connect_material_expressions(rand, "", mul_r, "A")
    mel.connect_material_expressions(c_half, "", mul_r, "B")

    mul_b = mel.create_material_expression(mat, unreal.MaterialExpressionMultiply, -640, 80)
    c_bscale = mel.create_material_expression(mat, unreal.MaterialExpressionConstant, -780, 110)
    c_bscale.set_editor_property("r", 0.35)
    mel.connect_material_expressions(vcol, "B", mul_b, "A")
    mel.connect_material_expressions(c_bscale, "", mul_b, "B")

    add_var = mel.create_material_expression(mat, unreal.MaterialExpressionAdd, -480, 120)
    mel.connect_material_expressions(mul_r, "", add_var, "A")
    mel.connect_material_expressions(mul_b, "", add_var, "B")

    lerp_hue = mel.create_material_expression(mat, unreal.MaterialExpressionLinearInterpolate, -260, -80)
    mel.connect_material_expressions(lerp_tip, "", lerp_hue, "A")
    mel.connect_material_expressions(c_warm, "", lerp_hue, "B")
    mel.connect_material_expressions(add_var, "", lerp_hue, "Alpha")

    # Apply interior AO from VertexColor.G (clamped 0.35..1.05)
    lerp_ao = mel.create_material_expression(mat, unreal.MaterialExpressionLinearInterpolate, -300, 180)
    c_ao_min = mel.create_material_expression(mat, unreal.MaterialExpressionConstant, -460, 220)
    c_ao_min.set_editor_property("r", 0.32)
    c_ao_max = mel.create_material_expression(mat, unreal.MaterialExpressionConstant, -460, 290)
    c_ao_max.set_editor_property("r", 1.05)
    mel.connect_material_expressions(c_ao_min, "", lerp_ao, "A")
    mel.connect_material_expressions(c_ao_max, "", lerp_ao, "B")
    mel.connect_material_expressions(vcol, "G", lerp_ao, "Alpha")

    mul_ao = mel.create_material_expression(mat, unreal.MaterialExpressionMultiply, -120, -20)
    mel.connect_material_expressions(lerp_hue, "", mul_ao, "A")
    mel.connect_material_expressions(lerp_ao, "", mul_ao, "B")

    # Blend foliage vs bark via VertexColor.A
    lerp_bark = mel.create_material_expression(mat, unreal.MaterialExpressionLinearInterpolate, 40, 60)
    mel.connect_material_expressions(mul_ao, "", lerp_bark, "A")
    mel.connect_material_expressions(c_bark, "", lerp_bark, "B")
    mel.connect_material_expressions(vcol, "A", lerp_bark, "Alpha")

    rough = mel.create_material_expression(mat, unreal.MaterialExpressionScalarParameter, -100, 260)
    rough.set_editor_property("parameter_name", "Roughness")
    rough.set_editor_property("default_value", 0.78)

    spec = mel.create_material_expression(mat, unreal.MaterialExpressionScalarParameter, -100, 340)
    spec.set_editor_property("parameter_name", "Specular")
    spec.set_editor_property("default_value", 0.18)

    mel.connect_material_property(lerp_bark, "", unreal.MaterialProperty.MP_BASE_COLOR)
    mel.connect_material_property(rough, "", unreal.MaterialProperty.MP_ROUGHNESS)
    mel.connect_material_property(spec, "", unreal.MaterialProperty.MP_SPECULAR)
    mel.connect_material_property(vcol, "G", unreal.MaterialProperty.MP_AMBIENT_OCCLUSION)

    mel.recompile_material(mat)
    eal.save_asset(pkg, only_if_is_dirty=False)
    return pkg


def build_boulder_material() -> str:
    pkg = f"{MAT_DEST}/M_LakeShore_Boulder"
    mat = create_or_load_material(pkg)

    vcol = mel.create_material_expression(mat, unreal.MaterialExpressionVertexColor, -650, 0)
    c_rock = mel.create_material_expression(mat, unreal.MaterialExpressionVectorParameter, -450, -140)
    c_rock.set_editor_property("parameter_name", "GraniteColor")
    c_rock.set_editor_property("default_value", unreal.LinearColor(0.11, 0.115, 0.125, 1.0))

    c_moss = mel.create_material_expression(mat, unreal.MaterialExpressionVectorParameter, -450, 40)
    c_moss.set_editor_property("parameter_name", "MossColor")
    c_moss.set_editor_property("default_value", unreal.LinearColor(0.035, 0.085, 0.032, 1.0))

    lerp = mel.create_material_expression(mat, unreal.MaterialExpressionLinearInterpolate, -200, -40)
    mel.connect_material_expressions(c_rock, "", lerp, "A")
    mel.connect_material_expressions(c_moss, "", lerp, "B")
    mel.connect_material_expressions(vcol, "R", lerp, "Alpha")

    rough = mel.create_material_expression(mat, unreal.MaterialExpressionConstant, -200, 160)
    rough.set_editor_property("r", 0.86)

    mel.connect_material_property(lerp, "", unreal.MaterialProperty.MP_BASE_COLOR)
    mel.connect_material_property(rough, "", unreal.MaterialProperty.MP_ROUGHNESS)
    mel.connect_material_property(vcol, "G", unreal.MaterialProperty.MP_AMBIENT_OCCLUSION)

    mel.recompile_material(mat)
    eal.save_asset(pkg, only_if_is_dirty=False)
    return pkg


def build_planar_water_material() -> str:
    """
    Create M_Slide7_PlanarWater combining deep alpine lake tint, multi-scale normal wind ripples,
    Fresnel reflection, and mirrored SceneCapture2D RenderTarget RT_Slide7_PlanarRefl so the
    snowy mountain + supercell cloud vortex reflect crisply on Slide 7's alpine lake.
    """
    rt_pkg = f"{MAT_DEST}/RT_Slide7_PlanarRefl"
    ensure_dir(MAT_DEST)
    if eal.does_asset_exist(rt_pkg):
        rt = eal.load_asset(rt_pkg)
    else:
        rt_factory = unreal.TextureRenderTargetFactoryNew()
        rt = asset_tools.create_asset("RT_Slide7_PlanarRefl", MAT_DEST, unreal.TextureRenderTarget2D, rt_factory)
        rt.set_editor_property("size_x", 1920)
        rt.set_editor_property("size_y", 1080)
        rt.set_editor_property("render_target_format", unreal.TextureRenderTargetFormat.RTF_RGBA16F)
        eal.save_asset(rt_pkg, only_if_is_dirty=False)

    pkg = f"{MAT_DEST}/M_Slide7_PlanarWater"
    mat = create_or_load_material(pkg)

    # World-space multi-octave ripple normal + planar screen-UV reflection sampling
    wpos = mel.create_material_expression(mat, unreal.MaterialExpressionWorldPosition, -920, 260)
    spos = mel.create_material_expression(mat, unreal.MaterialExpressionScreenPosition, -920, -140)

    # Custom HLSL node to compute crisp wind-driven lake surface normal AND perturbed planar reflection UV
    custom_ripple = mel.create_material_expression(mat, unreal.MaterialExpressionCustom, -580, 240)
    custom_ripple.set_editor_property("output_type", unreal.CustomMaterialOutputType.CMOT_FLOAT3)
    custom_ripple.set_editor_property("description", "AlpineWindRipples")
    custom_ripple.set_editor_property(
        "code",
        """
float2 p = WorldPos.xy * 0.0022;
float n1 = sin(p.x * 1.7 + p.y * 0.4) * cos(p.y * 2.3 - p.x * 0.3);
float n2 = sin(p.x * 4.9 - p.y * 1.1 + 1.3) * cos(p.y * 6.1 + p.x * 0.8);
float n3 = sin(p.x * 13.5 + p.y * 2.7) * cos(p.y * 15.2 - p.x * 2.1);
float dx = 0.018 * (cos(p.x * 1.7 + p.y * 0.4) + 0.55 * cos(p.x * 4.9 - p.y * 1.1 + 1.3) + 0.28 * cos(p.x * 13.5 + p.y * 2.7));
float dy = 0.032 * (sin(p.y * 2.3 - p.x * 0.3) + 0.55 * sin(p.y * 6.1 + p.x * 0.8) + 0.28 * sin(p.y * 15.2 - p.x * 2.1));
return normalize(float3(dx * RippleAmp, dy * RippleAmp, 1.0));
""".strip(),
    )
    in_wp = unreal.CustomInput()
    in_wp.set_editor_property("input_name", "WorldPos")
    in_amp = unreal.CustomInput()
    in_amp.set_editor_property("input_name", "RippleAmp")
    custom_ripple.set_editor_property("inputs", [in_wp, in_amp])

    ripple_amp = mel.create_material_expression(mat, unreal.MaterialExpressionScalarParameter, -820, 380)
    ripple_amp.set_editor_property("parameter_name", "RippleStrength")
    ripple_amp.set_editor_property("default_value", 0.55)

    mel.connect_material_expressions(wpos, "", custom_ripple, "WorldPos")
    mel.connect_material_expressions(ripple_amp, "", custom_ripple, "RippleAmp")

    # Compute flipped planar reflection UV: (ScreenUV.x + normal.x * dist, 1.0 - ScreenUV.y + normal.y * dist)
    custom_uv = mel.create_material_expression(mat, unreal.MaterialExpressionCustom, -360, -80)
    custom_uv.set_editor_property("output_type", unreal.CustomMaterialOutputType.CMOT_FLOAT2)
    custom_uv.set_editor_property("description", "PlanarReflectionUV")
    custom_uv.set_editor_property(
        "code",
        """
float2 uv = float2(ScreenUV.x, 1.0 - ScreenUV.y);
uv.x += RippleN.x * Distort;
uv.y += RippleN.y * Distort * 1.8;
return clamp(uv, float2(0.002, 0.002), float2(0.998, 0.998));
""".strip(),
    )
    in_suv = unreal.CustomInput()
    in_suv.set_editor_property("input_name", "ScreenUV")
    in_rn = unreal.CustomInput()
    in_rn.set_editor_property("input_name", "RippleN")
    in_dist = unreal.CustomInput()
    in_dist.set_editor_property("input_name", "Distort")
    custom_uv.set_editor_property("inputs", [in_suv, in_rn, in_dist])

    distort = mel.create_material_expression(mat, unreal.MaterialExpressionScalarParameter, -600, 40)
    distort.set_editor_property("parameter_name", "ReflectionDistortion")
    distort.set_editor_property("default_value", 0.14)

    mel.connect_material_expressions(spos, "", custom_uv, "ScreenUV")
    mel.connect_material_expressions(custom_ripple, "", custom_uv, "RippleN")
    mel.connect_material_expressions(distort, "", custom_uv, "Distort")

    tex_refl = mel.create_material_expression(mat, unreal.MaterialExpressionTextureSampleParameter2D, -140, -120)
    tex_refl.set_editor_property("parameter_name", "PlanarReflectionRT")
    tex_refl.set_editor_property("texture", rt)
    mel.connect_material_expressions(custom_uv, "", tex_refl, "UVs")

    # Alpine deep lake base color + Fresnel blend into crisp planar mountain/cloud reflection
    fresnel = mel.create_material_expression(mat, unreal.MaterialExpressionFresnel, -180, 120)
    fresnel.set_editor_property("exponent", 2.4)
    fresnel.set_editor_property("base_reflect_fraction", 0.32)
    mel.connect_material_expressions(custom_ripple, "", fresnel, "Normal")

    deep_col = mel.create_material_expression(mat, unreal.MaterialExpressionVectorParameter, -180, -320)
    deep_col.set_editor_property("parameter_name", "DeepWaterColor")
    deep_col.set_editor_property("default_value", unreal.LinearColor(0.015, 0.045, 0.085, 1.0))

    refl_gain = mel.create_material_expression(mat, unreal.MaterialExpressionScalarParameter, -180, 260)
    refl_gain.set_editor_property("parameter_name", "ReflectionBrightness")
    refl_gain.set_editor_property("default_value", 0.85)

    mul_refl = mel.create_material_expression(mat, unreal.MaterialExpressionMultiply, 80, -40)
    mel.connect_material_expressions(tex_refl, "RGB", mul_refl, "A")
    mel.connect_material_expressions(refl_gain, "", mul_refl, "B")

    lerp_col = mel.create_material_expression(mat, unreal.MaterialExpressionLinearInterpolate, 240, -140)
    mel.connect_material_expressions(deep_col, "", lerp_col, "A")
    mel.connect_material_expressions(mul_refl, "", lerp_col, "B")
    mel.connect_material_expressions(fresnel, "", lerp_col, "Alpha")

    # Subtle emissive boost on planar reflection so it stays crystal-clear in shadow troughs,
    # paired with low roughness & high specular for physical sun/sky glints
    emis_mul = mel.create_material_expression(mat, unreal.MaterialExpressionMultiply, 380, 40)
    emis_gain = mel.create_material_expression(mat, unreal.MaterialExpressionScalarParameter, 200, 140)
    emis_gain.set_editor_property("parameter_name", "PlanarEmissiveFill")
    emis_gain.set_editor_property("default_value", 0.42)
    mel.connect_material_expressions(lerp_col, "", emis_mul, "A")
    mel.connect_material_expressions(emis_gain, "", emis_mul, "B")

    rough = mel.create_material_expression(mat, unreal.MaterialExpressionScalarParameter, 220, 260)
    rough.set_editor_property("parameter_name", "Roughness")
    rough.set_editor_property("default_value", 0.025)

    spec = mel.create_material_expression(mat, unreal.MaterialExpressionScalarParameter, 220, 340)
    spec.set_editor_property("parameter_name", "Specular")
    spec.set_editor_property("default_value", 0.92)

    mel.connect_material_property(lerp_col, "", unreal.MaterialProperty.MP_BASE_COLOR)
    mel.connect_material_property(emis_mul, "", unreal.MaterialProperty.MP_EMISSIVE_COLOR)
    mel.connect_material_property(rough, "", unreal.MaterialProperty.MP_ROUGHNESS)
    mel.connect_material_property(spec, "", unreal.MaterialProperty.MP_SPECULAR)
    mel.connect_material_property(custom_ripple, "", unreal.MaterialProperty.MP_NORMAL)

    mel.recompile_material(mat)
    eal.save_asset(pkg, only_if_is_dirty=False)
    return pkg


def assign_materials(foliage_mat_pkg: str, boulder_mat_pkg: str) -> None:
    foliage_mat = eal.load_asset(foliage_mat_pkg)
    boulder_mat = eal.load_asset(boulder_mat_pkg)
    mapping = {
        f"{FOLIAGE_DEST}/SM_CliffCanopy_ConiferCluster": foliage_mat,
        f"{FOLIAGE_DEST}/SM_CliffCanopy_BroadleafCluster": foliage_mat,
        f"{FOLIAGE_DEST}/SM_CliffCanopy_AlpineShrub": foliage_mat,
        f"{FOLIAGE_DEST}/SM_LakeShore_FrameTree": foliage_mat,
        f"{FOLIAGE_DEST}/SM_LakeShore_Boulder": boulder_mat,
    }
    for sm_pkg, mat in mapping.items():
        sm = eal.load_asset(sm_pkg)
        if sm and mat:
            sm.set_material(0, mat)
            eal.save_asset(sm_pkg, only_if_is_dirty=False)


def main() -> None:
    fbx_pkgs = import_fbx_meshes()
    vdb_pkgs = import_vdb_volumes()
    foliage_mat = build_cliff_canopy_material()
    boulder_mat = build_boulder_material()
    water_mat = build_planar_water_material()
    assign_materials(foliage_mat, boulder_mat)
    print(f"IMPORTED_FBX={len(fbx_pkgs)} IMPORTED_VDB={len(vdb_pkgs)} MATS=[{foliage_mat}, {boulder_mat}, {water_mat}]")


if __name__ == "__main__":
    main()
