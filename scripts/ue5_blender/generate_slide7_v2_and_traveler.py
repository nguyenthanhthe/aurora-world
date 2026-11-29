"""
Fast targeted studio upgrade for Slide 7 (Crown Spire) + Relaxed-Stance Lone Traveler (1.75 m):
  - SM_Slide7_ErodedPeak_V2.fbx     : 768x768 (~1.17M Nanite tris), 110,000-droplet deep vertical hydraulic flutes + jagged dark granite upper crags
  - T_Slide7_ErosionMask_V2.png     : 2048x2048 RGBA (sharp gully shadow, crisp summit snow streaks, steep granite rock, cavity AO)
  - SM_Slide7_ForegroundHill_V2.fbx : Natural organically curved alpine meadow shoreline (zero ruler-straight lake edge)
  - SM_Studio_LoneTraveler.fbx      : 1.75m natural relaxed-stance hiker/cloaked figure (fixes A-pose!)
"""
import gc
import math
import os
import sys
import time
import bpy
import bmesh
import numpy as np

# Reuse helpers from generate_studio_hero_assets.py
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from generate_studio_hero_assets import (
    OUT_DIR,
    _smoothstep,
    fbm_2d,
    run_hydraulic_erosion,
    upsample_2d,
    save_rgba_png,
    build_and_export_mesh,
    clear_scene,
)


def generate_slide7_peak_v2():
    print("\n=== Generating 1.17M-tri Eroded Slide 7 Mountain + Curved Shore ===")
    t0 = time.time()
    res = 768
    width_m = 2900.0
    depth_m = 1850.0
    max_height_m = 840.0

    u = np.linspace(-1.0, 1.0, res, dtype=np.float32)
    v = np.linspace(-1.0, 1.0, res, dtype=np.float32)
    uu, vv = np.meshgrid(u, v)

    # Broad iconic Slide 7 alpine dome peak with sweeping flanks filling left & right edges
    ridge_curve_y = 0.06 + 0.14 * np.sin(uu * 1.35 - 0.25) - 0.10 * uu * uu
    dist_y = (vv - ridge_curve_y) / 0.56
    dist_x = (uu - 0.04) / 0.92
    dome = np.exp(-(dist_x ** 2 * 1.05 + dist_y ** 2 * 2.55))
    left_flank = 0.76 * np.exp(-(((uu + 0.78) / 0.68) ** 2 + ((vv - 0.16) / 0.52) ** 2 * 2.0))
    right_flank = 0.64 * np.exp(-(((uu - 0.80) / 0.62) ** 2 + ((vv - 0.04) / 0.50) ** 2 * 2.1))
    macro = np.maximum(dome, np.maximum(left_flank, right_flank))

    # Jagged granite tectonics on upper 45% + sharp vertical flute pre-seeding on lower 60%!
    tectonic = fbm_2d(uu * 4.5 + 10.0, vv * 4.5 + 4.0, octaves=6, ridged=True, seed=17)
    crags = fbm_2d(uu * 14.0 + 7.0, vv * 14.0 + 13.0, octaves=5, ridged=True, seed=55)
    # Vertical downslope flutes (high X freq, low Y freq — exact Slide 7 emerald rib pattern!)
    flute_seed = fbm_2d(uu * 28.0 + 3.0, vv * 4.5 + 9.0, octaves=4, ridged=True, seed=91)
    upper_mask = _smoothstep(np.clip((macro - 0.42) / 0.30, 0.0, 1.0))

    h_raw = macro * (0.74 + 0.22 * tectonic + 0.11 * flute_seed * (1.0 - 0.4 * upper_mask) + 0.14 * crags * upper_mask)

    # Organic wavy mountain shoreline dipping cleanly under the mirror lake!
    shore_wave = 0.07 * np.sin(uu * 5.2 + 0.6) + 0.04 * (fbm_2d(uu * 4.0, vv * 4.0, octaves=3, seed=21) - 0.5)
    shore_fade = _smoothstep(np.clip((vv + 0.88 + shore_wave) / 0.22, 0.0, 1.0))
    back_fade = _smoothstep(np.clip((0.98 - vv) / 0.16, 0.0, 1.0))
    h_norm = h_raw * shore_fade * back_fade

    print("  Running 110,000-droplet hydraulic erosion on 768x768 massif...")
    h_eroded, wear_map, _dep = run_hydraulic_erosion(h_norm, num_droplets=110000, max_steps=56, seed=709)
    z_m = h_eroded * max_height_m - 16.0 * (1.0 - shore_fade)

    cell_x = width_m / (res - 1)
    cell_y = depth_m / (res - 1)
    dz_dy, dz_dx = np.gradient(z_m, cell_y, cell_x)
    nlen = np.sqrt(dz_dx * dz_dx + dz_dy * dz_dy + 1.0)
    slope = 1.0 - (1.0 / nlen)

    lap = (
        np.roll(z_m, 1, axis=0) + np.roll(z_m, -1, axis=0)
        + np.roll(z_m, 1, axis=1) + np.roll(z_m, -1, axis=1) - 4.0 * z_m
    )
    # Strong crisp vertical gully contrast (R channel)
    gully_cavity = np.clip(-lap * 0.20 + wear_map * 5.2, 0.0, 1.0)
    alt_01 = np.clip(z_m / max_height_m, 0.0, 1.0)
    noise_alt = fbm_2d(uu * 8.0, vv * 8.0, octaves=4, seed=303) * 0.13

    # Dark jagged granite emerges strongly above 44% altitude AND along steep fluted cliffs!
    granite_mask = np.clip((alt_01 + noise_alt - 0.44) / 0.14 + slope * 1.65 - 0.30, 0.0, 1.0)
    # Crisp white snow streaks cling to upper ridges (> 56%) and stream down eroded snow chutes!
    snow_mask = np.clip((alt_01 + noise_alt + 0.18 * gully_cavity - 0.57) / 0.12 - slope * 0.72, 0.0, 1.0)
    ao_mask = np.clip(1.0 - gully_cavity * 0.72, 0.16, 1.0)

    mask_2k = np.zeros((2048, 2048, 4), dtype=np.float32)
    mask_2k[:, :, 0] = upsample_2d(gully_cavity, 2048)
    mask_2k[:, :, 1] = upsample_2d(snow_mask, 2048)
    mask_2k[:, :, 2] = upsample_2d(granite_mask, 2048)
    mask_2k[:, :, 3] = upsample_2d(ao_mask, 2048)
    save_rgba_png(os.path.join(OUT_DIR, "T_Slide7_ErosionMask_V2.png"), mask_2k)
    del mask_2k
    gc.collect()

    xs = (uu * (width_m * 0.5)).reshape(-1)
    ys = (vv * (depth_m * 0.5)).reshape(-1)
    zs = z_m.reshape(-1)
    verts = np.stack([xs, ys, zs], axis=-1).astype(np.float32)
    uvs = np.stack([(uu + 1.0) * 0.5, (vv + 1.0) * 0.5], axis=-1).reshape(-1, 2).astype(np.float32)
    vcols = np.stack([gully_cavity, snow_mask, granite_mask, ao_mask], axis=-1).reshape(-1, 4).astype(np.float32)

    idx = np.arange(res * res, dtype=np.int32).reshape(res, res)
    f0 = np.stack([idx[:-1, :-1], idx[:-1, 1:], idx[1:, 1:]], axis=-1).reshape(-1, 3)
    f1 = np.stack([idx[:-1, :-1], idx[1:, 1:], idx[1:, :-1]], axis=-1).reshape(-1, 3)
    faces = np.concatenate([f0, f1], axis=0)

    build_and_export_mesh(
        "SM_Slide7_ErodedPeak_V2",
        verts, faces, uvs, vcols,
        os.path.join(OUT_DIR, "SM_Slide7_ErodedPeak_V2.fbx"),
    )

    # Natural organically curving foreground shoreline hill (NO ruler-straight lake edge!)
    fg_nx, fg_ny = 180, 128
    fu = np.linspace(-1.0, 1.0, fg_nx, dtype=np.float32)
    fv = np.linspace(-1.0, 1.0, fg_ny, dtype=np.float32)
    fuu, fvv = np.meshgrid(fu, fv)
    # Gentle curved cove bending inward toward the lake on left & right
    shore_curve = 0.24 * (fuu ** 2) + 0.08 * np.sin(fuu * 4.5 + 0.4)
    v_eff = fvv - shore_curve
    hill_profile = 23.0 * np.exp(-((v_eff + 0.16) / 0.74) ** 2) - 10.0 * _smoothstep(np.clip((v_eff - 0.36) / 0.48, 0.0, 1.0))
    hill_undul = 3.8 * (fbm_2d(fuu * 3.5 + 2.0, fvv * 3.5 + 7.0, octaves=4, seed=89) - 0.5)
    side_berm = 7.5 * (fuu ** 2) * np.clip(1.0 - fvv, 0.0, 1.0)
    fg_z = hill_profile + hill_undul + side_berm

    fg_verts = np.stack([(fuu * 380.0).reshape(-1), (fvv * 240.0).reshape(-1), fg_z.reshape(-1)], axis=-1).astype(np.float32)
    fg_uvs = np.stack([(fuu + 1.0) * 0.5, (fvv + 1.0) * 0.5], axis=-1).reshape(-1, 2).astype(np.float32)
    fg_vcols = np.zeros((fg_nx * fg_ny, 4), dtype=np.float32)
    fg_vcols[:, 3] = 1.0
    fg_idx = np.arange(fg_nx * fg_ny, dtype=np.int32).reshape(fg_ny, fg_nx)
    fg_f0 = np.stack([fg_idx[:-1, :-1], fg_idx[:-1, 1:], fg_idx[1:, 1:]], axis=-1).reshape(-1, 3)
    fg_f1 = np.stack([fg_idx[:-1, :-1], fg_idx[1:, 1:], fg_idx[1:, :-1]], axis=-1).reshape(-1, 3)
    fg_faces = np.concatenate([fg_f0, fg_f1], axis=0)
    build_and_export_mesh(
        "SM_Slide7_ForegroundHill_V2",
        fg_verts, fg_faces, fg_uvs, fg_vcols,
        os.path.join(OUT_DIR, "SM_Slide7_ForegroundHill_V2.fbx"),
    )
    print(f"  Slide 7 V2 terrain done in {time.time() - t0:.1f}s")


def generate_relaxed_traveler():
    """
    Build a clean 1.75m relaxed-stance hiker / cloaked traveler silhouette in meters (UE cm via scale=100):
    Natural weight-shifted standing pose with arms relaxed at sides, travel coat/cloak & daypack — zero A-pose!
    """
    print("\n=== Generating 1.75m Relaxed-Stance Lone Traveler Silhouette ===")
    clear_scene()
    bm = bmesh.new()

    def add_limb(p0, p1, r0, r1, segs=12):
        vec = np.array(p1) - np.array(p0)
        length = float(np.linalg.norm(vec))
        mid = (np.array(p0) + np.array(p1)) * 0.5
        ret = bmesh.ops.create_cone(
            bm, cap_ends=True, cap_tris=False, segments=segs,
            radius1=r0, radius2=r1, depth=length
        )
        # Rotate Z axis to align with vec
        from mathutils import Vector, Matrix
        z_axis = Vector((0, 0, 1))
        d_vec = Vector(vec.tolist()).normalized()
        q = z_axis.rotation_difference(d_vec)
        mat = Matrix.Translation(Vector(mid.tolist())) @ q.to_matrix().to_4x4()
        bmesh.ops.transform(bm, matrix=mat, verts=ret["verts"])

    def add_sphere(center, sx, sy, sz, segs=16, rings=10):
        from mathutils import Vector, Matrix
        ret = bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=rings, radius=1.0)
        mat = Matrix.Translation(Vector(center)) @ Matrix.Diagonal((sx, sy, sz, 1.0))
        bmesh.ops.transform(bm, matrix=mat, verts=ret["verts"])

    # Feet & Boots (subtle natural contrapposto stance, total height 1.75m)
    add_limb((-0.11, -0.02, 0.0), (-0.10, 0.01, 0.45), 0.055, 0.068)  # Left lower leg
    add_limb(( 0.11,  0.03, 0.0), ( 0.09, 0.02, 0.45), 0.055, 0.068)  # Right lower leg
    add_limb((-0.10,  0.01, 0.45), (-0.09, 0.0, 0.88), 0.072, 0.092)  # Left thigh
    add_limb(( 0.09,  0.02, 0.45), ( 0.09, 0.0, 0.88), 0.072, 0.092)  # Right thigh

    # Long alpine explorer coat / draped mantle (hips -> shoulders)
    add_limb((0.0, 0.0, 0.56), (0.0, 0.0, 0.92), 0.24, 0.18, segs=18)  # Coat skirt
    add_limb((0.0, 0.0, 0.90), (0.0, 0.01, 1.42), 0.17, 0.21, segs=18) # Torso & shoulders
    add_sphere((0.0, 0.01, 1.40), 0.23, 0.13, 0.10)                    # Shoulder cape collar

    # Relaxed arms hanging naturally downward at sides (NO A-pose!)
    add_limb((-0.20, 0.01, 1.38), (-0.23, 0.02, 1.06), 0.060, 0.048)   # Left upper arm
    add_limb((-0.23, 0.02, 1.06), (-0.21, 0.05, 0.78), 0.046, 0.036)   # Left forearm
    add_limb(( 0.20, 0.01, 1.38), ( 0.23, 0.01, 1.06), 0.060, 0.048)   # Right upper arm
    add_limb(( 0.23, 0.01, 1.06), ( 0.21, 0.04, 0.78), 0.046, 0.036)   # Right forearm

    # Compact hiking daypack on back (-Y side facing camera!)
    add_sphere((0.0, -0.14, 1.18), 0.15, 0.10, 0.22)

    # Neck & Head (facing +Y toward mountain/palace)
    add_limb((0.0, 0.01, 1.43), (0.0, 0.02, 1.54), 0.055, 0.050)
    add_sphere((0.0, 0.02, 1.64), 0.095, 0.108, 0.118)

    mesh = bpy.data.meshes.new("SM_Studio_LoneTraveler")
    bm.to_mesh(mesh)
    bm.free()
    mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    mesh.update()

    obj = bpy.data.objects.new("SM_Studio_LoneTraveler", mesh)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)

    # Dark charcoal wool explorer coat material
    mat = bpy.data.materials.new("M_Traveler_Charcoal")
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (0.025, 0.028, 0.035, 1.0)
        bsdf.inputs["Roughness"].default_value = 0.88
    obj.data.materials.append(mat)

    fbx_path = os.path.join(OUT_DIR, "SM_Studio_LoneTraveler.fbx")
    bpy.ops.export_scene.fbx(
        filepath=fbx_path,
        use_selection=True,
        global_scale=1.0,
        apply_unit_scale=True,
        axis_forward='-Y',
        axis_up='Z',
        mesh_smooth_type='FACE',
    )
    print(f"  [FBX] Exported {fbx_path} ({len(mesh.vertices)} verts)")
    clear_scene()


if __name__ == "__main__":
    generate_slide7_peak_v2()
    generate_relaxed_traveler()
    print("SLIDE7_V2_AND_TRAVELER_DONE")
