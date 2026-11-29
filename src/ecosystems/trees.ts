import * as THREE from 'three/webgpu';
import {
  Fn,
  float,
  positionLocal,
  positionWorld,
  sin,
  uniform,
  vec3,
} from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { AssetRegistry } from '../assets/registry';
import type { MegastructuresHandle } from '../geometry/megastructures';
import type { Vec3 } from '../types/world';
import { STRUCTURE_BLOCKERS } from '../world/collision';
import { getWaterSurfaceHeight, queryRiverChannel } from '../world/hydrology';
import { LANDMARKS } from '../world/landmarks';
import { getTerrainHeight, getTerrainNormal } from '../world/terrain';

type SpeciesKey = 'tree_canopy' | 'tree_pine' | 'tree_cliff_canopy' | 'tree_shrub';

interface ExtractedTreePart {
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardNodeMaterial;
  isFoliage: boolean;
}

interface TreePrototype {
  key: SpeciesKey;
  parts: ExtractedTreePart[];
}

export interface ForestSystem {
  readonly group: THREE.Group;
  readonly update: (time: number, cameraPos?: THREE.Vector3) => void;
  readonly populateCliffCanopy: (megastructures: MegastructuresHandle) => void;
  readonly dispose: () => void;
}

export interface ForestSystemOptions {
  readonly megastructures?: MegastructuresHandle;
}

function seededRand(seed: number): number {
  const s = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

export function isTooCloseToAnyVista(x: number, z: number, minDist = 52): boolean {
  // Keep central Genesis Palace (#1) & Skywell Falls (#3) foreground meadow corridors unobstructed
  if (z > 2180 && z < 2720 && Math.abs(x) < 185) return true;
  if (z > 420 && z < 920 && Math.abs(x) < 185) return true;
  for (let i = 0; i < LANDMARKS.length; i++) {
    const l = LANDMARKS[i];
    if (Math.hypot(x - l.vistaPos[0], z - l.vistaPos[2]) < minDist) {
      return true;
    }
  }
  return false;
}

function isInStructureBlocker(wx: number, wy: number, wz: number, padding = 12): boolean {
  for (let i = 0; i < STRUCTURE_BLOCKERS.length; i++) {
    const b = STRUCTURE_BLOCKERS[i];
    if (wy < b.minY - 8 || wy > b.maxY + 18) continue;
    if (Math.hypot(wx - b.x, wz - b.z) < b.radius + padding) {
      return true;
    }
  }
  return false;
}

function isInGenesisStarshipCorridor(
  wx: number,
  wy: number,
  wz: number,
  ringCenters: readonly Vec3[]
): boolean {
  // #1 Genesis Ring starship flight corridor: |x| < 155, y in [70, 370], z in [1250, 2600]
  if (wz > 1250 && wz < 2600 && Math.abs(wx) < 155 && wy > 70 && wy < 370) {
    return true;
  }
  // Radial inner aperture >= 198m centered on each Genesis Ring
  for (let i = 0; i < ringCenters.length; i++) {
    const rc = ringCenters[i];
    if (Math.abs(wz - rc[2]) < 135 && Math.hypot(wx - rc[0], wy - rc[1]) < 198) {
      return true;
    }
  }
  return false;
}

function isExcludedForCliffSlot(
  slotKey: string,
  wx: number,
  wy: number,
  wz: number,
  ringCenters: readonly Vec3[]
): boolean {
  if (isTooCloseToAnyVista(wx, wz, 54)) return true;
  if (isInStructureBlocker(wx, wy, wz, 12)) return true;

  if (slotKey === 'genesis_ring_a' || slotKey === 'genesis_ring_b') {
    if (wy < 22 || wy > 390) return true;
    if (isInGenesisStarshipCorridor(wx, wy, wz, ringCenters)) return true;
  } else if (slotKey === 'oculus_cavern') {
    if (wy < 48 || wy > 285) return true;
    // Exclude #5 Canopy Oculus waterfall plunge column [1455, 564]
    if (Math.hypot(wx - 1455, wz - 564) < 38) return true;
  } else if (slotKey === 'bay_overhang') {
    if (wy < 130 || wy > 192) return true;
    // Exclude #9 bay_terrace_city upper & lower architectural footprints (with +10m padding around [-2214.5..-1884, -4..229.2, -444.95..-311])
    if (wx > -2230 && wx < -1890 && wy > 165 && wz > -462 && wz < -372) return true;
    if (wx > -1996 && wx < -1868 && wy < 74 && wz > -372 && wz < -296) return true;
    // Exclude #9 waterfalls
    if (Math.hypot(wx + 2060, wz + 330) < 30 || Math.hypot(wx + 2140, wz + 340) < 28) return true;
  } else if (slotKey === 'valley_rib') {
    if (wy < 42 || wy > 270) return true;
    if (Math.hypot(wx + 45, wz + 535) < 48) return true;
    const river = queryRiverChannel(wx, wz);
    if (river.distance < river.halfWidth + 14) return true;
  }

  return false;
}

function createProceduralBranchTexture(kind: 'oak' | 'pine'): THREE.DataTexture {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / (size - 1);
    for (let x = 0; x < size; x++) {
      const u = x / (size - 1);
      const dx = (u - 0.5) * 2.0;
      const dy = (v - 0.48) * 2.0;
      let alpha = 0;

      // Central woody twiglet stem
      if (Math.abs(dx) < 0.055 && v > 0.04 && v < 0.88) {
        alpha = 255;
      }

      if (kind === 'pine') {
        // Radiating conifer needle sprig tufts
        const branchRows = 7;
        for (let r = 0; r < branchRows; r++) {
          const cy = 0.14 + (r / (branchRows - 1)) * 0.72;
          const span = (1.0 - r / (branchRows + 1)) * 0.44 + 0.12;
          for (const side of [-1, 1]) {
            const lx = 0.5 + side * (u - 0.5 > 0 ? 1 : -1) * Math.abs(u - 0.5);
            const px = 0.5 + side * span * 0.55;
            const py = cy + span * 0.28;
            const d = Math.hypot((u - px) / (span * 0.55), (v - py) / 0.09);
            if (d < 1.0 && (u - 0.5) * side >= -0.02) {
              const needleNoise = Math.sin((u * 42 + v * 31 + r) * 3.1);
              if (needleNoise > -0.35 || Math.abs(lx - 0.5) < span * 0.35) {
                alpha = 255;
              }
            }
          }
        }
      } else {
        // Clustered ovate broadleaf leaflets
        const leaflets: [number, number, number, number][] = [
          [0.5, 0.76, 0.24, 0.19],
          [0.29, 0.62, 0.21, 0.16],
          [0.71, 0.61, 0.21, 0.16],
          [0.25, 0.38, 0.22, 0.17],
          [0.75, 0.37, 0.22, 0.17],
          [0.44, 0.46, 0.20, 0.18],
          [0.57, 0.26, 0.18, 0.15],
        ];
        for (let i = 0; i < leaflets.length; i++) {
          const [cx, cy, rx, ry] = leaflets[i];
          const d = ((u - cx) / rx) ** 2 + ((v - cy) / ry) ** 2;
          const edge = 0.85 + 0.15 * Math.sin(u * 26 + v * 22 + i);
          if (d < edge) {
            alpha = 255;
            break;
          }
        }
      }

      const idx = (y * size + x) * 4;
      const shade = 0.78 + 0.22 * (1.0 - Math.min(1.0, Math.hypot(dx, dy))) + 0.08 * Math.sin(u * 19 + v * 17);
      if (kind === 'pine') {
        data[idx] = Math.min(255, Math.round(36 * shade));
        data[idx + 1] = Math.min(255, Math.round(64 * shade));
        data[idx + 2] = Math.min(255, Math.round(28 * shade));
      } else {
        data[idx] = Math.min(255, Math.round(58 * shade));
        data[idx + 1] = Math.min(255, Math.round(86 * shade));
        data[idx + 2] = Math.min(255, Math.round(34 * shade));
      }
      data[idx + 3] = alpha;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

type TimeUniform = ReturnType<typeof createTimeUniform>;
function createTimeUniform() {
  return uniform(0);
}

function attachWindSway(
  mat: THREE.MeshStandardNodeMaterial,
  uTime: TimeUniform,
  baseAnchorY: number,
  heightSpan: number,
  isFoliage: boolean
): void {
  const span = Math.max(heightSpan, 2.0);
  const amp = isFoliage ? 0.42 : 0.16;
  const flutterAmp = isFoliage ? 0.075 : 0.0;

  const swayPos = Fn(() => {
    const hNorm = positionLocal.y.sub(float(baseAnchorY)).div(float(span)).clamp(0.0, 1.0);
    const hPow = hNorm.mul(hNorm);
    const phase = positionWorld.x.mul(0.025).add(positionWorld.z.mul(0.02)).add(uTime.mul(1.25));
    const gust = sin(phase).mul(float(amp)).mul(hPow);
    const flutter =
      flutterAmp > 0
        ? sin(positionWorld.x.mul(0.28).add(positionLocal.y.mul(0.6)).add(uTime.mul(2.9)))
            .mul(float(flutterAmp))
            .mul(hNorm)
        : float(0.0);
    return positionLocal.add(vec3(gust.add(flutter), float(0.0), gust.mul(0.55)));
  });

  mat.positionNode = swayPos();
}

function makeCurvedBranchCardGeometry(
  w: number,
  h: number,
  pos: THREE.Vector3,
  euler: THREE.Euler
): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(w, h, 2, 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const nx = x / Math.max(w * 0.5, 1e-4);
    const ny = y / Math.max(h * 0.5, 1e-4);
    const cup = (nx * nx * 0.08 - ny * ny * 0.12) * Math.max(w, h);
    p.setZ(i, cup);
  }
  g.computeVertexNormals();
  const xf = new THREE.Matrix4().compose(pos, new THREE.Quaternion().setFromEuler(euler), new THREE.Vector3(1, 1, 1));
  g.applyMatrix4(xf);
  return g;
}

function ensureGeometryCompatible(geom: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = geom.index ? geom.toNonIndexed() : geom.clone();
  if (!g.attributes.normal) g.computeVertexNormals();
  if (!g.attributes.uv) {
    const count = g.attributes.position.count;
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(count * 2), 2));
  }
  return g;
}

function buildBotanicalFallbackPrototype(
  key: SpeciesKey,
  uTime: TimeUniform,
  fallbackTexCache: { oak?: THREE.DataTexture; pine?: THREE.DataTexture }
): TreePrototype {
  const isPine = key === 'tree_pine';
  if (!fallbackTexCache.oak) fallbackTexCache.oak = createProceduralBranchTexture('oak');
  if (!fallbackTexCache.pine) fallbackTexCache.pine = createProceduralBranchTexture('pine');
  const branchTex = isPine ? fallbackTexCache.pine : fallbackTexCache.oak;

  const barkParts: THREE.BufferGeometry[] = [];
  const cardParts: THREE.BufferGeometry[] = [];

  if (key === 'tree_canopy') {
    const trunk = new THREE.CylinderGeometry(0.42, 0.85, 4.4, 7);
    trunk.translate(0, 1.85, 0);
    barkParts.push(ensureGeometryCompatible(trunk));
    trunk.dispose();

    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + 0.25;
      const bough = new THREE.CylinderGeometry(0.14, 0.28, 6.4, 6);
      bough.translate(0, 3.2, 0);
      bough.rotateZ(-0.74);
      bough.rotateY(a);
      bough.translate(0, 3.8, 0);
      barkParts.push(ensureGeometryCompatible(bough));
      bough.dispose();

      const tip = new THREE.Vector3(Math.cos(a) * 4.5, 8.6 + (i % 2) * 0.7, Math.sin(a) * 4.5);
      for (let c = 0; c < 6; c++) {
        const ca = a + (c - 2.5) * 0.65;
        const pos = tip.clone().add(new THREE.Vector3(Math.cos(ca) * 1.4, (c % 3) * 0.55 - 0.3, Math.sin(ca) * 1.4));
        const rot = new THREE.Euler(-Math.PI * 0.44 + (c % 2) * 0.25, ca, (c % 3 - 1) * 0.22);
        cardParts.push(makeCurvedBranchCardGeometry(4.2, 4.0, pos, rot));
      }
    }
    for (let c = 0; c < 4; c++) {
      const a = (c / 4) * Math.PI * 2;
      cardParts.push(
        makeCurvedBranchCardGeometry(
          4.4,
          4.2,
          new THREE.Vector3(Math.cos(a) * 1.2, 10.6 + (c % 2) * 0.4, Math.sin(a) * 1.2),
          new THREE.Euler(-Math.PI * 0.46, a, 0.15)
        )
      );
    }
  } else if (key === 'tree_pine') {
    const trunk = new THREE.CylinderGeometry(0.08, 0.55, 19.4, 7);
    trunk.translate(0, 9.2, 0);
    barkParts.push(ensureGeometryCompatible(trunk));
    trunk.dispose();

    const whorls = 9;
    for (let w = 0; w < whorls; w++) {
      const t = w / (whorls - 1);
      const wy = 2.6 + t * 15.6;
      const r = (1 - t * 0.82) * 3.8 + 0.6;
      const branches = w < 6 ? 5 : 4;
      for (let b = 0; b < branches; b++) {
        const a = (b / branches) * Math.PI * 2 + w * 0.7;
        if (w < 7 && b % 2 === 0) {
          const limb = new THREE.CylinderGeometry(0.04, 0.1, r * 0.85, 4);
          limb.translate(0, r * 0.42, 0);
          limb.rotateZ(-1.35);
          limb.rotateY(a);
          limb.translate(0, wy, 0);
          barkParts.push(ensureGeometryCompatible(limb));
          limb.dispose();
        }
        const pos = new THREE.Vector3(Math.cos(a) * r * 0.55, wy - r * 0.14, Math.sin(a) * r * 0.55);
        const rot = new THREE.Euler(-Math.PI * 0.36, a, (b % 2 === 0 ? 1 : -1) * 0.18);
        cardParts.push(makeCurvedBranchCardGeometry(r * 1.15, r * 1.25, pos, rot));
      }
    }
  } else if (key === 'tree_cliff_canopy') {
    const trunk = new THREE.CylinderGeometry(0.24, 0.55, 5.2, 6);
    trunk.translate(0, 2.0, 0);
    trunk.rotateX(0.75);
    trunk.translate(0, -0.4, -1.6);
    barkParts.push(ensureGeometryCompatible(trunk));
    trunk.dispose();

    for (let i = 0; i < 4; i++) {
      const a = (i - 1.5) * 0.65;
      const bough = new THREE.CylinderGeometry(0.09, 0.2, 4.2, 5);
      bough.translate(0, 2.1, 0);
      bough.rotateX(1.1);
      bough.rotateY(a);
      bough.translate(0, 1.4, 0.2);
      barkParts.push(ensureGeometryCompatible(bough));
      bough.dispose();

      for (let c = 0; c < 6; c++) {
        const pos = new THREE.Vector3(
          Math.sin(a) * 3.2 + (c % 3 - 1) * 1.8,
          3.4 + (c % 2) * 0.9,
          1.6 + Math.cos(a) * 2.6 + (c % 2) * 1.2
        );
        const rot = new THREE.Euler(-Math.PI * 0.45, a + c * 0.7, 0.12);
        cardParts.push(makeCurvedBranchCardGeometry(3.8, 3.6, pos, rot));
      }
    }
  } else {
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const r = 0.25 + (i % 3) * 0.28;
      const pos = new THREE.Vector3(Math.cos(a) * r, 0.55 + (i % 4) * 0.26, Math.sin(a) * r);
      const rot = new THREE.Euler(-Math.PI * 0.32 + (i % 3) * 0.2, a, (i % 2 - 0.5) * 0.5);
      cardParts.push(makeCurvedBranchCardGeometry(1.15, 1.15, pos, rot));
    }
  }

  const box = new THREE.Box3();
  const mergedCards = mergeGeometries(cardParts, false)!;
  cardParts.forEach((g) => g.dispose());
  mergedCards.computeBoundingBox();
  if (mergedCards.boundingBox) box.union(mergedCards.boundingBox);

  let mergedBark: THREE.BufferGeometry | null = null;
  if (barkParts.length > 0) {
    mergedBark = mergeGeometries(barkParts, false)!;
    barkParts.forEach((g) => g.dispose());
    mergedBark.computeBoundingBox();
    if (mergedBark.boundingBox) box.union(mergedBark.boundingBox);
  }

  const minY = Number.isFinite(box.min.y) ? box.min.y : 0;
  const maxY = Number.isFinite(box.max.y) ? box.max.y : 12;
  const heightSpan = Math.max(maxY - minY, 2.0);
  const baseAnchorY = minY + heightSpan * 0.14;

  const parts: ExtractedTreePart[] = [];
  if (mergedBark) {
    const barkMat = new THREE.MeshStandardNodeMaterial({
      color: isPine ? 0x3b2a1e : 0x2e2319,
      roughness: 0.9,
      metalness: 0.0,
    });
    attachWindSway(barkMat, uTime, baseAnchorY, heightSpan, false);
    parts.push({ geometry: mergedBark, material: barkMat, isFoliage: false });
  }

  const folMat = new THREE.MeshStandardNodeMaterial({
    map: branchTex,
    alphaTest: 0.45,
    side: THREE.DoubleSide,
    transparent: false,
    roughness: 0.78,
    metalness: 0.0,
  });
  attachWindSway(folMat, uTime, baseAnchorY, heightSpan, true);
  parts.push({ geometry: mergedCards, material: folMat, isFoliage: true });

  return { key, parts };
}

function classifyIsFoliage(srcMat: THREE.Material, meshName: string): boolean {
  const std = srcMat as THREE.MeshStandardMaterial;
  if ((std.alphaTest ?? 0) > 0 || std.transparent) return true;
  const label = `${srcMat.name ?? ''} ${meshName ?? ''}`;
  if (/bark|trunk|wood|stem|bough|root/i.test(label)) return false;
  return /foliage|leaf|leaves|needle|canopy|crown|card|shrub/i.test(label);
}

function getSectorKey(wx: number, wz: number): string {
  if (Math.abs(wx) < 850) {
    if (wz > 1950) return 'sec_genesis_near';
    if (wz >= 1150) return 'sec_genesis_rings';
    if (wz >= 100) return 'sec_skywell';
    if (wz >= -1050) return 'sec_valley_rib';
    return 'sec_citadel_north';
  }
  if (wx <= -850) {
    if (wz > 400) return 'sec_titan_sw';
    if (wz >= -950) return 'sec_bay_west';
    return 'sec_cloudgate_nw';
  }
  if (wz > 200) return 'sec_oculus_se';
  if (wz >= -950) return 'sec_monolith_east';
  return 'sec_crown_ne';
}

function toNodeMaterial(
  srcMat: THREE.Material,
  isFoliage: boolean,
  uTime: TimeUniform,
  baseAnchorY: number,
  heightSpan: number
): THREE.MeshStandardNodeMaterial {
  const nodeMat = new THREE.MeshStandardNodeMaterial();
  if ((srcMat as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
    THREE.MeshStandardMaterial.prototype.copy.call(nodeMat, srcMat as THREE.MeshStandardMaterial);
  }
  if (isFoliage) {
    nodeMat.transparent = false;
    nodeMat.depthWrite = true;
    nodeMat.alphaTest = Math.max(nodeMat.alphaTest || 0, 0.48);
    nodeMat.side = THREE.DoubleSide;
  }
  attachWindSway(nodeMat, uTime, baseAnchorY, heightSpan, isFoliage);
  return nodeMat;
}

function extractTreeParts(
  key: SpeciesKey,
  root: THREE.Object3D,
  uTime: TimeUniform
): TreePrototype | null {
  root.updateMatrixWorld(true);

  const rawEntries: { geometry: THREE.BufferGeometry; srcMat: THREE.Material; isFoliage: boolean }[] = [];
  const overallBox = new THREE.Box3();

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;

    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const groups = mesh.geometry.groups;

    if (groups && groups.length > 1 && mats.length > 1) {
      // Split multi-material groups cleanly so bark & alpha-cutout foliage render in separate InstancedMeshes
      const srcIdx = mesh.geometry.index;
      for (let gi = 0; gi < groups.length; gi++) {
        const grp = groups[gi];
        const srcMat = mats[grp.materialIndex ?? 0] ?? mats[0];
        if (!srcMat) continue;
        const partGeom = mesh.geometry.clone();
        partGeom.clearGroups();
        if (srcIdx) {
          const slice = srcIdx.array.slice(grp.start, grp.start + grp.count);
          partGeom.setIndex(new THREE.BufferAttribute(slice, 1));
        }
        partGeom.applyMatrix4(mesh.matrixWorld);
        partGeom.computeBoundingBox();
        if (partGeom.boundingBox) overallBox.union(partGeom.boundingBox);

        const isFoliage = classifyIsFoliage(srcMat, mesh.name);
        rawEntries.push({ geometry: ensureGeometryCompatible(partGeom), srcMat, isFoliage });
        partGeom.dispose();
      }
      return;
    }

    const srcMat = mats[0];
    if (!srcMat) return;
    const cloned = mesh.geometry.clone();
    cloned.applyMatrix4(mesh.matrixWorld);
    cloned.computeBoundingBox();
    if (cloned.boundingBox) overallBox.union(cloned.boundingBox);

    const isFoliage = classifyIsFoliage(srcMat, mesh.name);

    rawEntries.push({ geometry: ensureGeometryCompatible(cloned), srcMat, isFoliage });
    cloned.dispose();
  });

  if (rawEntries.length === 0) return null;

  const minY = Number.isFinite(overallBox.min.y) ? overallBox.min.y : 0;
  const maxY = Number.isFinite(overallBox.max.y) ? overallBox.max.y : 12;
  const heightSpan = Math.max(maxY - minY, 2.0);
  const baseAnchorY = minY + heightSpan * 0.14;

  const matCache = new Map<THREE.Material, THREE.MeshStandardNodeMaterial>();
  const parts: ExtractedTreePart[] = rawEntries.map((entry) => {
    let nodeMat = matCache.get(entry.srcMat);
    if (!nodeMat) {
      nodeMat = toNodeMaterial(entry.srcMat, entry.isFoliage, uTime, baseAnchorY, heightSpan);
      matCache.set(entry.srcMat, nodeMat);
    }
    return {
      geometry: entry.geometry,
      material: nodeMat,
      isFoliage: entry.isFoliage,
    };
  });

  return { key, parts };
}

export async function createForestSystem(
  registry: AssetRegistry,
  options?: ForestSystemOptions
): Promise<ForestSystem> {
  const group = new THREE.Group();
  group.name = 'AuroraForestEcosystem';

  const uTime = uniform(0);
  const fallbackTexCache: { oak?: THREE.DataTexture; pine?: THREE.DataTexture } = {};

  const speciesKeys: SpeciesKey[] = ['tree_canopy', 'tree_pine', 'tree_cliff_canopy', 'tree_shrub'];
  const loadedRoots = await Promise.all(
    speciesKeys.map((k) => registry.loadHeroModel(k, () => null as THREE.Object3D | null))
  );

  const prototypes = new Map<SpeciesKey, TreePrototype>();
  for (let i = 0; i < speciesKeys.length; i++) {
    const key = speciesKeys[i];
    const root = loadedRoots[i];
    const extracted = root ? extractTreeParts(key, root, uTime) : null;
    prototypes.set(key, extracted ?? buildBotanicalFallbackPrototype(key, uTime, fallbackTexCache));
  }

  const valleyTransforms: Record<SpeciesKey, THREE.Matrix4[]> = {
    tree_canopy: [],
    tree_pine: [],
    tree_cliff_canopy: [],
    tree_shrub: [],
  };
  const cliffTransforms: Record<SpeciesKey, THREE.Matrix4[]> = {
    tree_canopy: [],
    tree_pine: [],
    tree_cliff_canopy: [],
    tree_shrub: [],
  };

  const dummy = new THREE.Object3D();

  const tryPlaceTree = (
    wx: number,
    wz: number,
    species: SpeciesKey,
    scaleMin: number,
    scaleMax: number,
    seed: number
  ) => {
    if (isTooCloseToAnyVista(wx, wz, 54)) return;
    const wy = getTerrainHeight(wx, wz);
    if (wy < 3 || wy > 235) return;
    if (isInStructureBlocker(wx, wy, wz, 14)) return;
    const waterY = getWaterSurfaceHeight(wx, wz);
    if (waterY !== null && wy <= waterY + 2.5) return;
    const river = queryRiverChannel(wx, wz);
    if (river.distance < river.halfWidth + 6) return;
    const normal = getTerrainNormal(wx, wz);
    if (normal[1] < 0.62) return;

    const sc = scaleMin + seededRand(seed) * (scaleMax - scaleMin);
    dummy.position.set(wx, wy - 0.55, wz);
    dummy.rotation.set(0, seededRand(seed + 13) * Math.PI * 2, 0);
    dummy.scale.set(sc, sc * (0.92 + seededRand(seed + 29) * 0.2), sc);
    dummy.updateMatrix();
    valleyTransforms[species].push(dummy.matrix.clone());
  };

  // #5 Canopy Oculus lush umbrella oak forest (matching Image #5 foreground & cavern rim)
  for (let i = 0; i < 240; i++) {
    const a = seededRand(i * 5 + 1) * Math.PI * 2;
    const r = 95 + seededRand(i * 5 + 2) * 320;
    tryPlaceTree(1450 + Math.cos(a) * r, 580 + Math.sin(a) * r, 'tree_canopy', 1.0, 1.6, i + 100);
  }
  // Framing umbrella oaks around #5 glade flanks (respecting vista clear-zones & river)
  for (let i = 0; i < 10; i++) {
    const a = seededRand(i * 11 + 71) * Math.PI * 2;
    const r = 60 + seededRand(i * 11 + 72) * 50;
    tryPlaceTree(1450 + Math.cos(a) * r, 580 + Math.sin(a) * r, 'tree_canopy', 1.1, 1.55, i + 450);
  }

  // #10 Ribbed River Valley iconic foreground spreading valley oaks & groves (matching Image #10)
  const heroRibbedTrees: [number, number, number][] = [
    [42, -165, 1.35],
    [138, -155, 1.45],
    [-72, -215, 1.25],
    [115, -310, 1.2],
    [-110, -390, 1.3],
  ];
  for (let i = 0; i < heroRibbedTrees.length; i++) {
    const [tx, tz, sc] = heroRibbedTrees[i];
    if (getWaterSurfaceHeight(tx, tz) !== null) continue;
    const river = queryRiverChannel(tx, tz);
    if (river.distance < river.halfWidth + 8) continue;
    const wy = getTerrainHeight(tx, tz);
    dummy.position.set(tx, wy - 0.5, tz);
    dummy.rotation.set(0, i * 1.3, 0);
    dummy.scale.setScalar(sc);
    dummy.updateMatrix();
    valleyTransforms.tree_canopy.push(dummy.matrix.clone());
  }
  for (let i = 0; i < 160; i++) {
    const wx = (seededRand(i * 7 + 1) - 0.5) * 650;
    const wz = -100 - seededRand(i * 7 + 2) * 850;
    const sp: SpeciesKey = i % 3 === 0 ? 'tree_canopy' : 'tree_pine';
    tryPlaceTree(wx, wz, sp, 0.85, 1.38, i + 500);
  }

  // #3 Skywell Falls, #4 Titan Wall, #7 Crown Spire, #9 Cloud Sea Bay, #1 Genesis valley flanks: alpine conifers
  const coniferGroves: { cx: number; cz: number; rMin: number; rMax: number; count: number }[] = [
    { cx: 0, cz: 420, rMin: 185, rMax: 470, count: 260 },
    { cx: -1650, cz: 1150, rMin: 90, rMax: 480, count: 220 },
    { cx: 1850, cz: -1380, rMin: 165, rMax: 520, count: 260 },
    { cx: -2060, cz: -420, rMin: 40, rMax: 320, count: 180 },
    { cx: 0, cz: 1950, rMin: 240, rMax: 680, count: 210 },
    { cx: -1750, cz: -1450, rMin: 120, rMax: 440, count: 140 },
    { cx: 1750, cz: -250, rMin: 120, rMax: 440, count: 140 },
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
        'tree_pine',
        0.9,
        1.55,
        seedCounter + 2
      );
    }
  }

  // Meadow & talus border shrubs (#1 outer slopes, #5 glade, #7, #10 valley)
  const shrubZones: { cx: number; cz: number; rMin: number; rMax: number; count: number }[] = [
    { cx: 0, cz: 2380, rMin: 195, rMax: 420, count: 110 },
    { cx: 1450, cz: 620, rMin: 70, rMax: 280, count: 90 },
    { cx: 0, cz: -260, rMin: 45, rMax: 310, count: 90 },
    { cx: -1950, cz: -380, rMin: 70, rMax: 260, count: 70 },
  ];
  for (const sz of shrubZones) {
    for (let i = 0; i < sz.count; i++) {
      seedCounter += 5;
      const a = seededRand(seedCounter) * Math.PI * 2;
      const r = sz.rMin + seededRand(seedCounter + 1) * (sz.rMax - sz.rMin);
      tryPlaceTree(sz.cx + Math.cos(a) * r, sz.cz + Math.sin(a) * r, 'tree_shrub', 0.85, 1.45, seedCounter + 2);
    }
  }

  interface SectorEntry {
    id: string;
    group: THREE.Group;
    center: THREE.Vector3;
    radius: number;
    shrubMeshes: THREE.InstancedMesh[];
  }

  let activeInstancedMeshes: THREE.InstancedMesh[] = [];
  let activeSectors: SectorEntry[] = [];

  const rebuildInstancedMeshes = () => {
    for (const old of activeInstancedMeshes) {
      old.dispose();
    }
    for (const sec of activeSectors) {
      group.remove(sec.group);
    }
    activeInstancedMeshes = [];
    activeSectors = [];

    const sectorBuckets = new Map<string, Record<SpeciesKey, THREE.Matrix4[]>>();
    for (const key of speciesKeys) {
      const combined = [...valleyTransforms[key], ...cliffTransforms[key]];
      for (const m of combined) {
        const secId = getSectorKey(m.elements[12], m.elements[14]);
        let bucket = sectorBuckets.get(secId);
        if (!bucket) {
          bucket = {
            tree_canopy: [],
            tree_pine: [],
            tree_cliff_canopy: [],
            tree_shrub: [],
          };
          sectorBuckets.set(secId, bucket);
        }
        bucket[key].push(m);
      }
    }

    const tmpPos = new THREE.Vector3();
    for (const [sectorId, bucket] of sectorBuckets.entries()) {
      const sectorGroup = new THREE.Group();
      sectorGroup.name = sectorId;
      const shrubMeshes: THREE.InstancedMesh[] = [];
      const sectorBox = new THREE.Box3();

      for (const key of speciesKeys) {
        const proto = prototypes.get(key);
        const matrices = bucket[key];
        if (!proto || matrices.length === 0) continue;

        for (const m of matrices) {
          tmpPos.setFromMatrixPosition(m);
          sectorBox.expandByPoint(tmpPos);
        }

        let barkIdx = 0;
        let folIdx = 0;
        for (let pi = 0; pi < proto.parts.length; pi++) {
          const part = proto.parts[pi];
          const inst = new THREE.InstancedMesh(part.geometry, part.material, matrices.length);
          for (let i = 0; i < matrices.length; i++) {
            inst.setMatrixAt(i, matrices[i]);
          }
          inst.instanceMatrix.needsUpdate = true;
          inst.computeBoundingSphere();
          inst.frustumCulled = true;
          inst.castShadow = false;
          inst.receiveShadow = false;
          const roleIdx = part.isFoliage ? folIdx++ : barkIdx++;
          inst.name = `${sectorId}_${key}_${part.isFoliage ? 'Foliage' : 'Bark'}${roleIdx > 0 ? `_${roleIdx}` : ''}`;
          sectorGroup.add(inst);
          activeInstancedMeshes.push(inst);
          if (key === 'tree_shrub') {
            shrubMeshes.push(inst);
          }
        }
      }

      if (sectorGroup.children.length > 0) {
        const sphere = new THREE.Sphere();
        sectorBox.getBoundingSphere(sphere);
        const radius = Math.max(sphere.radius + 32, 48);
        group.add(sectorGroup);
        activeSectors.push({
          id: sectorId,
          group: sectorGroup,
          center: sphere.center,
          radius,
          shrubMeshes,
        });
      }
    }
  };

  const populateCliffCanopy = (megastructures: MegastructuresHandle) => {
    cliffTransforms.tree_canopy.length = 0;
    cliffTransforms.tree_pine.length = 0;
    cliffTransforms.tree_cliff_canopy.length = 0;
    cliffTransforms.tree_shrub.length = 0;

    const targetConfigs: Record<string, { minNy: number; maxCount: number; pineChance: number; scaleMin: number; scaleMax: number }> = {
      genesis_ring_a: { minNy: 0.18, maxCount: 170, pineChance: 0.25, scaleMin: 2.0, scaleMax: 3.3 },
      genesis_ring_b: { minNy: 0.18, maxCount: 160, pineChance: 0.25, scaleMin: 2.0, scaleMax: 3.3 },
      oculus_cavern: { minNy: 0.22, maxCount: 120, pineChance: 0.12, scaleMin: 1.6, scaleMax: 2.6 },
      bay_overhang: { minNy: 0.20, maxCount: 115, pineChance: 0.22, scaleMin: 1.5, scaleMax: 2.5 },
      valley_rib: { minNy: 0.24, maxCount: 145, pineChance: 0.30, scaleMin: 1.55, scaleMax: 2.55 },
    };

    const occupiedCells = new Set<string>();

    const vPos = new THREE.Vector3();
    const vNorm = new THREE.Vector3();
    const normalMat = new THREE.Matrix3();
    const upVec = new THREE.Vector3(0, 1, 0);
    const fwdZ = new THREE.Vector3(0, 0, 1);
    const horizNorm = new THREE.Vector3();
    const targetUp = new THREE.Vector3();
    const tiltQuat = new THREE.Quaternion();
    const yawQuat = new THREE.Quaternion();
    const finalQuat = new THREE.Quaternion();
    const sclVec = new THREE.Vector3();

    for (let si = 0; si < megastructures.slots.length; si++) {
      const slot = megastructures.slots[si];
      const cfg = targetConfigs[slot.key];
      if (!cfg) continue;

      const geom = slot.mesh.geometry;
      const posAttr = geom.attributes.position;
      const normAttr = geom.attributes.normal;
      if (!posAttr || !normAttr) continue;

      const cellSize = slot.key === 'bay_overhang' ? 14 : 18;
      const transforms = slot.transforms.length > 0 ? slot.transforms : [new THREE.Matrix4()];
      let placedForSlot = 0;
      const vertCount = posAttr.count;
      const step = Math.max(1, Math.floor(vertCount / 1400));

      for (let ti = 0; ti < transforms.length && placedForSlot < cfg.maxCount; ti++) {
        const xf = transforms[ti];
        normalMat.getNormalMatrix(xf);

        for (let vi = (ti * 7) % step; vi < vertCount && placedForSlot < cfg.maxCount; vi += step) {
          vNorm.fromBufferAttribute(normAttr, vi).applyMatrix3(normalMat).normalize();
          if (vNorm.y < cfg.minNy) continue;

          vPos.fromBufferAttribute(posAttr, vi).applyMatrix4(xf);
          if (isExcludedForCliffSlot(slot.key, vPos.x, vPos.y, vPos.z, megastructures.ringCenters)) {
            continue;
          }

          const r = seededRand(si * 10007 + ti * 997 + vi * 13);
          const r2 = seededRand(si * 7919 + ti * 331 + vi * 29);
          if (r > 0.72) continue;

          const usePine = r2 < cfg.pineChance;
          const species: SpeciesKey = usePine ? 'tree_pine' : 'tree_cliff_canopy';

          // Embed base into rock crevice while keeping spreading canopy pad protruding above ledge
          const embedDepth = usePine ? 0.75 : 0.7;
          vPos.addScaledVector(vNorm, -embedDepth);

          // Re-verify exclusions AFTER embed shift so trees never intrude into #9 bay_terrace_city or corridors
          if (isExcludedForCliffSlot(slot.key, vPos.x, vPos.y, vPos.z, megastructures.ringCenters)) {
            continue;
          }

          const cellKey = `${Math.round(vPos.x / cellSize)},${Math.round(vPos.y / cellSize)},${Math.round(vPos.z / cellSize)}`;
          if (occupiedCells.has(cellKey)) continue;

          occupiedCells.add(cellKey);
          placedForSlot++;

          // Tilt trunk gently toward cliff normal (<= 18 deg)
          targetUp.copy(upVec).lerp(vNorm, 0.34).normalize();
          tiltQuat.setFromUnitVectors(upVec, targetUp);

          if (usePine) {
            yawQuat.setFromAxisAngle(upVec, r2 * Math.PI * 2);
            finalQuat.copy(tiltQuat).multiply(yawQuat);
            const sc = (cfg.scaleMin * 0.55) + r * ((cfg.scaleMax - cfg.scaleMin) * 0.45);
            sclVec.set(sc, sc * (0.85 + r2 * 0.25), sc);
          } else {
            // Point cantilevered canopy (+Z_gltf) outward along horizontal cliff normal
            horizNorm.set(vNorm.x, 0, vNorm.z);
            if (horizNorm.lengthSq() > 1e-4) {
              horizNorm.normalize();
              yawQuat.setFromUnitVectors(fwdZ, horizNorm);
              finalQuat.copy(tiltQuat).multiply(yawQuat);
            } else {
              yawQuat.setFromAxisAngle(upVec, r2 * Math.PI * 2);
              finalQuat.copy(tiltQuat).multiply(yawQuat);
            }
            const sc = cfg.scaleMin + r * (cfg.scaleMax - cfg.scaleMin);
            sclVec.set(sc, sc * (0.84 + r2 * 0.22), sc);
          }

          const mat4 = new THREE.Matrix4().compose(vPos, finalQuat, sclVec);
          cliffTransforms[species].push(mat4);
        }
      }
    }

    rebuildInstancedMeshes();
  };

  if (options?.megastructures) {
    populateCliffCanopy(options.megastructures);
  } else {
    rebuildInstancedMeshes();
  }

  const update = (time: number, cameraPos?: THREE.Vector3) => {
    uTime.value = Number.isFinite(time) ? time : 0;
    if (!cameraPos) return;
    for (let i = 0; i < activeSectors.length; i++) {
      const sec = activeSectors[i];
      const edgeDist = cameraPos.distanceTo(sec.center) - sec.radius;
      const visible = edgeDist < 1950;
      sec.group.visible = visible;
      if (visible && sec.shrubMeshes.length > 0) {
        const showShrubs = edgeDist < 650;
        for (let j = 0; j < sec.shrubMeshes.length; j++) {
          sec.shrubMeshes[j].visible = showShrubs;
        }
      }
    }
  };

  const dispose = () => {
    for (const inst of activeInstancedMeshes) {
      inst.dispose();
    }
    for (const sec of activeSectors) {
      group.remove(sec.group);
    }
    activeInstancedMeshes = [];
    activeSectors = [];

    const disposedGeoms = new Set<THREE.BufferGeometry>();
    const disposedMats = new Set<THREE.Material>();
    const disposedTexs = new Set<THREE.Texture>();

    for (const proto of prototypes.values()) {
      for (const part of proto.parts) {
        if (!disposedGeoms.has(part.geometry)) {
          disposedGeoms.add(part.geometry);
          part.geometry.dispose();
        }
        const m = part.material;
        if (!disposedMats.has(m)) {
          disposedMats.add(m);
          for (const tex of [m.map, m.normalMap, m.roughnessMap, m.aoMap, m.alphaMap]) {
            if (tex && !disposedTexs.has(tex)) {
              disposedTexs.add(tex);
              tex.dispose();
            }
          }
          m.dispose();
        }
      }
    }

    for (const tex of [fallbackTexCache.oak, fallbackTexCache.pine]) {
      if (tex && !disposedTexs.has(tex)) {
        disposedTexs.add(tex);
        tex.dispose();
      }
    }
  };

  return { group, update, populateCliffCanopy, dispose };
}
