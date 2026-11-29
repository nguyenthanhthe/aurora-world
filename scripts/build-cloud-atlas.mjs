import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const TEXTURES_DIR = path.join(ROOT, 'public', 'assets', 'textures');
const MANIFEST_PATH = path.join(ROOT, 'public', 'assets', 'manifest.json');
const DEFAULT_BLENDER = 'D:\\Project\\android-device\\tools\\blender\\blender.exe';

const ATLAS_FILES = [
  { key: 'lightA', file: 'cloud_atlas_light_a.webp' },
  { key: 'lightB', file: 'cloud_atlas_light_b.webp' },
  { key: 'alphaThickness', file: 'cloud_atlas_alpha.webp' },
];

function parseCliArgs(argv) {
  const args = { previewDir: null, skipBlender: false, writeManifest: false, samples: 24 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--preview' && argv[i + 1]) {
      args.previewDir = path.resolve(argv[++i]);
    } else if (a === '--skip-blender') {
      args.skipBlender = true;
    } else if (a === '--write-manifest') {
      args.writeManifest = true;
    } else if (a === '--samples' && argv[i + 1]) {
      args.samples = Math.max(8, Number(argv[++i]) || 24);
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

export function parseWebpDimensions(buf) {
  if (buf.byteLength < 30) {
    throw new Error('File too small to be a valid WebP');
  }
  const riff = buf.subarray(0, 4).toString('ascii');
  const webp = buf.subarray(8, 12).toString('ascii');
  if (riff !== 'RIFF' || webp !== 'WEBP') {
    throw new Error(`Invalid WebP RIFF/WEBP header: ${riff}/${webp}`);
  }
  const chunk = buf.subarray(12, 16).toString('ascii');
  if (chunk === 'VP8X') {
    const width = 1 + (buf.readUIntLE(24, 3));
    const height = 1 + (buf.readUIntLE(27, 3));
    return { chunk, width, height };
  }
  if (chunk === 'VP8 ') {
    const width = buf.readUInt16LE(26) & 0x3fff;
    const height = buf.readUInt16LE(28) & 0x3fff;
    return { chunk, width, height };
  }
  if (chunk === 'VP8L') {
    const bits = buf.readUInt32LE(21);
    const width = 1 + (bits & 0x3fff);
    const height = 1 + ((bits >> 14) & 0x3fff);
    return { chunk, width, height };
  }
  throw new Error(`Unsupported WebP chunk type: ${chunk}`);
}

async function main() {
  const cli = parseCliArgs(process.argv.slice(2));
  const blenderExe = process.env.BLENDER_EXE || DEFAULT_BLENDER;
  await fs.mkdir(TEXTURES_DIR, { recursive: true });

  const tmpRoot = path.join(ROOT, '.m4-build-tmp');
  await fs.mkdir(tmpRoot, { recursive: true });
  const tmpDir = await fs.mkdtemp(path.join(tmpRoot, 'run-'));
  try {
    const cfgPath = path.join(tmpDir, 'cloud_bake_cfg.json');
    await fs.writeFile(
      cfgPath,
      JSON.stringify({
        outDir: TEXTURES_DIR,
        previewDir: cli.previewDir,
        tileSize: 256,
        grid: 4,
        samples: cli.samples,
      }),
      'utf8'
    );

    if (!cli.skipBlender) {
      runBlender(blenderExe, path.join(__dirname, 'blender', 'bake_cloud_atlas.py'), cfgPath);
    }

    const summaryRows = [];
    for (const entry of ATLAS_FILES) {
      const filePath = path.join(TEXTURES_DIR, entry.file);
      const buf = await fs.readFile(filePath);
      if (buf.byteLength <= 10_000) {
        throw new Error(`${entry.file} too small (${buf.byteLength} bytes)`);
      }
      const dims = parseWebpDimensions(buf);
      if (dims.width !== 1024 || dims.height !== 1024) {
        throw new Error(`${entry.file} expected 1024x1024, got ${dims.width}x${dims.height}`);
      }
      summaryRows.push({ ...entry, bytes: buf.byteLength, ...dims });
    }

    // Only mutate public/assets/manifest.json when Blender ran or --write-manifest was explicitly passed
    if (!cli.skipBlender || cli.writeManifest) {
      const manifest = JSON.parse(await fs.readFile(MANIFEST_PATH, 'utf8'));
      manifest.textures = manifest.textures || {};
      manifest.textures.cloudAtlas = {
        lightA: 'assets/textures/cloud_atlas_light_a.webp',
        lightB: 'assets/textures/cloud_atlas_light_b.webp',
        alphaThickness: 'assets/textures/cloud_atlas_alpha.webp',
      };
      await fs.writeFile(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    }

    console.log('\n=== M4 Cycles Cloud Atlas Validation Summary ===');
    for (const row of summaryRows) {
      const kb = (row.bytes / 1024).toFixed(1);
      console.log(`  ${row.file.padEnd(28)} ${kb.padStart(7)} KB | ${row.width}x${row.height} (${row.chunk})`);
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
