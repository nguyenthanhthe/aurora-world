import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export async function importPlaywright(repoRoot) {
  const candidates = [
    process.env.PLAYWRIGHT_MODULE_PATH,
    repoRoot ? path.join(repoRoot, 'node_modules/playwright/index.mjs') : null,
    repoRoot ? path.join(repoRoot, 'node_modules/playwright-core/index.mjs') : null,
    'D:/AppData/npm/node_modules/n8n/node_modules/playwright/index.mjs',
    'C:/Users/Admin/AppData/Roaming/Python/Python314/site-packages/playwright/driver/package/index.mjs',
    'C:/Users/Admin/AppData/Local/hermes/hermes-agent/node_modules/playwright/index.mjs',
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      const mod = await import(pathToFileURL(candidate).href);
      return {
        pw: mod.default ?? mod,
        modulePath: candidate,
      };
    }
  }

  throw new Error(
    `Unable to locate Playwright ESM module. Checked:\n${candidates.map((c) => `  - ${c}`).join('\n')}`
  );
}

export function resolveBrowserExecutable() {
  const localAppData = process.env.LOCALAPPDATA || '';
  const candidates = [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
    localAppData
      ? path.join(localAppData, 'ms-playwright/chromium-1208/chrome-win64/chrome.exe')
      : null,
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      if (candidate.toLowerCase().includes('chromium_headless_shell')) {
        continue;
      }
      return candidate;
    }
  }

  throw new Error(
    `No full Chromium/Edge/Chrome binary found (chromium_headless_shell is excluded for WebGPU). Checked:\n${candidates
      .map((c) => `  - ${c}`)
      .join('\n')}`
  );
}

export function getBrowserLaunchArgs() {
  const win32AngleD3D11 = process.platform === 'win32' ? ['--use-angle=d3d11'] : [];
  return [
    '--headless=new',
    '--enable-unsafe-webgpu',
    ...win32AngleD3D11,
    '--enable-webgl',
    '--ignore-gpu-blocklist',
  ];
}

export async function launchAuroraBrowser(repoRoot) {
  const { pw, modulePath } = await importPlaywright(repoRoot);
  const executablePath = resolveBrowserExecutable();
  const args = getBrowserLaunchArgs();
  const browser = await pw.chromium.launch({
    headless: true,
    executablePath,
    args,
  });

  return {
    browser,
    modulePath,
    executablePath,
    args,
  };
}

export function buildAuroraUrl(baseUrl, params = {}) {
  const url = new URL(baseUrl);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null) {
      url.searchParams.set(k, String(v));
    }
  }
  return url.toString();
}

export async function createTrackedPage(browser, baseUrl, viewport = { width: 1280, height: 720 }) {
  const allowedOrigin = new URL(baseUrl).origin;
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();

  const state = {
    consoleErrors: [],
    consoleWarnings: [],
    pageErrors: [],
    requestFailed: [],
    badResponses: [],
    externalRequests: [],
    requests: [],
  };

  page.on('console', (msg) => {
    const type = msg.type();
    if (type === 'error') {
      state.consoleErrors.push(msg.text());
    } else if (type === 'warning') {
      state.consoleWarnings.push(msg.text());
    }
  });

  page.on('pageerror', (err) => {
    state.pageErrors.push(err?.message || String(err));
  });

  page.on('request', (req) => {
    const rawUrl = req.url();
    state.requests.push({ url: rawUrl, resourceType: req.resourceType() });
    if (
      rawUrl.startsWith('data:') ||
      rawUrl.startsWith('blob:') ||
      rawUrl === 'about:blank'
    ) {
      return;
    }
    try {
      const origin = new URL(rawUrl).origin;
      if (origin !== allowedOrigin) {
        state.externalRequests.push(rawUrl);
      }
    } catch {
      state.externalRequests.push(rawUrl);
    }
  });

  page.on('requestfailed', (req) => {
    const failure = req.failure()?.errorText || 'unknown';
    // Ignore aborted requests caused by page navigation/close
    if (failure === 'net::ERR_ABORTED') return;
    state.requestFailed.push(`${req.url()} (${failure})`);
  });

  page.on('response', (res) => {
    if (res.status() >= 400) {
      state.badResponses.push(`${res.status()} ${res.url()}`);
    }
  });

  const tracker = {
    allowedOrigin,
    state,
    reset() {
      state.consoleErrors.length = 0;
      state.consoleWarnings.length = 0;
      state.pageErrors.length = 0;
      state.requestFailed.length = 0;
      state.badResponses.length = 0;
      state.externalRequests.length = 0;
      state.requests.length = 0;
    },
    counts() {
      return {
        consoleErrors: state.consoleErrors.length,
        pageErrors: state.pageErrors.length,
        requestFailed: state.requestFailed.length,
        badResponses: state.badResponses.length,
        externalRequests: state.externalRequests.length,
        totalRequests: state.requests.length,
      };
    },
    summary() {
      const c = tracker.counts();
      const totalErrors =
        c.consoleErrors + c.pageErrors + c.requestFailed + c.badResponses + c.externalRequests;
      return {
        ...c,
        totalErrors,
        details: {
          consoleErrors: [...state.consoleErrors],
          pageErrors: [...state.pageErrors],
          requestFailed: [...state.requestFailed],
          badResponses: [...state.badResponses],
          externalRequests: [...state.externalRequests],
        },
      };
    },
  };

  async function close() {
    await context.close().catch(() => {});
  }

  return { page, context, tracker, close };
}

export async function waitForDebugBridge(page, timeoutMs = 45000) {
  await page.waitForFunction(
    () => {
      const d = window.__AURORA_DEBUG__;
      return (
        d &&
        typeof d.getTelemetry === 'function' &&
        typeof d.warpToVista === 'function' &&
        typeof d.setSkyPhase === 'function' &&
        typeof d.setQuality === 'function' &&
        typeof d.setMode === 'function' &&
        typeof d.enterWorld === 'function'
      );
    },
    null,
    { timeout: timeoutMs }
  );
}

export async function enterWorldInteractive(page, timeoutMs = 45000) {
  await waitForDebugBridge(page, timeoutMs);
  const enterBtn = page.locator('.enter-world-btn.ready');
  await enterBtn.waitFor({ state: 'visible', timeout: timeoutMs });
  await enterBtn.click();
  await page.locator('.aurora-loading.hidden').waitFor({ state: 'attached', timeout: timeoutMs });
  await page.waitForTimeout(1250);
}

export async function waitFramesAndSampleTelemetry(page, settleMs = 2500, sampleMs = 3000) {
  if (settleMs > 0) {
    await page.waitForTimeout(settleMs);
  }

  return page.evaluate(async (durationMs) => {
    const rafDeltas = [];
    const telemetrySamples = [];
    const start = performance.now();
    let prev = start;
    let lastPoll = start - 260;

    await new Promise((resolve) => {
      function step(now) {
        const dt = now - prev;
        prev = now;
        if (rafDeltas.length > 0 || dt < 250) {
          rafDeltas.push(dt);
        }
        if (now - lastPoll >= 250 && window.__AURORA_DEBUG__) {
          lastPoll = now;
          telemetrySamples.push(window.__AURORA_DEBUG__.getTelemetry());
        }
        if (now - start >= durationMs && rafDeltas.length >= 10) {
          resolve();
          return;
        }
        requestAnimationFrame(step);
      }
      requestAnimationFrame(step);
    });

    const sortedDeltas = [...rafDeltas].sort((a, b) => a - b);
    const p50Ms = sortedDeltas[Math.floor(sortedDeltas.length * 0.5)] || 0;
    const p95Ms = sortedDeltas[Math.min(sortedDeltas.length - 1, Math.floor(sortedDeltas.length * 0.95))] || 0;
    const avgRafMs = rafDeltas.reduce((acc, v) => acc + v, 0) / Math.max(rafDeltas.length, 1);

    const lastTel = telemetrySamples[telemetrySamples.length - 1] || window.__AURORA_DEBUG__.getTelemetry();
    const avgTelFps =
      telemetrySamples.reduce((acc, t) => acc + (Number.isFinite(t.fps) ? t.fps : 0), 0) /
      Math.max(telemetrySamples.length, 1);
    const maxDrawCalls = telemetrySamples.reduce((m, t) => Math.max(m, t.drawCalls || 0), lastTel.drawCalls || 0);
    const maxTriangles = telemetrySamples.reduce((m, t) => Math.max(m, t.triangles || 0), lastTel.triangles || 0);

    return {
      backend: lastTel.backend,
      quality: lastTel.quality,
      mode: lastTel.mode,
      skyPhase: lastTel.skyPhase,
      cameraPos: lastTel.cameraPos,
      telemetryFps: Number(avgTelFps.toFixed(1)),
      lastTelemetryFps: lastTel.fps,
      telemetryFrameMs: lastTel.frameMs,
      rafFps: Number((1000 / Math.max(p50Ms, 0.1)).toFixed(1)),
      rafAvgFps: Number((1000 / Math.max(avgRafMs, 0.1)).toFixed(1)),
      rafP50Ms: Number(p50Ms.toFixed(2)),
      rafP95Ms: Number(p95Ms.toFixed(2)),
      rafSamples: rafDeltas.length,
      drawCalls: maxDrawCalls,
      triangles: maxTriangles,
    };
  }, sampleMs);
}

export function isSmoothFps40(sample) {
  return (
    Number.isFinite(sample?.telemetryFps) &&
    Number.isFinite(sample?.rafAvgFps) &&
    sample.telemetryFps >= 40 &&
    sample.rafAvgFps >= 40
  );
}

export function formatFpsDetail(sample) {
  return `telFps=${sample.telemetryFps} rafAvgFps=${sample.rafAvgFps} rafFps=${sample.rafFps} p50=${sample.rafP50Ms}ms p95=${sample.rafP95Ms}ms`;
}

export async function analyzeScreenshotVariance(page, pngBuffer = null) {
  const buf = pngBuffer ?? (await page.screenshot({ type: 'png' }));
  const base64 = buf.toString('base64');

  const stats = await page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
    });

    const w = 160;
    const h = 90;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;

    function bandStats(yStart, yEnd) {
      let sum = 0;
      let sumSq = 0;
      let count = 0;
      for (let y = yStart; y < yEnd; y++) {
        for (let x = 0; x < w; x++) {
          const idx = (y * w + x) * 4;
          const luma = 0.2126 * data[idx] + 0.7152 * data[idx + 1] + 0.0722 * data[idx + 2];
          sum += luma;
          sumSq += luma * luma;
          count++;
        }
      }
      const mean = sum / Math.max(count, 1);
      const variance = Math.max(0, sumSq / Math.max(count, 1) - mean * mean);
      return {
        mean: Number(mean.toFixed(2)),
        stdDev: Number(Math.sqrt(variance).toFixed(2)),
      };
    }

    return {
      byteLength: Math.round((b64.length * 3) / 4),
      overall: bandStats(0, h),
      skyBand: bandStats(0, Math.floor(h / 3)),
      midBand: bandStats(Math.floor(h / 3), Math.floor((2 * h) / 3)),
      groundBand: bandStats(Math.floor((2 * h) / 3), h),
    };
  }, base64);

  return stats;
}

export function createSuiteRecorder(mode = 'v2') {
  const results = [];

  function record(tier, id, description, status, detail = '') {
    results.push({ tier, id, description, status, detail });
    return status;
  }

  function pass(tier, id, description, detail = '') {
    return record(tier, id, description, 'PASS', detail);
  }

  function warn(tier, id, description, detail = '') {
    return record(tier, id, description, 'WARN', detail);
  }

  function fail(tier, id, description, detail = '') {
    return record(tier, id, description, 'FAIL', detail);
  }

  function assert(tier, id, description, cond, detail = '') {
    return cond ? pass(tier, id, description, detail) : fail(tier, id, description, detail);
  }

  function gateV2(tier, id, description, cond, detail = '') {
    if (cond) return pass(tier, id, description, detail);
    if (mode === 'baseline') {
      return warn(tier, id, description, `WARN (baseline-expected): ${detail}`);
    }
    return fail(tier, id, description, detail);
  }

  function summary() {
    const passed = results.filter((r) => r.status === 'PASS').length;
    const warned = results.filter((r) => r.status === 'WARN').length;
    const failed = results.filter((r) => r.status === 'FAIL').length;
    return {
      total: results.length,
      passed,
      warned,
      failed,
    };
  }

  return {
    mode,
    results,
    record,
    pass,
    warn,
    fail,
    assert,
    gateV2,
    summary,
  };
}
