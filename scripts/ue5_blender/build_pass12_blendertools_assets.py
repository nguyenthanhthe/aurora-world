"""
Pass 12 Blender 5.3 + EpicGames/BlenderTools Asset Generator for UE 5.8 Nanite Foliage & Shore Kit.

Generates 5 Nanite-ready opaque organic meshes (1 Blender m = 100 UE cm via FBX apply_unit_scale):
  1. SM_CliffCanopy_ConiferCluster.fbx   (~3.4k tris) — Multi-spire dark alpine conifer cluster
  2. SM_CliffCanopy_BroadleafCluster.fbx (~3.6k tris) — Multi-crown dappled olive-emerald mountain canopy
  3. SM_CliffCanopy_AlpineShrub.fbx      (~1.5k tris) — Low-hugging mossy cliff scrub & bush cushion
  4. SM_LakeShore_FrameTree.fbx          (~7.5k tris) — Windswept broadleaf shoreline framing tree (Slide 7)
  5. SM_LakeShore_Boulder.fbx            (~2.8k tris) — Stratified lakeside granite boulder cluster (Slide 7)

Vertex Color Attribute `Col` (BYTE_COLOR, CORNER -> UE5 VertexColor):
  R = Sunlit crown tip / upper highlight (0..1)
  G = Interior ambient occlusion / underside shadow (0..1, 1=open outer crown, 0=deep interior)
  B = Per-clump hue variation seed (0..1)
  A = Bark / rock mask (1.0 = trunk/rock, 0.0 = foliage)

Run headless:
  "D:\\Project\\android-device\\tools\\blender\\blender.exe" -b -P "d:\\Project\\aurora-world\\scripts\\ue5_blender\\build_pass12_blendertools_assets.py"
"""

from __future__ import annotations

import math
import os
import random
import time

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector, noise

OUT_DIR = r"E:\UnrealProjects\AuroraWorldUE5 5.8\ImportFromBlender\StudioHero\Foliage_Pass12"
os.makedirs(OUT_DIR, exist_ok=True)


def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def fbm3(p: Vector, octaves: int = 3) -> float:
    val = 0.0
    amp = 0.5
    freq = 1.0
    for _ in range(octaves):
        val += amp * noise.noise(p * freq)
        amp *= 0.5
        freq *= 2.05
    return val


def add_noisy_canopy_lobe(
    bm: bmesh.types.BMesh,
    center: Vector,
    radii: Vector,
    subdiv: int,
    noise_amp: float,
    noise_freq: float,
    seed_offset: Vector,
    hue_val: float,
    clump_verts_meta: list[tuple[int, float, float, float, float]],
) -> None:
    """Append an organically displaced icosphere foliage lobe and record per-vertex shader attributes."""
    ret = bmesh.ops.create_icosphere(bm, subdivisions=subdiv, radius=1.0)
    verts = ret["verts"]
    for v in verts:
        p_local = v.co.copy()
        n = fbm3((p_local * noise_freq) + seed_offset, octaves=3)
        # Flatten underside slightly like real wind-pruned alpine foliage
        z_squash = 0.72 if p_local.z < 0.0 else 1.05
        disp = 1.0 + noise_amp * n
        v.co = Vector((
            center.x + p_local.x * radii.x * disp,
            center.y + p_local.y * radii.y * disp,
            center.z + p_local.z * radii.z * z_squash * disp,
        ))
        tip = max(0.0, min(1.0, 0.45 + 0.55 * p_local.z + 0.25 * n))
        ao = max(0.15, min(1.0, 0.55 + 0.45 * p_local.length * (0.65 + 0.35 * p_local.z)))
        clump_verts_meta.append((v.index, tip, ao, hue_val, 0.0))


def add_tapered_branch(
    bm: bmesh.types.BMesh,
    p0: Vector,
    p1: Vector,
    r0: float,
    r1: float,
    segs: int,
    rings: int,
    bend: Vector,
    clump_verts_meta: list[tuple[int, float, float, float, float]],
) -> None:
    """Sweep a gently curved tapered trunk/branch segment and mark A=1.0 (bark)."""
    axis = p1 - p0
    length = axis.length
    if length < 1e-4:
        return
    z_dir = axis.normalized()
    up_ref = Vector((1.0, 0.0, 0.0)) if abs(z_dir.z) > 0.92 else Vector((0.0, 0.0, 1.0))
    x_dir = z_dir.cross(up_ref).normalized()
    y_dir = z_dir.cross(x_dir).normalized()

    ring_verts = []
    for ri in range(rings + 1):
        t = ri / rings
        center = p0.lerp(p1, t) + bend * math.sin(t * math.pi)
        rad = r0 * (1.0 - t) + r1 * t
        ring = []
        for si in range(segs):
            ang = (2.0 * math.pi * si) / segs
            pos = center + (x_dir * math.cos(ang) + y_dir * math.sin(ang)) * rad
            v = bm.verts.new(pos)
            clump_verts_meta.append((v.index, 0.2 + 0.3 * t, 0.35 + 0.35 * t, 0.25, 1.0))
            ring.append(v)
        ring_verts.append(ring)

    for ri in range(rings):
        r_a = ring_verts[ri]
        r_b = ring_verts[ri + 1]
        for si in range(segs):
            sn = (si + 1) % segs
            bm.faces.new((r_a[si], r_a[sn], r_b[sn], r_b[si]))


def finalize_and_export(
    name: str,
    bm: bmesh.types.BMesh,
    verts_meta: list[tuple[int, float, float, float, float]],
    fbx_name: str,
) -> None:
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bm.verts.ensure_lookup_table()
    bm.verts.index_update()

    # Build lookup by vertex index
    n_verts = len(bm.verts)
    vcol_arr = np.zeros((n_verts, 4), dtype=np.float32)
    vcol_arr[:, 1] = 0.65
    for idx, r, g, b, a in verts_meta:
        if 0 <= idx < n_verts:
            vcol_arr[idx] = (r, g, b, a)

    # Box-projected UV coordinates from world position
    uv_arr = np.zeros((n_verts, 2), dtype=np.float32)
    for i, v in enumerate(bm.verts):
        uv_arr[i, 0] = (v.co.x + v.co.y) * 0.12
        uv_arr[i, 1] = v.co.z * 0.12

    clear_scene()
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    uv_layer = mesh.uv_layers.new(name="UVMap")
    loop_verts = np.empty(len(mesh.loops), dtype=np.int32)
    mesh.loops.foreach_get("vertex_index", loop_verts)
    uv_layer.data.foreach_set("uv", uv_arr[loop_verts].reshape(-1))

    col_attr = mesh.color_attributes.new(name="Col", type="BYTE_COLOR", domain="CORNER")
    col_attr.data.foreach_set("color", np.clip(vcol_arr[loop_verts], 0.0, 1.0).reshape(-1))

    mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    mesh.update()

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)

    mat = bpy.data.materials.new(name=f"M_Slot_{name}")
    obj.data.materials.append(mat)

    # Follow EpicGames/BlenderTools send2ue FBX export convention
    fbx_path = os.path.join(OUT_DIR, fbx_name)
    bpy.ops.export_scene.fbx(
        filepath=fbx_path,
        use_selection=True,
        global_scale=1.0,
        apply_unit_scale=True,
        apply_scale_options="FBX_SCALE_ALL",
        axis_forward="-Y",
        axis_up="Z",
        mesh_smooth_type="FACE",
        use_mesh_modifiers=True,
        add_leaf_bones=False,
        bake_anim=False,
        colors_type="SRGB",
    )
    print(f"[Pass12 FBX] {fbx_path} | verts={len(mesh.vertices):,} | polys={len(mesh.polygons):,}")


def build_conifer_cluster() -> None:
    """5 staggered alpine spruce/pine spires forming a rich seamless cliff forest patch (~18m wide)."""
    rng = random.Random(101)
    bm = bmesh.new()
    meta: list[tuple[int, float, float, float, float]] = []

    trees = [
        (0.0, 0.0, 0.0, 15.5, 4.6, 0.15),
        (-4.5, 2.2, -0.6, 12.8, 4.0, 0.42),
        (4.6, 1.8, -0.5, 13.4, 4.1, 0.68),
        (-2.8, -4.4, -0.8, 11.5, 3.8, 0.85),
        (3.2, -4.0, -0.7, 12.0, 3.9, 0.31),
    ]
    for tx, ty, tz, h, rad, hue in trees:
        # Short visible trunk base anchored deep into cliff
        add_tapered_branch(
            bm,
            Vector((tx, ty, tz - 3.5)),
            Vector((tx, ty, tz + h * 0.78)),
            0.42,
            0.09,
            6,
            3,
            Vector((rng.uniform(-0.2, 0.2), rng.uniform(-0.2, 0.2), 0.0)),
            meta,
        )
        tiers = 5
        for ti in range(tiers):
            u = ti / (tiers - 1)
            z = tz + h * (0.20 + 0.72 * u)
            tier_r = rad * (1.0 - 0.66 * u)
            sub_lobes = 4 if ti < 3 else 2
            for li in range(sub_lobes):
                ang = (2.0 * math.pi * li) / sub_lobes + ti * 0.85 + rng.uniform(-0.25, 0.25)
                off_r = tier_r * (0.36 if sub_lobes > 2 else 0.15)
                c = Vector((tx + math.cos(ang) * off_r, ty + math.sin(ang) * off_r, z + rng.uniform(-0.35, 0.35)))
                rx = tier_r * rng.uniform(0.62, 0.82)
                ry = tier_r * rng.uniform(0.62, 0.82)
                rz = (h / tiers) * rng.uniform(0.85, 1.15)
                add_noisy_canopy_lobe(
                    bm,
                    c,
                    Vector((rx, ry, rz)),
                    subdiv=3,
                    noise_amp=0.34,
                    noise_freq=1.8,
                    seed_offset=Vector((tx + li * 3.1, ty + ti * 2.7, tz)),
                    hue_val=max(0.0, min(1.0, hue + rng.uniform(-0.12, 0.12))),
                    clump_verts_meta=meta,
                )

    finalize_and_export("SM_CliffCanopy_ConiferCluster", bm, meta, "SM_CliffCanopy_ConiferCluster.fbx")


def build_broadleaf_cluster() -> None:
    """Dense multi-crown temperate broadleaf cliff forest cluster (~20m wide)."""
    rng = random.Random(202)
    bm = bmesh.new()
    meta: list[tuple[int, float, float, float, float]] = []

    crowns = [
        (0.0, 0.0, 5.2, 5.6, 5.2, 4.4, 0.25),
        (-5.2, 2.5, 4.0, 4.8, 4.5, 3.8, 0.55),
        (5.0, 2.0, 4.4, 4.9, 4.6, 4.0, 0.78),
        (-3.2, -4.8, 3.6, 4.5, 4.4, 3.6, 0.40),
        (3.8, -4.4, 3.9, 4.6, 4.4, 3.8, 0.90),
        (0.2, 4.8, 4.1, 4.3, 4.1, 3.5, 0.12),
    ]
    for cx, cy, cz, rx, ry, rz, hue in crowns:
        add_tapered_branch(
            bm,
            Vector((cx * 0.75, cy * 0.75, -3.2)),
            Vector((cx, cy, cz - 0.5)),
            0.48,
            0.16,
            6,
            3,
            Vector((rng.uniform(-0.4, 0.4), rng.uniform(-0.4, 0.4), 0.0)),
            meta,
        )
        for sub in range(3):
            ang = sub * 2.09 + rng.uniform(-0.3, 0.3)
            off = Vector((math.cos(ang) * rx * 0.32, math.sin(ang) * ry * 0.32, rng.uniform(-0.4, 0.9)))
            add_noisy_canopy_lobe(
                bm,
                Vector((cx, cy, cz)) + off,
                Vector((rx * 0.68, ry * 0.68, rz * 0.72)),
                subdiv=3,
                noise_amp=0.38,
                noise_freq=1.9,
                seed_offset=Vector((cx + sub * 4.3, cy, cz)),
                hue_val=max(0.0, min(1.0, hue + rng.uniform(-0.1, 0.1))),
                clump_verts_meta=meta,
            )

    finalize_and_export("SM_CliffCanopy_BroadleafCluster", bm, meta, "SM_CliffCanopy_BroadleafCluster.fbx")


def build_alpine_shrub() -> None:
    """Low-hugging cliff scrub & mossy foliage cushion (~14m wide) to blend rock & canopy."""
    rng = random.Random(303)
    bm = bmesh.new()
    meta: list[tuple[int, float, float, float, float]] = []

    mounds = [
        (0.0, 0.0, 1.4, 4.2, 4.0, 2.4, 0.30),
        (-3.6, 1.6, 0.8, 3.3, 3.1, 1.9, 0.62),
        (3.5, 1.4, 0.9, 3.4, 3.2, 2.0, 0.80),
        (-1.8, -3.2, 0.7, 3.1, 3.0, 1.8, 0.45),
        (2.2, -3.0, 0.8, 3.0, 3.1, 1.8, 0.15),
    ]
    for mx, my, mz, rx, ry, rz, hue in mounds:
        add_noisy_canopy_lobe(
            bm,
            Vector((mx, my, mz - 0.6)),
            Vector((rx, ry, rz)),
            subdiv=2,
            noise_amp=0.36,
            noise_freq=2.1,
            seed_offset=Vector((mx * 1.7, my * 2.1, mz)),
            hue_val=hue,
            clump_verts_meta=meta,
        )

    finalize_and_export("SM_CliffCanopy_AlpineShrub", bm, meta, "SM_CliffCanopy_AlpineShrub.fbx")


def build_lakeshore_frame_tree() -> None:
    """Sculptural windswept lakeside tree (~16m tall) for Slide 7 left/right foreground silhouette."""
    rng = random.Random(404)
    bm = bmesh.new()
    meta: list[tuple[int, float, float, float, float]] = []

    # Main sinuous trunk + root flare
    add_tapered_branch(
        bm,
        Vector((0.0, 0.0, -1.8)),
        Vector((0.4, 0.2, 6.4)),
        0.68,
        0.30,
        10,
        6,
        Vector((0.65, -0.35, 0.0)),
        meta,
    )

    limbs = [
        (Vector((0.3, 0.1, 5.2)), Vector((-3.8, 1.8, 10.6)), 0.26, 0.09, Vector((-0.6, 0.4, 0.7))),
        (Vector((0.35, 0.15, 5.6)), Vector((4.2, 1.2, 11.2)), 0.25, 0.08, Vector((0.7, -0.3, 0.6))),
        (Vector((0.25, 0.1, 5.8)), Vector((0.6, -3.6, 12.0)), 0.24, 0.08, Vector((0.2, -0.6, 0.8))),
        (Vector((0.35, 0.2, 6.2)), Vector((-1.4, 4.1, 12.6)), 0.22, 0.07, Vector((-0.3, 0.6, 0.8))),
        (Vector((0.4, 0.2, 6.4)), Vector((0.2, 0.4, 14.2)), 0.22, 0.06, Vector((0.3, 0.2, 0.4))),
    ]
    for p0, p1, r0, r1, bend in limbs:
        add_tapered_branch(bm, p0, p1, r0, r1, 7, 4, bend, meta)
        # Crown canopy cluster around limb tip
        for k in range(5):
            ang = (2.0 * math.pi * k) / 5.0 + rng.uniform(-0.3, 0.3)
            rad = rng.uniform(1.4, 2.8)
            c = p1 + Vector((math.cos(ang) * rad, math.sin(ang) * rad, rng.uniform(-0.8, 1.8)))
            add_noisy_canopy_lobe(
                bm,
                c,
                Vector((rng.uniform(2.1, 3.0), rng.uniform(2.0, 2.9), rng.uniform(1.5, 2.3))),
                subdiv=3,
                noise_amp=0.38,
                noise_freq=2.2,
                seed_offset=Vector((c.x, c.y, k * 2.1)),
                hue_val=rng.uniform(0.15, 0.85),
                clump_verts_meta=meta,
            )

    finalize_and_export("SM_LakeShore_FrameTree", bm, meta, "SM_LakeShore_FrameTree.fbx")


def build_lakeshore_boulder() -> None:
    """Stratified lakeside granite boulder cluster (~7m wide) for Slide 7 shoreline grounding."""
    bm = bmesh.new()
    meta: list[tuple[int, float, float, float, float]] = []

    rocks = [
        (Vector((0.0, 0.0, 0.4)), Vector((3.2, 2.6, 1.8)), Vector((0.0, 0.0, 0.0))),
        (Vector((-2.4, 1.1, 0.0)), Vector((2.1, 1.8, 1.3)), Vector((4.0, 3.0, 1.0))),
        (Vector((2.3, -0.9, -0.1)), Vector((1.9, 1.6, 1.1)), Vector((8.0, 1.0, 5.0))),
    ]
    for center, rad, seed_off in rocks:
        ret = bmesh.ops.create_icosphere(bm, subdivisions=4, radius=1.0)
        for v in ret["verts"]:
            p = v.co.copy()
            strata = math.sin(p.z * 7.5) * 0.06
            n = fbm3(p * 2.0 + seed_off, octaves=3)
            # Flatten bottom, sharpen ridge planes
            z_f = 0.55 if p.z < 0.0 else 1.0
            disp = 1.0 + 0.28 * n + strata
            v.co = Vector((
                center.x + p.x * rad.x * disp,
                center.y + p.y * rad.y * disp,
                center.z + p.z * rad.z * z_f * disp,
            ))
            moss = max(0.0, min(1.0, 0.35 + 0.65 * p.z + 0.25 * n))
            ao = max(0.2, min(1.0, 0.6 + 0.4 * p.z))
            meta.append((v.index, moss, ao, 0.5, 1.0))

    finalize_and_export("SM_LakeShore_Boulder", bm, meta, "SM_LakeShore_Boulder.fbx")


def main() -> None:
    t0 = time.time()
    build_conifer_cluster()
    build_broadleaf_cluster()
    build_alpine_shrub()
    build_lakeshore_frame_tree()
    build_lakeshore_boulder()
    print(f"[Pass12 BlenderTools Assets] Completed all 5 FBX meshes in {time.time() - t0:.2f}s")


if __name__ == "__main__":
    main()
