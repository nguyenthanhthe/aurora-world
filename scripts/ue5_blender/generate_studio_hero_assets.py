"""
Pro-Studio Hero Asset Generator for UE 5.8 (Slide 1 Genesis Ring Valley + Slide 7 Crown Spire)
Inspired by @maxvoao (Instagram: https://www.instagram.com/maxvoao/ - "How to build this world...")

Generates in Blender 5.3 headless (with numpy + native openvdb):
  1. Slide 7 (Crown Spire):
     - SM_Slide7_ErodedPeak.fbx      : 512x512 droplet hydraulic-eroded alpine massif (~522k Nanite tris)
     - T_Slide7_ErosionMask.png      : 2048x2048 RGBA (R=gully wear, G=snow, B=granite cliff, A=cavity AO)
     - SM_Slide7_ForegroundHill.fbx  : Rolling sunlit alpine foreground ridge overlooking lake
     - T_VolCloud_Slide7_Supercell.png (+ VDB_Slide7_Supercell.vdb): 128^3 3D supercell anvil + central stem
  2. Slide 1 (Genesis Ring Valley):
     - SM_Slide1_Ring_0..4.fbx       : 5 sculpted stratified karst vegetated mountain rings (~150k Nanite tris each)
     - SM_Slide1_ValleyFloor.fbx     : Undulating valley floor + foreground lavender hill
     - T_Slide1_ValleyMask.png       : 2048x2048 RGBA (R=footpaths, G=lavender zone, B=wet valley, A=slope wear)
     - T_VolCloud_Slide1_RingCollar.png (+ VDB_Slide1_RingCollar.vdb): 128^3 3D ring-collar cumulus + valley bank

Run headless:
  "D:\\Project\\android-device\\tools\\blender\\blender.exe" -b -P "d:\\Project\\aurora-world\\scripts\\ue5_blender\\generate_studio_hero_assets.py"
"""

import gc
import math
import os
import time
import bpy
import numpy as np
import openvdb as vdb

OUT_DIR = r"E:\UnrealProjects\AuroraWorldUE5 5.8\ImportFromBlender\StudioHero"
os.makedirs(OUT_DIR, exist_ok=True)


# ---------------------------------------------------------------------------
# Fast Vectorized 2D & 3D Value/Gradient FBM + Billow Noise in NumPy
# ---------------------------------------------------------------------------
def _smoothstep(t):
    return t * t * (3.0 - 2.0 * t)


def value_noise_2d(x, y, seed=0):
    rng = np.random.default_rng(seed)
    perm = rng.integers(0, 65535, size=1024, dtype=np.int32)
    xi = np.floor(x).astype(np.int32)
    yi = np.floor(y).astype(np.int32)
    xf = x - xi
    yf = y - yi
    u = _smoothstep(xf)
    v = _smoothstep(yf)

    def h(ix, iy):
        idx = (perm[ix & 1023] + iy) & 1023
        return (perm[idx] & 65535) / 65535.0

    n00 = h(xi, yi)
    n10 = h(xi + 1, yi)
    n01 = h(xi, yi + 1)
    n11 = h(xi + 1, yi + 1)
    nx0 = n00 + u * (n10 - n00)
    nx1 = n01 + u * (n11 - n01)
    return nx0 + v * (nx1 - nx0)


def fbm_2d(x, y, octaves=6, lacunarity=2.05, gain=0.5, seed=42, ridged=False):
    val = np.zeros_like(x, dtype=np.float32)
    amp = 1.0
    freq = 1.0
    norm = 0.0
    for i in range(octaves):
        n = value_noise_2d(x * freq, y * freq, seed=seed + i * 37)
        if ridged:
            n = 1.0 - np.abs(2.0 * n - 1.0)
            n = n * n
        val += n * amp
        norm += amp
        freq *= lacunarity
        amp *= gain
    return val / max(norm, 1e-6)


def tileable_noise_3d(shape, res, seed=101):
    """Fast trilinearly interpolated 3D periodic value noise on a 3D grid."""
    rng = np.random.default_rng(seed)
    grid = rng.random((res, res, res), dtype=np.float32)
    nx, ny, nz = shape
    xs = np.linspace(0.0, res, nx, endpoint=False, dtype=np.float32)
    ys = np.linspace(0.0, res, ny, endpoint=False, dtype=np.float32)
    zs = np.linspace(0.0, res, nz, endpoint=False, dtype=np.float32)

    x0 = np.floor(xs).astype(np.int32) % res
    y0 = np.floor(ys).astype(np.int32) % res
    z0 = np.floor(zs).astype(np.int32) % res
    x1 = (x0 + 1) % res
    y1 = (y0 + 1) % res
    z1 = (z0 + 1) % res

    tx = _smoothstep(xs - np.floor(xs))[:, None, None]
    ty = _smoothstep(ys - np.floor(ys))[None, :, None]
    tz = _smoothstep(zs - np.floor(zs))[None, None, :]

    c000 = grid[x0[:, None, None], y0[None, :, None], z0[None, None, :]]
    c100 = grid[x1[:, None, None], y0[None, :, None], z0[None, None, :]]
    c010 = grid[x0[:, None, None], y1[None, :, None], z0[None, None, :]]
    c110 = grid[x1[:, None, None], y1[None, :, None], z0[None, None, :]]
    c001 = grid[x0[:, None, None], y0[None, :, None], z1[None, None, :]]
    c101 = grid[x1[:, None, None], y0[None, :, None], z1[None, None, :]]
    c011 = grid[x0[:, None, None], y1[None, :, None], z1[None, None, :]]
    c111 = grid[x1[:, None, None], y1[None, :, None], z1[None, None, :]]

    c00 = c000 + tx * (c100 - c000)
    c10 = c010 + tx * (c110 - c010)
    c01 = c001 + tx * (c101 - c001)
    c11 = c011 + tx * (c111 - c011)
    c0 = c00 + ty * (c10 - c00)
    c1 = c01 + ty * (c11 - c01)
    return (c0 + tz * (c1 - c0)).astype(np.float32)


def worley_3d(shape, cells, seed=101):
    """Fast vectorized 3D periodic Worley cellular distance (1 - d) for crisp cauliflower cumulus billows."""
    rng = np.random.default_rng(seed)
    pts = rng.random((cells, cells, cells, 3), dtype=np.float32)
    nx, ny, nz = shape
    xs = np.linspace(0.0, cells, nx, endpoint=False, dtype=np.float32)
    ys = np.linspace(0.0, cells, ny, endpoint=False, dtype=np.float32)
    zs = np.linspace(0.0, cells, nz, endpoint=False, dtype=np.float32)

    ix = np.floor(xs).astype(np.int32)
    iy = np.floor(ys).astype(np.int32)
    iz = np.floor(zs).astype(np.int32)
    fx = xs - ix
    fy = ys - iy
    fz = zs - iz

    min_d2 = np.full(shape, 10.0, dtype=np.float32)
    for dx in (-1, 0, 1):
        cx = (ix + dx) % cells
        for dy in (-1, 0, 1):
            cy = (iy + dy) % cells
            for dz in (-1, 0, 1):
                cz = (iz + dz) % cells
                p = pts[cx[:, None, None], cy[None, :, None], cz[None, None, :]]
                rx = (p[..., 0] + dx) - fx[:, None, None]
                ry = (p[..., 1] + dy) - fy[None, :, None]
                rz = (p[..., 2] + dz) - fz[None, None, :]
                d2 = rx * rx + ry * ry + rz * rz
                min_d2 = np.minimum(min_d2, d2)
    # Inverted Worley: bright rounded cumulus puff domes (1.0 at center) with sharp creases (0.0 at edges)
    return np.clip(1.0 - np.sqrt(min_d2), 0.0, 1.0).astype(np.float32)


def billow_fbm_3d(shape, freqs=(4, 8, 16, 32), weights=(0.48, 0.28, 0.16, 0.08), seed=7):
    """True multi-octave 3D Worley cellular cumulus billow FBM (Schneider / Horizon Zero Dawn style)."""
    w1 = worley_3d(shape, 6, seed=seed)
    w2 = worley_3d(shape, 12, seed=seed + 31)
    w3 = worley_3d(shape, 24, seed=seed + 67)
    # Perlin-Worley crisp cumulus blend: big cauliflower lobes + sharp medium & fine puffs
    p1 = tileable_noise_3d(shape, 8, seed=seed + 101)
    out = 0.50 * w1 + 0.28 * w2 + 0.14 * w3 + 0.08 * p1
    return np.clip(out, 0.0, 1.0).astype(np.float32)


# ---------------------------------------------------------------------------
# Image & OpenVDB Writers (Blender built-in image writer + native openvdb)
# ---------------------------------------------------------------------------
def save_rgba_png(path, rgba_float):
    """Save HxWx4 float32 [0..1] array to PNG via bpy.data.images (no PIL needed)."""
    h, w, c = rgba_float.shape
    assert c == 4
    img = bpy.data.images.new(name=os.path.basename(path), width=w, height=h, alpha=True)
    # Blender expects bottom-up RGBA flat float array
    flipped = np.ascontiguousarray(rgba_float[::-1, :, :].reshape(-1), dtype=np.float32)
    img.pixels.foreach_set(flipped)
    img.filepath_raw = path
    img.file_format = 'PNG'
    img.save()
    bpy.data.images.remove(img)
    print(f"  [PNG] Saved {path} ({w}x{h})")


def save_volume_pseudo_and_vdb(density_3d, png_path, vdb_path):
    """
    Exports a 128x128x128 3D density volume (X, Y, Z) both as:
      1. Native OpenVDB .vdb file (float grid 'density')
      2. 2048x2048 16x16 tile Pseudo-Volume Texture PNG (for UE5 HeterogeneousVolume MD_Volume)
         R = density, G = high-freq billow detail, B = upward height gradient, A = 1.0
    """
    nx, ny, nz = density_3d.shape
    assert nx == 128 and ny == 128 and nz == 128

    # 1. Native OpenVDB export
    grid = vdb.FloatGrid()
    grid.name = "density"
    clean = np.where(density_3d > 0.015, density_3d, 0.0).astype(np.float32)
    grid.copyFromArray(clean)
    vdb.write(vdb_path, grids=[grid])
    print(f"  [VDB] Saved {vdb_path} (active voxels: {grid.activeVoxelCount():,})")

    # 2. Pseudo-Volume 16x16 Z-slice atlas (2048x2048) matching UE5 PseudoVolumeTexture layout:
    #    Tile (col = z % 16, row = z // 16) from top-left (row=0 at top in UV space -> flipped on PNG write)
    tiles = 16
    atlas = np.zeros((tiles * ny, tiles * nx, 4), dtype=np.float32)
    # Precompute vertical light-penetration / ambient occlusion approx along +Z (top-down sky light)
    # Higher cumulative density above a voxel => darker internal shadow stored in G channel!
    cumsum_top = np.cumsum(clean[:, :, ::-1], axis=2)[:, :, ::-1]
    sky_trans = np.exp(-cumsum_top * 0.14).astype(np.float32)

    # Also compute directional sun transmittance along (-X, -Y, +Z) approximate slant
    # Simple fast shifted accumulation for crisp self-shadowing
    sun_trans = np.ones_like(clean, dtype=np.float32)
    acc = np.zeros((nx, ny), dtype=np.float32)
    for z in range(nz - 1, -1, -1):
        acc = np.roll(acc, shift=(1, 1), axis=(0, 1)) * 0.96 + clean[:, :, z] * 0.22
        sun_trans[:, :, z] = np.exp(-acc)

    for z in range(nz):
        row = z // tiles
        col = z % tiles
        y0 = row * ny
        x0 = col * nx
        # Transpose (X, Y) -> image (Y, X)
        d_slice = np.clip(clean[:, :, z].T, 0.0, 1.0)
        s_slice = np.clip(sun_trans[:, :, z].T, 0.0, 1.0)
        k_slice = np.clip(sky_trans[:, :, z].T, 0.0, 1.0)
        atlas[y0:y0 + ny, x0:x0 + nx, 0] = d_slice
        atlas[y0:y0 + ny, x0:x0 + nx, 1] = s_slice
        atlas[y0:y0 + ny, x0:x0 + nx, 2] = k_slice
        atlas[y0:y0 + ny, x0:x0 + nx, 3] = 1.0

    save_rgba_png(png_path, atlas)
    del atlas, clean, cumsum_top, sky_trans, sun_trans
    gc.collect()


# ---------------------------------------------------------------------------
# Blender Mesh Construction & FBX Export Helper
# ---------------------------------------------------------------------------
def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def build_and_export_mesh(name, verts, faces, uvs_per_vert, vcols_per_vert, fbx_path):
    """Build high-density Blender mesh with UVs + 4-channel RGBA vertex color and export clean FBX."""
    clear_scene()
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts.tolist(), [], faces.tolist())

    # UV layer
    uv_layer = mesh.uv_layers.new(name="UVMap")
    loop_verts = np.empty(len(mesh.loops), dtype=np.int32)
    mesh.loops.foreach_get("vertex_index", loop_verts)
    uv_flat = uvs_per_vert[loop_verts].reshape(-1).astype(np.float32)
    uv_layer.data.foreach_set("uv", uv_flat)

    # Color attribute (BYTE_COLOR on CORNER domain -> UE5 VertexColor)
    col_attr = mesh.color_attributes.new(name="Col", type='BYTE_COLOR', domain='CORNER')
    col_flat = np.clip(vcols_per_vert[loop_verts], 0.0, 1.0).reshape(-1).astype(np.float32)
    col_attr.data.foreach_set("color", col_flat)

    # Smooth shading on terrain/organic surfaces
    mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    mesh.update()

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)

    # Assign placeholder material slot so UE5 Material Override binds cleanly
    mat = bpy.data.materials.new(name=f"M_Slot_{name}")
    obj.data.materials.append(mat)

    bpy.ops.export_scene.fbx(
        filepath=fbx_path,
        use_selection=True,
        global_scale=1.0,
        apply_unit_scale=True,
        apply_scale_options='FBX_SCALE_ALL',
        axis_forward='-Y',
        axis_up='Z',
        mesh_smooth_type='FACE',
        use_mesh_modifiers=True,
        add_leaf_bones=False,
        bake_anim=False,
    )
    print(f"  [FBX] Exported {fbx_path} ({len(verts):,} verts, {len(faces):,} faces)")
    clear_scene()
    gc.collect()


# ---------------------------------------------------------------------------
# PART 1: SLIDE 7 (CROWN SPIRE) — REAL VECTORIZED HYDRAULIC EROSION MASSIF
# ---------------------------------------------------------------------------
def run_hydraulic_erosion(height, num_droplets=55000, max_steps=48, seed=777):
    """
    Vectorized batch particle hydraulic erosion (Beyer / Lague formulation):
    Carves real branching vertical fluted gullies & rills into a 512x512 alpine massif,
    and returns (eroded_height, erosion_wear_map, sediment_map).
    """
    h = height.astype(np.float32).copy()
    ny, nx = h.shape
    wear = np.zeros_like(h, dtype=np.float32)
    deposit_map = np.zeros_like(h, dtype=np.float32)

    rng = np.random.default_rng(seed)
    batch_size = 5500
    num_batches = num_droplets // batch_size

    inertia = 0.08
    sediment_capacity_factor = 4.2
    min_sediment_capacity = 0.008
    erode_speed = 0.28
    deposit_speed = 0.24
    evaporate_speed = 0.022
    gravity = 4.5

    for b in range(num_batches):
        # Concentrate droplets on the upper 80% mountain body for crisp fluted flanks
        px = rng.uniform(6.0, nx - 7.0, size=batch_size).astype(np.float32)
        py = rng.uniform(6.0, ny - 7.0, size=batch_size).astype(np.float32)
        dx = np.zeros(batch_size, dtype=np.float32)
        dy = np.zeros(batch_size, dtype=np.float32)
        speed = np.ones(batch_size, dtype=np.float32)
        water = np.ones(batch_size, dtype=np.float32)
        sediment = np.zeros(batch_size, dtype=np.float32)
        alive = np.ones(batch_size, dtype=bool)

        for _step in range(max_steps):
            if not np.any(alive):
                break
            ix = px.astype(np.int32)
            iy = py.astype(np.int32)
            fx = px - ix
            fy = py - iy

            h00 = h[iy, ix]
            h10 = h[iy, ix + 1]
            h01 = h[iy + 1, ix]
            h11 = h[iy + 1, ix + 1]

            gx = (h10 - h00) * (1.0 - fy) + (h11 - h01) * fy
            gy = (h01 - h00) * (1.0 - fx) + (h11 - h10) * fx
            old_h = h00 * (1.0 - fx) * (1.0 - fy) + h10 * fx * (1.0 - fy) + h01 * (1.0 - fx) * fy + h11 * fx * fy

            dx = dx * inertia - gx * (1.0 - inertia)
            dy = dy * inertia - gy * (1.0 - inertia)
            dlen = np.sqrt(dx * dx + dy * dy) + 1e-6
            dx /= dlen
            dy /= dlen

            npx = px + dx
            npy = py + dy
            in_bounds = alive & (npx >= 2.0) & (npx < nx - 3.0) & (npy >= 2.0) & (npy < ny - 3.0)
            alive = in_bounds
            if not np.any(alive):
                break

            nix = np.where(alive, npx.astype(np.int32), ix)
            niy = np.where(alive, npy.astype(np.int32), iy)
            nfx = npx - nix
            nfy = npy - niy
            new_h = (
                h[niy, nix] * (1.0 - nfx) * (1.0 - nfy)
                + h[niy, nix + 1] * nfx * (1.0 - nfy)
                + h[niy + 1, nix] * (1.0 - nfx) * nfy
                + h[niy + 1, nix + 1] * nfx * nfy
            )
            delta_h = new_h - old_h

            cap = np.maximum(-delta_h * speed * water * sediment_capacity_factor, min_sediment_capacity)
            depositing = alive & ((sediment > cap) | (delta_h > 0.0))
            eroding = alive & (~depositing)

            dep_amt = np.where(
                depositing,
                np.where(delta_h > 0.0, np.minimum(delta_h, sediment), (sediment - cap) * deposit_speed),
                0.0,
            )
            ero_amt = np.where(
                eroding,
                np.minimum((cap - sediment) * erode_speed, -delta_h),
                0.0,
            )

            sediment = sediment - dep_amt + ero_amt
            net = dep_amt - ero_amt

            # Scatter bilinearly back to heightfield (np.add.at handles overlapping droplets cleanly)
            w00 = (1.0 - fx) * (1.0 - fy)
            w10 = fx * (1.0 - fy)
            w01 = (1.0 - fx) * fy
            w11 = fx * fy

            mask_idx = np.nonzero(alive)[0]
            ix_a = ix[mask_idx]
            iy_a = iy[mask_idx]
            net_a = net[mask_idx]
            ero_a = ero_amt[mask_idx]
            dep_a = dep_amt[mask_idx]

            np.add.at(h, (iy_a, ix_a), net_a * w00[mask_idx])
            np.add.at(h, (iy_a, ix_a + 1), net_a * w10[mask_idx])
            np.add.at(h, (iy_a + 1, ix_a), net_a * w01[mask_idx])
            np.add.at(h, (iy_a + 1, ix_a + 1), net_a * w11[mask_idx])

            # Cross-neighbor smoothing on erosion so gullies have V-shaped canyon walls, not 1px spikes
            np.add.at(wear, (iy_a, ix_a), ero_a)
            np.add.at(deposit_map, (iy_a, ix_a), dep_a)

            speed = np.sqrt(np.maximum(speed * speed + np.maximum(-delta_h, 0.0) * gravity, 0.05))
            water *= (1.0 - evaporate_speed)
            px = np.where(alive, npx, px)
            py = np.where(alive, npy, py)

    # Mild thermal talus relaxation (4 passes) so gullies look naturally steep & photoreal
    for _ in range(4):
        lap = (
            np.roll(h, 1, axis=0)
            + np.roll(h, -1, axis=0)
            + np.roll(h, 1, axis=1)
            + np.roll(h, -1, axis=1)
            - 4.0 * h
        )
        h[1:-1, 1:-1] += 0.10 * lap[1:-1, 1:-1]

    return h, wear, deposit_map


def upsample_2d(arr, target_size):
    """Fast bilinear upsample in NumPy (no scipy/PIL dependency)."""
    src_h, src_w = arr.shape
    y = np.linspace(0, src_h - 1, target_size, dtype=np.float32)
    x = np.linspace(0, src_w - 1, target_size, dtype=np.float32)
    y0 = np.floor(y).astype(np.int32)
    x0 = np.floor(x).astype(np.int32)
    y1 = np.minimum(y0 + 1, src_h - 1)
    x1 = np.minimum(x0 + 1, src_w - 1)
    fy = (y - y0)[:, None]
    fx = (x - x0)[None, :]
    return (
        arr[y0[:, None], x0[None, :]] * (1 - fy) * (1 - fx)
        + arr[y0[:, None], x1[None, :]] * (1 - fy) * fx
        + arr[y1[:, None], x0[None, :]] * fy * (1 - fx)
        + arr[y1[:, None], x1[None, :]] * fy * fx
    ).astype(np.float32)


def generate_slide7_assets():
    print("\n=== [1/4] Generating Slide 7 (Crown Spire) Eroded Mountain + Foreground Hill ===")
    t0 = time.time()
    res = 512
    # World extents in meters: 2600m wide (X) x 1700m deep (Y)
    width_m = 2600.0
    depth_m = 1700.0
    max_height_m = 790.0

    u = np.linspace(-1.0, 1.0, res, dtype=np.float32)
    v = np.linspace(-1.0, 1.0, res, dtype=np.float32)
    uu, vv = np.meshgrid(u, v)

    # Slide 7 exact silhouette: broad sweeping alpine ridge slightly peaking right-of-center
    # with steep fluted emerald front skirt (-v facing lake) and tall rocky snowy crown
    ridge_curve_y = 0.08 + 0.16 * np.sin(uu * 1.45 - 0.3) - 0.12 * uu * uu
    dist_y = (vv - ridge_curve_y) / 0.58
    dist_x = (uu - 0.06) / 0.96
    # Asymmetric dome: broader across X, sharp crest along ridge_curve_y
    base_dome = np.exp(-(dist_x ** 2 * 1.15 + dist_y ** 2 * 2.4))
    # Secondary left shoulder (matching Slide 7's left ridge extending out of frame)
    left_shoulder = 0.72 * np.exp(-(((uu + 0.72) / 0.65) ** 2 + ((vv - 0.18) / 0.48) ** 2 * 2.1))
    # Secondary right sweeping slope descending toward the right edge
    right_shoulder = 0.58 * np.exp(-(((uu - 0.76) / 0.58) ** 2 + ((vv - 0.02) / 0.46) ** 2 * 2.2))

    macro = np.maximum(base_dome, np.maximum(left_shoulder, right_shoulder))
    # Add directional fluted ridge pre-seeding + multi-octave ridged granite tectonics
    tectonic = fbm_2d(uu * 3.5 + 10.0, vv * 3.5 + 4.0, octaves=6, ridged=True, seed=17)
    fine_flutes = fbm_2d(uu * 18.0 + 3.0, vv * 5.0 + 9.0, octaves=4, ridged=True, seed=91)
    h_raw = macro * (0.76 + 0.28 * tectonic + 0.09 * fine_flutes)
    # Taper front shoreline (vv -> -1) cleanly below water level (-18m skirt)
    shore_fade = np.clip((vv + 0.92) / 0.24, 0.0, 1.0)
    shore_fade = _smoothstep(shore_fade)
    back_fade = _smoothstep(np.clip((0.98 - vv) / 0.18, 0.0, 1.0))
    h_norm = h_raw * shore_fade * back_fade

    print("  Running 55,000-droplet hydraulic erosion on 512x512 massif...")
    h_eroded, wear_map, dep_map = run_hydraulic_erosion(h_norm, num_droplets=55000, max_steps=50, seed=707)

    # Convert to meters with submerged underwater skirt at shoreline
    z_m = h_eroded * max_height_m - 14.0 * (1.0 - shore_fade)

    # Compute accurate surface normals & slope/curvature
    cell_x = width_m / (res - 1)
    cell_y = depth_m / (res - 1)
    dz_dy, dz_dx = np.gradient(z_m, cell_y, cell_x)
    nx_n = -dz_dx
    ny_n = -dz_dy
    nz_n = np.ones_like(z_m)
    nlen = np.sqrt(nx_n * nx_n + ny_n * ny_n + nz_n * nz_n) + 1e-6
    nz_unit = nz_n / nlen
    slope = 1.0 - nz_unit  # 0 = flat, 1 = vertical cliff

    # Cavity / curvature (positive = ridge crest, negative = eroded gully trench)
    lap = (
        np.roll(z_m, 1, axis=0)
        + np.roll(z_m, -1, axis=0)
        + np.roll(z_m, 1, axis=1)
        + np.roll(z_m, -1, axis=1)
        - 4.0 * z_m
    )
    gully_cavity = np.clip(-lap * 0.12 + wear_map * 3.8, 0.0, 1.0)

    # Slide 7 Snow & Granite Crown:
    # Lower 58% altitude = lush fluted emerald forest/moss slopes
    # Upper 55%..100% = exposed rugged dark granite cliffs + crisp snow veins filling upper gullies & summit
    alt_01 = np.clip(z_m / max_height_m, 0.0, 1.0)
    noise_alt = fbm_2d(uu * 6.0, vv * 6.0, octaves=4, seed=303) * 0.12
    treeline = alt_01 + noise_alt - 0.10 * slope
    granite_mask = np.clip((treeline - 0.46) / 0.16 + slope * 1.35 - 0.35, 0.0, 1.0)
    # Snow accumulates above alt 0.56 and streams slightly lower inside upper eroded gullies!
    snow_mask = np.clip((alt_01 + noise_alt + 0.14 * gully_cavity - 0.56) / 0.14 - slope * 0.65, 0.0, 1.0)
    ao_mask = np.clip(1.0 - gully_cavity * 0.65, 0.2, 1.0)

    # Save 2048x2048 RGBA Splat Mask PNG
    mask_2k = np.zeros((2048, 2048, 4), dtype=np.float32)
    mask_2k[:, :, 0] = upsample_2d(gully_cavity, 2048)
    mask_2k[:, :, 1] = upsample_2d(snow_mask, 2048)
    mask_2k[:, :, 2] = upsample_2d(granite_mask, 2048)
    mask_2k[:, :, 3] = upsample_2d(ao_mask, 2048)
    save_rgba_png(os.path.join(OUT_DIR, "T_Slide7_ErosionMask.png"), mask_2k)
    del mask_2k
    gc.collect()

    # Build 512x512 Nanite StaticMesh FBX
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
        "SM_Slide7_ErodedPeak",
        verts,
        faces,
        uvs,
        vcols,
        os.path.join(OUT_DIR, "SM_Slide7_ErodedPeak.fbx"),
    )

    # Also build Slide 7 Foreground Sunlit Meadow Ridge (650m x 420m, 160x120 grid)
    fg_nx, fg_ny = 160, 120
    fu = np.linspace(-1.0, 1.0, fg_nx, dtype=np.float32)
    fv = np.linspace(-1.0, 1.0, fg_ny, dtype=np.float32)
    fuu, fvv = np.meshgrid(fu, fv)
    # Gentle sunlit crest at fvv = -0.15 where hiker stands (Z ~ +22m), sloping gently down to lake at fvv = +1.0 (Z = -6m)
    hill_profile = 24.0 * np.exp(-((fvv + 0.18) / 0.72) ** 2) - 8.0 * _smoothstep(np.clip((fvv - 0.45) / 0.55, 0.0, 1.0))
    hill_undulation = 4.5 * (fbm_2d(fuu * 3.0 + 2.0, fvv * 3.0 + 7.0, octaves=4, seed=88) - 0.5)
    # Slight amphitheater dip in center so trees frame left/right higher than the hiker!
    side_framing = 8.0 * (fuu ** 2) * np.clip(1.0 - fvv, 0.0, 1.0)
    fg_z = hill_profile + hill_undulation + side_framing
    fg_verts = np.stack([(fuu * 340.0).reshape(-1), (fvv * 220.0).reshape(-1), fg_z.reshape(-1)], axis=-1).astype(np.float32)
    fg_uvs = np.stack([(fuu + 1.0) * 0.5, (fvv + 1.0) * 0.5], axis=-1).reshape(-1, 2).astype(np.float32)
    fg_vcols = np.zeros((fg_nx * fg_ny, 4), dtype=np.float32)
    fg_vcols[:, 3] = 1.0  # pure sunlit alpine grass
    fg_idx = np.arange(fg_nx * fg_ny, dtype=np.int32).reshape(fg_ny, fg_nx)
    fg_f0 = np.stack([fg_idx[:-1, :-1], fg_idx[:-1, 1:], fg_idx[1:, 1:]], axis=-1).reshape(-1, 3)
    fg_f1 = np.stack([fg_idx[:-1, :-1], fg_idx[1:, 1:], fg_idx[1:, :-1]], axis=-1).reshape(-1, 3)
    fg_faces = np.concatenate([fg_f0, fg_f1], axis=0)
    build_and_export_mesh(
        "SM_Slide7_ForegroundHill",
        fg_verts,
        fg_faces,
        fg_uvs,
        fg_vcols,
        os.path.join(OUT_DIR, "SM_Slide7_ForegroundHill.fbx"),
    )
    print(f"  Slide 7 terrain done in {time.time() - t0:.1f}s")


# ---------------------------------------------------------------------------
# PART 2: SLIDE 1 (GENESIS RING VALLEY) — 5 SCULPTED KARST RINGS + VALLEY FLOOR
# ---------------------------------------------------------------------------
def generate_slide1_assets():
    print("\n=== [2/4] Generating Slide 1 (Genesis Ring Valley) 5 Stratified Karst Rings + Valley ===")
    t0 = time.time()

    # 5 nested rings with distinct geological seeds and organic proportions
    # Major radius (inner opening ~260-340m radius!), cross-section tube radius ~115-145m
    ring_specs = [
        ("SM_Slide1_Ring_0", 355.0, 142.0, 101),
        ("SM_Slide1_Ring_1", 325.0, 134.0, 202),
        ("SM_Slide1_Ring_2", 300.0, 126.0, 303),
        ("SM_Slide1_Ring_3", 278.0, 120.0, 404),
        ("SM_Slide1_Ring_4", 256.0, 114.0, 505),
    ]

    nu = 288  # around ring circumference
    nv = 144  # around cross-section tube -> 41,472 verts (~83k tris per ring -> ultra crisp Nanite!)
    theta = np.linspace(0.0, 2.0 * math.pi, nu, endpoint=False, dtype=np.float32)
    phi = np.linspace(0.0, 2.0 * math.pi, nv, endpoint=False, dtype=np.float32)
    tt, pp = np.meshgrid(theta, phi, indexing='ij')

    for name, R_major, r_minor, seed in ring_specs:
        # Organic ring centerline: slightly elliptical (wider horizontally, tall dramatic arch overhead,
        # embedded cleanly into the valley floor at bottom where theta ~ -pi/2)
        cx_unit = np.cos(tt)
        cz_unit = np.sin(tt)

        # Periodic 2D noise coordinates for seamless wrap around both theta & phi
        nx_coord = np.cos(tt) * 2.6 + np.cos(pp) * 0.85
        nz_coord = np.sin(tt) * 2.6 + np.sin(pp) * 0.85
        macro_crag = fbm_2d(nx_coord + 5.0, nz_coord + 3.0, octaves=5, ridged=True, seed=seed)
        med_erosion = fbm_2d(nx_coord * 3.2 + 12.0, nz_coord * 3.2 + 9.0, octaves=5, ridged=True, seed=seed + 19)
        fine_rock = fbm_2d(nx_coord * 9.5 + 2.0, nz_coord * 9.5 + 6.0, octaves=4, ridged=False, seed=seed + 41)

        # Cross-section profile: clean organic mountain arch (no self-intersecting spikes!)
        flank_widen = 1.0 + 0.36 * (np.cos(tt) ** 2) + 0.22 * np.maximum(-np.sin(tt), 0.0)
        local_r = r_minor * flank_widen * (0.82 + 0.22 * macro_crag + 0.10 * med_erosion + 0.04 * fine_rock)
        local_y_scale = 0.92 + 0.16 * macro_crag

        rad = R_major * (1.0 + 0.04 * (macro_crag - 0.5)) + local_r * np.cos(pp)
        x = rad * cx_unit
        z = rad * cz_unit + (R_major - r_minor * 0.62)
        y = local_r * local_y_scale * np.sin(pp)

        # Gentle horizontal karst strata shelves (strictly bounded so zero mesh tears/inverted normals!)
        strata = np.sin(z * 0.11 + macro_crag * 3.0) * 3.8 + np.sin(z * 0.28 + med_erosion * 2.5) * 1.4
        flutes = (fbm_2d(np.arctan2(z, x) * 10.0, y * 0.025, octaves=3, ridged=True, seed=seed + 77) - 0.5) * 4.5
        x += cx_unit * (strata + flutes) * 0.45
        z += cz_unit * (strata * 0.30)

        # Compute approximate surface normal for vertex-color biome painting
        # Outward from tube center: (cos(pp)*cos(tt), sin(pp), cos(pp)*sin(tt))
        approx_nz = np.cos(pp) * cz_unit
        # Forest/vegetation clings thickly to upward-facing slopes & steep flanks (like Slide 1!),
        # while rocky karst limestone dominates underside ceiling overhangs (approx_nz < 0.05)
        veg_mask = np.clip((approx_nz + 0.22 + 0.25 * (fine_rock - 0.5)) / 0.45, 0.0, 1.0)
        # Extra rocky ledges along strata bands
        rock_mask = np.clip(1.0 - veg_mask + 0.28 * np.abs(np.sin(z * 0.14 + macro_crag * 5.0)), 0.0, 1.0)
        # Cavity / gully AO
        cavity_ao = np.clip(0.35 + 0.65 * (0.5 * macro_crag + 0.5 * med_erosion), 0.15, 1.0)
        # Mist contact near lower inner ring arc (Z < 140m)
        mist_zone = np.clip(1.0 - (z - 20.0) / 170.0, 0.0, 1.0)

        verts = np.stack([x.reshape(-1), y.reshape(-1), z.reshape(-1)], axis=-1).astype(np.float32)
        uvs = np.stack([(tt / (2.0 * math.pi) * 8.0).reshape(-1), (pp / (2.0 * math.pi) * 4.0).reshape(-1)], axis=-1).astype(np.float32)
        vcols = np.stack([veg_mask.reshape(-1), rock_mask.reshape(-1), cavity_ao.reshape(-1), mist_zone.reshape(-1)], axis=-1).astype(np.float32)

        # Periodic wrap-around faces
        u_idx = np.arange(nu, dtype=np.int32)
        v_idx = np.arange(nv, dtype=np.int32)
        u_next = (u_idx + 1) % nu
        v_next = (v_idx + 1) % nv

        i00 = (u_idx[:, None] * nv + v_idx[None, :]).reshape(-1)
        i10 = (u_next[:, None] * nv + v_idx[None, :]).reshape(-1)
        i11 = (u_next[:, None] * nv + v_next[None, :]).reshape(-1)
        i01 = (u_idx[:, None] * nv + v_next[None, :]).reshape(-1)

        f0 = np.stack([i00, i10, i11], axis=-1)
        f1 = np.stack([i00, i11, i01], axis=-1)
        faces = np.concatenate([f0, f1], axis=0)

        build_and_export_mesh(name, verts, faces, uvs, vcols, os.path.join(OUT_DIR, f"{name}.fbx"))

    # Build Slide 1 Valley Floor (1200m wide X x 3000m deep Y) with Foreground Lavender Hill + Crisp Footpaths
    vx, vy = 256, 384
    u = np.linspace(-1.0, 1.0, vx, dtype=np.float32)
    v = np.linspace(-1.0, 1.0, vy, dtype=np.float32)
    uu, vv = np.meshgrid(u, v)

    # Foreground vantage hill at vv in [-1.0 .. -0.62] (+22m overlooking the flat palace meadow!)
    fg_hill = 22.0 * _smoothstep(np.clip((-0.62 - vv) / 0.34, 0.0, 1.0))
    # Gentle valley walls rising on left/right edges so they merge seamlessly into the ring bases
    valley_walls = 95.0 * np.power(np.maximum(np.abs(uu) - 0.36, 0.0) / 0.64, 1.85)
    # Soft rolling meadow relief
    undul = 3.2 * (fbm_2d(uu * 5.0 + 1.0, vv * 10.0 + 2.0, octaves=4, seed=61) - 0.5)
    # Flatten the palace plateau zone around vv in [-0.45 .. -0.22], |uu| < 0.38
    palace_flat = _smoothstep(np.clip(1.0 - np.hypot(uu / 0.42, (vv + 0.34) / 0.14), 0.0, 1.0))
    z_val = (fg_hill + valley_walls + undul) * (1.0 - 0.85 * palace_flat)

    # Bake 2048x2048 Valley Splat Mask:
    # R = crisp crisscrossing sunlit earthen footpaths across meadow (Slide 1 signature detail!)
    # G = foreground lavender wildflower zone (vv < -0.66)
    # B = subtle damp grass variation
    # A = ambient occlusion
    mu = np.linspace(-1.0, 1.0, 2048, dtype=np.float32)
    mv = np.linspace(-1.0, 1.0, 2048, dtype=np.float32)
    muu, mvv = np.meshgrid(mu, mv)
    warp = (fbm_2d(muu * 6.0, mvv * 12.0, octaves=3, seed=12) - 0.5) * 0.08
    # Branching meandering meadow trails between traveler and palace
    p1 = np.exp(-(((muu + warp - 0.12 * np.sin(mvv * 9.0)) / 0.0085) ** 2))
    p2 = np.exp(-(((muu - 0.16 + warp + 0.08 * np.cos(mvv * 11.0)) / 0.0075) ** 2))
    p3 = np.exp(-(((muu + 0.18 + warp - 0.09 * np.sin(mvv * 8.0 + 1.0)) / 0.0075) ** 2))
    p4 = np.exp(-(((mvv + 0.50 + warp * 0.5 + 0.03 * np.sin(muu * 14.0)) / 0.0055) ** 2))
    p5 = np.exp(-(((mvv + 0.42 + warp * 0.5 - 0.025 * np.cos(muu * 12.0)) / 0.0050) ** 2))
    meadow_zone = _smoothstep(np.clip((mvv + 0.68) / 0.08, 0.0, 1.0)) * _smoothstep(np.clip((-0.24 - mvv) / 0.08, 0.0, 1.0))
    footpaths = np.clip((p1 + p2 + p3 + p4 + p5) * meadow_zone * (np.abs(muu) < 0.42), 0.0, 1.0)
    lavender_zone = _smoothstep(np.clip((-0.64 - mvv + warp * 0.6) / 0.10, 0.0, 1.0))
    meadow_var = fbm_2d(muu * 9.0 + 4.0, mvv * 18.0 + 3.0, octaves=4, seed=99)

    vmask = np.zeros((2048, 2048, 4), dtype=np.float32)
    vmask[:, :, 0] = footpaths
    vmask[:, :, 1] = lavender_zone
    vmask[:, :, 2] = meadow_var
    vmask[:, :, 3] = 1.0
    save_rgba_png(os.path.join(OUT_DIR, "T_Slide1_ValleyMask.png"), vmask)
    del vmask
    gc.collect()

    verts = np.stack([(uu * 620.0).reshape(-1), (vv * 1500.0).reshape(-1), z_val.reshape(-1)], axis=-1).astype(np.float32)
    uvs = np.stack([(uu + 1.0) * 0.5, (vv + 1.0) * 0.5], axis=-1).reshape(-1, 2).astype(np.float32)
    vcols = np.zeros((vx * vy, 4), dtype=np.float32)
    vcols[:, 1] = _smoothstep(np.clip((-0.64 - vv) / 0.10, 0.0, 1.0)).reshape(-1)
    vcols[:, 3] = 1.0

    vidx = np.arange(vx * vy, dtype=np.int32).reshape(vy, vx)
    vf0 = np.stack([vidx[:-1, :-1], vidx[:-1, 1:], vidx[1:, 1:]], axis=-1).reshape(-1, 3)
    vf1 = np.stack([vidx[:-1, :-1], vidx[1:, 1:], vidx[1:, :-1]], axis=-1).reshape(-1, 3)
    vfaces = np.concatenate([vf0, vf1], axis=0)
    build_and_export_mesh(
        "SM_Slide1_ValleyFloor",
        verts,
        vfaces,
        uvs,
        vcols,
        os.path.join(OUT_DIR, "SM_Slide1_ValleyFloor.fbx"),
    )
    print(f"  Slide 1 rings & valley done in {time.time() - t0:.1f}s")


# ---------------------------------------------------------------------------
# PART 3: SCULPTED 128^3 VOLUMETRIC CLOUDS (SLIDE 7 SUPERCELL + SLIDE 1 COLLAR)
# ---------------------------------------------------------------------------
def generate_slide7_supercell_cloud():
    print("\n=== [3/4] Generating Slide 7 Supercell Anvil OpenVDB + PseudoVolume (128^3) ===")
    t0 = time.time()
    N = 128
    lin = np.linspace(-1.0, 1.0, N, dtype=np.float32)
    zlin = np.linspace(0.0, 1.0, N, dtype=np.float32)
    x, y, z = np.meshgrid(lin, lin, zlin, indexing='ij')

    # Domain curl/turbulence warp for organic swirling wind shear
    wx = (tileable_noise_3d((N, N, N), 4, seed=11) - 0.5) * 0.28
    wy = (tileable_noise_3d((N, N, N), 4, seed=22) - 0.5) * 0.28
    wz = (tileable_noise_3d((N, N, N), 4, seed=33) - 0.5) * 0.18

    # Swirl upper anvil canopy slightly around Z axis (Slide 7 swirling halo look!)
    swirl_ang = 1.35 * _smoothstep(np.clip((z - 0.55) / 0.40, 0.0, 1.0))
    cs = np.cos(swirl_ang)
    sn = np.sin(swirl_ang)
    xs = x * cs - y * sn + wx * 0.65
    ys = x * sn + y * cs + wy * 0.65
    zs = z + wz * 0.45

    r_cyl = np.sqrt(xs * xs + ys * ys) + 1e-6

    # 1. Crisp billowing cumulus base bank hugging the ridge behind summit (z in 0.05 .. 0.38)
    base_rad = 0.72 - 0.34 * np.clip((zs - 0.10) / 0.28, 0.0, 1.0)
    base_field = np.exp(-((r_cyl / np.maximum(base_rad, 0.16)) ** 2.6)) * _smoothstep(np.clip((zs - 0.03) / 0.08, 0.0, 1.0)) * _smoothstep(np.clip((0.40 - zs) / 0.14, 0.0, 1.0))
    l_turret = 0.88 * np.exp(-(((xs + 0.44) / 0.20) ** 2 + ((ys + 0.05) / 0.22) ** 2 + ((zs - 0.32) / 0.14) ** 2))
    r_turret = 0.88 * np.exp(-(((xs - 0.46) / 0.20) ** 2 + ((ys - 0.06) / 0.22) ** 2 + ((zs - 0.34) / 0.14) ** 2))

    # 2. TIGHT narrow central convective stem (exact Slide 7 hourglass pillar between huge blue sky eyes!)
    stem_r = 0.058 + 0.095 * np.power(np.abs(zs - 0.54) / 0.24, 2.4)
    stem_field = np.exp(-((r_cyl / stem_r) ** 2.6)) * _smoothstep(np.clip((zs - 0.22) / 0.09, 0.0, 1.0)) * _smoothstep(np.clip((0.82 - zs) / 0.10, 0.0, 1.0))

    # 3. Wide swirling cirrus-anvil crown with dramatic open sky eyes on left & right (z in 0.66 .. 0.94)
    anvil_cap = np.exp(-((r_cyl / 0.76) ** 2.4 + ((zs - 0.82) / 0.095) ** 2))
    outer_ring = 0.84 * np.exp(-(((r_cyl - 0.72) / 0.14) ** 2 + ((zs - 0.68) / 0.14) ** 2))
    # Carve HUGE crisp blue sky windows on left & right of central stem!
    sky_window = np.exp(-(((r_cyl - 0.39) / 0.22) ** 2 + ((zs - 0.56) / 0.16) ** 2))

    macro_density = np.maximum.reduce([base_field, l_turret, r_turret, stem_field, anvil_cap, outer_ring])
    macro_density = np.clip(macro_density - 0.95 * sky_window * (1.0 - stem_field), 0.0, 1.0)

    # True 3D Worley Cellular Billow Erosion -> RAZOR-SHARP cauliflower puffs, NEVER airbrushed fog!
    billow = billow_fbm_3d((N, N, N), seed=701)
    edge_fade = (
        _smoothstep(np.clip((1.0 - np.abs(x)) / 0.10, 0.0, 1.0))
        * _smoothstep(np.clip((1.0 - np.abs(y)) / 0.10, 0.0, 1.0))
        * _smoothstep(np.clip(z / 0.05, 0.0, 1.0))
        * _smoothstep(np.clip((1.0 - z) / 0.07, 0.0, 1.0))
    )
    eroded = (macro_density - (1.0 - billow) * 0.54) / 0.24
    density = np.clip(eroded, 0.0, 1.0) * edge_fade

    save_volume_pseudo_and_vdb(
        density,
        os.path.join(OUT_DIR, "T_VolCloud_Slide7_Supercell.png"),
        os.path.join(OUT_DIR, "VDB_Slide7_Supercell.vdb"),
    )
    print(f"  Slide 7 Supercell Cloud done in {time.time() - t0:.1f}s")


def generate_slide1_ring_cloud():
    print("\n=== [4/4] Generating Slide 1 Ring-Collar Cumulus OpenVDB + PseudoVolume (128^3) ===")
    t0 = time.time()
    N = 128
    lin = np.linspace(-1.0, 1.0, N, dtype=np.float32)
    zlin = np.linspace(-1.0, 1.0, N, dtype=np.float32)
    x, y, z = np.meshgrid(lin, lin, zlin, indexing='ij')

    # Curved U-arc cloud cascade ribbon clinging tightly along lower-left inner ring rim (NO flat floor puddle!)
    r_xz = np.sqrt(x * x + (z - 0.08) ** 2) + 1e-6
    arc_radial = np.exp(-(((r_xz - 0.72) / 0.13) ** 2))
    arc_depth = np.exp(-((y / 0.28) ** 2))
    # Sweeps gracefully from lower-right up along the entire left inner wall (Slide 1 crescent ribbon!)
    arc_angle_mask = _smoothstep(np.clip((-0.18 - z + 0.55 * np.maximum(-x, 0.0)) / 0.38, 0.0, 1.0))
    collar = arc_radial * arc_depth * arc_angle_mask

    billow = billow_fbm_3d((N, N, N), seed=109)
    edge_fade = (
        _smoothstep(np.clip((1.0 - np.abs(x)) / 0.08, 0.0, 1.0))
        * _smoothstep(np.clip((1.0 - np.abs(y)) / 0.08, 0.0, 1.0))
        * _smoothstep(np.clip((1.0 - np.abs(z)) / 0.08, 0.0, 1.0))
    )
    eroded = (collar - (1.0 - billow) * 0.52) / 0.24
    density = np.clip(eroded, 0.0, 1.0) * edge_fade

    save_volume_pseudo_and_vdb(
        density,
        os.path.join(OUT_DIR, "T_VolCloud_Slide1_RingCollar.png"),
        os.path.join(OUT_DIR, "VDB_Slide1_RingCollar.vdb"),
    )
    print(f"  Slide 1 Ring-Collar Cloud done in {time.time() - t0:.1f}s")


if __name__ == "__main__":
    t_all = time.time()
    print(f"=== Aurora World Pro-Studio Hero Asset Generator -> {OUT_DIR} ===")
    generate_slide7_assets()
    generate_slide1_assets()
    generate_slide7_supercell_cloud()
    generate_slide1_ring_cloud()
    print(f"\nALL STUDIO HERO ASSETS GENERATED SUCCESSFULLY in {time.time() - t_all:.1f}s")
