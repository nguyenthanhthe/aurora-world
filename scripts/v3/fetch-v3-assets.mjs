#!/usr/bin/env node
/**
 * Fetches real CC0 Poly Haven 1K HDRIs, 2K photo-scanned cliff/basalt/moss PBR maps,
 * and 1K photogrammetry 3D models (rock_moss_set_01, fir_tree_01) for Aurora Passage V3.
 * All assets are CC0 (Public Domain) and bundled locally under public/assets/v3/ — zero runtime CDN.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const V3_DIR = path.join(ROOT, 'public/assets/v3');
const SCRATCH_DIR = path.join(ROOT, 'scripts/v3/.polyhaven_cache');

const HDRIS = [
  { id: 'overcast_soil_puresky', out: 'hdri/overcast_passage.hdr', res: '1k' },
  { id: 'kloofendal_48d_partly_cloudy_puresky', out: 'hdri/alpine_noon.hdr', res: '1k' },
  { id: 'belfast_sunset_puresky', out: 'hdri/golden_karst.hdr', res: '1k' },
  { id: 'rogland_clear_night', out: 'hdri/aurora_night.hdr', res: '1k' },
];

const TEXTURES = [
  { id: 'rock_face_03', prefix: 'textures/basalt', res: '2k' },
  { id: 'aerial_rocks_04', prefix: 'textures/karst', res: '2k' },
  { id: 'aerial_grass_rock', prefix: 'textures/moss', res: '2k' },
];

const MODELS = [
  { id: 'rock_moss_set_01', res: '1k' },
  { id: 'fir_tree_01', res: '1k' },
];

async function ensureDir(dir) {
  await fs.mkdir(dir, { recursive: true });
}

async function fetchJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'AuroraWorldV3/1.0' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

async function downloadFile(url, dest) {
  try {
    const st = await fs.stat(dest);
    if (st.size > 1024) {
      console.log(`  [cached] ${path.relative(ROOT, dest)} (${Math.round(st.size / 1024)} KB)`);
      return;
    }
  } catch {
    // not cached yet
  }
  await ensureDir(path.dirname(dest));
  const res = await fetch(url, { headers: { 'User-Agent': 'AuroraWorldV3/1.0' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} downloading ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  await fs.writeFile(dest, buf);
  console.log(`  [saved]  ${path.relative(ROOT, dest)} (${Math.round(buf.length / 1024)} KB)`);
}

function pickUrl(mapObj, res) {
  if (!mapObj) return null;
  const r = mapObj[res] || mapObj['2k'] || mapObj['1k'];
  if (!r) return null;
  if (r.jpg?.url) return { url: r.jpg.url, ext: '.jpg' };
  if (r.png?.url) return { url: r.png.url, ext: '.png' };
  return null;
}

async function fetchHdris() {
  console.log('=== Fetching CC0 Poly Haven HDRIs ===');
  for (const h of HDRIS) {
    const files = await fetchJson(`https://api.polyhaven.com/files/${h.id}`);
    const entry = files.hdri?.[h.res]?.hdr || files.hdri?.['1k']?.hdr || files.hdri?.['2k']?.hdr;
    if (!entry?.url) throw new Error(`No HDR found for ${h.id}`);
    await downloadFile(entry.url, path.join(V3_DIR, h.out));
  }
}

async function fetchTextures() {
  console.log('=== Fetching CC0 Poly Haven 2K PBR Textures ===');
  for (const t of TEXTURES) {
    const files = await fetchJson(`https://api.polyhaven.com/files/${t.id}`);
    const diff = pickUrl(files.Diffuse || files.diff, t.res);
    const nor = pickUrl(files.nor_gl, t.res);
    const arm = pickUrl(files.arm, t.res);
    const rough = pickUrl(files.Rough || files.rough, t.res);
    if (!diff || !nor) {
      throw new Error(`Missing diff/nor_gl for ${t.id}: keys=${Object.keys(files).join(',')}`);
    }
    await downloadFile(diff.url, path.join(V3_DIR, `${t.prefix}_diff${diff.ext}`));
    await downloadFile(nor.url, path.join(V3_DIR, `${t.prefix}_nor${nor.ext}`));
    if (arm) {
      await downloadFile(arm.url, path.join(V3_DIR, `${t.prefix}_arm${arm.ext}`));
    } else if (rough) {
      await downloadFile(rough.url, path.join(V3_DIR, `${t.prefix}_rough${rough.ext}`));
    }
  }
}

async function fetchModels() {
  console.log('=== Fetching CC0 Poly Haven Photogrammetry Models (for Blender V3 Repack) ===');
  for (const m of MODELS) {
    const files = await fetchJson(`https://api.polyhaven.com/files/${m.id}`);
    const gltfEntry = files.gltf?.[m.res]?.gltf || files.gltf?.['1k']?.gltf;
    if (!gltfEntry?.url) throw new Error(`No gltf found for ${m.id}`);
    const modelDir = path.join(SCRATCH_DIR, m.id);
    await ensureDir(modelDir);
    const mainName = path.basename(new URL(gltfEntry.url).pathname);
    await downloadFile(gltfEntry.url, path.join(modelDir, mainName));
    if (gltfEntry.include) {
      for (const [relPath, info] of Object.entries(gltfEntry.include)) {
        if (info?.url) {
          await downloadFile(info.url, path.join(modelDir, relPath));
        }
      }
    }
  }
}

async function main() {
  await ensureDir(V3_DIR);
  await ensureDir(SCRATCH_DIR);
  await fetchHdris();
  await fetchTextures();
  await fetchModels();
  console.log('=== All Poly Haven V3 CC0 Assets Ready ===');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
