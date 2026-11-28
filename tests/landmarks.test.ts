import { describe, expect, it } from 'vitest';
import {
  LANDMARKS,
  WORLD_BASIN_HALF_SIZE,
  WORLD_SOFT_BOUNDARY_RADIUS,
  getLandmarkById,
  findNearestLandmark,
} from '../src/world/landmarks';

describe('Aurora World 11-landmark spatial contract', () => {
  it('defines all 11 unique landmarks with #1 Genesis Ring Valley as spawn', () => {
    expect(LANDMARKS).toHaveLength(11);
    const ids = new Set(LANDMARKS.map((l) => l.id));
    expect(ids.size).toBe(11);
    expect(getLandmarkById(1).name).toBe('Genesis Ring Valley');
    expect(getLandmarkById(6).center[2]).toBeLessThan(-5000);
    expect(WORLD_BASIN_HALF_SIZE).toBe(3000);
  });

  it('spaces all 10 interior landmarks at least 900m apart to prevent overlap', () => {
    const interior = LANDMARKS.filter((l) => l.id !== 6);
    for (let i = 0; i < interior.length; i++) {
      for (let j = i + 1; j < interior.length; j++) {
        const dx = interior[i].center[0] - interior[j].center[0];
        const dz = interior[i].center[2] - interior[j].center[2];
        expect(Math.hypot(dx, dz)).toBeGreaterThanOrEqual(900);
      }
    }
  });

  it('places all 11 Vista cameras strictly inside the playable 6km basin', () => {
    for (const l of LANDMARKS) {
      const r = Math.hypot(l.vistaPos[0], l.vistaPos[2]);
      expect(r).toBeLessThan(WORLD_SOFT_BOUNDARY_RADIUS);
    }
  });

  it('finds nearest landmark accurately', () => {
    expect(findNearestLandmark(0, -1580).landmark.id).toBe(8);
    expect(findNearestLandmark(0, 2600).landmark.id).toBe(1);
  });
});
