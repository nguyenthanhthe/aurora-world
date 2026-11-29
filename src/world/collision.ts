import type { Vec3 } from '../types/world';
import { WORLD_SOFT_BOUNDARY_RADIUS } from './landmarks';
import { getWaterSurfaceHeight } from './hydrology';
import { getTerrainHeight, getTerrainNormal } from './terrain';

export const EYE_HEIGHT = 1.75;
export const MAX_WALK_SLOPE_DEG = 52;
export const MAX_PHYSICS_DT = 0.05;
const GRAVITY = -26;
const MAX_WADING_DEPTH = 0.6;
const HARD_BOUNDARY_RADIUS = 2990;

export interface StructureBlocker {
  readonly id: string;
  readonly x: number;
  readonly z: number;
  readonly radius: number;
  readonly minY: number;
  readonly maxY: number;
}

export const STRUCTURE_BLOCKERS: readonly StructureBlocker[] = [
  { id: 'genesis_palace', x: 0, z: 2250, radius: 52, minY: 10, maxY: 75 },
  { id: 'cloudgate_temple', x: -1750, z: -1550, radius: 58, minY: 115, maxY: 245 },
  { id: 'citadel_pylon_core', x: 0, z: -1600, radius: 92, minY: 135, maxY: 360 },
  { id: 'titan_village_core', x: -1540, z: 1260, radius: 38, minY: 35, maxY: 72 },
  { id: 'ribbed_valley_castle', x: -45, z: -535, radius: 28, minY: 32, maxY: 82 },
] as const;

function pushOutOfBlockers(
  x: number,
  y: number,
  z: number,
  padding: number
): { x: number; z: number; blocked: boolean } {
  let outX = x;
  let outZ = z;
  let blocked = false;

  for (let i = 0; i < STRUCTURE_BLOCKERS.length; i++) {
    const b = STRUCTURE_BLOCKERS[i];
    if (y < b.minY - 2 || y > b.maxY + 2) continue;
    const dx = outX - b.x;
    const dz = outZ - b.z;
    const dist = Math.hypot(dx, dz);
    const minDist = b.radius + padding;
    if (dist < minDist) {
      blocked = true;
      const nx = dist > 1e-4 ? dx / dist : 1;
      const nz = dist > 1e-4 ? dz / dist : 0;
      outX = b.x + nx * minDist;
      outZ = b.z + nz * minDist;
    }
  }

  return { x: outX, z: outZ, blocked };
}

const safeNum = (v: number): number => (Number.isFinite(v) ? v : 0);

export function resolveWalkMove(
  prev: Vec3,
  desiredXZ: readonly [number, number],
  verticalVel: number,
  dtInput: number
): { pos: Vec3; verticalVel: number; grounded: boolean; blocked: boolean } {
  const dt = Number.isFinite(dtInput) ? Math.min(Math.max(dtInput, 0), MAX_PHYSICS_DT) : 0;
  const safeVerticalVel = safeNum(verticalVel);
  const prevX = safeNum(prev[0]);
  const prevY = safeNum(prev[1]);
  const prevZ = safeNum(prev[2]);
  let targetX = safeNum(desiredXZ[0]);
  let targetZ = safeNum(desiredXZ[1]);
  let blocked = false;

  // Soft basin rim clamp in Walk Mode
  const radial = Math.hypot(targetX, targetZ);
  if (radial > WORLD_SOFT_BOUNDARY_RADIUS) {
    const scale = WORLD_SOFT_BOUNDARY_RADIUS / radial;
    targetX *= scale;
    targetZ *= scale;
    blocked = true;
  }

  // Structure blockers
  const pushed = pushOutOfBlockers(targetX, prevY, targetZ, 1.2);
  targetX = pushed.x;
  targetZ = pushed.z;
  if (pushed.blocked) blocked = true;

  // Slope check & water wading stop
  const nextGround = getTerrainHeight(targetX, targetZ);
  const normal = getTerrainNormal(targetX, targetZ);
  const slopeDeg = (Math.acos(Math.min(Math.max(normal[1], -1), 1)) * 180) / Math.PI;
  const waterY = getWaterSurfaceHeight(targetX, targetZ);
  const tooDeepWater = waterY !== null && waterY - nextGround > MAX_WADING_DEPTH;
  const tooSteep = slopeDeg > MAX_WALK_SLOPE_DEG && nextGround > getTerrainHeight(prevX, prevZ);

  if (tooDeepWater || tooSteep) {
    targetX = prevX;
    targetZ = prevZ;
    blocked = true;
  }

  const finalGround = getTerrainHeight(targetX, targetZ);
  const minEyeY = finalGround + EYE_HEIGHT;

  let nextVelY = safeVerticalVel + GRAVITY * dt;
  let nextY = prevY + nextVelY * dt;
  let grounded = false;

  // Stick smoothly when descending gentle slopes while grounded
  const prevGround = getTerrainHeight(prevX, prevZ);
  const wasGrounded = Math.abs(prevY - (prevGround + EYE_HEIGHT)) < 0.25 && safeVerticalVel <= 0;

  if (nextY <= minEyeY || (wasGrounded && nextY - minEyeY < 1.2)) {
    nextY = minEyeY;
    nextVelY = 0;
    grounded = true;
  }

  return {
    pos: [targetX, nextY, targetZ],
    verticalVel: nextVelY,
    grounded,
    blocked,
  };
}

export function resolveFlightMove(
  prev: Vec3,
  velocity: Vec3,
  dtInput: number
): { pos: Vec3; velocity: Vec3; nearBoundary: boolean } {
  const dt = Number.isFinite(dtInput) ? Math.min(Math.max(dtInput, 0), MAX_PHYSICS_DT) : 0;

  const prevX = safeNum(prev[0]);
  const prevY = safeNum(prev[1]);
  const prevZ = safeNum(prev[2]);

  let vx = safeNum(velocity[0]);
  let vy = safeNum(velocity[1]);
  let vz = safeNum(velocity[2]);

  let nx = prevX + vx * dt;
  let ny = prevY + vy * dt;
  let nz = prevZ + vz * dt;

  // Soft atmospheric wind pushback beyond 2950m basin rim
  let nearBoundary = false;
  const r = Math.hypot(nx, nz);
  if (r > WORLD_SOFT_BOUNDARY_RADIUS) {
    nearBoundary = true;
    const rx = nx / r;
    const rz = nz / r;
    const excess = (r - WORLD_SOFT_BOUNDARY_RADIUS) / (HARD_BOUNDARY_RADIUS - WORLD_SOFT_BOUNDARY_RADIUS);
    const pushStrength = Math.min(excess, 1.5) * 420;

    // Damp outward radial velocity and apply smooth inward gust
    const outwardSpeed = vx * rx + vz * rz;
    if (outwardSpeed > 0) {
      vx -= rx * outwardSpeed * Math.min(1, 0.55 + excess * 0.45);
      vz -= rz * outwardSpeed * Math.min(1, 0.55 + excess * 0.45);
    }
    vx -= rx * pushStrength * dt;
    vz -= rz * pushStrength * dt;

    if (r > HARD_BOUNDARY_RADIUS) {
      nx = rx * HARD_BOUNDARY_RADIUS;
      nz = rz * HARD_BOUNDARY_RADIUS;
    }
  }

  // Prevent clipping inside exterior solid structure cores
  const pushed = pushOutOfBlockers(nx, ny, nz, 4.0);
  nx = pushed.x;
  nz = pushed.z;

  // Maintain safe ground and water surface clearance during high-speed flight
  const ground = getTerrainHeight(nx, nz);
  const water = getWaterSurfaceHeight(nx, nz);
  const minAltitude = Math.max(ground + 3.0, water !== null ? water + 2.5 : -Infinity);
  const maxAltitude = 1650;

  if (ny < minAltitude) {
    ny = minAltitude;
    if (vy < 0) vy = 0;
  } else if (ny > maxAltitude) {
    ny = maxAltitude;
    if (vy > 0) vy = 0;
  }

  return {
    pos: [nx, ny, nz],
    velocity: [vx, vy, vz],
    nearBoundary,
  };
}
