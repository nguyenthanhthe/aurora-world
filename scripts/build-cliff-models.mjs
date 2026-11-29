import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const MODELS_DIR = path.join(ROOT, 'public', 'assets', 'models');
const MANIFEST_PATH = path.join(ROOT, 'public', 'assets', 'manifest.json');
const DEFAULT_BLENDER = 'D:\\Project\\android-device\\tools\\blender\\blender.exe';

export const CLIFF_KEYS = [
  'genesis_ring_a',
  'genesis_ring_b',
  'cloudgate_amphitheater',
  'skywell_tiers',
  'titan_wall',
  'oculus_cavern',
  'horizon_ring',
  'basalt_mesa',
  'spire_ridge',
  'plateau_rim',
  'bay_overhang',
  'valley_rib',
  'window_monolith',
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

export async function inspectCliffGlb(glbPath) {
  const buf = await fs.readFile(glbPath);
  const magic = buf.readUInt32LE(0);
  const version = buf.readUInt32LE(4);
  if (magic !== 0x46546c67 || version !== 2) {
    throw new Error(`Invalid GLB header in ${glbPath}`);
  }
  const jsonLen = buf.readUInt32LE(12);
  const jsonType = buf.readUInt32LE(16);
  if (jsonType !== 0x4e4f534a) {
    throw new Error(`Missing JSON chunk in ${glbPath}`);
  }
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  const binHeaderOffset = 20 + jsonLen;
  let binBuf = null;
  if (binHeaderOffset + 8 <= buf.byteLength && buf.readUInt32LE(binHeaderOffset + 4) === 0x004e4942) {
    const binLen = buf.readUInt32LE(binHeaderOffset);
    binBuf = buf.subarray(binHeaderOffset + 8, binHeaderOffset + 8 + binLen);
  }

  const meshes = gltf.meshes ?? [];
  const primitiveCount = meshes.reduce((acc, m) => acc + (m.primitives?.length ?? 0), 0);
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

  // Compute minimum XY aperture radius in Y-up space for ring models
  let minApertureRadiusXY = Infinity;
  let triCount = 0;
  for (const m of meshes) {
    for (const p of m.primitives ?? []) {
      if (p.indices !== undefined) {
        const idxAcc = gltf.accessors?.[p.indices];
        if (idxAcc) triCount += Math.floor(idxAcc.count / 3);
      }
      const posAcc = gltf.accessors?.[p.attributes?.POSITION];
      if (!posAcc || !binBuf || posAcc.bufferView === undefined) continue;
      const bv = gltf.bufferViews[posAcc.bufferView];
      const baseOff = (bv.byteOffset ?? 0) + (posAcc.byteOffset ?? 0);
      const stride = bv.byteStride ?? 12;
      for (let i = 0; i < posAcc.count; i++) {
        const off = baseOff + i * stride;
        const x = binBuf.readFloatLE(off);
        const y = binBuf.readFloatLE(off + 4);
        const r = Math.hypot(x, y);
        if (r < minApertureRadiusXY) minApertureRadiusXY = r;
      }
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
    minApertureRadiusXY,
  };
}

async function main() {
  const cli = parseCliArgs(process.argv.slice(2));
  const blenderExe = process.env.BLENDER_EXE || DEFAULT_BLENDER;
  await fs.mkdir(MODELS_DIR, { recursive: true });

  const tmpRoot = path.join(ROOT, '.m2-cliffs-tmp');
  await fs.mkdir(tmpRoot, { recursive: true });
  const tmpDir = await fs.mkdtemp(path.join(tmpRoot, 'run-'));
  try {
    const cfgPath = path.join(tmpDir, 'blender_cfg.json');
    await fs.writeFile(
      cfgPath,
      JSON.stringify({
        modelsDir: MODELS_DIR,
        previewDir: cli.previewDir,
        only: cli.only,
      }),
      'utf8'
    );

    if (!cli.skipBlender) {
      runBlender(blenderExe, path.join(__dirname, 'blender', 'build_cliffs.py'), cfgPath);
    }

    const keysToValidate = cli.only ? CLIFF_KEYS.filter((k) => cli.only.includes(k)) : CLIFF_KEYS;
    const summaryRows = [];
    for (const key of keysToValidate) {
      const glbPath = path.join(MODELS_DIR, `cliff_${key}.glb`);
      const info = await inspectCliffGlb(glbPath);
      if (info.extensionsRequired.includes('KHR_draco_mesh_compression')) {
        throw new Error(`cliff_${key}.glb unexpectedly requires KHR_draco_mesh_compression`);
      }
      if (info.meshCount !== 1 || info.primitiveCount !== 1) {
        throw new Error(`cliff_${key}.glb must have 1 mesh / 1 primitive (got ${info.meshCount}/${info.primitiveCount})`);
      }
      if (info.images.length < 2 || info.images.some((im) => im.uri || im.mimeType !== 'image/webp')) {
        throw new Error(`cliff_${key}.glb must contain embedded image/webp textures only`);
      }
      const primary = info.materials[0];
      if (!primary || !primary.hasBaseColor || !primary.hasOrm || !primary.hasNormal || !primary.hasOcclusion) {
        throw new Error(`cliff_${key}.glb missing ORM PBR/AO/Normal textures`);
      }
      if ((key === 'genesis_ring_a' || key === 'genesis_ring_b') && info.minApertureRadiusXY < 266.0) {
        throw new Error(
          `cliff_${key}.glb inner aperture ${info.minApertureRadiusXY.toFixed(2)}m < 266.0m`
        );
      }
      summaryRows.push({ key, ...info });
    }

    if (cli.writeManifest || (!cli.skipBlender && !cli.only)) {
      const manifest = JSON.parse(await fs.readFile(MANIFEST_PATH, 'utf8'));
      manifest.models = manifest.models || {};
      manifest.models.cliff_rings = Object.fromEntries(
        CLIFF_KEYS.map((k) => [k, `assets/models/cliff_${k}.glb`])
      );
      await fs.writeFile(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    }

    console.log('\n=== M2 Cliff GLB Validation Summary ===');
    for (const row of summaryRows) {
      const kb = (row.bytes / 1024).toFixed(1);
      const bMin = row.bbox.min.map((v) => v.toFixed(1)).join(',');
      const bMax = row.bbox.max.map((v) => v.toFixed(1)).join(',');
      const apNote =
        row.key.startsWith('genesis_ring') ? ` | innerR=${row.minApertureRadiusXY.toFixed(1)}m` : '';
      console.log(
        `  cliff_${row.key.padEnd(23)} ${kb.padStart(7)} KB | tris=${String(row.triCount).padStart(5)} | bbox=[${bMin}]..[${bMax}]${apNote}`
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
