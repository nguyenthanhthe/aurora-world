"""Blender 5.3.0 generator & Cycles PBR/AO baker for the 13 Aurora World sculpted cliff formations."""

import json
import math
import os
import sys
import bpy
import bmesh
from mathutils import Euler, Matrix, Vector, noise

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

from pbr_bake_utils import (
    _bake_material_pbr_and_ao,
    _mix_rgba,
    finalize_and_export_glb,
    reset_scene,
)


# ---------------------------------------------------------------------------
# Procedural Stratified Rock + Moss + Crevice AO Shader
# ---------------------------------------------------------------------------

def create_stratified_cliff_mat(
    name: str,
    rock_rgb=(0.56, 0.52, 0.45),
    crevice_rgb=(0.24, 0.21, 0.18),
    moss_rgb=(0.22, 0.34, 0.16),
    strata_scale: float = 0.045,
    voronoi_scale: float = 0.06,
    rough_base: float = 0.86,
    moss_slope_min: float = 0.38,
    moss_max_z: float | None = None,
    snow_min_z: float | None = None,
) -> bpy.types.Material:
    """Create a 3D stratified rock + domain-warped sedimentary fissure + crevice AO + mossy ledge shader."""
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    bsdf.inputs['Metallic'].default_value = 0.02
    bsdf.inputs['Specular IOR Level'].default_value = 0.30
    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])

    coord = nt.nodes.new('ShaderNodeTexCoord')
    geom = nt.nodes.new('ShaderNodeNewGeometry')
    sep_pos = nt.nodes.new('ShaderNodeSeparateXYZ')
    nt.links.new(coord.outputs['Object'], sep_pos.inputs['Vector'])

    sep_norm = nt.nodes.new('ShaderNodeSeparateXYZ')
    nt.links.new(geom.outputs['Normal'], sep_norm.inputs['Vector'])

    # Macro & micro rock noise
    n_macro = nt.nodes.new('ShaderNodeTexNoise')
    n_macro.inputs['Scale'].default_value = voronoi_scale * 0.48
    n_macro.inputs['Detail'].default_value = 7.0
    n_macro.inputs['Roughness'].default_value = 0.66
    nt.links.new(coord.outputs['Object'], n_macro.inputs['Vector'])

    n_micro = nt.nodes.new('ShaderNodeTexNoise')
    n_micro.inputs['Scale'].default_value = voronoi_scale * 4.8
    n_micro.inputs['Detail'].default_value = 8.0
    n_micro.inputs['Roughness'].default_value = 0.74
    nt.links.new(coord.outputs['Object'], n_micro.inputs['Vector'])

    # Horizontal sedimentary strata bands warped strongly by turbulence
    wave = nt.nodes.new('ShaderNodeTexWave')
    wave.wave_type = 'BANDS'
    wave.bands_direction = 'Z'
    wave.wave_profile = 'SAW'
    wave.inputs['Scale'].default_value = strata_scale
    wave.inputs['Distortion'].default_value = 5.8
    wave.inputs['Detail'].default_value = 7.0
    wave.inputs['Detail Scale'].default_value = 1.8
    wave.inputs['Detail Roughness'].default_value = 0.65
    nt.links.new(coord.outputs['Object'], wave.inputs['Vector'])

    # Dimensionless feature space (invariant across 14km tile vs 300m cliffs)
    feat_scale = nt.nodes.new('ShaderNodeVectorMath')
    feat_scale.operation = 'SCALE'
    feat_scale.inputs['Scale'].default_value = voronoi_scale
    nt.links.new(coord.outputs['Object'], feat_scale.inputs[0])

    # Multi-octave domain warp so fracture joints never form regular polygon grids
    n_warp = nt.nodes.new('ShaderNodeTexNoise')
    n_warp.inputs['Scale'].default_value = 0.55
    n_warp.inputs['Detail'].default_value = 6.0
    n_warp.inputs['Roughness'].default_value = 0.65
    nt.links.new(feat_scale.outputs['Vector'], n_warp.inputs['Vector'])

    warp_center = nt.nodes.new('ShaderNodeVectorMath')
    warp_center.operation = 'SUBTRACT'
    warp_center.inputs[1].default_value = (0.5, 0.5, 0.5)
    nt.links.new(n_warp.outputs['Color'], warp_center.inputs[0])

    warp_amp = nt.nodes.new('ShaderNodeVectorMath')
    warp_amp.operation = 'SCALE'
    warp_amp.inputs['Scale'].default_value = 1.65
    nt.links.new(warp_center.outputs['Vector'], warp_amp.inputs[0])

    p_warped = nt.nodes.new('ShaderNodeVectorMath')
    p_warped.operation = 'ADD'
    nt.links.new(feat_scale.outputs['Vector'], p_warped.inputs[0])
    nt.links.new(warp_amp.outputs['Vector'], p_warped.inputs[1])

    # Anisotropic horizontal bedding planes (compressed in Z => wide horizontal strata)
    p_strata = nt.nodes.new('ShaderNodeVectorMath')
    p_strata.operation = 'MULTIPLY'
    p_strata.inputs[1].default_value = (0.42, 0.42, 2.40)
    nt.links.new(p_warped.outputs['Vector'], p_strata.inputs[0])

    # Irregular vertical rock joint coordinates
    p_joint = nt.nodes.new('ShaderNodeVectorMath')
    p_joint.operation = 'MULTIPLY'
    p_joint.inputs[1].default_value = (1.35, 1.35, 0.32)
    nt.links.new(p_warped.outputs['Vector'], p_joint.inputs[0])

    vor_bed = nt.nodes.new('ShaderNodeTexVoronoi')
    vor_bed.feature = 'DISTANCE_TO_EDGE'
    vor_bed.inputs['Scale'].default_value = 1.15
    vor_bed.inputs['Randomness'].default_value = 0.96
    nt.links.new(p_strata.outputs['Vector'], vor_bed.inputs['Vector'])

    vor_joint = nt.nodes.new('ShaderNodeTexVoronoi')
    vor_joint.feature = 'DISTANCE_TO_EDGE'
    vor_joint.inputs['Scale'].default_value = 0.90
    vor_joint.inputs['Randomness'].default_value = 0.95
    nt.links.new(p_joint.outputs['Vector'], vor_joint.inputs['Vector'])

    ramp_bed = nt.nodes.new('ShaderNodeValToRGB')
    ramp_bed.color_ramp.elements[0].position = 0.0
    ramp_bed.color_ramp.elements[0].color = (0.0, 0.0, 0.0, 1.0)
    ramp_bed.color_ramp.elements[1].position = 0.055
    ramp_bed.color_ramp.elements[1].color = (1.0, 1.0, 1.0, 1.0)
    nt.links.new(vor_bed.outputs['Distance'], ramp_bed.inputs['Fac'])

    ramp_joint = nt.nodes.new('ShaderNodeValToRGB')
    ramp_joint.color_ramp.elements[0].position = 0.0
    ramp_joint.color_ramp.elements[0].color = (0.0, 0.0, 0.0, 1.0)
    ramp_joint.color_ramp.elements[1].position = 0.045
    ramp_joint.color_ramp.elements[1].color = (1.0, 1.0, 1.0, 1.0)
    nt.links.new(vor_joint.outputs['Distance'], ramp_joint.inputs['Fac'])

    crack_min = nt.nodes.new('ShaderNodeMath')
    crack_min.operation = 'MINIMUM'
    nt.links.new(ramp_bed.outputs['Color'], crack_min.inputs[0])
    nt.links.new(ramp_joint.outputs['Color'], crack_min.inputs[1])

    # Break up crack continuity with macro noise so flat rock faces stay clean
    crack_fade = nt.nodes.new('ShaderNodeMapRange')
    crack_fade.inputs['From Min'].default_value = 0.35
    crack_fade.inputs['From Max'].default_value = 0.72
    crack_fade.inputs['To Min'].default_value = 1.0
    crack_fade.inputs['To Max'].default_value = 0.55
    nt.links.new(n_macro.outputs['Fac'], crack_fade.inputs['Value'])

    crack_soft = nt.nodes.new('ShaderNodeMath')
    crack_soft.operation = 'MAXIMUM'
    nt.links.new(crack_min.outputs['Value'], crack_soft.inputs[0])
    nt.links.new(crack_fade.outputs['Result'], crack_soft.inputs[1])

    # Geometric Pointiness for natural concave crevices + weathered ridge highlights
    pt_crevice = nt.nodes.new('ShaderNodeMapRange')
    pt_crevice.inputs['From Min'].default_value = 0.43
    pt_crevice.inputs['From Max'].default_value = 0.50
    pt_crevice.inputs['To Min'].default_value = 0.0
    pt_crevice.inputs['To Max'].default_value = 1.0
    nt.links.new(geom.outputs['Pointiness'], pt_crevice.inputs['Value'])

    pt_ridge = nt.nodes.new('ShaderNodeMapRange')
    pt_ridge.inputs['From Min'].default_value = 0.51
    pt_ridge.inputs['From Max'].default_value = 0.59
    pt_ridge.inputs['To Min'].default_value = 0.0
    pt_ridge.inputs['To Max'].default_value = 0.65
    nt.links.new(geom.outputs['Pointiness'], pt_ridge.inputs['Value'])

    # Combine rock tones
    rock_light = (min(rock_rgb[0] * 1.18, 0.94), min(rock_rgb[1] * 1.16, 0.92), min(rock_rgb[2] * 1.12, 0.88), 1.0)
    rock_dark = (rock_rgb[0] * 0.74, rock_rgb[1] * 0.73, rock_rgb[2] * 0.71, 1.0)
    col_strata = _mix_rgba(nt, wave.outputs['Fac'], rock_dark, rock_light)
    col_macro = _mix_rgba(nt, n_macro.outputs['Fac'], col_strata, (*rock_rgb, 1.0))
    col_ridge = _mix_rgba(nt, pt_ridge.outputs['Result'], col_macro, rock_light)
    col_crack = _mix_rgba(nt, crack_soft.outputs['Value'], (*crevice_rgb, 1.0), col_ridge)
    col_crevice = _mix_rgba(nt, pt_crevice.outputs['Result'], (*crevice_rgb, 1.0), col_crack)

    # Ambient occlusion crevice darkening
    ao = nt.nodes.new('ShaderNodeAmbientOcclusion')
    ao.samples = 8
    ao.inputs['Distance'].default_value = 16.0
    col_ao = _mix_rgba(
        nt,
        ao.outputs['AO'],
        (crevice_rgb[0] * 0.70, crevice_rgb[1] * 0.70, crevice_rgb[2] * 0.70, 1.0),
        col_crevice,
    )

    # Moss / turf on upward-facing ledges (Normal.Z > moss_slope_min)
    moss_map = nt.nodes.new('ShaderNodeMapRange')
    moss_map.inputs['From Min'].default_value = moss_slope_min
    moss_map.inputs['From Max'].default_value = min(0.95, moss_slope_min + 0.28)
    moss_map.inputs['To Min'].default_value = 0.0
    moss_map.inputs['To Max'].default_value = 0.88
    nt.links.new(sep_norm.outputs['Z'], moss_map.inputs['Value'])

    moss_fac_sock = moss_map.outputs['Result']
    if moss_max_z is not None:
        moss_z_cap = nt.nodes.new('ShaderNodeMapRange')
        moss_z_cap.inputs['From Min'].default_value = moss_max_z - 35.0
        moss_z_cap.inputs['From Max'].default_value = moss_max_z
        moss_z_cap.inputs['To Min'].default_value = 1.0
        moss_z_cap.inputs['To Max'].default_value = 0.0
        nt.links.new(sep_pos.outputs['Z'], moss_z_cap.inputs['Value'])
        moss_mul = nt.nodes.new('ShaderNodeMath')
        moss_mul.operation = 'MULTIPLY'
        nt.links.new(moss_map.outputs['Result'], moss_mul.inputs[0])
        nt.links.new(moss_z_cap.outputs['Result'], moss_mul.inputs[1])
        moss_fac_sock = moss_mul.outputs['Value']

    moss_col = _mix_rgba(
        nt,
        n_micro.outputs['Fac'],
        (moss_rgb[0] * 0.80, moss_rgb[1] * 0.82, moss_rgb[2] * 0.78, 1.0),
        (min(moss_rgb[0] * 1.22, 0.52), min(moss_rgb[1] * 1.24, 0.62), min(moss_rgb[2] * 1.15, 0.40), 1.0),
    )
    col_moss = _mix_rgba(nt, moss_fac_sock, col_ao, moss_col)

    final_col = col_moss
    if snow_min_z is not None:
        snow_map = nt.nodes.new('ShaderNodeMapRange')
        snow_map.inputs['From Min'].default_value = snow_min_z
        snow_map.inputs['From Max'].default_value = snow_min_z + 75.0
        snow_map.inputs['To Min'].default_value = 0.0
        snow_map.inputs['To Max'].default_value = 0.92
        nt.links.new(sep_pos.outputs['Z'], snow_map.inputs['Value'])
        final_col = _mix_rgba(nt, snow_map.outputs['Result'], col_moss, (0.86, 0.90, 0.95, 1.0))

    nt.links.new(final_col, bsdf.inputs['Base Color'])

    # Roughness
    rough_map = nt.nodes.new('ShaderNodeMapRange')
    rough_map.inputs['From Min'].default_value = 0.2
    rough_map.inputs['From Max'].default_value = 0.8
    rough_map.inputs['To Min'].default_value = max(0.55, rough_base - 0.12)
    rough_map.inputs['To Max'].default_value = min(0.98, rough_base + 0.10)
    nt.links.new(n_micro.outputs['Fac'], rough_map.inputs['Value'])
    nt.links.new(rough_map.outputs['Result'], bsdf.inputs['Roughness'])

    # Multi-scale strata + recessed bedding fracture + micro grain bump
    bump_mix1 = nt.nodes.new('ShaderNodeMath')
    bump_mix1.operation = 'MULTIPLY_ADD'
    bump_mix1.inputs[1].default_value = 0.50
    nt.links.new(wave.outputs['Fac'], bump_mix1.inputs[0])
    nt.links.new(n_micro.outputs['Fac'], bump_mix1.inputs[2])

    bump_mix2 = nt.nodes.new('ShaderNodeMath')
    bump_mix2.operation = 'MULTIPLY_ADD'
    bump_mix2.inputs[1].default_value = 0.45
    nt.links.new(crack_min.outputs['Value'], bump_mix2.inputs[0])
    nt.links.new(bump_mix1.outputs['Value'], bump_mix2.inputs[2])

    bump = nt.nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = 0.68
    bump.inputs['Distance'].default_value = 0.35
    nt.links.new(bump_mix2.outputs['Value'], bump.inputs['Height'])
    nt.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])

    return mat


# ---------------------------------------------------------------------------
# Geometry Sculpting & Remeshing Helpers
# ---------------------------------------------------------------------------

def _new_obj_from_bmesh(name: str, bm: bmesh.types.BMesh) -> bpy.types.Object:
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def _voxel_remesh_and_sculpt(
    obj: bpy.types.Object,
    *,
    voxel_size: float,
    target_tris: int,
    strata_step: float = 14.0,
    strata_amp: float = 4.2,
    ridge_freq: float = 0.011,
    ridge_amp: float = 14.0,
    voronoi_amp: float = 5.5,
    flute_amp: float = 0.0,
    flute_freq: float = 0.06,
    seed: int = 1,
    clamp_fn=None,
    adaptivity: float = 0.15,
    suppress_top_normal_min: float | None = None,
    column_sides: int = 0,
) -> bmesh.types.BMesh:
    """Voxel-remesh into manifold mesh, apply stratified rock displacement, decimate to target_tris."""
    scene = bpy.context.scene
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj

    obj.data.remesh_voxel_size = voxel_size
    obj.data.remesh_voxel_adaptivity = adaptivity
    bpy.ops.object.voxel_remesh()

    mesh = obj.data
    seed_vec = Vector((seed * 31.7, seed * 17.3, seed * 43.1))

    # Displace vertices directly using multi-octave noise + stepped strata ledges
    for v in mesh.vertices:
        p = v.co
        n = v.normal
        sp = p * ridge_freq + seed_vec
        ridge = (noise.ridged_multi_fractal(sp, 1.0, 2.0, 3, 1.0, 2.0) - 0.5) * ridge_amp
        hetero = (noise.hetero_terrain(sp * 1.9 + Vector((5.2, -3.1, 7.4)), 1.0, 2.0, 3, 0.4) - 0.4) * voronoi_amp

        # Stepped horizontal sedimentary shelf displacement
        strata_phase = (p.z + hetero * 0.4) / max(strata_step, 1.0)
        strata_ledge = (math.sin(strata_phase * math.pi * 2.0) * 0.65 + math.sin(strata_phase * math.pi * 4.0) * 0.35) * strata_amp

        # Optional vertical fluting (columnar basalt / vertical fissures)
        flute = 0.0
        if flute_amp != 0.0:
            ang = math.atan2(p.y, p.x)
            if column_sides > 0:
                col_warp = noise.noise(Vector((p.x * 0.014, p.y * 0.014, seed * 0.17))) * 0.45
                col_wave = abs(math.cos((ang + col_warp * 0.06) * column_sides))
                flute = (col_wave ** 0.55 - 0.55) * 1.6 * flute_amp
            else:
                flute = math.sin(ang * max(12.0, flute_freq * 400.0) + noise.noise(p * 0.02 + seed_vec) * 1.4) * flute_amp

        top_weight = 1.0
        z_scale = 0.55
        if suppress_top_normal_min is not None and n.z > suppress_top_normal_min:
            t_top = min(1.0, (n.z - suppress_top_normal_min) / max(0.05, 0.85 - suppress_top_normal_min))
            top_weight = 1.0 - t_top
            z_scale = 0.12 * top_weight
            flute *= top_weight

        disp = (ridge + hetero + strata_ledge) * top_weight + flute
        v.co = Vector((
            p.x + n.x * disp,
            p.y + n.y * disp,
            p.z + n.z * disp * z_scale,
        ))
        if clamp_fn is not None:
            v.co = clamp_fn(v.co)

    mesh.update()

    # Decimate to target_tris while preserving sharp rock silhouettes
    cur_tris = sum(max(1, len(poly.vertices) - 2) for poly in mesh.polygons)
    if cur_tris > target_tris:
        dec = obj.modifiers.new('Decimate', 'DECIMATE')
        dec.decimate_type = 'COLLAPSE'
        dec.ratio = max(0.04, min(1.0, target_tris / float(cur_tris)))
        dec.use_collapse_triangulate = True
        bpy.ops.object.modifier_apply(modifier=dec.name)

    bm = bmesh.new()
    bm.from_mesh(obj.data)
    if clamp_fn is not None:
        for v in bm.verts:
            v.co = clamp_fn(v.co)

    # Clean up temporary object
    bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.meshes.remove(mesh)
    return bm


def _add_boolean_cylinder_cutter(
    target_obj: bpy.types.Object,
    cutters: list[tuple[Vector, float, float, float]],
) -> None:
    """Cut organic elliptical/circular tunnels through target_obj along Blender Y (Three.js Z)."""
    for idx, (center, rx, rz, depth_y) in enumerate(cutters):
        bm_cut = bmesh.new()
        bmesh.ops.create_cone(
            bm_cut,
            cap_ends=True,
            cap_tris=False,
            segments=28,
            radius1=1.0,
            radius2=1.0,
            depth=depth_y,
        )
        # Rotate cylinder axis from Z to Y
        bmesh.ops.rotate(bm_cut, verts=bm_cut.verts, cent=(0, 0, 0), matrix=Matrix.Rotation(math.pi * 0.5, 3, 'X'))
        for v in bm_cut.verts:
            # Organic non-circular cave opening
            ang = math.atan2(v.co.z, v.co.x)
            wobble = 1.0 + 0.14 * math.sin(ang * 3.0 + idx * 1.7) + 0.08 * math.cos(ang * 5.0 - idx)
            v.co.x = v.co.x * rx * wobble + center.x
            v.co.y = v.co.y + center.y
            v.co.z = v.co.z * rz * wobble + center.z
        cut_obj = _new_obj_from_bmesh(f'_Cutter_{idx}', bm_cut)

        bpy.ops.object.select_all(action='DESELECT')
        target_obj.select_set(True)
        bpy.context.view_layer.objects.active = target_obj
        mod = target_obj.modifiers.new(f'Bool_{idx}', 'BOOLEAN')
        mod.operation = 'DIFFERENCE'
        mod.solver = 'FLOAT'
        mod.object = cut_obj
        bpy.ops.object.modifier_apply(modifier=mod.name)

        cut_mesh = cut_obj.data
        bpy.data.objects.remove(cut_obj, do_unlink=True)
        bpy.data.meshes.remove(cut_mesh)


def _export_single_cliff(
    name: str,
    bm: bmesh.types.BMesh,
    mat: bpy.types.Material,
    out_glb: str,
    preview_png: str | None,
    bake_res: int = 1024,
    smooth_angle_deg: float = 42.0,
) -> None:
    finalize_and_export_glb(
        [(name, bm, mat, bake_res)],
        out_glb,
        preview_png,
        smooth_angle_deg=smooth_angle_deg,
    )


# ---------------------------------------------------------------------------
# #1 Genesis Ring Variants (cliff_genesis_ring_a.glb, cliff_genesis_ring_b.glb)
# ---------------------------------------------------------------------------

def build_genesis_ring(variant: str, out_glb: str, preview_png: str | None) -> None:
    """
    Build a 360-deg stratified limestone cliff ring at R_ref=300m in Blender XZ plane
    (maps to Three.js XY vertical arch). Inner aperture strictly clamped >= 268m
    so even i=6 at scale 235/300 keeps clear radius >= 209.9m > 200m.
    """
    reset_scene(ao_distance=16.0)
    is_b = (variant == 'b')
    seed = 17 if is_b else 5

    bm = bmesh.new()
    segs_arc = 72
    segs_prof = 18
    r_ref = 300.0
    thick_half = 44.0 if not is_b else 42.0
    depth_half = 48.0 if not is_b else 51.0

    grid = []
    for ia in range(segs_arc):
        a = (ia / segs_arc) * math.pi * 2.0
        ca, sa = math.cos(a), math.sin(a)
        # Natural jagged radial & thickness modulation along ring circumference
        outer_mod = 1.0 + 0.14 * math.sin(a * 5.0 + seed) + 0.08 * math.cos(a * 9.0 - seed * 0.5)
        ring_row = []
        for ip in range(segs_prof):
            p = (ip / segs_prof) * math.pi * 2.0
            cp, sp = math.cos(p), math.sin(p)
            # Squared/terraced rock cross-section with flatter upper/inner shelves
            rad_off = (cp * (0.85 if cp < 0 else 1.25 * outer_mod)) * thick_half
            y_off = sp * depth_half * (1.0 + 0.15 * math.cos(a * 4.0 + p))
            r = max(274.0, r_ref + rad_off)
            x = ca * r
            z = sa * r
            # Flatten bottom slightly where it buries deep, widen roots near ground
            if z < -120.0:
                x *= 1.0 + (-120.0 - z) * 0.0012
            ring_row.append(bm.verts.new(Vector((x, y_off, z))))
        grid.append(ring_row)

    for ia in range(segs_arc):
        r0 = grid[ia]
        r1 = grid[(ia + 1) % segs_arc]
        for ip in range(segs_prof):
            ip1 = (ip + 1) % segs_prof
            bm.faces.new((r0[ip], r1[ip], r1[ip1], r0[ip1]))

    def clamp_inner_aperture(co: Vector) -> Vector:
        # Enforce strict inner clear aperture >= 268.0 m in ring plane (Blender XZ -> Three XY)
        r_xz = math.hypot(co.x, co.z)
        if r_xz < 268.0:
            if r_xz > 1e-4:
                s = 268.0 / r_xz
                co.x *= s
                co.z *= s
            else:
                co.x = 268.0
        return co

    obj = _new_obj_from_bmesh('GenesisRingRaw', bm)
    bm_sculpted = _voxel_remesh_and_sculpt(
        obj,
        voxel_size=9.5,
        target_tris=9200,
        strata_step=16.0,
        strata_amp=5.2,
        ridge_freq=0.009,
        ridge_amp=16.0,
        voronoi_amp=7.5,
        seed=seed,
        clamp_fn=clamp_inner_aperture,
    )

    mat = create_stratified_cliff_mat(
        f'Cliff_GenesisRing_{variant.upper()}',
        rock_rgb=(0.60, 0.56, 0.48),
        crevice_rgb=(0.25, 0.22, 0.18),
        moss_rgb=(0.21, 0.36, 0.15),
        strata_scale=0.04,
        voronoi_scale=0.055,
        moss_slope_min=0.35,
    )
    _export_single_cliff(f'GenesisRing_{variant.upper()}', bm_sculpted, mat, out_glb, preview_png, bake_res=1024)


# ---------------------------------------------------------------------------
# #2 Cloudgate Amphitheater (cliff_cloudgate_amphitheater.glb)
# ---------------------------------------------------------------------------

def build_cloudgate_amphitheater(out_glb: str, preview_png: str | None) -> None:
    """
    Concave ~140-deg stratified limestone cliff band cradling cloudgate_temple.glb
    around (-1750, 180.5, -1550) rotY=-0.35. Local origin matches temple anchor!
    In Blender, +Y is back (-Z in Three.js), -Y is front (+Z toward Vista #2).
    """
    reset_scene(ao_distance=16.0)
    bm = bmesh.new()

    segs_arc = 44
    segs_prof = 14
    arc_span = math.radians(152.0)
    a_start = math.pi * 0.5 - arc_span * 0.5

    grid = []
    for ia in range(segs_arc + 1):
        t = ia / segs_arc
        a = a_start + t * arc_span
        ca, sa = math.cos(a), math.sin(a)
        # Central saddle slightly lower so central temple spire (z_local=168) clears skyline
        center_dip = math.exp(-((t - 0.5) / 0.18) ** 2) * 26.0
        wing_flare = 1.0 + 0.18 * abs(t - 0.5) * 2.0
        r_inner = 136.0 + 18.0 * (1.0 - abs(t - 0.5) * 2.0)
        r_outer = r_inner + 98.0 * wing_flare
        z_bot = -65.0
        z_top = 108.0 - center_dip + 16.0 * math.sin(t * math.pi)

        # Cross-section profile: steep stepped front wall, flat mossy rim, sloped back
        prof_pts = [
            (r_inner + 8.0, z_bot),
            (r_inner + 2.0, 8.0),
            (r_inner - 4.0, 48.0),
            (r_inner + 5.0, z_top - 12.0),
            (r_inner + 26.0, z_top),
            (r_inner + 62.0, z_top - 4.0),
            (r_outer, 24.0),
            (r_outer + 28.0, z_bot),
        ]
        row = [bm.verts.new(Vector((ca * rp, sa * rp, zp))) for rp, zp in prof_pts]
        grid.append(row)

    np_len = len(grid[0])
    for ia in range(segs_arc):
        r0, r1 = grid[ia], grid[ia + 1]
        for ip in range(np_len):
            ip1 = (ip + 1) % np_len
            bm.faces.new((r0[ip], r1[ip], r1[ip1], r0[ip1]))
    # Cap both arc ends
    bm.faces.new(list(reversed(grid[0])))
    bm.faces.new(grid[-1])

    def clamp_cloudgate(co: Vector) -> Vector:
        # Keep temple wings & central portico clear (r >= 122 in front of cliff)
        r_xy = math.hypot(co.x, co.y)
        if co.y > -20.0 and r_xy < 126.0:
            s = 126.0 / max(r_xy, 1.0)
            co.x *= s
            co.y *= s
        return co

    obj = _new_obj_from_bmesh('CloudgateRaw', bm)
    bm_sculpted = _voxel_remesh_and_sculpt(
        obj,
        voxel_size=6.5,
        target_tris=15000,
        strata_step=12.0,
        strata_amp=3.8,
        ridge_freq=0.014,
        ridge_amp=12.0,
        voronoi_amp=5.0,
        seed=23,
        clamp_fn=clamp_cloudgate,
    )

    mat = create_stratified_cliff_mat(
        'Cliff_Cloudgate',
        rock_rgb=(0.74, 0.70, 0.62),
        crevice_rgb=(0.30, 0.27, 0.22),
        moss_rgb=(0.24, 0.38, 0.16),
        strata_scale=0.055,
        voronoi_scale=0.07,
        moss_slope_min=0.40,
    )
    _export_single_cliff('CloudgateAmphitheater', bm_sculpted, mat, out_glb, preview_png, bake_res=1024)


# ---------------------------------------------------------------------------
# #3 Skywell Falls Terraced Bowl (cliff_skywell_tiers.glb)
# ---------------------------------------------------------------------------

def build_skywell_tiers(out_glb: str, preview_png: str | None) -> None:
    """
    3 concentric terraced waterfall cliffs wrapping the North (-Z_three = +Y_blender)
    bowl around (0, 0, 420), open to South Vista #3.
    Tier 1 lip at r~196..205m y=212m (aligns skywell_main), Tier 2 lip at r~225..242m y=325m.
    """
    reset_scene(ao_distance=16.0)
    bm = bmesh.new()

    segs_arc = 52
    arc_span = math.radians(156.0)
    a_start = math.pi * 0.5 - arc_span * 0.5

    # Unified stepped 3-tier amphitheater profile so voxel_remesh fuses tiers seamlessly
    grid = []
    for ia in range(segs_arc + 1):
        t = ia / segs_arc
        a = a_start + t * arc_span
        ca, sa = math.cos(a), math.sin(a)
        # Side wings taper down toward south
        wing_t = 1.0 - 0.28 * (abs(t - 0.5) * 2.0) ** 2
        t1_h = 212.0 * wing_t
        t2_h = 325.0 * wing_t
        t3_h = 392.0 * wing_t

        prof = [
            (218.0, -5.0),
            (196.0, 20.0),
            (194.0, t1_h - 8.0),
            (204.0, t1_h),
            (224.0, t1_h + 2.0),
            (226.0, t2_h - 8.0),
            (240.0, t2_h),
            (272.0, t2_h + 3.0),
            (276.0, t3_h - 10.0),
            (305.0, t3_h),
            (380.0, 140.0),
            (415.0, -10.0),
        ]
        grid.append([bm.verts.new(Vector((ca * rp, sa * rp, zp))) for rp, zp in prof])

    np_len = len(grid[0])
    for ia in range(segs_arc):
        r0, r1 = grid[ia], grid[ia + 1]
        for ip in range(np_len):
            ip1 = (ip + 1) % np_len
            bm.faces.new((r0[ip], r1[ip], r1[ip1], r0[ip1]))
    bm.faces.new(list(reversed(grid[0])))
    bm.faces.new(grid[-1])

    def clamp_skywell(co: Vector) -> Vector:
        # Keep skywell_lake interior (r < 180) and waterfall channels clear
        r_xy = math.hypot(co.x, co.y)
        if r_xy < 188.0 and co.z > 20.0:
            s = 188.0 / max(r_xy, 1.0)
            co.x *= s
            co.y *= s
        # Subtle central waterfall lip notch at y ~ 212m (Tier 1) and y ~ 325m (Tier 2)
        if abs(co.x) < 18.0 and co.y > 160.0:
            if 204.0 < co.z < 224.0:
                co.z = min(co.z, 211.0)
            if 316.0 < co.z < 338.0:
                co.z = min(co.z, 324.0)
        return co

    obj = _new_obj_from_bmesh('SkywellRaw', bm)
    bm_sculpted = _voxel_remesh_and_sculpt(
        obj,
        voxel_size=7.5,
        target_tris=18000,
        strata_step=14.0,
        strata_amp=4.0,
        ridge_freq=0.011,
        ridge_amp=13.0,
        voronoi_amp=5.0,
        seed=31,
        clamp_fn=clamp_skywell,
    )

    mat = create_stratified_cliff_mat(
        'Cliff_SkywellTiers',
        rock_rgb=(0.48, 0.47, 0.43),
        crevice_rgb=(0.18, 0.18, 0.17),
        moss_rgb=(0.19, 0.35, 0.15),
        strata_scale=0.048,
        voronoi_scale=0.065,
        rough_base=0.80,
        moss_slope_min=0.34,
    )
    _export_single_cliff('SkywellTiers', bm_sculpted, mat, out_glb, preview_png, bake_res=1024)


# ---------------------------------------------------------------------------
# #4 Perforated Titan Wall (cliff_titan_wall.glb)
# ---------------------------------------------------------------------------

def build_titan_wall(out_glb: str, preview_png: str | None) -> None:
    """
    Unified ~600m emerald mountain cliff massif pierced by 5 organic sky-tunnels.
    Anchored at (-1650, 45, 1150) rotY=0.68. Keep front apron (y_blender < -85, z < 40) clear of cottages.
    """
    reset_scene(ao_distance=18.0)
    bm = bmesh.new()

    # Build a thick sculpted mountain massif slab spanning x in [-430, 450], z in [-40, 585]
    nx, nz = 24, 18
    x_min, x_max = -430.0, 450.0
    z_min, z_max = -40.0, 585.0

    # Create solid box mesh then shape silhouette
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.subdivide_edges(bm, edges=bm.edges, cuts=14, use_grid_fill=True)
    for v in bm.verts:
        u = v.co.x + 0.5  # 0..1
        w = v.co.z + 0.5  # 0..1
        x = x_min + u * (x_max - x_min)
        z = z_min + w * (z_max - z_min)
        # Crown peaks & ridge silhouette
        ridge_top = 470.0 + 115.0 * math.sin(u * math.pi) + 48.0 * math.sin(u * math.pi * 3.0)
        z = min(z, ridge_top)
        # Taper thickness toward summit; flared base buttresses
        half_y = (108.0 - 52.0 * (w ** 1.4)) * (0.82 + 0.28 * math.cos(u * math.pi * 4.0))
        y = v.co.y * 2.0 * half_y
        v.co = Vector((x, y, z))

    obj = _new_obj_from_bmesh('TitanWallBase', bm)
    # Cut 5 organic sky-tunnels matching megastructures.ts coordinates
    cutters = [
        (Vector((-155.0, 0.0, 195.0)), 76.0, 82.0, 380.0),
        (Vector((-20.0, 0.0, 340.0)), 62.0, 68.0, 340.0),
        (Vector((120.0, 0.0, 175.0)), 56.0, 62.0, 360.0),
        (Vector((35.0, 0.0, 95.0)), 44.0, 48.0, 380.0),
        (Vector((225.0, 0.0, 280.0)), 50.0, 56.0, 340.0),
    ]
    _add_boolean_cylinder_cutter(obj, cutters)

    def clamp_titan(co: Vector) -> Vector:
        # Keep front village apron clear (Blender -Y = Three +Z)
        if co.y < -88.0 and co.z < 55.0:
            co.y = -88.0
        return co

    bm_sculpted = _voxel_remesh_and_sculpt(
        obj,
        voxel_size=9.5,
        target_tris=19000,
        strata_step=18.0,
        strata_amp=5.0,
        ridge_freq=0.009,
        ridge_amp=18.0,
        voronoi_amp=7.0,
        flute_amp=6.5,
        flute_freq=0.05,
        seed=41,
        clamp_fn=clamp_titan,
    )

    mat = create_stratified_cliff_mat(
        'Cliff_TitanWall',
        rock_rgb=(0.54, 0.52, 0.45),
        crevice_rgb=(0.21, 0.20, 0.17),
        moss_rgb=(0.18, 0.36, 0.14),
        strata_scale=0.038,
        voronoi_scale=0.05,
        moss_slope_min=0.30,
    )
    _export_single_cliff('TitanWall', bm_sculpted, mat, out_glb, preview_png, bake_res=1024)


# ---------------------------------------------------------------------------
# #5 Canopy Oculus Cavern Arches (cliff_oculus_cavern.glb)
# ---------------------------------------------------------------------------

def build_oculus_cavern(out_glb: str, preview_png: str | None) -> None:
    """
    Nested overhanging white-limestone cavern arches framing a circular overhead
    sky-oculus (r ~ 85..95m) above (1450, 0, 580), open South toward Vista #5.
    """
    reset_scene(ao_distance=16.0)
    bm = bmesh.new()

    # Build 3 nested overhanging cavern ribs fusing into an upper oculus shelf ring
    segs_arc = 46
    arc_span = math.radians(235.0)
    # Centered around North (+Y in Blender -> -Z in Three.js), open South (-Y in Blender -> +Z)
    a_start = math.pi * 0.5 - arc_span * 0.5

    for arch_idx in range(3):
        r_base = 178.0 - arch_idx * 24.0
        z_crown = 235.0 + arch_idx * 18.0
        y_shift = arch_idx * 18.0
        grid = []
        for ia in range(segs_arc + 1):
            t = ia / segs_arc
            a = a_start + t * arc_span
            ca, sa = math.cos(a), math.sin(a)
            # Overhanging arch bends inward with height toward oculus opening (r_oculus ~ 88m)
            shelf_w = 48.0 - arch_idx * 4.0
            prof = [
                (r_base + 34.0, 12.0),
                (r_base - 18.0, 52.0),
                (r_base - 36.0, 130.0),
                (94.0 + arch_idx * 10.0, z_crown - 12.0),
                (88.0 + arch_idx * 8.0, z_crown + 14.0),
                (148.0 + arch_idx * 14.0, z_crown + 16.0),
                (r_base + 48.0, 145.0),
                (r_base + 54.0, 12.0),
            ]
            row = [bm.verts.new(Vector((ca * rp, sa * rp + y_shift, zp))) for rp, zp in prof]
            grid.append(row)

        np_len = len(grid[0])
        for ia in range(segs_arc):
            r0, r1 = grid[ia], grid[ia + 1]
            for ip in range(np_len):
                ip1 = (ip + 1) % np_len
                bm.faces.new((r0[ip], r1[ip], r1[ip1], r0[ip1]))
        bm.faces.new(list(reversed(grid[0])))
        bm.faces.new(grid[-1])

    def clamp_oculus(co: Vector) -> Vector:
        # Keep overhead sky-oculus clear (r >= 82m around (5, 25) in Blender -> (5, -25) in Three.js)
        dx = co.x - 5.0
        dy = co.y - 25.0
        r_oc = math.hypot(dx, dy)
        if co.z > 210.0 and r_oc < 84.0:
            s = 84.0 / max(r_oc, 1.0)
            co.x = 5.0 + dx * s
            co.y = 25.0 + dy * s
        # Keep central pool interior clear below overhang
        r_pool = math.hypot(co.x, co.y)
        if co.z < 120.0 and r_pool < 98.0:
            s = 98.0 / max(r_pool, 1.0)
            co.x *= s
            co.y *= s
        return co

    obj = _new_obj_from_bmesh('OculusRaw', bm)
    bm_sculpted = _voxel_remesh_and_sculpt(
        obj,
        voxel_size=8.0,
        target_tris=18000,
        strata_step=12.0,
        strata_amp=4.2,
        ridge_freq=0.012,
        ridge_amp=12.0,
        voronoi_amp=5.0,
        seed=53,
        clamp_fn=clamp_oculus,
    )

    mat = create_stratified_cliff_mat(
        'Cliff_OculusCavern',
        rock_rgb=(0.76, 0.72, 0.64),
        crevice_rgb=(0.30, 0.28, 0.24),
        moss_rgb=(0.20, 0.37, 0.14),
        strata_scale=0.05,
        voronoi_scale=0.065,
        moss_slope_min=0.32,
    )
    _export_single_cliff('OculusCavern', bm_sculpted, mat, out_glb, preview_png, bake_res=1024)


# ---------------------------------------------------------------------------
# #6 Horizon Ring (cliff_horizon_ring.glb)
# ---------------------------------------------------------------------------

def build_horizon_ring(out_glb: str, preview_png: str | None) -> None:
    """
    14 km planetary Horizon Ring arc with stepped concentric architectural/geological
    grooves & radial fluting, using clean tiled UV projection onto a 1024x1024 baked tile.
    """
    reset_scene(ao_distance=10.0)

    # 1. Bake a seamless tileable rock+groove PBR+ORM patch onto an auxiliary planar tile
    mat = create_stratified_cliff_mat(
        'Cliff_HorizonRing',
        rock_rgb=(0.44, 0.45, 0.49),
        crevice_rgb=(0.18, 0.19, 0.22),
        moss_rgb=(0.24, 0.28, 0.26),
        strata_scale=1.6,
        voronoi_scale=2.2,
        rough_base=0.84,
        moss_slope_min=1.1,
    )
    bm_tile = bmesh.new()
    bmesh.ops.create_grid(bm_tile, x_segments=4, y_segments=4, size=2.0)
    tile_obj = _new_obj_from_bmesh('_HorizonTile', bm_tile)
    tile_obj.data.materials.append(mat)
    _bake_material_pbr_and_ao(tile_obj, mat, 1024)
    tile_mesh = tile_obj.data
    bpy.data.objects.remove(tile_obj, do_unlink=True)
    bpy.data.meshes.remove(tile_mesh)

    # 2. Construct the 14 km grooved & fluted Horizon Ring arc in Blender XZ plane (Three.js XY)
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new('UVMap')

    major_r = 7000.0
    tube_r = 480.0
    arc_angle = math.pi * 1.15
    segs_u = 128
    segs_v = 32

    grid = []
    for iu in range(segs_u + 1):
        u_t = iu / segs_u
        ang = u_t * arc_angle
        ca, sa = math.cos(ang), math.sin(ang)
        # Subtle planetary megastructure rib joints along the arc
        rib_step = 1.0 + 0.035 * math.sin(u_t * math.pi * 48.0)
        row = []
        for iv in range(segs_v + 1):
            v_t = iv / segs_v
            phi = v_t * math.pi * 2.0
            cp, sp = math.cos(phi), math.sin(phi)
            # Stepped concentric architectural/geological grooves around tube cross-section
            groove = (
                0.085 * math.cos(phi * 10.0)
                + 0.045 * math.sin(phi * 20.0)
                + 0.03 * math.sin(ang * 24.0 + phi * 4.0)
            )
            r_local = tube_r * (1.0 + groove) * rib_step
            r = major_r + cp * r_local
            x = ca * r
            z = sa * r
            y = sp * r_local * 0.92
            row.append(bm.verts.new(Vector((x, y, z))))
        grid.append(row)

    for iu in range(segs_u):
        for iv in range(segs_v):
            v00 = grid[iu][iv]
            v10 = grid[iu + 1][iv]
            v11 = grid[iu + 1][iv + 1]
            v01 = grid[iu][iv + 1]
            f = bm.faces.new((v00, v10, v11, v01))
            u0, u1 = (iu / segs_u) * 28.0, ((iu + 1) / segs_u) * 28.0
            v0, v1 = (iv / segs_v) * 3.0, ((iv + 1) / segs_v) * 3.0
            uvs = [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]
            for loop, uv in zip(f.loops, uvs):
                loop[uv_layer].uv = uv

    # Export directly with bake_res=0 so tiled UVs & baked tile textures remain intact!
    _export_single_cliff('HorizonRing', bm, mat, out_glb, preview_png, bake_res=0, smooth_angle_deg=35.0)


# ---------------------------------------------------------------------------
# #6 Foreground Basalt Mesa (cliff_basalt_mesa.glb)
# ---------------------------------------------------------------------------

def build_basalt_mesa(out_glb: str, preview_png: str | None) -> None:
    """
    Fluted dark columnar-basalt monolith with crisp flat-topped stepped plateau & flared talus apron.
    Anchored at (-680, 0, -2350). Terrain around base is y ~ 40m.
    """
    reset_scene(ao_distance=14.0)
    bm = bmesh.new()

    segs_r = 96
    # Multi-tier steep-walled flat-topped stepped mesa with flared talus apron
    tiers = [
        (240.0, 2.0),
        (206.0, 38.0),
        (182.0, 58.0),
        (174.0, 168.0),
        (138.0, 174.0),
        (130.0, 252.0),
        (0.0, 252.0),
    ]

    ring_verts = []
    for rad, z in tiers:
        if rad == 0.0:
            center_top = bm.verts.new(Vector((0.0, 0.0, z)))
            ring_verts.append([center_top])
            break
        row = []
        for ir in range(segs_r):
            a = (ir / segs_r) * math.pi * 2.0
            # Broad stepped columnar-basalt perimeter buttresses + subtle rear crown step
            col_step = 1.0 + 0.065 * math.cos(a * 6.0 + 0.4) + 0.032 * math.cos(a * 14.0 - 0.3)
            notch_z = 0.0
            if z > 220.0:
                notch_z = -12.0 * math.exp(-((math.sin(a - 0.85)) / 0.28) ** 2)
            r = rad * col_step
            row.append(bm.verts.new(Vector((math.cos(a) * r, math.sin(a) * r, z + notch_z))))
        ring_verts.append(row)

    # Bottom cap
    bm.faces.new(list(reversed(ring_verts[0])))
    for ti in range(len(ring_verts) - 2):
        r0, r1 = ring_verts[ti], ring_verts[ti + 1]
        for ir in range(segs_r):
            ir1 = (ir + 1) % segs_r
            bm.faces.new((r0[ir], r0[ir1], r1[ir1], r1[ir]))
    top_ring = ring_verts[-2]
    top_center = ring_verts[-1][0]
    for ir in range(segs_r):
        ir1 = (ir + 1) % segs_r
        bm.faces.new((top_ring[ir], top_ring[ir1], top_center))

    def clamp_mesa(co: Vector) -> Vector:
        # Preserve crisp flat summit plateau cap
        if co.z > 252.0:
            co.z = 252.0
        return co

    obj = _new_obj_from_bmesh('BasaltMesaRaw', bm)
    bm_sculpted = _voxel_remesh_and_sculpt(
        obj,
        voxel_size=5.0,
        target_tris=15500,
        strata_step=18.0,
        strata_amp=1.8,
        ridge_freq=0.012,
        ridge_amp=4.2,
        voronoi_amp=2.6,
        flute_amp=2.6,
        flute_freq=0.045,
        seed=67,
        clamp_fn=clamp_mesa,
        adaptivity=0.08,
        suppress_top_normal_min=0.40,
        column_sides=0,
    )

    mat = create_stratified_cliff_mat(
        'Cliff_BasaltMesa',
        rock_rgb=(0.048, 0.052, 0.062),
        crevice_rgb=(0.014, 0.016, 0.020),
        moss_rgb=(0.09, 0.14, 0.08),
        strata_scale=0.055,
        voronoi_scale=0.085,
        rough_base=0.84,
        moss_slope_min=0.70,
        moss_max_z=105.0,
    )
    _export_single_cliff('BasaltMesa', bm_sculpted, mat, out_glb, preview_png, bake_res=1024, smooth_angle_deg=44.0)


# ---------------------------------------------------------------------------
# #7 Crown Spire Buttress Ridge (cliff_spire_ridge.glb)
# ---------------------------------------------------------------------------

def build_spire_ridge(out_glb: str, preview_png: str | None) -> None:
    """
    Jagged eroded vertical alpine buttress ridge (instanced 5x around Crown Spire peak).
    Origin centered at base (x=0, y=0, z=0), rising to z ~ 405m.
    """
    reset_scene(ao_distance=14.0)
    bm = bmesh.new()

    segs_r = 28
    tiers = [
        (135.0, 20.0),
        (118.0, 95.0),
        (92.0, 175.0),
        (66.0, 255.0),
        (42.0, 330.0),
        (18.0, 395.0),
        (0.0, 412.0),
    ]
    rings = []
    for rad, z in tiers:
        if rad == 0.0:
            rings.append([bm.verts.new(Vector((0.0, 0.0, z)))])
            break
        row = []
        for ir in range(segs_r):
            a = (ir / segs_r) * math.pi * 2.0
            # Sharp alpine buttress fins
            fin = 1.0 + 0.34 * abs(math.cos(a * 2.5)) + 0.16 * math.sin(a * 5.0 + z * 0.01)
            r = rad * fin
            row.append(bm.verts.new(Vector((math.cos(a) * r, math.sin(a) * r, z))))
        rings.append(row)

    bm.faces.new(list(reversed(rings[0])))
    for ti in range(len(rings) - 2):
        r0, r1 = rings[ti], rings[ti + 1]
        for ir in range(segs_r):
            ir1 = (ir + 1) % segs_r
            bm.faces.new((r0[ir], r0[ir1], r1[ir1], r1[ir]))
    top_r = rings[-2]
    top_c = rings[-1][0]
    for ir in range(segs_r):
        bm.faces.new((top_r[ir], top_r[(ir + 1) % segs_r], top_c))

    obj = _new_obj_from_bmesh('SpireRidgeRaw', bm)
    bm_sculpted = _voxel_remesh_and_sculpt(
        obj,
        voxel_size=8.0,
        target_tris=9500,
        strata_step=18.0,
        strata_amp=4.0,
        ridge_freq=0.013,
        ridge_amp=16.0,
        voronoi_amp=6.5,
        flute_amp=6.0,
        flute_freq=0.05,
        seed=79,
    )

    mat = create_stratified_cliff_mat(
        'Cliff_SpireRidge',
        rock_rgb=(0.45, 0.44, 0.42),
        crevice_rgb=(0.18, 0.18, 0.19),
        moss_rgb=(0.18, 0.34, 0.14),
        strata_scale=0.04,
        voronoi_scale=0.06,
        moss_slope_min=0.45,
        snow_min_z=255.0,
    )
    _export_single_cliff('SpireRidge', bm_sculpted, mat, out_glb, preview_png, bake_res=1024, smooth_angle_deg=36.0)


# ---------------------------------------------------------------------------
# #8 Aurora Citadel Plateau Rim (cliff_plateau_rim.glb)
# ---------------------------------------------------------------------------

def build_plateau_rim(out_glb: str, preview_png: str | None) -> None:
    """
    Stratified vertical cliff collar around Citadel plateau (0, 0, -1600),
    r_inner ~ 338m, r_outer ~ 438m, y = 30..154m, with carved southern spillway gorge
    (x in [-28, 28], z_three > +315 -> y_blender < -315) for citadel_plateau_spill.
    """
    reset_scene(ao_distance=16.0)
    bm = bmesh.new()

    segs_arc = 72
    grid = []
    for ia in range(segs_arc):
        a = (ia / segs_arc) * math.pi * 2.0
        ca, sa = math.cos(a), math.sin(a)
        # Southern spillway direction: Three.js +Z -> Blender -Y (a ~ -PI/2)
        world_x = ca * 360.0
        three_z_off = -sa * 360.0
        in_spill = (three_z_off > 290.0) and (abs(world_x) < 34.0)
        top_z = 140.0 if in_spill else 154.0
        r_in = 338.0 + 10.0 * math.sin(a * 7.0)
        r_out = 435.0 + 18.0 * math.cos(a * 5.0)

        prof = [
            (r_in + 12.0, 28.0),
            (r_in, 88.0),
            (r_in + 4.0, top_z),
            (r_in + 36.0, top_z + 1.0),
            (r_out - 28.0, 118.0),
            (r_out, 32.0),
        ]
        grid.append([bm.verts.new(Vector((ca * rp, sa * rp, zp))) for rp, zp in prof])

    np_len = len(grid[0])
    for ia in range(segs_arc):
        r0, r1 = grid[ia], grid[(ia + 1) % segs_arc]
        for ip in range(np_len):
            ip1 = (ip + 1) % np_len
            bm.faces.new((r0[ip], r1[ip], r1[ip1], r0[ip1]))

    def clamp_plateau(co: Vector) -> Vector:
        # Keep citadel pylon foundation (r < 322m) unobstructed
        r_xy = math.hypot(co.x, co.y)
        if r_xy < 324.0:
            s = 324.0 / max(r_xy, 1.0)
            co.x *= s
            co.y *= s
        # Keep southern spillway gorge clean at x in [-28, 28], y_blender < -305
        if co.y < -305.0 and abs(co.x) < 28.0:
            co.z = min(co.z, 141.0)
        return co

    obj = _new_obj_from_bmesh('PlateauRimRaw', bm)
    bm_sculpted = _voxel_remesh_and_sculpt(
        obj,
        voxel_size=9.0,
        target_tris=16000,
        strata_step=12.0,
        strata_amp=3.8,
        ridge_freq=0.011,
        ridge_amp=12.0,
        voronoi_amp=4.5,
        seed=89,
        clamp_fn=clamp_plateau,
    )

    mat = create_stratified_cliff_mat(
        'Cliff_PlateauRim',
        rock_rgb=(0.64, 0.60, 0.54),
        crevice_rgb=(0.24, 0.22, 0.20),
        moss_rgb=(0.22, 0.35, 0.16),
        strata_scale=0.055,
        voronoi_scale=0.065,
        moss_slope_min=0.45,
    )
    _export_single_cliff('PlateauRim', bm_sculpted, mat, out_glb, preview_png, bake_res=1024)


# ---------------------------------------------------------------------------
# #9 Cloud Sea Bay Overhang (cliff_bay_overhang.glb)
# ---------------------------------------------------------------------------

def build_bay_overhang(out_glb: str, preview_png: str | None) -> None:
    """
    Cantilevered overhanging cliff shelf under bay_terrace_city.glb (-2060, 0, -420):
      - Top terrace clamped flat at z=183..186m under upper city (x in [-175..175], y_bl in [-28..70])
      - Undercut striated soffit overhang jutting over the bay
      - Central waterfall notch x in [-18, 18] for cloud_sea_cliff_1
      - SE shore (x > +55, y_bl < -35) completely clear for lower domed citadel at (130, -90, 0)
    """
    reset_scene(ao_distance=16.0)
    bm = bmesh.new()

    # Build main cantilevered terrace shelf + supporting NW cliff buttress massif
    # Upper overhanging shelf: x in [-172, 168], y_blender in [-24, 92], z in [115, 185]
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.subdivide_edges(bm, edges=bm.edges, cuts=10, use_grid_fill=True)
    for v in bm.verts:
        u = v.co.x + 0.5  # 0..1
        w = v.co.y + 0.5  # 0..1 (0 = front South bay edge, 1 = back North hill)
        h = v.co.z + 0.5  # 0..1
        x = -172.0 + u * 340.0
        # Overhang juts further forward at top (h=1) than undercut soffit (h=0)
        jut = -22.0 * (h ** 0.7) + 12.0 * math.sin(u * math.pi * 3.0)
        y = (-8.0 + jut) + w * 105.0
        z = 118.0 + h * 67.0
        v.co = Vector((x, y, z))

    # Supporting NW cliff pillars plunging down to y_world = -25m behind the overhang
    pillar_specs = [
        (-135.0, 58.0, 78.0, 62.0, -25.0, 178.0),
        (-25.0, 78.0, 92.0, 56.0, -25.0, 180.0),
        (95.0, 76.0, 68.0, 52.0, -25.0, 178.0),
        (-95.0, -72.0, 56.0, 48.0, -25.0, 180.0),  # Supports cloud_sea_cliff_2 west flank
    ]
    for px, py, rx, ry, z0, z1 in pillar_specs:
        ret = bmesh.ops.create_cone(
            bm,
            cap_ends=True,
            cap_tris=False,
            segments=20,
            radius1=1.22,
            radius2=0.82,
            depth=(z1 - z0),
        )
        zc = 0.5 * (z0 + z1)
        for v in ret['verts']:
            v.co.x = v.co.x * rx + px
            v.co.y = v.co.y * ry + py
            v.co.z += zc

    def clamp_bay(co: Vector) -> Vector:
        # Flat top terrace under upper city (y = 183..186m)
        if co.z > 181.0:
            co.z = min(co.z, 185.0)
        # Waterfall notch x in [-18, 18] at front edge (y_bl < -2)
        if abs(co.x) < 18.0 and co.y < -2.0 and co.z > 176.0:
            co.z = min(co.z, 179.0)
        # Keep SE shore completely clear for lower coastal citadel at Three.js (130, 0..46, 90) -> Blender (130, -90)
        if co.x > 55.0 and co.y < -35.0:
            co.y = -35.0
        return co

    obj = _new_obj_from_bmesh('BayOverhangRaw', bm)
    bm_sculpted = _voxel_remesh_and_sculpt(
        obj,
        voxel_size=8.0,
        target_tris=18000,
        strata_step=10.0,
        strata_amp=3.8,
        ridge_freq=0.014,
        ridge_amp=11.0,
        voronoi_amp=4.5,
        seed=97,
        clamp_fn=clamp_bay,
    )

    mat = create_stratified_cliff_mat(
        'Cliff_BayOverhang',
        rock_rgb=(0.60, 0.56, 0.49),
        crevice_rgb=(0.22, 0.21, 0.18),
        moss_rgb=(0.20, 0.36, 0.14),
        strata_scale=0.06,
        voronoi_scale=0.075,
        moss_slope_min=0.38,
    )
    _export_single_cliff('BayOverhang', bm_sculpted, mat, out_glb, preview_png, bake_res=1024)


# ---------------------------------------------------------------------------
# #10 Valley Rib Arch (cliff_valley_rib.glb)
# ---------------------------------------------------------------------------

def build_valley_rib(out_glb: str, preview_png: str | None) -> None:
    """
    Sweeping asymmetrical grass-backed rock arch rib (R_ref=200m, inner radius >= 172m,
    apex >= 235m) with flared talus footings, instanced 6x over Ribbed River Valley.
    """
    reset_scene(ao_distance=14.0)
    bm = bmesh.new()

    segs_arc = 48
    segs_prof = 14
    r_ref = 200.0
    arc_span = math.pi * 1.24
    a_start = -0.12 * math.pi

    grid = []
    for ia in range(segs_arc + 1):
        t = ia / segs_arc
        a = a_start + t * arc_span
        ca, sa = math.cos(a), math.sin(a)
        # Flared talus footings near ends, leaner sculptural spine near apex
        foot_flare = 1.0 + 0.65 * (abs(t - 0.5) * 2.0) ** 2.1
        asym = 1.0 + 0.12 * math.sin(t * math.pi * 2.0)
        rx = 26.0 * foot_flare * asym
        ry = 31.0 * foot_flare
        skirt_drop = -18.0 * max(0.0, (abs(t - 0.5) - 0.36) / 0.14)

        row = []
        for ip in range(segs_prof):
            p = (ip / segs_prof) * math.pi * 2.0
            r = max(174.0, r_ref + math.cos(p) * rx)
            x = ca * r
            z = sa * r + skirt_drop
            y = math.sin(p) * ry
            row.append(bm.verts.new(Vector((x, y, z))))
        grid.append(row)

    for ia in range(segs_arc):
        r0, r1 = grid[ia], grid[ia + 1]
        for ip in range(segs_prof):
            ip1 = (ip + 1) % segs_prof
            bm.faces.new((r0[ip], r1[ip], r1[ip1], r0[ip1]))
    bm.faces.new(list(reversed(grid[0])))
    bm.faces.new(grid[-1])

    def clamp_rib(co: Vector) -> Vector:
        # Preserve inner arch clearance >= 170m for valley_castle & genesis_ring_run
        r_xz = math.hypot(co.x, co.z)
        if co.z > 0.0 and r_xz < 172.0:
            s = 172.0 / max(r_xz, 1.0)
            co.x *= s
            co.z *= s
        return co

    obj = _new_obj_from_bmesh('ValleyRibRaw', bm)
    bm_sculpted = _voxel_remesh_and_sculpt(
        obj,
        voxel_size=6.5,
        target_tris=9000,
        strata_step=12.0,
        strata_amp=3.6,
        ridge_freq=0.012,
        ridge_amp=10.5,
        voronoi_amp=4.5,
        seed=107,
        clamp_fn=clamp_rib,
    )

    mat = create_stratified_cliff_mat(
        'Cliff_ValleyRib',
        rock_rgb=(0.57, 0.54, 0.47),
        crevice_rgb=(0.24, 0.21, 0.18),
        moss_rgb=(0.20, 0.38, 0.15),
        strata_scale=0.05,
        voronoi_scale=0.065,
        moss_slope_min=0.33,
    )
    _export_single_cliff('ValleyRib', bm_sculpted, mat, out_glb, preview_png, bake_res=1024)


# ---------------------------------------------------------------------------
# #11 Window Monolith (cliff_window_monolith.glb)
# ---------------------------------------------------------------------------

def build_window_monolith(out_glb: str, preview_png: str | None) -> None:
    """
    Towering 440m pale-limestone mountain spire pierced by an organic ~115x105m sky-window,
    asymmetric twin pinnacles, vertical fissures, horizontal strata, and mossy shoulders.
    Anchored at (1800, 75, -250) rotY=-0.72.
    """
    reset_scene(ao_distance=18.0)
    bm = bmesh.new()

    segs_r = 36
    tiers = [
        (240.0, 120.0, -45.0),
        (215.0, 108.0, 45.0),
        (192.0, 96.0, 150.0),
        (178.0, 88.0, 240.0),
        (158.0, 76.0, 325.0),
        (115.0, 56.0, 385.0),
        (55.0, 32.0, 425.0),
        (0.0, 0.0, 438.0),
    ]
    rings = []
    for rx, ry, z in tiers:
        if rx == 0.0:
            rings.append([bm.verts.new(Vector((-12.0, 0.0, z)))])
            break
        row = []
        for ir in range(segs_r):
            a = (ir / segs_r) * math.pi * 2.0
            # Asymmetric twin summit pinnacle notch
            z_mod = z
            if z > 350.0:
                z_mod += 22.0 * math.cos(a * 2.0 + 0.4) - 18.0 * math.exp(-((math.cos(a)) / 0.35) ** 2)
            flute = 1.0 + 0.14 * math.sin(a * 5.0) + 0.08 * math.cos(a * 8.0)
            row.append(bm.verts.new(Vector((math.cos(a) * rx * flute, math.sin(a) * ry * flute, z_mod))))
        rings.append(row)

    bm.faces.new(list(reversed(rings[0])))
    for ti in range(len(rings) - 2):
        r0, r1 = rings[ti], rings[ti + 1]
        for ir in range(segs_r):
            ir1 = (ir + 1) % segs_r
            bm.faces.new((r0[ir], r0[ir1], r1[ir1], r1[ir]))
    top_r = rings[-2]
    top_c = rings[-1][0]
    for ir in range(segs_r):
        bm.faces.new((top_r[ir], top_r[(ir + 1) % segs_r], top_c))

    obj = _new_obj_from_bmesh('WindowMonolithRaw', bm)
    # Pierce central organic sky-window (~136m wide x 128m tall pre-sculpt at z=210m)
    _add_boolean_cylinder_cutter(obj, [(Vector((0.0, 0.0, 210.0)), 68.0, 64.0, 280.0)])

    def clamp_window(co: Vector) -> Vector:
        # Preserve an organic >= 105x95 m clear sky-window centered at (0, 210) in Blender XZ
        dx = co.x
        dz = co.z - 210.0
        ang = math.atan2(dz, dx)
        wobble = 1.0 + 0.06 * math.sin(ang * 3.0 + 0.5) + 0.04 * math.cos(ang * 5.0 - 0.3)
        rx_min = 58.0 * wobble
        rz_min = 53.0 * wobble
        norm_r = math.hypot(dx / rx_min, dz / rz_min)
        if abs(co.y) < 130.0 and norm_r < 1.0:
            if norm_r > 1e-4:
                s = 1.0 / norm_r
                co.x = dx * s
                co.z = 210.0 + dz * s
            else:
                co.z = 210.0 + rz_min
        return co

    bm_sculpted = _voxel_remesh_and_sculpt(
        obj,
        voxel_size=7.0,
        target_tris=18500,
        strata_step=14.0,
        strata_amp=4.2,
        ridge_freq=0.011,
        ridge_amp=14.0,
        voronoi_amp=6.0,
        flute_amp=6.5,
        flute_freq=0.06,
        seed=113,
        clamp_fn=clamp_window,
    )

    mat = create_stratified_cliff_mat(
        'Cliff_WindowMonolith',
        rock_rgb=(0.76, 0.72, 0.64),
        crevice_rgb=(0.28, 0.26, 0.22),
        moss_rgb=(0.22, 0.36, 0.15),
        strata_scale=0.045,
        voronoi_scale=0.06,
        moss_slope_min=0.38,
    )
    _export_single_cliff('WindowMonolith', bm_sculpted, mat, out_glb, preview_png, bake_res=1024)


# ---------------------------------------------------------------------------
# CLI Dispatcher
# ---------------------------------------------------------------------------

BUILDERS = {
    'genesis_ring_a': lambda out, prev: build_genesis_ring('a', out, prev),
    'genesis_ring_b': lambda out, prev: build_genesis_ring('b', out, prev),
    'cloudgate_amphitheater': build_cloudgate_amphitheater,
    'skywell_tiers': build_skywell_tiers,
    'titan_wall': build_titan_wall,
    'oculus_cavern': build_oculus_cavern,
    'horizon_ring': build_horizon_ring,
    'basalt_mesa': build_basalt_mesa,
    'spire_ridge': build_spire_ridge,
    'plateau_rim': build_plateau_rim,
    'bay_overhang': build_bay_overhang,
    'valley_rib': build_valley_rib,
    'window_monolith': build_window_monolith,
}


def main() -> None:
    if '--' not in sys.argv:
        raise RuntimeError('Expected `-- <cfg_json>` argument')
    cfg_path = sys.argv[sys.argv.index('--') + 1]
    with open(cfg_path, 'r', encoding='utf-8') as f:
        cfg = json.load(f)

    models_dir = cfg['modelsDir']
    preview_dir = cfg.get('previewDir')
    only = set(cfg['only']) if cfg.get('only') else None

    for key, fn in BUILDERS.items():
        if only is not None and key not in only:
            continue
        out_glb = os.path.join(models_dir, f'cliff_{key}.glb')
        preview_png = os.path.join(preview_dir, f'cliff_{key}.png') if preview_dir else None
        print(f'[build_cliffs] Building cliff_{key}.glb ...', flush=True)
        fn(out_glb, preview_png)
        print(f'[build_cliffs] Exported {out_glb}', flush=True)


if __name__ == '__main__':
    main()
