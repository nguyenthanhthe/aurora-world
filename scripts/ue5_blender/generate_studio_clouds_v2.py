"""
Generate V2 high-detail 128^3 volumetric cloud Pseudo-Volume flipbooks (2048x2048, 16x16 Z-slices)
for UE 5.8 M_StudioCloud_RaymarchV2:
  - R = volumetric density
  - G = directional sun transmittance (crisp self-shadowing)
  - B = top-down sky transmittance (soft ambient occlusion)
  - A = 1.0

Outputs:
  1. T_Cloud_Slide7_Anvil_V2.png — Towering billowing cauliflower cumulus base + torn updraft spire
     + sweeping fibrous spiral cirrus vortex canopy with open sky eyes (@maxvoao Slide 7).
  2. T_Cloud_Slide1_Ribbon_V2.png — Soft multi-lobe cumulus crescent cloud ribbon with generous
     6-face zero-density margins (@maxvoao Slide 1 inner karst rings).
"""

import os
import time
import numpy as np
from PIL import Image

OUT_DIR = r"d:\Project\aurora-world\assets_ue5\studio_hero\clouds_v2"
os.makedirs(OUT_DIR, exist_ok=True)


def value_noise_3d(res: int, freq: int, seed: int) -> np.ndarray:
    rng = np.random.default_rng(seed)
    grid = rng.random((freq, freq, freq), dtype=np.float32)
    coords = np.linspace(0.0, freq, res, endpoint=False, dtype=np.float32)
    i0 = np.floor(coords).astype(np.int32) % freq
    i1 = (i0 + 1) % freq
    t = coords - np.floor(coords)
    s = t * t * t * (t * (t * 6.0 - 15.0) + 10.0)

    c0 = grid[:, :, i0] * (1.0 - s[None, None, :]) + grid[:, :, i1] * s[None, None, :]
    c1 = c0[:, i0, :] * (1.0 - s[None, :, None]) + c0[:, i1, :] * s[None, :, None]
    out = c1[i0, :, :] * (1.0 - s[:, None, None]) + c1[i1, :, :] * s[:, None, None]
    return out.astype(np.float32)


def worley_billow_3d(res: int, cells: int, seed: int) -> np.ndarray:
    rng = np.random.default_rng(seed)
    pts = rng.random((cells, cells, cells, 3), dtype=np.float32)
    lin = np.linspace(0.0, cells, res, endpoint=False, dtype=np.float32)
    gx, gy, gz = np.meshgrid(lin, lin, lin, indexing="ij")
    ix = np.floor(gx).astype(np.int32)
    iy = np.floor(gy).astype(np.int32)
    iz = np.floor(gz).astype(np.int32)
    fx = gx - ix
    fy = gy - iy
    fz = gz - iz

    min_d2 = np.full((res, res, res), 10.0, dtype=np.float32)
    for dx in (-1, 0, 1):
        nx = (ix + dx) % cells
        for dy in (-1, 0, 1):
            ny = (iy + dy) % cells
            for dz in (-1, 0, 1):
                nz = (iz + dz) % cells
                p = pts[nx, ny, nz]
                ddx = (dx + p[..., 0]) - fx
                ddy = (dy + p[..., 1]) - fy
                ddz = (dz + p[..., 2]) - fz
                d2 = ddx * ddx + ddy * ddy + ddz * ddz
                np.minimum(min_d2, d2, out=min_d2)

    d = np.sqrt(np.clip(min_d2, 0.0, 2.0))
    return np.clip(1.0 - d * 0.94, 0.0, 1.0).astype(np.float32)


def smoothstep(e0: float, e1: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def pack_pseudo_volume(density_3d: np.ndarray, png_path: str) -> None:
    nx, ny, nz = density_3d.shape
    assert nx == 128 and ny == 128 and nz == 128
    clean = np.where(density_3d > 0.012, np.clip(density_3d, 0.0, 1.0), 0.0).astype(np.float32)

    # Top-down sky ambient occlusion transmittance (B channel)
    cumsum_top = np.cumsum(clean[:, :, ::-1], axis=2)[:, :, ::-1]
    sky_trans = np.exp(-cumsum_top * 0.16).astype(np.float32)

    # Slanted directional sun transmittance (G channel) for crisp sunlit billows & cool crevices
    sun_trans = np.ones_like(clean, dtype=np.float32)
    acc = np.zeros((nx, ny), dtype=np.float32)
    for z in range(nz - 1, -1, -1):
        acc = np.roll(acc, shift=(1, 1), axis=(0, 1)) * 0.955 + clean[:, :, z] * 0.25
        sun_trans[:, :, z] = np.exp(-acc)

    tiles = 16
    atlas = np.zeros((tiles * ny, tiles * nx, 4), dtype=np.float32)
    for z in range(nz):
        row = z // tiles
        col = z % tiles
        y0 = row * ny
        x0 = col * nx
        atlas[y0:y0 + ny, x0:x0 + nx, 0] = np.clip(clean[:, :, z].T, 0.0, 1.0)
        atlas[y0:y0 + ny, x0:x0 + nx, 1] = np.clip(sun_trans[:, :, z].T, 0.0, 1.0)
        atlas[y0:y0 + ny, x0:x0 + nx, 2] = np.clip(sky_trans[:, :, z].T, 0.0, 1.0)
        atlas[y0:y0 + ny, x0:x0 + nx, 3] = 1.0

    rgba_u8 = np.clip(atlas * 255.0 + 0.5, 0, 255).astype(np.uint8)
    Image.fromarray(rgba_u8, mode="RGBA").save(png_path, compress_level=4)
    active = int(np.count_nonzero(clean > 0.02))
    print(f"Saved {png_path} | active voxels: {active:,} / {128**3:,}")


def build_slide7_supercell_v2() -> np.ndarray:
    res = 128
    lin = np.linspace(-1.0, 1.0, res, dtype=np.float32)
    x, y, z = np.meshgrid(lin, lin, lin, indexing="ij")
    zn = (z + 1.0) * 0.5  # 0..1 bottom to top

    # Multi-scale cauliflower cumulus billow field + domain warp
    w_big = worley_billow_3d(res, 6, seed=101)
    w_med = worley_billow_3d(res, 12, seed=202)
    w_fine = worley_billow_3d(res, 22, seed=303)
    n_warp1 = value_noise_3d(res, 6, seed=404) - 0.5
    n_warp2 = value_noise_3d(res, 12, seed=505) - 0.5
    billow = 0.46 * w_big + 0.34 * w_med + 0.20 * w_fine

    # Domain-warped coordinates for organic turbulent displacement
    xw = x + 0.22 * n_warp1 + 0.09 * n_warp2
    yw = y + 0.18 * n_warp2
    zw = zn + 0.08 * n_warp1

    # 1. MASSIVE BILLOWING CUMULUS BASE BANK (hugs mountain ridge wide left-to-right)
    # Multi-tower cluster of overlapping turbulent cumulus domes (not one smooth ellipsoid!)
    towers = [
        (0.02, 0.00, 0.24, 0.34, 0.26, 0.22, 1.15),   # central giant peak turret
        (-0.32, 0.04, 0.20, 0.32, 0.24, 0.18, 0.98),  # left billowing shoulder
        (0.34, -0.03, 0.21, 0.30, 0.24, 0.19, 1.00),  # right billowing shoulder
        (-0.56, 0.05, 0.16, 0.26, 0.20, 0.14, 0.85),  # far-left flank
        (0.56, 0.02, 0.17, 0.26, 0.20, 0.14, 0.85),   # far-right flank
        (-0.14, -0.06, 0.34, 0.20, 0.18, 0.14, 0.92), # inner left rising cauliflower
        (0.16, 0.05, 0.36, 0.21, 0.18, 0.15, 0.95),   # inner right rising cauliflower
        (-0.42, 0.00, 0.36, 0.18, 0.16, 0.16, 0.78),  # left outer climbing plume
        (0.45, -0.02, 0.39, 0.19, 0.16, 0.17, 0.82),  # right outer climbing plume
    ]
    base_shape = np.zeros((res, res, res), dtype=np.float32)
    for cx, cy, cz, rx, ry, rz, amp in towers:
        d = np.sqrt(((xw - cx) / rx) ** 2 + ((yw - cy) / ry) ** 2 + ((zw - cz) / rz) ** 2)
        lobe = amp * smoothstep(1.18, 0.22, d)
        np.maximum(base_shape, lobe, out=base_shape)

    # Carve deep crisp cumulus cauliflower pockets into base
    base_density = np.clip((base_shape - (1.0 - billow) * 0.52) * 1.85, 0.0, 1.0)
    # Taper bottom softly so cloud sits naturally over mountain ridge without flat cut
    base_density *= smoothstep(0.03, 0.14, zn)

    # 2. TURBULENT CENTRAL UPDRAFT COLUMN (pinched slightly in middle, flaring into anvil top)
    # Slight organic S-curve + billowing cauliflower sides (zero smooth rubber pipe!)
    col_x = xw - 0.04 * np.sin(zn * 7.0)
    col_y = yw
    col_r = np.sqrt(col_x * col_x + (col_y * 1.15) ** 2)
    # Hourglass profile: wider at base (0.20), pinched waist at z=0.58 (0.095), flaring at z=0.80 (0.24)
    waist = 0.095 + 0.13 * np.abs(zn - 0.58) ** 1.35 + 0.16 * smoothstep(0.68, 0.86, zn)
    col_env = smoothstep(waist * 1.45, waist * 0.35, col_r) * smoothstep(0.32, 0.44, zn) * smoothstep(0.92, 0.80, zn)
    col_density = np.clip((col_env - (1.0 - billow) * 0.42) * 1.9, 0.0, 1.0)

    # 3. SWEEPING FIBROUS SPIRAL CIRRUS VORTEX HALO (@maxvoao Slide 7 signature!)
    # Wide sweeping upper canopy (z=0.66..0.94) with streaky spiral filaments + open sky eyes at left/right mid-height!
    r_horiz = np.sqrt((xw * 0.92) ** 2 + (yw * 1.25) ** 2)
    theta = np.arctan2(yw * 1.25, xw * 0.92)
    # Spiral shear streaks: stretched along rotational flow!
    spiral_phase = theta * 3.0 + r_horiz * 9.5 + n_warp1 * 3.2
    streaks1 = 0.5 + 0.5 * np.sin(spiral_phase * 2.2)
    streaks2 = 0.5 + 0.5 * np.cos(theta * 5.0 + r_horiz * 16.0 - n_warp2 * 4.0)
    fibrous = np.clip(0.55 * streaks1 + 0.45 * streaks2, 0.0, 1.0) * (0.45 + 0.55 * w_fine)

    # Sweeping curved vortex canopy arch: higher at center-top (z=0.84), curving down on outer flanks (z=0.60)
    arch_z = 0.85 - 0.24 * np.clip(r_horiz, 0.0, 0.95) ** 1.65
    vortex_slab = np.exp(-((zn - arch_z) / (0.095 + 0.05 * r_horiz)) ** 2)
    # Radial sweep out to r=0.88, with wispy torn outer fringes (NO solid donut!)
    vortex_radial = smoothstep(0.94, 0.52, r_horiz) * smoothstep(0.05, 0.22, r_horiz)
    # Carve two dramatic open blue-sky eyes flanking the central stem (exact 07.jpg silhouette!)
    eye_l = np.sqrt(((x + 0.34) / 0.24) ** 2 + ((zn - 0.62) / 0.14) ** 2 + (y / 0.55) ** 2)
    eye_r = np.sqrt(((x - 0.34) / 0.24) ** 2 + ((zn - 0.62) / 0.14) ** 2 + (y / 0.55) ** 2)
    eye_carve = smoothstep(0.65, 1.15, eye_l) * smoothstep(0.65, 1.15, eye_r)

    cirrus_density = np.clip(vortex_slab * vortex_radial * (0.25 + 0.95 * fibrous) * 1.15, 0.0, 0.88)
    # Apply subtle sky eye carve to lower part of vortex while keeping top crown sweeping across
    cirrus_density *= (0.20 + 0.80 * eye_carve)

    # Combine all 3 structures cleanly
    total = np.maximum(base_density, col_density)
    total = np.clip(total + cirrus_density * (1.0 - 0.55 * total), 0.0, 1.0)

    # Strict 6-face border fade so zero box seams ever appear
    edge_x = smoothstep(0.96, 0.78, np.abs(x))
    edge_y = smoothstep(0.96, 0.72, np.abs(y))
    edge_z = smoothstep(0.02, 0.10, zn) * smoothstep(0.98, 0.88, zn)
    total *= edge_x * edge_y * edge_z
    return total.astype(np.float32)


def build_slide1_ribbon_v2() -> np.ndarray:
    """Soft, billowing multi-lobe cumulus crescent ribbon with generous zero-density margins."""
    res = 128
    lin = np.linspace(-1.0, 1.0, res, dtype=np.float32)
    x, y, z = np.meshgrid(lin, lin, lin, indexing="ij")

    w1 = worley_billow_3d(res, 6, seed=701)
    w2 = worley_billow_3d(res, 12, seed=802)
    w3 = worley_billow_3d(res, 20, seed=903)
    warp = value_noise_3d(res, 6, seed=955) - 0.5
    billow = 0.48 * w1 + 0.32 * w2 + 0.20 * w3

    xw = x + 0.16 * warp
    yw = y + 0.14 * warp
    zw = z + 0.14 * warp

    # Gentle organic crescent arc hugging lower inner ring curvature
    # Centerline bends upward as |x| grows: z_arc = -0.35 + 0.65 * x^2
    z_arc = -0.32 + 0.62 * (xw * xw)
    dz = (zw - z_arc) / (0.28 - 0.08 * np.abs(xw))
    dy = yw / 0.34
    dx_taper = smoothstep(0.86, 0.42, np.abs(xw))

    tube_r = np.sqrt(dz * dz + dy * dy)
    env = smoothstep(1.05, 0.15, tube_r) * dx_taper

    # Erode edges softly with cauliflower billow noise for fluffy cumulus silhouette
    density = np.clip((env - (1.0 - billow) * 0.46) * 1.55, 0.0, 0.92)

    # Strict 6-face border fade
    edge = (
        smoothstep(0.92, 0.72, np.abs(x))
        * smoothstep(0.92, 0.70, np.abs(y))
        * smoothstep(0.92, 0.72, np.abs(z))
    )
    return (density * edge).astype(np.float32)


if __name__ == "__main__":
    t0 = time.time()
    print("[1/2] Generating Slide 7 V2 Supercell Anvil + Spiral Cirrus Vortex...")
    vol7 = build_slide7_supercell_v2()
    pack_pseudo_volume(vol7, os.path.join(OUT_DIR, "T_Cloud_Slide7_Anvil_V2.png"))

    print("[2/2] Generating Slide 1 V2 Soft Crescent Cloud Ribbon...")
    vol1 = build_slide1_ribbon_v2()
    pack_pseudo_volume(vol1, os.path.join(OUT_DIR, "T_Cloud_Slide1_Ribbon_V2.png"))
    print(f"Done in {time.time() - t0:.2f}s")
