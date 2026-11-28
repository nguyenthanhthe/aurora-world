import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createBasinTerrainGroup } from '../src/geometry/terrainMesh';
import { createAllMegastructures } from '../src/geometry/megastructures';
import { createAllHeroArchitecture } from '../src/geometry/architecture';
import { AssetRegistry } from '../src/assets/registry';

describe('Aurora World terrain mesh, 11 megastructures, and hero architecture', () => {
  it('builds a 16-tile chunked 6km x 6km terrain basin with finite positions and normals', { timeout: 15000 }, () => {
    const mat = new THREE.MeshStandardMaterial();
    const terrainGroup = createBasinTerrainGroup(mat);
    expect(terrainGroup.children).toHaveLength(16);

    for (const child of terrainGroup.children) {
      const mesh = child as THREE.Mesh;
      const pos = mesh.geometry.getAttribute('position');
      const norm = mesh.geometry.getAttribute('normal');
      expect(pos.count).toBeGreaterThan(100);
      expect(norm.count).toBe(pos.count);
      for (let i = 0; i < pos.count; i += 37) {
        expect(Number.isFinite(pos.getY(i))).toBe(true);
        expect(Number.isFinite(norm.getY(i))).toBe(true);
      }
    }
  });

  it('constructs all 11 landmark geological megastructures within draw-call budget', { timeout: 15000 }, () => {
    const mat = new THREE.MeshStandardMaterial();
    const result = createAllMegastructures(mat, mat, mat);
    let meshCount = 0;
    result.group.traverse((obj: THREE.Object3D) => {
      if ((obj as THREE.Mesh).isMesh) {
        meshCount += 1;
        const geom = (obj as THREE.Mesh).geometry;
        geom.computeBoundingBox();
        expect(geom.boundingBox).not.toBeNull();
      }
    });

    expect(result.ringCenters).toHaveLength(7);
    expect(meshCount).toBeGreaterThanOrEqual(11);
    expect(meshCount).toBeLessThan(40);
  });

  it('builds procedural hero landmarks via AssetRegistry fallback within draw-call budget', async () => {
    const registry = new AssetRegistry({
      fetchFn: async () => new Response(JSON.stringify({ textures: {}, models: {} }), { status: 200 }),
    });
    await registry.loadManifest('assets/manifest.json');
    const arch = await createAllHeroArchitecture(registry);

    let meshCount = 0;
    arch.group.traverse((obj: THREE.Object3D) => {
      if ((obj as THREE.Mesh).isMesh) meshCount += 1;
    });
    expect(meshCount).toBeGreaterThanOrEqual(6);
    expect(meshCount).toBeLessThan(35);
    expect(() => arch.updateEmissive(0.95)).not.toThrow();

    // Verify drop-in origin-centered .glb override is mounted at its landmark anchor (not world origin!)
    const customMarker = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2));
    const overrideRegistry = new AssetRegistry({
      fetchFn: async () =>
        new Response(JSON.stringify({ textures: {}, models: { palace_classical: 'assets/models/palace.glb' } }), {
          status: 200,
        }),
      loadGltfFn: async () => customMarker,
    });
    await overrideRegistry.loadManifest('assets/manifest.json');
    const overrideArch = await createAllHeroArchitecture(overrideRegistry);
    overrideArch.group.updateMatrixWorld(true);
    const worldPos = new THREE.Vector3();
    customMarker.getWorldPosition(worldPos);
    expect(worldPos.z).toBeGreaterThan(2200);
  });
});
