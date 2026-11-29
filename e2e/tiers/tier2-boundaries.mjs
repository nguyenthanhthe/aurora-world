import {
  buildAuroraUrl,
  createTrackedPage,
  waitForDebugBridge,
} from '../lib/browser.mjs';
import { VISTAS, WORLD_LIMITS } from '../lib/vistas.mjs';

function allFinite(arr) {
  return Array.isArray(arr) && arr.every((v) => Number.isFinite(v));
}

export async function runTier2({ browser, baseUrl, rec }) {
  const T = 'Tier 2';
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;

  // -------------------------------------------------------------------------
  // T2.1 Invalid URL Parameter Resilience
  // -------------------------------------------------------------------------
  const invalidParamCases = [
    {
      id: 'vista-999',
      params: { vista: 999, autoenter: 1, quality: 'balanced' },
      check: (t) => Math.hypot(t.cameraPos[0] - VISTAS[0].vistaPos[0], t.cameraPos[2] - VISTAS[0].vistaPos[2]) <= 2.0,
      desc: '?vista=999 falls back cleanly to Vista #1',
    },
    {
      id: 'vista-neg',
      params: { vista: -1, autoenter: 1, quality: 'balanced' },
      check: (t) => Math.hypot(t.cameraPos[0] - VISTAS[0].vistaPos[0], t.cameraPos[2] - VISTAS[0].vistaPos[2]) <= 2.0,
      desc: '?vista=-1 falls back cleanly to Vista #1',
    },
    {
      id: 'vista-nan',
      params: { vista: 'abc', autoenter: 1, quality: 'balanced' },
      check: (t) => Math.hypot(t.cameraPos[0] - VISTAS[0].vistaPos[0], t.cameraPos[2] - VISTAS[0].vistaPos[2]) <= 2.0,
      desc: '?vista=abc falls back cleanly to Vista #1',
    },
    {
      id: 'quality-invalid',
      params: { vista: 1, autoenter: 1, quality: 'invalid_preset' },
      check: (t) => t.quality === 'high',
      desc: '?quality=invalid_preset falls back safely to high',
    },
    {
      id: 'sky-nan',
      params: { vista: 1, autoenter: 1, quality: 'balanced', sky: 'abc' },
      check: (t) => Number.isFinite(t.skyPhase) && t.skyPhase === 0,
      desc: '?sky=abc falls back safely to 0 without NaN',
    },
    {
      id: 'sky-neg',
      params: { vista: 1, autoenter: 1, quality: 'balanced', sky: -5 },
      check: (t) => Number.isFinite(t.skyPhase) && t.skyPhase === 0,
      desc: '?sky=-5 clamps safely to 0',
    },
    {
      id: 'sky-over',
      params: { vista: 1, autoenter: 1, quality: 'balanced', sky: 99 },
      check: (t) => Number.isFinite(t.skyPhase) && t.skyPhase === 1,
      desc: '?sky=99 clamps safely to 1',
    },
    {
      id: 'combo-invalid',
      params: { vista: 0, quality: 'ultra_bad', sky: 'NaN', autoenter: 1 },
      check: (t) => t.quality === 'high' && t.skyPhase === 0 && allFinite(t.cameraPos),
      desc: 'Combined invalid URL params boot cleanly with finite state',
    },
    {
      id: 'vista-zero',
      params: { vista: 0, autoenter: 1, quality: 'balanced' },
      check: (t) => Math.hypot(t.cameraPos[0] - VISTAS[0].vistaPos[0], t.cameraPos[2] - VISTAS[0].vistaPos[2]) <= 2.0,
      desc: '?vista=0 (below lower bound 1) falls back cleanly to Vista #1',
    },
    {
      id: 'vista-twelve',
      params: { vista: 12, autoenter: 1, quality: 'balanced' },
      check: (t) => Math.hypot(t.cameraPos[0] - VISTAS[0].vistaPos[0], t.cameraPos[2] - VISTAS[0].vistaPos[2]) <= 2.0,
      desc: '?vista=12 (above upper bound 11) falls back cleanly to Vista #1',
    },
    {
      id: 'forcewebgl-zero',
      params: { forceWebGL: 0, autoenter: 1, vista: 1, quality: 'balanced' },
      check: (t) => t.backend === 'webgpu',
      desc: '?forceWebGL=0 does not disable WebGPU backend',
    },
    {
      id: 'vista-float',
      params: { vista: 1.5, autoenter: 1, quality: 'balanced' },
      check: (t) => Math.hypot(t.cameraPos[0] - VISTAS[0].vistaPos[0], t.cameraPos[2] - VISTAS[0].vistaPos[2]) <= 2.0,
      desc: '?vista=1.5 (non-integer float) falls back cleanly to Vista #1 without throwing',
    },
    {
      id: 'sky-eps',
      params: { sky: 0.001, autoenter: 1, vista: 1, quality: 'balanced' },
      check: (t) => Number.isFinite(t.skyPhase) && t.skyPhase >= 0 && t.skyPhase <= 0.01,
      desc: '?sky=0.001 preserves low-end float boundary without rounding error',
    },
  ];

  for (const c of invalidParamCases) {
    const session = await createTrackedPage(browser, normalizedBase);
    try {
      await session.page.goto(buildAuroraUrl(normalizedBase, c.params), { waitUntil: 'domcontentloaded' });
      await waitForDebugBridge(session.page);
      await session.page.waitForTimeout(350);
      const tel = await session.page.evaluate(() => window.__AURORA_DEBUG__.getTelemetry());
      const errs = session.tracker.summary();
      rec.assert(
        T,
        `T2.1.${c.id}`,
        c.desc,
        c.check(tel) && allFinite(tel.cameraPos),
        JSON.stringify(tel)
      );
      rec.assert(
        T,
        `T2.1.${c.id}.clean`,
        `${c.id} has 0 console/page/network/external errors`,
        errs.totalErrors === 0,
        JSON.stringify(errs.details)
      );
    } finally {
      await session.close();
    }
  }

  // -------------------------------------------------------------------------
  // T2.2 Rapid State Transitions, Resize Stress & Dual-Backend Quality Cycling
  // -------------------------------------------------------------------------
  {
    const session = await createTrackedPage(browser, normalizedBase);
    try {
      await session.page.goto(buildAuroraUrl(normalizedBase, { autoenter: 1, vista: 1, quality: 'balanced' }), {
        waitUntil: 'domcontentloaded',
      });
      await waitForDebugBridge(session.page);
      await session.page.waitForTimeout(500);

      // Rapid interrupted vista glide
      for (const id of [2, 5, 8, 10, 4, 1]) {
        await session.page.evaluate((vid) => window.__AURORA_DEBUG__.warpToVista(vid, false), id);
        await session.page.waitForTimeout(150);
      }
      let glideTel = null;
      let glideDist = Infinity;
      for (let attempt = 0; attempt < 15; attempt++) {
        await session.page.waitForTimeout(200);
        glideTel = await session.page.evaluate(() => window.__AURORA_DEBUG__.getTelemetry());
        glideDist = Math.hypot(
          glideTel.cameraPos[0] - VISTAS[0].vistaPos[0],
          glideTel.cameraPos[2] - VISTAS[0].vistaPos[2]
        );
        if (glideDist <= 2.5 && glideTel.mode === 'walk') break;
      }
      rec.assert(
        T,
        'T2.2.rapid-glide-interrupt',
        'Rapidly interrupted warpToVista glides converge cleanly at final Vista #1',
        glideDist <= 2.5 && glideTel.mode === 'walk' && allFinite(glideTel.cameraPos),
        `pos=${JSON.stringify(glideTel.cameraPos)} mode=${glideTel.mode}`
      );

      // Rapid WebGPU quality cycling
      for (const preset of ['balanced', 'ultra', 'balanced', 'high', 'ultra', 'balanced']) {
        await session.page.evaluate((p) => window.__AURORA_DEBUG__.setQuality(p), preset);
        await session.page.waitForTimeout(250);
      }
      await session.page.waitForTimeout(1000);
      const qTel = await session.page.evaluate(() => window.__AURORA_DEBUG__.getTelemetry());
      rec.assert(
        T,
        'T2.2.rapid-quality-webgpu',
        'Rapid WebGPU quality preset cycling settles cleanly on balanced',
        qTel.quality === 'balanced' && Number.isFinite(qTel.fps),
        JSON.stringify(qTel)
      );

      // Viewport resize stress
      const viewports = [
        { width: 1280, height: 720, id: '1280x720' },
        { width: 1920, height: 1080, id: '1920x1080' },
        { width: 800, height: 600, id: '800x600' },
        { width: 390, height: 844, id: '390x844' },
        { width: 1280, height: 720, id: 'restore-1280x720' },
      ];
      for (const vp of viewports) {
        await session.page.setViewportSize(vp);
        await session.page.waitForTimeout(250);
        const box = await session.page.locator('canvas').boundingBox();
        const tel = await session.page.evaluate(() => window.__AURORA_DEBUG__.getTelemetry());
        rec.assert(
          T,
          `T2.2.resize-${vp.id}`,
          `Viewport resize to ${vp.width}x${vp.height} resizes canvas cleanly`,
          Boolean(box && Math.abs(box.width - vp.width) <= 2 && Math.abs(box.height - vp.height) <= 2) &&
            Number.isFinite(tel.fps),
          `box=${JSON.stringify(box)}`
        );
      }

      // Sky boundary thresholds
      const skyInputs = [
        { val: -0.5, expectedLabel: 'Noon Daylight' },
        { val: 0.0, expectedLabel: 'Noon Daylight' },
        { val: 0.27, expectedLabel: 'Noon Daylight' },
        { val: 0.29, expectedLabel: 'Golden Hour' },
        { val: 0.57, expectedLabel: 'Golden Hour' },
        { val: 0.59, expectedLabel: 'Aurora Dusk' },
        { val: 0.79, expectedLabel: 'Aurora Dusk' },
        { val: 0.81, expectedLabel: 'Aurora Night' },
        { val: 1.0, expectedLabel: 'Aurora Night' },
        { val: 1.5, expectedLabel: 'Aurora Night' },
      ];
      for (const s of skyInputs) {
        await session.page.evaluate((v) => window.__AURORA_DEBUG__.setSkyPhase(v), s.val);
        await session.page.waitForTimeout(60);
        const label = (await session.page.locator('[data-sky-label]').textContent())?.trim();
        const tel = await session.page.evaluate(() => window.__AURORA_DEBUG__.getTelemetry());
        rec.assert(
          T,
          `T2.2.sky-bva-${s.val}`,
          `Sky phase boundary ${s.val} clamps in [0,1] and maps to "${s.expectedLabel}"`,
          tel.skyPhase >= 0 && tel.skyPhase <= 1 && label === s.expectedLabel,
          `skyPhase=${tel.skyPhase} label="${label}"`
        );
      }

      const errs = session.tracker.summary();
      rec.assert(
        T,
        'T2.2.webgpu-stress-clean',
        'WebGPU stress transitions produced 0 errors and 0 external requests',
        errs.totalErrors === 0,
        JSON.stringify(errs.details)
      );
    } finally {
      await session.close();
    }
  }

  // Rapid WebGL 2 quality cycling
  {
    const session = await createTrackedPage(browser, normalizedBase);
    try {
      await session.page.goto(
        buildAuroraUrl(normalizedBase, { forceWebGL: 1, autoenter: 1, vista: 1, quality: 'balanced' }),
        { waitUntil: 'domcontentloaded' }
      );
      await waitForDebugBridge(session.page);
      await session.page.waitForTimeout(600);
      for (const preset of ['balanced', 'ultra', 'balanced', 'high', 'ultra', 'balanced']) {
        await session.page.evaluate((p) => window.__AURORA_DEBUG__.setQuality(p), preset);
        await session.page.waitForTimeout(250);
      }
      await session.page.waitForTimeout(1000);
      const tel = await session.page.evaluate(() => window.__AURORA_DEBUG__.getTelemetry());

      // Check idempotent setMode calls & all 11 vistas within basin hard boundary
      const modePre = await session.page.evaluate(() => {
        window.__AURORA_DEBUG__.setMode('flight');
        const t1 = window.__AURORA_DEBUG__.getTelemetry();
        window.__AURORA_DEBUG__.setMode('flight');
        const t2 = window.__AURORA_DEBUG__.getTelemetry();
        window.__AURORA_DEBUG__.setMode('walk');
        window.__AURORA_DEBUG__.setMode('walk');
        const t3 = window.__AURORA_DEBUG__.getTelemetry();
        return { t1, t2, t3 };
      });
      rec.assert(
        T,
        'T2.2.setmode-idempotent',
        'Repeated setMode(flight/walk) calls transition cleanly and do not double-lift',
        modePre.t1.mode === 'flight' &&
          modePre.t2.mode === 'flight' &&
          modePre.t3.mode === 'walk' &&
          Math.abs(modePre.t2.cameraPos[1] - modePre.t1.cameraPos[1]) < 0.5,
        JSON.stringify({
          m1: modePre.t1.mode,
          y1: modePre.t1.cameraPos[1],
          m2: modePre.t2.mode,
          y2: modePre.t2.cameraPos[1],
          m3: modePre.t3.mode,
          y3: modePre.t3.cameraPos[1],
        })
      );

      for (const v of VISTAS) {
        await session.page.evaluate((id) => window.__AURORA_DEBUG__.warpToVista(id, true), v.id);
        await session.page.waitForTimeout(60);
        const vt = await session.page.evaluate(() => window.__AURORA_DEBUG__.getTelemetry());
        const vr = Math.hypot(vt.cameraPos[0], vt.cameraPos[2]);
        rec.assert(
          T,
          `T2.2.vista-bounds-${v.id}`,
          `Vista #${v.id} stays inside hard basin radius <= 2990m with non-negative Y`,
          allFinite(vt.cameraPos) && vr <= WORLD_LIMITS.hardBoundaryRadius && vt.cameraPos[1] >= 0,
          `r=${vr.toFixed(1)} pos=${JSON.stringify(vt.cameraPos)}`
        );
      }

      // Rapid interrupted glide ending at Vista #11
      for (const id of [6, 9, 3, 11]) {
        await session.page.evaluate((vid) => window.__AURORA_DEBUG__.warpToVista(vid, false), id);
        await session.page.waitForTimeout(150);
      }
      let v11Tel = null;
      let v11Dist = Infinity;
      for (let attempt = 0; attempt < 15; attempt++) {
        await session.page.waitForTimeout(200);
        v11Tel = await session.page.evaluate(() => window.__AURORA_DEBUG__.getTelemetry());
        v11Dist = Math.hypot(
          v11Tel.cameraPos[0] - VISTAS[10].vistaPos[0],
          v11Tel.cameraPos[2] - VISTAS[10].vistaPos[2]
        );
        if (v11Dist <= 2.5 && v11Tel.mode === 'walk') break;
      }
      rec.assert(
        T,
        'T2.2.rapid-glide-vista11',
        'Rapidly interrupted glide converges cleanly at Vista #11',
        v11Dist <= 2.5 && v11Tel.mode === 'walk',
        `pos=${JSON.stringify(v11Tel.cameraPos)}`
      );

      // Additional boundary checks on WebGL2: invalid warpToVista throws cleanly, skyPhase extremes, 640x360 resize
      const invalidWarpThrew = await session.page.evaluate(() => {
        try {
          window.__AURORA_DEBUG__.warpToVista(99, true);
          return false;
        } catch {
          return true;
        }
      });
      rec.assert(
        T,
        'T2.2.warp-invalid-throws',
        'warpToVista(99) throws explicit unknown-landmark error without corrupting state',
        invalidWarpThrew
      );

      for (const extremeSky of [-10, 0, 0.28, 0.58, 0.8, 1, 10]) {
        await session.page.evaluate((s) => window.__AURORA_DEBUG__.setSkyPhase(s), extremeSky);
        await session.page.waitForTimeout(40);
        const st = await session.page.evaluate(() => window.__AURORA_DEBUG__.getTelemetry());
        rec.assert(
          T,
          `T2.2.webgl2-sky-clamp-${extremeSky}`,
          `WebGL2 setSkyPhase(${extremeSky}) stays clamped in [0, 1]`,
          Number.isFinite(st.skyPhase) && st.skyPhase >= 0 && st.skyPhase <= 1,
          `skyPhase=${st.skyPhase}`
        );
      }

      await session.page.setViewportSize({ width: 640, height: 360 });
      await session.page.waitForTimeout(250);
      const smallBox = await session.page.locator('canvas').boundingBox();
      rec.assert(
        T,
        'T2.2.resize-webgl2-640x360',
        'WebGL2 viewport resize to 640x360 resizes canvas cleanly',
        Boolean(smallBox && Math.abs(smallBox.width - 640) <= 2 && Math.abs(smallBox.height - 360) <= 2),
        JSON.stringify(smallBox)
      );
      await session.page.setViewportSize({ width: 1280, height: 720 });
      await session.page.waitForTimeout(150);

      const errs = session.tracker.summary();
      rec.assert(
        T,
        'T2.2.rapid-quality-webgl2',
        'Rapid WebGL 2 quality preset cycling settles cleanly on balanced',
        tel.backend === 'webgl2' && tel.quality === 'balanced' && Number.isFinite(tel.fps),
        JSON.stringify(tel)
      );
      rec.assert(
        T,
        'T2.2.rapid-quality-webgl2-clean',
        'Rapid WebGL 2 quality cycling & boundary checks have 0 errors and 0 external requests',
        errs.totalErrors === 0,
        JSON.stringify(errs.details)
      );
    } finally {
      await session.close();
    }
  }

  // -------------------------------------------------------------------------
  // T2.3 Physics, Collision & Soft-Boundary Enforcement
  // -------------------------------------------------------------------------
  {
    const session = await createTrackedPage(browser, normalizedBase);
    try {
      await session.page.goto(buildAuroraUrl(normalizedBase, { autoenter: 1, vista: 3, quality: 'balanced' }), {
        waitUntil: 'domcontentloaded',
      });
      await waitForDebugBridge(session.page);
      await session.page.waitForTimeout(500);

      // 1. Water wading stop at Vista #3 -> Skywell Lake (0, 420)
      await session.page.locator('canvas').click();
      await session.page.waitForTimeout(150);
      const locked1 = await session.page.evaluate(() => document.pointerLockElement !== null);
      rec.assert(T, 'T2.3.water-lock', 'Pointer lock acquired for water wading collision test', locked1);

      await session.page.keyboard.down('ShiftLeft');
      await session.page.keyboard.down('KeyW');
      let prevZ = 860;
      let stoppedEarly = false;
      for (let i = 0; i < 16; i++) {
        await session.page.waitForTimeout(900);
        const tel = await session.page.evaluate(() => window.__AURORA_DEBUG__.getTelemetry());
        if (tel.cameraPos[2] <= 630 && Math.abs(tel.cameraPos[2] - prevZ) < 0.3) {
          stoppedEarly = true;
          break;
        }
        prevZ = tel.cameraPos[2];
      }
      await session.page.keyboard.up('KeyW');
      await session.page.keyboard.up('ShiftLeft');
      await session.page.waitForTimeout(150);
      const waterTel = await session.page.evaluate(() => window.__AURORA_DEBUG__.getTelemetry());
      const minWadingEyeY =
        WORLD_LIMITS.skywellLake.waterLevel - WORLD_LIMITS.skywellLake.maxWadingDepth;
      rec.assert(
        T,
        'T2.3.water-wading-stop',
        'Walk Mode blocks deep wading into Skywell Lake (y >= 17.4, south shore stopped)',
        stoppedEarly === true &&
          waterTel.cameraPos[1] >= minWadingEyeY &&
          waterTel.cameraPos[2] > WORLD_LIMITS.skywellLake.z + 50 &&
          waterTel.cameraPos[2] < 720,
        `pos=${JSON.stringify(waterTel.cameraPos)} stoppedEarly=${stoppedEarly}`
      );

      // 2. Valley Palace core blocker (genesis_palace at (0, 2250), radius 52)
      await session.page.evaluate(() => {
        window.__AURORA_DEBUG__.warpToVista(1, true);
        window.__AURORA_DEBUG__.setMode('flight');
      });
      await session.page.waitForTimeout(200);
      if (!(await session.page.evaluate(() => document.pointerLockElement !== null))) {
        await session.page.locator('canvas').click();
        await session.page.waitForTimeout(120);
      }
      await session.page.keyboard.down('ShiftLeft');
      await session.page.keyboard.down('KeyW');
      await session.page.waitForTimeout(2300);
      await session.page.keyboard.up('KeyW');
      await session.page.keyboard.up('ShiftLeft');
      await session.page.evaluate(() => window.__AURORA_DEBUG__.setMode('walk'));
      await session.page.waitForTimeout(1000);

      // Walk straight north into genesis_palace blocker
      await session.page.keyboard.down('ShiftLeft');
      await session.page.keyboard.down('KeyW');
      await session.page.waitForTimeout(6500);
      await session.page.keyboard.up('KeyW');
      await session.page.keyboard.up('ShiftLeft');
      await session.page.waitForTimeout(150);
      const palaceTel = await session.page.evaluate(() => window.__AURORA_DEBUG__.getTelemetry());
      const palaceDist = Math.hypot(
        palaceTel.cameraPos[0] - WORLD_LIMITS.palaceBlocker.x,
        palaceTel.cameraPos[2] - WORLD_LIMITS.palaceBlocker.z
      );
      rec.assert(
        T,
        'T2.3.palace-approached',
        'Player walked into range of Valley Palace core blocker',
        palaceTel.cameraPos[2] < 2450,
        `pos=${JSON.stringify(palaceTel.cameraPos)}`
      );
      rec.assert(
        T,
        'T2.3.palace-blocker',
        'Valley Palace cylindrical blocker prevents clipping (dist >= 50m)',
        palaceDist >= 50,
        `dist=${palaceDist.toFixed(2)}m pos=${JSON.stringify(palaceTel.cameraPos)}`
      );

      // 2b. Remaining 4 non-palace STRUCTURE_BLOCKERS (cloudgate_temple, citadel_pylon_core, titan_village_core, ribbed_valley_castle)
      const nonPalaceBlockers = [
        { id: 'cloudgate_temple', vistaId: 2, x: -1750, z: -1550, radius: 58, dive: false },
        { id: 'citadel_pylon_core', vistaId: 8, x: 0, z: -1600, radius: 92, dive: false },
        { id: 'titan_village_core', vistaId: 4, x: -1540, z: 1260, radius: 38, dive: true },
        { id: 'ribbed_valley_castle', vistaId: 10, x: -45, z: -535, radius: 28, dive: true },
      ];
      for (const b of nonPalaceBlockers) {
        const vista = VISTAS.find((v) => v.id === b.vistaId);
        const fdx = vista.vistaTarget[0] - vista.vistaPos[0];
        const fdz = vista.vistaTarget[2] - vista.vistaPos[2];
        const flen = Math.hypot(fdx, fdz) || 1;
        const rightX = -fdz / flen;
        const rightZ = fdx / flen;

        await session.page.evaluate((vid) => {
          window.__AURORA_DEBUG__.warpToVista(vid, true);
          window.__AURORA_DEBUG__.setMode('flight');
        }, b.vistaId);
        await session.page.waitForTimeout(150);
        if (!(await session.page.evaluate(() => document.pointerLockElement !== null))) {
          await session.page.locator('canvas').click();
          await session.page.waitForTimeout(120);
        }

        let holdingA = false;
        let holdingD = false;
        let minDist = Infinity;
        let minViolatingDist = Infinity;
        let finalTel = null;

        await session.page.keyboard.down('ShiftLeft');
        await session.page.keyboard.down('KeyW');
        if (b.dive) await session.page.keyboard.down('KeyC');

        for (let step = 0; step < 36; step++) {
          await session.page.waitForTimeout(220);
          finalTel = await session.page.evaluate(() => window.__AURORA_DEBUG__.getTelemetry());
          const dx = b.x - finalTel.cameraPos[0];
          const dz = b.z - finalTel.cameraPos[2];
          const dist = Math.hypot(dx, dz);
          if (dist < minDist) minDist = dist;
          if (dist < minViolatingDist) minViolatingDist = dist;

          const lateral = dx * rightX + dz * rightZ;
          if (lateral < -10 && !holdingA) {
            if (holdingD) {
              await session.page.keyboard.up('KeyD');
              holdingD = false;
            }
            await session.page.keyboard.down('KeyA');
            holdingA = true;
          } else if (lateral > 10 && !holdingD) {
            if (holdingA) {
              await session.page.keyboard.up('KeyA');
              holdingA = false;
            }
            await session.page.keyboard.down('KeyD');
            holdingD = true;
          } else if (Math.abs(lateral) <= 10) {
            if (holdingA) {
              await session.page.keyboard.up('KeyA');
              holdingA = false;
            }
            if (holdingD) {
              await session.page.keyboard.up('KeyD');
              holdingD = false;
            }
          }

          if (minDist <= b.radius + 14 && step >= 6) {
            await session.page.waitForTimeout(350);
            finalTel = await session.page.evaluate(() => window.__AURORA_DEBUG__.getTelemetry());
            const dAfter = Math.hypot(b.x - finalTel.cameraPos[0], b.z - finalTel.cameraPos[2]);
            if (dAfter < minViolatingDist) minViolatingDist = dAfter;
            break;
          }
        }

        if (holdingA) await session.page.keyboard.up('KeyA');
        if (holdingD) await session.page.keyboard.up('KeyD');
        if (b.dive) await session.page.keyboard.up('KeyC');
        await session.page.keyboard.up('KeyW');
        await session.page.keyboard.up('ShiftLeft');
        await session.page.waitForTimeout(100);

        rec.assert(
          T,
          `T2.3.blocker-${b.id}-approached`,
          `Flight approached ${b.id} cylindrical blocker perimeter`,
          minDist <= b.radius + 35,
          `minDist=${minDist.toFixed(2)}m radius=${b.radius}m pos=${JSON.stringify(finalTel?.cameraPos)}`
        );
        rec.assert(
          T,
          `T2.3.blocker-${b.id}`,
          `Blocker ${b.id} prevents clipping (minDist >= ${(b.radius + 3.5).toFixed(1)}m)`,
          minViolatingDist >= b.radius + 3.5,
          `minDist=${minViolatingDist.toFixed(2)}m radius=${b.radius}m pos=${JSON.stringify(finalTel?.cameraPos)}`
        );
      }

      // 3. Flight ground-clearance clamp
      await session.page.evaluate(() => {
        window.__AURORA_DEBUG__.warpToVista(1, true);
        window.__AURORA_DEBUG__.setMode('flight');
      });
      await session.page.waitForTimeout(200);
      await session.page.keyboard.down('KeyC');
      await session.page.keyboard.down('KeyW');
      await session.page.waitForTimeout(1500);
      await session.page.keyboard.up('KeyW');
      await session.page.keyboard.up('KeyC');
      await session.page.waitForTimeout(150);
      const clearanceTel = await session.page.evaluate(() => window.__AURORA_DEBUG__.getTelemetry());
      rec.assert(
        T,
        'T2.3.flight-ground-clearance',
        'Flight mode enforces terrain clearance when diving with KeyC + KeyW (y >= 15m)',
        clearanceTel.cameraPos[1] >= 15,
        `pos=${JSON.stringify(clearanceTel.cameraPos)}`
      );

      // 4. Basin rim soft/hard boundary (r > 2950m triggers .boundary-warn.visible & clamps <= 2995m)
      await session.page.evaluate(() => {
        window.__AURORA_DEBUG__.warpToVista(1, true);
        window.__AURORA_DEBUG__.setMode('flight');
      });
      await session.page.waitForTimeout(200);
      await session.page.keyboard.down('ShiftLeft');
      await session.page.keyboard.down('Space');
      await session.page.keyboard.down('KeyS');
      let reachedWarn = false;
      let boundaryTel = null;
      for (let i = 0; i < 12; i++) {
        await session.page.waitForTimeout(500);
        boundaryTel = await session.page.evaluate(() => window.__AURORA_DEBUG__.getTelemetry());
        const warnCount = await session.page.locator('.boundary-warn.visible').count();
        const r = Math.hypot(boundaryTel.cameraPos[0], boundaryTel.cameraPos[2]);
        if (r > WORLD_LIMITS.softBoundaryRadius && warnCount > 0) {
          reachedWarn = true;
          break;
        }
      }
      await session.page.keyboard.up('KeyS');
      await session.page.keyboard.up('Space');
      await session.page.keyboard.up('ShiftLeft');
      await session.page.waitForTimeout(150);
      const finalBoundaryTel = await session.page.evaluate(() => window.__AURORA_DEBUG__.getTelemetry());
      const finalR = Math.hypot(finalBoundaryTel.cameraPos[0], finalBoundaryTel.cameraPos[2]);
      const warnVisible = await session.page.locator('.boundary-warn.visible').count();
      rec.assert(
        T,
        'T2.3.boundary-warn',
        'Flying beyond 2950m triggers .boundary-warn.visible',
        reachedWarn || (finalR > WORLD_LIMITS.softBoundaryRadius && warnVisible === 1),
        `r=${finalR.toFixed(1)} warnVisible=${warnVisible} reachedWarn=${reachedWarn}`
      );
      rec.assert(
        T,
        'T2.3.boundary-hard-clamp',
        'Basin hard boundary clamps radial distance <= 2995m',
        finalR <= 2995,
        `r=${finalR.toFixed(1)} pos=${JSON.stringify(finalBoundaryTel.cameraPos)}`
      );

      // 5. Atlas Drawer open input lock
      await session.page.evaluate(() => {
        window.__AURORA_DEBUG__.warpToVista(1, true);
        window.__AURORA_DEBUG__.setMode('walk');
      });
      await session.page.waitForTimeout(200);
      await session.page.keyboard.press('Tab');
      await session.page.locator('.atlas-drawer.open').waitFor({ state: 'visible', timeout: 5000 });
      await session.page.waitForTimeout(150);
      const lockDuringDrawer = await session.page.evaluate(() => document.pointerLockElement === null);
      const beforeDrawerMove = await session.page.evaluate(() => window.__AURORA_DEBUG__.getTelemetry());
      await session.page.keyboard.down('KeyW');
      await session.page.waitForTimeout(450);
      await session.page.keyboard.up('KeyW');
      const afterDrawerMove = await session.page.evaluate(() => window.__AURORA_DEBUG__.getTelemetry());
      const drawerMovedDist = Math.hypot(
        afterDrawerMove.cameraPos[0] - beforeDrawerMove.cameraPos[0],
        afterDrawerMove.cameraPos[2] - beforeDrawerMove.cameraPos[2]
      );
      rec.assert(
        T,
        'T2.3.drawer-releases-pointer-lock',
        'Opening Atlas Drawer releases pointer lock',
        lockDuringDrawer
      );
      rec.assert(
        T,
        'T2.3.drawer-blocks-movement',
        'KeyW does not move camera while Atlas Drawer is open',
        drawerMovedDist < 0.05,
        `moved=${drawerMovedDist.toFixed(3)}m`
      );
      await session.page.keyboard.press('Escape');
      await session.page.waitForTimeout(150);
      const drawerClosed = (await session.page.locator('.atlas-drawer.open').count()) === 0;
      rec.assert(T, 'T2.3.drawer-escape-closes', 'Escape closes Atlas Drawer after input-lock check', drawerClosed);

      // 6. Unlocked pointer ignores WASD movement
      await session.page.evaluate(() => document.exitPointerLock?.());
      await session.page.waitForTimeout(200);
      const unlockedBefore = await session.page.evaluate(() => ({
        locked: document.pointerLockElement !== null,
        pos: window.__AURORA_DEBUG__.getTelemetry().cameraPos,
      }));
      await session.page.keyboard.down('KeyW');
      await session.page.waitForTimeout(350);
      await session.page.keyboard.up('KeyW');
      const unlockedAfter = await session.page.evaluate(() => window.__AURORA_DEBUG__.getTelemetry().cameraPos);
      const unlockedMove = Math.hypot(
        unlockedAfter[0] - unlockedBefore.pos[0],
        unlockedAfter[2] - unlockedBefore.pos[2]
      );
      rec.assert(
        T,
        'T2.3.unlocked-wasd-noop',
        'WASD does not move camera when pointer lock is not active',
        !unlockedBefore.locked && unlockedMove < 0.05,
        `locked=${unlockedBefore.locked} moved=${unlockedMove.toFixed(3)}m`
      );

      // -----------------------------------------------------------------------
      // T2.4 Zero External Network Requests & Zero Errors across Physics Suite
      // -----------------------------------------------------------------------
      const errs = session.tracker.summary();
      rec.assert(
        T,
        'T2.4.zero-external-cdn',
        'Zero external CDN requests (gstatic.com / polyhaven / etc.) across traversal',
        errs.externalRequests === 0,
        JSON.stringify(errs.details.externalRequests)
      );
      rec.assert(
        T,
        'T2.4.zero-failed-reqs',
        'Zero failed network requests or HTTP >= 400 responses',
        errs.requestFailed === 0 && errs.badResponses === 0,
        JSON.stringify({ failed: errs.details.requestFailed, bad: errs.details.badResponses })
      );
      rec.assert(
        T,
        'T2.4.zero-console-page-errors',
        'Zero console errors or uncaught page errors across Tier 2 physics tests',
        errs.consoleErrors === 0 && errs.pageErrors === 0,
        JSON.stringify({ console: errs.details.consoleErrors, page: errs.details.pageErrors })
      );
    } finally {
      await session.close();
    }
  }
}
