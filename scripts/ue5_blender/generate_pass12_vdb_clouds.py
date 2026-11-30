"""
Pass 12 High-Resolution 256^3 Sparse OpenVDB Cloud Generator for UE 5.8 HeterogeneousVolume.
Generates 4 native .vdb files using Blender 5.3's built-in `openvdb` module:
  1. VDB_Slide7_CumulusCrown_256.vdb   — Towering cauliflower cumulus crown + pinched central funnel
  2. VDB_Slide7_CirrusVortex_256.vdb   — Sweeping fibrous spiral cirrus halo with TWO open sky eyes
  3. VDB_Slide1_RingWaterfall_256.vdb  — Tumbling cumulus cloud cascade hugging Slide 1 inner rings
  4. VDB_Slide1_ValleyCloudSea_256.vdb — Deep layered cumulus sea bank in distant Slide 1 aperture

Run headless:
  "D:\\Project\\android-device\\tools\\blender\\blender.exe" -b -P "d:\\Project\\aurora-world\\scripts\\ue5_blender\\generate_pass12_vdb_clouds.py"
"""

from __future__ import annotations

import gc
import os
import time

import numpy as np
import openvdb as vdb

OUT_DIR = r"E:\UnrealProjects\AuroraWorldUE5 5.8\ImportFromBlender\StudioHero\VDB_Pass12"
os.makedirs(OUT_DIR, exist_ok=True)


def smoothstep(e0: float, e1: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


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


def worley_billow_3d(res: int, cells: int, seed: int, chunk_x: int = 32) -> np.ndarray:
    """Memory-frugal 3D Worley F1 billow noise (1 - F1) computed in X chunks."""
    rng = np.random.default_rng(seed)
    pts = rng.random((cells, cells, cells, 3), dtype=np.float32)
    lin = np.linspace(0.0, cells, res, endpoint=False, dtype=np.float32)
    out = np.empty((res, res, res), dtype=np.float32)

    gy_full, gz_full = np.meshgrid(lin, lin, indexing="ij")
    iy_full = np.floor(gy_full).astype(np.int32)
    iz_full = np.floor(gz_full).astype(np.int32)
    fy_full = gy_full - iy_full
    fz_full = gz_full - iz_full

    for x0 in range(0, res, chunk_x):
        x1 = min(res, x0 + chunk_x)
        cx = x1 - x0
        gx = lin[x0:x1, None, None]
        ix = np.floor(gx).astype(np.int32)
        fx = gx - ix

        iy = iy_full[None, :, :]
        iz = iz_full[None, :, :]
        fy = fy_full[None, :, :]
        fz = fz_full[None, :, :]

        min_d2 = np.full((cx, res, res), 10.0, dtype=np.float32)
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
        out[x0:x1] = np.clip(1.0 - d * 0.92, 0.0, 1.0)

    return out


def write_vdb(density_3d: np.ndarray, vdb_path: str, prune_tol: float = 0.015) -> None:
    clean = np.where(density_3d > prune_tol, np.clip(density_3d, 0.0, 1.0), 0.0).astype(np.float32)
    grid = vdb.FloatGrid()
    grid.name = "density"
    grid.copyFromArray(clean)
    grid.prune(prune_tol)
    vdb.write(vdb_path, grids=[grid])
    mb = os.path.getsize(vdb_path) / (1024.0 * 1024.0)
    print(f"[VDB] {vdb_path} | active={grid.activeVoxelCount():,} | size={mb:.2f} MB")


def build_slide7_cumulus_crown(res: int = 256) -> np.ndarray:
    """Towering cauliflower cumulus ridge bank + pinched twisting central updraft stem."""
    lin = np.linspace(-1.0, 1.0, res, dtype=np.float32)
    x, y, z = np.meshgrid(lin, lin, lin, indexing="ij")
    zn = (z + 1.0) * 0.5  # 0..1 bottom to top

    w_big = worley_billow_3d(res, 6, seed=111)
    w_med = worley_billow_3d(res, 13, seed=222)
    w_fine = worley_billow_3d(res, 26, seed=333)
    w_micro = worley_billow_3d(res, 44, seed=444)
    n1 = value_noise_3d(res, 7, seed=555) - 0.5
    n2 = value_noise_3d(res, 15, seed=666) - 0.5

    billow = 0.40 * w_big + 0.30 * w_med + 0.20 * w_fine + 0.10 * w_micro
    del w_big, w_med, w_fine, w_micro

    xw = x + 0.20 * n1 + 0.08 * n2
    yw = y + 0.16 * n2
    zw = zn + 0.08 * n1

    # Clustered cumulus turrets along mountain spine (x wide, y moderate depth, z bottom half -> upper stem)
    turrets = [
        (0.00, 0.00, 0.26, 0.28, 0.24, 0.24, 1.15),
        (-0.24, 0.04, 0.24, 0.25, 0.22, 0.20, 1.05),
        (0.26, -0.03, 0.25, 0.25, 0.22, 0.21, 1.06),
        (-0.48, 0.05, 0.19, 0.24, 0.20, 0.16, 0.92),
        (0.49, 0.02, 0.20, 0.24, 0.20, 0.17, 0.94),
        (-0.68, 0.03, 0.14, 0.20, 0.18, 0.12, 0.78),
        (0.69, -0.02, 0.15, 0.20, 0.18, 0.13, 0.80),
        (-0.12, -0.05, 0.39, 0.17, 0.16, 0.16, 0.96),
        (0.14, 0.04, 0.41, 0.18, 0.16, 0.17, 0.98),
        (-0.36, -0.02, 0.36, 0.17, 0.15, 0.15, 0.85),
        (0.38, 0.03, 0.37, 0.17, 0.15, 0.15, 0.85),
    ]
    base_shape = np.zeros((res, res, res), dtype=np.float32)
    for cx, cy, cz, rx, ry, rz, amp in turrets:
        d = np.sqrt(((xw - cx) / rx) ** 2 + ((yw - cy) / ry) ** 2 + ((zw - cz) / rz) ** 2)
        lobe = amp * smoothstep(1.16, 0.22, d)
        np.maximum(base_shape, lobe, out=base_shape)

    base_density = np.clip((base_shape - (1.0 - billow) * 0.48) * 1.95, 0.0, 1.0)
    base_density *= smoothstep(0.03, 0.12, zn)

    # Pinched twisting central updraft column rising from z=0.35 to z=0.92
    twist_x = xw - 0.045 * np.sin(zn * 9.0) + 0.025 * np.cos(zn * 15.0)
    twist_y = yw + 0.035 * np.cos(zn * 8.0)
    col_r = np.sqrt(twist_x * twist_x + (twist_y * 1.15) ** 2)
    waist = 0.075 + 0.11 * np.abs(zn - 0.62) ** 1.35 + 0.22 * smoothstep(0.74, 0.93, zn)
    col_env = smoothstep(waist * 1.48, waist * 0.32, col_r) * smoothstep(0.30, 0.44, zn) * smoothstep(0.97, 0.84, zn)
    col_density = np.clip((col_env - (1.0 - billow) * 0.42) * 2.0, 0.0, 1.0)

    total = np.maximum(base_density, col_density)
    edge = smoothstep(0.97, 0.84, np.abs(x)) * smoothstep(0.96, 0.78, np.abs(y)) * smoothstep(0.02, 0.09, zn) * smoothstep(0.98, 0.90, zn)
    return (total * edge).astype(np.float32)


def build_slide7_cirrus_vortex(res: int = 256) -> np.ndarray:
    """Massive swirling spiral cirrus vortex canopy with TWO clear blue-sky eye cutouts."""
    lin = np.linspace(-1.0, 1.0, res, dtype=np.float32)
    x, y, z = np.meshgrid(lin, lin, lin, indexing="ij")
    zn = (z + 1.0) * 0.5

    w_med = worley_billow_3d(res, 12, seed=701)
    w_fine = worley_billow_3d(res, 28, seed=702)
    n1 = value_noise_3d(res, 8, seed=703) - 0.5
    n2 = value_noise_3d(res, 18, seed=704) - 0.5

    xw = x + 0.18 * n1 + 0.07 * n2
    yw = y + 0.18 * n2
    r_horiz = np.sqrt((xw * 0.95) ** 2 + (yw * 1.12) ** 2)
    theta = np.arctan2(yw * 1.12, xw * 0.95)

    # Logarithmic spiral wind-sheared cirrus filaments
    spiral1 = 0.5 + 0.5 * np.sin(theta * 4.0 + r_horiz * 13.0 + n1 * 4.5)
    spiral2 = 0.5 + 0.5 * np.cos(theta * 7.0 + r_horiz * 22.0 - n2 * 5.0)
    spiral3 = 0.5 + 0.5 * np.sin(theta * 2.0 + r_horiz * 7.5 + n1 * 2.5)
    filaments = np.clip(0.42 * spiral1 + 0.34 * spiral2 + 0.24 * spiral3, 0.0, 1.0)
    filaments *= (0.45 + 0.55 * w_fine) * (0.55 + 0.45 * w_med)
    del w_med, w_fine

    # Curved vortex canopy dome: high center anvil (zn~0.68), sweeping outer wings curving down (zn~0.38)
    dome_z = 0.70 - 0.32 * np.clip(r_horiz, 0.0, 0.96) ** 1.55
    slab = np.exp(-((zn - dome_z) / (0.12 + 0.06 * r_horiz)) ** 2)
    radial = smoothstep(0.96, 0.58, r_horiz) * smoothstep(0.03, 0.18, r_horiz)

    # Secondary lower spiral rim ribbon curling under the eyes
    rim_ring = np.exp(-((r_horiz - 0.64) / 0.20) ** 2) * np.exp(-((zn - 0.42) / 0.14) ** 2)

    density = np.clip((slab * radial * 1.15 + rim_ring * 0.55) * (0.28 + 0.95 * filaments), 0.0, 0.95)

    # Carve TWO dramatic open blue-sky eyes left & right of central funnel!
    eye_l = np.sqrt(((x + 0.36) / 0.25) ** 2 + ((zn - 0.44) / 0.20) ** 2 + (y / 0.65) ** 2)
    eye_r = np.sqrt(((x - 0.36) / 0.25) ** 2 + ((zn - 0.44) / 0.20) ** 2 + (y / 0.65) ** 2)
    eye_mask = smoothstep(0.55, 1.08, eye_l) * smoothstep(0.55, 1.08, eye_r)
    density *= (0.04 + 0.96 * eye_mask)

    # Central stem anchor core so vortex connects seamlessly to cumulus column
    stem_core = smoothstep(0.22, 0.06, r_horiz) * smoothstep(0.15, 0.45, zn) * smoothstep(0.88, 0.60, zn)
    density = np.maximum(density, stem_core * (0.55 + 0.45 * filaments) * 0.85)

    edge = smoothstep(0.97, 0.82, np.abs(x)) * smoothstep(0.97, 0.82, np.abs(y)) * smoothstep(0.03, 0.12, zn) * smoothstep(0.97, 0.86, zn)
    return (density * edge).astype(np.float32)


def build_slide1_ring_waterfall(res: int = 256) -> np.ndarray:
    """Tumbling cauliflower cumulus cascade curling along inner arc of Slide 1 karst rings."""
    lin = np.linspace(-1.0, 1.0, res, dtype=np.float32)
    x, y, z = np.meshgrid(lin, lin, lin, indexing="ij")

    w1 = worley_billow_3d(res, 6, seed=811)
    w2 = worley_billow_3d(res, 14, seed=822)
    w3 = worley_billow_3d(res, 28, seed=833)
    n1 = value_noise_3d(res, 7, seed=844) - 0.5
    n2 = value_noise_3d(res, 16, seed=855) - 0.5
    billow = 0.44 * w1 + 0.34 * w2 + 0.22 * w3
    del w1, w2, w3

    xw = x + 0.16 * n1 + 0.07 * n2
    yw = y + 0.14 * n2
    zw = z + 0.15 * n1

    # Sweeping U-arc matching lower half of circular ring wall
    z_arc = -0.34 + 0.72 * (xw * xw)
    dz = (zw - z_arc) / (0.26 - 0.06 * np.abs(xw))
    dy = yw / 0.34
    dx_taper = smoothstep(0.90, 0.48, np.abs(xw))

    tube_r = np.sqrt(dz * dz + dy * dy)
    env = smoothstep(1.08, 0.15, tube_r) * dx_taper
    density = np.clip((env - (1.0 - billow) * 0.44) * 1.85, 0.0, 1.0)

    edge = smoothstep(0.94, 0.76, np.abs(x)) * smoothstep(0.94, 0.76, np.abs(y)) * smoothstep(0.94, 0.76, np.abs(z))
    return (density * edge).astype(np.float32)


def build_slide1_valley_cloud_sea(res: int = 256) -> np.ndarray:
    """Deep cumulus cloud sea rising in distant Slide 1 karst ring aperture."""
    lin = np.linspace(-1.0, 1.0, res, dtype=np.float32)
    x, y, z = np.meshgrid(lin, lin, lin, indexing="ij")
    zn = (z + 1.0) * 0.5

    w1 = worley_billow_3d(res, 5, seed=911)
    w2 = worley_billow_3d(res, 12, seed=922)
    w3 = worley_billow_3d(res, 24, seed=933)
    n1 = value_noise_3d(res, 6, seed=944) - 0.5
    billow = 0.45 * w1 + 0.33 * w2 + 0.22 * w3
    del w1, w2, w3

    xw = x + 0.18 * n1
    yw = y + 0.15 * n1
    zw = zn + 0.08 * n1

    puffs = [
        (0.0, 0.0, 0.36, 0.55, 0.45, 0.32, 1.10),
        (-0.35, 0.05, 0.44, 0.35, 0.35, 0.28, 1.00),
        (0.36, -0.04, 0.46, 0.36, 0.35, 0.30, 1.02),
        (-0.18, 0.12, 0.58, 0.28, 0.28, 0.22, 0.90),
        (0.22, -0.08, 0.62, 0.28, 0.28, 0.22, 0.92),
    ]
    shape = np.zeros((res, res, res), dtype=np.float32)
    for cx, cy, cz, rx, ry, rz, amp in puffs:
        d = np.sqrt(((xw - cx) / rx) ** 2 + ((yw - cy) / ry) ** 2 + ((zw - cz) / rz) ** 2)
        np.maximum(shape, amp * smoothstep(1.12, 0.20, d), out=shape)

    density = np.clip((shape - (1.0 - billow) * 0.46) * 1.85, 0.0, 1.0)
    edge = smoothstep(0.95, 0.78, np.abs(x)) * smoothstep(0.95, 0.78, np.abs(y)) * smoothstep(0.03, 0.12, zn) * smoothstep(0.96, 0.84, zn)
    return (density * edge).astype(np.float32)


def main() -> None:
    t0 = time.time()

    print("[1/4] Generating 256^3 VDB_Slide7_CumulusCrown_256.vdb ...")
    write_vdb(build_slide7_cumulus_crown(256), os.path.join(OUT_DIR, "VDB_Slide7_CumulusCrown_256.vdb"))
    gc.collect()

    print("[2/4] Generating 256^3 VDB_Slide7_CirrusVortex_256.vdb ...")
    write_vdb(build_slide7_cirrus_vortex(256), os.path.join(OUT_DIR, "VDB_Slide7_CirrusVortex_256.vdb"))
    gc.collect()

    print("[3/4] Generating 256^3 VDB_Slide1_RingWaterfall_256.vdb ...")
    write_vdb(build_slide1_ring_waterfall(256), os.path.join(OUT_DIR, "VDB_Slide1_RingWaterfall_256.vdb"))
    gc.collect()

    print("[4/4] Generating 256^3 VDB_Slide1_ValleyCloudSea_256.vdb ...")
    write_vdb(build_slide1_valley_cloud_sea(256), os.path.join(OUT_DIR, "VDB_Slide1_ValleyCloudSea_256.vdb"))
    gc.collect()

    print(f"[Pass12 OpenVDB] All 4 256^3 VDB volumes generated in {time.time() - t0:.2f}s")


if __name__ == "__main__":
    main()
