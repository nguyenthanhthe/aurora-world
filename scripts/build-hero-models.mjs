import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const MODELS_DIR = path.join(ROOT, 'public', 'assets', 'models');
const MANIFEST_PATH = path.join(ROOT, 'public', 'assets', 'manifest.json');
const DEFAULT_BLENDER = 'D:\\Project\\android-device\\tools\\blender\\blender.exe';

const HERO_ARCH_KEYS = [
  'palace_classical',
  'cloudgate_temple',
  'village_cluster',
  'citadel_ring',
  'bay_terrace_city',
  'valley_castle',
];

const STARSHIP_KEYS = ['starship_scout', 'starship_cruiser', 'starship_carrier'];
const ALL_M1_KEYS = [...HERO_ARCH_KEYS, ...STARSHIP_KEYS];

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

async function computeVillageCottages() {
  const server = await createServer({
    root: ROOT,
    logLevel: 'silent',
    server: { middlewareMode: true },
    appType: 'custom',
  });
  try {
    const { getTerrainHeight } = await server.ssrLoadModule('/src/world/terrain.ts');
    const anchorY = getTerrainHeight(-1540, 1260);
    const cottages = [];
    for (let i = 0; i < 62; i++) {
      const a = i * 2.39996;
      const r = 14 + Math.sqrt(i) * 15;
      const lx = Math.cos(a) * r * 1.45;
      const lz = Math.sin(a) * r * 0.85;
      const wx = -1540 + lx;
      const wz = 1260 + lz;
      const ly = getTerrainHeight(wx, wz) - anchorY;

      const w = 5.5 + (i % 4) * 1.6;
      const h = 4.2 + (i % 3) * 1.5;
      const d = 6.0 + ((i * 7) % 3) * 1.8;
      const rot = (i * 0.71) % Math.PI;
      cottages.push({ lx, ly, lz, w, h, d, rot });
    }
    return { anchorY, cottages };
  } finally {
    await server.close();
  }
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

export async function parseGlbSummary(glbPath) {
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
  const materials = (gltf.materials ?? []).map((m) => ({
    name: m.name ?? 'unnamed',
    hasBaseColor: Boolean(m.pbrMetallicRoughness?.baseColorTexture),
    hasOrm: Boolean(m.pbrMetallicRoughness?.metallicRoughnessTexture),
    hasNormal: Boolean(m.normalTexture),
    hasOcclusion: Boolean(m.occlusionTexture),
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
  const images = (gltf.images ?? []).map((im) => ({
    mimeType: im.mimeType ?? null,
    uri: im.uri ?? null,
  }));

  return {
    bytes: buf.byteLength,
    primitiveCount,
    materials,
    images,
    extensionsRequired: gltf.extensionsRequired ?? [],
    extensionsUsed: gltf.extensionsUsed ?? [],
    bbox: { min, max },
  };
}

async function main() {
  const cli = parseCliArgs(process.argv.slice(2));
  const blenderExe = process.env.BLENDER_EXE || DEFAULT_BLENDER;
  await fs.mkdir(MODELS_DIR, { recursive: true });

  const tmpRoot = path.join(ROOT, '.m1-build-tmp');
  await fs.mkdir(tmpRoot, { recursive: true });
  const tmpDir = await fs.mkdtemp(path.join(tmpRoot, 'run-'));
  try {
    const { anchorY, cottages } = await computeVillageCottages();
    const cottagesJson = path.join(tmpDir, 'cottages.json');
    await fs.writeFile(cottagesJson, JSON.stringify(cottages, null, 2), 'utf8');
    console.log(`Computed ${cottages.length} Titan Village cottages (anchorY=${anchorY.toFixed(3)})`);

    const cfgPath = path.join(tmpDir, 'blender_cfg.json');
    await fs.writeFile(
      cfgPath,
      JSON.stringify({
        modelsDir: MODELS_DIR,
        previewDir: cli.previewDir,
        cottagesJson,
        only: cli.only,
      }),
      'utf8'
    );

    if (!cli.skipBlender) {
      const archOnly = cli.only ? cli.only.filter((k) => HERO_ARCH_KEYS.includes(k)) : null;
      const shipOnly = cli.only ? cli.only.filter((k) => STARSHIP_KEYS.includes(k)) : null;

      if (!archOnly || archOnly.length > 0) {
        runBlender(blenderExe, path.join(__dirname, 'blender', 'build_architecture.py'), cfgPath);
      }
      if (!shipOnly || shipOnly.length > 0) {
        runBlender(blenderExe, path.join(__dirname, 'blender', 'build_starships.py'), cfgPath);
      }
    }

    // Validate generated M1 GLBs
    const keysToValidate = cli.only ? ALL_M1_KEYS.filter((k) => cli.only.includes(k)) : ALL_M1_KEYS;
    let totalHeroPrimitives = 0;
    const summaryRows = [];
    for (const key of keysToValidate) {
      const glbPath = path.join(MODELS_DIR, `${key}.glb`);
      const info = await parseGlbSummary(glbPath);
      if (info.extensionsRequired.includes('KHR_draco_mesh_compression')) {
        throw new Error(`${key}.glb unexpectedly requires KHR_draco_mesh_compression`);
      }
      if (info.images.some((im) => im.uri)) {
        throw new Error(`${key}.glb contains external image URI`);
      }
      if (HERO_ARCH_KEYS.includes(key)) {
        totalHeroPrimitives += info.primitiveCount;
      }
      summaryRows.push({ key, ...info });
    }

    if (!cli.only && (totalHeroPrimitives < 6 || totalHeroPrimitives >= 35)) {
      throw new Error(`Hero architecture primitive count ${totalHeroPrimitives} outside [6, 35)`);
    }

    // Update public/assets/manifest.json with relative paths (no leading '/') unless running read-only --skip-blender
    if (!cli.only && (!cli.skipBlender || cli.writeManifest)) {
      const manifest = JSON.parse(await fs.readFile(MANIFEST_PATH, 'utf8'));
      manifest.models = manifest.models || {};
      for (const key of ALL_M1_KEYS) {
        manifest.models[key] = `assets/models/${key}.glb`;
      }
      manifest.models.tree_canopy = null;
      manifest.models.tree_pine = null;
      await fs.writeFile(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    }

    console.log('\n=== M1 GLB Validation Summary ===');
    for (const row of summaryRows) {
      const kb = (row.bytes / 1024).toFixed(1);
      const mats = row.materials.map((m) => m.name).join(', ');
      const bMin = row.bbox.min.map((v) => v.toFixed(1)).join(',');
      const bMax = row.bbox.max.map((v) => v.toFixed(1)).join(',');
      console.log(
        `  ${row.key.padEnd(18)} ${kb.padStart(7)} KB | prims=${row.primitiveCount} | mats=[${mats}] | bbox=[${bMin}]..[${bMax}]`
      );
    }
    console.log(`Total hero architecture primitives: ${totalHeroPrimitives} (< 35 OK)`);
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
