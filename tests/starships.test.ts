import { describe, expect, it } from 'vitest';
import { STARSHIP_CORRIDORS, sampleCorridorPose } from '../src/starships/corridors';
import { getTerrainHeight } from '../src/world/terrain';

describe('Aurora World 3-class starship flight corridors', () => {
  it('defines smoothly closed corridors for scouts, cruisers, and carriers', () => {
    expect(STARSHIP_CORRIDORS.length).toBeGreaterThanOrEqual(4);
    for (const corridor of STARSHIP_CORRIDORS) {
      const start = sampleCorridorPose(corridor, 0);
      const end = sampleCorridorPose(corridor, 1);
      const gap = Math.hypot(
        start.pos[0] - end.pos[0],
        start.pos[1] - end.pos[1],
        start.pos[2] - end.pos[2]
      );
      expect(gap).toBeLessThan(0.5);
    }
  });

  it('maintains safe terrain clearance and smooth bounded banking across all corridors', () => {
    for (const corridor of STARSHIP_CORRIDORS) {
      for (let i = 0; i < 60; i++) {
        const u = i / 60;
        const pose = sampleCorridorPose(corridor, u);
        const ground = getTerrainHeight(pose.pos[0], pose.pos[2]);
        expect(pose.pos[1] - ground, `${corridor.id} at u=${u.toFixed(2)}`).toBeGreaterThanOrEqual(32);
        expect(Number.isFinite(pose.bankAngle)).toBe(true);
        expect(Math.abs(pose.bankAngle)).toBeLessThanOrEqual(0.75);
        expect(Math.hypot(pose.tangent[0], pose.tangent[1], pose.tangent[2])).toBeCloseTo(1, 2);
      }
    }
  });

  it('threads Genesis Ring corridor cleanly through the concentric valley rings', () => {
    const genesis = STARSHIP_CORRIDORS.find((c) => c.id === 'genesis_ring_run')!;
    expect(genesis).toBeDefined();
    let passedThroughRings = false;
    for (let i = 0; i < 120; i++) {
      const pose = sampleCorridorPose(genesis, i / 120);
      if (pose.pos[2] > 1400 && pose.pos[2] < 2050 && Math.abs(pose.pos[0]) < 120 && pose.pos[1] > 100 && pose.pos[1] < 320) {
        passedThroughRings = true;
      }
    }
    expect(passedThroughRings).toBe(true);
  });
});
