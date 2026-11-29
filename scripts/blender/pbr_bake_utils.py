"""Shared Blender 5.3.0 headless Cycles OPTIX + Smart UV + 4-pass PBR/AO WebP GLB utilities."""

import math
import os
import bpy
import bmesh
from mathutils import Euler, Matrix, Vector
from io_scene_gltf2.blender.com.material_helpers import (
    create_settings_group,
    get_gltf_node_name,
)


_CYCLES_INITIALIZED = False


def reset_scene(ao_distance: float = 10.0) -> bpy.types.Scene:
    """Reset scene data and configure Cycles OPTIX (GPU initialized once per process)."""
    global _CYCLES_INITIALIZED
    if not _CYCLES_INITIALIZED:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        scene = bpy.context.scene
        scene.render.engine = 'CYCLES'

        prefs = bpy.context.preferences
        cycles_prefs = prefs.addons['cycles'].preferences
        device_ready = False
        for backend in ('CUDA', 'OPTIX'):
            try:
                cycles_prefs.compute_device_type = backend
                devs = cycles_prefs.get_devices_for_type(backend)
                gpu_devices = [d for d in devs if d.type == backend]
                if gpu_devices:
                    for d in devs:
                        d.use = (d.type == backend)
                    scene.cycles.device = 'GPU'
                    device_ready = True
                    break
            except Exception:
                continue
        if not device_ready:
            scene.cycles.device = 'CPU'
        _CYCLES_INITIALIZED = True
    else:
        for coll in (
            bpy.data.objects,
            bpy.data.meshes,
            bpy.data.materials,
            bpy.data.images,
            bpy.data.lights,
            bpy.data.cameras,
            bpy.data.worlds,
        ):
            for item in list(coll):
                coll.remove(item, do_unlink=True)
        scene = bpy.context.scene

    scene.render.engine = 'CYCLES'
    scene.cycles.use_denoising = True
    try:
        scene.cycles.denoiser = 'OPENIMAGEDENOISE'
    except Exception:
        pass
    scene.cycles.samples = 16

    world = bpy.data.worlds.new('World')
    scene.world = world
    world.use_nodes = True
    world.light_settings.ao_factor = 1.0
    world.light_settings.distance = ao_distance
    return scene


def _mix_rgba(nt: bpy.types.NodeTree, factor_sock, a_val_or_sock, b_val_or_sock):
    """Create a Blender 5.3 ShaderNodeMix (RGBA) wired safely by socket type."""
    mix = nt.nodes.new('ShaderNodeMix')
    mix.data_type = 'RGBA'
    fac_in = next(s for s in mix.inputs if s.name == 'Factor' and s.type == 'VALUE')
    rgba_ins = [s for s in mix.inputs if s.type == 'RGBA']
    a_in, b_in = rgba_ins[0], rgba_ins[1]
    res_out = next(s for s in mix.outputs if s.type == 'RGBA')

    if factor_sock is not None:
        nt.links.new(factor_sock, fac_in)
    if isinstance(a_val_or_sock, tuple):
        a_in.default_value = a_val_or_sock
    elif a_val_or_sock is not None:
        nt.links.new(a_val_or_sock, a_in)
    if isinstance(b_val_or_sock, tuple):
        b_in.default_value = b_val_or_sock
    elif b_val_or_sock is not None:
        nt.links.new(b_val_or_sock, b_in)
    return res_out


def create_procedural_limestone_mat(
    name: str,
    base_rgb=(0.80, 0.73, 0.60),
    mortar_rgb=(0.48, 0.42, 0.34),
    block_scale: float = 0.28,
    rough_base: float = 0.76,
    bump_dist: float = 0.06,
) -> bpy.types.Material:
    """Author weathered ashlar limestone shader using 3D procedural + AO nodes."""
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    bsdf.inputs['Metallic'].default_value = 0.04
    bsdf.inputs['Specular IOR Level'].default_value = 0.38
    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])

    coord = nt.nodes.new('ShaderNodeTexCoord')

    # Multi-scale Voronoi ashlar block joints + weathering noise
    vor = nt.nodes.new('ShaderNodeTexVoronoi')
    vor.feature = 'DISTANCE_TO_EDGE'
    vor.inputs['Scale'].default_value = block_scale
    vor.inputs['Randomness'].default_value = 0.14
    nt.links.new(coord.outputs['Object'], vor.inputs['Vector'])

    noise_macro = nt.nodes.new('ShaderNodeTexNoise')
    noise_macro.inputs['Scale'].default_value = block_scale * 0.45
    noise_macro.inputs['Detail'].default_value = 6.0
    noise_macro.inputs['Roughness'].default_value = 0.62
    nt.links.new(coord.outputs['Object'], noise_macro.inputs['Vector'])

    noise_micro = nt.nodes.new('ShaderNodeTexNoise')
    noise_micro.inputs['Scale'].default_value = block_scale * 4.5
    noise_micro.inputs['Detail'].default_value = 8.0
    noise_micro.inputs['Roughness'].default_value = 0.7
    nt.links.new(coord.outputs['Object'], noise_micro.inputs['Vector'])

    # Mortar groove mask from Voronoi Distance-to-Edge
    ramp_edge = nt.nodes.new('ShaderNodeValToRGB')
    ramp_edge.color_ramp.elements[0].position = 0.0
    ramp_edge.color_ramp.elements[0].color = (0.0, 0.0, 0.0, 1.0)
    ramp_edge.color_ramp.elements[1].position = 0.065
    ramp_edge.color_ramp.elements[1].color = (1.0, 1.0, 1.0, 1.0)
    nt.links.new(vor.outputs['Distance'], ramp_edge.inputs['Fac'])

    # Stone warm/cool block variation
    col_var = _mix_rgba(
        nt,
        noise_macro.outputs['Fac'],
        (base_rgb[0] * 0.88, base_rgb[1] * 0.87, base_rgb[2] * 0.86, 1.0),
        (min(base_rgb[0] * 1.08, 0.96), min(base_rgb[1] * 1.07, 0.94), min(base_rgb[2] * 1.05, 0.90), 1.0),
    )
    col_micro = _mix_rgba(
        nt,
        noise_micro.outputs['Fac'],
        col_var,
        (base_rgb[0] * 0.80, base_rgb[1] * 0.78, base_rgb[2] * 0.74, 1.0),
    )
    col_mortar = _mix_rgba(
        nt,
        ramp_edge.outputs['Color'],
        (mortar_rgb[0], mortar_rgb[1], mortar_rgb[2], 1.0),
        col_micro,
    )

    ao = nt.nodes.new('ShaderNodeAmbientOcclusion')
    ao.samples = 4
    ao.inputs['Distance'].default_value = 4.5
    col_ao = _mix_rgba(
        nt,
        ao.outputs['AO'],
        (mortar_rgb[0] * 0.75, mortar_rgb[1] * 0.74, mortar_rgb[2] * 0.72, 1.0),
        col_mortar,
    )
    nt.links.new(col_ao, bsdf.inputs['Base Color'])

    # Roughness variation
    rough_map = nt.nodes.new('ShaderNodeMapRange')
    rough_map.inputs['From Min'].default_value = 0.2
    rough_map.inputs['From Max'].default_value = 0.8
    rough_map.inputs['To Min'].default_value = max(0.35, rough_base - 0.12)
    rough_map.inputs['To Max'].default_value = min(0.95, rough_base + 0.12)
    nt.links.new(noise_micro.outputs['Fac'], rough_map.inputs['Value'])
    nt.links.new(rough_map.outputs['Result'], bsdf.inputs['Roughness'])

    # Combined bump height (mortar grooves + grain)
    math_h = nt.nodes.new('ShaderNodeMath')
    math_h.operation = 'MULTIPLY_ADD'
    math_h.inputs[1].default_value = 0.65
    nt.links.new(ramp_edge.outputs['Color'], math_h.inputs[0])
    math_h2 = nt.nodes.new('ShaderNodeMath')
    math_h2.operation = 'MULTIPLY'
    math_h2.inputs[1].default_value = 0.35
    nt.links.new(noise_micro.outputs['Fac'], math_h2.inputs[0])
    nt.links.new(math_h2.outputs['Value'], math_h.inputs[2])

    bump = nt.nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = 0.45
    bump.inputs['Distance'].default_value = bump_dist
    nt.links.new(math_h.outputs['Value'], bump.inputs['Height'])
    nt.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    return mat


def create_procedural_roof_mat(
    name: str,
    base_rgb=(0.24, 0.29, 0.33),
    ridge_rgb=(0.38, 0.43, 0.44),
    rough_base: float = 0.56,
    metallic: float = 0.14,
    tile_scale: float = 0.65,
) -> bpy.types.Material:
    """Author weathered slate / patina zinc roof material with ribbing & AO."""
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    bsdf.inputs['Metallic'].default_value = metallic
    bsdf.inputs['Specular IOR Level'].default_value = 0.45
    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])

    coord = nt.nodes.new('ShaderNodeTexCoord')
    vor = nt.nodes.new('ShaderNodeTexVoronoi')
    vor.feature = 'F1'
    vor.inputs['Scale'].default_value = tile_scale
    vor.inputs['Randomness'].default_value = 0.08
    nt.links.new(coord.outputs['Object'], vor.inputs['Vector'])

    noise = nt.nodes.new('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value = tile_scale * 2.5
    noise.inputs['Detail'].default_value = 6.0
    nt.links.new(coord.outputs['Object'], noise.inputs['Vector'])

    col_tile = _mix_rgba(
        nt,
        vor.outputs['Distance'],
        (base_rgb[0], base_rgb[1], base_rgb[2], 1.0),
        (ridge_rgb[0], ridge_rgb[1], ridge_rgb[2], 1.0),
    )
    col_var = _mix_rgba(
        nt,
        noise.outputs['Fac'],
        col_tile,
        (base_rgb[0] * 0.78, base_rgb[1] * 0.80, base_rgb[2] * 0.82, 1.0),
    )
    ao = nt.nodes.new('ShaderNodeAmbientOcclusion')
    ao.samples = 4
    ao.inputs['Distance'].default_value = 3.0
    col_ao = _mix_rgba(
        nt,
        ao.outputs['AO'],
        (base_rgb[0] * 0.55, base_rgb[1] * 0.57, base_rgb[2] * 0.60, 1.0),
        col_var,
    )
    nt.links.new(col_ao, bsdf.inputs['Base Color'])

    rough_map = nt.nodes.new('ShaderNodeMapRange')
    rough_map.inputs['To Min'].default_value = max(0.30, rough_base - 0.12)
    rough_map.inputs['To Max'].default_value = min(0.85, rough_base + 0.12)
    nt.links.new(noise.outputs['Fac'], rough_map.inputs['Value'])
    nt.links.new(rough_map.outputs['Result'], bsdf.inputs['Roughness'])

    bump = nt.nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = 0.38
    bump.inputs['Distance'].default_value = 0.04
    nt.links.new(vor.outputs['Distance'], bump.inputs['Height'])
    nt.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    return mat


def create_procedural_hull_mat(
    name: str,
    base_rgb=(0.88, 0.90, 0.93),
    panel_rgb=(0.68, 0.73, 0.79),
    rough_base: float = 0.34,
    metallic: float = 0.32,
    panel_scale: float = 0.22,
) -> bpy.types.Material:
    """Author aerospace / megastructure panel-plated titanium-composite material."""
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    bsdf.inputs['Metallic'].default_value = metallic
    bsdf.inputs['Specular IOR Level'].default_value = 0.55
    bsdf.inputs['Coat Weight'].default_value = 0.12
    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])

    coord = nt.nodes.new('ShaderNodeTexCoord')
    vor_edge = nt.nodes.new('ShaderNodeTexVoronoi')
    vor_edge.feature = 'DISTANCE_TO_EDGE'
    vor_edge.inputs['Scale'].default_value = panel_scale
    vor_edge.inputs['Randomness'].default_value = 0.02
    nt.links.new(coord.outputs['Object'], vor_edge.inputs['Vector'])

    vor_id = nt.nodes.new('ShaderNodeTexVoronoi')
    vor_id.feature = 'F1'
    vor_id.inputs['Scale'].default_value = panel_scale
    vor_id.inputs['Randomness'].default_value = 0.02
    nt.links.new(coord.outputs['Object'], vor_id.inputs['Vector'])

    noise = nt.nodes.new('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value = panel_scale * 3.5
    noise.inputs['Detail'].default_value = 5.0
    nt.links.new(coord.outputs['Object'], noise.inputs['Vector'])

    seam_ramp = nt.nodes.new('ShaderNodeValToRGB')
    seam_ramp.color_ramp.elements[0].position = 0.0
    seam_ramp.color_ramp.elements[0].color = (0.0, 0.0, 0.0, 1.0)
    seam_ramp.color_ramp.elements[1].position = 0.025
    seam_ramp.color_ramp.elements[1].color = (1.0, 1.0, 1.0, 1.0)
    nt.links.new(vor_edge.outputs['Distance'], seam_ramp.inputs['Fac'])

    col_panel = _mix_rgba(
        nt,
        vor_id.outputs['Color'],
        (panel_rgb[0], panel_rgb[1], panel_rgb[2], 1.0),
        (base_rgb[0], base_rgb[1], base_rgb[2], 1.0),
    )
    col_seam = _mix_rgba(
        nt,
        seam_ramp.outputs['Color'],
        (panel_rgb[0] * 0.55, panel_rgb[1] * 0.58, panel_rgb[2] * 0.62, 1.0),
        col_panel,
    )
    ao = nt.nodes.new('ShaderNodeAmbientOcclusion')
    ao.samples = 4
    ao.inputs['Distance'].default_value = 4.0
    col_ao = _mix_rgba(
        nt,
        ao.outputs['AO'],
        (panel_rgb[0] * 0.52, panel_rgb[1] * 0.56, panel_rgb[2] * 0.60, 1.0),
        col_seam,
    )
    nt.links.new(col_ao, bsdf.inputs['Base Color'])

    rough_map = nt.nodes.new('ShaderNodeMapRange')
    rough_map.inputs['To Min'].default_value = max(0.18, rough_base - 0.09)
    rough_map.inputs['To Max'].default_value = min(0.68, rough_base + 0.12)
    nt.links.new(noise.outputs['Fac'], rough_map.inputs['Value'])
    nt.links.new(rough_map.outputs['Result'], bsdf.inputs['Roughness'])

    bump = nt.nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = 0.35
    bump.inputs['Distance'].default_value = 0.035
    nt.links.new(seam_ramp.outputs['Color'], bump.inputs['Height'])
    nt.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    return mat


def create_constant_mat(
    name: str,
    base_rgb,
    roughness: float = 0.9,
    metallic: float = 0.02,
    emissive_rgb=None,
    emissive_strength: float = 0.0,
) -> bpy.types.Material:
    """Create lightweight textureless material (for Recess, DarkGlazing, WindowGlow, Thruster)."""
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    bsdf.inputs['Base Color'].default_value = (*base_rgb, 1.0)
    bsdf.inputs['Roughness'].default_value = roughness
    bsdf.inputs['Metallic'].default_value = metallic
    if emissive_rgb is not None:
        bsdf.inputs['Emission Color'].default_value = (*emissive_rgb, 1.0)
        bsdf.inputs['Emission Strength'].default_value = emissive_strength
    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
    return mat


def _bake_material_pbr_and_ao(obj: bpy.types.Object, mat: bpy.types.Material, res: int) -> None:
    """Smart-UV unwrap object and Cycles-bake DIFFUSE, NORMAL, ROUGHNESS, AO -> rewire ORM."""
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj

    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(
        angle_limit=1.151917,
        island_margin=0.015,
        margin_method='SCALED',
        correct_aspect=True,
        scale_to_bounds=False,
    )
    bpy.ops.object.mode_set(mode='OBJECT')

    nt = mat.node_tree
    bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    out_node = next(n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL')
    metallic_val = float(bsdf.inputs['Metallic'].default_value)
    spec_val = float(bsdf.inputs['Specular IOR Level'].default_value)

    img_diff = bpy.data.images.new(f'{mat.name}_diff', width=res, height=res, alpha=False)
    img_diff.colorspace_settings.name = 'sRGB'
    img_norm = bpy.data.images.new(f'{mat.name}_norm', width=res, height=res, alpha=False)
    img_norm.colorspace_settings.name = 'Non-Color'
    img_rough = bpy.data.images.new(f'{mat.name}_rough', width=res, height=res, alpha=False)
    img_rough.colorspace_settings.name = 'Non-Color'
    img_ao = bpy.data.images.new(f'{mat.name}_ao', width=res, height=res, alpha=False)
    img_ao.colorspace_settings.name = 'Non-Color'

    bake_tex = nt.nodes.new('ShaderNodeTexImage')
    bake_tex.name = '_BakeTarget'
    nt.nodes.active = bake_tex

    scene = bpy.context.scene
    scene.render.bake.margin = 8
    scene.render.bake.use_selected_to_active = False

    # 1. Albedo (color pass only)
    scene.cycles.samples = 4
    scene.cycles.use_denoising = False
    scene.render.bake.use_pass_direct = False
    scene.render.bake.use_pass_indirect = False
    scene.render.bake.use_pass_color = True
    bake_tex.image = img_diff
    bpy.ops.object.bake(type='DIFFUSE')

    # 2. Tangent Normal (OpenGL +Y)
    bake_tex.image = img_norm
    bpy.ops.object.bake(type='NORMAL')

    # 3. Roughness
    bake_tex.image = img_rough
    bpy.ops.object.bake(type='ROUGHNESS')

    # 4. Ambient Occlusion
    scene.cycles.samples = 16 if res >= 1024 else 12
    scene.cycles.use_denoising = True
    bake_tex.image = img_ao
    bpy.ops.object.bake(type='AO')

    # Pack images cleanly into memory & clear procedural graph
    for im in (img_diff, img_norm, img_rough, img_ao):
        im.pack()

    nt.nodes.clear()
    new_out = nt.nodes.new('ShaderNodeOutputMaterial')
    new_bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    new_bsdf.inputs['Metallic'].default_value = metallic_val
    new_bsdf.inputs['Specular IOR Level'].default_value = spec_val
    nt.links.new(new_bsdf.outputs['BSDF'], new_out.inputs['Surface'])

    t_diff = nt.nodes.new('ShaderNodeTexImage')
    t_diff.image = img_diff
    nt.links.new(t_diff.outputs['Color'], new_bsdf.inputs['Base Color'])

    t_rough = nt.nodes.new('ShaderNodeTexImage')
    t_rough.image = img_rough
    nt.links.new(t_rough.outputs['Color'], new_bsdf.inputs['Roughness'])

    t_norm = nt.nodes.new('ShaderNodeTexImage')
    t_norm.image = img_norm
    n_map = nt.nodes.new('ShaderNodeNormalMap')
    n_map.inputs['Strength'].default_value = 1.0
    nt.links.new(t_norm.outputs['Color'], n_map.inputs['Color'])
    nt.links.new(n_map.outputs['Normal'], new_bsdf.inputs['Normal'])

    # Wire AO into glTF Material Output so io_scene_gltf2 packs ORM & occlusionTexture
    t_ao = nt.nodes.new('ShaderNodeTexImage')
    t_ao.image = img_ao
    gltf_group = create_settings_group(get_gltf_node_name())
    gltf_node = nt.nodes.new('ShaderNodeGroup')
    gltf_node.node_tree = gltf_group
    nt.links.new(t_ao.outputs['Color'], gltf_node.inputs['Occlusion'])


def finalize_and_export_glb(
    parts,
    out_glb_path: str,
    preview_png_path: str | None = None,
    smooth_angle_deg: float = 40.0,
) -> None:
    """
    Convert (name, bmesh, material, bake_res) parts into Blender objects,
    apply shading/normals, bake PBR+AO, optionally render preview PNG, and export GLB.
    """
    scene = bpy.context.scene
    exported_objs = []

    for name, bm, mat, bake_res in parts:
        if len(bm.verts) == 0 or len(bm.faces) == 0:
            bm.free()
            continue
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        mesh = bpy.data.meshes.new(name)
        bm.to_mesh(mesh)
        bm.free()

        mesh.materials.append(mat)
        for poly in mesh.polygons:
            poly.use_smooth = True

        obj = bpy.data.objects.new(name, mesh)
        scene.collection.objects.link(obj)

        es = obj.modifiers.new('EdgeSplit', 'EDGE_SPLIT')
        es.use_edge_angle = True
        es.split_angle = math.radians(smooth_angle_deg)

        if bake_res > 0:
            _bake_material_pbr_and_ao(obj, mat, bake_res)

        exported_objs.append(obj)

    os.makedirs(os.path.dirname(out_glb_path), exist_ok=True)
    bpy.ops.object.select_all(action='DESELECT')
    for obj in exported_objs:
        obj.select_set(True)

    bpy.ops.export_scene.gltf(
        filepath=out_glb_path,
        use_selection=True,
        export_format='GLB',
        export_image_format='WEBP',
        export_image_quality=88,
        export_yup=True,
        export_apply=True,
        export_normals=True,
        export_texcoords=True,
        export_materials='EXPORT',
        export_draco_mesh_compression_enable=False,
        export_meshopt_compression_enable=False,
    )

    if preview_png_path:
        _render_preview_png(exported_objs, preview_png_path)


def _render_preview_png(objs, png_path: str) -> None:
    """Render a 512x512 Cycles beauty preview framing the exported objects."""
    scene = bpy.context.scene
    min_v = Vector((1e9, 1e9, 1e9))
    max_v = Vector((-1e9, -1e9, -1e9))
    for obj in objs:
        for corner in obj.bound_box:
            wc = obj.matrix_world @ Vector(corner)
            min_v.x = min(min_v.x, wc.x)
            min_v.y = min(min_v.y, wc.y)
            min_v.z = min(min_v.z, wc.z)
            max_v.x = max(max_v.x, wc.x)
            max_v.y = max(max_v.y, wc.y)
            max_v.z = max(max_v.z, wc.z)

    center = (min_v + max_v) * 0.5
    diag = max((max_v - min_v).length, 10.0)

    # Sky background + raking sunlight
    w_nt = scene.world.node_tree
    w_nt.nodes.clear()
    w_out = w_nt.nodes.new('ShaderNodeOutputWorld')
    bg = w_nt.nodes.new('ShaderNodeBackground')
    bg.inputs['Color'].default_value = (0.34, 0.56, 0.85, 1.0)
    bg.inputs['Strength'].default_value = 0.9
    w_nt.links.new(bg.outputs['Background'], w_out.inputs['Surface'])

    sun_data = bpy.data.lights.new('PreviewSun', type='SUN')
    sun_data.energy = 4.2
    sun_data.angle = math.radians(1.2)
    sun_obj = bpy.data.objects.new('PreviewSun', sun_data)
    sun_obj.rotation_euler = Euler((math.radians(52), math.radians(18), math.radians(-35)), 'XYZ')
    scene.collection.objects.link(sun_obj)

    cam_data = bpy.data.cameras.new('PreviewCam')
    cam_data.clip_start = 0.5
    cam_data.clip_end = diag * 12.0
    cam_obj = bpy.data.objects.new('PreviewCam', cam_data)
    # 3/4 view from front-right (-Y is +Z_gltf front)
    cam_pos = center + Vector((diag * 0.62, -diag * 0.92, diag * 0.36))
    cam_obj.location = cam_pos
    direction = (center - cam_pos).normalized()
    cam_obj.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
    scene.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    scene.render.resolution_x = 512
    scene.render.resolution_y = 512
    scene.render.image_settings.file_format = 'PNG'
    scene.cycles.samples = 16
    os.makedirs(os.path.dirname(png_path), exist_ok=True)
    scene.render.filepath = png_path
    bpy.ops.render.render(write_still=True)


# ---------------------------------------------------------------------------
# BMesh Geometric Primitives (Blender Z-up; Y_blender = -Z_gltf)
# ---------------------------------------------------------------------------

def bm_add_box(bm: bmesh.types.BMesh, w: float, d: float, h: float, center=(0.0, 0.0, 0.0), rot_z: float = 0.0, rot_x: float = 0.0, rot_y: float = 0.0):
    """Add an oriented box of size (w=X, d=Y, h=Z) centered at `center`."""
    mat = (
        Matrix.Translation(Vector(center))
        @ Euler((rot_x, rot_y, rot_z), 'XYZ').to_matrix().to_4x4()
        @ Matrix.Diagonal((w, d, h, 1.0))
    )
    bmesh.ops.create_cube(bm, size=1.0, matrix=mat)


def bm_add_cyl(bm: bmesh.types.BMesh, r_top: float, r_bot: float, h: float, segs: int, center=(0.0, 0.0, 0.0), rot_x: float = 0.0, rot_y: float = 0.0, rot_z: float = 0.0, cap_ends: bool = True):
    """Add a cone/cylinder frustum along local Z."""
    mat = (
        Matrix.Translation(Vector(center))
        @ Euler((rot_x, rot_y, rot_z), 'XYZ').to_matrix().to_4x4()
    )
    bmesh.ops.create_cone(
        bm,
        cap_ends=cap_ends,
        cap_tris=False,
        segments=segs,
        radius1=r_bot,
        radius2=r_top,
        depth=h,
        matrix=mat,
    )


def bm_add_dome(
    bm: bmesh.types.BMesh,
    r: float,
    segs: int,
    rings: int,
    center=(0.0, 0.0, 0.0),
    height_scale: float = 1.0,
    rib_count: int = 0,
    rib_depth: float = 0.0,
):
    """Create a classical ribbed baroque hemisphere dome sitting on Z=center[2]."""
    cx, cy, cz = center
    ring_verts = []
    for ri in range(rings + 1):
        phi = (ri / rings) * (math.pi * 0.5)
        z = cz + math.sin(phi) * r * height_scale
        rr_base = math.cos(phi) * r
        if ri == rings:
            top_v = bm.verts.new((cx, cy, cz + r * height_scale))
            ring_verts.append([top_v])
            break
        row = []
        for si in range(segs):
            theta = (si / segs) * math.pi * 2.0
            rib = 0.0
            if rib_count > 0 and rib_depth > 0.0:
                rib = max(0.0, math.cos(theta * rib_count)) ** 4 * rib_depth * math.cos(phi)
            rr = rr_base + rib
            row.append(bm.verts.new((cx + math.cos(theta) * rr, cy + math.sin(theta) * rr, z)))
        ring_verts.append(row)

    for ri in range(rings):
        row0 = ring_verts[ri]
        row1 = ring_verts[ri + 1]
        if len(row1) == 1:
            apex = row1[0]
            for si in range(segs):
                bm.faces.new((row0[si], row0[(si + 1) % segs], apex))
        else:
            for si in range(segs):
                s_next = (si + 1) % segs
                bm.faces.new((row0[si], row0[s_next], row1[s_next], row1[si]))


def bm_add_fluted_column(
    bm: bmesh.types.BMesh,
    r_bot: float,
    r_top: float,
    height: float,
    center=(0.0, 0.0, 0.0),
    flutes: int = 12,
):
    """Build a classical Corinthian column with square plinth, torus base, fluted shaft & flared capital."""
    cx, cy, cz_base = center
    plinth_h = max(0.6, height * 0.06)
    cap_h = max(0.9, height * 0.09)
    shaft_h = max(1.0, height - plinth_h - cap_h)

    # Square base plinth + necking ring
    bm_add_box(bm, r_bot * 2.7, r_bot * 2.7, plinth_h, (cx, cy, cz_base + plinth_h * 0.5))
    bm_add_cyl(bm, r_bot * 1.18, r_bot * 1.28, plinth_h * 0.45, 10, (cx, cy, cz_base + plinth_h + plinth_h * 0.22))

    # Fluted shaft (alternating outer/inner radial vertices for clean fluting)
    segs = flutes * 2
    z0 = cz_base + plinth_h
    z1 = z0 + shaft_h
    ring0 = []
    ring1 = []
    for i in range(segs):
        a = (i / segs) * math.pi * 2.0
        flute_mul = 1.0 if (i % 2 == 0) else 0.90
        ring0.append(bm.verts.new((cx + math.cos(a) * r_bot * flute_mul, cy + math.sin(a) * r_bot * flute_mul, z0)))
        ring1.append(bm.verts.new((cx + math.cos(a) * r_top * flute_mul, cy + math.sin(a) * r_top * flute_mul, z1)))
    for i in range(segs):
        ni = (i + 1) % segs
        bm.faces.new((ring0[i], ring0[ni], ring1[ni], ring1[i]))

    # Flared Corinthian bell + abacus slab
    bm_add_cyl(bm, r_top * 1.48, r_top * 1.02, cap_h * 0.72, 10, (cx, cy, z1 + cap_h * 0.36))
    bm_add_box(bm, r_top * 2.8, r_top * 2.8, cap_h * 0.28, (cx, cy, z1 + cap_h * 0.86))


def bm_add_balustrade(
    bm: bmesh.types.BMesh,
    length: float,
    depth: float,
    height: float,
    post_count: int,
    center=(0.0, 0.0, 0.0),
    rot_z: float = 0.0,
):
    """Build a classical carved balustrade (bottom rail, posts, coping rail) along local X."""
    cx, cy, cz = center
    rot = Matrix.Translation(Vector((cx, cy, cz))) @ Euler((0.0, 0.0, rot_z), 'XYZ').to_matrix().to_4x4()

    # Bottom & top rails
    for z_off, rh in ((-height * 0.42, height * 0.16), (height * 0.42, height * 0.18)):
        m = rot @ Matrix.Translation(Vector((0.0, 0.0, z_off))) @ Matrix.Diagonal((length, depth, rh, 1.0))
        bmesh.ops.create_cube(bm, size=1.0, matrix=m)

    # Baluster posts
    count = max(2, post_count)
    post_w = min(depth * 0.85, length / (count * 2.2))
    for i in range(count):
        px = -length * 0.46 + (i / (count - 1)) * (length * 0.92)
        m = rot @ Matrix.Translation(Vector((px, 0.0, 0.0))) @ Matrix.Diagonal((post_w, depth * 0.8, height * 0.72, 1.0))
        bmesh.ops.create_cube(bm, size=1.0, matrix=m)


def bm_add_arch_opening(
    bm: bmesh.types.BMesh,
    width: float,
    height: float,
    depth: float,
    center=(0.0, 0.0, 0.0),
    rot_z: float = 0.0,
    arch_segs: int = 8,
):
    """Build a solid arched pier-and-spandrel surround (two piers + semicircular arch top)."""
    cx, cy, cz = center
    rot = Matrix.Translation(Vector((cx, cy, cz))) @ Euler((0.0, 0.0, rot_z), 'XYZ').to_matrix().to_4x4()
    pier_w = width * 0.22
    inner_r = (width - 2.0 * pier_w) * 0.5
    spring_z = height - inner_r - width * 0.16

    # Left & right piers
    for sx in (-1.0, 1.0):
        px = sx * (inner_r + pier_w * 0.5)
        m = rot @ Matrix.Translation(Vector((px, 0.0, spring_z * 0.5))) @ Matrix.Diagonal((pier_w, depth, spring_z, 1.0))
        bmesh.ops.create_cube(bm, size=1.0, matrix=m)

    # Arch voussoir segments
    outer_r = inner_r + pier_w
    top_z = height
    for i in range(arch_segs):
        a0 = (i / arch_segs) * math.pi
        a1 = ((i + 1) / arch_segs) * math.pi
        am = 0.5 * (a0 + a1)
        x0 = math.cos(a0) * inner_r
        z0 = spring_z + math.sin(a0) * inner_r
        x1 = math.cos(a1) * inner_r
        z1 = spring_z + math.sin(a1) * inner_r
        ox0 = math.cos(a0) * outer_r
        oz0 = min(top_z, spring_z + math.sin(a0) * outer_r + pier_w * 0.35)
        ox1 = math.cos(a1) * outer_r
        oz1 = min(top_z, spring_z + math.sin(a1) * outer_r + pier_w * 0.35)
        # Build tapered voussoir prism
        hy = depth * 0.5
        pts = [
            Vector((x0, -hy, z0)), Vector((x1, -hy, z1)), Vector((ox1, -hy, oz1)), Vector((ox0, -hy, oz0)),
            Vector((x0, hy, z0)), Vector((x1, hy, z1)), Vector((ox1, hy, oz1)), Vector((ox0, hy, oz0)),
        ]
        vs = [bm.verts.new(rot @ p) for p in pts]
        bm.faces.new((vs[0], vs[1], vs[2], vs[3]))
        bm.faces.new((vs[7], vs[6], vs[5], vs[4]))
        bm.faces.new((vs[0], vs[4], vs[5], vs[1]))
        bm.faces.new((vs[2], vs[6], vs[7], vs[3]))
        bm.faces.new((vs[0], vs[3], vs[7], vs[4]))
        bm.faces.new((vs[1], vs[5], vs[6], vs[2]))
