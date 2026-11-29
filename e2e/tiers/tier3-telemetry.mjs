import fs from 'node:fs';
import path from 'node:path';
import {
  analyzeScreenshotVariance,
  buildAuroraUrl,
  createTrackedPage,
  formatFpsDetail,
  isSmoothFps40,
  waitForDebugBridge,
  waitFramesAndSampleTelemetry,
} from '../lib/browser.mjs';
import { CORE_MODEL_KEYS } from '../lib/vistas.mjs';

const TELEMETRY_MATRIX = [
  {
    backend: 'webgpu',
    forceWebGL: false,
    quality: 'balanced',
    vistas: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    checkFps40: true,
  },
  { backend: 'webgpu', forceWebGL: false, quality: 'high', vistas: [1, 8], checkFps40: true },
  { backend: 'webgpu', forceWebGL: false, quality: 'ultra', vistas: [1, 8], checkFps40: false },
  { backend: 'webgl2', forceWebGL: true, quality: 'balanced', vistas: [1, 3, 8, 10], checkFps40: true },
  { backend: 'webgl2', forceWebGL: true, quality: 'high', vistas: [1, 8], checkFps40: true },
  { backend: 'webgl2', forceWebGL: true, quality: 'ultra', vistas: [1, 8], checkFps40: false },
];

export async function runTier3({ browser, baseUrl, outDir, rec }) {
  const T = 'Tier 3';
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;

  // -------------------------------------------------------------------------
  // T3.1 Combined Multi-System Stress Tour
  // -------------------------------------------------------------------------
  {
    const session = await createTrackedPage(browser, normalizedBase);
    try {
      await session.page.goto(buildAuroraUrl(normalizedBase, { autoenter: 1, vista: 1, quality: 'high' }), {
        waitUntil: 'domcontentloaded',
      });
      await waitForDebugBridge(session.page);
      await session.page.waitForTimeout(800);

      await session.page.evaluate(() => window.__AURORA_DEBUG__.setMode('flight'));
      await session.page.locator('canvas').click();
      await session.page.waitForTimeout(150);

      const beforeFlight = await session.page.evaluate(() => window.__AURORA_DEBUG__.getTelemetry());
      await session.page.keyboard.down('KeyW');
      await session.page.keyboard.down('KeyD');
      for (const phase of [0.0, 0.5, 1.0]) {
        await session.page.evaluate((p) => window.__AURORA_DEBUG__.setSkyPhase(p), phase);
        await session.page.waitForTimeout(450);
      }
      await session.page.keyboard.up('KeyD');
      await session.page.keyboard.up('KeyW');
      const afterFlight = await session.page.evaluate(() => window.__AURORA_DEBUG__.getTelemetry());
      const flightDist = Math.hypot(
        afterFlight.cameraPos[0] - beforeFlight.cameraPos[0],
        afterFlight.cameraPos[2] - beforeFlight.cameraPos[2]
      );

      await session.page.evaluate(() => {
        window.__AURORA_DEBUG__.warpToVista(8, true);
        window.__AURORA_DEBUG__.setQuality('balanced');
      });
      await session.page.waitForTimeout(600);
      await session.page.evaluate(() => window.__AURORA_DEBUG__.setQuality('high'));
      await session.page.waitForTimeout(600);

      const tel = await session.page.evaluate(() => window.__AURORA_DEBUG__.getTelemetry());
      const errs = session.tracker.summary();
      rec.assert(
        T,
        'T3.1.combined-stress-tour',
        'Combined flight + skyPhase sweep + Vista #8 warp + quality toggle completes cleanly',
        flightDist > 5 &&
          afterFlight.skyPhase >= 0.98 &&
          tel.quality === 'high' &&
          Number.isFinite(tel.fps) &&
          tel.drawCalls > 0 &&
          errs.totalErrors === 0,
        `flightDist=${flightDist.toFixed(1)}m afterSky=${afterFlight.skyPhase} tel=${JSON.stringify(tel)} errors=${errs.totalErrors}`
      );
    } finally {
      await session.close();
    }
  }

  // -------------------------------------------------------------------------
  // T3.2 Steady-State Telemetry Matrix (WebGPU & ?forceWebGL=1)
  // -------------------------------------------------------------------------
  const samples = [];
  let hardwareInfo = null;

  for (const group of TELEMETRY_MATRIX) {
    const session = await createTrackedPage(browser, normalizedBase);
    try {
      const params = {
        autoenter: 1,
        vista: group.vistas[0],
        quality: group.quality,
      };
      if (group.forceWebGL) params.forceWebGL = 1;

      await session.page.goto(buildAuroraUrl(normalizedBase, params), { waitUntil: 'domcontentloaded' });
      await waitForDebugBridge(session.page);

      if (!hardwareInfo) {
        hardwareInfo = await session.page.evaluate(async () => {
          let webgpuVendor = null;
          let webgpuArch = null;
          if (navigator.gpu) {
            try {
              const adapter = await navigator.gpu.requestAdapter();
              if (adapter && adapter.info) {
                webgpuVendor = adapter.info.vendor || null;
                webgpuArch = adapter.info.architecture || null;
              }
            } catch {
              // ignore
            }
          }
          const canvas = document.createElement('canvas');
          const gl = canvas.getContext('webgl2');
          let glRenderer = null;
          if (gl) {
            const dbg = gl.getExtension('WEBGL_debug_renderer_info');
            glRenderer = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
          }
          return { webgpuVendor, webgpuArch, glRenderer };
        });
      }

      for (const vistaId of group.vistas) {
        await session.page.evaluate((id) => window.__AURORA_DEBUG__.warpToVista(id, true), vistaId);
        const sample = await waitFramesAndSampleTelemetry(session.page, 2500, 3000);
        const record = {
          expectedBackend: group.backend,
          vistaId,
          ...sample,
        };
        samples.push(record);

        const tag = `${group.backend}.${group.quality}.vista-${vistaId}`;
        rec.assert(
          T,
          `T3.2.${tag}.backend`,
          `${tag} runs on expected ${group.backend} backend`,
          sample.backend === group.backend,
          `actual=${sample.backend}`
        );
        rec.assert(
          T,
          `T3.2.${tag}.budget`,
          `${tag} meets drawCalls < 250 and triangles > 50000`,
          sample.drawCalls > 0 && sample.drawCalls < 250 && sample.triangles > 50000 && Number.isFinite(sample.rafFps),
          `drawCalls=${sample.drawCalls} tris=${sample.triangles} rafFps=${sample.rafFps} telFps=${sample.telemetryFps}`
        );

        if (group.checkFps40) {
          rec.gateV2(
            T,
            `T3.2.${tag}.fps40`,
            `${tag} maintains >= 40 FPS steady-state (non-dropping)`,
            isSmoothFps40(sample),
            formatFpsDetail(sample)
          );
        }
      }

      const errs = session.tracker.summary();
      rec.assert(
        T,
        `T3.2.${group.backend}.${group.quality}.clean`,
        `${group.backend} ${group.quality} telemetry sweep has 0 errors`,
        errs.totalErrors === 0,
        JSON.stringify(errs.details)
      );
    } finally {
      await session.close();
    }
  }

  // -------------------------------------------------------------------------
  // T3.3 Pixel Variance & V2 Asset Readiness
  // -------------------------------------------------------------------------
  {
    const session = await createTrackedPage(browser, normalizedBase);
    try {
      await session.page.goto(buildAuroraUrl(normalizedBase, { autoenter: 1, vista: 1, quality: 'high' }), {
        waitUntil: 'domcontentloaded',
      });
      await waitForDebugBridge(session.page);
      for (const vistaId of [1, 3, 8]) {
        await session.page.evaluate((id) => window.__AURORA_DEBUG__.warpToVista(id, true), vistaId);
        await session.page.waitForTimeout(1000);
        const variance = await analyzeScreenshotVariance(session.page);
        rec.assert(
          T,
          `T3.3.pixel-variance.vista-${vistaId}`,
          `Vista #${vistaId} renders distinct sky/mid/ground pixel variance`,
          variance.skyBand.stdDev > 1.5 && variance.midBand.stdDev > 2.5 && variance.groundBand.stdDev > 2.5,
          JSON.stringify(variance)
        );
      }
    } finally {
      await session.close();
    }

    const manifestRes = await fetch(new URL('assets/manifest.json', normalizedBase).toString());
    const manifest = await manifestRes.json();
    let allModelsReady = true;
    for (const key of CORE_MODEL_KEYS) {
      const rel = manifest.models?.[key];
      if (!rel) {
        allModelsReady = false;
        continue;
      }
      const res = await fetch(new URL(rel, normalizedBase).toString());
      const buf = await res.arrayBuffer();
      if (!res.ok || buf.byteLength < 5120) {
        allModelsReady = false;
      }
    }
    rec.gateV2(
      T,
      'T3.3.v2-models-5kb',
      'All 11 V2 core .glb models are non-null and >= 5 KB',
      allModelsReady,
      `allModelsReady=${allModelsReady}`
    );
  }

  fs.mkdirSync(outDir, { recursive: true });
  const telemetryPath = path.join(outDir, 'telemetry.json');
  const telemetrySummary = {
    generatedAt: new Date().toISOString(),
    hardwareInfo,
    sampleCount: samples.length,
    minRafFps: samples.reduce((m, s) => Math.min(m, s.rafFps), Infinity),
    minRafAvgFps: samples.reduce((m, s) => Math.min(m, s.rafAvgFps), Infinity),
    minTelemetryFps: samples.reduce((m, s) => Math.min(m, s.telemetryFps), Infinity),
    maxDrawCalls: samples.reduce((m, s) => Math.max(m, s.drawCalls), 0),
    maxP95Ms: samples.reduce((m, s) => Math.max(m, s.rafP95Ms), 0),
    samples,
  };
  fs.writeFileSync(telemetryPath, JSON.stringify(telemetrySummary, null, 2), 'utf8');

  return { telemetryPath, telemetrySummary };
}
