import { describe, expect, it } from 'vitest';
import {
  EYE_HEIGHT,
  STRUCTURE_BLOCKERS,
  resolveWalkMove,
  resolveFlightMove,
} from '../src/world/collision';
import { getTerrainHeight } from '../src/world/terrain';

describe('Aurora World collision and soft boundary physics', () => {
  it('grounds Walk Mode at terrain height + 1.75m eye height', () => {
    const x = 0;
    const z = 2650;
    const h = getTerrainHeight(x, z);
    const res = resolveWalkMove([x, h + EYE_HEIGHT, z], [x, z - 2], 0, 0.016);
    const expectedGround = getTerrainHeight(res.pos[0], res.pos[2]);
    expect(res.grounded).toBe(true);
    expect(res.pos[1]).toBeCloseTo(expectedGround + EYE_HEIGHT, 2);
  });

  it('stops player from walking deep into lakes or the bay', () => {
    // Attempt walking directly from bank into #3 Skywell Lake center (0, 420)
    const startX = 0;
    const startZ = 610;
    const startY = getTerrainHeight(startX, startZ) + EYE_HEIGHT;
    const res = resolveWalkMove([startX, startY, startZ], [0, 420], 0, 0.016);
    expect(res.blocked).toBe(true);
  });

  it('blocks clipping through exterior structure cores', () => {
    expect(STRUCTURE_BLOCKERS.length).toBeGreaterThanOrEqual(4);
    const palace = STRUCTURE_BLOCKERS[0];
    const outsideX = palace.x + palace.radius + 5;
    const outsideZ = palace.z;
    const startY = getTerrainHeight(outsideX, outsideZ) + EYE_HEIGHT;
    const res = resolveWalkMove([outsideX, startY, outsideZ], [palace.x, palace.z], 0, 0.016);
    const dist = Math.hypot(res.pos[0] - palace.x, res.pos[2] - palace.z);
    expect(dist).toBeGreaterThanOrEqual(palace.radius - 0.1);
  });

  it('clamps huge dt spikes during 280 m/s Free Flight so camera never tunnels underground', () => {
    const startY = getTerrainHeight(0, 2650) + 20;
    const res = resolveFlightMove([0, startY, 2650], [0, -280, -280], 2.5);
    const groundAtEnd = getTerrainHeight(res.pos[0], res.pos[2]);
    expect(res.pos[1]).toBeGreaterThanOrEqual(groundAtEnd + 3.0);
    // Clamped dt <= 0.05s limits horizontal travel to <= 15m per step
    expect(Math.abs(res.pos[2] - 2650)).toBeLessThanOrEqual(16);
  });

  it('applies soft atmospheric wind pushback beyond 2950m basin rim', () => {
    const res = resolveFlightMove([2965, 250, 0], [180, 0, 0], 0.016);
    expect(res.nearBoundary).toBe(true);
    expect(Math.hypot(res.pos[0], res.pos[2])).toBeLessThanOrEqual(2995);
    expect(res.velocity[0]).toBeLessThan(180);
  });
});
