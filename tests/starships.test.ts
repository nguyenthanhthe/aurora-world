import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { AssetRegistry } from '../src/assets/registry';
import { createStarshipFleet } from '../src/starships/fleet';
import { STARSHIP_CORRIDORS, sampleCorridorPose } from '../src/starships/corridors';
import { getTerrainHeight } from '../src/world/terrain';

interface NodeFs {
  readFile(path: URL): Promise<Uint8Array>;
}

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

  it('validates starship GLB binary headers, WebP/AO maps, Thruster_Starship slot, and +Z forward dimensions', async () => {
    const spec = 'node:fs/promises';
    const fs = (await import(/* @vite-ignore */ spec)) as NodeFs;
    for (const key of ['starship_scout', 'starship_cruiser', 'starship_carrier']) {
      const bytes = await fs.readFile(new URL(`../public/assets/models/${key}.glb`, import.meta.url));
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      expect(view.getUint32(0, true)).toBe(0x46546c67);
      const chunkLen = view.getUint32(12, true);
      const gltf = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + chunkLen)));
      const mats: Array<{ name?: string; occlusionTexture?: unknown }> = gltf.materials ?? [];
      expect(mats.some((m) => m.name === 'Thruster_Starship')).toBe(true);
      const hull = mats.find((m) => /^Hull_/i.test(m.name ?? ''));
      expect(hull?.occlusionTexture).toBeDefined();

      const posAccs = (gltf.meshes ?? []).flatMap((m: { primitives?: Array<{ attributes?: { POSITION?: number } }> }) =>
        (m.primitives ?? []).map((p) => gltf.accessors?.[p.attributes?.POSITION ?? -1]).filter(Boolean)
      );
      const zMin = Math.min(...posAccs.map((a: { min: number[] }) => a.min[2]));
      const zMax = Math.max(...posAccs.map((a: { max: number[] }) => a.max[2]));
      expect(zMax - zMin).toBeGreaterThanOrEqual(18);

      if (key === 'starship_cruiser') {
        const xMin = Math.min(...posAccs.map((a: { min: number[] }) => a.min[0]));
        const xMax = Math.max(...posAccs.map((a: { max: number[] }) => a.max[0]));
        expect(xMin).toBeLessThanOrEqual(-22.0);
        expect(xMax).toBeGreaterThanOrEqual(22.0);
      }
    }
  });

  it('mounts 15 GLB starships aligned +Z forward with shadow flags and twilight Thruster_ glow', async () => {
    const thrusterMats: Record<string, THREE.MeshStandardMaterial> = {};
    const hullMeshes: THREE.Mesh[] = [];
    const thrusterMeshes: THREE.Mesh[] = [];

    const registry = new AssetRegistry({
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            textures: {},
            models: {
              starship_scout: 'assets/models/starship_scout.glb',
              starship_cruiser: 'assets/models/starship_cruiser.glb',
              starship_carrier: 'assets/models/starship_carrier.glb',
            },
          }),
          { status: 200 }
        ),
      loadGltfFn: async (url) => {
        const g = new THREE.Group();
        const hull = new THREE.Mesh(
          new THREE.BoxGeometry(2, 2, 10),
          new THREE.MeshStandardMaterial({ name: 'Hull_Test' })
        );
        const thrusterMat = new THREE.MeshStandardMaterial({ name: 'Thruster_Starship' });
        const thruster = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), thrusterMat);
        thrusterMats[url] = thrusterMat;
        hullMeshes.push(hull);
        thrusterMeshes.push(thruster);
        g.add(hull, thruster);
        return g;
      },
    });

    await registry.loadManifest('assets/manifest.json');
    const fleet = await createStarshipFleet(registry);
    fleet.update(0.016, 0.9);

    for (const m of hullMeshes) expect(m.castShadow).toBe(true);
    for (const m of thrusterMeshes) expect(m.castShadow).toBe(false);
    for (const mat of Object.values(thrusterMats)) {
      expect(mat.emissiveIntensity).toBeCloseTo(1.9 + 0.9 * 3.0, 4);
    }

    // 15 ships + 15 contrail lines = 30 children
    expect(fleet.group.children).toHaveLength(30);
    const firstShip = fleet.group.children[0];
    const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(firstShip.quaternion).normalize();
    const expectedPose = sampleCorridorPose(STARSHIP_CORRIDORS[0], STARSHIP_CORRIDORS[0].speed * 0.016);
    const tangent = new THREE.Vector3(...expectedPose.tangent).normalize();
    expect(forward.dot(tangent)).toBeGreaterThan(0.99);

    // NaN dt / skyPhase resilience and clean disposal
    fleet.update(NaN, NaN);
    for (const mat of Object.values(thrusterMats)) {
      expect(Number.isFinite(mat.emissiveIntensity)).toBe(true);
    }
    expect(Number.isFinite(firstShip.position.x)).toBe(true);
    expect(Number.isFinite(firstShip.position.y)).toBe(true);
    expect(Number.isFinite(firstShip.position.z)).toBe(true);
    expect(() => fleet.dispose()).not.toThrow();
  });

  it('guards NaN and Infinity u inputs in sampleCorridorPose without throwing', () => {
    for (const badU of [NaN, Infinity, -Infinity]) {
      const pose = sampleCorridorPose(STARSHIP_CORRIDORS[0], badU);
      expect(pose.pos.every(Number.isFinite)).toBe(true);
      expect(pose.tangent.every(Number.isFinite)).toBe(true);
      expect(Math.hypot(pose.tangent[0], pose.tangent[1], pose.tangent[2])).toBeCloseTo(1, 2);
      expect(Number.isFinite(pose.bankAngle)).toBe(true);
    }
  });
});
