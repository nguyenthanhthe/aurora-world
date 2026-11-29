import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createBasinTerrainGroup } from '../src/geometry/terrainMesh';
import {
  createAllMegastructures,
  upgradeMegastructuresWithRegistry,
} from '../src/geometry/megastructures';
import { createAllHeroArchitecture } from '../src/geometry/architecture';
import { AssetRegistry } from '../src/assets/registry';

interface NodeFs {
  readFile(path: URL): Promise<Uint8Array>;
}

async function readGlbJsonChunk(relPath: string) {
  const spec = 'node:fs/promises';
  const fs = (await import(/* @vite-ignore */ spec)) as NodeFs;
  const bytes = await fs.readFile(new URL(relPath, import.meta.url));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  expect(view.getUint32(0, true)).toBe(0x46546c67);
  const chunkLen = view.getUint32(12, true);
  expect(view.getUint32(16, true)).toBe(0x4e4f534a);
  const jsonText = new TextDecoder().decode(bytes.subarray(20, 20 + chunkLen));
  return JSON.parse(jsonText);
}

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

    // Verify #1 Genesis Ring inner clear aperture >= 200m centered on ringCenters[i]
    const ringA = result.group.getObjectByName('Landmark01_GenesisRingA') as THREE.InstancedMesh;
    const ringB = result.group.getObjectByName('Landmark01_GenesisRingB') as THREE.InstancedMesh;
    expect(ringA?.isInstancedMesh).toBe(true);
    expect(ringB?.isInstancedMesh).toBe(true);
    const mat4 = new THREE.Matrix4();
    const vPos = new THREE.Vector3();
    for (const [inst, centerIndices] of [
      [ringA, [0, 2, 4, 6]],
      [ringB, [1, 3, 5]],
    ] as const) {
      const posAttr = inst.geometry.getAttribute('position');
      for (let k = 0; k < centerIndices.length; k++) {
        inst.getMatrixAt(k, mat4);
        const [cx, cy] = result.ringCenters[centerIndices[k]];
        for (let vi = 0; vi < posAttr.count; vi++) {
          vPos.fromBufferAttribute(posAttr, vi).applyMatrix4(mat4);
          const radialXY = Math.hypot(vPos.x - cx, vPos.y - cy);
          expect(radialXY).toBeGreaterThanOrEqual(200);
        }
      }
    }
  });

  it('has zero TorusGeometry/CylinderGeometry/ConeGeometry/IcosahedronGeometry/DodecahedronGeometry in megastructures.ts and upgrades cleanly via registry', async () => {
    const spec = 'node:fs/promises';
    const fs = (await import(/* @vite-ignore */ spec)) as {
      readFile(p: URL, enc: 'utf8'): Promise<string>;
    };
    const megaSrc = await fs.readFile(new URL('../src/geometry/megastructures.ts', import.meta.url), 'utf8');
    for (const banned of [
      'TorusGeometry',
      'CylinderGeometry',
      'ConeGeometry',
      'IcosahedronGeometry',
      'DodecahedronGeometry',
    ]) {
      expect(megaSrc).not.toContain(banned);
    }

    const mat = new THREE.MeshStandardMaterial();
    const megastructures = createAllMegastructures(mat, mat, mat);

    // Build mock 300m-radius ring shell for genesis_ring_a/b and boxes for other cliffs
    const buildMockRing = () => {
      const g = new THREE.BufferGeometry();
      const verts: number[] = [];
      for (let i = 0; i < 12; i++) {
        const a0 = (i / 12) * Math.PI * 2;
        const a1 = ((i + 1) / 12) * Math.PI * 2;
        verts.push(
          Math.cos(a0) * 270, Math.sin(a0) * 270, -10,
          Math.cos(a1) * 270, Math.sin(a1) * 270, -10,
          Math.cos(a0) * 330, Math.sin(a0) * 330, 10
        );
      }
      g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
      return new THREE.Mesh(g, new THREE.MeshStandardMaterial());
    };

    const registry = new AssetRegistry({
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            textures: {},
            models: {
              cliff_rings: Object.fromEntries(
                megastructures.slots.map((s) => [s.key, `assets/models/cliff_${s.key}.glb`])
              ),
            },
          }),
          { status: 200 }
        ),
      loadGltfFn: async (url) =>
        url.includes('genesis_ring')
          ? buildMockRing()
          : new THREE.Mesh(new THREE.BoxGeometry(10, 10, 10), new THREE.MeshStandardMaterial()),
    });
    await registry.loadManifest('assets/manifest.json');
    await upgradeMegastructuresWithRegistry(megastructures, registry);

    let meshCount = 0;
    megastructures.group.traverse((obj: THREE.Object3D) => {
      if ((obj as THREE.Mesh).isMesh) meshCount += 1;
    });
    expect(meshCount).toBeGreaterThanOrEqual(11);
    expect(meshCount).toBeLessThan(40);

    const horizon = megastructures.group.getObjectByName('Landmark06_HorizonRing') as THREE.Mesh;
    expect(horizon.castShadow).toBe(false);
    expect(horizon.frustumCulled).toBe(false);

    const ringA = megastructures.group.getObjectByName('Landmark01_GenesisRingA') as THREE.InstancedMesh;
    const mat4 = new THREE.Matrix4();
    const vPos = new THREE.Vector3();
    ringA.getMatrixAt(3, mat4); // i=6 ring (smallest scale 235/300)
    const [cx6, cy6] = megastructures.ringCenters[6];
    const posAttr = ringA.geometry.getAttribute('position');
    for (let vi = 0; vi < posAttr.count; vi++) {
      vPos.fromBufferAttribute(posAttr, vi).applyMatrix4(mat4);
      expect(Math.hypot(vPos.x - cx6, vPos.y - cy6)).toBeGreaterThanOrEqual(200);
    }

    const valleyRibs = megastructures.group.getObjectByName('Landmark10_ValleyRibs') as THREE.InstancedMesh;
    expect(valleyRibs?.isInstancedMesh).toBe(true);
    for (let k = 0; k < valleyRibs.count; k++) {
      valleyRibs.getMatrixAt(k, mat4);
      expect(mat4.determinant()).toBeGreaterThan(0);
    }

    expect(() => megastructures.dispose()).not.toThrow();
  });

  it('validates all 13 sculpted cliff GLBs have 1 primitive, WebP ORM textures, zero Draco, and >= 266m genesis ring aperture', async () => {
    const spec = 'node:fs/promises';
    const fs = (await import(/* @vite-ignore */ spec)) as {
      readFile(p: URL): Promise<Uint8Array>;
    };
    const cliffKeys = [
      'genesis_ring_a',
      'genesis_ring_b',
      'cloudgate_amphitheater',
      'skywell_tiers',
      'titan_wall',
      'oculus_cavern',
      'horizon_ring',
      'basalt_mesa',
      'spire_ridge',
      'plateau_rim',
      'bay_overhang',
      'valley_rib',
      'window_monolith',
    ];
    for (const key of cliffKeys) {
      const bytes = await fs.readFile(new URL(`../public/assets/models/cliff_${key}.glb`, import.meta.url));
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      expect(view.getUint32(0, true)).toBe(0x46546c67);
      const jsonLen = view.getUint32(12, true);
      expect(view.getUint32(16, true)).toBe(0x4e4f534a);
      const gltf = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLen)));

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

      if (key === 'genesis_ring_a' || key === 'genesis_ring_b') {
        const binOff = 20 + jsonLen;
        expect(view.getUint32(binOff + 4, true)).toBe(0x004e4942);
        const binLen = view.getUint32(binOff, true);
        const binStart = binOff + 8;
        const posAcc = gltf.accessors[gltf.meshes[0].primitives[0].attributes.POSITION];
        const bv = gltf.bufferViews[posAcc.bufferView];
        const stride = bv.byteStride ?? 12;
        const base = binStart + (bv.byteOffset ?? 0) + (posAcc.byteOffset ?? 0);
        let minR = Infinity;
        for (let i = 0; i < posAcc.count && base + i * stride + 8 <= binStart + binLen; i++) {
          const x = view.getFloat32(base + i * stride, true);
          const y = view.getFloat32(base + i * stride + 4, true);
          const r = Math.hypot(x, y);
          if (r < minR) minR = r;
        }
        expect(minR).toBeGreaterThanOrEqual(266);
      }
    }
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

  it('validates all 6 hero architecture GLBs stay within mesh budget with WebP PBR+AO textures and zero Draco', async () => {
    const heroKeys = [
      'palace_classical',
      'cloudgate_temple',
      'village_cluster',
      'citadel_ring',
      'bay_terrace_city',
      'valley_castle',
    ];
    let totalPrimitives = 0;

    for (const key of heroKeys) {
      const gltf = await readGlbJsonChunk(`../public/assets/models/${key}.glb`);
      const prims = (gltf.meshes ?? []).reduce(
        (acc: number, m: { primitives?: unknown[] }) => acc + (m.primitives?.length ?? 0),
        0
      );
      expect(prims).toBeGreaterThanOrEqual(2);
      expect(prims).toBeLessThanOrEqual(6);
      totalPrimitives += prims;

      const reqExt: string[] = gltf.extensionsRequired ?? [];
      expect(reqExt).not.toContain('KHR_draco_mesh_compression');

      const images: Array<{ mimeType?: string; uri?: string }> = gltf.images ?? [];
      expect(images.length).toBeGreaterThanOrEqual(2);
      for (const im of images) {
        expect(im.uri).toBeUndefined();
        expect(im.mimeType).toBe('image/webp');
      }

      const mats: Array<{
        name?: string;
        pbrMetallicRoughness?: { baseColorTexture?: unknown; metallicRoughnessTexture?: unknown };
        normalTexture?: unknown;
        occlusionTexture?: unknown;
      }> = gltf.materials ?? [];
      const primary = mats.find((m) => /^(Stone_|Hull_)/i.test(m.name ?? ''));
      expect(primary, `${key} missing primary PBR material`).toBeDefined();
      expect(primary!.pbrMetallicRoughness?.baseColorTexture).toBeDefined();
      expect(primary!.pbrMetallicRoughness?.metallicRoughnessTexture).toBeDefined();
      expect(primary!.normalTexture).toBeDefined();
      expect(primary!.occlusionTexture).toBeDefined();

      if (key === 'bay_terrace_city') {
        const posAccs = (gltf.meshes ?? []).flatMap(
          (m: { primitives?: Array<{ attributes?: { POSITION?: number } }> }) =>
            (m.primitives ?? []).map((p) => gltf.accessors?.[p.attributes?.POSITION ?? -1]).filter(Boolean)
        );
        const yMin = Math.min(...posAccs.map((a: { min: number[] }) => a.min[1]));
        expect(yMin).toBeLessThanOrEqual(-4.0);
      }

      if (key === 'citadel_ring') {
        const emissiveMat = (
          mats as Array<{ name?: string; emissiveFactor?: number[] }>
        ).find((m) => m.name === 'Emissive_CitadelRing');
        expect(emissiveMat?.emissiveFactor?.[1]).toBeGreaterThanOrEqual(0.8);
      }
    }

    expect(totalPrimitives).toBeGreaterThanOrEqual(6);
    expect(totalPrimitives).toBeLessThan(35);
  });

  it('traverses loaded GLB models to configure shadow flags and modulate WindowGlow_/Emissive_ materials', async () => {
    const palaceGlow = new THREE.MeshStandardMaterial({ name: 'WindowGlow_Palace', emissiveIntensity: 0 });
    const citadelGlow = new THREE.MeshStandardMaterial({ name: 'Emissive_CitadelRing', emissiveIntensity: 0.35 });
    const stoneMat = new THREE.MeshStandardMaterial({ name: 'Stone_Palace' });
    const recessMat = new THREE.MeshStandardMaterial({ name: 'Recess_Palace' });

    const palaceGroup = new THREE.Group();
    const stoneMesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), [stoneMat, recessMat]);
    const glowMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), palaceGlow);
    palaceGroup.add(stoneMesh, glowMesh);

    const citadelGroup = new THREE.Group();
    const citadelGlowMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), citadelGlow);
    citadelGroup.add(citadelGlowMesh);

    const registry = new AssetRegistry({
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            textures: {},
            models: {
              palace_classical: 'assets/models/palace_classical.glb',
              citadel_ring: 'assets/models/citadel_ring.glb',
            },
          }),
          { status: 200 }
        ),
      loadGltfFn: async (url) => (url.includes('palace') ? palaceGroup : citadelGroup),
    });

    await registry.loadManifest('assets/manifest.json');
    const arch = await createAllHeroArchitecture(registry);

    expect(stoneMesh.castShadow).toBe(true);
    expect(stoneMesh.receiveShadow).toBe(true);
    expect(glowMesh.castShadow).toBe(false);
    expect(glowMesh.receiveShadow).toBe(true);
    expect(citadelGlowMesh.castShadow).toBe(false);

    arch.updateEmissive(0.1);
    expect(palaceGlow.emissiveIntensity).toBe(0);
    expect(citadelGlow.emissiveIntensity).toBeCloseTo(0.25, 4);

    arch.updateEmissive(0.95);
    expect(palaceGlow.emissiveIntensity).toBeGreaterThan(1.5);
    expect(citadelGlow.emissiveIntensity).toBeGreaterThan(2.5);

    arch.updateEmissive(NaN);
    expect(Number.isFinite(palaceGlow.emissiveIntensity)).toBe(true);
    expect(Number.isFinite(citadelGlow.emissiveIntensity)).toBe(true);
    expect(() => arch.dispose()).not.toThrow();
  });

  it('verifies #11 Window Monolith sky-window passes Vista #11 sightline ray unobstructed while frame rays hit rock', async () => {
    const spec = 'node:fs/promises';
    const fs = (await import(/* @vite-ignore */ spec)) as NodeFs;
    const bytes = await fs.readFile(new URL('../public/assets/models/cliff_window_monolith.glb', import.meta.url));
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const jsonLen = view.getUint32(12, true);
    const gltf = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLen)));
    const binOff = 20 + jsonLen;
    const binStart = binOff + 8;

    const prim = gltf.meshes[0].primitives[0];
    const posAcc = gltf.accessors[prim.attributes.POSITION];
    const posBv = gltf.bufferViews[posAcc.bufferView];
    const posStride = posBv.byteStride ?? 12;
    const posBase = binStart + (posBv.byteOffset ?? 0) + (posAcc.byteOffset ?? 0);
    const positions = new Float32Array(posAcc.count * 3);
    for (let i = 0; i < posAcc.count; i++) {
      positions[i * 3] = view.getFloat32(posBase + i * posStride, true);
      positions[i * 3 + 1] = view.getFloat32(posBase + i * posStride + 4, true);
      positions[i * 3 + 2] = view.getFloat32(posBase + i * posStride + 8, true);
    }

    const idxAcc = gltf.accessors[prim.indices];
    const idxBv = gltf.bufferViews[idxAcc.bufferView];
    const idxBase = binStart + (idxBv.byteOffset ?? 0) + (idxAcc.byteOffset ?? 0);
    const indices = new Uint32Array(idxAcc.count);
    const isU32 = idxAcc.componentType === 5125;
    for (let i = 0; i < idxAcc.count; i++) {
      indices[i] = isU32 ? view.getUint32(idxBase + i * 4, true) : view.getUint16(idxBase + i * 2, true);
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geom.setIndex(new THREE.BufferAttribute(indices, 1));
    geom.computeBoundingBox();
    geom.computeBoundingSphere();

    const mesh = new THREE.Mesh(geom, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    mesh.position.set(1800, 75, -250);
    mesh.rotation.set(0, -0.72, 0);
    mesh.updateMatrixWorld(true);

    const origin = new THREE.Vector3(1350, 84, 160);
    const target = new THREE.Vector3(1820, 290, -280);
    const raycaster = new THREE.Raycaster();

    raycaster.set(origin, target.clone().sub(origin).normalize());
    expect(raycaster.intersectObject(mesh, false)).toHaveLength(0);

    for (const [dx, dy, dz] of [
      [0, 115, 0],
      [0, -115, 0],
      [-95, 0, -95],
      [95, 0, 95],
    ]) {
      const frameTarget = new THREE.Vector3(target.x + dx, target.y + dy, target.z + dz);
      raycaster.set(origin, frameTarget.sub(origin).normalize());
      expect(raycaster.intersectObject(mesh, false).length).toBeGreaterThan(0);
    }

    geom.dispose();
    (mesh.material as THREE.Material).dispose();
  });
});
