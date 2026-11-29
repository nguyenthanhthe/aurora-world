import * as THREE from 'three/webgpu';
import { float, normalView, positionViewDirection, smoothstep, uniform, uv, vec3 } from 'three/tsl';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { passageChannelCenterX, sampleGerstnerWave } from './waves';

export interface PassageVesselHandle {
  root: THREE.Group;
  position: THREE.Vector3;
  forward: THREE.Vector3;
  voyageZ: number;
  setLightsIntensity: (vesselScale: number, searchlightScale: number) => void;
  setVoyageZ: (z: number) => void;
  update: (elapsed: number, dt: number, waveAmp: number, speed: number, paused: boolean) => void;
  dispose: () => void;
}

const VOYAGE_START_Z = 105;
const VOYAGE_END_Z = -235;

/**
 * Pass 4 High-Resolution 1024x1024 Weathered Maritime Steel PBR Textures:
 * - Fine, realistic welded naval steel plate seams & subtle tonal variance (+/- 10,
 *   eliminating Pass 3's chunky low-res noise squares!)
 * - Crisp micro-rivet bands, vertical rain/salt streaks & brushed steel specular breakup.
 */
function createWeatheredSteelTextures(): {
  albedo: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
} {
  const size = 1024;
  const colCanvas = document.createElement('canvas');
  const roughCanvas = document.createElement('canvas');
  const bumpCanvas = document.createElement('canvas');
  colCanvas.width = roughCanvas.width = bumpCanvas.width = size;
  colCanvas.height = roughCanvas.height = bumpCanvas.height = size;

  const cCtx = colCanvas.getContext('2d')!;
  const rCtx = roughCanvas.getContext('2d')!;
  const bCtx = bumpCanvas.getContext('2d')!;

  cCtx.fillStyle = '#d8dee4';
  cCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#888888';
  rCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  let s = 90210;
  const rnd = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };

  // Fine welded naval steel hull plates (subtle realistic tonal variance, zero boxy checkerboards!)
  const rows = 12;
  const cols = 6;
  const rh = size / rows;
  const cw = size / cols;
  for (let r = 0; r < rows; r++) {
    const offset = (r % 2) * (cw * 0.5);
    for (let c = -1; c <= cols; c++) {
      const px = c * cw + offset;
      const py = r * rh;
      const shade = Math.round(212 + (rnd() - 0.5) * 18);
      cCtx.fillStyle = `rgb(${shade}, ${shade + 3}, ${shade + 6})`;
      cCtx.fillRect(px + 1, py + 1, cw - 2, rh - 2);

      const roughV = Math.round(126 + (rnd() - 0.5) * 32);
      rCtx.fillStyle = `rgb(${roughV}, ${roughV}, ${roughV})`;
      rCtx.fillRect(px + 1, py + 1, cw - 2, rh - 2);

      // Hairline welded seam + subtle bump ridge
      cCtx.strokeStyle = 'rgba(32, 38, 44, 0.36)';
      cCtx.lineWidth = 1.5;
      cCtx.strokeRect(px, py, cw, rh);

      bCtx.strokeStyle = '#525252';
      bCtx.lineWidth = 1.5;
      bCtx.strokeRect(px, py, cw, rh);

      // Subtle micro-rivets along horizontal plate seam
      for (let rx = px + 10; rx < px + cw - 6; rx += 14) {
        bCtx.fillStyle = '#a8a8a8';
        bCtx.fillRect(rx, py + 4, 2, 2);
      }
    }
  }

  // Subtle vertical rain-wash drips & rust/salt streaks from scuppers & bolts
  for (let i = 0; i < 240; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const len = 24 + rnd() * 130;
    const w = 1 + rnd() * 2.2;
    const isRust = rnd() < 0.24;
    const grad = cCtx.createLinearGradient(x, y, x, y + len);
    if (isRust) {
      grad.addColorStop(0, 'rgba(98, 54, 34, 0.24)');
      grad.addColorStop(1, 'rgba(98, 54, 34, 0)');
    } else {
      grad.addColorStop(0, 'rgba(20, 26, 32, 0.22)');
      grad.addColorStop(1, 'rgba(20, 26, 32, 0)');
    }
    cCtx.fillStyle = grad;
    cCtx.fillRect(x, y, w, len);

    // Glossy rain-wet vertical run in roughness map
    const rGrad = rCtx.createLinearGradient(x, y, x, y + len);
    rGrad.addColorStop(0, 'rgba(54, 54, 54, 0.42)');
    rGrad.addColorStop(1, 'rgba(54, 54, 54, 0)');
    rCtx.fillStyle = rGrad;
    rCtx.fillRect(x, y, w * 1.4, len);
  }

  // Fine brushed maritime steel grain
  for (let i = 0; i < 2600; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const v = rnd() < 0.5 ? 28 : 232;
    cCtx.fillStyle = `rgba(${v},${v},${v},0.04)`;
    cCtx.fillRect(x, y, 2, 1);
    bCtx.fillStyle = `rgba(${v},${v},${v},0.08)`;
    bCtx.fillRect(x, y, 2, 1);
  }

  const setup = (canvas: HTMLCanvasElement, isColor: boolean) => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1, 1);
    tex.anisotropy = 8;
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  return {
    albedo: setup(colCanvas, true),
    roughness: setup(roughCanvas, false),
    bump: setup(bumpCanvas, false),
  };
}

/**
 * Pass 4 Cinema Expedition Vessel Controller:
 * - Always assigns uniform world-scale box-projected UVs (fixing Pass 3's stretched
 *   per-face cabin UVs!) paired with crisp 1024^2 weathered naval steel PBR maps.
 * - Realistic grazing wet-steel sheen on bow hull & superstructure (no flat black slab!)
 * - Soft dim amber cabin interior glass glow (no white eyeball dots!) & ultra-tight
 *   nav point lights (1.15m range, 0.55 intensity -> ZERO green/red cabin wall smears!)
 */
export function createPassageVessel(vesselGltf: GLTF): PassageVesselHandle {
  const root = new THREE.Group();
  root.name = 'AuroraPassageVessel';

  const steelTex = createWeatheredSteelTextures();
  const model = vesselGltf.scene.clone(true);
  let radarScanner: THREE.Object3D | null = null;

  model.traverse((node) => {
    if (node.name === 'RadarScanner') {
      radarScanner = node;
    }
    if (node instanceof THREE.Mesh) {
      node.castShadow = true;
      node.receiveShadow = true;

      // Always write crisp, uniform world-meter box UVs so plates tile cleanly at true scale!
      const geom = node.geometry;
      if (geom.attributes.position) {
        const pos = geom.attributes.position as THREE.BufferAttribute;
        const nrm = geom.attributes.normal as THREE.BufferAttribute | undefined;
        const uvs = new Float32Array(pos.count * 2);
        const tilePerMeter = 0.24;
        for (let i = 0; i < pos.count; i++) {
          const x = pos.getX(i);
          const y = pos.getY(i);
          const z = pos.getZ(i);
          const ny = nrm ? Math.abs(nrm.getY(i)) : 0;
          const nx = nrm ? Math.abs(nrm.getX(i)) : 0;
          if (ny > 0.65) {
            uvs[i * 2] = x * tilePerMeter;
            uvs[i * 2 + 1] = z * tilePerMeter;
          } else if (nx > 0.65) {
            uvs[i * 2] = z * tilePerMeter;
            uvs[i * 2 + 1] = y * tilePerMeter;
          } else {
            uvs[i * 2] = x * tilePerMeter;
            uvs[i * 2 + 1] = y * tilePerMeter;
          }
        }
        geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      }

      const mats = Array.isArray(node.material) ? node.material : [node.material];
      for (const m of mats) {
        if (m instanceof THREE.MeshStandardMaterial) {
          if (m.name === 'HullSteel') {
            m.color.setHex(0x252e38);
            m.roughness = 0.50;
            m.metalness = 0.48;
            m.map = steelTex.albedo;
            m.roughnessMap = steelTex.roughness;
            m.bumpMap = steelTex.bump;
            m.bumpScale = 0.028;
            m.envMapIntensity = 0.72;
            m.needsUpdate = true;
          } else if (m.name === 'Superstructure' || m.name === 'SteelDeck' || m.name === 'TrimMetal') {
            m.map = steelTex.albedo;
            m.roughnessMap = steelTex.roughness;
            m.bumpMap = steelTex.bump;
            m.bumpScale = m.name === 'SteelDeck' ? 0.036 : 0.022;
            if (m.name === 'Superstructure') {
              m.color.setHex(0x2f3842);
              m.roughness = 0.56;
              m.metalness = 0.40;
              m.envMapIntensity = 0.62;
            }
            m.needsUpdate = true;
          } else if (m.name === 'BridgeGlass') {
            m.color.setHex(0x060c12);
            m.roughness = 0.07;
            m.metalness = 0.34;
            m.emissive.setHex(0x4a2a10);
            m.emissiveIntensity = 0.22;
            m.envMapIntensity = 0.95;
            m.needsUpdate = true;
          } else if (m.name === 'EmitWarm') {
            // Warm dim amber bridge interior glow (kills bright pinpoint white "eyeball" dots!)
            m.color.setHex(0x26160a);
            m.emissive.setHex(0xd0843c);
            m.emissiveIntensity = 0.55;
            m.needsUpdate = true;
          }
        }
      }
    }
  });
  root.add(model);

  // Subtle hooded warm deck work-lights (ZERO circular wall hotspots!)
  const aftFloodLight = new THREE.PointLight(0xffcf94, 4.4, 10.0, 2.3);
  aftFloodLight.position.set(0, 7.2, 4.4);
  root.add(aftFloodLight);

  const foreDeckLight = new THREE.PointLight(0xffd9a8, 2.0, 7.0, 2.5);
  foreDeckLight.position.set(0, 5.9, -9.4);
  root.add(foreDeckLight);

  // Ultra-tight port RED & starboard GREEN nav glints (1.15m range -> ZERO neon cabin haze!)
  const portRedLight = new THREE.PointLight(0xff1e2d, 0.55, 1.15, 2.6);
  portRedLight.position.set(-4.05, 7.15, -5.25);
  root.add(portRedLight);

  const stbdGreenLight = new THREE.PointLight(0x16ff7e, 0.55, 1.15, 2.6);
  stbdGreenLight.position.set(4.05, 7.15, -5.25);
  root.add(stbdGreenLight);

  // Forward bow searchlight + Fresnel-softened volumetric mist cone
  const searchTarget = new THREE.Object3D();
  searchTarget.position.set(0, -1.8, -125);
  root.add(searchTarget);

  const searchLight = new THREE.SpotLight(0xd8ecff, 75, 175, Math.PI * 0.13, 0.75, 1.5);
  searchLight.position.set(0, 9.5, -6.4);
  searchLight.target = searchTarget;
  root.add(searchLight);

  const beamGeom = new THREE.ConeGeometry(12, 88, 28, 1, true);
  beamGeom.translate(0, -44, 0);
  beamGeom.rotateX(Math.PI / 2);

  const uBeamOpacity = uniform(0.028);
  const beamMat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  const bUv = uv();
  const edgeSoft = normalView.normalize().dot(positionViewDirection.normalize()).abs().pow(3.6);
  const alongFade = smoothstep(0.0, 0.14, float(1.0).sub(bUv.y)).mul(bUv.y.pow(1.75));
  beamMat.colorNode = vec3(0.74, 0.86, 1.0);
  beamMat.opacityNode = edgeSoft.mul(alongFade).mul(uBeamOpacity);

  const beamCone = new THREE.Mesh(beamGeom, beamMat);
  beamCone.position.set(0, 9.45, -6.5);
  beamCone.rotation.x = -0.055;
  root.add(beamCone);

  const position = new THREE.Vector3(passageChannelCenterX(22.0), 0, 22.0);
  const forward = new THREE.Vector3(0, 0, -1);

  let voyageZ = 22.0;
  let smoothY = 0;
  let smoothPitch = 0;
  let smoothRoll = 0;
  let smoothYaw = 0;

  const setLightsIntensity = (vesselScale: number, searchlightScale: number) => {
    const vs = Number.isFinite(vesselScale) ? Math.max(0, vesselScale) : 1;
    const ss = Number.isFinite(searchlightScale) ? Math.max(0, searchlightScale) : 0.26;
    aftFloodLight.intensity = 4.4 * vs;
    foreDeckLight.intensity = 2.0 * vs;
    portRedLight.intensity = 0.55 * vs;
    stbdGreenLight.intensity = 0.55 * vs;
    searchLight.intensity = 82 * ss;
    uBeamOpacity.value = Math.min(0.08, 0.048 * ss);
    beamCone.visible = ss > 0.1;
  };

  const setVoyageZ = (z: number) => {
    if (!Number.isFinite(z)) return;
    voyageZ = Math.max(VOYAGE_END_Z, Math.min(VOYAGE_START_Z, z));
    const cx = passageChannelCenterX(voyageZ);
    const cxAhead = passageChannelCenterX(voyageZ - 18.0);
    smoothYaw = Math.atan2(cx - cxAhead, 18.0);
    position.set(cx, smoothY, voyageZ);
    root.position.copy(position);
    root.rotation.set(smoothPitch, smoothYaw, smoothRoll, 'YXZ');
  };

  const update = (
    elapsed: number,
    dt: number,
    waveAmp: number,
    speed: number,
    paused: boolean
  ) => {
    const safeDt = Number.isFinite(dt) ? Math.min(0.05, Math.max(0, dt)) : 0.016;
    if (!paused) {
      voyageZ -= speed * safeDt * 6.8;
      if (voyageZ < VOYAGE_END_Z) {
        voyageZ = VOYAGE_START_Z;
      }
    }

    const cx = passageChannelCenterX(voyageZ);
    const cxAhead = passageChannelCenterX(voyageZ - 20.0);
    const targetYaw = Math.atan2(cx - cxAhead, 20.0);
    const damp = 1.0 - Math.exp(-safeDt * 4.2);
    smoothYaw += (targetYaw - smoothYaw) * damp;

    const sinY = Math.sin(smoothYaw);
    const cosY = Math.cos(smoothYaw);
    forward.set(-sinY, 0, -cosY).normalize();
    const rightX = cosY;
    const rightZ = -sinY;

    const bowW = sampleGerstnerWave(cx + forward.x * 11.5, voyageZ + forward.z * 11.5, elapsed, waveAmp);
    const sternW = sampleGerstnerWave(cx - forward.x * 11.5, voyageZ - forward.z * 11.5, elapsed, waveAmp);
    const portW = sampleGerstnerWave(cx - rightX * 3.8, voyageZ - rightZ * 3.8, elapsed, waveAmp);
    const stbdW = sampleGerstnerWave(cx + rightX * 3.8, voyageZ + rightZ * 3.8, elapsed, waveAmp);

    const targetY = (bowW.height + sternW.height + portW.height + stbdW.height) * 0.25 - 0.18;
    const targetPitch = Math.atan2(bowW.height - sternW.height, 23.0) * 0.78;
    const targetRoll = Math.atan2(portW.height - stbdW.height, 7.6) * 0.62;

    const buoyDamp = 1.0 - Math.exp(-safeDt * 5.0);
    smoothY += (targetY - smoothY) * buoyDamp;
    smoothPitch += (targetPitch - smoothPitch) * buoyDamp;
    smoothRoll += (targetRoll - smoothRoll) * buoyDamp;

    position.set(cx, smoothY, voyageZ);
    root.position.copy(position);
    root.rotation.set(smoothPitch, smoothYaw, smoothRoll, 'YXZ');

    if (radarScanner) {
      radarScanner.rotation.y = elapsed * 2.4;
    }
  };

  setVoyageZ(voyageZ);

  const dispose = () => {
    steelTex.albedo.dispose();
    steelTex.roughness.dispose();
    steelTex.bump.dispose();
    beamGeom.dispose();
    beamMat.dispose();
    model.traverse((n) => {
      if (n instanceof THREE.Mesh) {
        n.geometry.dispose();
        const mats = Array.isArray(n.material) ? n.material : [n.material];
        for (const m of mats) m.dispose();
      }
    });
  };

  return {
    root,
    position,
    forward,
    get voyageZ() {
      return voyageZ;
    },
    setLightsIntensity,
    setVoyageZ,
    update,
    dispose,
  };
}
