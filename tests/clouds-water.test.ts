import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import {
  CLOUD_FORMATIONS,
  cloudShadowUniforms,
  createNoise3DTexture,
  createVolumetricCloudSystem,
  sampleCloudShadow,
} from '../src/engine/clouds';
import { createHydrologyWaterSystem } from '../src/geometry/water';
import { createProceduralFallbackTexture } from '../src/assets/registry';

describe('Aurora World volumetric clouds and hydrological water/waterfalls', () => {
  it('generates a seamless 3D noise texture with rich cloud density variance', () => {
    const tex = createNoise3DTexture(32);
    expect(tex).toBeInstanceOf(THREE.Data3DTexture);
    expect(tex.format).toBe(THREE.RedFormat);
    expect(tex.wrapS).toBe(THREE.RepeatWrapping);

    const data = tex.image.data as Uint8Array;
    let min = 255;
    let max = 0;
    for (let i = 0; i < data.length; i += 17) {
      if (data[i] < min) min = data[i];
      if (data[i] > max) max = data[i];
    }
    expect(max - min).toBeGreaterThan(60);
  });

  it('defines all 8 landmark analytical cloud formations with valid finite bounds', () => {
    expect(CLOUD_FORMATIONS).toHaveLength(8);
    const ids = CLOUD_FORMATIONS.map((c) => c.landmarkId);
    expect(ids).toEqual([1, 2, 3, 6, 7, 8, 9, 11]);
    for (const c of CLOUD_FORMATIONS) {
      expect(c.radius).toBeGreaterThan(50);
      expect(Number.isFinite(c.center[0])).toBe(true);
      expect(Number.isFinite(c.center[1])).toBe(true);
      expect(Number.isFinite(c.center[2])).toBe(true);
    }
  });

  it('builds planar lakes/bay, flowing rivers, and waterfalls within draw-call budget', () => {
    const normalMap = createProceduralFallbackTexture('water_normal', 64);
    const water = createHydrologyWaterSystem(normalMap);

    let meshCount = 0;
    water.group.traverse((obj: THREE.Object3D) => {
      if ((obj as THREE.Mesh).isMesh) meshCount += 1;
    });

    expect(meshCount).toBeGreaterThanOrEqual(8);
    expect(meshCount).toBeLessThan(26);
    expect(() => water.update(1.5, new THREE.Vector3(0, 1, 0), 0.2)).not.toThrow();
    water.dispose();
  });

  it('renders >= 1,500 oriented volumetric cumulus billows across all 8 formations with zero ghostly shells', () => {
    const clouds = createVolumetricCloudSystem('balanced');
    expect(clouds.instancedMesh).toBeInstanceOf(THREE.InstancedMesh);
    expect(clouds.instancedMesh.count).toBeGreaterThanOrEqual(1500);

    clouds.setQuality('high');
    expect(clouds.instancedMesh.count).toBeGreaterThanOrEqual(1500);
    clouds.setQuality('ultra');
    expect(clouds.instancedMesh.count).toBeGreaterThanOrEqual(1500);
    clouds.setQuality('balanced');

    const centerAttr = clouds.instancedMesh.geometry.getAttribute('aCloudCenter');
    const paramsAttr = clouds.instancedMesh.geometry.getAttribute('aCloudParams');
    const motionAttr = clouds.instancedMesh.geometry.getAttribute('aCloudMotion');
    const groundAttr = clouds.instancedMesh.geometry.getAttribute('aCloudGround');
    expect(centerAttr?.itemSize).toBe(4);
    expect(paramsAttr?.itemSize).toBe(4);
    expect(motionAttr?.itemSize).toBe(4);
    expect(groundAttr?.itemSize).toBe(1);
    for (let i = 0; i < clouds.instancedMesh.count; i++) {
      expect(Number.isFinite(groundAttr.getX(i))).toBe(true);
    }

    // Confirm zero legacy displaced shell geometries remain
    let instancedCount = 0;
    let nonInstancedMeshes = 0;
    clouds.formationsGroup.traverse((obj: THREE.Object3D) => {
      if ((obj as THREE.InstancedMesh).isInstancedMesh) {
        instancedCount += 1;
      } else if ((obj as THREE.Mesh).isMesh) {
        nonInstancedMeshes += 1;
      }
    });
    expect(instancedCount).toBe(1);
    expect(nonInstancedMeshes).toBe(0);

    // Confirm all 8 CLOUD_FORMATIONS regions contain nearby billows in balanced preset
    for (const f of CLOUD_FORMATIONS) {
      let nearby = 0;
      for (let i = 0; i < clouds.instancedMesh.count; i++) {
        const dx = centerAttr.getX(i) - f.center[0];
        const dy = centerAttr.getY(i) - f.center[1];
        const dz = centerAttr.getZ(i) - f.center[2];
        if (Math.hypot(dx, dy, dz) <= f.radius * 1.4) {
          nearby += 1;
        }
      }
      expect(nearby, `Expected billows near formation #${f.landmarkId}`).toBeGreaterThanOrEqual(12);
    }

    // Confirm M5 cloud shadow uniforms & TSL helper
    expect(cloudShadowUniforms.uCloudShadowStrength).toBeDefined();
    expect(typeof sampleCloudShadow).toBe('function');

    const cam = new THREE.PerspectiveCamera(58, 1.77, 1, 10000);
    for (const phase of [0, 0.5, 1.0]) {
      expect(() => clouds.update(cam, 2.5, new THREE.Vector3(0.4, 0.7, 0.5).normalize(), phase)).not.toThrow();
    }
    const instDisposeSpy = vi.spyOn(clouds.instancedMesh, 'dispose');
    expect(() => clouds.dispose()).not.toThrow();
    expect(instDisposeSpy).toHaveBeenCalledTimes(1);
  });

  it('upgrades glacial lakes, rapids, multi-layered waterfalls, and instanced mist plumes without mist spheres', () => {
    const normalMap = createProceduralFallbackTexture('water_normal', 64);
    const water = createHydrologyWaterSystem(normalMap);

    let meshCount = 0;
    let sphereMistCount = 0;
    let mistPlumesMesh: THREE.InstancedMesh | null = null;
    let plungeFoamMesh: THREE.InstancedMesh | null = null;
    const lakeMeshes: THREE.Mesh[] = [];
    const riverMeshes: THREE.Mesh[] = [];
    const waterfallMeshes: THREE.Mesh[] = [];

    water.group.traverse((obj: THREE.Object3D) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      meshCount += 1;
      if (mesh.geometry instanceof THREE.SphereGeometry) {
        sphereMistCount += 1;
      }
      if (mesh.name === 'WaterfallMistPlumes') {
        mistPlumesMesh = mesh as THREE.InstancedMesh;
      } else if (mesh.name === 'WaterfallPlungeFoam') {
        plungeFoamMesh = mesh as THREE.InstancedMesh;
      } else if (mesh.name.startsWith('Lake_')) {
        lakeMeshes.push(mesh);
      } else if (mesh.name.startsWith('River_')) {
        riverMeshes.push(mesh);
      } else if (mesh.name.startsWith('Waterfall_')) {
        waterfallMeshes.push(mesh);
      }
    });

    expect(meshCount).toBeGreaterThanOrEqual(8);
    expect(meshCount).toBeLessThan(26);
    expect(sphereMistCount).toBe(0);
    expect(mistPlumesMesh).toBeInstanceOf(THREE.InstancedMesh);
    expect(mistPlumesMesh!.count).toBeGreaterThanOrEqual(120);
    expect(plungeFoamMesh).toBeInstanceOf(THREE.InstancedMesh);
    expect(plungeFoamMesh!.count).toBe(8);
    expect(lakeMeshes).toHaveLength(5);
    expect(riverMeshes).toHaveLength(3);
    expect(waterfallMeshes).toHaveLength(8);

    // Check baked shoreline depth & slope attributes on lakes
    for (const lakeMesh of lakeMeshes) {
      const meta = lakeMesh.geometry.getAttribute('aWaterMeta');
      expect(meta?.itemSize).toBe(4);
      let maxDepth = -Infinity;
      let minDepth = Infinity;
      for (let i = 0; i < meta.count; i++) {
        const d = meta.getX(i);
        expect(Number.isFinite(d)).toBe(true);
        if (d > maxDepth) maxDepth = d;
        if (d < minDepth) minDepth = d;
      }
      expect(maxDepth).toBeGreaterThan(4);
      expect(minDepth).toBeLessThan(1.5);
    }

    // Check main_spine rapids intensity peaks in upper #10 canyon vs gentle lower outflow
    const mainRiver = riverMeshes.find((m) => m.name === 'River_main_spine')!;
    const riverMeta = mainRiver.geometry.getAttribute('aWaterMeta');
    expect(riverMeta?.itemSize).toBe(4);
    let upperMaxRapids = 0;
    let lowerAvgRapids = 0;
    let lowerCount = 0;
    const splitIdx = Math.floor(riverMeta.count * 0.48);
    const tailStart = Math.floor(riverMeta.count * 0.72);
    for (let i = 0; i < riverMeta.count; i++) {
      const rapids = riverMeta.getW(i);
      expect(Number.isFinite(rapids)).toBe(true);
      if (i < splitIdx && rapids > upperMaxRapids) {
        upperMaxRapids = rapids;
      }
      if (i >= tailStart) {
        lowerAvgRapids += rapids;
        lowerCount += 1;
      }
    }
    lowerAvgRapids /= Math.max(lowerCount, 1);
    expect(upperMaxRapids).toBeGreaterThan(0.25);
    expect(upperMaxRapids).toBeGreaterThan(lowerAvgRapids + 0.15);

    // Check multi-layer waterfalls carry aCascadeMeta with both layer 0 & layer 1
    for (const wfMesh of waterfallMeshes) {
      const cMeta = wfMesh.geometry.getAttribute('aCascadeMeta');
      expect(cMeta?.itemSize).toBe(2);
      let hasLayer0 = false;
      let hasLayer1 = false;
      for (let i = 0; i < cMeta.count; i++) {
        const lyr = cMeta.getX(i);
        if (lyr === 0) hasLayer0 = true;
        if (lyr === 1) hasLayer1 = true;
      }
      expect(hasLayer0).toBe(true);
      expect(hasLayer1).toBe(true);
    }

    for (const phase of [0, 0.5, 1.0]) {
      expect(() => water.update(3.2, new THREE.Vector3(0.3, 0.75, 0.5).normalize(), phase)).not.toThrow();
    }
    const instSpies: ReturnType<typeof vi.spyOn>[] = [];
    water.group.traverse((obj: THREE.Object3D) => {
      if ((obj as THREE.InstancedMesh).isInstancedMesh) {
        instSpies.push(vi.spyOn(obj as THREE.InstancedMesh, 'dispose'));
      }
    });
    expect(instSpies.length).toBeGreaterThanOrEqual(2);
    expect(() => water.dispose()).not.toThrow();
    for (const spy of instSpies) {
      expect(spy).toHaveBeenCalledTimes(1);
    }
  });
});
