import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { AssetRegistry } from '../src/assets/registry';
import {
  createBoulderSystem,
  generateBoulderPlacements,
  isBoulderExcluded,
} from '../src/ecosystems/boulders';
import { LANDMARKS, HORIZON_RING_SPEC } from '../src/world/landmarks';
import { STRUCTURE_BLOCKERS } from '../src/world/collision';
import { getTerrainHeight } from '../src/world/terrain';

interface NodeFs {
  readFile(path: URL): Promise<Uint8Array>;
}

async function readGlbJson(relPath: string) {
  const spec = 'node:fs/promises';
  const fs = (await import(/* @vite-ignore */ spec)) as NodeFs;
  const bytes = await fs.readFile(new URL(relPath, import.meta.url));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  expect(view.getUint32(0, true)).toBe(0x46546c67);
  const chunkLen = view.getUint32(12, true);
  expect(view.getUint32(16, true)).toBe(0x4e4f534a);
  return JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + chunkLen)));
}

describe('Aurora World photogrammetry boulder ecosystem', () => {
  it('excludes all 11 Vista pads, foreground sightline corridors, and STRUCTURE_BLOCKERS', () => {
    for (const l of LANDMARKS) {
      expect(isBoulderExcluded(l.vistaPos[0], l.vistaPos[2])).toBe(true);
    }
    for (const b of STRUCTURE_BLOCKERS) {
      expect(isBoulderExcluded(b.x, b.z)).toBe(true);
    }
    // #1 and #3 foreground corridors
    expect(isBoulderExcluded(0, 2400)).toBe(true);
    expect(isBoulderExcluded(0, 680)).toBe(true);
    // #6 mesa sightline cone
    expect(isBoulderExcluded(-705, -2060)).toBe(true);
    // Outside basin rim
    expect(isBoulderExcluded(3100, 0)).toBe(true);
  });

  it('generates grounded, slope-embedded boulder placements across valleys, waterfalls, and #6 mesa', () => {
    const buckets = generateBoulderPlacements(6);
    expect(buckets).toHaveLength(6);
    const all = buckets.flat();
    expect(all.length).toBeGreaterThanOrEqual(240);
    expect(all.length).toBeLessThanOrEqual(420);

    let nearMesa = 0;
    let nearSkywell = 0;
    for (const p of all) {
      const [x, y, z] = p.position;
      expect(isBoulderExcluded(x, z)).toBe(false);
      const groundY = getTerrainHeight(x, z);
      expect(y).toBeLessThanOrEqual(groundY + 0.05);
      expect(y).toBeGreaterThan(groundY - 6.0);
      for (const v of [...p.position, ...p.quaternion, ...p.scale]) {
        expect(Number.isFinite(v)).toBe(true);
      }
      if (Math.hypot(x - HORIZON_RING_SPEC.mesaCenter[0], z - HORIZON_RING_SPEC.mesaCenter[2]) < 360) {
        nearMesa += 1;
      }
      if (Math.hypot(x, z - 420) < 300) {
        nearSkywell += 1;
      }
    }
    expect(nearMesa).toBeGreaterThanOrEqual(15);
    expect(nearSkywell).toBeGreaterThanOrEqual(20);
  });

  it('mounts InstancedMesh scatter via AssetRegistry (GLB + fallback) and disposes cleanly', async () => {
    const fallbackReg = new AssetRegistry({
      fetchFn: async () => new Response(JSON.stringify({ textures: {}, models: {} }), { status: 200 }),
    });
    await fallbackReg.loadManifest('assets/manifest.json');
    const fbSystem = await createBoulderSystem(fallbackReg);
    expect(fbSystem.instanceCount).toBeGreaterThanOrEqual(240);
    let fbMeshCount = 0;
    const fbSpies: Array<ReturnType<typeof vi.spyOn>> = [];
    fbSystem.group.traverse((obj) => {
      if ((obj as THREE.InstancedMesh).isInstancedMesh) {
        fbMeshCount += 1;
        expect((obj as THREE.InstancedMesh).boundingSphere).not.toBeNull();
        fbSpies.push(vi.spyOn(obj as THREE.InstancedMesh, 'dispose'));
      }
    });
    expect(fbMeshCount).toBeGreaterThanOrEqual(1);
    expect(() => fbSystem.dispose()).not.toThrow();
    for (const spy of fbSpies) expect(spy).toHaveBeenCalledTimes(1);

    const glbReg = new AssetRegistry({
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            textures: {},
            models: {
              boulders: ['assets/models/boulder_01.glb', 'assets/models/boulder_moss_01.glb'],
            },
          }),
          { status: 200 }
        ),
      loadGltfFn: async () =>
        new THREE.Mesh(
          new THREE.BoxGeometry(2, 1.4, 2),
          new THREE.MeshStandardMaterial({ roughness: 0.85 })
        ),
    });
    await glbReg.loadManifest('assets/manifest.json');
    const glbSystem = await createBoulderSystem(glbReg);
    expect(glbSystem.group.children).toHaveLength(2);
    expect(glbSystem.instanceCount).toBeGreaterThanOrEqual(240);
    const glbSpies: Array<ReturnType<typeof vi.spyOn>> = [];
    glbSystem.group.traverse((obj) => {
      if ((obj as THREE.InstancedMesh).isInstancedMesh) {
        glbSpies.push(vi.spyOn(obj as THREE.InstancedMesh, 'dispose'));
      }
    });
    expect(glbSpies).toHaveLength(2);
    expect(() => glbSystem.dispose()).not.toThrow();
    for (const spy of glbSpies) expect(spy).toHaveBeenCalledTimes(1);
  });

  it('validates all 6 boulder GLBs have 1 primitive, WebP ORM textures, zero Draco, and 2m normalized bbox', async () => {
    const keys = [
      'boulder_01',
      'boulder_moss_01',
      'boulder_moss_02',
      'boulder_outcrop_01',
      'boulder_slate_01',
      'boulder_basalt_01',
    ];
    for (const key of keys) {
      const gltf = await readGlbJson(`../public/assets/models/${key}.glb`);
      expect(gltf.meshes).toHaveLength(1);
      expect(gltf.meshes[0].primitives).toHaveLength(1);
      expect(gltf.extensionsRequired ?? []).not.toContain('KHR_draco_mesh_compression');

      const images: Array<{ mimeType?: string; uri?: string }> = gltf.images ?? [];
      expect(images.length).toBeGreaterThanOrEqual(2);
      for (const im of images) {
        expect(im.uri).toBeUndefined();
        expect(im.mimeType).toBe('image/webp');
      }

      const mat = gltf.materials?.[0];
      expect(mat?.pbrMetallicRoughness?.baseColorTexture).toBeDefined();
      expect(mat?.pbrMetallicRoughness?.metallicRoughnessTexture).toBeDefined();
      expect(mat?.normalTexture).toBeDefined();
      expect(mat?.occlusionTexture).toBeDefined();

      const posAcc = gltf.accessors?.[gltf.meshes[0].primitives[0].attributes.POSITION];
      const dx = posAcc.max[0] - posAcc.min[0];
      const dz = posAcc.max[2] - posAcc.min[2];
      expect(Math.max(dx, dz)).toBeGreaterThanOrEqual(1.6);
      expect(Math.max(dx, dz)).toBeLessThanOrEqual(2.2);
      expect(Math.abs(posAcc.min[1])).toBeLessThanOrEqual(0.05);
    }
  });

  it('enforces downhill perimeter grounding (maxAirGap <= 0.25m) across all boulder placements', () => {
    const buckets = generateBoulderPlacements(6);
    const all = buckets.flat();
    const quat = new THREE.Quaternion();
    const offset = new THREE.Vector3();
    let maxAirGap = -Infinity;

    for (const p of all) {
      quat.set(p.quaternion[0], p.quaternion[1], p.quaternion[2], p.quaternion[3]);
      for (let i = 0; i < 8; i++) {
        const ang = (i / 8) * Math.PI * 2;
        offset
          .set(Math.cos(ang) * p.scale[0] * 0.85, 0, Math.sin(ang) * p.scale[2] * 0.85)
          .applyQuaternion(quat);
        const wx = p.position[0] + offset.x;
        const wy = p.position[1] + offset.y;
        const wz = p.position[2] + offset.z;
        const airGap = wy - getTerrainHeight(wx, wz);
        if (airGap > maxAirGap) maxAirGap = airGap;
      }
    }

    expect(maxAirGap).toBeLessThanOrEqual(0.25);
  });
});
