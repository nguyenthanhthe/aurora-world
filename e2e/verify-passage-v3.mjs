#!/usr/bin/env node
/**
 * Aurora Passage V3 — Visual Capture, Dual-Backend (WebGPU + WebGL 2) & Performance Verifier.
 * Renders 1280x720 cinema frames across all 5 moods and multiple camera angles, checks
 * 0 console/page/network errors and live FPS/drawCalls, and outputs screenshots for visual critique.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import {
  getBrowserLaunchArgs,
  importPlaywright,
  resolveBrowserExecutable,
} from './lib/browser.mjs';
import { startDistServer } from './lib/server.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function parseArgs() {
  const args = process.argv.slice(2);
  let outDir = path.join(os.tmpdir(), 'aurora-v3-shots');
  let liveUrl = null;
  for (const a of args) {
    if (a.startsWith('--outDir=')) outDir = a.slice('--outDir='.length);
    if (a.startsWith('--liveUrl=')) liveUrl = a.slice('--liveUrl='.length);
  }
  return { outDir, liveUrl };
}

async function launchBrowser() {
  const { pw } = await importPlaywright(ROOT);
  const executablePath = resolveBrowserExecutable();
  return pw.chromium.launch({
    headless: true,
    executablePath,
    args: getBrowserLaunchArgs(),
  });
}

async function measureFps(page, ms = 1600) {
  return page.evaluate(
    (duration) =>
      new Promise((resolve) => {
        let frames = 0;
        const start = performance.now();
        function step() {
          frames += 1;
          const now = performance.now();
          if (now - start >= duration) {
            resolve((frames * 1000) / (now - start));
          } else {
            requestAnimationFrame(step);
          }
        }
        requestAnimationFrame(step);
      }),
    ms
  );
}

async function main() {
  const { outDir, liveUrl } = parseArgs();
  await fs.mkdir(outDir, { recursive: true });

  let server = null;
  let baseUrl = liveUrl;
  if (!baseUrl) {
    server = await startDistServer(path.join(ROOT, 'dist'));
    baseUrl = server.baseUrl;
  }

  const browser = await launchBrowser();
  const consoleErrors = [];
  const pageErrors = [];
  const failedReqs = [];
  const results = [];

  try {
    // 1. WebGPU Pass across all 5 moods & 4 camera angles
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await ctx.newPage();
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(m.text());
    });
    page.on('pageerror', (e) => pageErrors.push(String(e)));
    page.on('response', (r) => {
      if (r.status() >= 400) failedReqs.push(`${r.status()} ${r.url()}`);
    });

    await page.goto(`${baseUrl}?mood=misty&shot=chase&paused=1&z=18`, {
      waitUntil: 'domcontentloaded',
      timeout: 45000,
    });
    await page.waitForFunction(() => Boolean(window.__AURORA_PASSAGE__), { timeout: 45000 });
    await page.waitForTimeout(1400);

    const shots = [
      { file: '01-misty-chase.png', mood: 'misty', shot: 'chase', z: 18 },
      { file: '02-misty-quarter.png', mood: 'misty', shot: 'quarter', z: -22 },
      { file: '03-misty-wide.png', mood: 'misty', shot: 'wide', z: -48 },
      { file: '04-golden-chase.png', mood: 'golden', shot: 'chase', z: -62 },
      { file: '05-storm-quarter.png', mood: 'storm', shot: 'quarter', z: -18 },
      { file: '06-alpine-wide.png', mood: 'alpine', shot: 'wide', z: -38 },
      { file: '07-aurora-chase.png', mood: 'aurora', shot: 'chase', z: -55 },
      { file: '08-misty-deck.png', mood: 'misty', shot: 'deck', z: -45 },
    ];

    for (const s of shots) {
      await page.evaluate(async ({ mood, shot, z }) => {
        const api = window.__AURORA_PASSAGE__;
        await api.setMood(mood);
        api.setVoyageZ(z);
        api.setShot(shot, true);
      }, s);
      await page.waitForTimeout(700);
      const rafFps = await measureFps(page, 1200);
      const state = await page.evaluate(() => window.__AURORA_PASSAGE__.getState());
      const outPath = path.join(outDir, s.file);
      await page.screenshot({ path: outPath });
      results.push({
        file: s.file,
        backend: state.backend,
        mood: state.mood,
        shot: state.shot,
        rafFps: Math.round(rafFps * 10) / 10,
        telFps: state.fps,
        drawCalls: state.drawCalls,
        triangles: state.triangles,
      });
      console.log(
        `  [${state.backend}] ${s.file.padEnd(22)} raf=${rafFps.toFixed(1)}fps tel=${state.fps}fps calls=${state.drawCalls} tris=${state.triangles.toLocaleString()}`
      );
    }

    await ctx.close();

    // 2. WebGL 2 Fallback Verification (?forceWebGL=1)
    const ctxGl = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const pageGl = await ctxGl.newPage();
    pageGl.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(`[webgl2] ${m.text()}`);
    });
    pageGl.on('pageerror', (e) => pageErrors.push(`[webgl2] ${String(e)}`));
    pageGl.on('response', (r) => {
      if (r.status() >= 400) failedReqs.push(`[webgl2] ${r.status()} ${r.url()}`);
    });

    await pageGl.goto(`${baseUrl}?forceWebGL=1&mood=misty&shot=chase&paused=1&z=18`, {
      waitUntil: 'domcontentloaded',
      timeout: 45000,
    });
    await pageGl.waitForFunction(() => Boolean(window.__AURORA_PASSAGE__), { timeout: 45000 });
    await pageGl.waitForTimeout(1200);
    const glFps = await measureFps(pageGl, 1200);
    const glState = await pageGl.evaluate(() => window.__AURORA_PASSAGE__.getState());
    await pageGl.screenshot({ path: path.join(outDir, '09-misty-webgl2.png') });
    results.push({
      file: '09-misty-webgl2.png',
      backend: glState.backend,
      mood: glState.mood,
      shot: glState.shot,
      rafFps: Math.round(glFps * 10) / 10,
      telFps: glState.fps,
      drawCalls: glState.drawCalls,
      triangles: glState.triangles,
    });
    console.log(
      `  [${glState.backend}] 09-misty-webgl2.png     raf=${glFps.toFixed(1)}fps tel=${glState.fps}fps calls=${glState.drawCalls} tris=${glState.triangles.toLocaleString()}`
    );
    await ctxGl.close();

    await fs.writeFile(
      path.join(outDir, 'report.json'),
      JSON.stringify({ baseUrl, results, consoleErrors, pageErrors, failedReqs }, null, 2)
    );

    console.log(
      `\nSummary: ${results.length} captures | consoleErrors=${consoleErrors.length} | pageErrors=${pageErrors.length} | failedReqs=${failedReqs.length}`
    );
    if (consoleErrors.length) console.log('Console errors:', consoleErrors);
    if (pageErrors.length) console.log('Page errors:', pageErrors);
    if (failedReqs.length) console.log('Failed reqs:', failedReqs);
    if (consoleErrors.length || pageErrors.length || failedReqs.length) {
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
    if (server) await server.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
