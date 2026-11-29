import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const MODELS_DIR = path.join(ROOT, 'public', 'assets', 'models');
const MANIFEST_PATH = path.join(ROOT, 'public', 'assets', 'manifest.json');
const DEFAULT_BLENDER = 'D:\\Project\\android-device\\tools\\blender\\blender.exe';

export const BOULDER_SPECS = [
  {
    key: 'boulder_01',
    polyhavenId: 'boulder_01',
    targetTris: 900,
    preferNames: ['rock_PROXY_5m'],
    needsAoBake: false,
    tintRgb: null,
    seed: 101,
  },
  {
    key: 'boulder_moss_01',
    polyhavenId: 'rock_moss_set_01',
    targetTris: 850,
    preferNames: ['medium.001', 'modelShape.005', 'modelShape'],
    needsAoBake: true,
    tintRgb: null,
    seed: 202,
  },
  {
    key: 'boulder_moss_02',
    polyhavenId: 'rock_moss_set_02',
    targetTris: 850,
    preferNames: ['moss rock 12', 'low.004', 'moss rock'],
    needsAoBake: true,
    tintRgb: null,
    seed: 303,
  },
  {
    key: 'boulder_outcrop_01',
    polyhavenId: 'namaqualand_boulder_02',
    targetTris: 950,
    preferNames: ['boulder_02_5m'],
    needsAoBake: false,
    tintRgb: null,
    seed: 404,
  },
  {
    key: 'boulder_slate_01',
    polyhavenId: 'rock_07',
    targetTris: 800,
    preferNames: ['realCap_Model_3'],
    needsAoBake: false,
    tintRgb: null,
    seed: 505,
  },
  {
    key: 'boulder_basalt_01',
    polyhavenId: 'rock_09',
    targetTris: 800,
    preferNames: ['realCap_Model_1'],
    needsAoBake: false,
    tintRgb: [0.34, 0.36, 0.40],
    scaleZ: 1.7,
    seed: 606,
  },
];

function parseCliArgs(argv) {
  const args = { previewDir: null, only: null, skipBlender: false, writeManifest: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--preview' && argv[i + 1]) {
      args.previewDir = path.resolve(argv[++i]);
    } else if (a === '--only' && argv[i + 1]) {
      args.only = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
    } else if (a === '--skip-blender') {
      args.skipBlender = true;
    } else if (a === '--write-manifest') {
      args.writeManifest = true;
    }
  }
  return args;
}

async function fetchWithTimeout(url, timeoutMs = 15000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return res;
  } finally {
    clearTimeout(timer);
  }
}

async function downloadPolyHavenGltf1k(assetId, destDir) {
  const metaRes = await fetchWithTimeout(`https://api.polyhaven.com/files/${assetId}`);
  const meta = await metaRes.json();
  const gltfEntry = meta?.gltf?.['1k']?.gltf;
  if (!gltfEntry?.url) {
    throw new Error(`No 1k gltf entry for ${assetId}`);
  }
  await fs.mkdir(destDir, { recursive: true });
  const gltfName = path.basename(new URL(gltfEntry.url).pathname);
  const gltfPath = path.join(destDir, gltfName);
  const gltfBuf = Buffer.from(await (await fetchWithTimeout(gltfEntry.url, 25000)).arrayBuffer());
  await fs.writeFile(gltfPath, gltfBuf);

  const include = gltfEntry.include ?? {};
  await Promise.all(
    Object.entries(include).map(async ([relPath, info]) => {
      if (!info?.url) return;
      const outPath = path.join(destDir, relPath);
      await fs.mkdir(path.dirname(outPath), { recursive: true });
      const data = Buffer.from(await (await fetchWithTimeout(info.url, 30000)).arrayBuffer());
      await fs.writeFile(outPath, data);
    })
  );
  return gltfPath;
}

function runBlender(blenderExe, pyScript, cfgPath) {
  const res = spawnSync(blenderExe, ['-b', '--python', pyScript, '--', cfgPath], {
    cwd: ROOT,
    stdio: 'inherit',
    windowsHide: true,
  });
  if (res.status !== 0) {
    throw new Error(`Blender exited with status ${res.status} on ${pyScript}`);
  }
}

export async function inspectBoulderGlb(glbPath) {
  const buf = await fs.readFile(glbPath);
  const magic = buf.readUInt32LE(0);
  const version = buf.readUInt32LE(4);
  if (magic !== 0x46546c67 || version !== 2) {
    throw new Error(`Invalid GLB header in ${glbPath}`);
  }
  const chunkLen = buf.readUInt32LE(12);
  const chunkType = buf.readUInt32LE(16);
  if (chunkType !== 0x4e4f534a) {
    throw new Error(`Missing JSON chunk in ${glbPath}`);
  }
  const gltf = JSON.parse(buf.subarray(20, 20 + chunkLen).toString('utf8'));
  const meshes = gltf.meshes ?? [];
  const primitiveCount = meshes.reduce((acc, m) => acc + (m.primitives?.length ?? 0), 0);
  let triCount = 0;
  for (const m of meshes) {
    for (const p of m.primitives ?? []) {
      const idxAcc = gltf.accessors?.[p.indices];
      if (idxAcc) triCount += Math.floor(idxAcc.count / 3);
    }
  }
  const materials = (gltf.materials ?? []).map((m) => ({
    name: m.name ?? 'unnamed',
    hasBaseColor: Boolean(m.pbrMetallicRoughness?.baseColorTexture),
    hasOrm: Boolean(m.pbrMetallicRoughness?.metallicRoughnessTexture),
    hasNormal: Boolean(m.normalTexture),
    hasOcclusion: Boolean(m.occlusionTexture),
  }));
  const images = (gltf.images ?? []).map((im) => ({
    mimeType: im.mimeType ?? null,
    uri: im.uri ?? null,
  }));
  const posAccessors = meshes.flatMap((m) =>
    (m.primitives ?? [])
      .map((p) => gltf.accessors?.[p.attributes?.POSITION])
      .filter((a) => a && Array.isArray(a.min) && Array.isArray(a.max))
  );
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const a of posAccessors) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], a.min[k]);
      max[k] = Math.max(max[k], a.max[k]);
    }
  }

  return {
    bytes: buf.byteLength,
    meshCount: meshes.length,
    primitiveCount,
    triCount,
    materials,
    images,
    extensionsRequired: gltf.extensionsRequired ?? [],
    bbox: { min, max },
  };
}

async function main() {
  const cli = parseCliArgs(process.argv.slice(2));
  const blenderExe = process.env.BLENDER_EXE || DEFAULT_BLENDER;
  await fs.mkdir(MODELS_DIR, { recursive: true });

  const tmpRoot = path.join(ROOT, '.m2-boulders-tmp');
  await fs.mkdir(tmpRoot, { recursive: true });
  const tmpDir = await fs.mkdtemp(path.join(tmpRoot, 'run-'));
  try {
    const selectedSpecs = cli.only
      ? BOULDER_SPECS.filter((s) => cli.only.includes(s.key))
      : BOULDER_SPECS;

    const resolvedBoulders = [];
    if (!cli.skipBlender) {
      for (const spec of selectedSpecs) {
        let source = 'procedural_fallback';
        let gltfPath = null;
        try {
          console.log(`[build-boulders] Fetching Poly Haven 1k: ${spec.polyhavenId} ...`);
          gltfPath = await downloadPolyHavenGltf1k(
            spec.polyhavenId,
            path.join(tmpDir, spec.polyhavenId)
          );
          source = 'polyhaven';
        } catch (err) {
          console.warn(
            `[build-boulders] Poly Haven fetch failed for ${spec.polyhavenId} (${err.message}); using Blender Voronoi fallback.`
          );
        }
        resolvedBoulders.push({ ...spec, source, gltfPath });
      }

      const cfgPath = path.join(tmpDir, 'blender_cfg.json');
      await fs.writeFile(
        cfgPath,
        JSON.stringify({
          modelsDir: MODELS_DIR,
          previewDir: cli.previewDir,
          only: cli.only,
          boulders: resolvedBoulders,
        }),
        'utf8'
      );
      runBlender(blenderExe, path.join(__dirname, 'blender', 'build_boulders.py'), cfgPath);
    }

    const summaryRows = [];
    for (const spec of selectedSpecs) {
      const glbPath = path.join(MODELS_DIR, `${spec.key}.glb`);
      const info = await inspectBoulderGlb(glbPath);
      if (info.extensionsRequired.includes('KHR_draco_mesh_compression')) {
        throw new Error(`${spec.key}.glb unexpectedly requires KHR_draco_mesh_compression`);
      }
      if (info.meshCount !== 1 || info.primitiveCount !== 1) {
        throw new Error(`${spec.key}.glb must have 1 mesh / 1 primitive`);
      }
      if (info.images.length < 2 || info.images.some((im) => im.uri || im.mimeType !== 'image/webp')) {
        throw new Error(`${spec.key}.glb must contain embedded image/webp textures only`);
      }
      const primary = info.materials[0];
      if (!primary || !primary.hasBaseColor || !primary.hasOrm || !primary.hasNormal || !primary.hasOcclusion) {
        throw new Error(`${spec.key}.glb missing ORM PBR/AO/Normal textures`);
      }
      const dx = info.bbox.max[0] - info.bbox.min[0];
      const dz = info.bbox.max[2] - info.bbox.min[2];
      const spanXZ = Math.max(dx, dz);
      const cx = 0.5 * (info.bbox.min[0] + info.bbox.max[0]);
      const cz = 0.5 * (info.bbox.min[2] + info.bbox.max[2]);
      if (spanXZ < 1.6 || spanXZ > 2.2 || Math.abs(info.bbox.min[1]) > 0.05 || Math.abs(cx) > 0.15 || Math.abs(cz) > 0.15) {
        throw new Error(
          `${spec.key}.glb bbox not normalized: spanXZ=${spanXZ.toFixed(2)}, minY=${info.bbox.min[1].toFixed(3)}, center=(${cx.toFixed(2)}, ${cz.toFixed(2)})`
        );
      }
      summaryRows.push({ key: spec.key, ...info });
    }

    if (cli.writeManifest || (!cli.skipBlender && !cli.only)) {
      const manifest = JSON.parse(await fs.readFile(MANIFEST_PATH, 'utf8'));
      manifest.models = manifest.models || {};
      manifest.models.boulders = BOULDER_SPECS.map((s) => `assets/models/${s.key}.glb`);
      await fs.writeFile(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    }

    console.log('\n=== M2 Boulder GLB Validation Summary ===');
    for (const row of summaryRows) {
      const kb = (row.bytes / 1024).toFixed(1);
      const bMin = row.bbox.min.map((v) => v.toFixed(2)).join(',');
      const bMax = row.bbox.max.map((v) => v.toFixed(2)).join(',');
      console.log(
        `  ${row.key.padEnd(20)} ${kb.padStart(7)} KB | tris=${String(row.triCount).padStart(4)} | bbox=[${bMin}]..[${bMax}]`
      );
    }
  } finally {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  }
}

const isEntry = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntry) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
