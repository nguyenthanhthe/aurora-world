import {
  analyzeScreenshotVariance,
  buildAuroraUrl,
  createTrackedPage,
  enterWorldInteractive,
  waitForDebugBridge,
} from '../lib/browser.mjs';
import { verifyManifestAndAssets } from '../lib/manifest.mjs';
import {
  QUALITY_PRESETS,
  SKY_LABELS,
  VISTAS,
} from '../lib/vistas.mjs';

export async function runTier1({ browser, baseUrl, rec }) {
  const T = 'Tier 1';
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;

  // -------------------------------------------------------------------------
  // T1.1 Manifest & Asset Integrity (Feature #1)
  // -------------------------------------------------------------------------
  await verifyManifestAndAssets({
    baseUrl: normalizedBase,
    rec,
    tier: T,
    prefix: 'T1.1',
    assetVerb: 'fetch',
  });

  // -------------------------------------------------------------------------
  // T1.2 Dual-Backend Boot, Loading Flow & Debug Contract (Features #14, #15, #16)
  // -------------------------------------------------------------------------
  // Case A: Interactive WebGPU Boot
  {
    const session = await createTrackedPage(browser, normalizedBase);
    try {
      const url = buildAuroraUrl(normalizedBase, { vista: 1, quality: 'balanced' });
      await session.page.goto(url, { waitUntil: 'domcontentloaded' });
      const loadingVisible = await session.page.locator('.aurora-loading').isVisible();
      rec.assert(T, 'T1.2.interactive-loading-visible', 'Loading overlay is initially visible', loadingVisible);
      await enterWorldInteractive(session.page);
      const hiddenCount = await session.page.locator('.aurora-loading.hidden').count();
      const tel = await session.page.evaluate(() => window.__AURORA_DEBUG__.getTelemetry());
      const errs = session.tracker.summary();
      rec.assert(T, 'T1.2.interactive-loading-hidden', 'Loading overlay hides after ENTER WORLD click', hiddenCount === 1);
      rec.assert(T, 'T1.2.interactive-webgpu', 'Default boot initializes WebGPU backend', tel.backend === 'webgpu', `backend=${tel.backend}`);
      rec.assert(
        T,
        'T1.2.interactive-clean',
        'Interactive WebGPU boot has 0 console/page/request/external errors',
        errs.totalErrors === 0,
        JSON.stringify(errs.details)
      );
    } finally {
      await session.close();
    }
  }

  // Case B: ?autoenter=1 WebGPU + Canvas variance + __AURORA_DEBUG__ contract
  {
    const session = await createTrackedPage(browser, normalizedBase);
    try {
      const url = buildAuroraUrl(normalizedBase, { autoenter: 1, vista: 1, quality: 'high' });
      await session.page.goto(url, { waitUntil: 'domcontentloaded' });
      await waitForDebugBridge(session.page);
      await session.page.locator('.aurora-loading.hidden').waitFor({ state: 'attached', timeout: 30000 });
      await session.page.waitForTimeout(1000);

      const canvasBox = await session.page.locator('canvas').boundingBox();
      rec.assert(
        T,
        'T1.2.autoenter-canvas-size',
        'Canvas matches 1280x720 viewport',
        Boolean(canvasBox && Math.abs(canvasBox.width - 1280) <= 2 && Math.abs(canvasBox.height - 720) <= 2),
        JSON.stringify(canvasBox)
      );

      const contract = await session.page.evaluate(() => {
        const d = window.__AURORA_DEBUG__;
        const t = d.getTelemetry();
        return {
          methodsOk:
            typeof d.getTelemetry === 'function' &&
            typeof d.warpToVista === 'function' &&
            typeof d.setSkyPhase === 'function' &&
            typeof d.setQuality === 'function' &&
            typeof d.setMode === 'function' &&
            typeof d.enterWorld === 'function',
          telemetryOk:
            (t.backend === 'webgpu' || t.backend === 'webgl2') &&
            typeof t.fps === 'number' &&
            typeof t.frameMs === 'number' &&
            typeof t.drawCalls === 'number' &&
            typeof t.triangles === 'number' &&
            (t.mode === 'walk' || t.mode === 'flight') &&
            typeof t.skyPhase === 'number' &&
            Array.isArray(t.cameraPos) &&
            t.cameraPos.length === 3,
          t,
        };
      });
      rec.assert(T, 'T1.2.debug-methods', '__AURORA_DEBUG__ exposes all 6 contract methods', contract.methodsOk);
      rec.assert(T, 'T1.2.debug-telemetry', 'getTelemetry() returns valid typed snapshot', contract.telemetryOk, JSON.stringify(contract.t));

      const variance = await analyzeScreenshotVariance(session.page);
      rec.assert(
        T,
        'T1.2.webgpu-nonblank',
        'WebGPU canvas renders non-blank imagery with pixel variance',
        variance.overall.stdDev > 3.0 && variance.overall.mean > 2.0,
        JSON.stringify(variance.overall)
      );

      const errs = session.tracker.summary();
      rec.assert(T, 'T1.2.autoenter-clean', 'Autoenter WebGPU boot has 0 errors', errs.totalErrors === 0, JSON.stringify(errs.details));
    } finally {
      await session.close();
    }
  }

  // Case C: ?forceWebGL=1 WebGL 2 Fallback Boot
  {
    const session = await createTrackedPage(browser, normalizedBase);
    try {
      const url = buildAuroraUrl(normalizedBase, { forceWebGL: 1, autoenter: 1, vista: 1, quality: 'balanced' });
      await session.page.goto(url, { waitUntil: 'domcontentloaded' });
      await waitForDebugBridge(session.page);
      await session.page.waitForTimeout(1200);
      const tel = await session.page.evaluate(() => window.__AURORA_DEBUG__.getTelemetry());
      const variance = await analyzeScreenshotVariance(session.page);
      const errs = session.tracker.summary();

      rec.assert(T, 'T1.2.webgl2-backend', '?forceWebGL=1 initializes webgl2 backend', tel.backend === 'webgl2', `backend=${tel.backend}`);
      rec.assert(
        T,
        'T1.2.webgl2-nonblank',
        'WebGL 2 canvas renders non-blank imagery',
        variance.overall.stdDev > 3.0 && variance.overall.mean > 2.0,
        JSON.stringify(variance.overall)
      );
      rec.assert(
        T,
        'T1.2.webgl2-clean',
        'WebGL 2 fallback boot has 0 console/shader/page/request errors',
        errs.totalErrors === 0,
        JSON.stringify(errs.details)
      );
    } finally {
      await session.close();
    }
  }

  // -------------------------------------------------------------------------
  // T1.3 All 11 Vistas Navigation (URL ?vista=, warpToVista, Hotkeys, Atlas Drawer)
  // -------------------------------------------------------------------------
  for (const spotId of [1, 3, 8, 11]) {
    const vista = VISTAS[spotId - 1];
    const session = await createTrackedPage(browser, normalizedBase);
    try {
      const url = buildAuroraUrl(normalizedBase, { vista: spotId, autoenter: 1, quality: 'balanced' });
      await session.page.goto(url, { waitUntil: 'domcontentloaded' });
      await waitForDebugBridge(session.page);
      await session.page.waitForTimeout(500);
      const tel = await session.page.evaluate(() => window.__AURORA_DEBUG__.getTelemetry());
      const distXZ = Math.hypot(tel.cameraPos[0] - vista.vistaPos[0], tel.cameraPos[2] - vista.vistaPos[2]);
      const errs = session.tracker.summary();
      rec.assert(
        T,
        `T1.3.url-vista-${spotId}`,
        `?vista=${spotId} spawns camera at Vista #${spotId} (${vista.name})`,
        distXZ <= 1.5 && tel.cameraPos[1] >= vista.vistaPos[1] - 0.5,
        `cameraPos=${JSON.stringify(tel.cameraPos)} expected=${JSON.stringify(vista.vistaPos)}`
      );
      rec.assert(
        T,
        `T1.3.url-vista-${spotId}-clean`,
        `?vista=${spotId} has 0 errors`,
        errs.totalErrors === 0,
        JSON.stringify(errs.details)
      );
    } finally {
      await session.close();
    }
  }

  // Reuse single WebGPU session for all 11 warpToVista + hotkeys + Atlas drawer + Sky/Quality/HUD + Walk/Flight
  {
    const session = await createTrackedPage(browser, normalizedBase);
    try {
      await session.page.goto(buildAuroraUrl(normalizedBase, { autoenter: 1, vista: 1, quality: 'balanced' }), {
        waitUntil: 'domcontentloaded',
      });
      await waitForDebugBridge(session.page);
      await session.page.waitForTimeout(800);

      for (const vista of VISTAS) {
        await session.page.evaluate((id) => window.__AURORA_DEBUG__.warpToVista(id, true), vista.id);
        await session.page.waitForTimeout(250);
        const tel = await session.page.evaluate(() => window.__AURORA_DEBUG__.getTelemetry());
        const distXZ = Math.hypot(tel.cameraPos[0] - vista.vistaPos[0], tel.cameraPos[2] - vista.vistaPos[2]);
        rec.assert(
          T,
          `T1.3.warp-${vista.id}`,
          `warpToVista(${vista.id}, true) places camera at ${vista.name}`,
          distXZ <= 1.5 && tel.cameraPos[1] >= vista.vistaPos[1] - 0.5 && tel.drawCalls > 0 && tel.triangles > 10000,
          `pos=${JSON.stringify(tel.cameraPos)} calls=${tel.drawCalls} tris=${tel.triangles}`
        );
      }

      // Keyboard hotkeys spot-checks (1, 3, 6, 8, 0, -)
      for (const vista of [VISTAS[0], VISTAS[2], VISTAS[5], VISTAS[7], VISTAS[9], VISTAS[10]]) {
        await session.page.keyboard.press(vista.hotkey);
        let tel = null;
        let distXZ = Infinity;
        for (let attempt = 0; attempt < 15; attempt++) {
          await session.page.waitForTimeout(200);
          tel = await session.page.evaluate(() => window.__AURORA_DEBUG__.getTelemetry());
          distXZ = Math.hypot(tel.cameraPos[0] - vista.vistaPos[0], tel.cameraPos[2] - vista.vistaPos[2]);
          if (distXZ <= 2.5) break;
        }
        rec.assert(
          T,
          `T1.3.hotkey-${vista.id}`,
          `Hotkey "${vista.keyLabel}" glides camera to Vista #${vista.id}`,
          distXZ <= 2.5,
          `pos=${JSON.stringify(tel.cameraPos)} expected=${JSON.stringify(vista.vistaPos)}`
        );
      }

      // Atlas Drawer .vista-card clicks
      for (const cardVista of [VISTAS[1], VISTAS[4], VISTAS[8]]) {
        await session.page.keyboard.press('Tab');
        await session.page.locator('.atlas-drawer.open').waitFor({ state: 'visible', timeout: 5000 });
        await session.page.locator('[data-vistas] .vista-card').nth(cardVista.id - 1).click();
        let tel = null;
        let distXZ = Infinity;
        for (let attempt = 0; attempt < 15; attempt++) {
          await session.page.waitForTimeout(200);
          tel = await session.page.evaluate(() => window.__AURORA_DEBUG__.getTelemetry());
          distXZ = Math.hypot(tel.cameraPos[0] - cardVista.vistaPos[0], tel.cameraPos[2] - cardVista.vistaPos[2]);
          if (distXZ <= 2.5) break;
        }
        const drawerOpen = await session.page.locator('.atlas-drawer.open').count();
        rec.assert(
          T,
          `T1.3.drawer-card-${cardVista.id}`,
          `Atlas Drawer .vista-card #${cardVista.id} warps and closes drawer`,
          drawerOpen === 0 && distXZ <= 2.5,
          `drawerOpen=${drawerOpen} pos=${JSON.stringify(tel.cameraPos)}`
        );
      }

      // -----------------------------------------------------------------------
      // T1.4 Sky Phases, Quality Presets & HUD Controls
      // -----------------------------------------------------------------------
      for (const skySpec of SKY_LABELS) {
        await session.page.evaluate((p) => window.__AURORA_DEBUG__.setSkyPhase(p), skySpec.phase);
        await session.page.waitForTimeout(150);
        const tel = await session.page.evaluate(() => window.__AURORA_DEBUG__.getTelemetry());
        const label = (await session.page.locator('[data-sky-label]').textContent())?.trim();
        rec.assert(
          T,
          `T1.4.setSky-${skySpec.phase}`,
          `setSkyPhase(${skySpec.phase}) updates skyPhase & HUD label "${skySpec.label}"`,
          Math.abs(tel.skyPhase - skySpec.phase) < 0.02 && label === skySpec.label,
          `skyPhase=${tel.skyPhase} label="${label}"`
        );
      }

      // HUD slider interaction
      await session.page.keyboard.press('Tab');
      await session.page.locator('.atlas-drawer.open').waitFor({ state: 'visible', timeout: 5000 });
      await session.page.locator('[data-sky]').evaluate((el) => {
        el.value = '0.50';
        el.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await session.page.waitForTimeout(150);
      const sliderLabel = (await session.page.locator('[data-sky-label]').textContent())?.trim();
      const sliderTel = await session.page.evaluate(() => window.__AURORA_DEBUG__.getTelemetry());
      rec.assert(
        T,
        'T1.4.hud-sky-slider',
        'HUD [data-sky] slider updates skyPhase & label',
        Math.abs(sliderTel.skyPhase - 0.5) < 0.02 && sliderLabel === 'Golden Hour',
        `skyPhase=${sliderTel.skyPhase} label="${sliderLabel}"`
      );

      // HUD preset buttons & setQuality
      for (const preset of QUALITY_PRESETS) {
        await session.page.locator(`[data-preset="${preset}"]`).click();
        await session.page.waitForTimeout(450);
        const tel = await session.page.evaluate(() => window.__AURORA_DEBUG__.getTelemetry());
        const active = await session.page.locator(`[data-preset="${preset}"].active`).count();
        rec.assert(
          T,
          `T1.4.hud-preset-${preset}`,
          `HUD quality button "${preset}" switches active preset`,
          tel.quality === preset && active === 1,
          `quality=${tel.quality} active=${active}`
        );
      }
      await session.page.locator('[data-preset="balanced"]').click();
      await session.page.waitForTimeout(350);

      // Escape closes drawer, H toggles cinema mode, P triggers photo capture
      await session.page.keyboard.press('Escape');
      await session.page.waitForTimeout(150);
      const drawerAfterEsc = await session.page.locator('.atlas-drawer.open').count();
      rec.assert(T, 'T1.4.hud-escape', 'Escape closes Atlas Drawer', drawerAfterEsc === 0);

      await session.page.keyboard.press('KeyH');
      await session.page.waitForTimeout(100);
      const cinemaOn = await session.page.locator('.hud-root.cinema-hidden').count();
      await session.page.keyboard.press('KeyH');
      await session.page.waitForTimeout(100);
      const cinemaOff = await session.page.locator('.hud-root.cinema-hidden').count();
      rec.assert(
        T,
        'T1.4.hud-cinema',
        'KeyH toggles Cinema Mode on and off',
        cinemaOn === 1 && cinemaOff === 0,
        `cinemaOn=${cinemaOn} cinemaOff=${cinemaOff}`
      );

      const downloadPromise = session.page.waitForEvent('download', { timeout: 3000 }).catch(() => null);
      await session.page.keyboard.press('KeyP');
      const cinemaDuringPhoto = await session.page.locator('.hud-root.cinema-hidden').count();
      const download = await downloadPromise;
      const dlFilename = download ? download.suggestedFilename() : null;
      await session.page.waitForTimeout(450);
      const cinemaAfterPhoto = await session.page.locator('.hud-root.cinema-hidden').count();
      rec.assert(
        T,
        'T1.4.hud-photo',
        'KeyP snapshot triggers PNG download, hides HUD briefly, and restores HUD visibility',
        Boolean(dlFilename && /^aurora-world-\d+\.png$/.test(dlFilename)) &&
          cinemaDuringPhoto === 1 &&
          cinemaAfterPhoto === 0,
        `download=${String(dlFilename)} cinemaDuring=${cinemaDuringPhoto} cinemaAfter=${cinemaAfterPhoto}`
      );

      // -----------------------------------------------------------------------
      // T1.5 Walk & Flight Movement
      // -----------------------------------------------------------------------
      await session.page.evaluate(() => {
        window.__AURORA_DEBUG__.warpToVista(1, true);
        window.__AURORA_DEBUG__.setMode('walk');
      });
      await session.page.waitForTimeout(250);
      await session.page.locator('canvas').click();
      await session.page.waitForTimeout(150);
      const pointerLocked = await session.page.evaluate(() => document.pointerLockElement !== null);
      rec.assert(T, 'T1.5.pointer-lock', 'Clicking canvas acquires Pointer Lock', pointerLocked);

      const walkStart = await session.page.evaluate(() => window.__AURORA_DEBUG__.getTelemetry());
      await session.page.keyboard.down('KeyW');
      await session.page.waitForTimeout(500);
      await session.page.keyboard.up('KeyW');
      await session.page.waitForTimeout(100);
      const walkEnd = await session.page.evaluate(() => window.__AURORA_DEBUG__.getTelemetry());
      const walkDist = Math.hypot(walkEnd.cameraPos[0] - walkStart.cameraPos[0], walkEnd.cameraPos[2] - walkStart.cameraPos[2]);
      rec.assert(
        T,
        'T1.5.walk-keyw',
        'KeyW advances camera position in Walk Mode',
        walkEnd.mode === 'walk' && walkDist > 1.5,
        `walkDist=${walkDist.toFixed(2)}m start=${JSON.stringify(walkStart.cameraPos)} end=${JSON.stringify(walkEnd.cameraPos)}`
      );

      // Toggle Flight via KeyF
      await session.page.keyboard.press('KeyF');
      await session.page.waitForTimeout(150);
      const flightInit = await session.page.evaluate(() => window.__AURORA_DEBUG__.getTelemetry());
      rec.assert(
        T,
        'T1.5.flight-keyf',
        'KeyF enters Flight Mode with vertical lift',
        flightInit.mode === 'flight' && flightInit.cameraPos[1] > walkEnd.cameraPos[1] + 1.0,
        `mode=${flightInit.mode} y=${flightInit.cameraPos[1]} prevY=${walkEnd.cameraPos[1]}`
      );

      await session.page.keyboard.down('Space');
      await session.page.keyboard.down('KeyW');
      await session.page.waitForTimeout(600);
      await session.page.keyboard.up('KeyW');
      await session.page.keyboard.up('Space');
      await session.page.waitForTimeout(100);
      const flightMoved = await session.page.evaluate(() => window.__AURORA_DEBUG__.getTelemetry());
      const flightHoriz = Math.hypot(
        flightMoved.cameraPos[0] - flightInit.cameraPos[0],
        flightMoved.cameraPos[2] - flightInit.cameraPos[2]
      );
      rec.assert(
        T,
        'T1.5.flight-climb',
        'Space + KeyW climbs and moves horizontally in Flight Mode',
        flightMoved.cameraPos[1] > flightInit.cameraPos[1] + 3.0 && flightHoriz > 3.0,
        `dy=${(flightMoved.cameraPos[1] - flightInit.cameraPos[1]).toFixed(1)}m dXZ=${flightHoriz.toFixed(1)}m`
      );

      await session.page.keyboard.press('KeyF');
      await session.page.waitForTimeout(150);
      const backToWalk = await session.page.evaluate(() => window.__AURORA_DEBUG__.getTelemetry());
      rec.assert(T, 'T1.5.flight-exit', 'KeyF returns from Flight Mode to Walk Mode', backToWalk.mode === 'walk');

      const errs = session.tracker.summary();
      rec.assert(
        T,
        'T1.5.tour-clean',
        'All Tier 1 interactive navigation/sky/quality/movement operations produced 0 errors',
        errs.totalErrors === 0,
        JSON.stringify(errs.details)
      );
    } finally {
      await session.close();
    }
  }

  // URL ?sky= and ?quality= spot-checks
  for (const sky of [0, 0.5, 1.0]) {
    const session = await createTrackedPage(browser, normalizedBase);
    try {
      await session.page.goto(buildAuroraUrl(normalizedBase, { autoenter: 1, vista: 1, sky, quality: 'balanced' }), {
        waitUntil: 'domcontentloaded',
      });
      await waitForDebugBridge(session.page);
      await session.page.waitForTimeout(300);
      const tel = await session.page.evaluate(() => window.__AURORA_DEBUG__.getTelemetry());
      const errs = session.tracker.summary();
      rec.assert(
        T,
        `T1.4.url-sky-${sky}`,
        `?sky=${sky} sets initial skyPhase=${sky}`,
        Math.abs(tel.skyPhase - sky) < 0.02 && errs.totalErrors === 0,
        `skyPhase=${tel.skyPhase} errors=${errs.totalErrors}`
      );
    } finally {
      await session.close();
    }
  }

  for (const q of ['balanced', 'ultra']) {
    const session = await createTrackedPage(browser, normalizedBase);
    try {
      await session.page.goto(buildAuroraUrl(normalizedBase, { autoenter: 1, vista: 1, quality: q }), {
        waitUntil: 'domcontentloaded',
      });
      await waitForDebugBridge(session.page);
      await session.page.waitForTimeout(400);
      const tel = await session.page.evaluate(() => window.__AURORA_DEBUG__.getTelemetry());
      const errs = session.tracker.summary();
      rec.assert(
        T,
        `T1.4.url-quality-${q}`,
        `?quality=${q} sets active preset to ${q} with 0 errors`,
        tel.quality === q && errs.totalErrors === 0,
        `quality=${tel.quality} errors=${errs.totalErrors}`
      );
    } finally {
      await session.close();
    }
  }
}
