"""
Fetch login-less Poly Haven CC0 2K PBR PNGs (with DirectX nor_dx normals) and
CC0 photogrammetry rock/boulder models into:
  E:\\UnrealProjects\\AuroraWorldUE5 5.8\\ImportFromBlender\\AuroraEndless\\

Also writes asset_manifest.json for deterministic UE 5.8 Interchange import.
"""

from __future__ import annotations

import json
import os
import urllib.request
from pathlib import Path
from typing import Any

UE_STAGE_DIR = Path(r"E:\UnrealProjects\AuroraWorldUE5 5.8\ImportFromBlender\AuroraEndless")
TEXTURES_DIR = UE_STAGE_DIR / "Textures"
NATURE_CACHE_DIR = Path(__file__).resolve().parent / ".cc0_cache" / "models"
USER_AGENT = "EndlessAuroraWorldUE5/1.0"

PBR_TEXTURE_SPECS = [
    {"id": "cliff_side", "alias": "basalt_cliff", "res": "2k", "max_size": 2048},
    {"id": "marble_cliff_01", "alias": "striated_limestone", "res": "2k", "max_size": 2048},
    {"id": "aerial_grass_rock", "alias": "alpine_moss_grass", "res": "2k", "max_size": 2048},
    {"id": "snow_02", "alias": "wind_snow", "res": "2k", "max_size": 2048},
    {"id": "rock_boulder_dry", "alias": "micro_rock_detail", "res": "1k", "max_size": 1024},
]

MODEL_SPECS = [
    {"id": "boulder_01", "alias": "ph_boulder_01", "res": "1k"},
    {"id": "rock_moss_set_01", "alias": "ph_rock_moss_set_01", "res": "1k"},
    {"id": "coastal_cliff_01", "alias": "ph_coastal_cliff_01", "res": "1k"},
]


def fetch_json(url: str) -> dict[str, Any]:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def download_file(url: str, dst: Path) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    if dst.exists() and dst.stat().st_size > 1024:
        return
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=60) as resp:
        data = resp.read()
    dst.write_bytes(data)


def pick_channel_file(files_dict: dict[str, Any], channel: str, res: str) -> tuple[str, str] | None:
    if channel not in files_dict:
        return None
    res_map = files_dict[channel]
    chosen_res = res if res in res_map else ("2k" if "2k" in res_map else ("1k" if "1k" in res_map else next(iter(res_map))))
    fmt_map = res_map[chosen_res]
    for fmt in ("png", "jpg"):
        if fmt in fmt_map and "url" in fmt_map[fmt]:
            return fmt_map[fmt]["url"], fmt
    return None


def fetch_pbr_textures() -> list[dict[str, Any]]:
    TEXTURES_DIR.mkdir(parents=True, exist_ok=True)
    manifest_textures: list[dict[str, Any]] = []

    for spec in PBR_TEXTURE_SPECS:
        aid = spec["id"]
        alias = spec["alias"]
        res = spec["res"]
        max_size = spec["max_size"]
        files_dict = fetch_json(f"https://api.polyhaven.com/files/{aid}")

        channels = [
            ("Diffuse", "diff", True, False, False),
            ("nor_dx", "nor", False, True, False),
            ("Rough", "rough", False, False, False),
        ]
        for ph_key, suffix, srgb, is_normal, default_flip in channels:
            picked = pick_channel_file(files_dict, ph_key, res)
            flip_green = default_flip
            if picked is None and ph_key == "nor_dx":
                picked = pick_channel_file(files_dict, "nor_gl", res)
                flip_green = True
            if picked is None:
                raise RuntimeError(f"Missing Poly Haven channel {ph_key} for {aid}")
            url, ext = picked
            out_name = f"T_{alias}_{suffix}.{ext}"
            out_path = TEXTURES_DIR / out_name
            download_file(url, out_path)
            print(f"[TEXTURE] {out_name} ({out_path.stat().st_size // 1024} KB)")
            manifest_textures.append(
                {
                    "asset_name": f"T_{alias}_{suffix}",
                    "file": str(out_path),
                    "srgb": srgb,
                    "is_normal": is_normal,
                    "flip_green": flip_green,
                    "max_size": max_size,
                }
            )

    # Copy/stage existing seamless water normal map from repo if available
    repo_water_nor = Path(__file__).resolve().parents[2] / "public" / "assets" / "textures" / "water_normal.jpg"
    if repo_water_nor.exists():
        dst_water = TEXTURES_DIR / "T_aurora_water_nor.jpg"
        dst_water.write_bytes(repo_water_nor.read_bytes())
        manifest_textures.append(
            {
                "asset_name": "T_aurora_water_nor",
                "file": str(dst_water),
                "srgb": False,
                "is_normal": True,
                "flip_green": False,
                "max_size": 1024,
            }
        )
        print(f"[TEXTURE] T_aurora_water_nor.jpg ({dst_water.stat().st_size // 1024} KB)")

    return manifest_textures


def fetch_photogrammetry_models() -> list[dict[str, Any]]:
    cached_models: list[dict[str, Any]] = []
    for spec in MODEL_SPECS:
        aid = spec["id"]
        alias = spec["alias"]
        res = spec["res"]
        files_dict = fetch_json(f"https://api.polyhaven.com/files/{aid}")
        gltf_entry = files_dict["gltf"][res]["gltf"]
        model_dir = NATURE_CACHE_DIR / alias
        model_dir.mkdir(parents=True, exist_ok=True)

        gltf_path = model_dir / f"{aid}.gltf"
        download_file(gltf_entry["url"], gltf_path)
        for rel_path, inc in gltf_entry.get("include", {}).items():
            download_file(inc["url"], model_dir / rel_path)
        print(f"[MODEL-CACHE] {alias} -> {gltf_path}")
        cached_models.append({"id": aid, "alias": alias, "gltf_path": str(gltf_path)})
    return cached_models


def main() -> None:
    UE_STAGE_DIR.mkdir(parents=True, exist_ok=True)
    textures = fetch_pbr_textures()
    cached_models = fetch_photogrammetry_models()

    manifest = {
        "textures": textures,
        "cached_cc0_models": cached_models,
        "meshes": [],
    }
    manifest_path = UE_STAGE_DIR / "asset_manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(f"[MANIFEST] Wrote {manifest_path} ({len(textures)} textures, {len(cached_models)} CC0 models)")


if __name__ == "__main__":
    main()
