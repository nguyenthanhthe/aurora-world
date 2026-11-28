import type { LandmarkId, LandmarkSpec } from '../types/world';

export const WORLD_BASIN_HALF_SIZE = 3000;
export const WORLD_SOFT_BOUNDARY_RADIUS = 2950;

export const HORIZON_RING_SPEC = {
  center: [0, -1500, -7500] as const,
  majorRadius: 7000,
  tubeRadius: 480,
  mesaCenter: [-680, 38, -2350] as const,
} as const;

export const LANDMARKS: readonly LandmarkSpec[] = [
  {
    id: 1,
    name: 'Genesis Ring Valley',
    subtitle: 'Seven Concentric Arches & The Valley Palace',
    center: [0, 22, 1720],
    radius: 420,
    vistaPos: [0, 28, 2650],
    vistaTarget: [0, 165, 1450],
    vistaFov: 58,
    refImage: 'docs/references/01.jpg',
    hasWater: false,
  },
  {
    id: 2,
    name: 'Cloudgate Sanctuary',
    subtitle: 'Cliff-Carved Temple & Toroidal Sky Portal',
    center: [-1750, 135, -1550],
    radius: 360,
    vistaPos: [-2020, 162, -1120],
    vistaTarget: [-1730, 240, -1650],
    vistaFov: 56,
    refImage: 'docs/references/02.jpg',
    hasWater: false,
  },
  {
    id: 3,
    name: 'Skywell Falls',
    subtitle: 'Vertical Cloud Vortex & Multi-Tier Cascades',
    center: [0, 18, 420],
    radius: 380,
    vistaPos: [0, 44, 860],
    vistaTarget: [0, 240, 320],
    vistaFov: 60,
    refImage: 'docs/references/03.jpg',
    hasWater: true,
  },
  {
    id: 4,
    name: 'Perforated Titan Wall',
    subtitle: 'Five Sky-Tunnels & The Hillside Village',
    center: [-1650, 45, 1150],
    radius: 360,
    vistaPos: [-1180, 54, 1520],
    vistaTarget: [-1650, 240, 1140],
    vistaFov: 58,
    refImage: 'docs/references/04.jpg',
    hasWater: false,
  },
  {
    id: 5,
    name: 'Canopy Oculus',
    subtitle: 'Limestone Arch Forest & Oculus Waterfall',
    center: [1450, 46, 580],
    radius: 340,
    vistaPos: [1420, 54, 960],
    vistaTarget: [1460, 200, 480],
    vistaFov: 62,
    refImage: 'docs/references/05.jpg',
    hasWater: true,
  },
  {
    id: 6,
    name: 'Horizon Ring & Cloud Cascade',
    subtitle: 'Planetary Archway & The Basalt Mesa',
    center: [0, -1500, -7500],
    radius: 7000,
    vistaPos: [-720, 64, -1920],
    vistaTarget: [-420, 950, -5200],
    vistaFov: 60,
    refImage: 'docs/references/06.jpg',
    hasWater: false,
  },
  {
    id: 7,
    name: 'Crown Spire',
    subtitle: 'Snow-Capped Peak & Halo Storm Column',
    center: [1850, 55, -1550],
    radius: 380,
    vistaPos: [1810, 62, -1040],
    vistaTarget: [1860, 380, -1600],
    vistaFov: 56,
    refImage: 'docs/references/07.jpg',
    hasWater: true,
  },
  {
    id: 8,
    name: 'Aurora Citadel',
    subtitle: 'Elevated Sky-Ring Hub & Atmospheric Engine',
    center: [0, 145, -1600],
    radius: 460,
    vistaPos: [320, 198, -960],
    vistaTarget: [0, 330, -1600],
    vistaFov: 58,
    refImage: 'docs/references/08.jpg',
    hasWater: true,
  },
  {
    id: 9,
    name: 'Cloud Sea Bay',
    subtitle: 'Terraced Cliff Cities & Surging Cloud Wave',
    center: [-1950, 0, -250],
    radius: 400,
    vistaPos: [-1580, 72, 140],
    vistaTarget: [-2020, 130, -320],
    vistaFov: 58,
    refImage: 'docs/references/09.jpg',
    hasWater: true,
  },
  {
    id: 10,
    name: 'Ribbed River Valley',
    subtitle: 'Monumental Valley Ribs & The White Castle',
    center: [0, 42, -550],
    radius: 360,
    vistaPos: [95, 50, -120],
    vistaTarget: [-20, 145, -660],
    vistaFov: 60,
    refImage: 'docs/references/10.jpg',
    hasWater: true,
  },
  {
    id: 11,
    name: 'Window Monolith',
    subtitle: 'Pierced Limestone Peak & Cloud Avalanche',
    center: [1800, 75, -250],
    radius: 340,
    vistaPos: [1350, 84, 160],
    vistaTarget: [1820, 290, -280],
    vistaFov: 58,
    refImage: 'docs/references/11.jpg',
    hasWater: false,
  },
] as const;

const LANDMARK_MAP = new Map<LandmarkId, LandmarkSpec>(
  LANDMARKS.map((landmark) => [landmark.id, landmark])
);

export function getLandmarkById(id: LandmarkId): LandmarkSpec {
  const landmark = LANDMARK_MAP.get(id);
  if (!landmark) {
    throw new Error(`Unknown landmark id: ${id}`);
  }
  return landmark;
}

export function findNearestLandmark(
  x: number,
  z: number
): { landmark: LandmarkSpec; distance: number } {
  let best = LANDMARKS[0];
  let bestDist = Infinity;

  for (const landmark of LANDMARKS) {
    const refX = landmark.id === 6 ? HORIZON_RING_SPEC.mesaCenter[0] : landmark.center[0];
    const refZ = landmark.id === 6 ? HORIZON_RING_SPEC.mesaCenter[2] : landmark.center[2];
    const dist = Math.hypot(x - refX, z - refZ);
    if (dist < bestDist) {
      bestDist = dist;
      best = landmark;
    }
  }

  return { landmark: best, distance: bestDist };
}
