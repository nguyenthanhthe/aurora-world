import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const TEXTURE_DIR = path.join(ROOT, 'public', 'assets', 'textures');
const MANIFEST_PATH = path.join(ROOT, 'public', 'assets', 'manifest.json');

const POLYHAVEN_SETS = [
  {
    slot: 'rock',
    candidates: ['aerial_rocks_02', 'rock_face_03', 'rock_wall_04', 'cracked_rock_wall'],
  },
  {
    slot: 'grass',
    candidates: ['aerial_grass_rock', 'coast_sand_rocks_02', 'forest_leaves_02', 'forrest_ground_01'],
  },
  {
    slot: 'snow',
    candidates: ['snow_02', 'snow_03', 'snow_field_aerial', 'dirty_snow'],
  },
];

const WATER_NORMAL_URL =
  'https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/textures/waternormals.jpg';

async function fetchJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'aurora-world-asset-fetcher/1.0' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

async function downloadFile(url, destPath) {
  const res = await fetch(url, { headers: { 'User-Agent': 'aurora-world-asset-fetcher/1.0' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} downloading ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  await fs.writeFile(destPath, buf);
  return buf.byteLength;
}

function pickUrl(channelObj) {
  if (!channelObj || typeof channelObj !== 'object') return null;
  const res1k = channelObj['1k'] || channelObj['2k'];
  if (!res1k) return null;
  if (res1k.jpg?.url) return res1k.jpg.url;
  if (res1k.png?.url) return res1k.png.url;
  return null;
}

async function fetchPolyHavenSlot(slot, candidates, allTextures) {
  const ordered = [...candidates];
  if (allTextures) {
    const keyword = slot === 'rock' ? 'rock' : slot === 'grass' ? 'grass' : 'snow';
    for (const key of Object.keys(allTextures)) {
      if (key.includes(keyword) && !ordered.includes(key)) {
        ordered.push(key);
        if (ordered.length >= 10) break;
      }
    }
  }

  for (const id of ordered) {
    try {
      const files = await fetchJson(`https://api.polyhaven.com/files/${id}`);
      const diffuseUrl = pickUrl(files.Diffuse);
      const normalUrl = pickUrl(files.nor_gl) || pickUrl(files.nor_dx);
      const roughUrl = pickUrl(files.Rough) || pickUrl(files.arm);

      if (!diffuseUrl || !normalUrl || !roughUrl) continue;

      const albedoPath = path.join(TEXTURE_DIR, `${slot}_albedo.jpg`);
      const normalPath = path.join(TEXTURE_DIR, `${slot}_normal.jpg`);
      const roughPath = path.join(TEXTURE_DIR, `${slot}_roughness.jpg`);

      const [b1, b2, b3] = await Promise.all([
        downloadFile(diffuseUrl, albedoPath),
        downloadFile(normalUrl, normalPath),
        downloadFile(roughUrl, roughPath),
      ]);
      const mb = ((b1 + b2 + b3) / (1024 * 1024)).toFixed(2);
      console.log(`✓ [${slot}] fetched CC0 Poly Haven "${id}" (${mb} MB)`);
      return {
        albedo: `assets/textures/${slot}_albedo.jpg`,
        normal: `assets/textures/${slot}_normal.jpg`,
        roughness: `assets/textures/${slot}_roughness.jpg`,
        bytes: b1 + b2 + b3,
      };
    } catch (err) {
      console.warn(`  skipping ${id}: ${err.message}`);
    }
  }
  return null;
}

async function main() {
  await fs.mkdir(TEXTURE_DIR, { recursive: true });

  let allTextures = null;
  try {
    allTextures = await fetchJson('https://api.polyhaven.com/assets?t=textures');
  } catch (err) {
    console.warn(`Poly Haven catalog index unavailable (${err.message}); trying curated IDs directly.`);
  }

  const manifest = JSON.parse(await fs.readFile(MANIFEST_PATH, 'utf8'));
  let totalBytes = 0;

  for (const { slot, candidates } of POLYHAVEN_SETS) {
    const result = await fetchPolyHavenSlot(slot, candidates, allTextures);
    if (result) {
      manifest.textures[slot] = {
        albedo: result.albedo,
        normal: result.normal,
        roughness: result.roughness,
      };
      totalBytes += result.bytes;
    } else {
      console.warn(`! [${slot}] fallback to procedural PBR at runtime`);
      delete manifest.textures[slot];
    }
  }

  try {
    const waterDest = path.join(TEXTURE_DIR, 'water_normal.jpg');
    const waterBytes = await downloadFile(WATER_NORMAL_URL, waterDest);
    manifest.textures.waterNormal = 'assets/textures/water_normal.jpg';
    totalBytes += waterBytes;
    console.log(`✓ [waterNormal] fetched Three.js waternormals.jpg (${(waterBytes / 1024).toFixed(0)} KB)`);
  } catch (err) {
    console.warn(`! [waterNormal] fallback to procedural water normal (${err.message})`);
    delete manifest.textures.waterNormal;
  }

  await fs.writeFile(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  console.log(`Total CC0 PBR texture pack: ${(totalBytes / (1024 * 1024)).toFixed(2)} MB`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
