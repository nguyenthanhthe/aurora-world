import { describe, expect, it } from 'vitest';
import {
  QUALITY_PRESETS,
  shouldEnableWebGPUCompute,
  resolveDepthBufferMode,
} from '../src/engine/renderer';
import { computeSunDirectionForSkyPhase, computeAuroraVisibility } from '../src/engine/atmosphere';

describe('Aurora World engine configuration and backend safety', () => {
  it('defines balanced, high, and ultra quality presets within GPU budgets', () => {
    expect(QUALITY_PRESETS.balanced.cloudSteps).toBeLessThan(QUALITY_PRESETS.high.cloudSteps);
    expect(QUALITY_PRESETS.high.cloudSteps).toBeLessThanOrEqual(QUALITY_PRESETS.ultra.cloudSteps);
    expect(QUALITY_PRESETS.high.shadowCascades).toBeGreaterThanOrEqual(2);
    expect(QUALITY_PRESETS.high.shadowMapSize).toBeLessThanOrEqual(2048);
    expect(QUALITY_PRESETS.ultra.grassCount).toBeGreaterThanOrEqual(100000);
  });

  it('strictly disables WebGPU compute paths on WebGL 2 fallback backends', () => {
    expect(shouldEnableWebGPUCompute(true)).toBe(true);
    expect(shouldEnableWebGPUCompute(false)).toBe(false);
  });

  it('selects safe depth buffer configuration across WebGPU and WebGL 2', () => {
    const webgpuDepth = resolveDepthBufferMode(true, true);
    const webglDepth = resolveDepthBufferMode(false, true);
    expect(webgpuDepth.near).toBeGreaterThanOrEqual(0.35);
    expect(webgpuDepth.far).toBeGreaterThanOrEqual(25000);
    expect(webglDepth.reversedDepthBuffer).toBe(false);
  });

  it('maps skyPhase smoothly from high-noon daylight (0) to golden dusk (0.5) to aurora night (1)', () => {
    const noon = computeSunDirectionForSkyPhase(0);
    const dusk = computeSunDirectionForSkyPhase(0.5);
    const night = computeSunDirectionForSkyPhase(1);

    expect(Math.hypot(noon[0], noon[1], noon[2])).toBeCloseTo(1, 3);
    expect(noon[1]).toBeGreaterThan(0.65); // ~48 deg elevation
    expect(dusk[1]).toBeGreaterThan(0.05);
    expect(dusk[1]).toBeLessThan(0.28);
    expect(night[1]).toBeLessThan(-0.1);

    expect(computeAuroraVisibility(0)).toBe(0);
    expect(computeAuroraVisibility(0.54)).toBe(0);
    expect(computeAuroraVisibility(0.75)).toBeGreaterThan(0.3);
    expect(computeAuroraVisibility(1.0)).toBeCloseTo(1, 3);
  });
});
