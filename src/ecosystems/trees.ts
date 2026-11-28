import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Fn, color, float, positionLocal, positionWorld, sin, uniform, vec3 } from 'three/tsl';
import type { AssetRegistry } from '../assets/registry';
import { LANDMARKS } from '../world/landmarks';
import { getTerrainHeight, getTerrainNormal } from '../world/terrain';
import { getWaterSurfaceHeight } from '../world/hydrology';

function normGeom(raw: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = raw.index ? raw.toNonIndexed() : raw.clone();
  g.deleteAttribute('uv');
  if (!g.attributes.normal) g.computeVertexNormals();
  return g;
}

function buildUmbrellaCanopyGeometries(): { trunk: THREE.BufferGeometry; foliage: THREE.BufferGeometry } {
  const trunkParts: THREE.BufferGeometry[] = [];
  const mainTrunk = new THREE.CylinderGeometry(0.65, 1.35, 9.5, 7);
  mainTrunk.translate(0, 4.75, 0);
  trunkParts.push(normGeom(mainTrunk));

  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.3;
    const branch = new THREE.CylinderGeometry(0.32, 0.55, 6.2, 6);
    branch.rotateZ(0.62);
    branch.rotateY(a);
    branch.translate(Math.cos(a) * 2.1, 8.6, Math.sin(a) * 2.1);
    trunkParts.push(normGeom(branch));
  }

  const foliageParts: THREE.BufferGeometry[] = [];
  const crownCenter = new THREE.IcosahedronGeometry(7.2, 1);
  crownCenter.scale(1.45, 0.52, 1.45);
  crownCenter.translate(0, 12.2, 0);
  foliageParts.push(normGeom(crownCenter));

  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const pad = new THREE.IcosahedronGeometry(4.6, 1);
    pad.scale(1.35, 0.45, 1.35);
    pad.translate(Math.cos(a) * 5.8, 10.6 + (i % 2) * 1.1, Math.sin(a) * 5.8);
    foliageParts.push(normGeom(pad));
  }

  const trunk = mergeGeometries(trunkParts, false)!;
  const foliage = mergeGeometries(foliageParts, false)!;
  trunkParts.forEach((g) => g.dispose());
  foliageParts.forEach((g) => g.dispose());
  return { trunk, foliage };
}

function buildAlpineConiferGeometries(): { trunk: THREE.BufferGeometry; foliage: THREE.BufferGeometry } {
  const trunk = new THREE.CylinderGeometry(0.45, 0.85, 7, 6);
  trunk.translate(0, 3.5, 0);

  const foliageParts: THREE.BufferGeometry[] = [];
  const tiers = [
    { r: 4.8, h: 9.5, y: 9.0 },
    { r: 3.8, h: 8.5, y: 14.5 },
    { r: 2.6, h: 7.5, y: 19.5 },
    { r: 1.5, h: 5.5, y: 23.5 },
  ];
  for (const t of tiers) {
    const cone = new THREE.ConeGeometry(t.r, t.h, 7);
    cone.translate(0, t.y, 0);
    foliageParts.push(normGeom(cone));
  }

  const foliage = mergeGeometries(foliageParts, false)!;
  foliageParts.forEach((g) => g.dispose());
  return { trunk: normGeom(trunk), foliage };
}

function seededRand(seed: number): number {
  const s = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function isTooCloseToAnyVista(x: number, z: number, minDist = 52): boolean {
  // Keep central Genesis Palace (#1) & Skywell Falls (#3) foreground meadow corridors unobstructed
  if (z > 2180 && z < 2720 && Math.abs(x) < 185) return true;
  if (z > 420 && z < 920 && Math.abs(x) < 185) return true;
  for (const l of LANDMARKS) {
    if (Math.hypot(x - l.vistaPos[0], z - l.vistaPos[2]) < minDist) {
      return true;
    }
  }
  return false;
}

export interface ForestSystem {
  readonly group: THREE.Group;
  readonly update: (time: number) => void;
}

export async function createForestSystem(registry: AssetRegistry): Promise<ForestSystem> {
  const group = new THREE.Group();
  group.name = 'AuroraForestEcosystem';

  const uTime = uniform(0);

  const barkMat = new THREE.MeshStandardMaterial({
    color: 0x453528,
    roughness: 0.92,
  });

  const createWindFoliageMat = (hex: number) => {
    const mat = new THREE.MeshStandardNodeMaterial({
      roughness: 0.82,
      metalness: 0.0,
    });
    const swayPos = Fn(() => {
      const h = positionLocal.y.sub(6.0).max(0.0).mul(0.05);
      const sway = sin(positionWorld.x.mul(0.025).add(positionWorld.z.mul(0.02)).add(uTime.mul(1.2))).mul(0.45).mul(h);
      return positionLocal.add(vec3(sway, float(0.0), sway.mul(0.5)));
    });
    mat.positionNode = swayPos();
    mat.colorNode = color(hex);
    return mat;
  };

  const canopyFoliageMat = createWindFoliageMat(0x3e7434);
  const coniferFoliageMat = createWindFoliageMat(0x2a5a32);

  const umbrella = buildUmbrellaCanopyGeometries();
  const conifer = buildAlpineConiferGeometries();

  // Support optional drop-in .glb tree manifest overrides while keeping GPU instanced draw calls minimal
  const extractFirstMeshGeometry = (root: THREE.Object3D): THREE.BufferGeometry | null => {
    let found: THREE.BufferGeometry | null = null;
    root.traverse((obj) => {
      if (!found && (obj as THREE.Mesh).isMesh) {
        found = (obj as THREE.Mesh).geometry;
      }
    });
    return found;
  };
  const [customCanopy, customPine] = await Promise.all([
    registry.loadHeroModel('tree_canopy', () => new THREE.Group()),
    registry.loadHeroModel('tree_pine', () => new THREE.Group()),
  ]);
  const canopyFoliageGeom = extractFirstMeshGeometry(customCanopy) ?? umbrella.foliage;
  const coniferFoliageGeom = extractFirstMeshGeometry(customPine) ?? conifer.foliage;
  umbrella.foliage = canopyFoliageGeom;
  conifer.foliage = coniferFoliageGeom;

  const umbrellaTransforms: THREE.Matrix4[] = [];
  const coniferTransforms: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();

  const tryPlaceTree = (
    wx: number,
    wz: number,
    species: 'umbrella' | 'conifer',
    scaleMin: number,
    scaleMax: number,
    seed: number
  ) => {
    if (isTooCloseToAnyVista(wx, wz, 54)) return;
    const wy = getTerrainHeight(wx, wz);
    if (wy < 3 || wy > 235) return;
    const waterY = getWaterSurfaceHeight(wx, wz);
    if (waterY !== null && wy <= waterY + 2.5) return;
    const normal = getTerrainNormal(wx, wz);
    if (normal[1] < 0.62) return;

    const sc = scaleMin + seededRand(seed) * (scaleMax - scaleMin);
    dummy.position.set(wx, wy - 1.2, wz);
    dummy.rotation.set(0, seededRand(seed + 13) * Math.PI * 2, 0);
    dummy.scale.set(sc, sc * (0.9 + seededRand(seed + 29) * 0.25), sc);
    dummy.updateMatrix();

    if (species === 'umbrella') {
      umbrellaTransforms.push(dummy.matrix.clone());
    } else {
      coniferTransforms.push(dummy.matrix.clone());
    }
  };

  // #5 Canopy Oculus lush umbrella canopy forest (matching Image #5 foreground & cavern rim)
  for (let i = 0; i < 240; i++) {
    const a = seededRand(i * 5 + 1) * Math.PI * 2;
    const r = 95 + seededRand(i * 5 + 2) * 320;
    tryPlaceTree(1450 + Math.cos(a) * r, 580 + Math.sin(a) * r, 'umbrella', 1.15, 1.9, i + 100);
  }

  // #10 Ribbed River Valley iconic foreground spreading meadow trees & valley groves (matching Image #10)
  const heroRibbedTrees: [number, number, number][] = [
    [42, -165, 1.55],
    [138, -155, 1.65],
    [-40, -210, 1.4],
    [115, -310, 1.35],
    [-110, -390, 1.45],
  ];
  for (let i = 0; i < heroRibbedTrees.length; i++) {
    const [tx, tz, sc] = heroRibbedTrees[i];
    const wy = getTerrainHeight(tx, tz);
    dummy.position.set(tx, wy - 1.0, tz);
    dummy.rotation.set(0, i * 1.3, 0);
    dummy.scale.setScalar(sc);
    dummy.updateMatrix();
    umbrellaTransforms.push(dummy.matrix.clone());
  }
  for (let i = 0; i < 160; i++) {
    const wx = (seededRand(i * 7 + 1) - 0.5) * 650;
    const wz = -100 - seededRand(i * 7 + 2) * 850;
    tryPlaceTree(wx, wz, i % 3 === 0 ? 'umbrella' : 'conifer', 0.9, 1.5, i + 500);
  }

  // #3 Skywell Falls, #4 Titan Wall, #7 Crown Spire, #9 Cloud Sea Bay cliff terraces, #1 Genesis flanks: dense alpine conifers
  const coniferGroves: { cx: number; cz: number; rMin: number; rMax: number; count: number }[] = [
    { cx: 0, cz: 420, rMin: 185, rMax: 470, count: 260 },       // #3 Skywell rim
    { cx: -1650, cz: 1150, rMin: 90, rMax: 480, count: 220 },   // #4 Titan Wall slopes
    { cx: 1850, cz: -1380, rMin: 165, rMax: 520, count: 260 },  // #7 Crown Spire foothills
    { cx: -2060, cz: -420, rMin: 40, rMax: 320, count: 180 },   // #9 Cliff terrace & bay hills
    { cx: 0, cz: 1950, rMin: 240, rMax: 680, count: 280 },      // #1 Genesis valley flanks
    { cx: -1750, cz: -1450, rMin: 120, rMax: 440, count: 140 }, // #2 Cloudgate valley
    { cx: 1750, cz: -250, rMin: 120, rMax: 440, count: 140 },   // #11 Window Monolith pass
  ];

  let seedCounter = 2000;
  for (const grove of coniferGroves) {
    for (let i = 0; i < grove.count; i++) {
      seedCounter += 3;
      const a = seededRand(seedCounter) * Math.PI * 2;
      const r = grove.rMin + seededRand(seedCounter + 1) * (grove.rMax - grove.rMin);
      tryPlaceTree(
        grove.cx + Math.cos(a) * r,
        grove.cz + Math.sin(a) * r,
        'conifer',
        0.95,
        1.75,
        seedCounter + 2
      );
    }
  }

  const addInstancedSpecies = (
    name: string,
    trunkGeom: THREE.BufferGeometry,
    foliageGeom: THREE.BufferGeometry,
    foliageMat: THREE.Material,
    matrices: THREE.Matrix4[]
  ) => {
    if (matrices.length === 0) return;
    const trunks = new THREE.InstancedMesh(trunkGeom, barkMat, matrices.length);
    const foliage = new THREE.InstancedMesh(foliageGeom, foliageMat, matrices.length);
    for (let i = 0; i < matrices.length; i++) {
      trunks.setMatrixAt(i, matrices[i]);
      foliage.setMatrixAt(i, matrices[i]);
    }
    trunks.instanceMatrix.needsUpdate = true;
    foliage.instanceMatrix.needsUpdate = true;
    trunks.castShadow = false;
    foliage.castShadow = false; // Keeps shadow passes >5x faster while foliage receives megastructure shadows
    foliage.receiveShadow = true;
    trunks.name = `${name}_Trunks`;
    foliage.name = `${name}_Foliage`;
    group.add(trunks, foliage);
  };

  addInstancedSpecies('UmbrellaCanopy', umbrella.trunk, umbrella.foliage, canopyFoliageMat, umbrellaTransforms);
  addInstancedSpecies('AlpineConifer', conifer.trunk, conifer.foliage, coniferFoliageMat, coniferTransforms);

  const update = (time: number) => {
    uTime.value = time;
  };

  return { group, update };
}
