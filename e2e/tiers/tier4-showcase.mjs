import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  analyzeScreenshotVariance,
  buildAuroraUrl,
  createTrackedPage,
  formatFpsDetail,
  isSmoothFps40,
  waitForDebugBridge,
  waitFramesAndSampleTelemetry,
} from '../lib/browser.mjs';
import { verifyManifestAndAssets } from '../lib/manifest.mjs';
import { VISTAS } from '../lib/vistas.mjs';

function toHtmlSafePath(fromDir, targetPath) {
  const rel = path.relative(fromDir, targetPath);
  if (path.isAbsolute(rel)) {
    return pathToFileURL(targetPath).href;
  }
  return rel.replace(/\\/g, '/');
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export async function runLiveVerification({
  browser,
  liveUrl,
  rec,
  tierLabel = 'Smoke',
  skipBrowserChecks = false,
  skipManifestChecks = false,
}) {
  const normalizedUrl = liveUrl.endsWith('/') ? liveUrl : `${liveUrl}/`;

  // 1. Manifest + relative paths + glTF magic + V2 readiness gates
  if (!skipManifestChecks) {
    await verifyManifestAndAssets({
      baseUrl: normalizedUrl,
      rec,
      tier: tierLabel,
      prefix: 'live',
      assetVerb: 'asset',
    });
  }

  if (skipBrowserChecks) {
    return;
  }

  // 2. WebGPU & WebGL2 live boot + steady-state FPS telemetry
  for (const cfg of [
    { name: 'webgpu', params: { autoenter: 1, vista: 1, quality: 'balanced' }, expectedBackend: 'webgpu' },
    { name: 'webgl2', params: { forceWebGL: 1, autoenter: 1, vista: 1, quality: 'balanced' }, expectedBackend: 'webgl2' },
  ]) {
    const session = await createTrackedPage(browser, normalizedUrl);
    try {
      await session.page.goto(buildAuroraUrl(normalizedUrl, cfg.params), { waitUntil: 'domcontentloaded' });
      await waitForDebugBridge(session.page, 60000);
      const sample = await waitFramesAndSampleTelemetry(session.page, 2500, 2500);
      const errs = session.tracker.summary();
      rec.assert(
        tierLabel,
        `live.${cfg.name}.backend`,
        `Live ${cfg.name} initializes ${cfg.expectedBackend}`,
        sample.backend === cfg.expectedBackend && Number.isFinite(sample.rafFps),
        JSON.stringify(sample)
      );
      rec.assert(
        tierLabel,
        `live.${cfg.name}.clean`,
        `Live ${cfg.name} has 0 console/page/network/external errors`,
        errs.totalErrors === 0,
        JSON.stringify(errs.details)
      );
      rec.gateV2(
        tierLabel,
        `live.${cfg.name}.fps40`,
        `Live ${cfg.name} FPS >= 40 (non-dropping)`,
        isSmoothFps40(sample),
        formatFpsDetail(sample)
      );
    } finally {
      await session.close();
    }
  }
}

export async function runTier4({ browser, baseUrl, repoRoot, outDir, liveUrl, ranTier1 = false, rec }) {
  const T = 'Tier 4';
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const screenshotsDir = path.join(outDir, 'screenshots');
  fs.mkdirSync(screenshotsDir, { recursive: true });

  const capturedVistas = [];
  const extraCaptures = [];

  // -------------------------------------------------------------------------
  // T4.1 11-Vista Cinema Mode Capture + Aurora Twilight + Flight Corridor
  // -------------------------------------------------------------------------
  {
    const session = await createTrackedPage(browser, normalizedBase);
    try {
      await session.page.goto(buildAuroraUrl(normalizedBase, { autoenter: 1, vista: 1, quality: 'high' }), {
        waitUntil: 'domcontentloaded',
      });
      await waitForDebugBridge(session.page);
      await session.page.waitForTimeout(1000);

      // Activate Cinema Mode (H)
      await session.page.keyboard.press('KeyH');
      await session.page.waitForTimeout(150);
      const cinemaActive = (await session.page.locator('.hud-root.cinema-hidden').count()) === 1;
      rec.assert(T, 'T4.1.cinema-mode', 'Cinema Mode hides HUD cleanly before 11-vista capture', cinemaActive);

      for (const vista of VISTAS) {
        await session.page.evaluate((id) => window.__AURORA_DEBUG__.warpToVista(id, true), vista.id);
        await session.page.waitForTimeout(1800);
        const tel = await session.page.evaluate(() => window.__AURORA_DEBUG__.getTelemetry());
        const fileName = `vista-${String(vista.id).padStart(2, '0')}.png`;
        const filePath = path.join(screenshotsDir, fileName);
        const buf = await session.page.screenshot({ path: filePath, type: 'png' });
        const variance = await analyzeScreenshotVariance(session.page, buf);

        rec.assert(
          T,
          `T4.1.capture-vista-${vista.id}`,
          `Captured Vista #${vista.id} (${vista.name}) -> ${fileName}`,
          buf.byteLength > 10000 && variance.overall.stdDev > 3.0,
          `bytes=${buf.byteLength} stdDev=${variance.overall.stdDev} fps=${tel.fps} calls=${tel.drawCalls}`
        );

        capturedVistas.push({
          ...vista,
          fileName,
          filePath,
          telemetry: tel,
          variance: variance.overall,
        });
      }

      // Scenario #3: Aurora Night transformation (skyPhase = 1.0) at Vista #1 & #8
      for (const vistaId of [1, 8]) {
        await session.page.evaluate((id) => {
          window.__AURORA_DEBUG__.warpToVista(id, true);
          window.__AURORA_DEBUG__.setSkyPhase(1.0);
        }, vistaId);
        await session.page.waitForTimeout(1800);
        const tel = await session.page.evaluate(() => window.__AURORA_DEBUG__.getTelemetry());
        const fileName = `vista-${String(vistaId).padStart(2, '0')}-aurora.png`;
        const filePath = path.join(screenshotsDir, fileName);
        const buf = await session.page.screenshot({ path: filePath, type: 'png' });
        const variance = await analyzeScreenshotVariance(session.page, buf);
        rec.assert(
          T,
          `T4.1.aurora-vista-${vistaId}`,
          `Captured Aurora Night (skyPhase=1.0) at Vista #${vistaId} -> ${fileName}`,
          buf.byteLength > 10000 && Math.abs(tel.skyPhase - 1.0) < 0.02 && variance.overall.stdDev > 2.5,
          `bytes=${buf.byteLength} stdDev=${variance.overall.stdDev}`
        );
        extraCaptures.push({
          title: `Vista #${vistaId} — Aurora Night (WebGPU)`,
          fileName,
          filePath,
          telemetry: tel,
        });
      }

      // Scenario #4: Cross-Valley Free-Flight Starship Corridor & Cliff Ring Traversal
      await session.page.evaluate(() => {
        window.__AURORA_DEBUG__.setSkyPhase(0.0);
        window.__AURORA_DEBUG__.warpToVista(1, true);
        window.__AURORA_DEBUG__.setMode('flight');
      });
      await session.page.waitForTimeout(200);
      await session.page.locator('canvas').click();
      await session.page.waitForTimeout(120);
      await session.page.keyboard.down('ShiftLeft');
      await session.page.keyboard.down('KeyW');
      await session.page.waitForTimeout(1600);
      await session.page.keyboard.up('KeyW');
      await session.page.keyboard.up('ShiftLeft');
      const flightSample = await waitFramesAndSampleTelemetry(session.page, 800, 1500);
      rec.assert(
        T,
        'T4.1.flight-corridor-traversal',
        'Cross-valley free-flight traverses Genesis Ring corridor cleanly at >= 40 FPS',
        flightSample.mode === 'flight' &&
          flightSample.cameraPos[2] < 2580 &&
          isSmoothFps40(flightSample),
        `${formatFpsDetail(flightSample)} pos=${JSON.stringify(flightSample.cameraPos)}`
      );

      const errs = session.tracker.summary();
      rec.assert(
        T,
        'T4.1.webgpu-showcase-clean',
        '11-vista WebGPU showcase tour completed with 0 console/page/network errors',
        errs.totalErrors === 0,
        JSON.stringify(errs.details)
      );
    } finally {
      await session.close();
    }
  }

  // Scenario #5: WebGL 2 Fallback Showcase (?forceWebGL=1)
  {
    const session = await createTrackedPage(browser, normalizedBase);
    try {
      await session.page.goto(
        buildAuroraUrl(normalizedBase, { forceWebGL: 1, autoenter: 1, vista: 1, quality: 'high' }),
        { waitUntil: 'domcontentloaded' }
      );
      await waitForDebugBridge(session.page);
      await session.page.waitForTimeout(1000);
      await session.page.keyboard.press('KeyH');
      await session.page.waitForTimeout(1800);
      const tel = await session.page.evaluate(() => window.__AURORA_DEBUG__.getTelemetry());
      const fileName = 'vista-01-webgl2.png';
      const filePath = path.join(screenshotsDir, fileName);
      const buf = await session.page.screenshot({ path: filePath, type: 'png' });
      const variance = await analyzeScreenshotVariance(session.page, buf);
      const errs = session.tracker.summary();

      rec.assert(
        T,
        'T4.1.webgl2-showcase',
        'WebGL 2 fallback showcase renders Vista #1 cleanly',
        tel.backend === 'webgl2' && buf.byteLength > 10000 && variance.overall.stdDev > 3.0 && errs.totalErrors === 0,
        `backend=${tel.backend} bytes=${buf.byteLength} stdDev=${variance.overall.stdDev} errors=${errs.totalErrors}`
      );
      extraCaptures.push({
        title: 'Vista #1 — WebGL 2 Fallback (?forceWebGL=1)',
        fileName,
        filePath,
        telemetry: tel,
      });
    } finally {
      await session.close();
    }
  }

  // -------------------------------------------------------------------------
  // T4.2 Side-by-Side HTML Comparison Gallery
  // -------------------------------------------------------------------------
  const galleryPath = path.join(outDir, 'gallery.html');
  const cardsHtml = capturedVistas
    .map((v) => {
      const refSrc = toHtmlSafePath(outDir, path.join(repoRoot, v.refImage));
      const capSrc = toHtmlSafePath(outDir, v.filePath);
      return `
      <section class="vista-card">
        <header>
          <div>
            <h2>#${String(v.id).padStart(2, '0')} · ${escapeHtml(v.name)}</h2>
            <p>${escapeHtml(v.subtitle)}</p>
          </div>
          <div class="badges">
            <span class="badge">${escapeHtml(v.telemetry.backend.toUpperCase())}</span>
            <span class="badge">${v.telemetry.fps} FPS</span>
            <span class="badge">${v.telemetry.drawCalls} draws</span>
            <span class="badge">${v.telemetry.triangles.toLocaleString()} tris</span>
          </div>
        </header>
        <div class="pair">
          <figure>
            <img src="${escapeHtml(refSrc)}" alt="Reference ${v.id}" loading="lazy" />
            <figcaption>Reference (${escapeHtml(v.refImage)})</figcaption>
          </figure>
          <figure>
            <img src="${escapeHtml(capSrc)}" alt="Captured ${v.id}" loading="lazy" />
            <figcaption>Captured (${escapeHtml(v.fileName)})</figcaption>
          </figure>
        </div>
      </section>`;
    })
    .join('\n');

  const extrasHtml = extraCaptures
    .map((e) => {
      const capSrc = toHtmlSafePath(outDir, e.filePath);
      return `
      <figure class="extra-card">
        <img src="${escapeHtml(capSrc)}" alt="${escapeHtml(e.title)}" loading="lazy" />
        <figcaption>
          <strong>${escapeHtml(e.title)}</strong> · ${escapeHtml(e.telemetry.backend.toUpperCase())} ·
          ${e.telemetry.fps} FPS · ${e.telemetry.drawCalls} draws
        </figcaption>
      </figure>`;
    })
    .join('\n');

  const galleryHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Aurora World V2 — 11-Vista E2E Visual Comparison Gallery</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; padding: 28px; background: #0c1018; color: #e6edf7; font-family: system-ui, -apple-system, sans-serif; }
    h1 { margin: 0 0 6px; font-size: 24px; }
    .meta { color: #96a4bd; margin-bottom: 24px; font-size: 14px; }
    .vista-card { background: #141b29; border: 1px solid #243047; border-radius: 12px; padding: 16px; margin-bottom: 20px; }
    .vista-card header { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 12px; }
    .vista-card h2 { margin: 0; font-size: 18px; }
    .vista-card p { margin: 2px 0 0; color: #96a4bd; font-size: 13px; }
    .badges { display: flex; gap: 8px; flex-wrap: wrap; }
    .badge { background: #1f2b40; border: 1px solid #324463; border-radius: 999px; padding: 4px 10px; font-size: 12px; color: #b9d4ff; }
    .pair { display: grid; grid-template-columns: 320px 1fr; gap: 16px; align-items: start; }
    .pair figure, .extra-card { margin: 0; background: #0a0e16; border-radius: 8px; padding: 8px; border: 1px solid #1e283b; }
    .pair img, .extra-card img { width: 100%; height: auto; display: block; border-radius: 4px; max-height: 520px; object-fit: contain; }
    figcaption { margin-top: 6px; font-size: 12px; color: #96a4bd; }
    .extras { display: grid; grid-template-columns: repeat(auto-fit, minmax(360px, 1fr)); gap: 16px; margin-top: 24px; }
    @media (max-width: 900px) { .pair { grid-template-columns: 1fr; } }
  </style>
</head>
<body>
  <h1>Aurora World — 11-Vista E2E Visual Comparison Gallery</h1>
  <div class="meta">Generated ${escapeHtml(new Date().toISOString())} · Mode: ${escapeHtml(rec.mode)} · Target: ${escapeHtml(normalizedBase)}</div>
  ${cardsHtml}
  <h2>Aurora Night &amp; WebGL 2 Fallback Captures</h2>
  <div class="extras">${extrasHtml}</div>
</body>
</html>`;

  fs.writeFileSync(galleryPath, galleryHtml, 'utf8');
  rec.assert(
    T,
    'T4.2.gallery-html',
    'Generated side-by-side HTML comparison gallery (gallery.html)',
    fs.existsSync(galleryPath) && capturedVistas.length === 11,
    galleryPath
  );

  // -------------------------------------------------------------------------
  // T4.3 Optional Live URL Verification inside Tier 4
  // -------------------------------------------------------------------------
  if (liveUrl) {
    const normalizedLive = liveUrl.endsWith('/') ? liveUrl : `${liveUrl}/`;
    const alreadyRanLiveBrowsers = normalizedLive === normalizedBase;
    if (!(alreadyRanLiveBrowsers && ranTier1)) {
      await runLiveVerification({
        browser,
        liveUrl,
        rec,
        tierLabel: T,
        skipBrowserChecks: alreadyRanLiveBrowsers,
        skipManifestChecks: ranTier1,
      });
    }
  }

  return { galleryPath, capturedVistasCount: capturedVistas.length };
}
