import * as THREE from 'three/webgpu';
import { cameraViewMatrix, normalWorldGeometry, positionWorld, vec3 } from 'three/tsl';
import { describe, expect, it } from 'vitest';
import { AssetRegistry } from '../src/assets/registry';
import { sampleCloudShadow } from '../src/engine/clouds';
import {
  BIPLANAR_AXIS_THRESHOLD,
  buildBiplanarBasis,
  createHorizonRingMaterial,
  createLimestoneNodeMaterial,
  createTerrainNodeMaterial,
  sampleContactDarkening,
} from '../src/materials/terrainMaterial';

function collectTslNodes(roots: Array<unknown>): {
  nodes: unknown[];
  textureNodes: Array<{ value: THREE.Texture; gradNode?: unknown }>;
  shaderNodes: Set<unknown>;
  hasNormalMapNode: boolean;
  hasTextureInsideConditional: boolean;
} {
  const visited = new WeakSet<object>();
  const nodes: unknown[] = [];
  const textureNodes: Array<{ value: THREE.Texture; gradNode?: unknown }> = [];
  const shaderNodes = new Set<unknown>();
  let hasNormalMapNode = false;
  let hasTextureInsideConditional = false;

  const visit = (val: unknown, insideConditional = false) => {
    if (!val || typeof val !== 'object') return;
    if (val instanceof THREE.Texture) return;
    if (visited.has(val)) return;
    visited.add(val);

    if (Array.isArray(val)) {
      for (const item of val) visit(item, insideConditional);
      return;
    }

    const rec = val as Record<string, unknown>;
    const isCond = val.constructor?.name === 'ConditionalNode';
    if (rec.isNode) {
      nodes.push(val);
      if (rec.isTextureNode) {
        if (insideConditional) hasTextureInsideConditional = true;
        textureNodes.push({
          value: (rec._value ?? rec.value) as THREE.Texture,
          gradNode: rec.gradNode,
        });
      }
      if (rec.isNormalMapNode || val.constructor?.name === 'NormalMapNode') {
        hasNormalMapNode = true;
      }
      if (rec.shaderNode) {
        shaderNodes.add(rec.shaderNode);
      }
    }

    for (const key of Object.keys(rec)) {
      if (
        key === 'parents' ||
        key === '_inspectorNode' ||
        key === 'stackTrace' ||
        key === 'referenceNode'
      ) {
        continue;
      }
      const nextInside = insideConditional || (isCond && (key === 'ifNode' || key === 'elseNode'));
      visit(rec[key], nextInside);
    }
  };

  for (const r of roots) visit(r, false);
  return { nodes, textureNodes, shaderNodes, hasNormalMapNode, hasTextureInsideConditional };
}

function getShaderNodeRef(fnNode: unknown): unknown {
  const rec = fnNode as { shaderNode?: unknown };
  if (rec.shaderNode) return rec.shaderNode;
  const call = (fnNode as (arg: unknown) => { shaderNode?: unknown })(positionWorld.xz);
  return call.shaderNode;
}

describe('M5 Full TSL PBR Terrain, Limestone & Horizon Ring Materials', () => {
  it('loads all 9 PBR maps + waterNormal with proper SRGBColorSpace / NoColorSpace settings', async () => {
    const registry = new AssetRegistry({
      fetchFn: async () => new Response(JSON.stringify({ textures: {}, models: {} })),
    });
    const pbrMaps = await registry.loadPbrTextures();

    expect(pbrMaps.rock.albedo.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(pbrMaps.grass.albedo.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(pbrMaps.snow.albedo.colorSpace).toBe(THREE.SRGBColorSpace);

    expect(pbrMaps.rock.normal.colorSpace).toBe(THREE.NoColorSpace);
    expect(pbrMaps.rock.roughness.colorSpace).toBe(THREE.NoColorSpace);
    expect(pbrMaps.grass.normal.colorSpace).toBe(THREE.NoColorSpace);
    expect(pbrMaps.grass.roughness.colorSpace).toBe(THREE.NoColorSpace);
    expect(pbrMaps.snow.normal.colorSpace).toBe(THREE.NoColorSpace);
    expect(pbrMaps.snow.roughness.colorSpace).toBe(THREE.NoColorSpace);
    expect(pbrMaps.waterNormal.colorSpace).toBe(THREE.NoColorSpace);
  });

  it('wires all 9 PBR maps within <= 12 unconditional fetches/pixel using normalWorldGeometry & transformNormalByViewMatrix', async () => {
    const registry = new AssetRegistry({
      fetchFn: async () => new Response(JSON.stringify({ textures: {}, models: {} })),
    });
    const pbrMaps = await registry.loadPbrTextures();

    const terrainMat = createTerrainNodeMaterial(pbrMaps);
    expect(terrainMat.colorNode).toBeTruthy();
    expect(terrainMat.roughnessNode).toBeTruthy();
    expect(terrainMat.normalNode).toBeTruthy();

    const terrainGraph = collectTslNodes([
      terrainMat.colorNode,
      terrainMat.roughnessNode,
      terrainMat.normalNode,
    ]);

    // Strictly <= 12 unconditional texture fetches/pixel (6 rock biplanar + 3 grass + 3 snow)
    expect(terrainGraph.textureNodes.length).toBeLessThanOrEqual(12);
    expect(terrainGraph.textureNodes.length).toBe(12);
    expect(terrainGraph.hasNormalMapNode).toBe(false);
    expect(terrainGraph.hasTextureInsideConditional).toBe(false);

    const boundTextures = new Set(terrainGraph.textureNodes.map((t) => t.value));
    for (const tex of [
      pbrMaps.rock.albedo,
      pbrMaps.rock.normal,
      pbrMaps.rock.roughness,
      pbrMaps.grass.albedo,
      pbrMaps.grass.normal,
      pbrMaps.grass.roughness,
      pbrMaps.snow.albedo,
      pbrMaps.snow.normal,
      pbrMaps.snow.roughness,
    ]) {
      expect(boundTextures.has(tex)).toBe(true);
    }

    // Rock biplanar taps must use explicit .grad() derivatives
    const rockBiplanarTaps = terrainGraph.textureNodes.filter(
      (t) =>
        t.value === pbrMaps.rock.albedo ||
        t.value === pbrMaps.rock.normal ||
        t.value === pbrMaps.rock.roughness
    );
    expect(rockBiplanarTaps).toHaveLength(6);
    for (const tap of rockBiplanarTaps) {
      expect(tap.gradNode).toBeTruthy();
    }

    // Normal graph uses normalWorldGeometry + cameraViewMatrix + cloud shadows + contact darkening
    const normalGraph = collectTslNodes([terrainMat.normalNode]);
    expect(normalGraph.nodes).toContain(cameraViewMatrix);
    expect(normalGraph.shaderNodes.has((normalWorldGeometry as unknown as { shaderNode?: unknown }).shaderNode)).toBe(true);

    const cloudShaderRef = getShaderNodeRef(sampleCloudShadow);
    const contactShaderRef = getShaderNodeRef(sampleContactDarkening);
    expect(terrainGraph.shaderNodes.has(cloudShaderRef)).toBe(true);
    expect(terrainGraph.shaderNodes.has(contactShaderRef)).toBe(true);

    terrainMat.dispose();
  });

  it('wires limestone (<= 9 fetches) and horizon ring (<= 6 fetches) with PBR normalNode, roughnessNode & cloud shadows', async () => {
    const registry = new AssetRegistry({
      fetchFn: async () => new Response(JSON.stringify({ textures: {}, models: {} })),
    });
    const pbrMaps = await registry.loadPbrTextures();

    const limestoneMat = createLimestoneNodeMaterial(pbrMaps);
    const horizonMat = createHorizonRingMaterial(pbrMaps);

    expect(limestoneMat.colorNode).toBeTruthy();
    expect(limestoneMat.roughnessNode).toBeTruthy();
    expect(limestoneMat.normalNode).toBeTruthy();

    expect(horizonMat.colorNode).toBeTruthy();
    expect(horizonMat.roughnessNode).toBeTruthy();
    expect(horizonMat.normalNode).toBeTruthy();

    const limestoneGraph = collectTslNodes([
      limestoneMat.colorNode,
      limestoneMat.roughnessNode,
      limestoneMat.normalNode,
    ]);
    const horizonGraph = collectTslNodes([
      horizonMat.colorNode,
      horizonMat.roughnessNode,
      horizonMat.normalNode,
    ]);

    expect(limestoneGraph.textureNodes.length).toBeLessThanOrEqual(9);
    expect(horizonGraph.textureNodes.length).toBeLessThanOrEqual(6);
    expect(limestoneGraph.hasNormalMapNode).toBe(false);
    expect(horizonGraph.hasNormalMapNode).toBe(false);
    expect(limestoneGraph.hasTextureInsideConditional).toBe(false);
    expect(horizonGraph.hasTextureInsideConditional).toBe(false);

    const cloudShaderRef = getShaderNodeRef(sampleCloudShadow);
    const contactShaderRef = getShaderNodeRef(sampleContactDarkening);
    expect(limestoneGraph.shaderNodes.has(cloudShaderRef)).toBe(true);
    expect(limestoneGraph.shaderNodes.has(contactShaderRef)).toBe(true);
    expect(horizonGraph.shaderNodes.has(cloudShaderRef)).toBe(true);

    limestoneMat.dispose();
    horizonMat.dispose();
  });

  it('keeps buildBiplanarBasis well-conditioned on (+-1,+-1,+-1)/sqrt(3) diagonal cliff normals', () => {
    const invSqrt3 = 1 / Math.sqrt(3);
    expect(BIPLANAR_AXIS_THRESHOLD).toBeLessThan(invSqrt3);

    const wRaw = invSqrt3 - BIPLANAR_AXIS_THRESHOLD;
    const wSum = wRaw + wRaw;
    expect(wSum).toBeGreaterThan(0.3);
    expect(wRaw / wSum).toBeCloseTo(0.5, 6);

    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const basis = buildBiplanarBasis(
            positionWorld,
            vec3(sx * invSqrt3, sy * invSqrt3, sz * invSqrt3),
            0.045
          );
          expect(basis.uv0).toBeTruthy();
          expect(basis.uv1).toBeTruthy();
          expect(basis.bw0).toBeTruthy();
          expect(basis.bw1).toBeTruthy();
          expect(basis.uv0).not.toBe(basis.uv1);
        }
      }
    }
  });
});
