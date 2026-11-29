"""Blender 5.3.0 botanical tree builder & Cycles branch-cluster card atlas baker.

Builds compact multi-material WebP GLBs (OPAQUE bark + MASK alpha-cutout branch cards):
  - tree_canopy.glb       : Spreading umbrella oak (H ~12m, W ~16m)
  - tree_pine.glb         : Branched alpine conifer (H ~20m, W ~8m)
  - tree_cliff_canopy.glb : Cantilevered cliff-flank shelf canopy (H ~6.5m, W ~13m)
  - tree_shrub.glb        : Low meadow/trail border shrub (H ~2.1m, W ~2.7m)
"""

import json
import math
import os
import random
import sys
import bpy
import bmesh
import numpy as np
from mathutils import Euler, Matrix, Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

from io_scene_gltf2.blender.com.material_helpers import (
    create_settings_group,
    get_gltf_node_name,
)
from pbr_bake_utils import (
    _bake_material_pbr_and_ao,
    _mix_rgba,
    _render_preview_png,
    reset_scene,
)


# ---------------------------------------------------------------------------
# Alpha Island Cropping & Border Dilation (NumPy)
# ---------------------------------------------------------------------------

def _extract_alpha_islands(alpha_path: str, min_area: int = 900) -> list[tuple[float, float, float, float]]:
    """Find UV bounding boxes (u0, v0, u1, v1) of distinct opaque leaf/sprig islands."""
    img = bpy.data.images.load(alpha_path, check_existing=True)
    w, h = img.size[0], img.size[1]
    px = np.asarray(img.pixels[:], dtype=np.float32).reshape((h, w, 4))
    mask = px[:, :, 0] > 0.35

    # Coarse grid connected components (64x64 cells) for ultra-fast deterministic island extraction
    gw, gh = 64, 64
    cw, ch = max(1, w // gw), max(1, h // gh)
    grid = np.zeros((gh, gw), dtype=bool)
    for gy in range(gh):
        y0, y1 = gy * ch, h if gy == gh - 1 else (gy + 1) * ch
        for gx in range(gw):
            x0, x1 = gx * cw, w if gx == gw - 1 else (gx + 1) * cw
            if np.any(mask[y0:y1, x0:x1]):
                grid[gy, gx] = True

    visited = np.zeros_like(grid)
    islands: list[tuple[float, float, float, float]] = []
    for sy in range(gh):
        for sx in range(gw):
            if not grid[sy, sx] or visited[sy, sx]:
                continue
            stack = [(sy, sx)]
            visited[sy, sx] = True
            min_gx, max_gx, min_gy, max_gy = sx, sx, sy, sy
            while stack:
                cy, cx = stack.pop()
                min_gx = min(min_gx, cx)
                max_gx = max(max_gx, cx)
                min_gy = min(min_gy, cy)
                max_gy = max(max_gy, cy)
                for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                    ny, nx = cy + dy, cx + dx
                    if 0 <= ny < gh and 0 <= nx < gw and grid[ny, nx] and not visited[ny, nx]:
                        visited[ny, nx] = True
                        stack.append((ny, nx))

            px0 = max(0, min_gx * cw - 2)
            px1 = min(w, (max_gx + 1) * cw + 2)
            py0 = max(0, min_gy * ch - 2)
            py1 = min(h, (max_gy + 1) * ch + 2)
            area = int(np.sum(mask[py0:py1, px0:px1]))
            # Skip tiny specks or huge full-sheet white borders (>55% of image)
            if area >= min_area and (px1 - px0) * (py1 - py0) < 0.55 * w * h:
                islands.append((px0 / w, py0 / h, px1 / w, py1 / h))

    bpy.data.images.remove(img)
    if not islands:
        islands.append((0.02, 0.02, 0.98, 0.98))
    return islands


def _dilate_rgba_png(png_path: str, iterations: int = 10, alpha_thresh: float = 0.06) -> None:
    """Bleed RGB pixels outward into transparent regions to eliminate dark mip halos."""
    img = bpy.data.images.load(png_path, check_existing=False)
    w, h = img.size[0], img.size[1]
    arr = np.asarray(img.pixels[:], dtype=np.float32).reshape((h, w, 4)).copy()
    rgb = arr[:, :, :3]
    alpha = arr[:, :, 3]
    valid = alpha > alpha_thresh

    if np.any(valid):
        for _ in range(iterations):
            inv = ~valid
            if not np.any(inv):
                break
            sum_rgb = np.zeros_like(rgb)
            count = np.zeros((h, w, 1), dtype=np.float32)
            for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1), (-1, -1), (-1, 1), (1, -1), (1, 1)):
                shifted_valid = np.roll(np.roll(valid, dy, axis=0), dx, axis=1)
                shifted_rgb = np.roll(np.roll(rgb, dy, axis=0), dx, axis=1)
                if dy > 0:
                    shifted_valid[:dy, :] = False
                elif dy < 0:
                    shifted_valid[dy:, :] = False
                if dx > 0:
                    shifted_valid[:, :dx] = False
                elif dx < 0:
                    shifted_valid[:, dx:] = False
                sv = shifted_valid[:, :, None]
                sum_rgb += np.where(sv, shifted_rgb, 0.0)
                count += sv.astype(np.float32)
            fill = inv & (count[:, :, 0] > 0)
            if not np.any(fill):
                break
            rgb[fill] = sum_rgb[fill] / count[fill]
            valid[fill] = True

    arr[:, :, :3] = rgb
    img.pixels[:] = arr.ravel()
    img.filepath_raw = png_path
    img.file_format = 'PNG'
    img.save()
    bpy.data.images.remove(img)


# ---------------------------------------------------------------------------
# Cycles 2x2 Branch-Cluster Card Atlas Baker (1024x1024 RGBA + Normal + Rough)
# ---------------------------------------------------------------------------

def _add_uv_quad_to_bm(bm, uv_layer, p0, p1, p2, p3, u0=0.0, v0=0.0, u1=1.0, v1=1.0, bend=0.04):
    """Add a slightly cupped 2x1 quad card with UVs."""
    v00 = bm.verts.new(p0)
    v10 = bm.verts.new(p1)
    v11 = bm.verts.new(p2)
    v01 = bm.verts.new(p3)
    pmid_b = (Vector(p0) + Vector(p1)) * 0.5
    pmid_t = (Vector(p2) + Vector(p3)) * 0.5 + Vector((0, 0, bend))
    vmb = bm.verts.new(pmid_b)
    vmt = bm.verts.new(pmid_t)

    f1 = bm.faces.new((v00, vmb, vmt, v01))
    f2 = bm.faces.new((vmb, v10, v11, vmt))
    um = 0.5 * (u0 + u1)
    uvs1 = [(u0, v0), (um, v0), (um, v1), (u0, v1)]
    uvs2 = [(um, v0), (u1, v0), (u1, v1), (um, v1)]
    for loop, uv in zip(f1.loops, uvs1):
        loop[uv_layer].uv = uv
    for loop, uv in zip(f2.loops, uvs2):
        loop[uv_layer].uv = uv


def _add_procedural_leaf_to_bm(bm, uv_layer, origin: Vector, yaw: float, pitch: float, length: float, width: float, is_pine: bool):
    """Deterministic botanical leaf or conifer needle cluster when offline."""
    rot = Euler((pitch, 0.0, yaw), 'XYZ').to_matrix()
    if is_pine:
        # 5 radiating 3D conifer needles per whorl node
        for k in range(5):
            a = yaw + (k - 2) * 0.42
            p = pitch + (abs(k - 2) * 0.14)
            r_mat = Euler((p, 0.0, a), 'XYZ').to_matrix()
            n_len = length * (0.82 + 0.18 * (k % 2))
            n_w = width * 0.22
            pts = [
                origin + r_mat @ Vector((-n_w, 0.0, 0.0)),
                origin + r_mat @ Vector((n_w, 0.0, 0.0)),
                origin + r_mat @ Vector((n_w * 0.15, n_len, n_len * 0.08)),
                origin + r_mat @ Vector((-n_w * 0.15, n_len, n_len * 0.08)),
            ]
            vs = [bm.verts.new(pt) for pt in pts]
            f = bm.faces.new(vs)
            for loop, uv in zip(f.loops, [(0, 0), (1, 0), (1, 1), (0, 1)]):
                loop[uv_layer].uv = uv
    else:
        # 3-segment curved ovate oak leaf
        rows = []
        for s in range(4):
            t = s / 3.0
            w_profile = math.sin(t * math.pi * 0.92 + 0.12) * width * 0.5
            z_arch = math.sin(t * math.pi) * length * 0.08
            y_pos = t * length
            p_l = origin + rot @ Vector((-w_profile, y_pos, z_arch + w_profile * 0.18))
            p_m = origin + rot @ Vector((0.0, y_pos, z_arch))
            p_r = origin + rot @ Vector((w_profile, y_pos, z_arch + w_profile * 0.18))
            rows.append((bm.verts.new(p_l), bm.verts.new(p_m), bm.verts.new(p_r), t))
        for s in range(3):
            l0, m0, r0, t0 = rows[s]
            l1, m1, r1, t1 = rows[s + 1]
            f_l = bm.faces.new((l0, m0, m1, l1))
            f_r = bm.faces.new((m0, r0, r1, m1))
            for loop, uv in zip(f_l.loops, [(0.0, t0), (0.5, t0), (0.5, t1), (0.0, t1)]):
                loop[uv_layer].uv = uv
            for loop, uv in zip(f_r.loops, [(0.5, t0), (1.0, t0), (1.0, t1), (0.5, t1)]):
                loop[uv_layer].uv = uv


def _build_branch_twig_rig(species_kind: str, maps: dict | None, islands: list, seed: int):
    """Build 4 woody branchlets + attached leaves/sprigs in a 2x2 grid for Cycles atlas baking."""
    rng = random.Random(seed)
    is_pine = (species_kind == 'pine')

    # Woody twig mesh
    bm_twig = bmesh.new()
    quadrant_centers = [(-1.0, -1.0), (1.0, -1.0), (-1.0, 1.0), (1.0, 1.0)]
    bm_fol = bmesh.new()
    uv_layer = bm_fol.loops.layers.uv.new('UVMap')

    for qi, (qx, qy) in enumerate(quadrant_centers):
        # Main twig stem running diagonally/upward inside its 2m x 2m quadrant
        base = Vector((qx, qy - 0.82, -0.04))
        tip = Vector((qx + rng.uniform(-0.18, 0.18), qy + 0.68, 0.04))
        segs = 5
        pts = []
        for s in range(segs + 1):
            t = s / segs
            p = base.lerp(tip, t) + Vector((math.sin(t * math.pi + qi) * 0.08, 0.0, math.sin(t * math.pi) * 0.04))
            pts.append(p)

        # Extrude thin dark tapered woody stem
        prev_ring = None
        for s, p in enumerate(pts):
            t = s / segs
            r = 0.010 * (1.0 - 0.72 * t)
            d = (pts[min(s + 1, segs)] - pts[max(s - 1, 0)]).normalized()
            side = d.cross(Vector((0, 0, 1))).normalized()
            up = side.cross(d).normalized()
            ring = [bm_twig.verts.new(p + side * math.cos(k * math.pi / 2) * r + up * math.sin(k * math.pi / 2) * r) for k in range(4)]
            if prev_ring is not None:
                for k in range(4):
                    nk = (k + 1) % 4
                    bm_twig.faces.new((prev_ring[k], prev_ring[nk], ring[nk], ring[k]))
            prev_ring = ring

        # Sub-twigs & attached leaves/sprigs
        nodes_count = 28 if not is_pine else 22
        for ni in range(nodes_count):
            t = 0.10 + 0.86 * (ni / max(1, nodes_count - 1))
            idx = min(segs - 1, int(t * segs))
            local_t = t * segs - idx
            anchor = pts[idx].lerp(pts[idx + 1], local_t)
            side_sign = 1.0 if (ni % 2 == 0) else -1.0
            yaw = side_sign * rng.uniform(0.28, 1.15) + rng.uniform(-0.22, 0.22)
            pitch = rng.uniform(-0.18, 0.22)
            z_off = rng.uniform(-0.02, 0.05)

            if maps is not None:
                u0, v0, u1, v1 = islands[(ni + qi * 3) % len(islands)]
                asp = max(0.35, min(2.2, (u1 - u0) / max(1e-4, v1 - v0)))
                card_h = rng.uniform(0.46, 0.70) if not is_pine else rng.uniform(0.46, 0.72)
                card_w = card_h * asp
                rot = Euler((pitch, rng.uniform(-0.22, 0.22), yaw), 'XYZ').to_matrix()
                org = anchor + Vector((0, 0, z_off))
                p0 = org + rot @ Vector((-card_w * 0.5, 0.0, 0.0))
                p1 = org + rot @ Vector((card_w * 0.5, 0.0, 0.0))
                p2 = org + rot @ Vector((card_w * 0.5, card_h, 0.02))
                p3 = org + rot @ Vector((-card_w * 0.5, card_h, 0.02))
                _add_uv_quad_to_bm(bm_fol, uv_layer, p0, p1, p2, p3, u0, v0, u1, v1, bend=0.035)
            else:
                leaf_l = rng.uniform(0.36, 0.54) if not is_pine else rng.uniform(0.28, 0.44)
                leaf_w = rng.uniform(0.22, 0.34) if not is_pine else 0.16
                _add_procedural_leaf_to_bm(bm_fol, uv_layer, anchor + Vector((0, 0, z_off)), yaw, pitch, leaf_l, leaf_w, is_pine)

    return bm_twig, bm_fol


def bake_branch_atlas(species_kind: str, maps: dict | None, out_dir: str, seed: int) -> dict[str, str]:
    """Cycles-render 1024x1024 RGBA branch-cluster atlas + tangent normal + roughness PNGs."""
    os.makedirs(out_dir, exist_ok=True)
    albedo_path = os.path.join(out_dir, f'{species_kind}_atlas_rgba.png')
    normal_path = os.path.join(out_dir, f'{species_kind}_atlas_norm.png')
    rough_path = os.path.join(out_dir, f'{species_kind}_atlas_rough.png')

    if os.path.exists(albedo_path) and os.path.exists(normal_path) and os.path.exists(rough_path):
        return {'albedo': albedo_path, 'normal': normal_path, 'roughness': rough_path}

    scene = reset_scene(ao_distance=0.6)
    scene.cycles.transparent_max_bounces = 24
    scene.render.film_transparent = True
    scene.view_settings.view_transform = 'Standard'
    scene.view_settings.look = 'None'

    is_pine = (species_kind == 'pine')
    use_ph = bool(maps and maps.get('alpha') and maps.get('diff') and os.path.exists(maps['alpha']) and os.path.exists(maps['diff']))
    islands = _extract_alpha_islands(maps['alpha']) if use_ph else []

    bm_twig, bm_fol = _build_branch_twig_rig(species_kind, maps if use_ph else None, islands, seed)

    # Twig bark material (dark shadowed bark so baked stems blend naturally inside foliage)
    mat_twig = bpy.data.materials.new('RigTwigMat')
    mat_twig.use_nodes = True
    t_nt = mat_twig.node_tree
    t_bsdf = t_nt.nodes.get('Principled BSDF')
    t_bsdf.inputs['Base Color'].default_value = (0.04, 0.028, 0.02, 1.0)
    t_bsdf.inputs['Roughness'].default_value = 0.90

    # Leaf / sprig material
    mat_fol = bpy.data.materials.new('RigFolMat')
    mat_fol.use_nodes = True
    nt = mat_fol.node_tree
    nt.nodes.clear()
    out_n = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    bsdf.inputs['Metallic'].default_value = 0.0
    bsdf.inputs['Specular IOR Level'].default_value = 0.35
    nt.links.new(bsdf.outputs['BSDF'], out_n.inputs['Surface'])

    norm_source_sock = None
    rough_source_sock = None

    if use_ph:
        uv_node = nt.nodes.new('ShaderNodeTexCoord')
        t_diff = nt.nodes.new('ShaderNodeTexImage')
        t_diff.image = bpy.data.images.load(maps['diff'], check_existing=True)
        nt.links.new(uv_node.outputs['UV'], t_diff.inputs['Vector'])

        # Adjust slight alpine olive warmth so leaves harmonize with terrain grass & reference foliage
        hue = nt.nodes.new('ShaderNodeHueSaturation')
        hue.inputs['Saturation'].default_value = 0.96 if is_pine else 0.94
        hue.inputs['Value'].default_value = 0.76 if is_pine else 0.78
        nt.links.new(t_diff.outputs['Color'], hue.inputs['Color'])
        nt.links.new(hue.outputs['Color'], bsdf.inputs['Base Color'])

        t_alpha = nt.nodes.new('ShaderNodeTexImage')
        t_alpha.image = bpy.data.images.load(maps['alpha'], check_existing=True)
        t_alpha.image.colorspace_settings.name = 'Non-Color'
        nt.links.new(uv_node.outputs['UV'], t_alpha.inputs['Vector'])

        gt = nt.nodes.new('ShaderNodeMath')
        gt.operation = 'GREATER_THAN'
        gt.inputs[1].default_value = 0.36
        nt.links.new(t_alpha.outputs['Color'], gt.inputs[0])
        nt.links.new(gt.outputs['Value'], bsdf.inputs['Alpha'])

        if maps.get('rough') and os.path.exists(maps['rough']):
            t_rough = nt.nodes.new('ShaderNodeTexImage')
            t_rough.image = bpy.data.images.load(maps['rough'], check_existing=True)
            t_rough.image.colorspace_settings.name = 'Non-Color'
            nt.links.new(uv_node.outputs['UV'], t_rough.inputs['Vector'])
            nt.links.new(t_rough.outputs['Color'], bsdf.inputs['Roughness'])
            rough_source_sock = t_rough.outputs['Color']
        else:
            bsdf.inputs['Roughness'].default_value = 0.68

        if maps.get('nor_gl') and os.path.exists(maps['nor_gl']):
            t_norm = nt.nodes.new('ShaderNodeTexImage')
            t_norm.image = bpy.data.images.load(maps['nor_gl'], check_existing=True)
            t_norm.image.colorspace_settings.name = 'Non-Color'
            nt.links.new(uv_node.outputs['UV'], t_norm.inputs['Vector'])
            nmap = nt.nodes.new('ShaderNodeNormalMap')
            nmap.inputs['Strength'].default_value = 0.85
            nt.links.new(t_norm.outputs['Color'], nmap.inputs['Color'])
            nt.links.new(nmap.outputs['Normal'], bsdf.inputs['Normal'])
            norm_source_sock = nmap.outputs['Normal']
    else:
        # Procedural leaf vein / conifer needle shading
        uv_node = nt.nodes.new('ShaderNodeTexCoord')
        noise = nt.nodes.new('ShaderNodeTexNoise')
        noise.inputs['Scale'].default_value = 18.0
        noise.inputs['Detail'].default_value = 5.0
        nt.links.new(uv_node.outputs['Object'], noise.inputs['Vector'])
        c_dark = (0.09, 0.16, 0.06, 1.0) if is_pine else (0.14, 0.22, 0.08, 1.0)
        c_bright = (0.18, 0.29, 0.11, 1.0) if is_pine else (0.28, 0.38, 0.14, 1.0)
        col_mix = _mix_rgba(nt, noise.outputs['Fac'], c_dark, c_bright)
        nt.links.new(col_mix, bsdf.inputs['Base Color'])
        bsdf.inputs['Roughness'].default_value = 0.62

    # Create objects
    m_twig = bpy.data.meshes.new('RigTwigs')
    bm_twig.to_mesh(m_twig)
    bm_twig.free()
    m_twig.materials.append(mat_twig)
    o_twig = bpy.data.objects.new('RigTwigs', m_twig)
    scene.collection.objects.link(o_twig)

    bmesh.ops.recalc_face_normals(bm_fol, faces=bm_fol.faces)
    m_fol = bpy.data.meshes.new('RigFoliage')
    bm_fol.to_mesh(m_fol)
    bm_fol.free()
    m_fol.materials.append(mat_fol)
    for p in m_fol.polygons:
        p.use_smooth = True
    o_fol = bpy.data.objects.new('RigFoliage', m_fol)
    scene.collection.objects.link(o_fol)

    # Orthographic overhead camera covering [-2, 2] x [-2, 2]
    cam_data = bpy.data.cameras.new('AtlasCam')
    cam_data.type = 'ORTHO'
    cam_data.ortho_scale = 4.0
    cam_obj = bpy.data.objects.new('AtlasCam', cam_data)
    cam_obj.location = (0.0, 0.0, 5.0)
    cam_obj.rotation_euler = (0.0, 0.0, 0.0)
    scene.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    # Overhead sunlight + soft bounce world
    w_nt = scene.world.node_tree
    w_nt.nodes.clear()
    w_out = w_nt.nodes.new('ShaderNodeOutputWorld')
    bg = w_nt.nodes.new('ShaderNodeBackground')
    bg.inputs['Color'].default_value = (0.58, 0.66, 0.62, 1.0)
    bg.inputs['Strength'].default_value = 0.72
    w_nt.links.new(bg.outputs['Background'], w_out.inputs['Surface'])

    sun_data = bpy.data.lights.new('AtlasSun', type='SUN')
    sun_data.energy = 2.8
    sun_data.angle = math.radians(14.0)
    sun_obj = bpy.data.objects.new('AtlasSun', sun_data)
    sun_obj.rotation_euler = Euler((math.radians(22), math.radians(-16), math.radians(12)), 'XYZ')
    scene.collection.objects.link(sun_obj)

    scene.render.resolution_x = 1024
    scene.render.resolution_y = 1024
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGBA'
    scene.cycles.samples = 16
    scene.cycles.use_denoising = True
    scene.render.filepath = albedo_path
    bpy.ops.render.render(write_still=True)

    # Normal & Roughness emission passes (512x512, fast 4 samples, pixel-aligned)
    scene.render.resolution_x = 512
    scene.render.resolution_y = 512
    scene.cycles.samples = 4
    scene.cycles.use_denoising = False

    def _render_channel_override(out_file: str, mode: str) -> None:
        # Override RigFolMat & RigTwigMat output temporarily
        saved_links = []
        for mat_cur, is_fol in ((mat_fol, True), (mat_twig, False)):
            c_nt = mat_cur.node_tree
            c_out = next(n for n in c_nt.nodes if n.type == 'OUTPUT_MATERIAL')
            orig_from = c_out.inputs['Surface'].links[0].from_socket if c_out.inputs['Surface'].is_linked else None
            saved_links.append((c_nt, c_out, orig_from))

            em = c_nt.nodes.new('ShaderNodeEmission')
            if mode == 'normal':
                geom = c_nt.nodes.new('ShaderNodeNewGeometry')
                src_vec = norm_source_sock if (is_fol and norm_source_sock is not None) else geom.outputs['Normal']
                v_mul = c_nt.nodes.new('ShaderNodeVectorMath')
                v_mul.operation = 'MULTIPLY_ADD'
                v_mul.inputs[1].default_value = (0.5, 0.5, 0.5)
                v_mul.inputs[2].default_value = (0.5, 0.5, 0.5)
                c_nt.links.new(src_vec, v_mul.inputs[0])
                c_nt.links.new(v_mul.outputs['Vector'], em.inputs['Color'])
            else:
                if is_fol and rough_source_sock is not None:
                    c_nt.links.new(rough_source_sock, em.inputs['Color'])
                else:
                    rval = 0.65 if is_fol else 0.88
                    em.inputs['Color'].default_value = (rval, rval, rval, 1.0)

            if is_fol and use_ph:
                # Re-use existing GREATER_THAN alpha cutout node
                gt_node = next((n for n in c_nt.nodes if n.type == 'MATH' and n.operation == 'GREATER_THAN'), None)
                if gt_node is not None:
                    transp = c_nt.nodes.new('ShaderNodeBsdfTransparent')
                    mix_sh = c_nt.nodes.new('ShaderNodeMixShader')
                    c_nt.links.new(gt_node.outputs['Value'], mix_sh.inputs['Fac'])
                    c_nt.links.new(transp.outputs['BSDF'], mix_sh.inputs[1])
                    c_nt.links.new(em.outputs['Emission'], mix_sh.inputs[2])
                    c_nt.links.new(mix_sh.outputs['Shader'], c_out.inputs['Surface'])
                    continue
            c_nt.links.new(em.outputs['Emission'], c_out.inputs['Surface'])

        scene.render.filepath = out_file
        bpy.ops.render.render(write_still=True)

        for c_nt, c_out, orig_from in saved_links:
            if orig_from is not None:
                c_nt.links.new(orig_from, c_out.inputs['Surface'])

    _render_channel_override(normal_path, 'normal')
    _render_channel_override(rough_path, 'roughness')

    # Dilate RGB margins to prevent dark mip halos
    _dilate_rgba_png(albedo_path, iterations=12)
    _dilate_rgba_png(normal_path, iterations=8)
    _dilate_rgba_png(rough_path, iterations=8)

    return {'albedo': albedo_path, 'normal': normal_path, 'roughness': rough_path}


# ---------------------------------------------------------------------------
# Materials (OPAQUE Bark & MASK Alpha-Cutout Foliage)
# ---------------------------------------------------------------------------

def _create_bark_material(name: str, bark_maps: dict | None, is_pine: bool) -> bpy.types.Material:
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out_n = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    bsdf.inputs['Metallic'].default_value = 0.0
    bsdf.inputs['Specular IOR Level'].default_value = 0.30
    nt.links.new(bsdf.outputs['BSDF'], out_n.inputs['Surface'])

    if bark_maps and bark_maps.get('diff') and os.path.exists(bark_maps['diff']):
        uv_n = nt.nodes.new('ShaderNodeTexCoord')
        t_diff = nt.nodes.new('ShaderNodeTexImage')
        img_d = bpy.data.images.load(bark_maps['diff'], check_existing=True)
        if max(img_d.size[0], img_d.size[1]) > 512:
            img_d.scale(512, 512)
        img_d.pack()
        t_diff.image = img_d
        nt.links.new(uv_n.outputs['UV'], t_diff.inputs['Vector'])

        # Deepen oak/pine bark slightly to match silhouetted dark trunks in 05.jpg, 07.jpg, 10.jpg
        hue = nt.nodes.new('ShaderNodeHueSaturation')
        hue.inputs['Value'].default_value = 0.68 if not is_pine else 0.78
        nt.links.new(t_diff.outputs['Color'], hue.inputs['Color'])
        nt.links.new(hue.outputs['Color'], bsdf.inputs['Base Color'])

        if bark_maps.get('nor_gl') and os.path.exists(bark_maps['nor_gl']):
            t_norm = nt.nodes.new('ShaderNodeTexImage')
            img_n = bpy.data.images.load(bark_maps['nor_gl'], check_existing=True)
            img_n.colorspace_settings.name = 'Non-Color'
            if max(img_n.size[0], img_n.size[1]) > 512:
                img_n.scale(512, 512)
            img_n.pack()
            t_norm.image = img_n
            nt.links.new(uv_n.outputs['UV'], t_norm.inputs['Vector'])
            nmap = nt.nodes.new('ShaderNodeNormalMap')
            nt.links.new(t_norm.outputs['Color'], nmap.inputs['Color'])
            nt.links.new(nmap.outputs['Normal'], bsdf.inputs['Normal'])

        if bark_maps.get('arm') and os.path.exists(bark_maps['arm']):
            t_arm = nt.nodes.new('ShaderNodeTexImage')
            img_a = bpy.data.images.load(bark_maps['arm'], check_existing=True)
            img_a.colorspace_settings.name = 'Non-Color'
            if max(img_a.size[0], img_a.size[1]) > 512:
                img_a.scale(512, 512)
            img_a.pack()
            t_arm.image = img_a
            nt.links.new(uv_n.outputs['UV'], t_arm.inputs['Vector'])
            sep = nt.nodes.new('ShaderNodeSeparateColor')
            nt.links.new(t_arm.outputs['Color'], sep.inputs['Color'])
            nt.links.new(sep.outputs['Green'], bsdf.inputs['Roughness'])
            gltf_group = create_settings_group(get_gltf_node_name())
            gltf_node = nt.nodes.new('ShaderNodeGroup')
            gltf_node.node_tree = gltf_group
            nt.links.new(sep.outputs['Red'], gltf_node.inputs['Occlusion'])
        else:
            bsdf.inputs['Roughness'].default_value = 0.88
    else:
        # Procedural fissured bark (baked to 512x512 in finalize)
        coord = nt.nodes.new('ShaderNodeTexCoord')
        mapping = nt.nodes.new('ShaderNodeMapping')
        mapping.inputs['Scale'].default_value = (4.0, 4.0, 0.8)
        nt.links.new(coord.outputs['Object'], mapping.inputs['Vector'])
        noise = nt.nodes.new('ShaderNodeTexNoise')
        noise.inputs['Scale'].default_value = 6.5
        noise.inputs['Detail'].default_value = 8.0
        noise.inputs['Roughness'].default_value = 0.72
        nt.links.new(mapping.outputs['Vector'], noise.inputs['Vector'])
        c0 = (0.08, 0.06, 0.045, 1.0) if not is_pine else (0.12, 0.08, 0.06, 1.0)
        c1 = (0.18, 0.14, 0.10, 1.0) if not is_pine else (0.24, 0.16, 0.11, 1.0)
        nt.links.new(_mix_rgba(nt, noise.outputs['Fac'], c0, c1), bsdf.inputs['Base Color'])
        bsdf.inputs['Roughness'].default_value = 0.88
        bump = nt.nodes.new('ShaderNodeBump')
        bump.inputs['Strength'].default_value = 0.35
        nt.links.new(noise.outputs['Fac'], bump.inputs['Height'])
        nt.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])

    return mat


def _create_foliage_mask_material(name: str, atlas_paths: dict[str, str], alpha_cutoff: float = 0.45) -> bpy.types.Material:
    """Create Blender 5.3 glTF MASK foliage material (GREATER_THAN -> PrincipledBSDF.Alpha)."""
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    mat.alpha_threshold = alpha_cutoff
    nt = mat.node_tree
    nt.nodes.clear()

    out_n = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    bsdf.inputs['Metallic'].default_value = 0.0
    bsdf.inputs['Specular IOR Level'].default_value = 0.32
    nt.links.new(bsdf.outputs['BSDF'], out_n.inputs['Surface'])

    uv_n = nt.nodes.new('ShaderNodeTexCoord')

    img_diff = bpy.data.images.load(atlas_paths['albedo'], check_existing=True)
    img_diff.pack()
    t_diff = nt.nodes.new('ShaderNodeTexImage')
    t_diff.image = img_diff
    nt.links.new(uv_n.outputs['UV'], t_diff.inputs['Vector'])
    nt.links.new(t_diff.outputs['Color'], bsdf.inputs['Base Color'])

    # CRITICAL Blender 5.3 glTF MASK Rule: Alpha -> Math(GREATER_THAN, 0.45) -> PrincipledBSDF.Alpha
    gt = nt.nodes.new('ShaderNodeMath')
    gt.operation = 'GREATER_THAN'
    gt.inputs[1].default_value = alpha_cutoff
    nt.links.new(t_diff.outputs['Alpha'], gt.inputs[0])
    nt.links.new(gt.outputs['Value'], bsdf.inputs['Alpha'])

    img_norm = bpy.data.images.load(atlas_paths['normal'], check_existing=True)
    img_norm.colorspace_settings.name = 'Non-Color'
    img_norm.pack()
    t_norm = nt.nodes.new('ShaderNodeTexImage')
    t_norm.image = img_norm
    nt.links.new(uv_n.outputs['UV'], t_norm.inputs['Vector'])
    nmap = nt.nodes.new('ShaderNodeNormalMap')
    nmap.inputs['Strength'].default_value = 0.8
    nt.links.new(t_norm.outputs['Color'], nmap.inputs['Color'])
    nt.links.new(nmap.outputs['Normal'], bsdf.inputs['Normal'])

    img_rough = bpy.data.images.load(atlas_paths['roughness'], check_existing=True)
    img_rough.colorspace_settings.name = 'Non-Color'
    img_rough.pack()
    t_rough = nt.nodes.new('ShaderNodeTexImage')
    t_rough.image = img_rough
    nt.links.new(uv_n.outputs['UV'], t_rough.inputs['Vector'])
    nt.links.new(t_rough.outputs['Color'], bsdf.inputs['Roughness'])

    return mat


# ---------------------------------------------------------------------------
# Botanical BMesh Tree Generators (Blender Z-up)
# ---------------------------------------------------------------------------

def _add_tapered_branch_tube(bm: bmesh.types.BMesh, uv_layer, points: list[Vector], radii: list[float], segs: int = 6, v_scale: float = 0.45):
    """Build a continuous UV-mapped curved branch/trunk tube along `points`."""
    rings = []
    cum_len = 0.0
    n = len(points)
    for i in range(n):
        if i > 0:
            cum_len += (points[i] - points[i - 1]).length
        tangent = (points[min(i + 1, n - 1)] - points[max(i - 1, 0)]).normalized()
        ref = Vector((1, 0, 0)) if abs(tangent.x) < 0.85 else Vector((0, 1, 0))
        u_ax = tangent.cross(ref).normalized()
        v_ax = tangent.cross(u_ax).normalized()
        r = radii[i]
        ring = []
        for s in range(segs):
            a = (s / segs) * math.pi * 2.0
            offset = (u_ax * math.cos(a) + v_ax * math.sin(a)) * r
            ring.append((bm.verts.new(points[i] + offset), s / segs, cum_len * v_scale))
        rings.append(ring)

    for i in range(n - 1):
        r0 = rings[i]
        r1 = rings[i + 1]
        for s in range(segs):
            ns = (s + 1) % segs
            v00, u00, tv0 = r0[s]
            v10, u10, _ = r0[ns]
            v11, u11, tv1 = r1[ns]
            v01, u01, _ = r1[s]
            f = bm.faces.new((v00, v10, v11, v01))
            uv_coords = [(s / segs, tv0), ((s + 1) / segs, tv0), ((s + 1) / segs, tv1), (s / segs, tv1)]
            for loop, uv in zip(f.loops, uv_coords):
                loop[uv_layer].uv = uv

    # Cap start and end rings cleanly so no hollow bark openings are visible
    for end_ring, rev in ((rings[0], True), (rings[-1], False)):
        verts = [item[0] for item in (reversed(end_ring) if rev else end_ring)]
        f_cap = bm.faces.new(verts)
        for loop in f_cap.loops:
            loop[uv_layer].uv = (0.5, 0.5)


def _add_branch_card(bm: bmesh.types.BMesh, uv_layer, col_layer, center: Vector, yaw: float, pitch: float, roll: float, width: float, length: float, tile_idx: int, shade: float, v_pad: float = 0.028):
    """Add a 2x1 transversely cupped botanical branch card (4 tris) mapped to 1 of the 4 atlas tiles."""
    tx = tile_idx % 2
    ty = tile_idx // 2
    u0 = tx * 0.5 + 0.018
    u1 = (tx + 1) * 0.5 - 0.018
    v0 = ty * 0.5 + v_pad
    v1 = (ty + 1) * 0.5 - 0.018

    rot = Euler((pitch, roll, yaw), 'XYZ').to_matrix()
    grid = []
    for iy in range(2):
        ty_f = float(iy)
        y_loc = (ty_f - 0.25) * length
        droop = -0.14 * length * (ty_f * ty_f)
        row = []
        for ix in range(3):
            tx_f = ix / 2.0
            x_loc = (tx_f - 0.5) * width
            cup = 0.08 * width * ((tx_f - 0.5) * 2.0) ** 2
            p = center + rot @ Vector((x_loc, y_loc, droop + cup))
            v = bm.verts.new(p)
            row.append((v, u0 + tx_f * (u1 - u0), v0 + ty_f * (v1 - v0)))
        grid.append(row)

    for ix in range(2):
        v00, ua0, va0 = grid[0][ix]
        v10, ua1, va1 = grid[0][ix + 1]
        v11, ua2, va2 = grid[1][ix + 1]
        v01, ua3, va3 = grid[1][ix]
        f = bm.faces.new((v00, v10, v11, v01))
        for loop, uv in zip(f.loops, [(ua0, va0), (ua1, va1), (ua2, va2), (ua3, va3)]):
            loop[uv_layer].uv = uv
            loop[col_layer] = (shade, shade, shade, 1.0)


def _build_tree_canopy(seed: int) -> tuple[bmesh.types.BMesh, bmesh.types.BMesh]:
    """Spreading umbrella oak: H ~12m, W ~16m, open gnarled forked boughs & dense flat-topped pads."""
    rng = random.Random(seed)
    bm_bark = bmesh.new()
    uv_bark = bm_bark.loops.layers.uv.new('UVMap')

    # Main trunk from Y=-0.55m root flare to Y=3.8m fork
    trunk_pts = [
        Vector((0.0, 0.0, -0.55)),
        Vector((0.05, -0.04, 0.45)),
        Vector((0.18, 0.08, 2.0)),
        Vector((0.12, 0.14, 3.8)),
    ]
    _add_tapered_branch_tube(bm_bark, uv_bark, trunk_pts, [0.85, 0.56, 0.44, 0.36], segs=6)

    # 3 root buttresses
    for k in range(3):
        a = k * (math.pi * 2.0 / 3.0) + 0.4
        r_pts = [
            Vector((math.cos(a) * 0.25, math.sin(a) * 0.25, 0.85)),
            Vector((math.cos(a) * 0.72, math.sin(a) * 0.72, 0.05)),
            Vector((math.cos(a) * 1.15, math.sin(a) * 1.15, -0.55)),
        ]
        _add_tapered_branch_tube(bm_bark, uv_bark, r_pts, [0.28, 0.22, 0.11], segs=4)

    # 5 primary spreading boughs + 10 secondary limbs
    bm_fol = bmesh.new()
    uv_fol = bm_fol.loops.layers.uv.new('UVMap')
    col_fol = bm_fol.loops.layers.color.new('Color')

    crown_centers = []
    bough_count = 5
    for bi in range(bough_count):
        a = (bi / bough_count) * math.pi * 2.0 + rng.uniform(-0.18, 0.18)
        reach = rng.uniform(4.2, 5.6)
        top_z = rng.uniform(7.6, 8.8)
        mid = Vector((math.cos(a) * reach * 0.46, math.sin(a) * reach * 0.46, 5.8 + rng.uniform(-0.3, 0.4)))
        end = Vector((math.cos(a) * reach, math.sin(a) * reach, top_z))
        _add_tapered_branch_tube(bm_bark, uv_bark, [trunk_pts[-1], mid, end], [0.27, 0.20, 0.12], segs=4)
        crown_centers.append((end, 0.9))

        for sub in (-1, 1):
            sa = a + sub * rng.uniform(0.38, 0.62)
            s_reach = reach + rng.uniform(1.6, 2.6)
            s_z = top_z + rng.uniform(1.1, 2.2)
            s_end = Vector((math.cos(sa) * s_reach, math.sin(sa) * s_reach, s_z))
            _add_tapered_branch_tube(bm_bark, uv_bark, [end, s_end], [0.11, 0.045], segs=3)
            crown_centers.append((s_end, 1.05))

    # Central upper crown leader
    l_end = Vector((0.1, 0.0, 10.6))
    _add_tapered_branch_tube(bm_bark, uv_bark, [trunk_pts[-1], Vector((0.2, -0.1, 7.2)), l_end], [0.22, 0.14, 0.06], segs=4)
    crown_centers.append((l_end, 1.2))

    # Lush broad flat-topped umbrella foliage pads (~124 cards -> ~496 fol tris + 304 bark = ~800 tris)
    card_idx = 0
    for center, weight in crown_centers:
        per_tip = int(round(7.6 * weight))
        for ci in range(per_tip):
            ca = rng.uniform(0.0, math.pi * 2.0)
            cr = rng.uniform(0.25, 2.8)
            cz = rng.uniform(-0.5, 0.9)
            pos = center + Vector((math.cos(ca) * cr, math.sin(ca) * cr, cz))
            yaw = rng.uniform(0.0, math.pi * 2.0)
            pitch = rng.uniform(-0.18, 0.25) if ci % 4 != 0 else rng.uniform(0.35, 0.62)
            roll = rng.uniform(-0.24, 0.24)
            w = rng.uniform(3.8, 5.3)
            l = rng.uniform(3.5, 4.8)
            shade = 0.62 + 0.38 * max(0.0, min(1.0, (pos.z - 7.5) / 4.2))
            _add_branch_card(bm_fol, uv_fol, col_fol, pos, yaw, pitch, roll, w, l, card_idx % 4, shade)
            card_idx += 1

    return bm_bark, bm_fol


def _build_tree_pine(seed: int) -> tuple[bmesh.types.BMesh, bmesh.types.BMesh]:
    """Branched alpine conifer: H ~20m, W ~8m, tapered trunk + tiered drooping needle cards."""
    rng = random.Random(seed)
    bm_bark = bmesh.new()
    uv_bark = bm_bark.loops.layers.uv.new('UVMap')

    # Main tapered trunk from -0.55m to 19.2m
    trunk_pts = [
        Vector((0.0, 0.0, -0.55)),
        Vector((0.04, -0.03, 3.2)),
        Vector((-0.05, 0.04, 8.5)),
        Vector((0.03, 0.02, 14.0)),
        Vector((0.0, 0.0, 19.2)),
    ]
    _add_tapered_branch_tube(bm_bark, uv_bark, trunk_pts, [0.56, 0.38, 0.27, 0.16, 0.05], segs=5)

    bm_fol = bmesh.new()
    uv_fol = bm_fol.loops.layers.uv.new('UVMap')
    col_fol = bm_fol.loops.layers.color.new('Color')

    whorls = 11
    card_idx = 0
    for wi in range(whorls):
        t = wi / (whorls - 1)
        wz = 3.4 + t * 15.2
        max_r = (1.0 - t * 0.82) * 3.8 + 0.72
        limbs = 6 if wi < 7 else 5
        for li in range(limbs):
            a = (li / limbs) * math.pi * 2.0 + wi * 0.72 + rng.uniform(-0.18, 0.18)
            r = max_r * rng.uniform(0.84, 1.08)
            droop = -0.30 * (1.0 - t * 0.65) * r
            start = Vector((0.0, 0.0, wz))
            end = Vector((math.cos(a) * r, math.sin(a) * r, wz + droop))
            if wi < 8 and li % 4 == 0:
                _add_tapered_branch_tube(bm_bark, uv_bark, [start, start.lerp(end, 0.36)], [0.055 * (1.0 - t * 0.5), 0.018], segs=4)

            # Drooping horizontal branch card + angled cross-card for volumetric silhouette
            card_pos = start.lerp(end, 0.42)
            yaw = a - math.pi * 0.5
            pitch = -0.34 * (1.0 - t * 0.55) + rng.uniform(-0.1, 0.1)
            card_w = r * rng.uniform(1.05, 1.35)
            card_l = r * rng.uniform(1.12, 1.38)
            shade = 0.62 + 0.38 * t
            _add_branch_card(bm_fol, uv_fol, col_fol, card_pos, yaw, pitch, rng.uniform(-0.2, 0.2), card_w, card_l, card_idx % 4, shade, v_pad=0.034)
            if wi < 8 and li % 2 == 0:
                _add_branch_card(bm_fol, uv_fol, col_fol, card_pos + Vector((0, 0, 0.2)), yaw, pitch - 0.18, 0.78, card_w * 0.88, card_l * 0.92, (card_idx + 1) % 4, shade * 0.92, v_pad=0.034)
            card_idx += 1

    # Spire crown cap cards
    for si in range(5):
        a = si * (math.pi * 2.0 / 5.0)
        _add_branch_card(bm_fol, uv_fol, col_fol, Vector((0, 0, 18.6 - (si % 2) * 0.8)), a, -0.52, 0.65, 1.55, 2.5, si % 4, 1.0, v_pad=0.034)

    return bm_bark, bm_fol


def _build_tree_cliff_canopy(seed: int) -> tuple[bmesh.types.BMesh, bmesh.types.BMesh]:
    """Cantilevered cliff-flank shelf canopy: rear-anchored (+Y_blender = -Z_gltf), spreading -Y_blender (+Z_gltf)."""
    rng = random.Random(seed)
    bm_bark = bmesh.new()
    uv_bark = bm_bark.loops.layers.uv.new('UVMap')

    # Rear-anchored trunk curving out from cliff rock (+Y -> -Y) with grounded minY in [-1.0, -0.3]
    trunk_pts = [
        Vector((0.0, 2.1, -0.55)),
        Vector((0.1, 1.0, 0.1)),
        Vector((-0.05, -0.1, 1.4)),
        Vector((0.0, -1.5, 2.7)),
    ]
    _add_tapered_branch_tube(bm_bark, uv_bark, trunk_pts, [0.46, 0.38, 0.29, 0.18], segs=5)

    bm_fol = bmesh.new()
    uv_fol = bm_fol.loops.layers.uv.new('UVMap')
    col_fol = bm_fol.loops.layers.color.new('Color')

    bough_targets = [
        Vector((-3.8, -1.2, 3.8)),
        Vector((3.8, -1.0, 3.9)),
        Vector((-2.2, -4.4, 4.4)),
        Vector((2.4, -4.2, 4.3)),
        Vector((0.0, -2.2, 5.2)),
    ]
    card_idx = 0
    for bt in bough_targets:
        _add_tapered_branch_tube(bm_bark, uv_bark, [trunk_pts[2], (trunk_pts[2] + bt) * 0.5, bt], [0.16, 0.10, 0.04], segs=4)
        for ci in range(19):
            ca = rng.uniform(0.0, math.pi * 2.0)
            cr = rng.uniform(0.2, 2.8)
            pos = bt + Vector((math.cos(ca) * cr, math.sin(ca) * cr, rng.uniform(-0.35, 0.72)))
            yaw = rng.uniform(0.0, math.pi * 2.0)
            pitch = rng.uniform(-0.18, 0.24) if ci % 4 != 0 else rng.uniform(0.35, 0.62)
            shade = 0.62 + 0.38 * max(0.0, min(1.0, (pos.z - 2.6) / 3.4))
            _add_branch_card(bm_fol, uv_fol, col_fol, pos, yaw, pitch, rng.uniform(-0.20, 0.20), rng.uniform(3.6, 5.0), rng.uniform(3.3, 4.6), card_idx % 4, shade)
            card_idx += 1

    return bm_bark, bm_fol


def _build_tree_shrub(seed: int) -> tuple[bmesh.types.BMesh, bmesh.types.BMesh]:
    """Compact meadow/trail border shrub (~2.1m H x 2.7m W, <= 400 tris, 1 draw call)."""
    rng = random.Random(seed)
    bm_bark = bmesh.new()
    bm_fol = bmesh.new()
    uv_fol = bm_fol.loops.layers.uv.new('UVMap')
    col_fol = bm_fol.loops.layers.color.new('Color')

    for i in range(36):
        a = (i / 36.0) * math.pi * 2.0 + rng.uniform(-0.2, 0.2)
        r = rng.uniform(0.15, 0.78)
        z = 0.30 + rng.uniform(0.0, 1.15)
        pos = Vector((math.cos(a) * r, math.sin(a) * r, z))
        yaw = a - math.pi * 0.5
        pitch = rng.uniform(-0.35, 0.45)
        roll = rng.uniform(-0.55, 0.55)
        shade = 0.64 + 0.36 * (z / 1.45)
        _add_branch_card(bm_fol, uv_fol, col_fol, pos, yaw, pitch, roll, rng.uniform(0.95, 1.45), rng.uniform(0.95, 1.45), i % 4, shade)

    return bm_bark, bm_fol


# ---------------------------------------------------------------------------
# Export & Preview
# ---------------------------------------------------------------------------

def _export_tree_species(spec: dict, atlas_paths: dict[str, str], bark_maps: dict | None, out_glb: str, preview_png: str | None) -> None:
    key = spec['key']
    seed = int(spec.get('seed', 101))
    is_pine = (spec['kind'] == 'pine')

    scene = reset_scene(ao_distance=2.5)
    scene.cycles.transparent_max_bounces = 24

    if key == 'tree_canopy':
        bm_bark, bm_fol = _build_tree_canopy(seed)
    elif key == 'tree_pine':
        bm_bark, bm_fol = _build_tree_pine(seed)
    elif key == 'tree_cliff_canopy':
        bm_bark, bm_fol = _build_tree_cliff_canopy(seed)
    elif key == 'tree_shrub':
        bm_bark, bm_fol = _build_tree_shrub(seed)
    else:
        raise ValueError(f'Unknown tree species key: {key}')

    objs = []
    if len(bm_bark.verts) > 0 and len(bm_bark.faces) > 0:
        bmesh.ops.recalc_face_normals(bm_bark, faces=bm_bark.faces)
        m_bark = bpy.data.meshes.new(f'{key}_Bark')
        bm_bark.to_mesh(m_bark)
        bm_bark.free()
        for p in m_bark.polygons:
            p.use_smooth = True
        mat_bark = _create_bark_material(f'Tree_{key}_Bark', bark_maps, is_pine)
        m_bark.materials.append(mat_bark)
        o_bark = bpy.data.objects.new(f'{key}_Bark', m_bark)
        scene.collection.objects.link(o_bark)
        if not (bark_maps and bark_maps.get('diff') and os.path.exists(bark_maps['diff'])):
            _bake_material_pbr_and_ao(o_bark, mat_bark, 512)
        objs.append(o_bark)
    else:
        bm_bark.free()

    bmesh.ops.recalc_face_normals(bm_fol, faces=bm_fol.faces)
    m_fol = bpy.data.meshes.new(f'{key}_Foliage')
    bm_fol.to_mesh(m_fol)
    bm_fol.free()
    for p in m_fol.polygons:
        p.use_smooth = True
    mat_fol = _create_foliage_mask_material(f'Tree_{key}_Foliage', atlas_paths, alpha_cutoff=0.45)
    m_fol.materials.append(mat_fol)
    o_fol = bpy.data.objects.new(f'{key}_Foliage', m_fol)
    scene.collection.objects.link(o_fol)
    objs.append(o_fol)

    os.makedirs(os.path.dirname(out_glb), exist_ok=True)
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)

    bpy.ops.export_scene.gltf(
        filepath=out_glb,
        use_selection=True,
        export_format='GLB',
        export_image_format='WEBP',
        export_image_quality=85,
        export_yup=True,
        export_apply=True,
        export_normals=True,
        export_texcoords=True,
        export_vertex_color='ACTIVE',
        export_materials='EXPORT',
        export_draco_mesh_compression_enable=False,
        export_meshopt_compression_enable=False,
    )

    if preview_png:
        _render_preview_png(objs, preview_png)


def main():
    cfg_path = sys.argv[sys.argv.index('--') + 1]
    with open(cfg_path, 'r', encoding='utf-8') as f:
        cfg = json.load(f)

    models_dir = cfg['modelsDir']
    preview_dir = cfg.get('previewDir')
    atlas_dir = cfg['atlasDir']

    # Bake each distinct foliage atlas (broadleaf vs pine) at most once per run
    atlases = {}
    for spec in cfg['trees']:
        kind = spec['kind']
        if kind not in atlases:
            atlases[kind] = bake_branch_atlas(kind, spec.get('foliageMaps'), atlas_dir, seed=707 if kind == 'pine' else 505)

    for spec in cfg['trees']:
        key = spec['key']
        out_glb = os.path.join(models_dir, f'{key}.glb')
        preview_png = os.path.join(preview_dir, f'{key}.png') if preview_dir else None
        _export_tree_species(spec, atlases[spec['kind']], spec.get('barkMaps'), out_glb, preview_png)
        print(f'[build_trees.py] Exported {out_glb}')


if __name__ == '__main__':
    main()
