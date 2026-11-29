import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildAuroraUrl,
  createSuiteRecorder,
  createTrackedPage,
  formatFpsDetail,
  isSmoothFps40,
  launchAuroraBrowser,
  waitForDebugBridge,
  waitFramesAndSampleTelemetry,
} from './lib/browser.mjs';
import { verifyManifestAndAssets } from './lib/manifest.mjs';
import { startDistServer } from './lib/server.mjs';
import { runTier1 } from './tiers/tier1-features.mjs';
import { runTier2 } from './tiers/tier2-boundaries.mjs';
import { runTier3 } from './tiers/tier3-telemetry.mjs';
import { runLiveVerification, runTier4 } from './tiers/tier4-showcase.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

function printHelp() {
  console.log(`Aurora World Opaque-Box Playwright E2E Runner

Usage:
  node e2e/run-e2e.mjs [options]

Options:
  --tier=1|2|3|4|all   Tier(s) to run (default: all)
  --smoke              Fast boot + manifest + WebGPU & WebGL2 zero-error sanity check
  --mode=v2|baseline   Gate strictness: v2 (default, strict M6) or baseline (WARN for V2-only gaps)
  --url=<http://...>   Target an already-running local server URL
  --liveUrl=<https://> Target a deployed live URL (e.g. https://nguyenthanhthe.github.io/aurora-world/)
  --outDir=<path>      Artifact output directory (default: e2e/artifacts)
  --subpath            Mount local dist/ server under /aurora-world/ to verify relative ./ assets
  --help               Show this help message and exit
`);
}

function parseArgs(argv) {
  const opts = {
    tier: 'all',
    smoke: false,
    mode: 'v2',
    url: null,
    liveUrl: null,
    outDir: path.join(REPO_ROOT, 'e2e', 'artifacts'),
    subpath: false,
    help: false,
  };

  for (const arg of argv) {
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--smoke') {
      opts.smoke = true;
    } else if (arg === '--subpath') {
      opts.subpath = true;
    } else if (arg.startsWith('--tier=')) {
      opts.tier = arg.slice('--tier='.length).trim();
    } else if (arg.startsWith('--mode=')) {
      opts.mode = arg.slice('--mode='.length).trim();
    } else if (arg.startsWith('--url=')) {
      opts.url = arg.slice('--url='.length).trim();
    } else if (arg.startsWith('--liveUrl=')) {
      opts.liveUrl = arg.slice('--liveUrl='.length).trim();
    } else if (arg.startsWith('--outDir=')) {
      opts.outDir = path.resolve(process.cwd(), arg.slice('--outDir='.length).trim());
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  if (!['1', '2', '3', '4', 'all'].includes(opts.tier)) {
    throw new Error(`Invalid --tier="${opts.tier}". Expected 1|2|3|4|all.`);
  }
  if (!['v2', 'baseline'].includes(opts.mode)) {
    throw new Error(`Invalid --mode="${opts.mode}". Expected v2|baseline.`);
  }
  if (opts.url && opts.liveUrl) {
    throw new Error('Specify either --url or --liveUrl, not both.');
  }

  return opts;
}

async function runSmoke({ browser, baseUrl, rec }) {
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  await verifyManifestAndAssets({
    baseUrl: normalizedBase,
    rec,
    tier: 'Smoke',
    prefix: 'smoke',
    assetVerb: 'asset',
  });

  for (const cfg of [
    { name: 'webgpu', params: { autoenter: 1, vista: 1, quality: 'balanced' }, expectedBackend: 'webgpu' },
    { name: 'webgl2', params: { forceWebGL: 1, autoenter: 1, vista: 1, quality: 'balanced' }, expectedBackend: 'webgl2' },
  ]) {
    const session = await createTrackedPage(browser, normalizedBase);
    try {
      await session.page.goto(buildAuroraUrl(normalizedBase, cfg.params), { waitUntil: 'domcontentloaded' });
      await waitForDebugBridge(session.page);
      const sample = await waitFramesAndSampleTelemetry(session.page, 1800, 1500);
      const errs = session.tracker.summary();
      rec.assert(
        'Smoke',
        `smoke.${cfg.name}.backend`,
        `${cfg.name} boot initializes ${cfg.expectedBackend}`,
        sample.backend === cfg.expectedBackend && Number.isFinite(sample.rafFps),
        JSON.stringify(sample)
      );
      rec.assert(
        'Smoke',
        `smoke.${cfg.name}.clean`,
        `${cfg.name} boot has 0 console/page/network/external errors`,
        errs.totalErrors === 0,
        JSON.stringify(errs.details)
      );
      rec.gateV2(
        'Smoke',
        `smoke.${cfg.name}.fps40`,
        `${cfg.name} smoke FPS >= 40 (non-dropping)`,
        isSmoothFps40(sample),
        formatFpsDetail(sample)
      );
    } finally {
      await session.close();
    }
  }
}

async function main() {
  const startedAt = Date.now();
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`Argument error: ${err.message}`);
    process.exit(1);
  }

  if (opts.help) {
    printHelp();
    process.exit(0);
  }

  fs.mkdirSync(opts.outDir, { recursive: true });
  const rec = createSuiteRecorder(opts.mode);

  let serverHandle = null;
  let browserHandle = null;
  let targetUrl = opts.liveUrl || opts.url || null;
  let telemetryOutput = null;
  let galleryOutput = null;

  try {
    if (!targetUrl) {
      serverHandle = await startDistServer(path.join(REPO_ROOT, 'dist'), {
        subpath: opts.subpath,
      });
      targetUrl = serverHandle.baseUrl;
    }

    browserHandle = await launchAuroraBrowser(REPO_ROOT);
    console.log(
      `[e2e] mode=${opts.mode} tier=${opts.smoke ? 'smoke' : opts.tier} target=${targetUrl} browser=${browserHandle.executablePath}`
    );

    if (opts.smoke) {
      if (opts.liveUrl) {
        await runLiveVerification({
          browser: browserHandle.browser,
          liveUrl: opts.liveUrl,
          rec,
          tierLabel: 'Smoke',
        });
      } else {
        await runSmoke({
          browser: browserHandle.browser,
          baseUrl: targetUrl,
          rec,
        });
      }
    } else {
      const tiersToRun = opts.tier === 'all' ? ['1', '2', '3', '4'] : [opts.tier];
      if (tiersToRun.includes('1')) {
        console.log('[e2e] Running Tier 1 (Core Features & Manifest)...');
        await runTier1({ browser: browserHandle.browser, baseUrl: targetUrl, rec });
      }
      if (tiersToRun.includes('2')) {
        console.log('[e2e] Running Tier 2 (Boundary, Collision & Zero-CDN)...');
        await runTier2({ browser: browserHandle.browser, baseUrl: targetUrl, rec });
      }
      if (tiersToRun.includes('3')) {
        console.log('[e2e] Running Tier 3 (Stress Tour & Telemetry)...');
        telemetryOutput = await runTier3({
          browser: browserHandle.browser,
          baseUrl: targetUrl,
          outDir: opts.outDir,
          rec,
        });
      }
      if (tiersToRun.includes('4')) {
        console.log('[e2e] Running Tier 4 (11-Vista Showcase & Gallery)...');
        galleryOutput = await runTier4({
          browser: browserHandle.browser,
          baseUrl: targetUrl,
          repoRoot: REPO_ROOT,
          outDir: opts.outDir,
          liveUrl: opts.liveUrl,
          ranTier1: tiersToRun.includes('1'),
          rec,
        });
      }
    }
  } catch (err) {
    rec.fail('Runner', 'runner.fatal', 'Unhandled E2E runner failure', err?.stack || String(err));
    console.error('[e2e] Fatal error:', err);
  } finally {
    if (browserHandle?.browser) {
      await browserHandle.browser.close().catch(() => {});
    }
    if (serverHandle) {
      await serverHandle.close().catch(() => {});
    }
  }

  const summary = rec.summary();
  const durationMs = Date.now() - startedAt;
  const reportPath = path.join(opts.outDir, 'report.json');
  const report = {
    timestamp: new Date().toISOString(),
    mode: opts.mode,
    tier: opts.smoke ? 'smoke' : opts.tier,
    targetUrl,
    subpath: opts.subpath,
    durationMs,
    summary,
    artifacts: {
      reportPath,
      telemetryPath: telemetryOutput?.telemetryPath || null,
      galleryPath: galleryOutput?.galleryPath || null,
    },
    results: rec.results,
  };
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');

  console.log(
    `[e2e] Done in ${(durationMs / 1000).toFixed(1)}s — TOTAL=${summary.total} PASS=${summary.passed} WARN=${summary.warned} FAIL=${summary.failed}`
  );
  if (summary.warned > 0) {
    console.log(`[e2e] Warnings (${summary.warned}):`);
    for (const r of rec.results.filter((x) => x.status === 'WARN')) {
      console.log(`  WARN [${r.tier}] ${r.id}: ${r.detail}`);
    }
  }
  if (summary.failed > 0) {
    console.log(`[e2e] Failures (${summary.failed}):`);
    for (const r of rec.results.filter((x) => x.status === 'FAIL')) {
      console.log(`  FAIL [${r.tier}] ${r.id}: ${r.description} — ${r.detail}`);
    }
  }
  console.log(`[e2e] Report written to ${reportPath}`);

  process.exit(summary.failed > 0 ? 1 : 0);
}

main();
