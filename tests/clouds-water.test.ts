import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CLOUD_FORMATIONS, createNoise3DTexture } from '../src/engine/clouds';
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
  });
});
