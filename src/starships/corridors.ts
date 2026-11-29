import type { Vec3 } from '../types/world';

export type StarshipClass = 'scout' | 'cruiser' | 'carrier';

export interface StarshipCorridor {
  readonly id: string;
  readonly shipClass: StarshipClass;
  readonly count: number;
  readonly speed: number; // cycles per second (loop duration = 1/speed)
  readonly waypoints: readonly Vec3[];
}

export const STARSHIP_CORRIDORS: readonly StarshipCorridor[] = [
  {
    // #1 Genesis Ring Valley -> #3 Skywell -> #10 Ribbed Valley -> grand eastern sweep back south
    id: 'genesis_ring_run',
    shipClass: 'scout',
    count: 6,
    speed: 0.011,
    waypoints: [
      [0, 175, 2550],
      [0, 200, 1980],
      [0, 225, 1400],
      [-20, 315, 760],
      [0, 345, 220],
      [15, 195, -520],
      [340, 265, -920],
      [880, 290, -200],
      [960, 260, 1080],
      [620, 235, 2120],
    ],
  },
  {
    // Colossal Aurora Carrier gliding in majestic high orbit around #8 Aurora Citadel
    id: 'citadel_orbital_patrol',
    shipClass: 'carrier',
    count: 2,
    speed: 0.0045,
    waypoints: [
      [620, 440, -1600],
      [430, 465, -2120],
      [-120, 480, -2260],
      [-600, 455, -1820],
      [-580, 435, -1240],
      [-120, 425, -980],
      [440, 435, -1140],
    ],
  },
  {
    // Atmospheric Cruisers patrolling western wonders: #2 Cloudgate -> #9 Cloud Sea Bay -> #4 Titan Wall
    id: 'sanctuary_titan_sweep',
    shipClass: 'cruiser',
    count: 4,
    speed: 0.0068,
    waypoints: [
      [-1420, 320, -1480],
      [-1720, 340, -960],
      [-1680, 295, -240],
      [-1360, 310, 560],
      [-1140, 345, 1280],
      [-640, 325, 1180],
      [-480, 330, 140],
      [-680, 350, -980],
    ],
  },
  {
    // Eastern alpine patrol: #7 Crown Spire -> #11 Window Monolith -> #5 Canopy Oculus -> Citadel flank
    id: 'eastern_spire_patrol',
    shipClass: 'cruiser',
    count: 3,
    speed: 0.0075,
    waypoints: [
      [1350, 420, -1350],
      [1480, 360, -640],
      [1240, 330, -40],
      [1220, 340, 620],
      [780, 315, 760],
      [520, 310, 40],
      [620, 370, -860],
    ],
  },
] as const;

function catmullClosed(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

function evalClosedPoint(pts: readonly Vec3[], uInput: number): Vec3 {
  const n = pts.length;
  const safeU = Number.isFinite(uInput) ? uInput : 0;
  const u = ((safeU % 1) + 1) % 1;
  const scaled = u * n;
  const i1 = Math.floor(scaled) % n;
  const localT = scaled - Math.floor(scaled);

  const p0 = pts[(i1 - 1 + n) % n];
  const p1 = pts[i1];
  const p2 = pts[(i1 + 1) % n];
  const p3 = pts[(i1 + 2) % n];

  return [
    catmullClosed(p0[0], p1[0], p2[0], p3[0], localT),
    catmullClosed(p0[1], p1[1], p2[1], p3[1], localT),
    catmullClosed(p0[2], p1[2], p2[2], p3[2], localT),
  ];
}

export function sampleCorridorPose(
  corridor: StarshipCorridor,
  u: number
): { pos: Vec3; tangent: Vec3; bankAngle: number } {
  const safeU = Number.isFinite(u) ? u : 0;
  const eps = 0.004;
  const pos = evalClosedPoint(corridor.waypoints, safeU);
  const prev = evalClosedPoint(corridor.waypoints, safeU - eps);
  const next = evalClosedPoint(corridor.waypoints, safeU + eps);

  const tx = next[0] - prev[0];
  const ty = next[1] - prev[1];
  const tz = next[2] - prev[2];
  const tLen = Math.hypot(tx, ty, tz) || 1;
  const tangent: Vec3 = [tx / tLen, ty / tLen, tz / tLen];

  // Lateral curvature via finite-difference acceleration projected onto horizontal right axis
  const ax = next[0] - 2 * pos[0] + prev[0];
  const az = next[2] - 2 * pos[2] + prev[2];
  const rightX = -tangent[2];
  const rightZ = tangent[0];
  const rightLen = Math.hypot(rightX, rightZ) || 1;
  const lateralCurv = (ax * (rightX / rightLen) + az * (rightZ / rightLen)) / (tLen * tLen + 1e-4);

  const rawBank = Math.atan(lateralCurv * 24);
  const bankAngle = Math.min(Math.max(rawBank, -0.7), 0.7);

  return { pos, tangent, bankAngle };
}
