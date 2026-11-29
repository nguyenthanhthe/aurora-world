import { describe, expect, it } from 'vitest';
import { LANDMARKS } from '../src/world/landmarks';
import {
  RIVER_SPINES,
  LAKE_BASINS,
  WATERFALL_DROPS,
  sampleRiverSpine,
  getWaterSurfaceHeight,
  getNearestWaterDistance,
} from '../src/world/hydrology';
import { getTerrainHeight, getTerrainNormal, getTerrainWetness } from '../src/world/terrain';

describe('Aurora World hydrology and terrain heightfield', () => {
  it('enforces strictly monotonic downhill elevation on all river splines', () => {
    expect(RIVER_SPINES.length).toBeGreaterThanOrEqual(3);
    for (const spine of RIVER_SPINES) {
      let prevY = Infinity;
      for (let i = 0; i <= 40; i++) {
        const t = i / 40;
        const sample = sampleRiverSpine(spine, t);
        expect(Number.isFinite(sample.pos[1])).toBe(true);
        expect(sample.pos[1]).toBeLessThanOrEqual(prevY + 1e-4);
        prevY = sample.pos[1];
      }
    }

    const mainSpine = RIVER_SPINES.find((s) => s.id === 'main_spine')!;
    const eastTrib = RIVER_SPINES.find((s) => s.id === 'east_tributary')!;
    const neTrib = RIVER_SPINES.find((s) => s.id === 'ne_tributary')!;
    expect(sampleRiverSpine(mainSpine, 1).pos[1]).toBeCloseTo(0, 1);
    expect(sampleRiverSpine(eastTrib, 1).pos[1]).toBeCloseTo(18, 1);
    expect(sampleRiverSpine(neTrib, 1).pos[1]).toBeCloseTo(38, 1);
  });

  it('defines all iconic lakes/bay and waterfall drops with downhill drop height', () => {
    expect(LAKE_BASINS.length).toBeGreaterThanOrEqual(4);
    expect(WATERFALL_DROPS.length).toBeGreaterThanOrEqual(6);
    for (const wf of WATERFALL_DROPS) {
      expect(wf.top[1]).toBeGreaterThan(wf.bottom[1] + 20);
    }
    expect(getWaterSurfaceHeight(0, 420)).toBeCloseTo(18, 1);
    expect(getWaterSurfaceHeight(-1950, -250)).toBeCloseTo(0, 1);
    expect(getNearestWaterDistance(0, 420)).toBe(0);
  });

  it('sculpts finite continuous terrain matching key landmark elevations', () => {
    const hSpawn = getTerrainHeight(0, 2650);
    const hSpawnNext = getTerrainHeight(1, 2650);
    expect(Number.isFinite(hSpawn)).toBe(true);
    expect(Math.abs(hSpawnNext - hSpawn)).toBeLessThan(3);

    // #8 Aurora Citadel plateau sits around 145m, crater lake basin depressed slightly for 148m lake rim
    expect(getTerrainHeight(0, -1600)).toBeGreaterThan(130);
    // #3 Skywell lake bed sits below water surface (18m)
    expect(getTerrainHeight(0, 420)).toBeLessThan(18);
    // #9 Cloud Sea Bay sits underwater below sea level (0m)
    expect(getTerrainHeight(-1950, -250)).toBeLessThan(0);

    const n = getTerrainNormal(0, 2650);
    expect(Math.hypot(n[0], n[1], n[2])).toBeCloseTo(1, 3);
    expect(n[1]).toBeGreaterThan(0.7);
    expect(getTerrainWetness(0, 420)).toBeGreaterThan(0.5);
  });

  it('grounds all 11 Vista cameras cleanly above solid terrain (no mid-air or underground spawns)', () => {
    for (const landmark of LANDMARKS) {
      const [vx, vy, vz] = landmark.vistaPos;
      const ground = getTerrainHeight(vx, vz);
      const clearance = vy - ground;
      expect(clearance, `Vista #${landmark.id} (${landmark.name}) clearance`).toBeGreaterThanOrEqual(1.5);
      expect(clearance, `Vista #${landmark.id} (${landmark.name}) clearance`).toBeLessThanOrEqual(14);
    }
  });

  it('handles NaN inputs safely in sampleRiverSpine, getTerrainHeight, getTerrainNormal, and getTerrainWetness', () => {
    expect(() => sampleRiverSpine(RIVER_SPINES[0], NaN)).not.toThrow();
    const nanSample = sampleRiverSpine(RIVER_SPINES[0], NaN);
    expect(nanSample.pos.every(Number.isFinite)).toBe(true);
    expect(nanSample.tangent.every(Number.isFinite)).toBe(true);

    expect(Number.isFinite(getTerrainHeight(NaN, 0))).toBe(true);
    expect(Number.isFinite(getTerrainHeight(0, NaN))).toBe(true);
    expect(getTerrainNormal(NaN, 0)).toEqual([0, 1, 0]);
    expect(getTerrainWetness(NaN, 0)).toBe(0);
  });
});
