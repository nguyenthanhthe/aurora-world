"""Headless Blender 5.3 Cycles 6-point directional volumetric cumulus sprite atlas baker.

Generates a 4x4 (16-tile) 1024x1024 volumetric cumulus atlas from physically simulated
Principled Volume clouds lit from 6 orthogonal SUN directions (+X, -X, +Y, -Y, +Z, -Z):
  - cloud_atlas_light_a.webp : RGB = (+X, -X, +Y) un-premultiplied directional light, A = 255
  - cloud_atlas_light_b.webp : RGB = (-Y, +Z, -Z) un-premultiplied directional light, A = 255
  - cloud_atlas_alpha.webp   : R = alpha, G = optical thickness, B = internal detail, A = alpha
"""

import json
import math
import os
import sys
import tempfile
import numpy as np
import bpy
from mathutils import Vector


DIRECTIONS = [
    ("pos_x", Vector((1.0, 0.0, 0.0))),
    ("neg_x", Vector((-1.0, 0.0, 0.0))),
    ("pos_y", Vector((0.0, 1.0, 0.0))),
    ("neg_y", Vector((0.0, -1.0, 0.0))),
    ("pos_z", Vector((0.0, 0.0, 1.0))),
    ("neg_z", Vector((0.0, 0.0, -1.0))),
]

# 16 distinct cumulus morphologies:
# 0..5: tall cauliflower cumulus towers
# 6..11: sheared / wide convective cumulus banks
# 12..15: wispy fringe & mist-veil cumulus puffs
TILE_SPECS = [
    # Towers (0..5)
    {"seed": 11, "lobes": [(0.0, -0.18, 0.0, 0.62), (-0.30, 0.14, 0.06, 0.48), (0.28, 0.18, -0.05, 0.46), (0.02, 0.44, 0.02, 0.42)], "noise": 2.8, "warp": 0.22, "density": 11.5, "vor": 5.2},
    {"seed": 23, "lobes": [(-0.08, -0.22, 0.0, 0.60), (0.26, -0.06, 0.08, 0.48), (-0.20, 0.24, -0.04, 0.46), (0.14, 0.42, 0.04, 0.40)], "noise": 3.0, "warp": 0.24, "density": 12.0, "vor": 5.6},
    {"seed": 37, "lobes": [(0.05, -0.16, 0.0, 0.64), (-0.28, 0.10, -0.06, 0.48), (0.30, 0.06, 0.05, 0.46), (-0.02, 0.40, 0.0, 0.44)], "noise": 2.6, "warp": 0.20, "density": 12.5, "vor": 4.8},
    {"seed": 41, "lobes": [(0.0, -0.20, 0.04, 0.58), (-0.32, 0.0, 0.0, 0.46), (0.24, 0.22, -0.06, 0.48), (-0.06, 0.44, 0.02, 0.40)], "noise": 3.2, "warp": 0.25, "density": 11.0, "vor": 5.8},
    {"seed": 53, "lobes": [(0.04, -0.14, -0.03, 0.62), (-0.24, 0.22, 0.06, 0.48), (0.28, 0.18, 0.02, 0.46), (0.0, 0.45, -0.02, 0.42)], "noise": 2.8, "warp": 0.23, "density": 12.0, "vor": 5.2},
    {"seed": 67, "lobes": [(-0.04, -0.18, 0.02, 0.62), (0.30, 0.04, -0.04, 0.48), (-0.24, 0.24, 0.04, 0.46), (0.08, 0.44, 0.02, 0.42)], "noise": 2.7, "warp": 0.22, "density": 11.5, "vor": 5.4},
    # Sheared banks (6..11)
    {"seed": 79, "lobes": [(-0.34, -0.06, 0.0, 0.52), (0.0, 0.06, 0.05, 0.60), (0.36, -0.04, -0.04, 0.50), (-0.12, 0.26, 0.0, 0.42)], "noise": 2.5, "warp": 0.24, "density": 10.5, "vor": 4.6},
    {"seed": 83, "lobes": [(-0.36, 0.02, 0.04, 0.50), (0.02, -0.06, -0.03, 0.58), (0.34, 0.10, 0.02, 0.50), (0.14, 0.28, 0.04, 0.40)], "noise": 2.9, "warp": 0.25, "density": 10.0, "vor": 5.0},
    {"seed": 97, "lobes": [(-0.32, -0.10, -0.02, 0.52), (0.06, 0.08, 0.04, 0.58), (0.36, 0.04, 0.0, 0.48), (-0.16, 0.24, 0.03, 0.44)], "noise": 2.6, "warp": 0.23, "density": 10.8, "vor": 4.8},
    {"seed": 109, "lobes": [(-0.32, 0.06, 0.02, 0.50), (0.0, -0.04, 0.0, 0.62), (0.32, -0.06, -0.04, 0.50), (0.08, 0.28, 0.03, 0.42)], "noise": 2.8, "warp": 0.24, "density": 10.2, "vor": 5.1},
    {"seed": 127, "lobes": [(-0.36, -0.02, 0.0, 0.48), (-0.04, 0.12, 0.05, 0.56), (0.32, 0.04, -0.02, 0.50), (0.18, -0.12, 0.02, 0.44)], "noise": 3.0, "warp": 0.25, "density": 9.8, "vor": 5.3},
    {"seed": 139, "lobes": [(-0.28, -0.08, 0.03, 0.52), (0.08, 0.14, -0.04, 0.56), (0.36, -0.04, 0.02, 0.48), (-0.10, 0.22, 0.0, 0.44)], "noise": 2.6, "warp": 0.22, "density": 10.5, "vor": 4.7},
    # Wispy fringe puffs (12..15)
    {"seed": 151, "lobes": [(-0.24, -0.04, 0.0, 0.50), (0.16, 0.10, 0.04, 0.52), (-0.04, 0.24, -0.04, 0.42), (0.28, -0.12, 0.0, 0.38)], "noise": 3.6, "warp": 0.30, "density": 5.8, "vor": 6.0},
    {"seed": 163, "lobes": [(0.0, 0.0, 0.0, 0.58), (-0.30, 0.12, 0.04, 0.44), (0.28, 0.14, -0.03, 0.42), (0.04, -0.24, 0.02, 0.40)], "noise": 3.8, "warp": 0.32, "density": 5.2, "vor": 6.2},
    {"seed": 179, "lobes": [(-0.28, 0.06, -0.02, 0.48), (0.08, -0.06, 0.04, 0.52), (0.30, 0.16, 0.0, 0.42), (-0.08, 0.26, -0.02, 0.40)], "noise": 3.4, "warp": 0.31, "density": 5.5, "vor": 5.8},
    {"seed": 193, "lobes": [(0.02, 0.02, 0.0, 0.56), (-0.26, -0.10, 0.03, 0.44), (0.26, -0.04, -0.04, 0.44), (0.0, 0.28, 0.02, 0.40)], "noise": 3.7, "warp": 0.30, "density": 6.0, "vor": 6.1},
]


def setup_cycles_scene(tile_size: int, samples: int) -> bpy.types.Scene:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"

    prefs = bpy.context.preferences
    cycles_prefs = prefs.addons["cycles"].preferences
    device_ready = False
    for backend in ("OPTIX", "CUDA"):
        try:
            cycles_prefs.compute_device_type = backend
            devs = cycles_prefs.get_devices_for_type(backend)
            gpu_devices = [d for d in devs if d.type == backend]
            if gpu_devices:
                for d in devs:
                    d.use = d.type == backend
                scene.cycles.device = "GPU"
                device_ready = True
                print(f"[bake_cloud_atlas] Using Cycles GPU backend: {backend}")
                break
        except Exception:
            continue
    if not device_ready:
        scene.cycles.device = "CPU"
        print("[bake_cloud_atlas] Falling back to Cycles CPU")

    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    try:
        scene.cycles.denoiser = "OPENIMAGEDENOISE"
    except Exception:
        pass
    scene.cycles.volume_step_rate = 0.25
    scene.cycles.volume_max_steps = 256
    scene.cycles.volume_bounces = 3
    scene.cycles.max_bounces = 6
    scene.cycles.transparent_max_bounces = 8

    scene.render.resolution_x = tile_size
    scene.render.resolution_y = tile_size
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = True

    scene.display_settings.display_device = "sRGB"
    scene.view_settings.view_transform = "Raw"
    scene.view_settings.look = "None"
    scene.view_settings.exposure = 0.0

    # Black world background so directional SUN passes remain isolated
    world = bpy.data.worlds.new("CloudBakeWorld")
    scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    bg.inputs["Color"].default_value = (0.0, 0.0, 0.0, 1.0)
    bg.inputs["Strength"].default_value = 0.0
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])

    # Orthographic camera framing [-1.05, +1.05] cleanly around [-0.98, +0.98] volume
    cam_data = bpy.data.cameras.new("CloudCam")
    cam_data.type = "ORTHO"
    cam_data.ortho_scale = 2.10
    cam_data.clip_start = 0.1
    cam_data.clip_end = 20.0
    cam_obj = bpy.data.objects.new("CloudCam", cam_data)
    scene.collection.objects.link(cam_obj)
    cam_obj.location = (0.0, 0.0, 4.0)
    cam_obj.rotation_euler = (0.0, 0.0, 0.0)
    scene.camera = cam_obj

    return scene


def build_cumulus_volume_material(spec: dict) -> bpy.types.Material:
    mat = bpy.data.materials.new(f"CumulusVol_{spec['seed']}")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    vol = nt.nodes.new("ShaderNodeVolumePrincipled")
    vol.inputs["Color"].default_value = (1.0, 1.0, 1.0, 1.0)
    vol.inputs["Anisotropy"].default_value = 0.42
    nt.links.new(vol.outputs["Volume"], out.inputs["Volume"])

    coord = nt.nodes.new("ShaderNodeTexCoord")
    seed_offset = (spec["seed"] * 0.37, spec["seed"] * 0.71, spec["seed"] * 0.53)

    # Offset object coords by seed for 3D noise diversity
    p_seed = nt.nodes.new("ShaderNodeVectorMath")
    p_seed.operation = "ADD"
    p_seed.inputs[1].default_value = seed_offset
    nt.links.new(coord.outputs["Object"], p_seed.inputs[0])

    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = spec["noise"]
    noise.inputs["Detail"].default_value = 8.0
    noise.inputs["Roughness"].default_value = 0.62
    noise.inputs["Distortion"].default_value = 0.25
    nt.links.new(p_seed.outputs["Vector"], noise.inputs["Vector"])

    vor = nt.nodes.new("ShaderNodeTexVoronoi")
    vor.feature = "F1"
    vor.inputs["Scale"].default_value = spec["vor"]
    vor.inputs["Randomness"].default_value = 0.85
    nt.links.new(p_seed.outputs["Vector"], vor.inputs["Vector"])

    # Center noise around 0: (noise.Color - 0.5) * warp
    n_sub = nt.nodes.new("ShaderNodeVectorMath")
    n_sub.operation = "SUBTRACT"
    n_sub.inputs[1].default_value = (0.5, 0.5, 0.5)
    nt.links.new(noise.outputs["Color"], n_sub.inputs[0])

    n_scale = nt.nodes.new("ShaderNodeVectorMath")
    n_scale.operation = "SCALE"
    n_scale.inputs["Scale"].default_value = spec["warp"]
    nt.links.new(n_sub.outputs["Vector"], n_scale.inputs[0])

    # Warped object position
    p_warp = nt.nodes.new("ShaderNodeVectorMath")
    p_warp.operation = "ADD"
    nt.links.new(coord.outputs["Object"], p_warp.inputs[0])
    nt.links.new(n_scale.outputs["Vector"], p_warp.inputs[1])

    # Evaluate multi-lobe spherical SDFs and take union max
    lobe_density_sockets = []
    for cx, cy, cz, radius in spec["lobes"]:
        dist_node = nt.nodes.new("ShaderNodeVectorMath")
        dist_node.operation = "DISTANCE"
        dist_node.inputs[1].default_value = (cx, cy, cz)
        nt.links.new(p_warp.outputs["Vector"], dist_node.inputs[0])

        map_r = nt.nodes.new("ShaderNodeMapRange")
        map_r.clamp = True
        map_r.interpolation_type = "SMOOTHSTEP"
        map_r.inputs["From Min"].default_value = radius * 0.56
        map_r.inputs["From Max"].default_value = radius * 1.02
        map_r.inputs["To Min"].default_value = 1.0
        map_r.inputs["To Max"].default_value = 0.0
        nt.links.new(dist_node.outputs["Value"], map_r.inputs["Value"])
        lobe_density_sockets.append(map_r.outputs["Result"])

    cur_max = lobe_density_sockets[0]
    for nxt in lobe_density_sockets[1:]:
        mx = nt.nodes.new("ShaderNodeMath")
        mx.operation = "MAXIMUM"
        nt.links.new(cur_max, mx.inputs[0])
        nt.links.new(nxt, mx.inputs[1])
        cur_max = mx.outputs["Value"]

    # Cauliflower Voronoi billow erosion at outer edges
    vor_inv = nt.nodes.new("ShaderNodeMapRange")
    vor_inv.clamp = True
    vor_inv.inputs["From Min"].default_value = 0.0
    vor_inv.inputs["From Max"].default_value = 0.72
    vor_inv.inputs["To Min"].default_value = 1.0
    vor_inv.inputs["To Max"].default_value = 0.48
    nt.links.new(vor.outputs["Distance"], vor_inv.inputs["Value"])

    # Hard spherical safety boundary before cube wall (radius 0.98)
    env_dist = nt.nodes.new("ShaderNodeVectorMath")
    env_dist.operation = "LENGTH"
    nt.links.new(coord.outputs["Object"], env_dist.inputs[0])

    env_fade = nt.nodes.new("ShaderNodeMapRange")
    env_fade.clamp = True
    env_fade.interpolation_type = "SMOOTHSTEP"
    env_fade.inputs["From Min"].default_value = 0.72
    env_fade.inputs["From Max"].default_value = 0.98
    env_fade.inputs["To Min"].default_value = 1.0
    env_fade.inputs["To Max"].default_value = 0.0
    nt.links.new(env_dist.outputs["Value"], env_fade.inputs["Value"])

    mul_vor = nt.nodes.new("ShaderNodeMath")
    mul_vor.operation = "MULTIPLY"
    nt.links.new(cur_max, mul_vor.inputs[0])
    nt.links.new(vor_inv.outputs["Result"], mul_vor.inputs[1])

    mul_env = nt.nodes.new("ShaderNodeMath")
    mul_env.operation = "MULTIPLY"
    nt.links.new(mul_vor.outputs["Value"], mul_env.inputs[0])
    nt.links.new(env_fade.outputs["Result"], mul_env.inputs[1])

    mul_dens = nt.nodes.new("ShaderNodeMath")
    mul_dens.operation = "MULTIPLY"
    mul_dens.inputs[1].default_value = spec["density"]
    nt.links.new(mul_env.outputs["Value"], mul_dens.inputs[0])

    nt.links.new(mul_dens.outputs["Value"], vol.inputs["Density"])
    return mat


def dilate_rgb_outward(rgb: np.ndarray, alpha_mask: np.ndarray, radius_px: int = 8) -> np.ndarray:
    """Propagate edge RGB outward by radius_px so bilinear WebP filtering has zero dark fringes."""
    out = rgb.copy()
    valid = alpha_mask > 0.02
    for _ in range(radius_px):
        if np.all(valid):
            break
        acc = np.zeros_like(out)
        cnt = np.zeros(valid.shape, dtype=np.float32)
        for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            shifted_v = np.roll(valid, shift=(dy, dx), axis=(0, 1))
            shifted_rgb = np.roll(out, shift=(dy, dx), axis=(0, 1))
            # Clear wrap-around border
            if dy == 1:
                shifted_v[0, :] = False
            elif dy == -1:
                shifted_v[-1, :] = False
            if dx == 1:
                shifted_v[:, 0] = False
            elif dx == -1:
                shifted_v[:, -1] = False
            mask = (~valid) & shifted_v
            acc[mask] += shifted_rgb[mask]
            cnt[mask] += 1.0
        grow = cnt > 0
        out[grow] = acc[grow] / cnt[grow, None]
        valid = valid | grow
    return out


def save_linear_webp(scene: bpy.types.Scene, out_path: str, arr_bottom_up: np.ndarray, quality: int = 94) -> None:
    h, w, _ = arr_bottom_up.shape
    scene.render.image_settings.file_format = "WEBP"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.image_settings.quality = quality

    img = bpy.data.images.new("BakeOut", width=w, height=h, alpha=True)
    img.colorspace_settings.name = "Non-Color"
    img.pixels.foreach_set(np.clip(arr_bottom_up, 0.0, 1.0).astype(np.float32).ravel())
    img.save_render(out_path, scene=scene)
    bpy.data.images.remove(img)


def save_preview_png(scene: bpy.types.Scene, out_path: str, arr_bottom_up: np.ndarray) -> None:
    h, w, _ = arr_bottom_up.shape
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    img = bpy.data.images.new("PreviewOut", width=w, height=h, alpha=True)
    img.colorspace_settings.name = "Non-Color"
    img.pixels.foreach_set(np.clip(arr_bottom_up, 0.0, 1.0).astype(np.float32).ravel())
    img.save_render(out_path, scene=scene)
    bpy.data.images.remove(img)


def main() -> None:
    argv = sys.argv
    if "--" not in argv:
        raise RuntimeError("Expected -- <config.json>")
    cfg_path = argv[argv.index("--") + 1]
    with open(cfg_path, "r", encoding="utf-8") as f:
        cfg = json.load(f)

    out_dir = cfg["outDir"]
    preview_dir = cfg.get("previewDir")
    tile_size = int(cfg.get("tileSize", 256))
    grid = int(cfg.get("grid", 4))
    samples = int(cfg.get("samples", 24))
    atlas_size = tile_size * grid

    os.makedirs(out_dir, exist_ok=True)
    if preview_dir:
        os.makedirs(preview_dir, exist_ok=True)

    scene = setup_cycles_scene(tile_size, samples)

    # Create domain cube 2.2 x 2.2 x 2.2
    bpy.ops.mesh.primitive_cube_add(size=2.2, location=(0.0, 0.0, 0.0))
    domain = bpy.context.active_object
    domain.name = "CumulusDomain"

    # Single SUN light re-oriented across the 6 orthogonal directions
    sun_data = bpy.data.lights.new("BakeSun", type="SUN")
    sun_data.energy = 5.5
    sun_data.angle = 0.26
    sun_data.color = (1.0, 1.0, 1.0)
    sun_obj = bpy.data.objects.new("BakeSun", sun_data)
    scene.collection.objects.link(sun_obj)

    atlas_light_a = np.zeros((atlas_size, atlas_size, 4), dtype=np.float32)
    atlas_light_b = np.zeros((atlas_size, atlas_size, 4), dtype=np.float32)
    atlas_alpha = np.zeros((atlas_size, atlas_size, 4), dtype=np.float32)
    atlas_light_a[:, :, 3] = 1.0
    atlas_light_b[:, :, 3] = 1.0

    with tempfile.TemporaryDirectory(prefix="cloud_exr_") as tmp_dir:
        for tile_idx, spec in enumerate(TILE_SPECS[: grid * grid]):
            mat = build_cumulus_volume_material(spec)
            domain.data.materials.clear()
            domain.data.materials.append(mat)

            pass_lums = {}
            alpha_max = np.zeros((tile_size, tile_size), dtype=np.float32)

            for dir_name, dir_vec in DIRECTIONS:
                sun_obj.rotation_euler = (-dir_vec).to_track_quat("-Z", "Y").to_euler()
                exr_path = os.path.join(tmp_dir, f"t{tile_idx}_{dir_name}.exr")
                scene.render.image_settings.file_format = "OPEN_EXR"
                scene.render.image_settings.color_mode = "RGBA"
                scene.render.image_settings.color_depth = "32"
                scene.render.filepath = exr_path
                bpy.ops.render.render(write_still=True)

                exr_img = bpy.data.images.load(exr_path)
                buf = np.empty(tile_size * tile_size * 4, dtype=np.float32)
                exr_img.pixels.foreach_get(buf)
                bpy.data.images.remove(exr_img)
                arr = buf.reshape((tile_size, tile_size, 4))

                raw_lum = 0.2126 * arr[:, :, 0] + 0.7152 * arr[:, :, 1] + 0.0722 * arr[:, :, 2]
                pass_alpha = np.clip(arr[:, :, 3], 0.0, 1.0)
                alpha_max = np.maximum(alpha_max, pass_alpha)

                # Un-premultiply directional scatter so semi-transparent fringes stay bright white
                unpremul = np.where(
                    pass_alpha > 0.015,
                    raw_lum / np.maximum(pass_alpha, 0.015),
                    0.0,
                )
                tone_mapped = np.clip(unpremul / (1.0 + unpremul * 0.30), 0.0, 1.0)
                pass_lums[dir_name] = tone_mapped

            bpy.data.materials.remove(mat)

            # Soft-threshold noise dust below 0.008 so tile borders are 100% clean
            alpha_clean = np.where(alpha_max > 0.008, alpha_max, 0.0)
            thickness = np.clip(-np.log(np.clip(1.0 - alpha_clean * 0.98, 0.02, 1.0)) / 3.91, 0.0, 1.0)
            detail = np.clip(
                pass_lums["pos_z"] * 0.55 + pass_lums["pos_y"] * 0.45,
                0.0,
                1.0,
            )

            rgb_a = np.stack(
                [pass_lums["pos_x"], pass_lums["neg_x"], pass_lums["pos_y"]],
                axis=-1,
            )
            rgb_b = np.stack(
                [pass_lums["neg_y"], pass_lums["pos_z"], pass_lums["neg_z"]],
                axis=-1,
            )

            rgb_a = dilate_rgb_outward(rgb_a, alpha_clean, radius_px=8)
            rgb_b = dilate_rgb_outward(rgb_b, alpha_clean, radius_px=8)

            # Bottom-up grid placement matching Three.js spritesheetUV + flipY=true
            col = tile_idx % grid
            gl_row = (grid - 1) - (tile_idx // grid)
            y0, y1 = gl_row * tile_size, (gl_row + 1) * tile_size
            x0, x1 = col * tile_size, (col + 1) * tile_size

            atlas_light_a[y0:y1, x0:x1, :3] = rgb_a
            atlas_light_b[y0:y1, x0:x1, :3] = rgb_b
            atlas_alpha[y0:y1, x0:x1, 0] = alpha_clean
            atlas_alpha[y0:y1, x0:x1, 1] = thickness
            atlas_alpha[y0:y1, x0:x1, 2] = detail
            atlas_alpha[y0:y1, x0:x1, 3] = alpha_clean

            print(
                f"[bake_cloud_atlas] Tile {tile_idx + 1:02d}/16 baked "
                f"(alpha_max={alpha_clean.max():.3f}, thick_max={thickness.max():.3f})"
            )

    light_a_path = os.path.join(out_dir, "cloud_atlas_light_a.webp")
    light_b_path = os.path.join(out_dir, "cloud_atlas_light_b.webp")
    alpha_path = os.path.join(out_dir, "cloud_atlas_alpha.webp")

    save_linear_webp(scene, light_a_path, atlas_light_a, quality=94)
    save_linear_webp(scene, light_b_path, atlas_light_b, quality=94)
    save_linear_webp(scene, alpha_path, atlas_alpha, quality=95)

    if preview_dir:
        # Composite sunlit preview sheet over sky blue (gamma-encoded for PNG inspection)
        sun_lit = (
            atlas_light_a[:, :, 0:1] * 0.25
            + atlas_light_a[:, :, 2:3] * 0.55
            + atlas_light_b[:, :, 1:2] * 0.20
        )
        sky_bg = np.array([0.16, 0.36, 0.68], dtype=np.float32)
        cloud_rgb = np.clip(0.38 + sun_lit * 0.85, 0.0, 1.0)
        a = atlas_alpha[:, :, 3:4]
        comp = np.zeros_like(atlas_alpha)
        comp[:, :, :3] = np.power(np.clip(sky_bg * (1.0 - a) + cloud_rgb * a, 0.0, 1.0), 1.0 / 2.2)
        comp[:, :, 3] = 1.0
        save_preview_png(scene, os.path.join(preview_dir, "cloud_atlas_preview.png"), comp)
        save_preview_png(scene, os.path.join(preview_dir, "cloud_atlas_light_a_preview.png"), atlas_light_a)
        save_preview_png(scene, os.path.join(preview_dir, "cloud_atlas_alpha_preview.png"), atlas_alpha)

    print(f"[bake_cloud_atlas] Wrote {light_a_path}, {light_b_path}, {alpha_path}")


if __name__ == "__main__":
    main()
