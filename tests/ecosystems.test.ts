import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { AssetRegistry } from '../src/assets/registry';
import { createMeadowSystem, getTrailDistance } from '../src/ecosystems/grass';
import { createForestSystem, isTooCloseToAnyVista } from '../src/ecosystems/trees';
import { createAllMegastructures } from '../src/geometry/megastructures';
import { createBasinTerrainGroup } from '../src/geometry/terrainMesh';
import { STRUCTURE_BLOCKERS } from '../src/world/collision';
import { getWaterSurfaceHeight, queryRiverChannel } from '../src/world/hydrology';
import { LANDMARKS } from '../src/world/landmarks';
import { getTerrainHeight } from '../src/world/terrain';
import { sampleCloudShadow } from '../src/engine/clouds';
import { sampleContactDarkening } from '../src/materials/terrainMaterial';

interface TreeGlbInfo {
  extensionsRequired: string[];
  allHaveUv: boolean;
  allHaveNormal: boolean;
  triCount: number;
  images: { mimeType: string | null; uri: string | null }[];
  materials: { alphaMode: string; doubleSided: boolean }[];
}

interface NodeFs {
  readFile(path: string, enc: 'utf8'): Promise<string>;
}

async function getNodeFs(): Promise<NodeFs> {
  const spec = 'node:fs/promises';
  return (await import(/* @vite-ignore */ spec)) as NodeFs;
}

function extractMatrixPositions(group: THREE.Group): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  const tmp = new THREE.Vector3();
  const m4 = new THREE.Matrix4();
  group.traverse((obj) => {
    const inst = obj as THREE.InstancedMesh;
    if (!inst.isInstancedMesh) return;
    for (let i = 0; i < inst.count; i++) {
      inst.getMatrixAt(i, m4);
      tmp.setFromMatrixPosition(m4);
      out.push(tmp.clone());
    }
  });
  return out;
}

describe('M3 Botanical Trees, Cliff Canopy & Meadow Ecosystems', () => {
  it('trees.ts permanently removes all cone and blob canopy geometry primitives', async () => {
    const fs = await getNodeFs();
    const src = await fs.readFile(new URL('../src/ecosystems/trees.ts', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'), 'utf8');
    expect(src).not.toMatch(/ConeGeometry/);
    expect(src).not.toMatch(/IcosahedronGeometry/);
    expect(src).not.toMatch(/SphereGeometry/);
    expect(src).not.toMatch(/DodecahedronGeometry/);
  });

  it('exported tree_*.glb models have valid GLB headers, WebP textures, intact UVs, MASK foliage & zero Draco', async () => {
    const modSpec = '../scripts/build-tree-models.mjs';
    const mod = (await import(/* @vite-ignore */ modSpec)) as {
      inspectTreeGlb: (p: string) => Promise<TreeGlbInfo>;
      TREE_SPECS: { key: string; maxTris: number; hasBark: boolean }[];
    };
    for (const spec of mod.TREE_SPECS) {
      const glbPath = new URL(`../public/assets/models/${spec.key}.glb`, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
      const info = await mod.inspectTreeGlb(glbPath);
      expect(info.extensionsRequired).not.toContain('KHR_draco_mesh_compression');
      expect(info.allHaveUv).toBe(true);
      expect(info.allHaveNormal).toBe(true);
      expect(info.triCount).toBeLessThanOrEqual(spec.maxTris);
      expect(info.images.length).toBeGreaterThanOrEqual(1);
      for (const im of info.images) {
        expect(im.uri).toBeNull();
        expect(im.mimeType).toBe('image/webp');
      }
      expect(info.materials.some((m) => m.alphaMode === 'BLEND')).toBe(false);
      expect(info.materials.filter((m) => m.alphaMode === 'MASK' && m.doubleSided)).toHaveLength(1);
      if (spec.hasBark) {
        expect(info.materials.filter((m) => m.alphaMode === 'OPAQUE')).toHaveLength(1);
      }
    }
  });

  it('extracts multi-mesh/multi-material GLBs & botanical fallback preserving UVs, alphaTest, and TSL wind sway', async () => {
    const mockGroup = new THREE.Group();
    const barkGeom = new THREE.CylinderGeometry(0.3, 0.5, 5, 6);
    const barkMat = new THREE.MeshStandardMaterial({ name: 'Tree_tree_canopy_Bark', roughness: 0.9 });
    const barkMesh = new THREE.Mesh(barkGeom, barkMat);
    barkMesh.name = 'tree_canopy_Bark';
    barkMesh.position.set(0, 2.5, 0);

    const cardGeom = new THREE.PlaneGeometry(3, 3, 2, 2);
    const cardTex = new THREE.DataTexture(new Uint8Array([90, 140, 50, 255]), 1, 1, THREE.RGBAFormat);
    cardTex.needsUpdate = true;
    const cardMat = new THREE.MeshStandardMaterial({
      name: 'Tree_tree_canopy_Foliage',
      map: cardTex,
      alphaTest: 0.45,
      side: THREE.DoubleSide,
    });
    const cardMesh = new THREE.Mesh(cardGeom, cardMat);
    cardMesh.name = 'tree_canopy_Foliage';
    cardMesh.position.set(0, 6, 0);
    mockGroup.add(barkMesh, cardMesh);

    const registry = new AssetRegistry({
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            textures: {},
            models: {
              tree_canopy: 'assets/models/tree_canopy.glb',
              tree_pine: null,
              tree_cliff_canopy: null,
              tree_shrub: null,
            },
          })
        ),
      loadGltfFn: async () => mockGroup,
    });
    await registry.loadManifest('assets/manifest.json');

    const forest = await createForestSystem(registry);
    let instCount = 0;
    let foliageInstCount = 0;
    let barkCanopyCount = 0;
    const seenNames = new Set<string>();
    forest.group.traverse((obj) => {
      const inst = obj as THREE.InstancedMesh;
      if (!inst.isInstancedMesh) return;
      instCount++;
      expect(seenNames.has(inst.name)).toBe(false);
      seenNames.add(inst.name);
      expect(inst.geometry.attributes.uv).toBeDefined();
      expect(inst.geometry.attributes.normal).toBeDefined();
      expect(inst.castShadow).toBe(false);
      expect(inst.receiveShadow).toBe(false);
      const mat = inst.material as THREE.MeshStandardNodeMaterial;
      expect(mat.positionNode).toBeDefined();
      if (inst.name.includes('Foliage')) {
        foliageInstCount++;
        expect(mat.alphaTest).toBeGreaterThanOrEqual(0.44);
        expect(mat.side).toBe(THREE.DoubleSide);
        expect(mat.transparent).toBe(false);
      } else if (inst.name.includes('tree_canopy_Bark')) {
        barkCanopyCount++;
        expect(mat.alphaTest).toBe(0);
        expect(mat.transparent).toBe(false);
      }
    });

    expect(instCount).toBeGreaterThanOrEqual(4);
    expect(foliageInstCount).toBeGreaterThanOrEqual(3);
    expect(barkCanopyCount).toBeGreaterThanOrEqual(1);
    expect(() => forest.update(1.5)).not.toThrow();
    expect(() => forest.update(NaN)).not.toThrow();
    expect(() => forest.update(Infinity)).not.toThrow();
    forest.group.traverse((obj) => {
      const inst = obj as THREE.InstancedMesh;
      if (!inst.isInstancedMesh) return;
      const mat = inst.material as THREE.MeshStandardNodeMaterial;
      expect(mat.positionNode).toBeDefined();
    });

    // Verify sector distance culling toggles distant sectors & shrubs
    forest.update(2.0, new THREE.Vector3(0, 28, 2650));
    const nearSec = forest.group.getObjectByName('sec_genesis_near');
    const farSec = forest.group.getObjectByName('sec_citadel_north');
    if (nearSec) expect(nearSec.visible).toBe(true);
    if (farSec) expect(farSec.visible).toBe(false);

    expect(() => forest.dispose()).not.toThrow();
  });

  it('populates cliff-flank canopy on #1/#5/#9/#10 while respecting #1 starship corridor, vistas, and blockers', async () => {
    const registry = new AssetRegistry({
      fetchFn: async () => new Response(JSON.stringify({ textures: {}, models: {} })),
    });
    const stdMat = new THREE.MeshStandardMaterial();
    const megastructures = createAllMegastructures(stdMat, stdMat, stdMat);
    const forest = await createForestSystem(registry);
    forest.populateCliffCanopy(megastructures);

    const positions = extractMatrixPositions(forest.group);
    expect(positions.length).toBeGreaterThan(750);

    // Confirm cliff-canopy coverage near #1 Genesis Rings, #5 Oculus, #9 Bay, #10 Ribs
    const hasNear = (cx: number, cz: number, minY: number, maxDist: number) =>
      positions.some((p) => p.y >= minY && Math.hypot(p.x - cx, p.z - cz) < maxDist);
    expect(hasNear(0, 1720, 45, 480)).toBe(true);
    expect(hasNear(1450, 580, 55, 360)).toBe(true);
    expect(hasNear(-2060, -420, 30, 340)).toBe(true);
    expect(hasNear(0, -520, 48, 380)).toBe(true);

    // Strictly zero intrusion into #1 starship flight corridor, Vista clear zones, river channels, #9 bay_terrace_city, or STRUCTURE_BLOCKERS
    for (const p of positions) {
      const inStarshipCorridor =
        p.z > 1400 && p.z < 2050 && Math.abs(p.x) < 120 && p.y > 100 && p.y < 320;
      expect(inStarshipCorridor).toBe(false);

      // No valley tree in #10 or basin rivers/lakes
      if (p.y < 75 && Math.abs(p.x) < 350 && p.z > -1000 && p.z < 100) {
        expect(getWaterSurfaceHeight(p.x, p.z)).toBeNull();
        const river = queryRiverChannel(p.x, p.z);
        expect(river.distance).toBeGreaterThanOrEqual(river.halfWidth + 5);
      }

      // No cliff tree intruding into #9 bay_terrace_city bounds or lower sheer cliff face (< 130m)
      const inBayUpperCity =
        p.x > -2215 && p.x < -1905 && p.y > 180 && p.z > -445 && p.z < -395;
      const inBayLowerCity =
        p.x > -1976 && p.x < -1884 && p.y < 55 && p.z > -349 && p.z < -311;
      expect(inBayUpperCity).toBe(false);
      expect(inBayLowerCity).toBe(false);

      for (const l of LANDMARKS) {
        expect(Math.hypot(p.x - l.vistaPos[0], p.z - l.vistaPos[2])).toBeGreaterThanOrEqual(52);
      }

      for (const b of STRUCTURE_BLOCKERS) {
        if (p.y >= b.minY - 8 && p.y <= b.maxY + 18) {
          expect(Math.hypot(p.x - b.x, p.z - b.z)).toBeGreaterThanOrEqual(b.radius + 11);
        }
      }
    }

    // Confirm #9 bay_overhang cliff trees are strictly on upper shelf (wy >= 128 post-embed)
    const bayWestSec = forest.group.getObjectByName('sec_bay_west');
    if (bayWestSec) {
      bayWestSec.traverse((obj) => {
        const inst = obj as THREE.InstancedMesh;
        if (!inst.isInstancedMesh || !inst.name.includes('tree_cliff_canopy')) return;
        const m4 = new THREE.Matrix4();
        const v = new THREE.Vector3();
        for (let i = 0; i < inst.count; i++) {
          inst.getMatrixAt(i, m4);
          v.setFromMatrixPosition(m4);
          expect(v.y).toBeGreaterThanOrEqual(128);
        }
      });
    }

    expect(isTooCloseToAnyVista(0, 2500, 54)).toBe(true);
    forest.dispose();
    megastructures.dispose();
    stdMat.dispose();
  });

  it('meadow grass matches ground palette, thins along dirt trails, scatters wildflowers, and disposes cleanly', { timeout: 15000 }, () => {
    const tex = new THREE.DataTexture(new Uint8Array([114, 97, 36, 255]), 1, 1, THREE.RGBAFormat);
    tex.needsUpdate = true;
    const meadow = createMeadowSystem('balanced', { grassAlbedoTex: tex });

    let meshCount = 0;
    meadow.group.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) meshCount++;
    });
    expect(meshCount).toBeLessThanOrEqual(3);
    expect(meshCount).toBe(3); // trails + grass + wildflowers

    const vista1 = new THREE.Vector3(0, getTerrainHeight(0, 2610) + 4, 2610);
    meadow.update(vista1, 1.0);
    expect(meadow.group.visible).toBe(true);

    const grassMesh = meadow.group.getObjectByName('InstancedMeadowGrass') as THREE.InstancedMesh;
    const flowerMesh = meadow.group.getObjectByName('InstancedWildflowers') as THREE.InstancedMesh;
    const trailMesh = meadow.group.getObjectByName('MeadowDirtTrails') as THREE.Mesh;
    expect(grassMesh.count).toBeGreaterThan(2000);
    expect(flowerMesh.count).toBeGreaterThan(50);
    expect(trailMesh.geometry.attributes.position.count).toBeGreaterThan(30);

    // Verify no grass or flower instance lands inside wiggled dirt footpath centerline (< 1.30m)
    const m4 = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    for (let i = 0; i < Math.min(grassMesh.count, 500); i++) {
      grassMesh.getMatrixAt(i, m4);
      pos.setFromMatrixPosition(m4);
      expect(getTrailDistance(pos.x, pos.z)).toBeGreaterThanOrEqual(1.30);
    }

    // Verify 0% of dirt trail vertices sit below AuroraBasinTerrain triangles and centerline matches getTrailDistance
    const terrainMat = new THREE.MeshBasicMaterial();
    const terrainGroup = createBasinTerrainGroup(terrainMat);
    terrainGroup.updateMatrixWorld(true);
    const raycaster = new THREE.Raycaster();
    const downDir = new THREE.Vector3(0, -1, 0);
    const trailPosAttr = trailMesh.geometry.attributes.position;
    let buriedCount = 0;
    for (let i = 0; i < trailPosAttr.count; i++) {
      const vx = trailPosAttr.getX(i);
      const vy = trailPosAttr.getY(i);
      const vz = trailPosAttr.getZ(i);
      const candidateTiles = terrainGroup.children.filter(
        (tile) => Math.abs(vx - tile.position.x) <= 760 && Math.abs(vz - tile.position.z) <= 760
      );
      raycaster.set(new THREE.Vector3(vx, vy + 50, vz), downDir);
      const hits = raycaster.intersectObjects(candidateTiles, false);
      expect(hits.length).toBeGreaterThanOrEqual(1);
      if (vy <= hits[0].point.y) buriedCount++;
      if (i % 3 === 1) {
        expect(getTrailDistance(vx, vz)).toBeLessThan(0.05);
      }
    }
    expect(buriedCount).toBe(0);
    terrainGroup.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose();
    });
    terrainMat.dispose();

    // Verify AGL >= 115 hides meadow
    meadow.update(new THREE.Vector3(0, getTerrainHeight(0, 2610) + 140, 2610), 2.0);
    expect(meadow.group.visible).toBe(false);

    expect(() => meadow.setQuality('balanced')).not.toThrow();
    expect(grassMesh.receiveShadow).toBe(false);
    expect(() => meadow.setQuality('high')).not.toThrow();
    expect(grassMesh.receiveShadow).toBe(false);
    expect(() => meadow.setQuality('ultra')).not.toThrow();
    expect(grassMesh.receiveShadow).toBe(true);
    expect(() => meadow.setQuality('high')).not.toThrow();

    // M5: verify grassMat, flowerMat, and trailMat consume rolling cloud shadows & contact darkening
    const collectShaderNodes = (root: unknown): Set<unknown> => {
      const visited = new WeakSet<object>();
      const out = new Set<unknown>();
      const walk = (v: unknown) => {
        if (!v || typeof v !== 'object' || v instanceof THREE.Texture || visited.has(v)) return;
        visited.add(v);
        if (Array.isArray(v)) {
          for (const item of v) walk(item);
          return;
        }
        const rec = v as Record<string, unknown>;
        if (rec.shaderNode) out.add(rec.shaderNode);
        for (const k of Object.keys(rec)) {
          if (k === 'parents' || k === '_inspectorNode' || k === 'stackTrace') continue;
          walk(rec[k]);
        }
      };
      walk(root);
      return out;
    };

    const cloudShaderRef = (sampleCloudShadow as unknown as { shaderNode?: unknown }).shaderNode;
    const contactShaderRef = (sampleContactDarkening as unknown as { shaderNode?: unknown }).shaderNode;
    for (const mat of [
      grassMesh.material as THREE.MeshStandardNodeMaterial,
      flowerMesh.material as THREE.MeshStandardNodeMaterial,
      trailMesh.material as THREE.MeshStandardNodeMaterial,
    ]) {
      const refs = collectShaderNodes(mat.colorNode);
      expect(refs.has(cloudShaderRef)).toBe(true);
      expect(refs.has(contactShaderRef)).toBe(true);
    }

    expect(() => meadow.update(vista1, NaN)).not.toThrow();
    expect(() => meadow.update(vista1, Infinity)).not.toThrow();
    // Confirm subsequent finite update re-scatters cleanly (lastScatterTime was not poisoned to NaN)
    const shiftedVista = new THREE.Vector3(34, getTerrainHeight(34, 2610) + 4, 2610);
    expect(() => meadow.update(shiftedVista, 0.5)).not.toThrow();
    expect(meadow.group.visible).toBe(true);
    expect(grassMesh.count).toBeGreaterThan(2000);

    expect(() => meadow.dispose()).not.toThrow();
    tex.dispose();
  });
});
