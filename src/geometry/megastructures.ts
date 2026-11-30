import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { AssetRegistry } from '../assets/registry';
import type { Vec3 } from '../types/world';
import { HORIZON_RING_SPEC } from '../world/landmarks';

export interface MegastructureSlot {
  readonly key: string;
  mesh: THREE.Mesh;
  readonly transforms: readonly THREE.Matrix4[];
  readonly castShadow: boolean;
  readonly receiveShadow: boolean;
  readonly frustumCulled: boolean;
}

export interface MegastructuresHandle {
  readonly group: THREE.Group;
  readonly ringCenters: Vec3[];
  readonly slots: MegastructureSlot[];
  readonly dispose: () => void;
}

const SHARED_MATERIALS = new WeakSet<THREE.Material>();

function disposeNonSharedMaterial(mat: THREE.Material | THREE.Material[]): void {
  const mats = Array.isArray(mat) ? mat : [mat];
  const disposedTex = new Set<THREE.Texture>();
  for (const m of mats) {
    if (SHARED_MATERIALS.has(m)) continue;
    const std = m as THREE.MeshStandardMaterial;
    for (const tex of [std.map, std.normalMap, std.roughnessMap, std.aoMap, std.metalnessMap, std.emissiveMap]) {
      if (tex && !disposedTex.has(tex)) {
        disposedTex.add(tex);
        tex.dispose();
      }
    }
    m.dispose();
  }
}

function organicNoise3(x: number, y: number, z: number): number {
  const a = Math.sin(x * 0.025 + z * 0.019) * Math.cos(y * 0.027 - x * 0.013);
  const b = Math.sin(x * 0.062 - y * 0.051 + z * 0.044) * 0.5;
  const c = Math.cos(x * 0.12 + y * 0.09 - z * 0.11) * 0.25;
  return (a + b + c) / 1.75;
}

function finalizeStratifiedShell(
  positions: number[],
  indices: number[],
  aoBase = 0.9,
  wetness = 0.0,
  displaceAmp = 0.0,
  strataStep = 14.0,
  clampFn?: (x: number, y: number, z: number) => [number, number, number]
): THREE.BufferGeometry {
  const raw = new THREE.BufferGeometry();
  raw.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  raw.setIndex(indices);
  raw.computeVertexNormals();

  if (displaceAmp > 0) {
    const pos = raw.attributes.position;
    const norm = raw.attributes.normal;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const strata = Math.sin((y / Math.max(strataStep, 1)) * Math.PI * 2) * (displaceAmp * 0.35);
      const n = organicNoise3(x, y, z) * displaceAmp + strata;
      let nx = x + norm.getX(i) * n;
      let ny = y + norm.getY(i) * n * 0.65;
      let nz = z + norm.getZ(i) * n;
      if (clampFn) {
        [nx, ny, nz] = clampFn(nx, ny, nz);
      }
      pos.setXYZ(i, nx, ny, nz);
    }
  } else if (clampFn) {
    const pos = raw.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const [nx, ny, nz] = clampFn(pos.getX(i), pos.getY(i), pos.getZ(i));
      pos.setXYZ(i, nx, ny, nz);
    }
  }

  const geom = raw.toNonIndexed();
  raw.dispose();
  geom.computeVertexNormals();

  const pos = geom.attributes.position;
  const norm = geom.attributes.normal;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const ny = norm.getY(i);
    const ao = Math.min(Math.max(aoBase * (0.7 + ny * 0.3), 0.45), 1.0);
    colors[i * 3] = ao;
    colors[i * 3 + 1] = wetness;
    colors[i * 3 + 2] = 0;
  }
  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

/** Build a lofted tubular/stratified arch shell directly in BufferGeometry. */
function buildStratifiedArchShell(
  radius: number,
  tubeR: number,
  arcAngle: number,
  startAngle: number,
  segsU: number,
  segsV: number,
  closedU: boolean,
  minInnerRadiusXY: number,
  aoBase = 0.9,
  wetness = 0.0,
  displaceAmp = 10.0
): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  const cols = segsV;
  const rows = closedU ? segsU : segsU + 1;

  for (let iu = 0; iu < rows; iu++) {
    const u = (iu / segsU) * arcAngle + startAngle;
    const cu = Math.cos(u);
    const su = Math.sin(u);
    for (let iv = 0; iv < cols; iv++) {
      const v = (iv / cols) * Math.PI * 2;
      const cv = Math.cos(v);
      const sv = Math.sin(v);
      const flute = 1.0 + 0.12 * Math.cos(v * 5 + u * 3);
      const r = Math.max(minInnerRadiusXY + 2.0, radius + cv * tubeR * flute);
      positions.push(cu * r, su * r, sv * tubeR * 1.08);
    }
  }

  const uLimit = closedU ? segsU : segsU;
  for (let iu = 0; iu < uLimit; iu++) {
    const r0 = iu * cols;
    const r1 = ((iu + 1) % rows) * cols;
    for (let iv = 0; iv < cols; iv++) {
      const iv1 = (iv + 1) % cols;
      indices.push(r0 + iv, r1 + iv, r1 + iv1);
      indices.push(r0 + iv, r1 + iv1, r0 + iv1);
    }
  }

  return finalizeStratifiedShell(
    positions,
    indices,
    aoBase,
    wetness,
    displaceAmp,
    14.0,
    minInnerRadiusXY > 0
      ? (x, y, z) => {
          const r = Math.hypot(x, y);
          if (r < minInnerRadiusXY) {
            const s = minInnerRadiusXY / Math.max(r, 1e-4);
            return [x * s, y * s, z];
          }
          return [x, y, z];
        }
      : undefined
  );
}

/** Build a lofted radial cliff profile shell (Y-up in Three.js) without Cylinder/Cone primitives. */
function buildLoftedProfileShell(
  profile: readonly (readonly [number, number])[],
  segsArc: number,
  arcStart: number,
  arcSpan: number,
  closedArc: boolean,
  radiusMod: (angle: number, y: number) => number,
  aoBase = 0.88,
  wetness = 0.0,
  displaceAmp = 10.0,
  flipWinding = false
): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  const rows = closedArc ? segsArc : segsArc + 1;
  const cols = profile.length;

  for (let ia = 0; ia < rows; ia++) {
    const t = ia / segsArc;
    const ang = arcStart + t * arcSpan;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    for (let ip = 0; ip < cols; ip++) {
      const [pr, py] = profile[ip];
      const r = pr * radiusMod(ang, py);
      positions.push(ca * r, py, sa * r);
    }
  }

  for (let ia = 0; ia < segsArc; ia++) {
    const r0 = ia * cols;
    const r1 = ((ia + 1) % rows) * cols;
    for (let ip = 0; ip < cols - 1; ip++) {
      if (flipWinding) {
        indices.push(r0 + ip, r1 + ip + 1, r1 + ip);
        indices.push(r0 + ip, r0 + ip + 1, r1 + ip + 1);
      } else {
        indices.push(r0 + ip, r1 + ip, r1 + ip + 1);
        indices.push(r0 + ip, r1 + ip + 1, r0 + ip + 1);
      }
    }
  }

  return finalizeStratifiedShell(positions, indices, aoBase, wetness, displaceAmp);
}

/** Build an extruded stratified cliff block (zero BoxGeometry/Cylinder/Torus) for fallback walls/overhangs. */
function buildStratifiedBoxBlock(
  w: number,
  h: number,
  d: number,
  cx: number,
  cy: number,
  cz: number,
  aoBase = 0.88,
  wetness = 0.0,
  displaceAmp = 8.0
): THREE.BufferGeometry {
  const hw = w * 0.5;
  const hh = h * 0.5;
  const hd = d * 0.5;
  const verts = [
    [-hw, -hh, -hd],
    [hw, -hh, -hd],
    [hw, hh, -hd],
    [-hw, hh, -hd],
    [-hw, -hh, hd],
    [hw, -hh, hd],
    [hw, hh, hd],
    [-hw, hh, hd],
  ];
  const positions: number[] = [];
  for (const [vx, vy, vz] of verts) {
    positions.push(vx + cx, vy + cy, vz + cz);
  }
  const indices = [
    0, 2, 1, 0, 3, 2,
    4, 5, 6, 4, 6, 7,
    0, 1, 5, 0, 5, 4,
    2, 3, 7, 2, 7, 6,
    0, 4, 7, 0, 7, 3,
    1, 2, 6, 1, 6, 5,
  ];
  return finalizeStratifiedShell(positions, indices, aoBase, wetness, displaceAmp);
}

function makeTransformMatrix(
  pos: Vec3,
  rotX = 0,
  rotY = 0,
  rotZ = 0,
  scale: Vec3 = [1, 1, 1]
): THREE.Matrix4 {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rotX, rotY, rotZ, 'XYZ'));
  return new THREE.Matrix4().compose(
    new THREE.Vector3(pos[0], pos[1], pos[2]),
    q,
    new THREE.Vector3(scale[0], scale[1], scale[2])
  );
}

function buildSkywellFallback(): THREE.BufferGeometry {
  const parts = [
    buildLoftedProfileShell(
      [
        [205, 5],
        [196, 212],
        [226, 214],
        [228, 325],
        [274, 328],
        [286, 392],
        [375, 130],
        [405, -5],
      ],
      36,
      -Math.PI * 0.94,
      Math.PI * 0.88,
      false,
      (a) => 1.0 + 0.05 * Math.sin(a * 7),
      0.88,
      0.45,
      8.0,
      true
    ),
  ];
  const merged = mergeGeometries(parts, false)!;
  parts.forEach((g) => g.dispose());
  return merged;
}

function buildTitanWallFallback(): THREE.BufferGeometry {
  const parts = [
    buildStratifiedBoxBlock(240, 460, 180, -300, 210, -20, 0.88, 0, 14),
    buildStratifiedBoxBlock(240, 440, 180, 320, 200, -20, 0.88, 0, 14),
    buildStratifiedBoxBlock(720, 145, 190, 10, 495, -20, 0.9, 0, 14),
    buildStratifiedBoxBlock(160, 240, 150, -45, 140, -15, 0.86, 0, 10),
    buildStratifiedBoxBlock(150, 220, 150, 175, 135, -15, 0.86, 0, 10),
  ];
  const merged = mergeGeometries(parts, false)!;
  parts.forEach((g) => g.dispose());
  return merged;
}

function buildOculusFallback(): THREE.BufferGeometry {
  const parts = [
    buildLoftedProfileShell(
      [
        [195, 10],
        [152, 85],
        [118, 180],
        [88, 260],
        [148, 272],
        [225, 140],
        [235, 10],
      ],
      32,
      -Math.PI * 1.15,
      Math.PI * 1.3,
      false,
      (a) => 1.0 + 0.06 * Math.cos(a * 5),
      0.9,
      0.28,
      8.0,
      true
    ),
  ];
  const merged = mergeGeometries(parts, false)!;
  parts.forEach((g) => g.dispose());
  return merged;
}

function buildWindowMonolithFallback(): THREE.BufferGeometry {
  const parts = [
    buildStratifiedBoxBlock(115, 290, 135, -135, 110, 0, 0.88, 0, 11),
    buildStratifiedBoxBlock(110, 275, 135, 135, 105, 0, 0.88, 0, 11),
    buildStratifiedBoxBlock(310, 135, 145, -5, 365, 0, 0.93, 0, 13),
  ];
  const merged = mergeGeometries(parts, false)!;
  parts.forEach((g) => g.dispose());
  return merged;
}

function buildBayOverhangFallback(): THREE.BufferGeometry {
  const parts = [
    buildStratifiedBoxBlock(340, 66, 115, 0, 152, -25, 0.86, 0.25, 9),
    buildStratifiedBoxBlock(240, 180, 125, -40, 72, -70, 0.82, 0.35, 11),
  ];
  const merged = mergeGeometries(parts, false)!;
  parts.forEach((g) => g.dispose());
  return merged;
}

export function createAllMegastructures(
  terrainMaterial: THREE.Material,
  limestoneMaterial: THREE.Material,
  horizonMaterial: THREE.Material
): MegastructuresHandle {
  SHARED_MATERIALS.add(terrainMaterial);
  SHARED_MATERIALS.add(limestoneMaterial);
  SHARED_MATERIALS.add(horizonMaterial);

  const group = new THREE.Group();
  group.name = 'AuroraMegastructures';

  const ringCenters: Vec3[] = [];
  const ringATransforms: THREE.Matrix4[] = [];
  const ringBTransforms: THREE.Matrix4[] = [];

  for (let i = 0; i < 7; i++) {
    const z = 2100 - i * 125;
    const radius = 325 - i * 15;
    const centerY = 195 + i * 7;
    ringCenters.push([0, centerY, z]);

    const tiltX = (i % 2 === 0 ? 1 : -1) * 0.04;
    const tiltY = Math.sin(i * 0.8) * 0.05;
    const scale = radius / 300;
    const xf = makeTransformMatrix([0, centerY, z], tiltX, tiltY, 0, [scale, scale, scale]);
    if (i % 2 === 0) {
      ringATransforms.push(xf);
    } else {
      ringBTransforms.push(xf);
    }
  }

  const spireTransforms: THREE.Matrix4[] = [];
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2;
    spireTransforms.push(
      makeTransformMatrix([1850 + Math.cos(a) * 115, 0, -1640 + Math.sin(a) * 115], 0, -a, 0, [1.12, 1.28, 1.12])
    );
  }

  const valleyRibTransforms: THREE.Matrix4[] = [];
  for (let i = 0; i < 6; i++) {
    const z = -235 - i * 112;
    const spanR = 195 + (i % 2) * 28;
    const ribY = 44 + i * 6;
    const yaw = i % 2 === 0 ? 0.26 : -0.22;
    const roll = i % 2 === 0 ? 0.025 : -0.025;
    const s = spanR / 200;
    valleyRibTransforms.push(
      makeTransformMatrix([0, ribY, z], 0.12, yaw, roll, [s, s, s])
    );
  }

  const slots: MegastructureSlot[] = [];

  const registerSlot = (
    key: string,
    name: string,
    geom: THREE.BufferGeometry,
    mat: THREE.Material,
    transforms: THREE.Matrix4[],
    opts: { castShadow?: boolean; receiveShadow?: boolean; frustumCulled?: boolean } = {}
  ) => {
    const castShadow = opts.castShadow ?? true;
    const receiveShadow = opts.receiveShadow ?? true;
    const frustumCulled = opts.frustumCulled ?? true;

    let mesh: THREE.Mesh;
    if (transforms.length > 1) {
      const inst = new THREE.InstancedMesh(geom, mat, transforms.length);
      for (let i = 0; i < transforms.length; i++) {
        inst.setMatrixAt(i, transforms[i]);
      }
      inst.instanceMatrix.needsUpdate = true;
      inst.computeBoundingSphere();
      mesh = inst;
    } else {
      mesh = new THREE.Mesh(geom, mat);
      const pos = new THREE.Vector3();
      const quat = new THREE.Quaternion();
      const scl = new THREE.Vector3();
      transforms[0].decompose(pos, quat, scl);
      mesh.position.copy(pos);
      mesh.quaternion.copy(quat);
      mesh.scale.copy(scl);
    }

    mesh.name = name;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    mesh.frustumCulled = frustumCulled;
    group.add(mesh);

    slots.push({
      key,
      mesh,
      transforms,
      castShadow,
      receiveShadow,
      frustumCulled,
    });
  };

  // #1 Genesis Rings (R_ref = 300m, clamped >= 268m inner aperture -> >= 209.9m at i=6)
  registerSlot(
    'genesis_ring_a',
    'Landmark01_GenesisRingA',
    buildStratifiedArchShell(300, 44, Math.PI * 2, 0, 48, 14, true, 268, 0.9, 0, 10),
    terrainMaterial,
    ringATransforms
  );
  registerSlot(
    'genesis_ring_b',
    'Landmark01_GenesisRingB',
    buildStratifiedArchShell(300, 43, Math.PI * 2, 0, 48, 14, true, 268, 0.9, 0, 11),
    terrainMaterial,
    ringBTransforms
  );

  // #2 Cloudgate Amphitheater
  registerSlot(
    'cloudgate_amphitheater',
    'Landmark02_CloudgateAmphitheater',
    buildLoftedProfileShell(
      [
        [136, -60],
        [134, 48],
        [152, 102],
        [195, 100],
        [248, -60],
      ],
      28,
      Math.PI * 1.08,
      Math.PI * 0.84,
      false,
      (a) => 1.0 + 0.08 * Math.cos(a * 4),
      0.88,
      0,
      9
    ),
    limestoneMaterial,
    [makeTransformMatrix([-1750, 180.5, -1550], 0, -0.35, 0)]
  );

  // #3 Skywell Falls Terraced Bowl
  registerSlot(
    'skywell_tiers',
    'Landmark03_SkywellTiers',
    buildSkywellFallback(),
    terrainMaterial,
    [makeTransformMatrix([0, 0, 420])]
  );

  // #4 Perforated Titan Wall
  registerSlot(
    'titan_wall',
    'Landmark04_TitanWall',
    buildTitanWallFallback(),
    terrainMaterial,
    [makeTransformMatrix([-1650, 45, 1150], 0, 0.68, 0)]
  );

  // #5 Canopy Oculus Cavern
  registerSlot(
    'oculus_cavern',
    'Landmark05_OculusCavern',
    buildOculusFallback(),
    limestoneMaterial,
    [makeTransformMatrix([1450, 0, 580])]
  );

  // #6 Horizon Ring (14 km planetary arch)
  registerSlot(
    'horizon_ring',
    'Landmark06_HorizonRing',
    buildStratifiedArchShell(
      HORIZON_RING_SPEC.majorRadius,
      HORIZON_RING_SPEC.tubeRadius,
      Math.PI * 1.15,
      0,
      96,
      18,
      false,
      0,
      0.95,
      0,
      26
    ),
    horizonMaterial,
    [makeTransformMatrix([...HORIZON_RING_SPEC.center], -0.14, 0.24, -0.18)],
    { castShadow: false, receiveShadow: true, frustumCulled: false }
  );

  // #6 Foreground Basalt Mesa
  registerSlot(
    'basalt_mesa',
    'Landmark06_BasaltMesa',
    buildLoftedProfileShell(
      [
        [235, 5],
        [190, 95],
        [145, 180],
        [118, 255],
        [0, 260],
      ],
      28,
      0,
      Math.PI * 2,
      true,
      (a) => 1.0 + 0.1 * Math.cos(a * 6),
      0.72,
      0,
      10
    ),
    terrainMaterial,
    [makeTransformMatrix([HORIZON_RING_SPEC.mesaCenter[0], 0, HORIZON_RING_SPEC.mesaCenter[2]])]
  );

  // #7 Crown Spire Buttresses (5x instanced)
  registerSlot(
    'spire_ridge',
    'Landmark07_CrownSpire',
    buildLoftedProfileShell(
      [
        [135, 20],
        [98, 170],
        [52, 315],
        [0, 410],
      ],
      18,
      0,
      Math.PI * 2,
      true,
      (a) => 1.0 + 0.28 * Math.abs(Math.cos(a * 2.5)),
      0.88,
      0,
      11
    ),
    terrainMaterial,
    spireTransforms
  );

  // #8 Aurora Citadel Plateau Rim
  registerSlot(
    'plateau_rim',
    'Landmark08_PlateauRim',
    buildLoftedProfileShell(
      [
        [342, 30],
        [338, 152],
        [375, 154],
        [432, 32],
      ],
      40,
      0,
      Math.PI * 2,
      true,
      () => 1.0,
      0.86,
      0.25,
      9
    ),
    limestoneMaterial,
    [makeTransformMatrix([0, 0, -1600])]
  );

  // #9 Cloud Sea Bay Overhang
  registerSlot(
    'bay_overhang',
    'Landmark09_BayOverhang',
    buildBayOverhangFallback(),
    limestoneMaterial,
    [makeTransformMatrix([-2060, 0, -420])]
  );

  // #10 Ribbed River Valley Arches (6x instanced)
  registerSlot(
    'valley_rib',
    'Landmark10_ValleyRibs',
    buildStratifiedArchShell(200, 28, Math.PI * 1.12, -0.06, 32, 12, false, 172, 0.89, 0, 8),
    terrainMaterial,
    valleyRibTransforms
  );

  // #11 Window Monolith
  registerSlot(
    'window_monolith',
    'Landmark11_WindowMonolith',
    buildWindowMonolithFallback(),
    limestoneMaterial,
    [makeTransformMatrix([1800, 75, -250], 0, -0.72, 0)]
  );

  const dispose = () => {
    for (const slot of slots) {
      const m = slot.mesh;
      if (m instanceof THREE.InstancedMesh) {
        m.dispose();
      }
      m.geometry.dispose();
      disposeNonSharedMaterial(m.material);
    }
  };

  return { group, ringCenters, slots, dispose };
}

function extractFirstCliffMesh(
  root: THREE.Object3D
): { geometry: THREE.BufferGeometry; material: THREE.Material } | null {
  let found: THREE.Mesh | null = null;
  root.traverse((obj) => {
    if (!found && (obj as THREE.Mesh).isMesh) {
      found = obj as THREE.Mesh;
    }
  });
  if (!found) return null;
  const mesh = found as THREE.Mesh;
  const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  return { geometry: mesh.geometry, material: mat };
}

function ensureVertexAoColor(geom: THREE.BufferGeometry): void {
  if (!geom.attributes.normal) {
    geom.computeVertexNormals();
  }
  if (geom.attributes.color) return;
  const pos = geom.attributes.position;
  const norm = geom.attributes.normal;
  if (!pos || !norm) return;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const ny = norm.getY(i);
    const ao = Math.min(Math.max(0.66 + ny * 0.30, 0.48), 1.0);
    colors[i * 3] = ao;
    colors[i * 3 + 1] = 0;
    colors[i * 3 + 2] = 0;
  }
  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

export async function upgradeMegastructuresWithRegistry(
  megastructures: MegastructuresHandle,
  registry: AssetRegistry
): Promise<void> {
  const loaded = await Promise.all(
    megastructures.slots.map(async (slot) => ({
      slot,
      root: await registry.loadCliffModel(slot.key),
    }))
  );

  for (const { slot, root } of loaded) {
    if (!root) continue;
    const extracted = extractFirstCliffMesh(root);
    if (!extracted) continue;

    // Keep sculpted GLB geometry + ensure valid AO vertex attribute while preserving crisp world-space biplanar PBR shader
    ensureVertexAoColor(extracted.geometry);
    const worldMaterial = slot.mesh.material;
    disposeNonSharedMaterial(extracted.material);

    let nextMesh: THREE.Mesh;
    if (slot.transforms.length > 1) {
      const inst = new THREE.InstancedMesh(
        extracted.geometry,
        worldMaterial,
        slot.transforms.length
      );
      for (let i = 0; i < slot.transforms.length; i++) {
        inst.setMatrixAt(i, slot.transforms[i]);
      }
      inst.instanceMatrix.needsUpdate = true;
      inst.computeBoundingSphere();
      nextMesh = inst;
    } else {
      nextMesh = new THREE.Mesh(extracted.geometry, worldMaterial);
      const pos = new THREE.Vector3();
      const quat = new THREE.Quaternion();
      const scl = new THREE.Vector3();
      slot.transforms[0].decompose(pos, quat, scl);
      nextMesh.position.copy(pos);
      nextMesh.quaternion.copy(quat);
      nextMesh.scale.copy(scl);
    }

    nextMesh.name = slot.mesh.name;
    nextMesh.castShadow = slot.castShadow;
    nextMesh.receiveShadow = slot.receiveShadow;
    nextMesh.frustumCulled = slot.frustumCulled;

    const oldMesh = slot.mesh;
    megastructures.group.add(nextMesh);
    megastructures.group.remove(oldMesh);
    if (oldMesh instanceof THREE.InstancedMesh) {
      oldMesh.dispose();
    }
    oldMesh.geometry.dispose();
    disposeNonSharedMaterial(oldMesh.material);
    slot.mesh = nextMesh;
  }
}
