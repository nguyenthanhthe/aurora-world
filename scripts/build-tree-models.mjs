import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const MODELS_DIR = path.join(ROOT, 'public', 'assets', 'models');
const MANIFEST_PATH = path.join(ROOT, 'public', 'assets', 'manifest.json');
const DEFAULT_BLENDER = 'D:\\Project\\android-device\\tools\\blender\\blender.exe';

export const TREE_SPECS = [
  {
    key: 'tree_canopy',
    kind: 'oak',
    hasBark: true,
    maxTris: 850,
    seed: 101,
    foliageId: 'island_tree_02',
    foliageKeys: {
      diff: ['leaves_diff', 'png'],
      alpha: ['leaves_alpha', 'png'],
      nor_gl: ['leaves_nor_gl', 'png'],
      rough: ['leaves_rough', 'png'],
    },
    barkId: 'jolcham_oak_bark_01',
    barkKeys: {
      diff: ['Diffuse', 'jpg'],
      nor_gl: ['nor_gl', 'jpg'],
      arm: ['arm', 'jpg'],
    },
  },
  {
    key: 'tree_pine',
    kind: 'pine',
    hasBark: true,
    maxTris: 660,
    seed: 202,
    foliageId: 'fir_tree_01',
    foliageKeys: {
      diff: ['twig_diff', 'png'],
      alpha: ['twig_alpha', 'png'],
      nor_gl: ['twig_nor_gl', 'png'],
      rough: ['twig_rough', 'png'],
    },
    barkId: 'pine_bark',
    barkKeys: {
      diff: ['Diffuse', 'jpg'],
      nor_gl: ['nor_gl', 'jpg'],
      arm: ['arm', 'jpg'],
    },
  },
  {
    key: 'tree_cliff_canopy',
    kind: 'oak',
    hasBark: true,
    maxTris: 550,
    seed: 303,
    foliageId: 'island_tree_02',
    foliageKeys: {
      diff: ['leaves_diff', 'png'],
      alpha: ['leaves_alpha', 'png'],
      nor_gl: ['leaves_nor_gl', 'png'],
      rough: ['leaves_rough', 'png'],
    },
    barkId: 'jolcham_oak_bark_01',
    barkKeys: {
      diff: ['Diffuse', 'jpg'],
      nor_gl: ['nor_gl', 'jpg'],
      arm: ['arm', 'jpg'],
    },
  },
  {
    key: 'tree_shrub',
    kind: 'oak',
    hasBark: false,
    maxTris: 180,
    seed: 404,
    foliageId: 'island_tree_02',
    foliageKeys: {
      diff: ['leaves_diff', 'png'],
      alpha: ['leaves_alpha', 'png'],
      nor_gl: ['leaves_nor_gl', 'png'],
      rough: ['leaves_rough', 'png'],
    },
    barkId: null,
    barkKeys: null,
  },
];

function parseCliArgs(argv) {
  const args = {
    previewDir: null,
    only: null,
    skipBlender: false,
    writeManifest: false,
    fallback: false,
  };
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
    } else if (a === '--fallback') {
      args.fallback = true;
    }
  }
  return args;
}

async function fetchWithTimeout(url, timeoutMs = 20000) {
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

async function downloadPolyHavenMaps(assetId, keyMap, destDir, cache) {
  if (!assetId || !keyMap) return null;
  if (cache.has(assetId)) return cache.get(assetId);

  const metaRes = await fetchWithTimeout(`https://api.polyhaven.com/files/${assetId}`);
  const meta = await metaRes.json();
  await fs.mkdir(destDir, { recursive: true });

  const outPaths = {};
  await Promise.all(
    Object.entries(keyMap).map(async ([slot, [phKey, prefFmt]]) => {
      const group = meta?.[phKey]?.['1k'];
      const entry = group?.[prefFmt] ?? group?.png ?? group?.jpg;
      if (!entry?.url) return;
      const ext = path.extname(new URL(entry.url).pathname) || `.${prefFmt}`;
      const outPath = path.join(destDir, `${assetId}_${slot}${ext}`);
      const buf = Buffer.from(await (await fetchWithTimeout(entry.url, 30000)).arrayBuffer());
      await fs.writeFile(outPath, buf);
      outPaths[slot] = outPath;
    })
  );

  cache.set(assetId, outPaths);
  return outPaths;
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

export async function inspectTreeGlb(glbPath) {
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
  let allHaveUv = primitiveCount > 0;
  let allHaveNormal = primitiveCount > 0;
  for (const m of meshes) {
    for (const p of m.primitives ?? []) {
      const idxAcc = gltf.accessors?.[p.indices];
      if (idxAcc) triCount += Math.floor(idxAcc.count / 3);
      if (p.attributes?.TEXCOORD_0 === undefined) allHaveUv = false;
      if (p.attributes?.NORMAL === undefined) allHaveNormal = false;
    }
  }

  const materials = (gltf.materials ?? []).map((m) => ({
    name: m.name ?? 'unnamed',
    alphaMode: m.alphaMode ?? 'OPAQUE',
    alphaCutoff: m.alphaCutoff ?? null,
    doubleSided: Boolean(m.doubleSided),
    hasBaseColor: Boolean(m.pbrMetallicRoughness?.baseColorTexture),
    hasNormal: Boolean(m.normalTexture),
    hasRoughness: Boolean(m.pbrMetallicRoughness?.metallicRoughnessTexture),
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
    allHaveUv,
    allHaveNormal,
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

  const tmpRoot = path.join(ROOT, '.m3-trees-tmp');
  await fs.mkdir(tmpRoot, { recursive: true });
  const tmpDir = await fs.mkdtemp(path.join(tmpRoot, 'run-'));
  try {
    const selectedSpecs = cli.only
      ? TREE_SPECS.filter((s) => cli.only.includes(s.key))
      : TREE_SPECS;

    if (!cli.skipBlender) {
      const phCache = new Map();
      const resolvedTrees = [];

      for (const spec of selectedSpecs) {
        let foliageMaps = null;
        let barkMaps = null;
        if (!cli.fallback) {
          try {
            console.log(`[build-trees] Fetching Poly Haven 1k maps for ${spec.key} (${spec.foliageId}) ...`);
            foliageMaps = await downloadPolyHavenMaps(
              spec.foliageId,
              spec.foliageKeys,
              path.join(tmpDir, 'ph', spec.foliageId),
              phCache
            );
            if (spec.barkId) {
              barkMaps = await downloadPolyHavenMaps(
                spec.barkId,
                spec.barkKeys,
                path.join(tmpDir, 'ph', spec.barkId),
                phCache
              );
            }
          } catch (err) {
            console.warn(
              `[build-trees] Poly Haven fetch failed for ${spec.key} (${err.message}); using Blender procedural fallback.`
            );
            foliageMaps = null;
            barkMaps = null;
          }
        }
        resolvedTrees.push({ ...spec, foliageMaps, barkMaps });
      }

      const cfgPath = path.join(tmpDir, 'blender_trees_cfg.json');
      await fs.writeFile(
        cfgPath,
        JSON.stringify({
          modelsDir: MODELS_DIR,
          previewDir: cli.previewDir,
          atlasDir: path.join(tmpDir, 'atlases'),
          trees: resolvedTrees,
        }),
        'utf8'
      );
      runBlender(blenderExe, path.join(__dirname, 'blender', 'build_trees.py'), cfgPath);
    }

    const summaryRows = [];
    for (const spec of selectedSpecs) {
      const glbPath = path.join(MODELS_DIR, `${spec.key}.glb`);
      const info = await inspectTreeGlb(glbPath);

      if (info.extensionsRequired.includes('KHR_draco_mesh_compression')) {
        throw new Error(`${spec.key}.glb unexpectedly requires KHR_draco_mesh_compression`);
      }
      if (info.images.length < 1 || info.images.some((im) => im.uri || im.mimeType !== 'image/webp')) {
        throw new Error(`${spec.key}.glb must contain embedded image/webp textures only`);
      }
      if (!info.allHaveUv || !info.allHaveNormal) {
        throw new Error(`${spec.key}.glb missing TEXCOORD_0 or NORMAL attribute`);
      }
      if (info.triCount > spec.maxTris) {
        throw new Error(`${spec.key}.glb triCount=${info.triCount} exceeds maxTris=${spec.maxTris}`);
      }
      if (info.materials.some((m) => m.alphaMode === 'BLEND')) {
        throw new Error(`${spec.key}.glb contains alphaMode=BLEND (must be OPAQUE or MASK)`);
      }

      const maskMats = info.materials.filter((m) => m.alphaMode === 'MASK');
      if (maskMats.length !== 1 || !maskMats[0].doubleSided || !maskMats[0].hasBaseColor) {
        throw new Error(`${spec.key}.glb must have 1 doubleSided MASK foliage material with baseColorTexture`);
      }
      if (spec.hasBark) {
        const opaqueMats = info.materials.filter((m) => m.alphaMode === 'OPAQUE');
        if (opaqueMats.length !== 1 || !opaqueMats[0].hasBaseColor) {
          throw new Error(`${spec.key}.glb must have 1 OPAQUE bark material with baseColorTexture`);
        }
      }
      if (info.bbox.min[1] < -1.4 || info.bbox.min[1] > 0.1) {
        throw new Error(`${spec.key}.glb minY=${info.bbox.min[1].toFixed(3)} out of grounded range [-1.4, 0.1]`);
      }
      summaryRows.push({ key: spec.key, ...info });
    }

    // --skip-blender validates only and never mutates manifest.json unless --write-manifest is passed explicitly
    if (cli.writeManifest || (!cli.skipBlender && !cli.only)) {
      const manifest = JSON.parse(await fs.readFile(MANIFEST_PATH, 'utf8'));
      manifest.models = manifest.models || {};
      for (const spec of TREE_SPECS) {
        manifest.models[spec.key] = `assets/models/${spec.key}.glb`;
      }
      await fs.writeFile(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    }

    console.log('\n=== M3 Botanical Tree GLB Validation Summary ===');
    for (const row of summaryRows) {
      const kb = (row.bytes / 1024).toFixed(1);
      const bMin = row.bbox.min.map((v) => v.toFixed(2)).join(',');
      const bMax = row.bbox.max.map((v) => v.toFixed(2)).join(',');
      const modes = row.materials.map((m) => `${m.alphaMode}${m.alphaCutoff != null ? `(${m.alphaCutoff})` : ''}`).join('+');
      console.log(
        `  ${row.key.padEnd(20)} ${kb.padStart(7)} KB | tris=${String(row.triCount).padStart(4)} | mats=${modes} | bbox=[${bMin}]..[${bMax}]`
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
